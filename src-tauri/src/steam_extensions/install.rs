use super::{get_app_data_dir, resolve_i18n};
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeSet;
use std::fs;
use std::io::{self, Cursor, Read};
use std::path::{Component, Path, PathBuf};

const MAX_ARCHIVE: u64 = 64 * 1024 * 1024;
const MAX_EXPANDED: u64 = 192 * 1024 * 1024;
const MAX_MANIFEST: u64 = 1024 * 1024;
const MARKER_MANIFEST: &str = r#"{
  "manifest_version":3,"name":"Steam 扩展加载测试","version":"1.0.0",
  "description":"只在 Steam 商店介绍页显示一条本地验证标记；无后台任务、不读取账号信息。",
  "content_scripts":[{"matches":["https://store.steampowered.com/about/"],"js":["marker.js"]}]
}"#;
const MARKER_JS: &str = r#"if(location.origin==="https://store.steampowered.com"&&location.pathname==="/about/"){
  const n=document.createElement("div");n.id="steam-helper-install-marker";
  n.textContent="Steam 扩展加载测试 · 已运行";
  n.style.cssText="position:fixed;bottom:20px;right:20px;z-index:2147483647;background:#092841;color:white;border:2px solid #61dafb;padding:12px 16px;border-radius:8px;font:16px sans-serif;pointer-events:none";
  document.body.append(n);
}"#;

#[derive(Debug, Serialize)]
pub struct ExtensionPackage {
    pub path: String,
    pub name: String,
    pub version: String,
    pub manifest_version: u64,
    pub minimum_chrome_version: Option<String>,
    pub permissions: Vec<String>,
    pub optional_permissions: Vec<String>,
    pub sites: Vec<String>,
    pub crx_unverified: bool,
}

fn read_limited(reader: impl Read, limit: u64) -> Result<Vec<u8>, String> {
    let mut raw = Vec::new();
    reader
        .take(limit + 1)
        .read_to_end(&mut raw)
        .map_err(|e| e.to_string())?;
    if raw.len() as u64 > limit {
        return Err("文件超过大小限制".into());
    }
    Ok(raw)
}

fn manifest(raw: &[u8]) -> Result<Value, String> {
    let m: Value = serde_json::from_slice(raw.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(raw))
        .map_err(|_| "manifest.json 不是有效的 JSON")?;
    let name = m["name"].as_str().unwrap_or("").trim();
    let version = m["version"].as_str().unwrap_or("");
    let v: Vec<_> = version.split('.').collect();
    if name.is_empty()
        || v.len() > 4
        || v.iter().any(|p| {
            p.is_empty() || !p.bytes().all(|b| b.is_ascii_digit()) || p.parse::<u16>().is_err()
        })
    {
        return Err("清单缺少有效的名称或版本".into());
    }
    if !matches!(m["manifest_version"].as_u64(), Some(2 | 3)) {
        return Err("仅支持检查 Manifest V2 或 V3 扩展".into());
    }
    Ok(m)
}

fn entries(m: &Value, field: &str) -> Vec<String> {
    m[field]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|v| v.as_str().map(str::to_string))
        .collect()
}

fn describe(m: &Value, dir: &Path, crx_unverified: bool) -> ExtensionPackage {
    let mut sites: BTreeSet<String> = entries(m, "host_permissions").into_iter().collect();
    let mut permissions = Vec::new();
    for p in entries(m, "permissions") {
        if p == "<all_urls>" || p.contains("://") {
            sites.insert(p);
        } else {
            permissions.push(p);
        }
    }
    for script in m["content_scripts"].as_array().into_iter().flatten() {
        sites.extend(entries(script, "matches"));
    }
    let mut optional_permissions = entries(m, "optional_permissions");
    optional_permissions.extend(entries(m, "optional_host_permissions"));
    ExtensionPackage {
        path: display_path(dir),
        name: resolve_i18n(dir, m["name"].as_str().unwrap_or("")),
        version: m["version"].as_str().unwrap_or("").into(),
        manifest_version: m["manifest_version"].as_u64().unwrap_or(0),
        minimum_chrome_version: m["minimum_chrome_version"].as_str().map(str::to_string),
        permissions,
        optional_permissions,
        sites: sites.into_iter().collect(),
        crx_unverified,
    }
}

