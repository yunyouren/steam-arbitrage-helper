use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;

use crate::storage::get_app_data_dir;

pub mod install;
pub mod store_list;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SteamExtensionInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub enabled: Option<bool>,
    pub registered: bool,
    pub path: String,
    pub source: String, // "steam_store" | "unpacked"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SteamEnvironmentInfo {
    pub steam_exe_path: Option<String>,
    pub htmlcache_dir: Option<String>,
    pub extensions_dir: Option<String>,
    pub builtin_extension_dir: String,
    pub cdp_available: bool,
    pub cdp_target_count: usize,
    pub cdp_port: Option<u16>,
    pub cdp_preferred_port: Option<u16>,
    pub cdp_issue: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CefTarget {
    pub id: String,
    pub title: String,
    pub url: String,
    pub target_type: String,
    pub ws_url: Option<String>,
}

pub fn find_steam_exe() -> Option<PathBuf> {
    // 1. Try reading Windows Registry HKCU\Software\Valve\Steam\SteamExe
    if let Ok(output) = Command::new("reg")
        .args(["query", r"HKCU\Software\Valve\Steam", "/v", "SteamExe"])
        .output()
    {
        if output.status.success() {
            let stdout = String::from_utf8_lossy(&output.stdout);
            for line in stdout.lines() {
                if line.contains("SteamExe") && line.contains("REG_SZ") {
                    if let Some(idx) = line.find("REG_SZ") {
                        let raw_path = line[idx + 6..].trim().replace('/', "\\");
                        let p = PathBuf::from(&raw_path);
                        if p.exists() {
                            return Some(p);
                        }
                    }
                }
            }
        }
    }

    // 2. Fallback to common install locations
    let candidates = [
        r"C:\Program Files (x86)\Steam\steam.exe",
        r"C:\Program Files\Steam\steam.exe",
        r"D:\Steam\steam.exe",
        r"D:\Program Files (x86)\Steam\steam.exe",
        r"E:\Steam\steam.exe",
    ];
    for c in candidates {
        let p = PathBuf::from(c);
        if p.exists() {
            return Some(p);
        }
    }
    None
}

pub fn find_steam_htmlcache_default() -> Option<PathBuf> {
    let local = dirs::data_local_dir()?;
    let p = local.join("Steam").join("htmlcache").join("Default");
    if p.exists() {
        Some(p)
    } else {
        let alt = local.join("Steam").join("htmlcache");
        if alt.exists() {
            Some(alt)
        } else {
            None
        }
    }
}

fn resolve_i18n(ext_version_dir: &Path, raw: &str) -> String {
    if !raw.starts_with("__MSG_") || !raw.ends_with("__") {
        return raw.to_string();
    }
    let key = &raw[6..raw.len() - 2];
    let locale_candidates = ["zh_CN", "zh-CN", "en", "en_US"];
    for loc in locale_candidates {
        let msg_path = ext_version_dir
            .join("_locales")
            .join(loc)
            .join("messages.json");
        if let Ok(text) = fs::read_to_string(&msg_path) {
            if let Ok(json) = serde_json::from_str::<Value>(&text) {
                if let Some(obj) = json.as_object() {
                    // Chrome i18n keys are case-insensitive
                    for (k, v) in obj {
                        if k.eq_ignore_ascii_case(key) {
                            if let Some(msg) = v.get("message").and_then(|m| m.as_str()) {
                                return msg.to_string();
                            }
                        }
                    }
                }
            }
        }
    }
    raw.to_string()
}

fn read_manifest_info(
    ext_id: &str,
    version_dir: &Path,
    enabled: Option<bool>,
    registered: bool,
    source: &str,
) -> Option<SteamExtensionInfo> {
    let manifest_path = version_dir.join("manifest.json");
    let raw_text = fs::read_to_string(&manifest_path).ok()?;
    let manifest: Value = serde_json::from_str(&raw_text).ok()?;
    let raw_name = manifest
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or(ext_id);
    let raw_desc = manifest
        .get("description")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let version = manifest
        .get("version")
        .and_then(|v| v.as_str())
        .unwrap_or("0.0.0")
        .to_string();

    Some(SteamExtensionInfo {
        id: ext_id.to_string(),
        name: resolve_i18n(version_dir, raw_name),
        version,
        description: resolve_i18n(version_dir, raw_desc),
        enabled,
        registered,
        path: version_dir.to_string_lossy().to_string(),
        source: source.to_string(),
    })
}

