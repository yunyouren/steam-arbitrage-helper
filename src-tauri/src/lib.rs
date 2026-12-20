mod skinport;
mod csqaq;
mod csqaq_vault;
mod sales_history;
mod fee;
mod steam_api;
mod steam_extensions;
mod storage;
mod ledger_backup;
mod steam_inventory;
mod steam_history;

use fee::{calculate_from_buyer_price, calculate_from_seller_receives, FeeBreakdown};
use steam_api::{MarketPriceResult, SteamMarketClient};
use steam_extensions::{
    fetch_cef_targets, generate_builtin_extension, get_steam_environment,
    inject_js_into_cef_target, open_folder, open_in_steam, restart_steam_with_cef_debug,
    scan_steam_extensions, CefTarget, SteamEnvironmentInfo,
    SteamExtensionInfo,
};
use storage::{export_unlock_ics, AppStateData, LedgerItem, StateStore};
use tauri::State;

#[tauri::command]
fn calc_fee_from_buyer(buyer_price: f64, publisher_rate: f64) -> FeeBreakdown {
    calculate_from_buyer_price(buyer_price, publisher_rate)
}

#[tauri::command]
fn calc_fee_from_received(target_received: f64, publisher_rate: f64) -> FeeBreakdown {
    calculate_from_seller_receives(target_received, publisher_rate)
}

#[tauri::command]
fn load_app_state(store: State<'_, StateStore>) -> Result<AppStateData, String> {
    store.load()
}

#[tauri::command]
fn save_app_state(store: State<'_, StateStore>, data: AppStateData) -> Result<(), String> {
    store.save(&data)
}

#[tauri::command]
fn export_ics_reminders(items: Vec<LedgerItem>) -> Result<String, String> {
    export_unlock_ics(&items)
}

#[tauri::command]
async fn fetch_steam_order_book(
    client: State<'_, SteamMarketClient>,
    history: State<'_, steam_history::SteamHistoryClient>,
    appid: u32,
    market_hash_name: String,
) -> Result<steam_api::OrderBook, String> {
    client.order_book(appid, &market_hash_name, history.market_session()).await
}

#[tauri::command]
async fn fetch_steam_market_price(
    client: State<'_, SteamMarketClient>,
    appid: u32,
    market_hash_name: String,
    currency: u32,
    force_refresh: bool,
    with_book: Option<bool>,
    history: State<'_, steam_history::SteamHistoryClient>,
) -> Result<MarketPriceResult, String> {
    let mut result = client.fetch_price_overview(appid, &market_hash_name, currency, force_refresh).await?;
    if with_book == Some(true) {
        match client.order_book(appid, &market_hash_name, history.market_session()).await {
            Ok(book) => result.book = Some(book),
            Err(error) => result.book_error = Some(error),
        }
    }
    Ok(result)
}

#[tauri::command]
fn cmd_set_steam_cef_port(port:Option<u16>)->Result<(),String>{
    steam_extensions::set_preferred_cef_port(port)
}

#[tauri::command]
async fn cmd_get_steam_environment() -> Result<SteamEnvironmentInfo, String> {
    get_steam_environment().await
}

#[tauri::command]
fn cmd_scan_steam_extensions() -> Result<Vec<SteamExtensionInfo>, String> {
    scan_steam_extensions()
}

#[tauri::command]
fn cmd_generate_builtin_extension(target_discount: f64) -> Result<String, String> {
    generate_builtin_extension(target_discount)
}

#[tauri::command]
async fn cmd_prepare_extension(path: String) -> Result<steam_extensions::install::ExtensionPackage, String> {
    tauri::async_runtime::spawn_blocking(move || steam_extensions::install::prepare(&path)).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn cmd_pick_extension(folder: bool) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || steam_extensions::install::pick(folder)).await.map_err(|e|e.to_string())?
}
#[tauri::command]
fn cmd_prepare_extension_marker() -> Result<steam_extensions::install::ExtensionPackage, String> {
    steam_extensions::install::marker()
}
#[tauri::command]
fn cmd_publish_steam_store_list(
    list: State<'_, steam_extensions::store_list::SteamStoreList>,
    items: Vec<steam_extensions::store_list::StoreSelection>,
) -> Result<String, String> {
    list.publish(items)
}

#[tauri::command]
async fn cmd_open_extension_destination(url:String)->Result<(),String>{
    steam_extensions::open_extension_destination(&url).await
}

#[tauri::command]
async fn cmd_open_in_steam(url: String) -> Result<String, String> {
    open_in_steam(&url).await
}

#[tauri::command]
fn cmd_open_folder(path: String) -> Result<(), String> {
    open_folder(&path)
}

#[tauri::command]
fn cmd_open_steam_market_history() -> Result<(), String> {
    open_browser_url("https://steamcommunity.com/market/#tabMyMarketHistory")
}

