use crate::storage::{AppStateData, LedgerItem};
use chrono::{Local, NaiveDate};
use std::{
    fs,
    path::{Path, PathBuf},
};

fn folder(state: &Path) -> PathBuf {
    state.with_file_name("ledger-backups")
}

// Only accept files created by this module. No user-supplied paths.
fn entries(state: &Path) -> Result<Vec<String>, String> {
    let dir = folder(state);
    if !dir.exists() {
        return Ok(Vec::new());
    }
    let mut names = Vec::new();
    for file in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let file = file.map_err(|e| e.to_string())?;
        if !file.file_type().map_err(|e| e.to_string())?.is_file() {
            continue;
        }
        let name = file.file_name().to_string_lossy().into_owned();
        if !name.is_ascii() || !name.ends_with(".json") || name.len() < 16 {
            continue;
        }
        let suffix = &name[10..];
        if NaiveDate::parse_from_str(&name[..10], "%Y-%m-%d").is_ok()
            && (suffix == "-daily.json"
                || (suffix.len() == 24
                    && suffix.starts_with("-edit-")
                    && suffix[6..19].bytes().all(|c| c.is_ascii_digit())))
        {
            names.push(name);
        }
    }
    names.sort_unstable_by(|a, b| b.cmp(a));
    Ok(names)
}

pub fn snapshot(state: &Path, data: &AppStateData, daily: bool) -> Result<(), String> {
    if data.ledger.is_empty() {
        return Ok(());
    }
    let dir = folder(state);
    let now = Local::now();
    let day = now.date_naive();
    let name = if daily {
        format!("{day}-daily.json")
    } else {
        format!("{day}-edit-{}.json", now.timestamp_millis())
    };
    let path = dir.join(name);
    if daily && path.is_file() {
        return Ok(());
    }
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("tmp");
    let mut rows = data.ledger.clone();
    for row in &mut rows {
        row.currency.get_or_insert_with(|| data.currency.clone());
    }
    let bytes = serde_json::to_vec(&rows).map_err(|e| e.to_string())?;
    fs::write(&tmp, bytes)
        .and_then(|_| fs::rename(tmp, path))
        .map_err(|e| format!("写入台账备份失败: {e}"))?;
    let mut edits = 0;
    for name in entries(state)? {
        if name.contains("-edit-") {
            edits += 1;
        }
        let date = NaiveDate::parse_from_str(&name[..10], "%Y-%m-%d").map_err(|e| e.to_string())?;
        if (day - date).num_days() >= 30 || (edits > 30 && name.contains("-edit-")) {
            fs::remove_file(dir.join(name)).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn ledger_backups() -> Result<Vec<String>, String> {
    entries(&crate::storage::get_app_data_dir()?.join("state.json"))
}

fn read(state: &Path, name: &str) -> Result<Vec<LedgerItem>, String> {
    if !entries(state)?.iter().any(|n| n == name) {
        return Err("未找到该备份".into());
    }
    let data = fs::read(folder(state).join(name)).map_err(|e| e.to_string())?;
    serde_json::from_slice(&data).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn read_ledger_backup(name: String) -> Result<Vec<LedgerItem>, String> {
    read(
        &crate::storage::get_app_data_dir()?.join("state.json"),
        &name,
    )
}

#[test]
fn daily_and_before_edit_are_ledger_only() {
    let dir = std::env::temp_dir().join(format!(
        "ledger-{}-{}",
        std::process::id(),
        Local::now().timestamp_millis()
    ));
    let state = dir.join("state.json");
    let data: AppStateData =
        serde_json::from_str(include_str!("../../tests/release-smoke-legacy.json")).unwrap();
    snapshot(&state, &data, true).unwrap();
    let daily = entries(&state).unwrap().pop().unwrap();
    fs::write(folder(&state).join("2000-01-01-daily.json"), "[]").unwrap();
    snapshot(&state, &data, true).unwrap();
    snapshot(&state, &data, false).unwrap();
    assert_eq!(entries(&state).unwrap().len(), 2);
    assert_eq!(read(&state, &daily).unwrap().len(), data.ledger.len());
    assert!(read(&state, "../state.json").is_err());
    for name in entries(&state).unwrap() {
        fs::remove_file(folder(&state).join(name)).unwrap();
    }
    fs::remove_dir(folder(&state)).unwrap();
    fs::remove_dir(dir).unwrap();
}
