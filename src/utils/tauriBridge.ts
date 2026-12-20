import { invoke } from "@tauri-apps/api/core";
import type {
  AppStateData,
  CefTarget,
  ExtensionPackage,
  LedgerItem,
  MarketPriceResult,
  SteamOrderBook,
  SteamEnvironmentInfo,
  SteamExtensionInfo,
} from "../types";

const LOCAL_STORAGE_KEY = "steam_arbitrage_helper_state_v1";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function loadAppState(): Promise<AppStateData> {
  if (isTauriRuntime()) {
    return invoke<AppStateData>("load_app_state");
  }
  const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
  if (raw) {
    try {
      return JSON.parse(raw) as AppStateData;
    } catch {
      throw new Error("本地台账解析失败，已停止写入");
    }
  }
  return { ledger: [], currency: "CNY", target_discount: 0.78 };
}

export async function saveAppState(data: AppStateData): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("save_app_state", { data });
  }
  localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(data));
}

export const ledgerBackups = () => invoke<string[]>("ledger_backups");
export const readLedgerBackup = (name:string) => invoke<LedgerItem[]>("read_ledger_backup",{name});

export async function exportIcsReminders(items: LedgerItem[]): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("export_ics_reminders", { items });
  }
  throw new Error("请在桌面客户端中导出 .ics 日历提醒文件");
}

export function fetchSteamOrderBook(appid: number, marketHashName: string) {
  return invoke<SteamOrderBook>("fetch_steam_order_book", { appid, marketHashName });
}

export async function fetchSteamMarketPrice(
  appid: number,
  marketHashName: string,
  currency: "CNY" | "USD",
  forceRefresh = false,
  withBook = false
): Promise<MarketPriceResult> {
  const currencyCode = currency === "CNY" ? 23 : 1;
  if (isTauriRuntime()) {
    return invoke<MarketPriceResult>("fetch_steam_market_price", {
      appid,
      marketHashName,
      currency: currencyCode,
      forceRefresh, withBook,
    });
  }
  throw new Error("浏览器预览模式受 CORS 限制，请在 Tauri 桌面客户端中一键拉取 Steam 实时价格");
}

export async function getSteamEnvironment(): Promise<SteamEnvironmentInfo> {
  if (isTauriRuntime()) {
    return invoke<SteamEnvironmentInfo>("cmd_get_steam_environment");
  }
  return {
    steam_exe_path: null,
    htmlcache_dir: null,
    extensions_dir: null,
    builtin_extension_dir: "%LOCALAPPDATA%\\steam-arbitrage-helper\\builtin_extension",
    cdp_available: false,
    cdp_target_count: 0,
  };
}

export async function scanSteamExtensions(): Promise<SteamExtensionInfo[]> {
  if (isTauriRuntime()) {
    return invoke<SteamExtensionInfo[]>("cmd_scan_steam_extensions");
  }
  return [];
}

export async function generateBuiltinExtension(targetDiscount: number): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("cmd_generate_builtin_extension", { targetDiscount });
  }
  throw new Error("请在桌面客户端中生成本地内置扩展");
}

function nativeExtension<T>(command:string,args?:Record<string,unknown>):Promise<T>{
  return isTauriRuntime()?invoke<T>(command,args):Promise.reject(new Error("请在 Windows 桌面版使用 Steam 扩展管理"));
}
export const pickExtension=(folder:boolean)=>nativeExtension<string|null>("cmd_pick_extension",{folder});
export const prepareExtension=(path:string)=>nativeExtension<ExtensionPackage>("cmd_prepare_extension",{path});
export const prepareExtensionMarker=()=>nativeExtension<ExtensionPackage>("cmd_prepare_extension_marker");
export const setSteamCefPort=(port:number|null)=>nativeExtension<void>("cmd_set_steam_cef_port",{port});
export const publishSteamStoreList=(items:Array<{name:string;url:string}>)=>nativeExtension<string>("cmd_publish_steam_store_list",{items});
export const openExtensionDestination=(url:string)=>nativeExtension<void>("cmd_open_extension_destination",{url});

export async function openInSteam(url: string): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("cmd_open_in_steam", { url });
  }
  window.open(url, "_blank");
  return "browser";
}

export async function openFolder(path: string): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("cmd_open_folder", { path });
  }
  throw new Error("仅桌面端支持打开本地文件夹");
}

export async function openSteamMarketHistory():Promise<void> {
  if (isTauriRuntime()) return invoke<void>("cmd_open_steam_market_history");
  window.open("https://steamcommunity.com/market/#tabMyMarketHistory","_blank","noopener,noreferrer");
}

export async function launchSteamCefDebug(): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("cmd_launch_steam_cef_debug");
  }
  throw new Error("仅桌面端支持启动 Steam 调试模式");
}

export async function fetchCefTargets(): Promise<CefTarget[]> {
  if (isTauriRuntime()) {
    return invoke<CefTarget[]>("cmd_fetch_cef_targets");
  }
  return [];
}

export async function injectCefScript(wsUrl: string, script: string): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("cmd_inject_cef_script", { wsUrl, script });
  }
  throw new Error("仅桌面端支持 CEF 脚本注入");
}

export function skinportPrices(currency: "CNY" | "USD", names: string[]) {
  return invoke<Record<string, import("./market").Offer>>("skinport_prices", { currency, names });
}