#[tauri::command]
fn cmd_open_csqaq_page(url: String) -> Result<(), String> {
    match url.as_str() {
        "https://csqaq.com/" | "https://docs.csqaq.com/doc-4588854" => open_browser_url(&url),
        _ => Err("不支持的 CSQAQ 页面".into()),
    }
}

fn open_browser_url(url: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    let opener = "explorer.exe";
    #[cfg(target_os = "macos")]
    let opener = "open";
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let opener = "xdg-open";
    std::process::Command::new(opener).arg(url).spawn()
        .map(|_| ()).map_err(|_| format!("没能打开默认浏览器，请手动打开 {url}"))
}

#[tauri::command]
async fn cmd_launch_steam_cef_debug() -> Result<String, String> {
    restart_steam_with_cef_debug().await
}

#[tauri::command]
async fn cmd_fetch_cef_targets() -> Result<Vec<CefTarget>, String> {
    fetch_cef_targets().await
}

#[tauri::command]
async fn cmd_inject_cef_script(ws_url: String, script: String) -> Result<String, String> {
    inject_js_into_cef_target(&ws_url, &script).await
}

#[tauri::command]
fn cmd_send_desktop_notification(title: String, body: String) -> Result<(), String> {
    let clean_title: String = title
        .chars()
        .filter(|c| !c.is_control())
        .take(120)
        .collect();
    let clean_body: String = body
        .chars()
        .filter(|c| !c.is_control() || *c == '\n')
        .take(400)
        .collect();
    if clean_title.is_empty() || clean_body.is_empty() {
        return Ok(());
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let ps_script = "Add-Type -AssemblyName System.Windows.Forms; \
            Add-Type -AssemblyName System.Drawing; \
            $n = New-Object System.Windows.Forms.NotifyIcon; \
            $n.Icon = [System.Drawing.SystemIcons]::Information; \
            $n.BalloonTipIcon = [System.Windows.Forms.ToolTipIcon]::Info; \
            $n.BalloonTipTitle = $env:STEAM_HELPER_NOTIFY_TITLE; \
            $n.BalloonTipText = $env:STEAM_HELPER_NOTIFY_BODY; \
            $n.Visible = $true; \
            $n.ShowBalloonTip(5000); \
            Start-Sleep -Milliseconds 5200; \
            $n.Dispose()";
        std::process::Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                ps_script,
            ])
            .env("STEAM_HELPER_NOTIFY_TITLE", clean_title)
            .env("STEAM_HELPER_NOTIFY_BODY", clean_body)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("无法发送 Windows 桌面通知: {e}"))?;
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (clean_title, clean_body);
        Ok(())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(StateStore::default())
        .manage(steam_extensions::store_list::SteamStoreList::default())
        .manage(SteamMarketClient::new())
        .manage(skinport::Market::default())
        .manage(steam_inventory::SteamInventory::default())
        .manage(steam_history::SteamHistoryClient::default())
        .manage(csqaq::Csqaq::default())
        .manage(sales_history::SalesHistory::default())
        .invoke_handler(tauri::generate_handler![
            steam_api::item_thumbnail,
            skinport::skinport_prices,
            steam_inventory::steam_public_cs2_inventory,
            steam_inventory::steam_my_cs2_inventory,
            steam_history::cmd_open_steam_login_window,
            steam_history::cmd_logout_steam_session,
            steam_history::cmd_steam_history_status,
            steam_history::cmd_fetch_steam_official_history,
            csqaq::csqaq_set_token,
            csqaq::csqaq_status,
            csqaq::csqaq_credential_status,
            csqaq::csqaq_quotes,
            csqaq::csqaq_ranking,
            csqaq::csqaq_bid,
            csqaq::csqaq_watch_book,
            csqaq::csqaq_chart,
            sales_history::skinport_sales_history,
            calc_fee_from_buyer,
            calc_fee_from_received,
            ledger_backup::ledger_backups,
            ledger_backup::read_ledger_backup,
            load_app_state,
            save_app_state,
            export_ics_reminders,
            fetch_steam_order_book,
            fetch_steam_market_price,
            cmd_get_steam_environment,
            cmd_set_steam_cef_port,
            cmd_scan_steam_extensions,
            cmd_generate_builtin_extension,
            cmd_prepare_extension,
            cmd_pick_extension,
            cmd_prepare_extension_marker,
            cmd_open_extension_destination,
            cmd_publish_steam_store_list,
            cmd_open_in_steam,
            cmd_open_folder,
            cmd_open_steam_market_history,
            cmd_open_csqaq_page,
            cmd_launch_steam_cef_debug,
            cmd_fetch_cef_targets,
            cmd_inject_cef_script,
            cmd_send_desktop_notification,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