pub fn scan_steam_extensions() -> Result<Vec<SteamExtensionInfo>, String> {
    let mut results = Vec::new();
    let Some(default_dir) = find_steam_htmlcache_default() else {
        return Ok(results);
    };

    // Read Preferences to determine enabled/disabled state and unpacked extensions
    let prefs: Option<Value> = fs::read_to_string(default_dir.join("Preferences"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok());

    let ext_settings = prefs
        .as_ref()
        .and_then(|p| p.get("extensions"))
        .and_then(|e| e.get("settings"))
        .and_then(|s| s.as_object());

    // 1. Scan htmlcache/Default/Extensions/<id>/<version>
    let extensions_dir = default_dir.join("Extensions");
    if extensions_dir.exists() {
        if let Ok(entries) = fs::read_dir(&extensions_dir) {
            for entry in entries.flatten() {
                let id_path = entry.path();
                if !id_path.is_dir() {
                    continue;
                }
                let ext_id = entry.file_name().to_string_lossy().to_string();
                let mut version_dirs: Vec<PathBuf> = fs::read_dir(&id_path)
                    .into_iter()
                    .flatten()
                    .flatten()
                    .map(|e| e.path())
                    .filter(|p| p.is_dir())
                    .collect();
                version_dirs.sort();
                if let Some(latest) = version_dirs.last() {
                    let enabled = ext_settings
                        .and_then(|map| map.get(&ext_id))
                        .and_then(|v| v.get("state"))
                        .and_then(|s| s.as_i64())
                        .map(|s| s == 1);
                    let registered = ext_settings.is_some_and(|m| m.contains_key(&ext_id));
                    if let Some(info) = read_manifest_info(&ext_id, latest, enabled, registered, "steam_store")
                    {
                        results.push(info);
                    }
                }
            }
        }
    }

    // 2. Also include unpacked extensions registered in Preferences
    if let Some(settings_map) = ext_settings {
        for (ext_id, cfg) in settings_map {
            if results.iter().any(|r| &r.id == ext_id) {
                continue;
            }
            if let Some(path_str) = cfg.get("path").and_then(|v| v.as_str()) {
                let p = PathBuf::from(path_str);
                if p.exists() && p.join("manifest.json").exists() {
                    let enabled = cfg
                        .get("state")
                        .and_then(|s| s.as_i64())
                        .map(|s| s == 1);
                    if let Some(info) = read_manifest_info(ext_id, &p, enabled, true, "unpacked") {
                        results.push(info);
                    }
                }
            }
        }
    }

    results.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(results)
}

/// Generate our built-in ultra-light (< 10KB) native Manifest V3 Chrome Extension
/// for Steam Community Market arbitrage calculations.
pub fn generate_builtin_extension(target_discount: f64) -> Result<String, String> {
    let dir = get_app_data_dir()?
        .join("builtin_extension")
        .join("steam-guadao-helper");
    fs::create_dir_all(&dir).map_err(|e| format!("创建内置扩展目录失败: {e}"))?;

    let manifest = serde_json::json!({
        "manifest_version": 3,
        "name": "Steam 挂刀市场助手 (本地内置)",
        "version": "1.0.0",
        "description": "在 Steam 社区市场商品页自动展示精确阶梯扣税到手价、按目标折扣反推第三方最高建议买入价。",
        "content_scripts": [
            {
                "matches": [
                    "https://steamcommunity.com/market/listings/*"
                ],
                "js": ["content.js"],
                "run_at": "document_idle"
            }
        ]
    });

    let ratio_clamped = target_discount.clamp(0.50, 0.99);
    let content_js = format!(
        r##"(function () {{
  const TARGET_RATIO = {ratio:.4};
  const PANEL_ID = "steam-guadao-helper-panel";

  function calcNetReceived(buyerPrice) {{
    const buyerCents = Math.round(buyerPrice * 100);
    if (buyerCents <= 2) return 0;
    let guess = Math.floor(buyerCents / 1.15);
    const totalFor = (r) => r + Math.max(1, Math.floor(r * 0.05)) + Math.max(1, Math.floor(r * 0.10));
    while (totalFor(guess + 1) <= buyerCents) guess++;
    while (guess > 1 && totalFor(guess) > buyerCents) guess--;
    return guess / 100;
  }}

  function parsePrice(text) {{
    if (!text) return null;
    const cleaned = text.replace(/[^\d.,]/g, "");
    if (!cleaned) return null;
    const norm = cleaned.includes(".") ? cleaned.replace(/,/g, "") : cleaned.replace(",", ".");
    const val = parseFloat(norm);
    return Number.isFinite(val) ? val : null;
  }}

  function renderPanel() {{
    const buyOrderEl = document.querySelector("#market_commodity_buyrequests .market_commodity_orders_header_promote:last-of-type");
    const sellOrderEl = document.querySelector("#market_commodity_forsale .market_commodity_orders_header_promote:last-of-type")
      || document.querySelector(".market_listing_price_with_fee");

    const sellPrice = parsePrice(sellOrderEl ? sellOrderEl.textContent : "");
    const buyPrice = parsePrice(buyOrderEl ? buyOrderEl.textContent : "");
    if (!sellPrice && !buyPrice) return;

    let panel = document.getElementById(PANEL_ID);
    if (!panel) {{
      panel = document.createElement("div");
      panel.id = PANEL_ID;
      panel.style.cssText = [
        "margin: 12px 0",
        "padding: 12px 16px",
        "background: linear-gradient(135deg, #0f172a, #1e293b)",
        "border: 1px solid #38bdf8",
        "border-radius: 8px",
        "color: #e2e8f0",
        "font-family: 'Segoe UI', sans-serif",
        "font-size: 13px",
        "line-height: 1.6",
        "box-shadow: 0 4px 16px rgba(0,0,0,0.35)"
      ].join(";");
      const anchor = document.querySelector("#largeiteminfo") || document.querySelector(".market_listing_nav_container");
      if (anchor && anchor.parentNode) {{
        anchor.parentNode.insertBefore(panel, anchor.nextSibling);
      }} else {{
        document.body.prepend(panel);
      }}
    }}

    const sellNet = sellPrice ? calcNetReceived(sellPrice) : 0;
    const buyNet = buyPrice ? calcNetReceived(buyPrice) : 0;
    const maxBuyBySell = sellNet * TARGET_RATIO;
    const maxBuyByOrder = buyNet * TARGET_RATIO;
    const spread = (sellPrice && buyPrice && sellPrice > 0)
      ? ((sellPrice - buyPrice) / sellPrice * 100).toFixed(1)
      : null;

    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <strong style="color:#38bdf8;font-size:14px;">⚡ Steam 挂刀市场助手（目标折扣 ${{(TARGET_RATIO * 100).toFixed(0)}}%）</strong>
        ${{spread !== null ? `<span style="color:${{Number(spread) > 8 ? '#fbbf24' : '#34d399'}};font-weight:600;">买卖价差: ${{spread}}%</span>` : ""}}
      </div>
      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;">
        <div style="background:rgba(15,23,42,0.7);padding:8px 10px;border-radius:6px;">
          <div style="color:#94a3b8;font-size:12px;">最低寄售价 → 扣税实得</div>
          <div style="font-size:15px;font-weight:700;color:#f8fafc;">${{sellPrice ? sellPrice.toFixed(2) : "--"}} → <span style="color:#34d399;">${{sellNet ? sellNet.toFixed(2) : "--"}}</span></div>
          <div style="color:#38bdf8;font-size:12px;">按寄售挂刀最高可买: <b>${{maxBuyBySell ? maxBuyBySell.toFixed(2) : "--"}}</b></div>
        </div>
        <div style="background:rgba(15,23,42,0.7);padding:8px 10px;border-radius:6px;">
          <div style="color:#94a3b8;font-size:12px;">最高求购价 → 秒卖实得</div>
          <div style="font-size:15px;font-weight:700;color:#f8fafc;">${{buyPrice ? buyPrice.toFixed(2) : "--"}} → <span style="color:#a78bfa;">${{buyNet ? buyNet.toFixed(2) : "--"}}</span></div>
          <div style="color:#c4b5fd;font-size:12px;">按求购秒卖最高可买: <b>${{maxBuyByOrder ? maxBuyByOrder.toFixed(2) : "--"}}</b></div>
        </div>
      </div>
    `;
  }}

  setTimeout(renderPanel, 1200);
  setTimeout(renderPanel, 3000);
}})();
"##,
        ratio = ratio_clamped
    );

    fs::write(
        dir.join("manifest.json"),
        serde_json::to_string_pretty(&manifest).unwrap(),
    )
    .map_err(|e| format!("写入 manifest.json 失败: {e}"))?;
    fs::write(dir.join("content.js"), content_js)
        .map_err(|e| format!("写入 content.js 失败: {e}"))?;

    Ok(dir.to_string_lossy().to_string())
}

/// Unpack a local .crx or .zip Chrome extension archive into a clean managed directory.
/// Automatically strips CRX2/CRX3 binary headers by locating the ZIP local file header magic `PK\x03\x04`.
fn is_steam_process_running() -> bool {
    if let Ok(output) = Command::new("tasklist")
        .args(["/FI", "IMAGENAME eq steam.exe", "/NH"])
        .output()
    {
        let stdout = String::from_utf8_lossy(&output.stdout).to_lowercase();
        return stdout.contains("steam.exe");
    }
    false
}

async fn send_cdp_command(ws_url: &str, method: &str, params: Value) -> Result<String, String> {
    let (mut ws_stream, _) = connect_async(ws_url)
        .await
        .map_err(|e| format!("连接 CEF WebSocket 失败: {e}"))?;

    let payload = serde_json::json!({
        "id": 1,
        "method": method,
        "params": params
    });

    ws_stream
        .send(Message::Text(payload.to_string().into()))
        .await
        .map_err(|e| format!("发送 CDP 指令失败: {e}"))?;

    if let Some(Ok(msg)) = ws_stream.next().await {
        let _ = ws_stream.close(None).await;
        return Ok(msg.to_string());
    }

    Ok("ok".to_string())
}

fn pick_web_page_target(targets: &[CefTarget]) -> Option<&CefTarget> {
    // Pick a real Steam web browser tab (NOT SharedJSContext and NOT about:blank?createflags= UI shells).
    // Calling window.open() on a real https:// store/community tab spawns a genuine "Steam - 浏览器" tab with an address bar!
    targets
        .iter()
        .find(|t| {
            t.ws_url.is_some()
                && t.target_type == "page"
                && (t.url.starts_with("https://store.steampowered.com")
                    || t.url.starts_with("https://steamcommunity.com"))
        })
        .or_else(|| {
            targets.iter().find(|t| {
                t.ws_url.is_some()
                    && t.target_type == "page"
                    && t.url.starts_with("https://")
                    && !t.url.contains("steamloopback.host")
            })
        })
}

const CEF_PORTS: [u16; 2] = [8080, 18080];
const CEF_PORT_SETTING: &str = "steam-cef-port.txt";
static CEF_PORT_WRITE: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn validate_cef_port(port: Option<u16>) -> Result<Option<u16>, String> {
    match port {
        Some(p) if p < 1024 || p == store_list::PORT => Err(format!("端口须为 1024–65535，且不能使用插件清单端口 {}。",store_list::PORT)),
        _ => Ok(port),
    }
}

fn read_cef_port(dir:&Path) -> Result<Option<u16>,String> {
    use std::io::Read;
    let input=match fs::File::open(dir.join(CEF_PORT_SETTING)) {
        Ok(f)=>f,
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>return Ok(None),
        Err(e)=>return Err(format!("无法读取 Steam 端口设置：{e}")),
    };
    let mut t=String::new();
    input.take(64).read_to_string(&mut t).map_err(|_|"Steam 端口设置不可读，请重新保存")?;
    if t.trim()=="auto" {return Ok(None);}
    let p=t.trim().parse::<u16>().map_err(|_|"Steam 端口设置无效，请重新保存")?;
    validate_cef_port(Some(p))
}

fn save_cef_port(dir:&Path,port:Option<u16>)->Result<(),String>{
    let text=validate_cef_port(port)?.map(|p|p.to_string()).unwrap_or_else(||"auto".into());
    let _lock=CEF_PORT_WRITE.lock().map_err(|_|"Steam 端口设置暂时不可写")?;
    let stamp=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e|e.to_string())?.as_nanos();
    let temp=dir.join(format!(".steam-cef-port-{}-{stamp}.tmp",std::process::id()));
    use std::io::Write;
    let mut f=fs::OpenOptions::new().write(true).create_new(true).open(&temp).map_err(|e|e.to_string())?;
    let written=f.write_all(text.as_bytes()).and_then(|_|f.sync_all());drop(f);
    let result=written.and_then(|_| fs::rename(&temp,dir.join(CEF_PORT_SETTING)));
    if let Err(e)=result {let _=fs::remove_file(&temp);return Err(format!("无法保存 Steam 端口设置：{e}"));}
    Ok(())
}

pub fn set_preferred_cef_port(port:Option<u16>)->Result<(),String>{
    save_cef_port(&get_app_data_dir()?,port)
}

fn cef_candidates(custom:Option<u16>)->Vec<u16>{
    custom.map(|p|vec![p]).unwrap_or_else(||CEF_PORTS.to_vec())
}


fn valid_cef_socket(raw: &str, port: u16, namespace: &str) -> bool {
    reqwest::Url::parse(raw).ok().is_some_and(|u| u.scheme()=="ws" &&
        u.host_str()==Some("127.0.0.1") && u.port()==Some(port) &&
        u.username().is_empty() && u.password().is_none() &&
        u.query().is_none() && u.fragment().is_none() && u.path().starts_with(namespace))
}

async fn cef_browser_on(port: u16) -> Result<String, String> {
    let client = reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_millis(1100)).build().map_err(|e|e.to_string())?;
    let v: Value = client.get(format!("http://127.0.0.1:{port}/json/version")).send().await
        .and_then(reqwest::Response::error_for_status).map_err(|_|format!("未发现 Steam 调试口 {port}"))?
        .json().await.map_err(|_|"无法读取 Steam 调试版本")?;
    if !v["User-Agent"].as_str().is_some_and(|s|s.contains("Valve Steam Client")) {
        return Err("本机调试服务未标识为 Valve Steam Client".into());
    }
    v["webSocketDebuggerUrl"].as_str().filter(|u|valid_cef_socket(u,port,"/devtools/browser/"))
        .map(str::to_owned).ok_or_else(||"Steam 没有返回预期的本机 WebSocket".into())
}

async fn locate_steam_cef() -> Result<(u16, String), String> {
    let preferred=read_cef_port(&get_app_data_dir()?)?;
    for port in cef_candidates(preferred) {
        if let Ok(ws)=cef_browser_on(port).await {return Ok((port,ws));}
    }
    Err(match preferred {Some(port)=>format!("尚未在自定义端口 {port} 连接 Steam，只会尝试此端口。"),None=>"尚未连接 Steam 内置浏览器；已检查本机 8080 和备用 18080。".into()})
}

async fn fetch_cef_browser_ws_url() -> Result<String, String> {
    locate_steam_cef().await.map(|(_, ws)|ws)
}

// Allow only public Chrome Web Store detail/search links in the installer.
fn checked_store_page(url: &str) -> Result<String, String> {
    let u = reqwest::Url::parse(url).map_err(|_| "无效的 Chrome 应用商店链接")?;
    if u.scheme() != "https" || u.host_str() != Some("chromewebstore.google.com")
        || !u.username().is_empty() || u.password().is_some() || u.port().is_some()
        || u.query().is_some() || u.fragment().is_some()
    { return Err("只允许打开 Chrome 应用商店详情或搜索页".into()); }
    let parts: Vec<_> = u.path().trim_end_matches('/').split('/').skip(1).collect();
    let is_id = |id: &str| id.len() == 32 && id.bytes().all(|b| (b'a'..=b'p').contains(&b));
    let slug = |name: &str| !name.is_empty() && name.len() <= 100
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    let safe_search = |q: &str| {
        let decoded = urlencoding::decode(q);
        decoded.is_ok_and(|q| !q.is_empty() && q.len() <= 80
            && q.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b' ' | b'-' | b'_')))
    };
    let valid = match parts.as_slice() {
        ["detail", id] => is_id(id),
        ["detail", name, id] => slug(name) && is_id(id),
        ["search", term] => safe_search(term),
        _ => false,
    };
    if !valid { return Err("Chrome 应用商店链接格式不正确".into()); }
    Ok(u.to_string())
}

// Open only the known installer destinations, and wait for Steam to report the target.
pub async fn open_extension_destination(url: &str) -> Result<(), String> {
    let managed = url == "chrome://extensions/";
    let marker = url == "https://store.steampowered.com/about/";
    let store = checked_store_page(url).is_ok();
    if !managed && !marker && !store {return Err("请输入 Chrome 网上应用店的详情或搜索页链接".into());}
    let (port, ws) = locate_steam_cef().await?;
    let response=tokio::time::timeout(std::time::Duration::from_secs(4),
        send_cdp_command(&ws,"Target.createTarget",serde_json::json!({"url":url}))).await
        .map_err(|_|"Steam 没有响应打开页面的请求")??;
    let result:Value=serde_json::from_str(&response).map_err(|_|"Steam 未确认打开页面")?;
    let id=result["result"]["targetId"].as_str().ok_or("Steam 拒绝打开页面；请在客户端内置浏览器手动尝试")?;
    let requested=reqwest::Url::parse(url).map_err(|_|"安装链接无效")?;
    for _ in 0..10 {
        if let Ok(targets)=fetch_cef_targets_on(port).await {
            if targets.iter().any(|t| t.id==id && t.target_type=="page" &&
              reqwest::Url::parse(&t.url).ok().is_some_and(|u| u.scheme()==requested.scheme()
                && u.host_str()==requested.host_str()
                && if store && requested.path().starts_with("/detail/") {u.path().starts_with("/detail/") && u.path().trim_end_matches('/').rsplit('/').next()==requested.path().trim_end_matches('/').rsplit('/').next()}
                   else {u.path().trim_end_matches('/')==requested.path().trim_end_matches('/')})) {return Ok(());}
        }
        tokio::time::sleep(std::time::Duration::from_millis(220)).await;
    }
    Err("Steam 未确认显示目标页面，不能视为打开成功或已安装。请查看 Steam 内置浏览器。".into())
}

pub async fn open_in_steam(url: &str) -> Result<String, String> {
    let is_valve_url = url.starts_with("steam://")
        || url.contains("steampowered.com")
        || url.contains("steamcommunity.com");

    // Channel 1 (Verified): Use Steam CEF Browser WebSocket Target.createTarget!
    // Opens chrome://extensions/ and https://chromewebstore.google.com/... directly inside Steam in one call!
    if !url.starts_with("steam://") {
        if let Ok(browser_ws) = fetch_cef_browser_ws_url().await {
            if let Ok(resp) = send_cdp_command(
                &browser_ws,
                "Target.createTarget",
                serde_json::json!({ "url": url }),
            )
            .await
            {
                if resp.contains("targetId") {
                    return Ok("cdp_direct".to_string());
                }
            }
        }

        // Secondary CEF fallback: window.open with userGesture: true on a real Steam web tab
        if let Ok(targets) = fetch_cef_targets().await {
            if let Some(host_target) = pick_web_page_target(&targets) {
                if let Some(host_ws) = &host_target.ws_url {
                    let escaped =
                        serde_json::to_string(url).unwrap_or_else(|_| format!("\"{url}\""));
                    let script = format!("window.open({escaped}, '_blank'); 'ok'");
                    if inject_js_into_cef_target(host_ws, &script).await.is_ok() {
                        return Ok("cdp_direct".to_string());
                    }
                }
            }
        }
    }

    // Channel 2: Fallback via steam.exe directly
    let steam_uri = if url.starts_with("steam://") {
        url.to_string()
    } else if is_valve_url {
        format!("steam://openurl/{url}")
    } else {
        "steam://store/".to_string()
    };

    if let Some(exe) = find_steam_exe() {
        Command::new(exe)
            .arg(&steam_uri)
            .spawn()
            .map_err(|e| format!("拉起 Steam 客户端失败: {e}"))?;
    } else {
        Command::new("cmd")
            .args(["/C", "start", "", &steam_uri])
            .spawn()
            .map_err(|e| format!("调用 Steam 协议失败: {e}"))?;
    }

    if is_valve_url {
        Ok("steam_uri".to_string())
    } else {
        Ok("steam_store_fallback".to_string())
    }
}

pub fn open_folder(path: &str) -> Result<(), String> {
    let p = PathBuf::from(path);
    if !p.exists() {
        return Err(format!("目录不存在: {path}"));
    }
    Command::new("explorer")
        .arg(p)
        .spawn()
        .map_err(|e| format!("打开资源管理器失败: {e}"))?;
    Ok(())
}

fn local_cef_port_error(port:u16,err:std::io::Error) -> String {
    match (err.raw_os_error(), err.kind()) {
        (Some(10013), _) | (_, std::io::ErrorKind::PermissionDenied) =>
            format!("Windows 拒绝绑定本机 {port}（10013，可能被系统保留）"),
        (_,std::io::ErrorKind::AddrInUse) => format!("本机 {port} 端口已被占用"),
        _ => format!("无法绑定本机 {port}：{err}"),
    }
}

fn check_local_cef_port(port:u16) -> Result<(),String> {
    std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST,port))
        .map(drop).map_err(|e|local_cef_port_error(port,e))
}

fn choose_cef_port(preferred:Option<u16>) -> Result<u16,String> {
    let mut problems=Vec::new();
    for port in cef_candidates(preferred) {match check_local_cef_port(port) {Ok(())=>return Ok(port),Err(e)=>problems.push(e)}}
    Err(format!("{}。未重启 Steam，可使用本机插件清单。",problems.join("；")))
}

fn cef_page_count(targets: &[CefTarget]) -> usize {
    targets.iter().filter(|t| t.target_type == "page" && t.ws_url.is_some()).count()
}

pub async fn restart_steam_with_cef_debug() -> Result<String, String> {
    if let Ok((port,_))=locate_steam_cef().await {
        return Ok(format!("Steam 调试服务已在本机 {port} 连接，不需要重启。"));
    }
    let port=choose_cef_port(read_cef_port(&get_app_data_dir()?)?)?;
    let exe = find_steam_exe().ok_or("没有找到 steam.exe")?;

    // 1. Gracefully shut down Steam and poll until steam.exe actually exits (up to 20s)
    if is_steam_process_running() {
        let _ = Command::new(&exe).arg("-shutdown").spawn();
        for _ in 0..40 {
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            if !is_steam_process_running() {
                break;
            }
        }
        if is_steam_process_running() {
            return Err("Steam 未能正常退出，未强制关闭。请退出游戏和 Steam 后再试。".to_string());
        }
        tokio::time::sleep(std::time::Duration::from_millis(800)).await;
    }

    // 2. Relaunch Steam with -cef-enable-debugging (current session only, leaves no flag file)
    Command::new(&exe)
        .arg("-cef-enable-debugging")
        .arg("-devtools-port").arg(port.to_string())
        .spawn()
        .map_err(|e| format!("重启 Steam 失败: {e}"))?;

    // 3. Wait up to 20s for local CEF debug endpoint (127.0.0.1:8080) to come online
    for _ in 0..25 {
        tokio::time::sleep(std::time::Duration::from_millis(800)).await;
        if cef_browser_on(port).await.is_err(){continue;}
        if let Ok(targets) = fetch_cef_targets_on(port).await {
            let pages = cef_page_count(&targets);
            if pages > 0 {
                return Ok(format!(
                    "已重启 Steam 并连接本机 {port}（检测到 {} 个 CEF 页面），可尝试在 Steam 中打开扩展管理页。",
                    pages
                ));
            }
        }
    }

    Err(format!("Steam 已启动，但本机 {port} 暂未确认可用页面。若仍在登录或更新，等加载后刷新；也可使用本机插件清单。"))
}

pub async fn fetch_cef_targets() -> Result<Vec<CefTarget>, String> {
    let (port,_)=locate_steam_cef().await?;
    fetch_cef_targets_on(port).await
}

async fn fetch_cef_targets_on(port:u16) -> Result<Vec<CefTarget>, String> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(2))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get(format!("http://127.0.0.1:{port}/json"))
        .send()
        .await
        .map_err(|_| format!("未检测到 Steam CEF 调试端口 {port}"))?;
    if !resp.status().is_success() {
        return Err(format!("Steam CEF 返回 HTTP {}", resp.status()));
    }

    let raw_list: Vec<Value> = resp
        .json()
        .await
        .map_err(|e| format!("解析 CEF 目标列表失败: {e}"))?;

    let targets = raw_list
        .into_iter()
        .filter_map(|v| {
            Some(CefTarget {
                id: v.get("id")?.as_str()?.to_string(),
                title: v.get("title").and_then(|t| t.as_str()).unwrap_or("").to_string(),
                url: v.get("url").and_then(|u| u.as_str()).unwrap_or("").to_string(),
                target_type: v.get("type").and_then(|t| t.as_str()).unwrap_or("").to_string(),
                ws_url: v
                    .get("webSocketDebuggerUrl")
                    .and_then(|w| w.as_str())
                    .filter(|u|valid_cef_socket(u,port,"/devtools/"))
                    .map(|s| s.to_string()),
            })
        })
        .collect();
    Ok(targets)
}

pub async fn inject_js_into_cef_target(ws_url: &str, script: &str) -> Result<String, String> {
    let (port,_)=locate_steam_cef().await?;
    if !valid_cef_socket(ws_url,port,"/devtools/page/"){return Err("只允许当前 Steam 本机页面".into())}
    let (mut ws_stream, _) = connect_async(ws_url)
        .await
        .map_err(|e| format!("连接 CEF WebSocket 失败: {e}"))?;

    let payload = serde_json::json!({
        "id": 1,
        "method": "Runtime.evaluate",
        "params": {
            "expression": script,
            "userGesture": true,
            "returnByValue": true
        }
    });

    ws_stream
        .send(Message::Text(payload.to_string().into()))
        .await
        .map_err(|e| format!("发送注入指令失败: {e}"))?;

    if let Some(Ok(msg)) = ws_stream.next().await {
        let _ = ws_stream.close(None).await;
        return Ok(msg.to_string());
    }

    Ok("已发送注入指令".to_string())
}

pub async fn get_steam_environment() -> Result<SteamEnvironmentInfo, String> {
    let htmlcache = find_steam_htmlcache_default();
    let extensions_dir = htmlcache.as_ref().map(|d| d.join("Extensions"));
    let builtin_dir = get_app_data_dir()?
        .join("builtin_extension")
        .join("steam-guadao-helper");

    let cdp_preferred_port = read_cef_port(&get_app_data_dir()?)?;
    let (cdp_port, cdp_target_count, cdp_issue) = match locate_steam_cef().await {
        Ok((port,_)) => {
            let count=fetch_cef_targets_on(port).await.map(|list|cef_page_count(&list)).unwrap_or(0);
            (Some(port),count,(count==0).then(||"Steam 调试服务已连接，正在等待可用页面。".to_string()))
        }
        Err(_) if cdp_preferred_port.is_some() => (None,0,choose_cef_port(cdp_preferred_port).err()),
        Err(_) => (None,0,match (check_local_cef_port(8080),choose_cef_port(None)) {
            (Err(problem),Ok(port))=>Some(format!("{problem}。开启直达时将自动用备用 {port}。")),
            (_,Err(problem))=>Some(problem),
            _=>None
        }),
    };

    Ok(SteamEnvironmentInfo {
        steam_exe_path: find_steam_exe().map(|p| p.to_string_lossy().to_string()),
        htmlcache_dir: htmlcache.map(|p| p.to_string_lossy().to_string()),
        extensions_dir: extensions_dir.map(|p| p.to_string_lossy().to_string()),
        builtin_extension_dir: builtin_dir.to_string_lossy().to_string(),
        cdp_available: cdp_target_count > 0,
        cdp_target_count,
        cdp_port,
        cdp_preferred_port,
        cdp_issue,
    })
}

#[cfg(test)]
mod direct_mode_tests {
    use super::*;
    #[test]
    fn allowlist_accepts_safe_store_details_and_search_only() {
        let steamdb="https://chromewebstore.google.com/detail/steamdb/kdbmhfkmnlmbkgbabkdealhhbfhlmmon";
        assert_eq!(checked_store_page(steamdb).unwrap(), steamdb);
        assert!(checked_store_page("https://chromewebstore.google.com/search/popup%20translate").is_ok());
        for url in ["chrome://extensions/", "https://chromewebstore.google.com.evil.test/search/abc",
            "https://chromewebstore.google.com/search/%2F", "https://chromewebstore.google.com/search/%252F",
            "https://chromewebstore.google.com/detail/steamdb/malformed",
            "https://chromewebstore.google.com/search/abc?other=1",
            "https://other@chromewebstore.google.com/search/test"] {
            assert!(checked_store_page(url).is_err(), "unexpectedly allowed {url}");
        }
    }
    #[test]
    fn preferred_port_is_persisted_separately_and_disallows_the_list_port() {
        let dir=std::env::temp_dir().join(format!("steam-cef-port-test-{}",std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        assert_eq!(cef_candidates(None),vec![8080,18080]);
        assert_eq!(cef_candidates(Some(19080)),vec![19080]);
        assert!(validate_cef_port(Some(0)).is_err());
        assert!(validate_cef_port(Some(1023)).is_err());
        assert!(validate_cef_port(Some(store_list::PORT)).is_err());
        save_cef_port(&dir,Some(19080)).unwrap();
        assert_eq!(read_cef_port(&dir).unwrap(),Some(19080));
        assert!(save_cef_port(&dir,Some(store_list::PORT)).is_err());
        assert_eq!(read_cef_port(&dir).unwrap(),Some(19080));
        save_cef_port(&dir,None).unwrap();
        assert_eq!(read_cef_port(&dir).unwrap(),None);
        assert!(!dir.join("state.json").exists());
    }
    #[test]
    fn distinguishes_port_denial_and_ignores_targets_without_pages() {
        assert!(local_cef_port_error(8080,std::io::Error::from_raw_os_error(10013)).contains("10013"));
        assert!(local_cef_port_error(18080,std::io::Error::from(std::io::ErrorKind::AddrInUse)).contains("已被占用"));
        assert!(valid_cef_socket("ws://127.0.0.1:18080/devtools/browser/test",18080,"/devtools/browser/"));
        assert!(!valid_cef_socket("ws://127.0.0.1:8080/devtools/browser/test",18080,"/devtools/browser/"));
        assert!(!valid_cef_socket("ws://192.0.2.1:18080/devtools/browser/test",18080,"/devtools/browser/"));
        let target = |kind: &str, ws: Option<&str>| CefTarget {
            id: "test".into(), title: String::new(), url: String::new(),
            target_type: kind.into(), ws_url: ws.map(str::to_string),
        };
        assert_eq!(cef_page_count(&[target("other", Some("local")), target("page", None)]), 0);
        assert_eq!(cef_page_count(&[target("page", Some("local"))]), 1);
    }
}
