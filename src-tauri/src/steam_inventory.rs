use reqwest::{header::{HeaderValue, COOKIE}, redirect::Policy, Client};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::time::{Duration, Instant};
use tauri::AppHandle;
use tokio::sync::Mutex;

use crate::steam_history::{resolve_steam_session, SteamHistoryClient};

pub struct SteamInventory { client: Client, last_call: Mutex<Option<Instant>> }

impl Default for SteamInventory {
    fn default() -> Self {
        Self { client: Client::builder().https_only(true).redirect(Policy::none())
            .timeout(Duration::from_secs(16)).build().expect("Steam inventory TLS client"),
            last_call: Mutex::new(None) }
    }
}

#[derive(Deserialize)]
struct RawAsset {
    appid: u32,
    contextid: String,
    assetid: String,
    classid: String,
    instanceid: String,
    amount: String,
}

#[derive(Deserialize)]
struct RawTag {
    category: Option<String>,
    color: Option<String>,
}

#[derive(Deserialize)]
struct RawDescLine {
    value: Option<String>,
}

#[derive(Deserialize)]
struct RawDescription {
    appid: u32,
    classid: String,
    instanceid: String,
    market_hash_name: Option<String>,
    market_name: Option<String>,
    marketable: Option<Value>,
    icon_url: Option<String>,
    cache_expiration: Option<String>,
    #[serde(default)]
    tags: Vec<RawTag>,
    #[serde(default)]
    owner_descriptions: Vec<RawDescLine>,
    #[serde(default)]
    descriptions: Vec<RawDescLine>,
}

#[derive(Deserialize)]
struct RawInventory {
    success: Option<Value>,
    #[serde(default)]
    assets: Vec<RawAsset>,
    #[serde(default)]
    descriptions: Vec<RawDescription>,
    more_items: Option<Value>,
    last_assetid: Option<Value>,
    total_inventory_count: Option<u32>,
}

#[derive(Serialize)]
pub struct InventoryAsset {
    id: String,
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    zh_name: Option<String>,
    quantity: u32,
    marketable: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    trade_protected: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    unlock_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    unlock_hint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    icon_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rarity_color: Option<String>,
}

#[derive(Serialize)]
pub struct InventoryBatch {
    items: Vec<InventoryAsset>,
    next: Option<String>,
    total: Option<u32>,
    skipped: usize,
    protected_incomplete: bool,
}

fn numeric(value: &str, max_len: usize) -> bool {
    !value.is_empty() && value.len() <= max_len && value.bytes().all(|c| c.is_ascii_digit())
}

fn flag(value: Option<&Value>) -> bool {
    matches!(value,Some(Value::Bool(true))) || value.and_then(Value::as_u64)==Some(1)
}

fn clean_icon_url(raw: Option<&str>) -> Option<String> {
    let s = raw?.trim().trim_start_matches('/');
    if s.is_empty()
        || s.len() > 600
        || s.contains("..")
        || !s
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'/' | b'~'))
    {
        return None;
    }
    Some(format!(
        "https://community.akamai.steamstatic.com/economy/image/{s}"
    ))
}

fn clean_rarity_color(tags: &[RawTag]) -> Option<String> {
    let raw = tags
        .iter()
        .find(|t| t.category.as_deref() == Some("Rarity"))
        .and_then(|t| t.color.as_deref())?
        .trim()
        .trim_start_matches('#');
    if raw.len() == 6 && raw.bytes().all(|b| b.is_ascii_hexdigit()) {
        Some(format!("#{raw}"))
    } else {
        None
    }
}

fn strip_html_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    for ch in input.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            c if !in_tag && !c.is_control() => out.push(c),
            _ => {}
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn extract_unlock_hint(owner_descs: &[RawDescLine], descs: &[RawDescLine]) -> Option<String> {
    for line in owner_descs.iter().chain(descs.iter()) {
        let Some(raw) = line.value.as_deref() else {
            continue;
        };
        let clean = strip_html_tags(raw);
        let lower = clean.to_ascii_lowercase();
        if lower.contains("tradable")
            || lower.contains("marketable after")
            || lower.contains("trade protected")
            || lower.contains("protected until")
            || lower.contains("[date]")
            || clean.contains("保护")
            || clean.contains("可交易")
            || clean.contains("可出售")
        {
            let trimmed: String = clean.chars().take(120).collect();
            if !trimmed.is_empty() {
                return Some(trimmed);
            }
        }
    }
    None
}