fn display_path(path: &Path) -> String {
    let text = path.to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else {
        text.strip_prefix(r"\\?\").unwrap_or(&text).to_string()
    }
}

fn check_folder(dir: &Path) -> Result<ExtensionPackage, String> {
    let dir = dir.canonicalize().map_err(|_| "找不到扩展目录")?;
    let f = fs::File::open(dir.join("manifest.json"))
        .map_err(|_| "请选择含 manifest.json 的扩展目录")?;
    Ok(describe(
        &manifest(&read_limited(f, MAX_MANIFEST)?)?,
        &dir,
        false,
    ))
}

fn zip_bytes(raw: &[u8]) -> Result<(&[u8], bool), String> {
    let field = |start: usize| {
        raw.get(start..start + 4)
            .and_then(|b| <[u8; 4]>::try_from(b).ok())
            .map(|b| u32::from_le_bytes(b) as usize)
    };
    let offset = if raw.starts_with(b"Cr24") {
        match field(4) {
            Some(3) => field(8).and_then(|n| 12usize.checked_add(n)),
            Some(2) => field(8)
                .zip(field(12))
                .and_then(|(a, b)| 16usize.checked_add(a)?.checked_add(b)),
            _ => None,
        }
        .ok_or("无效的 CRX 包头")?
    } else {
        0
    };
    let zip = raw
        .get(offset..)
        .filter(|b| b.starts_with(b"PK\x03\x04"))
        .ok_or("文件不是有效的 ZIP／CRX 扩展包")?;
    Ok((zip, offset != 0))
}

fn entry_path(p: &Path) -> bool {
    p.components().all(|c| match c {
        Component::Normal(seg) => seg.to_str().is_some_and(|s| {
            let base = s.split('.').next().unwrap_or("").to_ascii_uppercase();
            !s.is_empty()
                && !s.ends_with([' ', '.'])
                && !s
                    .chars()
                    .any(|ch| ch.is_control() || r#":<>?*"|\"#.contains(ch))
                && !matches!(
                    base.as_str(),
                    "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
                )
                && !["COM", "LPT"].iter().any(|prefix| {
                    base.strip_prefix(prefix).is_some_and(|n| {
                        n.len() == 1 && n.as_bytes()[0].is_ascii_digit()
                            || matches!(n, "¹" | "²" | "³")
                    })
                })
        }),
        _ => false,
    })
}

fn new_dir(root: &Path) -> Result<PathBuf, String> {
    let base = root.join("unpacked_extensions");
    fs::create_dir_all(&base).map_err(|e| e.to_string())?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    for i in 0..16 {
        let p = base.join(format!("prepared-{}-{now}-{i}", std::process::id()));
        match fs::create_dir(&p) {
            Ok(()) => return Ok(p),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("不能创建独立的扩展目录".into())
}

pub fn prepare(input: &str) -> Result<ExtensionPackage, String> {
    let p = Path::new(input.trim().trim_matches('"'));
    if !p.is_absolute() {
        return Err("请选择本地扩展文件或目录，或粘贴完整路径".into());
    }
    if p.is_dir() {
        return check_folder(p);
    }
    if !p
        .extension()
        .and_then(|s| s.to_str())
        .is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "zip" | "crx"))
    {
        return Err("请选择 .zip、.crx 或已解压的目录".into());
    }
    let raw = read_limited(fs::File::open(p).map_err(|_| "找不到扩展包")?, MAX_ARCHIVE)?;
    extract(&raw, &get_app_data_dir()?)
}

fn extract(raw: &[u8], root: &Path) -> Result<ExtensionPackage, String> {
    let (zip, crx) = zip_bytes(raw)?;
    let mut ar = zip::ZipArchive::new(Cursor::new(zip)).map_err(|_| "扩展包损坏，无法解压")?;
    if ar.len() > 4000 {
        return Err("扩展包文件过多".into());
    }
    let mut seen = BTreeSet::new();
    let mut records = Vec::new();
    let mut manifests = Vec::new();
    let mut total = 0u64;
    for i in 0..ar.len() {
        let f = ar.by_index(i).map_err(|_| "无法读取压缩包条目")?;
        let path = f
            .enclosed_name()
            .filter(|p| p.components().next().is_some() && entry_path(p))
            .ok_or("扩展包包含不安全路径")?;
        if f.unix_mode().is_some_and(|m| m & 0o170000 == 0o120000) {
            return Err("扩展包包含符号链接".into());
        }
        let key = path.to_string_lossy().replace('\\', "/").to_lowercase();
        if !seen.insert(key) {
            return Err("扩展包包含重复路径".into());
        }
        total = total
            .checked_add(f.size())
            .filter(|n| *n <= MAX_EXPANDED)
            .ok_or("扩展包解压后太大")?;
        if !f.is_dir()
            && path.file_name().is_some_and(|x| x == "manifest.json")
            && path.components().count() <= 2
        {
            manifests.push((i, path.parent().unwrap_or(Path::new("")).to_path_buf()));
        }
        records.push((path, f.is_dir(), f.size()));
    }
    if manifests.len() != 1 {
        return Err("扩展包须包含一个根目录或单层子目录的 manifest.json".into());
    }
    let (mi, relative) = manifests
        .pop()
        .ok_or_else(|| "扩展包须包含一个根目录或单层子目录的 manifest.json".to_string())?;
    let m = manifest(&read_limited(
        ar.by_index(mi).map_err(|e| e.to_string())?,
        MAX_MANIFEST,
    )?)?;
    let dest = new_dir(root)?;
    for (i, (entry, is_dir, size)) in records.into_iter().enumerate() {
        let out = dest.join(entry);
        if is_dir {
            fs::create_dir_all(&out).map_err(|e| e.to_string())?;
        } else {
            fs::create_dir_all(out.parent().unwrap_or(&dest)).map_err(|e| e.to_string())?;
            let mut output = fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(out)
                .map_err(|e| e.to_string())?;
            let read = ar.by_index(i).map_err(|e| e.to_string())?;
            if io::copy(&mut read.take(size + 1), &mut output).map_err(|e| e.to_string())? != size {
                return Err("扩展包声明的解压大小不符".into());
            }
        }
    }
    Ok(describe(&m, &dest.join(relative), crx))
}

pub fn marker() -> Result<ExtensionPackage, String> {
    let dir = new_dir(&get_app_data_dir()?)?;
    fs::write(dir.join("manifest.json"), MARKER_MANIFEST).map_err(|e| e.to_string())?;
    fs::write(dir.join("marker.js"), MARKER_JS).map_err(|e| e.to_string())?;
    check_folder(&dir)
}

#[cfg(target_os = "windows")]
pub fn pick(folder: bool) -> Result<Option<String>, String> {
    use std::os::windows::process::CommandExt;
    const FOLDER: &str = r#"Add-Type -AssemblyName System.Windows.Forms; $d=New-Object Windows.Forms.FolderBrowserDialog; $d.Description='选择 Steam 扩展目录'; $d.ShowNewFolderButton=$false; if($d.ShowDialog() -eq 'OK'){[Console]::Write($d.SelectedPath)}"#;
    const ARCHIVE: &str = r#"Add-Type -AssemblyName System.Windows.Forms; $d=New-Object Windows.Forms.OpenFileDialog; $d.Filter='扩展包 (*.zip;*.crx)|*.zip;*.crx'; $d.Multiselect=$false; $d.CheckFileExists=$true; if($d.ShowDialog() -eq 'OK'){[Console]::Write($d.FileName)}"#;
    let script=format!("$ErrorActionPreference='Stop'; [Console]::OutputEncoding=New-Object Text.UTF8Encoding($false); {}",if folder{FOLDER}else{ARCHIVE});
    // The fixed dialog script takes no external input.
    let output = std::process::Command::new("powershell.exe")
        .creation_flags(0x08000000)
        .args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-STA",
            "-Command",
            &script,
        ])
        .output()
        .map_err(|_| "没能打开选择窗口；可粘贴完整路径")?;
    if !output.status.success() {
        return Err("没能打开选择窗口；可粘贴完整路径".into());
    }
    let path = String::from_utf8(output.stdout).map_err(|_| "无法读取选择的路径")?;
    Ok((!path.trim().is_empty()).then_some(path))
}

