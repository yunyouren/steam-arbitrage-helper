use serde::{Deserialize, Serialize};
use std::collections::HashMap;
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
    last_request: Mutex<Option<Instant>>,
}

impl SteamMarketClient {
    pub fn new() -> Self {
        let http = reqwest::Client::builder()
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
            .timeout(Duration::from_secs(12))
            .build()
            .expect("failed to build reqwest client");
        Self {
            http,
            cache: Mutex::new(HashMap::new()),
            last_request: Mutex::new(None),
        }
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

        // Gentle rate limiting: 2.5s between live Steam requests to prevent HTTP 429
        let wait_duration = {
            let mut last = self.last_request.lock().unwrap_or_else(|e| e.into_inner());
            let now = Instant::now();
            let slot = last.map(|prev| prev + Duration::from_millis(2500))
                .unwrap_or(now).max(now);
            *last = Some(slot);
            slot.checked_duration_since(now)
        };
        if let Some(d) = wait_duration {
            tokio::time::sleep(d).await;
        }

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
            return Err("未查询到该饰品，请确认英文市场全称（market_hash_name）与游戏 AppID 是否正确".to_string());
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