fn clean_iso_timestamp(raw: Option<&str>) -> Option<String> {
    let s = raw?.trim();
    if s.len() < 10
        || s.len() > 40
        || !s
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'-' | b':' | b'T' | b'Z' | b'.' | b'+'))
    {
        return None;
    }
    Some(s.to_owned())
}

fn decode(raw: RawInventory, previous: Option<&str>, expected_context: &str) -> Result<InventoryBatch,String> {
    if !flag(raw.success.as_ref()) {
        return Err("Steam 未公开此库存，或库存暂不可用。无需改变隐私设置，可改用市场记录导入。".into());
    }
    let all: HashMap<_,_> = raw.descriptions.into_iter().filter(|d|d.appid==730)
        .map(|d| ((d.classid.clone(),d.instanceid.clone()),d)).collect();
    let mut skipped=0;
    let is_protected = expected_context == "16";
    let items=raw.assets.into_iter().filter_map(|a| {
        let item=(|| {
            if a.appid!=730||a.contextid!=expected_context||!numeric(&a.assetid,20){return None;}
            let d=all.get(&(a.classid,a.instanceid))?;
            let name=d.market_hash_name.as_deref()?.trim();
            if name.is_empty() || name.len()>480 || name.chars().any(char::is_control){return None;}
            let quantity=a.amount.parse::<u32>().ok().filter(|x|*x>0)?;
            let zh_name = d
                .market_name
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty() && *s != name && s.len() <= 480 && !s.chars().any(char::is_control))
                .map(str::to_owned);
            Some(InventoryAsset{
                id:a.assetid,
                name:name.into(),
                zh_name,
                quantity,
                marketable:flag(d.marketable.as_ref()),
                trade_protected:is_protected,
                unlock_at:clean_iso_timestamp(d.cache_expiration.as_deref()),
                unlock_hint:extract_unlock_hint(&d.owner_descriptions, &d.descriptions),
                icon_url:clean_icon_url(d.icon_url.as_deref()),
                rarity_color:clean_rarity_color(&d.tags),
            })
        })();
        if item.is_none(){skipped+=1;}
        item
    }).collect();
    let next=if flag(raw.more_items.as_ref()) {
        raw.last_assetid.and_then(|v| if let Some(s)=v.as_str(){Some(s.to_owned())}else{v.as_u64().map(|n|n.to_string())})
            .filter(|s|numeric(s,20)&&Some(s.as_str())!=previous)
    }else{None};
    Ok(InventoryBatch{items,next,total:raw.total_inventory_count,skipped,protected_incomplete:false})
}

#[tauri::command]
pub async fn steam_public_cs2_inventory(
    inventory:tauri::State<'_,SteamInventory>, steam_id:String, cursor:Option<String>
)->Result<InventoryBatch,String>{
    if steam_id.len()!=17 || !numeric(&steam_id,17) || !steam_id.starts_with("7656") ||
        cursor.as_ref().is_some_and(|s|!numeric(s,20)){
        return Err("请填写有效的 17 位 SteamID64".into());
    }
    {
        let mut last=inventory.last_call.lock().await;
        if last.is_some_and(|t|t.elapsed()<Duration::from_secs(2)){
            return Err("请等待两秒再读取库存。".into());
        }
        *last=Some(Instant::now());
    }
    // Anonymous GET only. Do not use cookies, a login token, or transaction endpoints.
    let mut request=inventory.client.get(format!("https://steamcommunity.com/inventory/{steam_id}/730/2"))
        .query(&[("l","schinese"),("count","100")]);
    if let Some(cursor)=&cursor {request=request.query(&[("start_assetid",cursor)]);}
    let mut response=request.send().await.map_err(|_|"无法连接 Steam 库存，请稍后重试")?;
    match response.status().as_u16(){
        200=>{},
        401|403|404=>return Err("无法匿名查看这个库，可能是私密库存或 SteamID 有误。可改用市场记录导入。".into()),
        429=>return Err("Steam 限制库存查询频率，请稍后再试。".into()),
        code=>return Err(format!("Steam 库存返回 HTTP {code}，未写入台账。")),
    }
    let mut bytes=Vec::new();
    while let Some(part)=response.chunk().await.map_err(|_|"Steam 库存读取中断")? {
        if bytes.len()+part.len()>3*1024*1024{return Err("Steam 库存页面超出预期大小".into());}
        bytes.extend_from_slice(&part);
    }
    let raw=serde_json::from_slice(&bytes).map_err(|_|"Steam 未返回可识别的公开库存数据")?;
    decode(raw,cursor.as_deref(),"2")
}

