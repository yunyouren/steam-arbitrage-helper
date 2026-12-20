use chrono::{NaiveDateTime, TimeZone, Utc};
use futures_util::{SinkExt, StreamExt};
use reqwest::header::{HeaderValue, COOKIE};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;

use crate::steam_extensions::fetch_cef_targets;

const STEAM_AUTH_LABEL: &str = "steam-auth";
const STEAM_COMMUNITY_URL: &str = "https://steamcommunity.com";
const STEAM_LOGIN_URL: &str = "https://steamcommunity.com/login/home/?goto=market";

#[derive(Clone, Debug, Serialize)]
pub struct HistoryPoint {
    pub at: i64,
    pub value: Option<f64>,
    pub quantity: Option<u64>,
}

#[derive(Clone, Debug, Serialize)]
pub struct SteamOfficialHistory {
    pub name: String,
    pub days: u16,
    pub currency_prefix: String,
    pub currency_suffix: String,
    pub source: String, // "steam_webview" | "steam_client_cef"
    pub price_points: Vec<HistoryPoint>,
    pub volume_points: Vec<HistoryPoint>,
}

#[derive(Clone, Debug, Serialize)]
pub struct SteamHistoryStatus {
    pub webview_logged_in: bool,
    pub cef_logged_in: bool,
    pub active_source: Option<String>, // "steam_webview" | "steam_client_cef"
}

struct CachedHistory {
    data: SteamOfficialHistory,
    stored_at: Instant,
}

pub struct SteamHistoryClient {
    http: reqwest::Client,
    webview_cookie: Mutex<Option<HeaderValue>>,
    cache: Mutex<HashMap<String, CachedHistory>>,
    last_request: Mutex<Option<Instant>>,
}

impl SteamHistoryClient {
    pub(crate) fn market_session(&self) -> Option<HeaderValue> {
        self.webview_cookie.lock().ok()?.clone()
    }
}

impl Default for SteamHistoryClient {
    fn default() -> Self {
        let http = reqwest::Client::builder()
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
            .timeout(Duration::from_secs(15))
            .build()
            .expect("failed to build steam history reqwest client");
        Self {
            http,
            webview_cookie: Mutex::new(None),
            cache: Mutex::new(HashMap::new()),
            last_request: Mutex::new(None),
        }
    }
}

fn make_cookie_header(raw_value: &str) -> Option<HeaderValue> {
    let trimmed = raw_value.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 || trimmed.chars().any(|c| c.is_control()) {
        return None;
    }
    let full = format!("steamLoginSecure={trimmed}");
    let mut hv = HeaderValue::from_str(&full).ok()?;
    hv.set_sensitive(true);
    Some(hv)
}

/// Extract the 17-digit SteamID64 prefix from a `steamLoginSecure=<steamid>%7C%7C...` cookie header.
pub(crate) fn extract_steam_id_from_cookie(cookie: &HeaderValue) -> Option<String> {
    let text = cookie.to_str().ok()?;
    let val = text.strip_prefix("steamLoginSecure=").unwrap_or(text);
    let prefix: String = val.chars().take_while(|c| c.is_ascii_digit()).collect();
    if prefix.len() == 17 && prefix.starts_with("7656") {
        Some(prefix)
    } else {
        None
    }
}

pub(crate) async fn resolve_steam_session(
    app: &AppHandle,
    state: &SteamHistoryClient,
) -> Result<(HeaderValue, String, &'static str), String> {
    if let Some(live_cookie) = read_cookie_from_auth_webview(app) {
        if let Ok(mut guard) = state.webview_cookie.lock() {
            *guard = Some(live_cookie);
        }
    }
    let webview_cookie = state.webview_cookie.lock().ok().and_then(|g| g.clone());

    let (cookie, source) = if let Some(c) = webview_cookie {
        (c, "steam_webview")
    } else if let Some(c) = read_cookie_from_steam_cef().await {
        (c, "steam_client_cef")
    } else {
        return Err(
            "未检测到 Steam 登录态：请先点击「扫码登录 Steam」，或在「Steam 扩展管理」开启直达模式复用 Steam 客户端"
                .into(),
        );
    };

    let steam_id = extract_steam_id_from_cookie(&cookie)
        .ok_or_else(|| "无法从 Steam 登录态识别 SteamID64，请重新扫码登录".to_string())?;
    Ok((cookie, steam_id, source))
}

