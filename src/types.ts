export type CurrencyCode = "CNY" | "USD";
export type LedgerStatus = "locked" | "ready" | "listed" | "sold";

export interface LedgerItem {
  currency: CurrencyCode;
  publisher_rate: number;
  sold_at?: string | null;
  id: string;
  name: string;
  market_hash_name: string;
  appid: number;
  game_label: string;
  platform: string;
  buy_price: number;
  quantity: number;
  expected_sell_price: number;
  current_market_price: number | null;
  sold_price: number | null;
  sold_net_received: number | null;
  bought_at: string; // ISO 8601
  cooldown_days: number;
  unlock_unverified?: boolean;
  status: LedgerStatus;
  notes: string;
}

export interface Quote {
  provider?: "CSQAQ" | null;
  time: string;
  price: number;
  volume: number | null;
}

export interface WatchItem {
  id: string;
  currency: CurrencyCode;
  name: string;
  zh_name?: string | null;
  appid: number;
  cost: number;
  target_sell_price?: number | null;
  stop_loss_price?: number | null;
  icon_url?: string | null;
  cost_source?: string | null;
  cost_fetched_at?: string | null;
  cost_error?: string | null;
  steam_book?: SteamOrderBook | null;
  book_error?: string | null;
  watch_bid?: import("./utils/csqaq").SteamBid | null;
  rate: number;
  history: Quote[];
  error: string | null;
}

export interface AppStateData {
  watchlist?: WatchItem[];
  ledger: LedgerItem[];
  currency: CurrencyCode;
  target_discount: number;
}

export interface SteamOrderBook {
  signed_in_request?: boolean;
  currency: number;
  bid_cents: number;
  ask_cents: number;
  quantity: number | null;
  buy_total: number;
  sell_total: number;
  fetched_at: string;
}

export interface MarketPriceResult {
  book?: SteamOrderBook | null;
  book_error?: string | null;
  appid: number;
  market_hash_name: string;
  currency: number;
  lowest_price: number | null;
  lowest_price_raw: string | null;
  median_price: number | null;
  median_price_raw: string | null;
  volume: number | null;
  from_cache: boolean;
  fetched_at: string;
}

export interface SteamExtensionInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  enabled: boolean | null;
  registered: boolean;
  path: string;
  source: "steam_store" | "unpacked" | string;
}

export interface ExtensionPackage {
  path: string;
  name: string;
  version: string;
  manifest_version: number;
  minimum_chrome_version: string | null;
  permissions: string[];
  optional_permissions: string[];
  sites: string[];
  crx_unverified: boolean;
}

export interface SteamEnvironmentInfo {
  steam_exe_path: string | null;
  htmlcache_dir: string | null;
  extensions_dir: string | null;
  builtin_extension_dir: string;
  cdp_available: boolean;
  cdp_target_count: number;
  cdp_port?: number | null;
  cdp_preferred_port?: number | null;
  cdp_issue?: string | null;
}

export interface CefTarget {
  id: string;
  title: string;
  url: string;
  target_type: string;
  ws_url: string | null;
}

export const GAME_PRESETS = [
  { appid: 730, label: "CS2", publisherRate: 0.10, defaultCooldown: 7 },
  { appid: 440, label: "TF2 (红钥匙/饰品)", publisherRate: 0.10, defaultCooldown: 0 },
  { appid: 570, label: "Dota 2", publisherRate: 0.10, defaultCooldown: 0 },
  { appid: 252490, label: "Rust", publisherRate: 0.10, defaultCooldown: 7 },
  { appid: 753, label: "Steam 社区物品", publisherRate: 0.10, defaultCooldown: 0 },
] as const;