async fn fetch_authed_context(
    client: &Client,
    cookie: &HeaderValue,
    steam_id: &str,
    context_id: &str,
    cursor: Option<&str>,
    optional: bool,
) -> Result<Option<InventoryBatch>, String> {
    let mut request = client
        .get(format!(
            "https://steamcommunity.com/inventory/{steam_id}/730/{context_id}"
        ))
        .header(COOKIE, cookie.clone())
        .query(&[("l", "schinese"), ("count", "500")]);
    if let Some(c) = cursor {
        request = request.query(&[("start_assetid", c)]);
    }
    let mut response = match request.send().await {
        Ok(r) => r,
        Err(_) if optional => return Ok(None),
        Err(_) => return Err("无法连接 Steam 库存，请检查网络或代理后重试".into()),
    };
    match response.status().as_u16() {
        200 => {}
        404 if optional => return Ok(None),
        401 | 403 if optional => return Ok(None),
        401 | 403 => {
            return Err("Steam 登录态可能已过期，请重新点击「扫码登录 Steam」后再试。".into())
        }
        429 if optional => return Ok(None),
        429 => return Err("Steam 限制库存查询频率，请稍后再试。".into()),
        code if optional => {
            let _ = code;
            return Ok(None);
        }
        code => return Err(format!("Steam 库存返回 HTTP {code}，未写入台账。")),
    }
    let mut bytes = Vec::new();
    while let Some(part) = response
        .chunk()
        .await
        .map_err(|_| "Steam 库存读取中断")?
    {
        if bytes.len() + part.len() > 8 * 1024 * 1024 {
            return Err("Steam 库存页面超出预期大小".into());
        }
        bytes.extend_from_slice(&part);
    }
    if bytes.is_empty() || bytes.as_slice() == b"null" {
        return if optional {
            Ok(None)
        } else {
            Ok(Some(InventoryBatch {
                items: Vec::new(),
                next: None,
                total: Some(0),
                skipped: 0,
                protected_incomplete: false,
            }))
        };
    }
    match serde_json::from_slice::<RawInventory>(&bytes) {
        Ok(raw) => match decode(raw, cursor, context_id) {
            Ok(batch) => Ok(Some(batch)),
            Err(_) if optional => Ok(None),
            Err(e) => Err(e),
        },
        Err(_) if optional => Ok(None),
        Err(_) => Err("Steam 未返回可识别的库存数据（登录态可能已过期）".into()),
    }
}

