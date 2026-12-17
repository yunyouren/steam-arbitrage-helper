use super::checked_store_page;
use serde::Deserialize;
use std::collections::HashSet;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;

pub(super) const PORT: u16 = 18762;
const PATH: &str = "/steam-ext-list";
const URL: &str = "http://127.0.0.1:18762/steam-ext-list";

#[derive(Deserialize)]
pub struct StoreSelection {
    name: String,
    url: String,
}

#[derive(Default)]
pub struct SteamStoreList {
    page: Arc<RwLock<String>>,
    started: Mutex<bool>,
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn render(items: Vec<StoreSelection>) -> Result<String, String> {
    if items.is_empty() || items.len() > 20 {
        return Err("请选择 1–20 个插件".into());
    }
    let mut links = String::new();
    let mut seen = HashSet::new();
    for item in items {
        let name = item.name.trim();
        if name.is_empty() || name.chars().count() > 100 || name.chars().any(char::is_control) {
            return Err("清单中的插件名称不正确".into());
        }
        let url = checked_store_page(&item.url)?;
        if !seen.insert(url.clone()) {
            continue;
        }
        let kind = if url.contains("/search/") {
            "商店搜索"
        } else {
            "商店详情"
        };
        links.push_str(&format!("<li><a href=\"{}\" target=\"_blank\" rel=\"noopener noreferrer\">{}</a><small>{kind}</small></li>",
            escape(&url),escape(name)));
    }
    Ok(format!(
        r#"<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Steam 待装插件清单</title><style>
:root{{color-scheme:dark}}body{{margin:0;background:#102033;color:#e5edf8;font:16px system-ui,sans-serif}}
main{{max-width:740px;margin:auto;padding:36px 22px}}h1{{margin:5px 0;font-size:30px}}p{{color:#aabdd3;line-height:1.55}}
ol{{display:grid;gap:12px;padding-left:28px}}li{{padding:14px 16px;border:1px solid #395671;border-radius:8px;background:#172a40}}
a{{color:#94dcff;font-weight:650}}small{{margin-left:12px;color:#b4c7d9}}
</style><main><h1>Steam 待装插件清单</h1>
<p>请在 Steam 独立浏览器中打开此页。点击条目会打开商店页，不会自动安装。挂刀助手更新清单后，刷新本页。</p>
<ol>{links}</ol></main></html>"#
    ))
}

fn handle(mut stream: TcpStream, page: &RwLock<String>, host: &str) {
    if !stream
        .peer_addr()
        .ok()
        .is_some_and(|a| a.ip().is_loopback())
    {
        return;
    }
    let _ = stream.set_read_timeout(Some(Duration::from_millis(600)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(1200)));
    let mut request = Vec::with_capacity(1024);
    let mut buf = [0u8; 512];
    while request.len() < 4096 && !request.windows(4).any(|w| w == b"\r\n\r\n") {
        let n = match stream.read(&mut buf) {
            Ok(0) | Err(_) => return,
            Ok(n) => n,
        };
        request.extend_from_slice(&buf[..n]);
    }
    if request.len() > 4096 || !request.windows(4).any(|w| w == b"\r\n\r\n") {
        return;
    }
    let Ok(req) = std::str::from_utf8(&request) else {
        return;
    };
    let mut lines = req.lines();
    let first = lines.next().unwrap_or("");
    let mut fields = first.split_ascii_whitespace();
    let is_list = fields.next() == Some("GET")
        && fields.next() == Some(PATH)
        && matches!(fields.next(), Some("HTTP/1.1" | "HTTP/1.0"))
        && fields.next().is_none();
    let hosts: Vec<_> = lines
        .take_while(|l| !l.is_empty())
        .filter_map(|l| l.split_once(':'))
        .filter(|(key, _)| key.eq_ignore_ascii_case("host"))
        .map(|(_, value)| value.trim())
        .collect();
    let ok = is_list && hosts == [host];
    let (status, body) = if ok {
        ("200 OK", page.read().map(|p| p.clone()).unwrap_or_default())
    } else {
        ("404 Not Found", "Not found".to_string())
    };
    let header=format!("HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'\r\n\r\n",body.len());
    let _ = stream
        .write_all(header.as_bytes())
        .and_then(|_| stream.write_all(body.as_bytes()));
}

impl SteamStoreList {
    pub fn publish(&self, items: Vec<StoreSelection>) -> Result<String, String> {
        let rendered = render(items)?;
        let mut started = self.started.lock().map_err(|_| "清单服务暂不可用")?;
        if !*started {
            let socket = TcpListener::bind((Ipv4Addr::LOCALHOST, PORT))
                .map_err(|e| format!("本机清单端口 {PORT} 不可用：{e}。可逐条复制商店链接。"))?;
            let page = Arc::clone(&self.page);
            std::thread::Builder::new()
                .name("steam-local-extension-list".into())
                .spawn(move || {
                    let host = format!("127.0.0.1:{PORT}");
                    for stream in socket.incoming().flatten() {
                        handle(stream, &page, &host);
                    }
                })
                .map_err(|_| "没能启动本机清单")?;
            *started = true;
        }
        *self.page.write().map_err(|_| "清单暂不可更新")? = rendered;
        Ok(URL.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const SITE: &str =
        "https://chromewebstore.google.com/detail/steamdb/kdbmhfkmnlmbkgbabkdealhhbfhlmmon";
    #[test]
    fn list_escapes_names_and_accepts_only_store_links() {
        let item = |name: &str, url: &str| StoreSelection {
            name: name.into(),
            url: url.into(),
        };
        let html = render(vec![item("<script>\"&", SITE), item("duplicate", SITE)]).unwrap();
        assert!(html.contains("&lt;script&gt;&quot;&amp;") && html.contains("noopener noreferrer"));
        assert_eq!(html.matches(SITE).count(), 1);
        assert!(render(vec![item("bad", "http://127.0.0.1/")]).is_err());
        assert!(render(vec![]).is_err());
    }
    #[test]
    fn only_fixed_path_and_matching_host_can_read_page() {
        for (path, host, allowed) in [
            (PATH, true, true),
            ("/unknown", true, false),
            (PATH, false, false),
        ] {
            let server = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
            let addr = server.local_addr().unwrap();
            let t = std::thread::spawn(move || {
                let (stream, _) = server.accept().unwrap();
                handle(stream, &RwLock::new("test body".into()), &addr.to_string());
            });
            let mut c = TcpStream::connect(addr).unwrap();
            let h = if host {
                addr.to_string()
            } else {
                "wrong".into()
            };
            write!(c, "GET {path} HTTP/1.1\r\nHost: {h}\r\n\r\n").unwrap();
            let mut reply = String::new();
            c.read_to_string(&mut reply).unwrap();
            assert_eq!(reply.contains("200 OK"), allowed);
            assert_eq!(reply.contains("test body"), allowed);
            t.join().unwrap();
        }
    }
}
