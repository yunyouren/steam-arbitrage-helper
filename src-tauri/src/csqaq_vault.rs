use reqwest::header::HeaderValue;

pub(crate) struct TokenVault {
    target: Option<String>,
}

impl TokenVault {
    pub(crate) fn for_app() -> Self {
        let preview = std::env::args().any(|a| a == "--isolated-preview");
        Self {
            target: (cfg!(windows) && !preview)
                .then(|| "com.local.steam-arbitrage-helper/CSQAQ.ApiToken".into()),
        }
    }

    pub(crate) fn can_remember(&self) -> bool {
        self.target.is_some()
    }

    pub(crate) fn load(&self) -> Result<Option<HeaderValue>, String> {
        #[cfg(windows)]
        if let Some(target) = &self.target {
            return windows::load(target);
        }
        Ok(None)
    }

    pub(crate) fn replace(&self, value: Option<&HeaderValue>) -> Result<(), String> {
        #[cfg(windows)]
        if let Some(target) = &self.target {
            return windows::replace(target, value);
        }
        if value.is_some() {
            return Err("此模式无法使用 Windows 凭据库。可取消勾选，仅本次使用。".into());
        }
        Ok(())
    }

    #[cfg(all(test, windows))]
    pub(crate) fn test_only(target: String) -> Self {
        assert!(target.starts_with("com.local.steam-arbitrage-helper/CSQAQ.Test/"));
        Self { target: Some(target) }
    }
}

pub(crate) fn validated_token(bytes: &[u8]) -> Result<HeaderValue, String> {
    if bytes.is_empty() || bytes.len() > 512 || !bytes.iter().all(|b| (33..=126).contains(b)) {
        return Err("请在本机填入有效的 CSQAQ API 令牌".into());
    }
    let mut header = HeaderValue::from_bytes(bytes).map_err(|_| "令牌格式无效")?;
    header.set_sensitive(true);
    Ok(header)
}

#[cfg(windows)]
mod windows {
    use super::{validated_token, HeaderValue};
    use std::{ffi::c_void, ptr, slice};
    use windows_sys::Win32::{
        Foundation::{GetLastError, ERROR_NOT_FOUND},
        Security::Credentials::{CredDeleteW, CredFree, CredReadW, CredWriteW,
            CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC},
    };

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    struct ReadAllocation(*mut CREDENTIALW);

    impl Drop for ReadAllocation {
        fn drop(&mut self) {
            // CredReadW allocates a single block, including all member buffers.
            unsafe { CredFree(self.0.cast::<c_void>()) };
        }
    }

    pub(super) fn load(target: &str) -> Result<Option<HeaderValue>, String> {
        let name = wide(target);
        let mut raw = ptr::null_mut();
        if unsafe { CredReadW(name.as_ptr(), CRED_TYPE_GENERIC, 0, &mut raw) } == 0 {
            let code = unsafe { GetLastError() };
            if code == ERROR_NOT_FOUND {
                return Ok(None);
            }
            return Err(format!("无法读取 Windows 中保存的 CSQAQ 令牌（{code}）"));
        }
        if raw.is_null() {
            return Err("Windows 凭据库没有返回令牌。请重新保存。".into());
        }
        let allocation = ReadAllocation(raw);
        let credential = unsafe { &*allocation.0 };
        let size = credential.CredentialBlobSize as usize;
        if size == 0 || size > 512 || credential.CredentialBlob.is_null() {
            return Err("本机保存的 CSQAQ 令牌无效。请清除后重新填写。".into());
        }
        let bytes = unsafe { slice::from_raw_parts(credential.CredentialBlob, size) };
        validated_token(bytes).map(Some)
            .map_err(|_| "本机保存的 CSQAQ 令牌无效。请清除后重新填写。".into())
    }

    pub(super) fn replace(target: &str, value: Option<&HeaderValue>) -> Result<(), String> {
        let mut name = wide(target);
        let Some(value) = value else {
            if unsafe { CredDeleteW(name.as_ptr(), CRED_TYPE_GENERIC, 0) } != 0 {
                return Ok(());
            }
            let code = unsafe { GetLastError() };
            return if code == ERROR_NOT_FOUND { Ok(()) } else {
                Err(format!("未能清除 Windows 中保存的 CSQAQ 令牌（{code}）"))
            };
        };
        let mut user = wide("CSQAQ");
        let bytes = value.as_bytes();
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: name.as_mut_ptr(),
            UserName: user.as_mut_ptr(),
            CredentialBlobSize: bytes.len() as u32,
            CredentialBlob: bytes.as_ptr().cast_mut(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..CREDENTIALW::default()
        };
        if unsafe { CredWriteW(&credential, 0) } == 0 {
            let code = unsafe { GetLastError() };
            return Err(format!("无法记住令牌：Windows 凭据库写入失败（{code}）。可取消勾选，仅本次使用。"));
        }
        Ok(())
    }
}