#[tauri::command]
pub async fn steam_my_cs2_inventory(
    app: AppHandle,
    inventory: tauri::State<'_, SteamInventory>,
    history_client: tauri::State<'_, SteamHistoryClient>,
    cursor: Option<String>,
) -> Result<InventoryBatch, String> {
    if cursor.as_ref().is_some_and(|s| !numeric(s, 20)) {
        return Err("分页游标无效".into());
    }
    let (cookie, steam_id, _source) = resolve_steam_session(&app, &history_client).await?;
    {
        let mut last = inventory.last_call.lock().await;
        if last.is_some_and(|t| t.elapsed() < Duration::from_secs(2)) {
            return Err("请等待两秒再读取库存。".into());
        }
        *last = Some(Instant::now());
    }

    // On the first page, fetch all pages of context 16 (CS2 7-day Trade Protected items)
    // up to 5 pages so 100+ stacked cases never hide other protected items behind pagination.
    let mut protected_incomplete = cursor.is_none();
    let mut protected_items = Vec::new();
    let mut protected_total: Option<u32> = None;
    let mut protected_skipped: usize = 0;
    if cursor.is_none() {
        let mut prot_cursor: Option<String> = None;
        for page_idx in 0..5 {
            if page_idx > 0 {
                tokio::time::sleep(Duration::from_millis(250)).await;
            }
            let Some(mut batch) = fetch_authed_context(
                &inventory.client,
                &cookie,
                &steam_id,
                "16",
                prot_cursor.as_deref(),
                true,
            )
            .await?
            else {
                break;
            };
            if protected_total.is_none() {
                protected_total = batch.total;
            }
            protected_skipped += batch.skipped;
            protected_items.append(&mut batch.items);
            protected_incomplete = batch.next.is_some();
            if batch.next.is_none() || protected_items.len() >= 2000 {
                break;
            }
            prot_cursor = batch.next;
        }
    }

    let mut main_batch = fetch_authed_context(
        &inventory.client,
        &cookie,
        &steam_id,
        "2",
        cursor.as_deref(),
        false,
    )
    .await?
    .unwrap_or(InventoryBatch {
        items: Vec::new(),
        next: None,
        total: Some(0),
        skipped: 0,
        protected_incomplete: false,
    });
    main_batch.protected_incomplete = protected_incomplete;

    if !protected_items.is_empty() || protected_total.is_some() {
        let mut items = Vec::with_capacity(protected_items.len() + main_batch.items.len());
        items.append(&mut protected_items);
        items.extend(main_batch.items);
        let total = match (protected_total, main_batch.total) {
            (Some(a), Some(b)) => Some(a.saturating_add(b)),
            (Some(a), None) => Some(a),
            (None, Some(b)) => Some(b),
            (None, None) => None,
        };
        Ok(InventoryBatch {
            items,
            next: main_batch.next,
            total,
            skipped: protected_skipped + main_batch.skipped,
            protected_incomplete,
        })
    } else {
        Ok(main_batch)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn keeps_only_named_cs2_assets_and_returns_safe_cursor(){
        let raw=br#"{"success":1,"assets":[
             {"appid":730,"contextid":"2","assetid":"101","classid":"1","instanceid":"0","amount":"2"},
             {"appid":570,"contextid":"2","assetid":"102","classid":"1","instanceid":"0","amount":"1"},
             {"appid":730,"contextid":"2","assetid":"103","classid":"X","instanceid":"0","amount":"3"}],
             "descriptions":[{"appid":730,"classid":"1","instanceid":"0","market_hash_name":"Revolution Case","marketable":1,"icon_url":"abc_123-XYZ","tags":[{"category":"Rarity","color":"4b69ff"}]}],
             "total_inventory_count":400,"more_items":1,"last_assetid":"103"}"#;
        let page=decode(serde_json::from_slice(raw).unwrap(),Some("100"),"2").unwrap();
        assert_eq!(page.items.len(),1);
        assert_eq!(page.items[0].name,"Revolution Case");
        assert_eq!(page.items[0].quantity,2);
        assert!(page.items[0].marketable);
        assert!(!page.items[0].trade_protected);
        assert_eq!(page.items[0].icon_url.as_deref(),Some("https://community.akamai.steamstatic.com/economy/image/abc_123-XYZ"));
        assert_eq!(page.items[0].rarity_color.as_deref(),Some("#4b69ff"));
        assert_eq!(page.skipped,2);
        assert_eq!(page.next.as_deref(),Some("103"));
        assert!(decode(serde_json::from_slice(raw).unwrap(),Some("103"),"2").unwrap().next.is_none());
        assert!(decode(serde_json::from_str(r#"{"success":false}"#).unwrap(),None,"2").is_err());

        let prot_raw = br#"{"success":1,"assets":[
             {"appid":730,"contextid":"16","assetid":"201","classid":"9","instanceid":"0","amount":"1"}],
             "descriptions":[{"appid":730,"classid":"9","instanceid":"0","market_hash_name":"AK-47 | Slate (Field-Tested)","marketable":0,"cache_expiration":"2026-12-24T08:00:00Z","owner_descriptions":[{"value":"Trade Protected until Dec 24, 2026 (8:00:00) GMT"}]}],
             "total_inventory_count":1}"#;
        let prot_page = decode(serde_json::from_slice(prot_raw).unwrap(), None, "16").unwrap();
        assert_eq!(prot_page.items.len(), 1);
        assert!(prot_page.items[0].trade_protected);
        assert_eq!(
            prot_page.items[0].unlock_at.as_deref(),
            Some("2026-12-24T08:00:00Z")
        );
        assert_eq!(
            prot_page.items[0].unlock_hint.as_deref(),
            Some("Trade Protected until Dec 24, 2026 (8:00:00) GMT")
        );
    }
}
