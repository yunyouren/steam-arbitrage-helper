use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MarketPriceResult {
    pub appid: u32,
    pub market_hash_name: String,
    pub currency: u32,
    pub lowest_price: Option<f64>,
    pub lowest_price_raw: Option<String>,
    pub median_price: Option<f64>,
    pub median_price_raw: Option<String>,
    pub volume: Option<u64>,
    pub book: Option<OrderBook>,
    pub book_error: Option<String>,
    pub from_cache: bool,
    pub fetched_at: String,
}

#[derive(Debug, Deserialize)]
struct SteamPriceOverviewResp {
    success: bool,
    lowest_price: Option<String>,
    median_price: Option<String>,
    volume: Option<String>,
}

struct CacheEntry {
    result: MarketPriceResult,
    stored_at: Instant,
}

pub struct SteamMarketClient {
    http: reqwest::Client,
    cache: Mutex<HashMap<String, CacheEntry>>,
    public_books: Mutex<HashMap<String, (Instant, OrderBook)>>,
    cooldown: Mutex<Option<Instant>>,
    last_request: Mutex<Option<Instant>>,
}

impl SteamMarketClient {
    pub fn new() -> Self {
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
            .timeout(Duration::from_secs(12))
            .build()
            .expect("failed to build reqwest client");
        Self {
            http,
            cache: Mutex::new(HashMap::new()),
            public_books: Mutex::new(HashMap::new()),
            cooldown: Mutex::new(None),
            last_request: Mutex::new(None),
        }
    }

    fn backoff(&self) {
        *self.cooldown.lock().unwrap() = Some(Instant::now() + Duration::from_secs(60));
    }

    async fn wait_slot(&self) -> Result<(), String> {
        // Gentle rate limiting: 2.5s between live Steam requests to prevent HTTP 429
        let wait_duration = {
            let mut last = self.last_request.lock().unwrap_or_else(|e| e.into_inner());
            let now = Instant::now();
            let slot = last
                .map(|prev| prev + Duration::from_millis(2500))
                .unwrap_or(now)
                .max(now);
            *last = Some(slot);
            slot.checked_duration_since(now)
        };
        if let Some(d) = wait_duration {
            tokio::time::sleep(d).await;
        }

        if self
            .cooldown
            .lock()
            .unwrap()
            .is_some_and(|until| until > Instant::now())
        {
            return Err("Steam 限流 (429)，请稍后重试".into());
        }
        Ok(())
    }

