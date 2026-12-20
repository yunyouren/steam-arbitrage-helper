use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use std::fs::{self, File, OpenOptions};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LedgerItem {
    pub currency: Option<String>,
    pub publisher_rate: Option<f64>,
    pub sold_at: Option<String>,
    pub id: String,
    pub name: String,
    pub market_hash_name: String,
    pub appid: u32,
    pub game_label: String,
    pub platform: String,
    pub buy_price: f64,
    pub quantity: u32,
    pub expected_sell_price: f64,
    pub current_market_price: Option<f64>,
    pub sold_price: Option<f64>,
    pub sold_net_received: Option<f64>,
    pub bought_at: String, // ISO 8601
    pub cooldown_days: i64,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub unlock_unverified: bool,
    pub status: String, // "locked" | "ready" | "listed" | "sold"
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Quote {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    pub time: String,
    pub price: f64,
    pub volume: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WatchItem {
    pub id: String,
    pub currency: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zh_name: Option<String>,
    pub appid: u32,
    pub cost: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_sell_price: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stop_loss_price: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_url: Option<String>,
    pub cost_source: Option<String>,
    pub cost_fetched_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cost_error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub watch_bid: Option<crate::csqaq::SteamBid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub steam_book: Option<crate::steam_api::OrderBook>,
    pub rate: f64,
    pub history: Vec<Quote>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppStateData {
    #[serde(default)]
    pub watchlist: Vec<WatchItem>,
    pub ledger: Vec<LedgerItem>,
    pub currency: String, // "CNY" | "USD"
    pub target_discount: f64,
}

impl Default for AppStateData {
    fn default() -> Self {
        Self {
            ledger: Vec::new(),
            watchlist: Vec::new(),
            currency: "CNY".to_string(),
            target_discount: 0.78,
        }
    }
}

pub fn get_app_data_dir() -> Result<PathBuf, String> {
    if std::env::args().any(|a| a == "--isolated-preview") {
        let preview = std::env::temp_dir().join(format!("steam-helper-preview-{}", std::process::id()));
        fs::create_dir_all(&preview).map_err(|e| e.to_string())?;
        return Ok(preview);
    }
    let base = dirs::data_local_dir().ok_or("无法定位本地应用数据目录")?;
    let dir = base.join("steam-arbitrage-helper");
    fs::create_dir_all(&dir).map_err(|e| format!("创建数据目录失败: {e}"))?;
    Ok(dir)
}

#[derive(Default)]
pub struct StateStore(Mutex<Option<StateFile>>);

struct StateFile {
    _lock: File,
    path: PathBuf,
    snapshot: Option<Vec<u8>>,
}

fn read_snapshot(path: &Path) -> Result<Option<Vec<u8>>, String> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("读取本地数据失败: {e}")),
    }
}

impl StateFile {
    fn open(dir: &Path) -> Result<Self, String> {
        let lock = OpenOptions::new().read(true).write(true).create(true)
            .truncate(false).open(dir.join("state.lock"))
            .map_err(|e| format!("打开台账锁失败: {e}"))?;
        lock.try_lock().map_err(|e| format!("台账可能已被另一个实例占用，请关闭其他窗口后重试: {e}"))?;
        let path = dir.join("state.json");
        let snapshot = read_snapshot(&path)?;
        Ok(Self { _lock: lock, path, snapshot })
    }

    fn load(&self) -> Result<AppStateData, String> {
        match &self.snapshot {
            None => Ok(AppStateData::default()),
            Some(bytes) => serde_json::from_slice(bytes).map_err(|e| format!("解析本地数据失败: {e}")),
        }
    }

