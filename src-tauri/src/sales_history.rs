use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct SalesWindow {
    median: Option<f64>,
    volume: Option<u64>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct SalesSummary {
    last_24_hours: Option<SalesWindow>,
    last_7_days: Option<SalesWindow>,
    last_30_days: Option<SalesWindow>,
}

#[derive(Deserialize)]
struct SaleRow {
    market_hash_name: String,
    currency: String,
    version: Option<String>,
    #[serde(flatten)]
    summary: SalesSummary,
}

#[derive(Clone, Serialize)]
pub struct HistoryBatch {
    entries: HashMap<String, SalesSummary>,
    fetched_at: String,
}

#[derive(Default)]
struct CacheEntry {
    latest: Option<(Instant, Vec<String>, HistoryBatch)>,
    last_failure: Option<Instant>,
}

#[derive(Default)]
pub struct SalesHistory(Mutex<HashMap<String, CacheEntry>>);

fn decode(data: &[u8], currency: &str, names: &[String]) -> Result<HistoryBatch, String> {
    let rows: Vec<SaleRow> = serde_json::from_slice(data)
        .map_err(|e| format!("Skinport 成交摘要格式异常：{e}"))?;
    let entries = rows.into_iter()
        .filter(|row| row.currency == currency && row.version.is_none() && names.contains(&row.market_hash_name))
        .map(|row| (row.market_hash_name, row.summary))
        .collect();
    Ok(HistoryBatch { entries, fetched_at: chrono::Utc::now().to_rfc3339() })
}

impl SalesHistory {
    async fn query(&self, currency: &str, mut names: Vec<String>) -> Result<HistoryBatch, String> {
        if !matches!(currency, "CNY" | "USD") || names.is_empty() || names.len() > 32 ||
            names.iter().any(|n| n.is_empty() || n.len() > 160 || n.contains(',') || n.chars().any(char::is_control)) {
            return Err("历史报价请求包含无效币种或饰品".into());
        }
        names.sort_unstable();
        names.dedup();
        let mut cache = self.0.lock().await;
        let state = cache.entry(currency.to_owned()).or_default();
        if let Some((time, cached_names, batch)) = &state.latest {
            if *cached_names == names && time.elapsed() < Duration::from_secs(300) {
                return Ok(batch.clone());
            }
            if time.elapsed() < Duration::from_secs(120) {
                return Err("历史数据查询过于频繁，请稍后重试".into());
            }
        }
        if state.last_failure.is_some_and(|t| t.elapsed() < Duration::from_secs(120)) {
            return Err("历史数据暂不可用，请两分钟后重试".into());
        }

        let result = async {
            let response = reqwest::Client::new()
                .get("https://api.skinport.com/v1/sales/history")
                .query(&[("app_id", "730"), ("currency", currency), ("market_hash_name", &names.join(","))])
                .header("Accept-Encoding", "br")
                .timeout(Duration::from_secs(25))
                .send().await.and_then(|r| r.error_for_status())
                .map_err(|e| format!("Skinport 成交摘要查询失败：{e}"))?;
            let brotli = response.headers().get("content-encoding").is_some_and(|v| v == "br");
            let bytes = response.bytes().await.map_err(|e| e.to_string())?;
            let code = currency.to_owned();
            let wanted = names.clone();
            tokio::task::spawn_blocking(move || {
                if brotli {
                    use std::io::Read;
                    let mut json = Vec::new();
                    brotli::Decompressor::new(bytes.as_ref(), 4096).take(4 * 1024 * 1024)
                        .read_to_end(&mut json).map_err(|e| e.to_string())?;
                    decode(&json, &code, &wanted)
                } else {
                    decode(&bytes, &code, &wanted)
                }
            }).await.map_err(|e| e.to_string())?
        }.await;
        match result {
            Ok(batch) => {
                state.latest = Some((Instant::now(), names, batch.clone()));
                state.last_failure = None;
                Ok(batch)
            }
            Err(error) => {
                state.last_failure = Some(Instant::now());
                Err(error)
            }
        }
    }
}

#[tauri::command]
pub async fn skinport_sales_history(
    history: tauri::State<'_, SalesHistory>,
    currency: String,
    names: Vec<String>,
) -> Result<HistoryBatch, String> {
    history.query(&currency, names).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_periods_without_conflating_missing_and_zero_volume() {
        let payload = br#"[
            {"market_hash_name":"A","currency":"CNY","last_24_hours":{"median":null,"volume":0},"last_7_days":{"median":1.2,"volume":18}},
            {"market_hash_name":"A","currency":"USD","last_7_days":{"median":9,"volume":22}},
            {"market_hash_name":"A","currency":"CNY","version":"Ruby","last_7_days":{"median":10,"volume":30}},
            {"market_hash_name":"B","currency":"CNY","last_7_days":{"median":5,"volume":10}}
        ]"#;
        let batch = decode(payload, "CNY", &["A".into()]).unwrap();
        assert_eq!(batch.entries.len(), 1);
        let a = &batch.entries["A"];
        assert_eq!(a.last_24_hours.as_ref().unwrap().volume, Some(0));
        assert_eq!(a.last_7_days.as_ref().unwrap().median, Some(1.2));
        assert!(a.last_30_days.is_none());
    }

    #[tokio::test]
    #[ignore = "public API live check"]
    async fn live_history() {
        let name = "Revolution Case";
        let history = SalesHistory::default();
        let a = history.query("CNY", vec![name.into()]).await.unwrap();
        assert!(a.entries[name].last_7_days.as_ref().unwrap().volume.unwrap() > 0);
        let b = history.query("CNY", vec![name.into()]).await.unwrap();
        assert_eq!(a.fetched_at, b.fetched_at);
    }
}