    pub async fn order_book(
        &self,
        appid: u32,
        name: &str,
        session: Option<reqwest::header::HeaderValue>,
    ) -> Result<OrderBook, String> {
        let key = format!("{appid}:{name}");
        let public = session.is_none();
        if public {
            let cache = self.public_books.lock().unwrap();
            if let Some((at, book)) = cache.get(&key) {
                if at.elapsed() < Duration::from_secs(30) {
                    return Ok(book.clone());
                }
            }
        }
        self.wait_slot().await?;
        let qp = serde_json::json!([appid, name]).to_string();
        let mut req = self
            .http
            .get("https://steamcommunity.com/market/orderbook")
            .query(&[("q", "Load"), ("qp", qp.as_str())]);
        if let Some(cookie) = session {
            req = req.header(reqwest::header::COOKIE, cookie);
        }
        let resp = req.send().await.map_err(|_| "订单簿连接失败")?;
        if resp.status().as_u16() == 429 {
            self.backoff();
            return Err("订单簿限流 (429)，请稍后重试".into());
        }
        let data = resp
            .error_for_status()
            .map_err(|_| "订单簿暂不可用")?
            .json::<serde_json::Value>()
            .await
            .map_err(|_| "订单簿响应异常")?;
        let mut book = parse_book(&data)?;
        book.signed_in_request = !public;
        if public {
            let mut cache = self.public_books.lock().unwrap();
            cache.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(30));
            cache.insert(key, (Instant::now(), book.clone()));
        }
        Ok(book)
    }

    pub async fn fetch_price_overview(
        &self,
        appid: u32,
        market_hash_name: &str,
        currency: u32, // 23 = CNY, 1 = USD
        force_refresh: bool,
    ) -> Result<MarketPriceResult, String> {
        let key = format!("{appid}:{currency}:{market_hash_name}");

        if !force_refresh {
            if let Ok(guard) = self.cache.lock() {
                if let Some(entry) = guard.get(&key) {
                    if entry.stored_at.elapsed() < Duration::from_secs(600) {
                        let mut cached = entry.result.clone();
                        cached.from_cache = true;
                        return Ok(cached);
                    }
                }
            }
        }

        self.wait_slot().await?;
        let encoded = urlencoding::encode(market_hash_name);
        let url = format!(
            "https://steamcommunity.com/market/priceoverview/?appid={appid}&currency={currency}&market_hash_name={encoded}"
        );

        let resp = self
            .http
            .get(&url)
            .send()
            .await
            .map_err(|e| format!("请求 Steam 市场失败（请检查网络/代理）: {e}"))?;

        if resp.status().as_u16() == 429 {
            self.backoff();
            return Err("Steam 接口触发限流 (429)，请等待 1 分钟后再试".to_string());
        }
        if !resp.status().is_success() {
            return Err(format!("Steam 接口返回错误状态码: {}", resp.status()));
        }

        let parsed: SteamPriceOverviewResp = resp
            .json()
            .await
            .map_err(|e| format!("解析 Steam 市场响应失败: {e}"))?;

        if !parsed.success {
            return Err(
                "未查询到该饰品，请确认英文市场全称（market_hash_name）与游戏 AppID 是否正确"
                    .to_string(),
            );
        }

        let result = MarketPriceResult {
            appid,
            market_hash_name: market_hash_name.to_string(),
            currency,
            lowest_price: parsed.lowest_price.as_deref().and_then(parse_price_string),
            lowest_price_raw: parsed.lowest_price,
            median_price: parsed.median_price.as_deref().and_then(parse_price_string),
            median_price_raw: parsed.median_price,
            volume: parsed.volume.as_deref().and_then(parse_volume_string),
            book: None,
            book_error: None,
            from_cache: false,
            fetched_at: chrono::Utc::now().to_rfc3339(),
        };

        if let Ok(mut guard) = self.cache.lock() {
            if guard.len() > 200 {
                guard.retain(|_, v| v.stored_at.elapsed() < Duration::from_secs(600));
            }
            guard.insert(
                key,
                CacheEntry {
                    result: result.clone(),
                    stored_at: Instant::now(),
                },
            );
        }

        Ok(result)
    }
}

pub fn parse_price_string(raw: &str) -> Option<f64> {
    // Handles formats like "¥ 125.50", "¥ 1,200", "$1,234.56", "12,50 €"
    let cleaned: String = raw
        .chars()
        .filter(|c| c.is_ascii_digit() || *c == '.' || *c == ',')
        .collect();
    if cleaned.is_empty() {
        return None;
    }
    let normalized = if cleaned.contains('.') {
        cleaned.replace(',', "")
    } else if cleaned.matches(',').count() == 1 {
        let mut parts = cleaned.splitn(2, ',');
        let _left = parts.next().unwrap_or("");
        let right = parts.next().unwrap_or("");
        // 1-2 digits after comma (e.g. "12,50") is a decimal separator; 3 digits ("1,200") is a thousand separator
        if !right.is_empty() && right.len() <= 2 {
            cleaned.replace(',', ".")
        } else {
            cleaned.replace(',', "")
        }
    } else {
        cleaned.replace(',', "")
    };
    normalized.parse::<f64>().ok()
}

pub fn parse_volume_string(raw: &str) -> Option<u64> {
    let cleaned: String = raw.chars().filter(|c| c.is_ascii_digit()).collect();
    cleaned.parse::<u64>().ok()
}

#[cfg(test)]
mod tests {
    #[tokio::test]
    #[ignore = "live Steam public market"]
    async fn public_steam_book() {
        let client = SteamMarketClient::new();
        let book = client.order_book(730, "Fever Case", None).await.unwrap();
        println!("{book:?}");
        assert!(book.currency > 0 && book.bid_cents > 0 && book.quantity.is_some());
    }

    use super::*;