fn read_cookie_from_auth_webview(app: &AppHandle) -> Option<HeaderValue> {
    let win = app.get_webview_window(STEAM_AUTH_LABEL)?;
    let url = tauri::Url::parse(STEAM_COMMUNITY_URL).ok()?;
    let cookies = win.cookies_for_url(url).ok()?;
    for c in cookies {
        if c.name() == "steamLoginSecure" && !c.value().is_empty() {
            return make_cookie_header(c.value());
        }
    }
    None
}

async fn read_cookie_from_steam_cef() -> Option<HeaderValue> {
    let targets = fetch_cef_targets().await.ok()?;
    let target = targets
        .iter()
        .find(|t| t.ws_url.is_some() && t.url.contains("steamcommunity.com"))
        .or_else(|| targets.iter().find(|t| t.ws_url.is_some() && t.target_type == "page"))
        .or_else(|| targets.iter().find(|t| t.ws_url.is_some()))?;
    let ws_url = target.ws_url.as_deref()?;

    let (mut ws_stream, _) = connect_async(ws_url).await.ok()?;
    let payload = serde_json::json!({
        "id": 1,
        "method": "Network.getCookies",
        "params": { "urls": [STEAM_COMMUNITY_URL] }
    });
    ws_stream
        .send(Message::Text(payload.to_string().into()))
        .await
        .ok()?;

    let reply = tokio::time::timeout(Duration::from_secs(3), ws_stream.next())
        .await
        .ok()??
        .ok()?;
    let _ = ws_stream.close(None).await;

    let parsed: Value = serde_json::from_str(&reply.to_string()).ok()?;
    let cookies = parsed
        .get("result")
        .and_then(|r| r.get("cookies"))
        .and_then(|c| c.as_array())?;
    for c in cookies {
        if c.get("name").and_then(|n| n.as_str()) == Some("steamLoginSecure") {
            if let Some(val) = c.get("value").and_then(|v| v.as_str()) {
                return make_cookie_header(val);
            }
        }
    }
    None
}

/// Parse Steam pricehistory date string like "Dec 15 2026 01: +0" into UTC epoch ms.
pub fn parse_steam_history_time(raw: &str) -> Option<i64> {
    // Strip trailing ": +0" or "+0"
    let base = raw.split(':').next()?.trim();
    let naive = NaiveDateTime::parse_from_str(&format!("{base}:00:00"), "%b %d %Y %H:%M:%S").ok()?;
    Some(Utc.from_utc_datetime(&naive).timestamp_millis())
}

#[derive(Deserialize)]
struct SteamPriceHistoryResp {
    success: bool,
    #[serde(default)]
    price_prefix: String,
    #[serde(default)]
    price_suffix: String,
    #[serde(default)]
    prices: Vec<(String, f64, String)>,
}

fn build_history_series(
    name: String,
    days: u16,
    now_ms: i64,
    source: &str,
    resp: SteamPriceHistoryResp,
) -> SteamOfficialHistory {
    let lower = now_ms - i64::from(days) * 86_400_000;
    let mut price_map: BTreeMap<i64, HistoryPoint> = BTreeMap::new();
    let mut daily_vol: BTreeMap<i64, u64> = BTreeMap::new();
    let eight_hours = 8 * 3_600_000i64;

    for (raw_time, price, raw_vol) in resp.prices {
        let Some(at) = parse_steam_history_time(&raw_time) else {
            continue;
        };
        if at < lower || at > now_ms + 86_400_000 {
            continue;
        }
        if !price.is_finite() || price <= 0.0 || price >= 1e12 {
            continue;
        }
        let vol = raw_vol
            .chars()
            .filter(|c| c.is_ascii_digit())
            .collect::<String>()
            .parse::<u64>()
            .ok();

        price_map.insert(
            at,
            HistoryPoint {
                at,
                value: Some(price),
                quantity: vol,
            },
        );

        if let Some(v) = vol {
            let bj_day = (at + eight_hours).div_euclid(86_400_000);
            *daily_vol.entry(bj_day).or_insert(0) += v;
        }
    }

    let volume_points = daily_vol
        .into_iter()
        .map(|(bj_day, total)| {
            // Noon Beijing time for that calendar day so beijingDay(at) maps back cleanly
            let at = bj_day * 86_400_000 + 4 * 3_600_000;
            HistoryPoint {
                at,
                value: Some(total as f64),
                quantity: Some(total),
            }
        })
        .collect();

    SteamOfficialHistory {
        name,
        days,
        currency_prefix: resp.price_prefix,
        currency_suffix: resp.price_suffix,
        source: source.to_string(),
        price_points: price_map.into_values().collect(),
        volume_points,
    }
}