    fn save(&mut self, data: &AppStateData) -> Result<(), String> {
        // Older releases don't take the lock. Refuse to overwrite changes seen since load/save.
        if read_snapshot(&self.path)? != self.snapshot {
            return Err("台账已被其他程序修改，本次未写入。请关闭旧版本并重开本程序。".into());
        }
        let previous = self.load()?;
        if !previous.ledger.is_empty() {
            crate::ledger_backup::snapshot(&self.path, &previous, true)?;
            if previous.ledger != data.ledger {
                crate::ledger_backup::snapshot(&self.path, &previous, false)?;
            }
        }
        let bytes = serde_json::to_vec_pretty(data).map_err(|e| format!("序列化失败: {e}"))?;
        let tmp = self.path.with_extension("new.tmp");
        fs::write(&tmp, &bytes).map_err(|e| format!("写入本地数据失败: {e}"))?;
        if let Some(previous) = &self.snapshot {
            let backup = self.path.with_extension("json.bak");
            let staging = self.path.with_extension("bak.tmp");
            fs::write(&staging, previous).and_then(|_| fs::rename(&staging, &backup))
                .map_err(|e| format!("备份失败: {e}"))?;
        }
        if read_snapshot(&self.path)? != self.snapshot {
            return Err("台账已被其他程序修改，本次未写入。请关闭旧版本并重开本程序。".into());
        }
        fs::rename(tmp, &self.path).map_err(|e| format!("更新台账失败: {e}"))?;
        self.snapshot = Some(bytes);
        Ok(())
    }
}

impl StateStore {
    pub fn load(&self) -> Result<AppStateData, String> {
        let mut slot = self.0.lock().map_err(|_| "台账状态锁异常")?;
        if let Some(store) = slot.as_ref() {
            return store.load();
        }
        let dir = get_app_data_dir()?;
        if std::env::args().any(|a| a == "--isolated-preview")
            && std::env::args().any(|a| a == "--release-smoke")
        {
            use std::io::Write;
            // Never overwrite a file, even inside an isolated preview directory.
            OpenOptions::new().write(true).create_new(true).open(dir.join("state.json"))
                .and_then(|mut f| f.write_all(include_bytes!("../../tests/release-smoke-legacy.json")))
                .map_err(|e| format!("创建发布验收用台账失败: {e}"))?;
        }
        let store = StateFile::open(&dir)?;
        let data = store.load()?;
        crate::ledger_backup::snapshot(&store.path,&data,true)?;
        *slot = Some(store);
        Ok(data)
    }

    pub fn save(&self, data: &AppStateData) -> Result<(), String> {
        let mut slot = self.0.lock().map_err(|_| "台账状态锁异常")?;
        slot.as_mut().ok_or("请先成功读取台账再保存")?.save(data)
    }
}