    #[test]
    fn test_parse_price() {
        assert_eq!(parse_price_string("¥ 125.50"), Some(125.50));
        assert_eq!(parse_price_string("¥ 1,200"), Some(1200.0));
        assert_eq!(parse_price_string("$1,500"), Some(1500.0));
        assert_eq!(parse_price_string("$1,234.56"), Some(1234.56));
        assert_eq!(parse_price_string("12,50 €"), Some(12.50));
        assert_eq!(parse_volume_string("1,452"), Some(1452));
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OrderBook {
    currency: u32,
    #[serde(default)]
    signed_in_request: bool,
    bid_cents: u64,
    quantity: Option<u64>,
    ask_cents: u64,
    buy_total: u64,
    sell_total: u64,
    fetched_at: String,
}

fn parse_book(raw: &serde_json::Value) -> Result<OrderBook, String> {
    let payload = &raw["data"];
    if payload["success"] != true {
        return Err("Steam 暂无订单簿".into());
    }
    let data = &payload["data"];
    let number = |key: &str| data[key].as_u64().ok_or("订单簿字段异常");
    let bid = number("amtMaxBuyOrder")?;
    let buy_total = number("cBuyOrders")?;
    if bid > 0 && buy_total == 0 {
        return Err("订单簿数量异常".into());
    }
    // Validate the snapshot but keep only the quantity available at the best price.
    let mut quantity = None;
    if let Some(levels) = data["rgCompactBuyOrders"].as_array() {
        let mut total = 0u64;
        let mut seen = HashSet::new();
        for row in levels.chunks_exact(2) {
            let (Some(price), Some(qty)) = (row[0].as_u64(), row[1].as_u64()) else {
                return Err("订单簿档位格式异常".into());
            };
            if price == 0 || price > bid || qty == 0 || qty > buy_total - total {
                return Err("订单簿深度异常".into());
            }
            if !seen.insert(price) {
                return Err("订单簿档位重复".into());
            }
            total += qty;
            if price == bid {
                quantity = Some(qty);
            }
        }
        if levels.len() % 2 != 0 || (!levels.is_empty() && quantity.is_none()) {
            return Err("订单簿档位不完整".into());
        }
    }
    Ok(OrderBook {
        signed_in_request: false,
        currency: u32::try_from(number("eCurrency")?).map_err(|_| "币种异常")?,
        bid_cents: bid,
        quantity,
        ask_cents: number("amtMinSellOrder")?,
        buy_total,
        sell_total: number("cSellOrders")?,
        fetched_at: chrono::Utc::now().to_rfc3339(),
    })
}

#[test]
fn order_book_matches_quantity_by_price() {
    let mut raw = serde_json::json!({"data":{"success":true,"data":{"eCurrency":29,"amtMaxBuyOrder":554,"amtMinSellOrder":556,"cBuyOrders":600,"cSellOrders":78,"rgCompactBuyOrders":[534,202,554,15]}}});
    let book = parse_book(&raw).unwrap();
    assert_eq!(
        (book.currency, book.bid_cents, book.quantity),
        (29, 554, Some(15))
    );
    for invalid in [
        vec![554, 15, 554, 1],
        vec![534, 202],
        vec![554, 15, 534],
        vec![554, 15, 534, 586],
    ] {
        raw["data"]["data"]["rgCompactBuyOrders"] = invalid.into();
        assert!(parse_book(&raw).is_err());
    }
    raw["data"]["data"]["rgCompactBuyOrders"] = serde_json::json!([]);
    assert_eq!(parse_book(&raw).unwrap().quantity, None);
    raw["data"]["data"]["cBuyOrders"] = 0.into();
    assert!(parse_book(&raw).is_err());
    assert!(parse_book(&serde_json::Value::Null).is_err());
}

#[test]
fn older_order_books_keep_the_top_quote_when_resaved() {
    let old = serde_json::json!({
        "currency": 23, "signed_in_request": true, "bid_cents": 554, "quantity": 15,
        "ask_cents": 556, "buy_total": 600, "sell_total": 78, "fetched_at": "2026-12-19T08:00:00Z",
        "bids": [[554,15],[534,202]]
    });
    let book: OrderBook = serde_json::from_value(old.clone()).unwrap();
    let mut expected = old;
    expected.as_object_mut().unwrap().remove("bids");
    assert_eq!(serde_json::to_value(book).unwrap(), expected);
}

// Public images use the redirect-free client, without account cookies or API credentials.
#[tauri::command]
pub async fn item_thumbnail(client: tauri::State<'_, SteamMarketClient>, url: String) -> Result<Vec<u8>, String> {
    let url = crate::csqaq::rank_image(Some(&url)).ok_or("不支持的图片地址")?;
    let mut response = client.http.get(url).timeout(Duration::from_secs(6))
        .send().await.map_err(|_| "图片请求失败")?;
    if !response.status().is_success() { return Err("暂无图片".into()); }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "图片读取失败")? {
        if bytes.len() + chunk.len() > 512 * 1024 { return Err("图片过大".into()); }
        bytes.extend_from_slice(&chunk);
    }
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") || bytes.starts_with(&[0xff,0xd8,0xff])
        || (bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP")) {
        Ok(bytes)
    } else {
        Err("图片格式无效".into())
    }
}