export function skinportSalesHistory(currency: "CNY" | "USD", names: string[]) {
  if (!isTauriRuntime()) return Promise.reject(new Error("请在 Windows 桌面版查询成交摘要"));
  return invoke<import("./market").SalesHistory>("skinport_sales_history", { currency, names });
}

export interface CsqaqCredentialStatus {
  enabled: boolean;
  remembered: boolean;
  can_remember: boolean;
  storage_error: string | null;
}
export const csqaqLinks = {
  site: "https://csqaq.com/",
  guide: "https://docs.csqaq.com/doc-4588854",
} as const;
export function openCsqaqPage(page: keyof typeof csqaqLinks) {
  return invoke<void>("cmd_open_csqaq_page", {url: csqaqLinks[page]});
}

export function csqaqSetToken(token: string|null, remember = true) {
  if(!isTauriRuntime()) return Promise.reject(new Error("请在 Windows 桌面版填写 CSQAQ 令牌"));
  return invoke<CsqaqCredentialStatus>("csqaq_set_token",{token,remember});
}
export function csqaqCredentialStatus() {
  if (!isTauriRuntime()) return Promise.resolve<CsqaqCredentialStatus>({
    enabled:false, remembered:false, can_remember:false, storage_error:null,
  });
  return invoke<CsqaqCredentialStatus>("csqaq_credential_status");
}
export function csqaqStatus() {
  return isTauriRuntime() ? invoke<boolean>("csqaq_status") : Promise.resolve(false);
}
export function csqaqQuotes(names:string[]) {
  return invoke<Record<string,import("./csqaq").CsqaqQuote>>("csqaq_quotes",{names});
}
export function csqaqChart(name: string, platform: import("./csqaqHistory").ChartPlatform,
  metric: import("./csqaqHistory").ChartMetric, days: import("./csqaqHistory").ChartDays) {
  return invoke<import("./csqaqHistory").ChartSeries>("csqaq_chart", { name, platform, metric, days });
}
export function csqaqWatchBook(name: string) {
  return invoke<import("./csqaq").WatchBook>("csqaq_watch_book", { name });
}
export function csqaqBid(name:string) {
  return invoke<import("./csqaq").SteamBid|null>("csqaq_bid",{name});
}

export function csqaqRanking(filters:import("./hangdao").RankingFilters) {
  return invoke<import("./hangdao").RankingBatch>("csqaq_ranking",{filters});
}

export function readPublicSteamInventory(steamId:string,cursor:string|null) {
  if(!isTauriRuntime())return Promise.reject(new Error("请在桌面版读取公开库存"));
  return invoke<import("./steamImport").InventoryBatch>("steam_public_cs2_inventory",{steamId,cursor});
}

export function readMySteamInventory(cursor: string | null) {
  if (!isTauriRuntime()) return Promise.reject(new Error("请在桌面版读取本人库存"));
  return invoke<import("./steamImport").InventoryBatch>("steam_my_cs2_inventory", { cursor });
}

export interface SteamHistoryStatus {
  webview_logged_in: boolean;
  cef_logged_in: boolean;
  active_source: "steam_webview" | "steam_client_cef" | null;
}

export interface SteamOfficialHistory {
  name: string;
  days: number;
  currency_prefix: string;
  currency_suffix: string;
  source: "steam_webview" | "steam_client_cef";
  price_points: import("./csqaqHistory").ChartPoint[];
  volume_points: import("./csqaqHistory").ChartPoint[];
}

export function openSteamLoginWindow() {
  if (!isTauriRuntime()) return Promise.reject(new Error("请在桌面版打开 Steam 官方登录窗口"));
  return invoke<void>("cmd_open_steam_login_window");
}

export function logoutSteamSession() {
  if (!isTauriRuntime()) return Promise.resolve();
  return invoke<void>("cmd_logout_steam_session");
}

export function steamHistoryStatus(): Promise<SteamHistoryStatus> {
  if (!isTauriRuntime()) {
    return Promise.resolve({ webview_logged_in: false, cef_logged_in: false, active_source: null });
  }
  return invoke<SteamHistoryStatus>("cmd_steam_history_status");
}

export function matchesHistoryCurrency(data: Pick<SteamOfficialHistory, "currency_prefix" | "currency_suffix">,
  currency: "CNY" | "USD") {
  const unit = (data.currency_prefix + data.currency_suffix).replace(/\s/g, "").toUpperCase();
  return currency === "CNY" ? /^(?:CNY|RMB|CN[¥￥]|[¥￥])$/.test(unit) : /^(?:USD|US\$|\$)$/.test(unit);
}

export function fetchSteamOfficialHistory(
  appid: number,
  marketHashName: string,
  days: 7 | 30 | 90 | 180
): Promise<SteamOfficialHistory> {
  if (!isTauriRuntime()) return Promise.reject(new Error("请在桌面版读取 Steam 官方历史"));
  return invoke<SteamOfficialHistory>("cmd_fetch_steam_official_history", {
    appid,
    marketHashName,
    days,
  });
}

export function sendDesktopNotification(title: string, body: string): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("cmd_send_desktop_notification", { title, body });
  }
  if (typeof Notification !== "undefined" && Notification.permission === "granted") {
    new Notification(title, { body });
  }
  return Promise.resolve();
}

export function fetchItemThumbnail(url: string) {
  return invoke<number[]>("item_thumbnail", {url});
}
