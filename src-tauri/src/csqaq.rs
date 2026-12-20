use crate::csqaq_vault::{validated_token, TokenVault};
use chrono::{DateTime, FixedOffset, NaiveDateTime, TimeZone, Utc};
use reqwest::{header::HeaderValue, redirect::Policy, Client, RequestBuilder};
use serde::{Deserialize, Serialize};
use std::{collections::{BTreeMap, HashMap}, time::{Duration, Instant}};
use tokio::sync::Mutex;

const BASE: &str = "https://api.csqaq.com/api/v1";
const BATCH_TTL: Duration = Duration::from_secs(180);
const MAX_REQUEST_BODY: usize = 1024 * 1024;

#[derive(Deserialize)]
struct Envelope<T> { code: u16, data: Option<T> }

#[derive(Deserialize)]
struct UpstreamBatch { success: HashMap<String, UpstreamQuote> }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpstreamQuote {
    good_id: u64,
    market_hash_name: String,
    buff_sell_price: Option<f64>,
    buff_sell_num: Option<u64>,
    yyyp_sell_price: Option<f64>,
    yyyp_sell_num: Option<u64>,
}

#[derive(Deserialize)]
struct UpstreamDetail { goods_info: UpstreamBook }

#[derive(Deserialize)]
struct UpstreamBook {
    id: u64,
    market_hash_name: String,
    buff_sell_price: Option<f64>,
    buff_sell_num: Option<u64>,
    yyyp_sell_price: Option<f64>,
    yyyp_sell_num: Option<u64>,
    steam_sell_price: Option<f64>,
    steam_sell_num: Option<u64>,
    turnover_number: Option<u64>,
    steam_buy_price: Option<f64>,
    steam_buy_num: Option<u64>,
    updated_at: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct Quote {
    pub id: u64,
    pub buff_price: Option<f64>,
    pub buff_quantity: Option<u64>,
    pub yy_price: Option<f64>,
    pub yy_quantity: Option<u64>,
    pub fetched_at: String,
    pub source_at: Option<String>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct SteamBid {
    pub price: f64,
    pub quantity: Option<u64>,
    pub fetched_at: String,
    pub source_at: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct WatchBook {
    name: String,
    source_at: Option<String>,
    quotes: Quote,
    steam_listing: Option<f64>,
    steam_volume: Option<u64>,
    bid: Option<SteamBid>,
}

struct Cache<T> { time: Instant, value: T }
#[derive(Default)]
struct Session {
    token: Option<HeaderValue>,
    remembered: bool,
    storage_error: Option<String>,
    last_call: Option<Instant>,
    blocked_until: Option<Instant>,
    quotes: HashMap<String, Cache<Option<Quote>>>,
    books: HashMap<String, Cache<WatchBook>>,
    charts: HashMap<(u64, u8, String, u16), Cache<ChartSeries>>,
    ranking: Option<(Instant, RankingRequest, RankingBatch)>,
}

pub struct Csqaq { client: Client, session: Mutex<Session>, vault: TokenVault }

#[derive(Serialize)]
pub struct CredentialStatus {
    enabled: bool,
    remembered: bool,
    can_remember: bool,
    storage_error: Option<String>,
}

impl Default for Csqaq {
    fn default() -> Self {
        Self::with_vault(TokenVault::for_app())
    }
}

impl Csqaq {
    fn with_vault(vault: TokenVault) -> Self {
        let session = match vault.load() {
            Ok(token) => Session { remembered: token.is_some(), token, ..Session::default() },
            Err(error) => Session { storage_error: Some(error), ..Session::default() },
        };
        Self {
            client: Client::builder().https_only(true).redirect(Policy::none()).timeout(Duration::from_secs(18))
                .build().expect("CSQAQ TLS client"),
            session: Mutex::new(session),
            vault,
        }
    }

    fn status(&self, session: &Session) -> CredentialStatus {
        CredentialStatus { enabled: session.token.is_some(), remembered: session.remembered,
            can_remember: self.vault.can_remember(), storage_error: session.storage_error.clone() }
    }

    async fn set_token(&self, token: Option<String>, remember: bool) -> Result<CredentialStatus, String> {
        let token = token.as_ref().map(|raw| validated_token(raw.trim().as_bytes())).transpose()?;
        let mut session = self.session.lock().await;
        let store = remember && token.is_some();
        if store || token.is_none() || session.remembered || session.storage_error.is_some() {
            self.vault.replace(if store { token.as_ref() } else { None })?;
        }
        session.token = token;
        session.remembered = store;
        session.storage_error = None;
        session.quotes.clear();
        session.books.clear();
        session.charts.clear();
        session.ranking = None;
        Ok(self.status(&session))
    }
}

fn valid_money(value: Option<f64>) -> Option<f64> {
    value.filter(|v| v.is_finite() && *v > 0.0 && *v < 1e12)
}
fn keep_quote(price: Option<f64>, count: Option<u64>) -> Option<f64> {
    if count == Some(0) { None } else { valid_money(price) }
}
fn provider_time(raw: Option<&str>) -> Option<String> {
    let raw = raw?;
    if let Ok(time) = DateTime::parse_from_rfc3339(raw) {
        return Some(time.to_rfc3339());
    }
    // The service presents its offset-free timestamps in China time.
    let tz = FixedOffset::east_opt(8 * 3600)?;
    let naive = NaiveDateTime::parse_from_str(raw, "%Y-%m-%dT%H:%M:%S%.f")
        .or_else(|_| NaiveDateTime::parse_from_str(raw, "%Y-%m-%d %H:%M:%S%.f")).ok()?;
    Some(tz.from_local_datetime(&naive).single()?.to_rfc3339())
}
fn decode_quote(raw: &UpstreamQuote, expected: &str, fetched: &str) -> Option<Quote> {
    if raw.market_hash_name != expected || raw.good_id == 0 { return None; }
    Some(Quote { id: raw.good_id,
        buff_price: keep_quote(raw.buff_sell_price, raw.buff_sell_num), buff_quantity: raw.buff_sell_num,
        yy_price: keep_quote(raw.yyyp_sell_price, raw.yyyp_sell_num), yy_quantity: raw.yyyp_sell_num,
        fetched_at: fetched.to_owned(), source_at: None })
}
fn decode_bid(raw: &UpstreamBook, id: u64, expected: &str, fetched: &str) -> Result<Option<SteamBid>, String> {
    if raw.id != id || raw.market_hash_name != expected { return Err("CSQAQ 返回的饰品不匹配".into()); }
    Ok(keep_quote(raw.steam_buy_price, raw.steam_buy_num).map(|price| SteamBid {
        price, quantity: raw.steam_buy_num, fetched_at: fetched.to_owned(),
        source_at: provider_time(raw.updated_at.as_deref()),
    }))
}

impl Session {
    async fn call<T: serde::de::DeserializeOwned>(&mut self, request: RequestBuilder) -> Result<T,String> {
        let token = self.token.clone().ok_or("请先在设置中填入 CSQAQ 令牌")?;
        if self.blocked_until.is_some_and(|t| t > Instant::now()) {
            return Err("CSQAQ 正在限流，请稍后再刷新".into());
        }
        let interval = Duration::from_millis(1100);
        if let Some(last) = self.last_call {
            if let Some(wait) = interval.checked_sub(last.elapsed()) { tokio::time::sleep(wait).await; }
        }
        self.last_call = Some(Instant::now());
        let mut response = request.header("apitoken", token).send().await
            .map_err(|_| "CSQAQ 连接失败，请检查网络".to_string())?;
        let status = response.status().as_u16();
        if [429, 503].contains(&status) {
            self.blocked_until=Some(Instant::now()+Duration::from_secs(30));
            return Err("CSQAQ 限流或暂时不可用，请稍后重试".into());
        }
        if [400,401,403].contains(&status) {return Err("CSQAQ 未授权，请检查令牌与本机 IP 白名单".into());}
        if status != 200 {return Err(format!("CSQAQ 查询失败（HTTP {status}）"));}
        let mut body = Vec::new();
        while let Some(bytes) = response.chunk().await.map_err(|_| "CSQAQ 响应中断")? {
            if body.len()+bytes.len() > MAX_REQUEST_BODY {return Err("CSQAQ 响应超出预期大小".into());}
            body.extend_from_slice(&bytes);
        }
        let envelope:Envelope<T> = serde_json::from_slice(&body).map_err(|_| "无法解析 CSQAQ 行情响应")?;
        match envelope.code {
            200 => envelope.data.ok_or_else(|| "CSQAQ 数据为空".into()),
            400|401|403 => Err("CSQAQ 未授权，请检查令牌与本机 IP 白名单".into()),
            429|503 => {
                self.blocked_until=Some(Instant::now()+Duration::from_secs(30));
                Err("CSQAQ 限流或暂时不可用，请稍后重试".into())
            },
            code => Err(format!("CSQAQ 返回错误（{code}）")),
        }
    }
}

#[tauri::command]
pub async fn csqaq_set_token(csqaq: tauri::State<'_, Csqaq>, token: Option<String>, remember: Option<bool>) -> Result<CredentialStatus,String> {
    csqaq.set_token(token, remember.unwrap_or(true)).await
}

#[tauri::command]
pub async fn csqaq_credential_status(csqaq: tauri::State<'_, Csqaq>) -> Result<CredentialStatus, String> {
    let session = csqaq.session.lock().await;
    Ok(csqaq.status(&session))
}

#[tauri::command]
pub async fn csqaq_status(csqaq: tauri::State<'_, Csqaq>) -> Result<bool, String> {
    Ok(csqaq.session.lock().await.token.is_some())
}

#[tauri::command]
pub async fn csqaq_quotes(csqaq: tauri::State<'_, Csqaq>, mut names:Vec<String>) -> Result<HashMap<String,Quote>,String> {
    if names.is_empty() || names.len()>50 ||
        names.iter().any(|name| name.trim()!=name || name.is_empty() || name.len()>480 || name.chars().any(char::is_control)) {
        return Err("一次最多查询 50 个有效饰品名称".into());
    }
    names.sort_unstable();
    names.dedup();
    let mut session=csqaq.session.lock().await;
    if session.token.is_none() {return Err("请先在设置中填入 CSQAQ 令牌".into());}
    session.quotes.retain(|_, v|v.time.elapsed()<BATCH_TTL);
    let missing:Vec<String>=names.iter().filter(|name|!session.quotes.contains_key(*name)).cloned().collect();
    if !missing.is_empty() {
        let result: UpstreamBatch = session.call(csqaq.client.post(format!("{BASE}/goods/getPriceByMarketHashName"))
            .json(&serde_json::json!({"marketHashNameList": &missing}))).await?;
        let at=Utc::now().to_rfc3339();
        for name in missing {
            let row=result.success.get(&name).and_then(|quote| decode_quote(quote,&name,&at));
            session.quotes.insert(name,Cache {time:Instant::now(),value:row});
        }
    }
    Ok(names.iter().filter_map(|name|session.quotes.get(name).and_then(|v|v.value.clone()).map(|v|(name.clone(),v))).collect())
}

fn decode_book(raw: &UpstreamBook, id: u64, name: &str, fetched_at: &str) -> Result<WatchBook, String> {
    let bid = decode_bid(raw, id, name, fetched_at)?;
    Ok(WatchBook {
        name: name.to_owned(),
        source_at: provider_time(raw.updated_at.as_deref()),
        quotes: Quote {
            id, fetched_at: fetched_at.to_owned(), source_at: provider_time(raw.updated_at.as_deref()),
            buff_price: keep_quote(raw.buff_sell_price, raw.buff_sell_num), buff_quantity: raw.buff_sell_num,
            yy_price: keep_quote(raw.yyyp_sell_price, raw.yyyp_sell_num), yy_quantity: raw.yyyp_sell_num,
        },
        steam_listing: keep_quote(raw.steam_sell_price, raw.steam_sell_num),
        steam_volume: raw.turnover_number,
        bid,
    })
}

async fn quote_id(session: &mut Session, client: &Client, name: &str) -> Result<u64,String> {
    if name.is_empty() || name.trim()!=name || name.len()>480 || name.chars().any(char::is_control) {
        return Err("饰品名称无效".into());
    }
    if let Some(id) = session.quotes.get(name).and_then(|q|q.value.as_ref()).map(|q|q.id)
        .or_else(|| session.ranking.as_ref().and_then(|(_,_,batch)|
            batch.rows.iter().find(|row|row.name==name)).map(|row|row.id)) {
        return Ok(id);
    }
    let response: UpstreamBatch = session.call(client.post(format!("{BASE}/goods/getPriceByMarketHashName"))
        .json(&serde_json::json!({"marketHashNameList": [name]}))).await?;
    let quote = response.success.get(name).and_then(|q|decode_quote(q,name,&Utc::now().to_rfc3339()))
        .ok_or("CSQAQ 没有这个饰品的对应记录")?;
    let id=quote.id;
    session.quotes.insert(name.to_owned(),Cache{time:Instant::now(),value:Some(quote)});
    Ok(id)
}

#[tauri::command]
pub async fn csqaq_watch_book(csqaq: tauri::State<'_, Csqaq>, name: String) -> Result<WatchBook,String> {
    let mut session=csqaq.session.lock().await;
    if session.token.is_none() {return Err("请先在设置中填入 CSQAQ 令牌".into());}
    session.books.retain(|_, v|v.time.elapsed()<BATCH_TTL);
    if let Some(cached)=session.books.get(&name) {return Ok(cached.value.clone());}
    let id=quote_id(&mut session,&csqaq.client,&name).await?;
    let res:UpstreamDetail=session.call(csqaq.client.get(format!("{BASE}/info/good")).query(&[("id",id)])).await?;
    let value=decode_book(&res.goods_info,id,&name,&Utc::now().to_rfc3339())?;
    session.books.insert(name,Cache{time:Instant::now(),value:value.clone()});
    Ok(value)
}

#[tauri::command]
pub async fn csqaq_bid(csqaq: tauri::State<'_, Csqaq>, name: String) -> Result<Option<SteamBid>,String> {
    Ok(csqaq_watch_book(csqaq, name).await?.bid)
}

#[derive(Deserialize)]
struct UpstreamChart {
    timestamp: Vec<i64>,
    main_data: Vec<Option<f64>>,
    #[serde(default)]
    num_data: Option<Vec<Option<u64>>>,
}

#[derive(Clone, Debug, Serialize)]
struct ChartPoint {
    at: i64,
    value: Option<f64>,
    quantity: Option<u64>,
}

#[derive(Clone, Serialize)]
pub struct ChartSeries {
    name: String,
    platform: u8,
    metric: String,
    days: u16,
    points: Vec<ChartPoint>,
}

fn chart_points(raw: UpstreamChart, metric: &str, now: i64, days: u16) -> Vec<ChartPoint> {
    let mut points = BTreeMap::new();
    let lower = now - i64::from(days) * 86_400_000;
    for (index, (at, value)) in raw.timestamp.into_iter().zip(raw.main_data).enumerate() {
        if !(lower..=now).contains(&at) { continue; }
        let value = value.filter(|v| v.is_finite() && *v < 1e12 &&
            (if metric == "turnover_number" { *v >= 0.0 && v.fract() == 0.0 } else { *v > 0.0 }));
        let quantity = if metric == "sell_price" {
            raw.num_data.as_ref().and_then(|values| values.get(index)).copied().flatten()
        } else { None };
        let point = ChartPoint { at, value, quantity };
        // A later duplicate is allowed to replace a valid point only with a valid value.
        if value.is_some() || !points.contains_key(&at) { points.insert(at, point); }
    }
    points.into_values().collect()
}

#[tauri::command]
pub async fn csqaq_chart(csqaq: tauri::State<'_, Csqaq>, name: String, platform: u8,
    metric: String, days: u16) -> Result<ChartSeries, String> {
    if name.is_empty() || name.trim()!=name || name.len()>480 || name.chars().any(char::is_control)
        || !matches!(platform, 1..=3) || !matches!(days, 7 | 30 | 90 | 180)
        || !(matches!(metric.as_str(), "sell_price" | "buy_price")
            || (metric == "turnover_number" && platform == 3)) {
        return Err("图表筛选参数无效".into());
    }
    let mut session = csqaq.session.lock().await;
    if session.token.is_none() { return Err("请先在设置中填入 CSQAQ 令牌".into()); }
    let id=quote_id(&mut session,&csqaq.client,&name).await?;
    let cache_key = (id, platform, metric.clone(), days);
    session.charts.retain(|_, entry| entry.time.elapsed() < Duration::from_secs(600));
    if let Some(cached) = session.charts.get(&cache_key) {
        if cached.value.name == name { return Ok(cached.value.clone()); }
    }
    let raw: UpstreamChart = session.call(csqaq.client.post(format!("{BASE}/info/chart"))
        .json(&serde_json::json!({"good_id":id, "platform":platform,
            "key":metric, "period":days, "style":"all_style"}))).await?;
    let points = chart_points(raw, &metric, Utc::now().timestamp_millis(), days);
    let series = ChartSeries {name, platform, metric, days, points};
    if session.charts.len() >= 24 {
        if let Some(oldest) = session.charts.iter().min_by_key(|(_, v)|v.time).map(|(k,_)|k.clone()) {
            session.charts.remove(&oldest);
        }
    }
    session.charts.insert(cache_key, Cache {time:Instant::now(),value:series.clone()});
    Ok(series)
}

#[derive(Clone, Deserialize, PartialEq)]
pub struct RankingRequest {
    page: u32,
    platforms: String,
    sell_basis: String,
    min_buy: f64,
    max_buy: f64,
    min_volume: u32,
}

impl RankingRequest {
    fn payload(&self) -> Result<serde_json::Value, String> {
        if !(1..=100).contains(&self.page) ||
            !matches!(self.platforms.as_str(), "BUFF-YYYP" | "BUFF" | "YYYP") ||
            !matches!(self.sell_basis.as_str(), "listing" | "bid") ||
            !self.min_buy.is_finite() || !self.max_buy.is_finite() ||
            self.min_buy < 0.01 || self.max_buy < self.min_buy || self.max_buy > 10_000_000.0 ||
            self.min_volume > 100_000_000 {
            return Err("排行筛选不合法，请检查页码、预算和日成交量".into());
        }
        // res=0 means estimating Steam Wallet proceeds, not placing or submitting any order.
        Ok(serde_json::json!({
            "page_index": self.page, "res": 0, "platforms": self.platforms,
            "sort_by": if self.sell_basis == "bid" {1} else {0},
            "min_price": self.min_buy, "max_price": self.max_buy, "turnover": self.min_volume
        }))
    }
}

#[derive(Deserialize)]
struct UpstreamRank {
    id: u64,
    market_hash_name: String,
    name: Option<String>,
    img: Option<String>,
    buff_id: Option<u64>,
    yyyp_id: Option<u64>,
    buff_sell_price: Option<f64>,
    buff_sell_num: Option<u64>,
    yyyp_sell_price: Option<f64>,
    yyyp_sell_num: Option<u64>,
    steam_sell_price: Option<f64>,
    steam_sell_num: Option<u64>,
    steam_buy_price: Option<f64>,
    steam_buy_num: Option<u64>,
    turnover_number: Option<u64>,
    updated_at: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct RankedItem {
    id: u64, name: String, label: String,
    image_url: Option<String>,
    buff_id: Option<u64>, yy_id: Option<u64>,
    buy_quotes: Quote,
    steam_listing: Option<f64>, steam_bid: Option<SteamBid>,
    volume: Option<u64>, source_at: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct RankingBatch {
    rows: Vec<RankedItem>,
    fetched_at: String,
}

pub(crate) fn rank_image(raw: Option<&str>) -> Option<String> {
    let raw=raw?;
    if raw.len()>1800 { return None; }
    let url=reqwest::Url::parse(raw).ok()?;
    if url.scheme()!="https" || !url.username().is_empty() || url.password().is_some() ||
       url.port_or_known_default()!=Some(443) || url.fragment().is_some() { return None; }
    let host=url.host_str()?;
    let path=url.path();
    let allowed=match host {
        "g.fp.ps.netease.com" => path.starts_with("/market/file/"),
        "market.fp.ps.netease.com" => path.strip_prefix("/file/").is_some_and(|key|
            !key.is_empty() && key.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c,b'_'|b'-'))),
        "community.akamai.steamstatic.com" | "community.fastly.steamstatic.com" |
        "community.cloudflare.steamstatic.com" | "community.steamstatic.com" => path.starts_with("/economy/image/"),
        _ => false,
    };
    allowed.then(||url.to_string())
}

fn rank_rows(mut raws: Vec<UpstreamRank>, fetched_at: &str) -> Vec<RankedItem> {
    use std::collections::HashSet;
    let mut known = HashSet::new();
    raws.truncate(250);
    raws.into_iter().filter_map(|raw| {
        let name = raw.market_hash_name.trim().to_owned();
        if raw.id == 0 || name.is_empty() || name.len() > 480 || name.chars().any(char::is_control) ||
            ["__proto__", "prototype", "constructor"].contains(&name.as_str()) || !known.insert(name.clone()) { return None; }
        let source_at = provider_time(raw.updated_at.as_deref());
        let bid = keep_quote(raw.steam_buy_price, raw.steam_buy_num).map(|price| SteamBid {
            price, quantity: raw.steam_buy_num, fetched_at: fetched_at.to_owned(), source_at: source_at.clone()
        });
        Some(RankedItem {
            id: raw.id,
            image_url: rank_image(raw.img.as_deref()),
            label: raw.name.filter(|label| !label.trim().is_empty() && label.len() <= 480).unwrap_or_else(||name.clone()),
            name,
            buff_id: raw.buff_id.filter(|n|*n>0), yy_id: raw.yyyp_id.filter(|n|*n>0),
            buy_quotes: Quote { id: raw.id, buff_price: keep_quote(raw.buff_sell_price,raw.buff_sell_num),
                buff_quantity: raw.buff_sell_num, yy_price: keep_quote(raw.yyyp_sell_price,raw.yyyp_sell_num),
                yy_quantity: raw.yyyp_sell_num, fetched_at: fetched_at.to_owned(), source_at: source_at.clone() },
            steam_listing: keep_quote(raw.steam_sell_price, raw.steam_sell_num),
            steam_bid: bid, volume: raw.turnover_number, source_at,
        })
    }).collect()
}

#[tauri::command]
pub async fn csqaq_ranking(csqaq: tauri::State<'_,Csqaq>, filters: RankingRequest) -> Result<RankingBatch,String> {
    let body=filters.payload()?;
    let mut session=csqaq.session.lock().await;
    if session.token.is_none() { return Err("请先在设置中填入 CSQAQ 令牌".into()); }
    if let Some((time, previous, batch))=&session.ranking {
        if previous==&filters&&time.elapsed()<Duration::from_secs(60) { return Ok(batch.clone()); }
    }
    let resp:Vec<UpstreamRank>=session.call(csqaq.client.post(format!("{BASE}/info/exchange_detail")).json(&body)).await?;
    let fetched_at=Utc::now().to_rfc3339();
    let rows=rank_rows(resp,&fetched_at);
    let batch=RankingBatch{rows,fetched_at};
    session.ranking=Some((Instant::now(),filters,batch.clone()));
    Ok(batch)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    #[test]
    #[ignore = "helper process for cross-process credential checks"]
    fn check_isolated_vault_in_fresh_process() {
        let target = std::env::var("STEAM_HELPER_CREDENTIAL_TEST_TARGET").unwrap();
        let expect_saved = std::env::var("STEAM_HELPER_CREDENTIAL_TEST_SAVED").unwrap()=="yes";
        let app = Csqaq::with_vault(TokenVault::test_only(target));
        let session = app.session.try_lock().unwrap();
        assert_eq!(session.remembered,expect_saved);
        assert_eq!(session.token.as_ref().map(HeaderValue::as_bytes),
            expect_saved.then_some(b"synthetic-not-a-real-token".as_slice()));
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn windows_vault_restores_across_processes_and_clears_without_plaintext_files() {
        use std::time::{SystemTime, UNIX_EPOCH};
        let id = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let target = format!("com.local.steam-arbitrage-helper/CSQAQ.Test/{id}-{}",std::process::id());
        struct Cleanup(String);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = TokenVault::test_only(self.0.clone()).replace(None);
            }
        }
        let _cleanup = Cleanup(target.clone());
        let check_fresh_process = |expected: &str| {
            let child = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--ignored","--exact","csqaq::tests::check_isolated_vault_in_fresh_process"])
                .env("STEAM_HELPER_CREDENTIAL_TEST_TARGET",&target)
                .env("STEAM_HELPER_CREDENTIAL_TEST_SAVED",expected)
                .output().unwrap();
            assert!(child.status.success(), "subprocess failed its isolated credential check");
            assert!(String::from_utf8_lossy(&child.stdout).contains("1 passed"),
                "subprocess did not run the isolated credential check");
        };
        let app = Csqaq::with_vault(TokenVault::test_only(target.clone()));
        let saved = app.set_token(Some("synthetic-not-a-real-token".into()),true).await.unwrap();
        assert!(saved.enabled && saved.remembered);
        check_fresh_process("yes");
        assert!(app.set_token(Some("invalid token".into()),true).await.is_err());
        check_fresh_process("yes");

        let once = app.set_token(Some("valid-one-session-fixture".into()),false).await.unwrap();
        assert!(once.enabled && !once.remembered);
        check_fresh_process("no");
        let saved = app.set_token(Some("synthetic-not-a-real-token".into()),true).await.unwrap();
        assert!(saved.enabled && saved.remembered);
        let wiped = app.set_token(None,true).await.unwrap();
        assert!(!wiped.enabled && !wiped.remembered);
        check_fresh_process("no");
        assert!(app.set_token(None,true).await.is_ok());
    }

    #[test]
    fn rank_image_accepts_only_known_https_image_cdn_paths() {
        let good="https://g.fp.ps.netease.com/market/file/example";
        assert_eq!(rank_image(Some(good)).as_deref(),Some(good));
        let actual="https://market.fp.ps.netease.com/file/65f585e9d58ed9e4a1b0c59eNE8S8pO405";
        assert_eq!(rank_image(Some(actual)).as_deref(),Some(actual));
        for bad in [
            "http://g.fp.ps.netease.com/market/file/example",
            "https://g.fp.ps.netease.com.evil.invalid/market/file/example",
            "https://reader@g.fp.ps.netease.com/market/file/example",
            "https://g.fp.ps.netease.com/other/file",
            "https://g.fp.ps.netease.com:444/market/file/example",
            "https://market.fp.ps.netease.com.evil.invalid/file/example",
            "http://market.fp.ps.netease.com/file/example",
            "https://market.fp.ps.netease.com/file/",
            "https://market.fp.ps.netease.com/file/a/b",
            "https://market.fp.ps.netease.com/file/a%2Fb",
            "data:image/png;base64,AAAA",
        ] {
            assert!(rank_image(Some(bad)).is_none());
        }
    }

    #[test]
    fn rank_snapshot_keeps_both_paths_and_rejects_fake_stock() {
        let payload=r#"[{"id":1597,"market_hash_name":"MP9 | Example","name":"例子","buff_id":35650,
            "buff_sell_price":3.50,"buff_sell_num":278,"yyyp_sell_price":4.18,"yyyp_sell_num":0,
            "img":"https://g.fp.ps.netease.com/market/file/example",
            "steam_sell_price":5.29,"steam_sell_num":130,"steam_buy_price":5.25,"steam_buy_num":45,
            "turnover_number":61}]"#;
        let rows=rank_rows(serde_json::from_str(payload).unwrap(),"2026-12-15T11:00:00Z");
        assert_eq!(rows[0].image_url.as_deref(),Some("https://g.fp.ps.netease.com/market/file/example"));
        assert_eq!(rows[0].buy_quotes.buff_price,Some(3.50));
        assert_eq!(rows[0].buy_quotes.yy_price,None);
        assert_eq!(rows[0].steam_listing,Some(5.29));
        assert_eq!(rows[0].steam_bid.as_ref().unwrap().price,5.25);
        let args=RankingRequest {page:1,platforms:"BUFF-YYYP".into(),sell_basis:"bid".into(),
            min_buy:1.0,max_buy:5000.0,min_volume:10};
        assert_eq!(args.payload().unwrap()["res"],0);
        assert_eq!(args.payload().unwrap()["sort_by"],1);
    }