#[tauri::command]
pub async fn cmd_open_steam_login_window(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(STEAM_AUTH_LABEL) {
        let _ = win.show();
        let _ = win.set_focus();
        return Ok(());
    }
    let url = tauri::Url::parse(STEAM_LOGIN_URL).map_err(|e| e.to_string())?;
    let win = WebviewWindowBuilder::new(&app, STEAM_AUTH_LABEL, WebviewUrl::External(url))
        .title("登录 Steam（只读市场历史、订单簿和库存，不保存密码）")
        .inner_size(960.0, 720.0)
        .center()
        .build()
        .map_err(|e| format!("打开 Steam 登录窗口失败: {e}"))?;

    let app_handle = app.clone();
    win.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { .. } = event {
            if let Some(cookie) = read_cookie_from_auth_webview(&app_handle) {
                if let Some(state) = app_handle.try_state::<SteamHistoryClient>() {
                    if let Ok(mut guard) = state.webview_cookie.lock() {
                        *guard = Some(cookie);
                    }
                }
            }
        }
    });
    Ok(())
}

#[tauri::command]
pub async fn cmd_logout_steam_session(
    app: AppHandle,
    state: State<'_, SteamHistoryClient>,
) -> Result<(), String> {
    if let Ok(mut guard) = state.webview_cookie.lock() {
        *guard = None;
    }
    if let Ok(mut cache) = state.cache.lock() {
        cache.clear();
    }
    if let Some(win) = app.get_webview_window(STEAM_AUTH_LABEL) {
        let _ = win.clear_all_browsing_data();
        let _ = win.close();
    }
    Ok(())
}

#[tauri::command]
pub async fn cmd_steam_history_status(
    app: AppHandle,
    state: State<'_, SteamHistoryClient>,
) -> Result<SteamHistoryStatus, String> {
    if let Some(live_cookie) = read_cookie_from_auth_webview(&app) {
        if let Ok(mut guard) = state.webview_cookie.lock() {
            *guard = Some(live_cookie);
        }
    }
    let webview_logged_in = state
        .webview_cookie
        .lock()
        .map(|g| g.is_some())
        .unwrap_or(false);
    let cef_logged_in = read_cookie_from_steam_cef().await.is_some();
    let active_source = if webview_logged_in {
        Some("steam_webview".to_string())
    } else if cef_logged_in {
        Some("steam_client_cef".to_string())
    } else {
        None
    };

    Ok(SteamHistoryStatus {
        webview_logged_in,
        cef_logged_in,
        active_source,
    })
}

