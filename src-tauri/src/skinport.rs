use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

#[derive(Deserialize)]
struct Listing {
    market_hash_name: String,
    version: Option<String>,
    currency: String,
    quantity: u64,
    min_price: Option<f64>,
}

#[derive(Clone, Serialize)]
pub struct Price {
    price: f64,
    quantity: u64,
    fetched: String,
}

type Prices = HashMap<String, Price>;

#[derive(Default)]
pub struct Market(Mutex<HashMap<String, (Instant, Prices)>>);

fn decode(data: &[u8], currency: &str) -> Result<Prices, String> {
    let rows: Vec<Listing> =
        serde_json::from_reader(data).map_err(|e| format!("Skinport 数据格式异常：{e}"))?;
    let fetched = chrono::Utc::now().to_rfc3339();
    let mut result = Prices::new();
    for row in rows {
        if row.quantity == 0 || row.currency != currency || row.version.is_some() {
            continue;
        }
        if let Some(price) = row.min_price.filter(|n| *n > 0.0) {
            result.insert(
                row.market_hash_name,
                Price {
                    price,
                    quantity: row.quantity,
                    fetched: fetched.clone(),
                },
            );
        }
    }
    Ok(result)
}

impl Market {
    async fn query(&self, currency: &str, names: &[String]) -> Result<Prices, String> {
        if !matches!(currency, "CNY" | "USD") {
            return Err("币种错误".into());
        }
        let mut cache = self.0.lock().await;
        if !cache
            .get(currency)
            .is_some_and(|(t, _)| t.elapsed() < Duration::from_secs(300))
        {
            let response = reqwest::Client::new()
                .get(format!(
                    "https://api.skinport.com/v1/items?app_id=730&currency={currency}&tradable=1"
                ))
                .header("Accept-Encoding", "br")
                .timeout(Duration::from_secs(35))
                .send()
                .await
                .and_then(|r| r.error_for_status())
                .map_err(|e| format!("Skinport 查询失败：{e}"))?;
            let compressed = response
                .headers()
                .get("content-encoding")
                .is_some_and(|v| v == "br");
            let bytes = response.bytes().await.map_err(|e| e.to_string())?;
            let code = currency.to_owned();
            let prices = tokio::task::spawn_blocking(move || {
                if compressed {
                    use std::io::Read;
                    let mut json = Vec::new();
                    brotli::Decompressor::new(bytes.as_ref(), 65536)
                        .take(64 * 1024 * 1024)
                        .read_to_end(&mut json)
                        .map_err(|e| e.to_string())?;
                    decode(&json, &code)
                } else {
                    decode(&bytes, &code)
                }
            })
            .await
            .map_err(|e| e.to_string())??;
            if prices.is_empty() {
                return Err("Skinport 未返回该币种的报价".into());
            }
            cache.insert(currency.to_owned(), (Instant::now(), prices));
        }
        let all = &cache[currency].1;
        Ok(names
            .iter()
            .filter_map(|n| all.get(n).map(|q| (n.clone(), q.clone())))
            .collect())
    }
}

#[tauri::command]
pub async fn skinport_prices(
    market: tauri::State<'_, Market>,
    currency: String,
    names: Vec<String>,
) -> Result<HashMap<String, Price>, String> {
    market.query(&currency, &names).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn filters_invalid_offers() {
        let rows = br#"[
          {"market_hash_name":"A","quantity":2,"min_price":1.5,"currency":"CNY"},
          {"market_hash_name":"B","quantity":0,"min_price":null,"currency":"CNY"},
          {"market_hash_name":"C","quantity":1,"min_price":1,"currency":"USD"},
          {"market_hash_name":"D","quantity":1,"min_price":1,"currency":"CNY","version":"Ruby"}
        ]"#;
        let data = decode(rows, "CNY").unwrap();
        assert_eq!(data.len(), 1);
        assert_eq!(data["A"].price, 1.5);
    }

    #[tokio::test]
    #[ignore = "requires live market access"]
    async fn live_markets() {
        let name = "Revolution Case";
        let steam = crate::steam_api::SteamMarketClient::new();
        let result = steam
            .fetch_price_overview(730, name, 23, false)
            .await
            .unwrap();
        println!("Steam {:?} {:?}", result.lowest_price, result.volume);
        assert!(result.lowest_price.unwrap() > 0.0);
        let data = Market::default()
            .query("CNY", &[name.to_string()])
            .await
            .unwrap();
        println!("Skinport {} {}", data[name].price, data[name].quantity);
    }
}