    #[test]
    fn quotes_keep_exact_identity_and_real_stock() {
        let q:UpstreamQuote=serde_json::from_str(r#"{"goodId":123,"marketHashName":"Example","buffSellPrice":80,"buffSellNum":4,"yyypSellPrice":70,"yyypSellNum":0}"#).unwrap();
        let row=decode_quote(&q,"Example","now").unwrap();
        assert_eq!(row.buff_price,Some(80.0));
        assert_eq!(row.yy_price,None);
        assert!(decode_quote(&q,"Other","now").is_none());
    }
    #[test]
    fn chart_preserves_missing_and_zero_only_when_counting_volume() {
        let raw = || serde_json::from_str::<UpstreamChart>(
            r#"{"timestamp":[101,100,102,100,400,103],"main_data":[null,8.0,0,0,9],"num_data":[null,7,3]}"#
        ).unwrap();
        let points = chart_points(raw(), "sell_price", 104, 7);
        assert_eq!(points.iter().map(|p|(p.at,p.value,p.quantity)).collect::<Vec<_>>(),
            vec![(100,Some(8.0),Some(7)),(101,None,None),(102,None,Some(3))]);
        let volume = chart_points(raw(), "turnover_number", 104, 7);
        assert_eq!(volume[2].value,Some(0.0));
        assert!(volume.iter().all(|p|p.quantity.is_none()));
    }

    #[test]
    fn watch_details_keep_source_time_and_never_fill_missing_stock() {
        let q:UpstreamBook=serde_json::from_str(r#"{"id":7,"market_hash_name":"Item","buff_sell_price":80,"buff_sell_num":4,"yyyp_sell_price":70,"yyyp_sell_num":0,"steam_sell_price":115,"updated_at":"2026-12-15T19:10:00"}"#).unwrap();
        let book=decode_book(&q,7,"Item","received").unwrap();
        assert_eq!(book.quotes.buff_price,Some(80.0));
        assert_eq!(book.quotes.yy_price,None);
        assert!(book.bid.is_none());
        assert_eq!(book.steam_listing,Some(115.0));
        assert_eq!(book.steam_volume,None);
        assert_eq!(book.source_at.as_deref(),Some("2026-12-15T19:10:00+08:00"));
        assert_eq!(book.quotes.fetched_at,"received");
        assert!(decode_book(&q,7,"Wrong item","received").is_err());
    }
    #[test]
    fn bid_is_actual_bid_or_empty_never_a_listing_substitute() {
        let q:UpstreamDetail=serde_json::from_str(r#"{"goods_info":{"id":7,"market_hash_name":"Item","steam_sell_price":115,"steam_buy_price":90,"steam_buy_num":8,"updated_at":"2026-12-15T19:10:00"}}"#).unwrap();
        let b=decode_bid(&q.goods_info,7,"Item","received").unwrap().unwrap();
        assert_eq!(b.price,90.0);
        assert!(b.source_at.unwrap().ends_with("+08:00"));
        assert!(decode_bid(&q.goods_info,8,"Item","received").is_err());
        let empty:UpstreamDetail=serde_json::from_str(r#"{"goods_info":{"id":7,"market_hash_name":"Item","steam_sell_price":115}}"#).unwrap();
        assert!(decode_bid(&empty.goods_info,7,"Item","received").unwrap().is_none());
    }
}