#[tauri::command]
pub async fn cmd_fetch_steam_official_history(
    app: AppHandle,
    state: State<'_, SteamHistoryClient>,
    appid: u32,
    market_hash_name: String,
    days: u16,
) -> Result<SteamOfficialHistory, String> {
    if market_hash_name.trim().is_empty() || !matches!(days, 7 | 30 | 90 | 180) {
        return Err("Steam 官方历史查询参数无效".into());
    }
    let cache_key = format!("{appid}:{days}:{market_hash_name}");
    if let Ok(guard) = state.cache.lock() {
        if let Some(entry) = guard.get(&cache_key) {
            if entry.stored_at.elapsed() < Duration::from_secs(600) {
                return Ok(entry.data.clone());
            }
        }
    }

    // Channel 1: Built-in Steam QR-login webview (refresh if open)
    if let Some(live_cookie) = read_cookie_from_auth_webview(&app) {
        if let Ok(mut guard) = state.webview_cookie.lock() {
            *guard = Some(live_cookie);
        }
    }
    let webview_cookie = state.webview_cookie.lock().ok().and_then(|g| g.clone());

    // Channel 2: Steam Client CEF session
    let (cookie, source) = if let Some(c) = webview_cookie {
        (c, "steam_webview")
    } else if let Some(c) = read_cookie_from_steam_cef().await {
        (c, "steam_client_cef")
    } else {
        return Err(
            "未检测到 Steam 登录态：请点击「扫码登录 Steam」，或在「Steam 扩展管理」开启直达模式复用 Steam 客户端登录态"
                .into(),
        );
    };

    // Gentle rate limit: 1.5s between live Steam pricehistory calls
    let wait_duration = {
        let mut last = state.last_request.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        let slot = last
            .map(|prev| prev + Duration::from_millis(1500))
            .unwrap_or(now)
            .max(now);
        *last = Some(slot);
        slot.checked_duration_since(now)
    };
    if let Some(d) = wait_duration {
        tokio::time::sleep(d).await;
    }

    let encoded = urlencoding::encode(&market_hash_name);
    let url = format!(
        "https://steamcommunity.com/market/pricehistory/?appid={appid}&market_hash_name={encoded}"
    );
    let resp = state
        .http
        .get(&url)
        .header(COOKIE, cookie)
        .send()
        .await
        .map_err(|e| format!("请求 Steam 官方历史失败（请检查网络/代理）: {e}"))?;

    if resp.status().as_u16() == 429 {
        return Err("Steam 官方历史接口限流 (429)，请稍后再试".into());
    }
    if !resp.status().is_success() {
        return Err(format!("Steam 官方历史返回状态码: {}", resp.status()));
    }

    let parsed: SteamPriceHistoryResp = resp
        .json()
        .await
        .map_err(|e| format!("解析 Steam 官方历史失败（登录态可能已过期，请重新扫码）: {e}"))?;
    if !parsed.success || parsed.prices.is_empty() {
        return Err(
            "Steam 官方未返回历史数据（登录态可能已过期，请重新扫码登录 Steam）".into(),
        );
    }

    let built = build_history_series(
        market_hash_name,
        days,
        Utc::now().timestamp_millis(),
        source,
        parsed,
    );

    if let Ok(mut guard) = state.cache.lock() {
        if guard.len() > 200 {
            guard.retain(|_, v| v.stored_at.elapsed() < Duration::from_secs(600));
        }
        guard.insert(
            cache_key,
            CachedHistory {
                data: built.clone(),
                stored_at: Instant::now(),
            },
        );
    }

    Ok(built)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_steam_history_timestamps_and_aggregates_daily_volume() {
        let ts = parse_steam_history_time("Dec 15 2026 01: +0").unwrap();
        assert_eq!(ts, Utc.with_ymd_and_hms(2026, 12, 15, 1, 0, 0).unwrap().timestamp_millis());

        let resp = SteamPriceHistoryResp {
            success: true,
            price_prefix: "¥ ".into(),
            price_suffix: "".into(),
            prices: vec![
                ("Dec 15 2026 01: +0".into(), 7.42, "100".into()),
                ("Dec 15 2026 05: +0".into(), 7.50, "250".into()),
            ],
        };
        let now = Utc.with_ymd_and_hms(2026, 12, 16, 0, 0, 0).unwrap().timestamp_millis();
        let built = build_history_series("Danger Zone Case".into(), 30, now, "steam_webview", resp);
        assert_eq!(built.price_points.len(), 2);
        assert_eq!(built.volume_points.len(), 1);
        assert_eq!(built.volume_points[0].quantity, Some(350));

        let hv = make_cookie_header("76561198012345678%7C%7CeyJhbGciOiJFZERTQSJ9").unwrap();
        assert_eq!(extract_steam_id_from_cookie(&hv).as_deref(), Some("76561198012345678"));
    }
}