#[cfg(not(target_os = "windows"))]
pub fn pick(_: bool) -> Result<Option<String>, String> {
    Err("此平台请粘贴完整路径".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    fn fixture(entries: &[(&str, &str)]) -> Vec<u8> {
        let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (p, s) in entries {
            z.start_file(*p, zip::write::SimpleFileOptions::default())
                .unwrap();
            z.write_all(s.as_bytes()).unwrap();
        }
        z.finish().unwrap().into_inner()
    }
    #[test]
    fn prepares_wrapped_zip_without_overwriting_and_rejects_traversal() {
        let root =
            std::env::temp_dir().join(format!("steam-installer-fixture-{}", std::process::id()));
        let z = fixture(&[
            ("test/manifest.json", MARKER_MANIFEST),
            ("test/marker.js", MARKER_JS),
        ]);
        let a = extract(&z, &root).unwrap();
        let b = extract(&z, &root).unwrap();
        assert_ne!(a.path, b.path);
        assert!(Path::new(&a.path).join("marker.js").exists());
        assert_eq!(a.sites, ["https://store.steampowered.com/about/"]);
        assert!(a.permissions.is_empty());
        assert!(extract(
            &fixture(&[("manifest.json", MARKER_MANIFEST), ("../out", "no")]),
            &root
        )
        .is_err());
        assert!(extract(
            &fixture(&[("manifest.json", MARKER_MANIFEST), ("CON.txt", "no")]),
            &root
        )
        .is_err());
    }
    #[test]
    fn crx3_reads_declared_zip_offset_and_discloses_unsigned_workflow() {
        let mut crx = b"Cr24\x03\0\0\0\x04\0\0\0head".to_vec();
        crx.extend_from_slice(&fixture(&[("manifest.json", MARKER_MANIFEST)]));
        let (_, flag) = zip_bytes(&crx).unwrap();
        assert!(flag);
        crx[8] = 255;
        assert!(zip_bytes(&crx).is_err());
    }
}