/// Generate a standard .ics calendar file for all locked items so users get native OS/phone alerts
/// without keeping the app running in the background.
pub fn export_unlock_ics(items: &[LedgerItem]) -> Result<String, String> {
    let mut lines = vec![
        "BEGIN:VCALENDAR".to_string(),
        "VERSION:2.0".to_string(),
        "PRODID:-//Steam Arbitrage Helper//7-Day Unlock Reminders//CN".to_string(),
        "CALSCALE:GREGORIAN".to_string(),
    ];

    let mut count = 0;
    for item in items {
        if item.unlock_unverified || item.status != "locked" || !(1..=36500).contains(&item.cooldown_days) {
            continue;
        }
        if let Ok(bought_dt) = DateTime::parse_from_rfc3339(&item.bought_at) {
            let unlock_utc: DateTime<Utc> =
                bought_dt.with_timezone(&Utc) + Duration::days(item.cooldown_days);
            if unlock_utc <= Utc::now() { continue; }
            let dt_start = unlock_utc.format("%Y%m%dT%H%M%SZ");
            let dt_end = (unlock_utc + Duration::minutes(30)).format("%Y%m%dT%H%M%SZ");
            let stamp = Utc::now().format("%Y%m%dT%H%M%SZ");

            lines.push("BEGIN:VEVENT".to_string());
            lines.push(format!("UID:steam-unlock-{}@local", item.id));
            lines.push(format!("DTSTAMP:{stamp}"));
            lines.push(format!("DTSTART:{dt_start}"));
            lines.push(format!("DTEND:{dt_end}"));
            lines.push(format!(
                "SUMMARY:[Steam解冻] {} (x{}) 可上架出售",
                item.name.replace('\n', " "),
                item.quantity
            ));
            lines.push(format!(
                "DESCRIPTION:购入平台: {} | 购入单价: {:.2} | 预期卖价: {:.2}",
                item.platform, item.buy_price, item.expected_sell_price
            ));
            lines.push("BEGIN:VALARM".to_string());
            lines.push("TRIGGER:-PT15M".to_string());
            lines.push("ACTION:DISPLAY".to_string());
            lines.push("DESCRIPTION:饰品 7 天保护期即将结束，请准备上架 Steam 市场".to_string());
            lines.push("END:VALARM".to_string());
            lines.push("END:VEVENT".to_string());
            count += 1;
        }
    }

    if count == 0 {
        return Err("当前没有需要导出解冻提醒的锁定饰品".to_string());
    }

    lines.push("END:VCALENDAR".to_string());
    let content = lines.join("\r\n");

    let out_dir = dirs::desktop_dir()
        .or_else(|| get_app_data_dir().ok())
        .ok_or("无法确定导出目录")?;
    let file_path = out_dir.join("steam_unlock_reminders.ics");
    fs::write(&file_path, content).map_err(|e| format!("写入日历文件失败: {e}"))?;

    Ok(file_path.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn locks_active_store_backs_up_and_refuses_external_changes() {
        let dir = std::env::temp_dir().join(format!("steam-state-test-{}-{}",
            std::process::id(), Utc::now().timestamp_nanos_opt().unwrap()));
        fs::create_dir(&dir).unwrap();
        let mut store = StateFile::open(&dir).unwrap();
        assert!(StateFile::open(&dir).is_err());
        let mut data = store.load().unwrap();
        store.save(&data).unwrap();
        data.currency = "USD".into();
        store.save(&data).unwrap();
        assert_eq!(serde_json::from_slice::<AppStateData>(&fs::read(dir.join("state.json.bak")).unwrap())
            .unwrap().currency, "CNY");
        let external = br#"{"ledger":[],"currency":"CNY","target_discount":0.75}"#;
        fs::write(dir.join("state.json"), external).unwrap();
        assert!(store.save(&data).is_err());
        assert_eq!(fs::read(dir.join("state.json")).unwrap(), external);
        drop(store);
        assert_eq!(StateFile::open(&dir).unwrap().load().unwrap().target_discount, 0.75);
        for name in ["state.json", "state.json.bak", "state.lock"] {
            fs::remove_file(dir.join(name)).unwrap();
        }
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn old_state_and_quote_round_trip() {
        let mut state: AppStateData = serde_json::from_str(
            r#"{"ledger":[],"currency":"CNY","target_discount":0.78}"#
        ).unwrap();
        assert!(state.watchlist.is_empty());
        let legacy: WatchItem = serde_json::from_str(
            r#"{"id":"a","currency":"USD","name":"Example","appid":730,"rate":0.1,"cost":78.0,"history":[]}"#
        ).unwrap();
        let json = serde_json::to_value(legacy).unwrap();
        for key in ["target_sell_price", "stop_loss_price", "icon_url"] {
            assert!(json.get(key).is_none());
        }
        state.watchlist.push(WatchItem {
            id: "a".into(), currency: "USD".into(), name: "Example".into(), zh_name: None,
            appid: 730, rate: 0.1, cost: 78.0, cost_source: None, cost_fetched_at: None, cost_error: None, watch_bid: None, steam_book: None, error: None,
            target_sell_price: Some(120.0), stop_loss_price: Some(90.0), icon_url: Some("example-icon".into()),
            history: vec![Quote {provider: None, time: "2026-01-01T00:00:00Z".into(), price: 115.0, volume: None}],
        });
        let restored: AppStateData = serde_json::from_str(&serde_json::to_string(&state).unwrap()).unwrap();
        assert_eq!(restored.watchlist[0].history[0].price, 115.0);
        assert_eq!(restored.watchlist[0].target_sell_price, Some(120.0));
        assert_eq!(restored.watchlist[0].stop_loss_price, Some(90.0));
        assert_eq!(restored.watchlist[0].icon_url.as_deref(), Some("example-icon"));
    }
}
