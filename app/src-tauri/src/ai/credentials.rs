use zeroize::Zeroizing;

pub const TARGET: &str = "studio.inksoul.desktop/OpenAI";
pub type Secret = Zeroizing<String>;

#[cfg(windows)]
mod platform {
    use super::Secret;
    use std::{ptr, slice, str};
    use windows_sys::Win32::Foundation::{GetLastError, ERROR_NOT_FOUND};
    use windows_sys::Win32::Security::Credentials::*;

    fn wide(name: &str) -> Vec<u16> {
        name.encode_utf16().chain(Some(0)).collect()
    }

    pub fn read(name: &str) -> Result<Option<Secret>, &'static str> {
        let mut raw = ptr::null_mut();
        // CredReadW allocates the credential and its blob together. Copy the
        // secret before releasing that allocation, including on invalid data.
        unsafe {
            if CredReadW(wide(name).as_ptr(), CRED_TYPE_GENERIC, 0, &mut raw) == 0 {
                return if GetLastError() == ERROR_NOT_FOUND { Ok(None) } else { Err("credential-store") };
            }
            let c = &*raw;
            let result = if c.CredentialBlob.is_null() || c.CredentialBlobSize == 0
                || c.CredentialBlobSize > CRED_MAX_CREDENTIAL_BLOB_SIZE {
                Err("credential-store")
            } else {
                str::from_utf8(slice::from_raw_parts(c.CredentialBlob, c.CredentialBlobSize as usize))
                    .map(|s| Some(Secret::new(s.to_owned()))).map_err(|_| "credential-store")
            };
            CredFree(raw.cast());
            result
        }
    }

    pub fn store(name: &str, key: &str) -> Result<(), &'static str> {
        let mut target = wide(name);
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: target.as_mut_ptr(),
            CredentialBlobSize: key.len() as u32,
            CredentialBlob: key.as_ptr().cast_mut(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        // CredWriteW copies these borrowed buffers during this call.
        if unsafe { CredWriteW(&credential, 0) } == 0 { Err("credential-store") } else { Ok(()) }
    }

    pub fn forget(name: &str) -> Result<(), &'static str> {
        unsafe {
            if CredDeleteW(wide(name).as_ptr(), CRED_TYPE_GENERIC, 0) != 0 || GetLastError() == ERROR_NOT_FOUND {
                Ok(())
            } else {
                Err("credential-store")
            }
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::Secret;
    pub fn read(_: &str) -> Result<Option<Secret>, &'static str> { Err("credential-store") }
    pub fn store(_: &str, _: &str) -> Result<(), &'static str> { Err("credential-store") }
    pub fn forget(_: &str) -> Result<(), &'static str> { Err("credential-store") }
}
pub use platform::{forget, read, store};

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    #[test]
    #[ignore = "writes and removes a unique disposable Windows credential"]
    fn windows_credential_roundtrip() {
        let target = format!("studio.inksoul.test/{}", uuid::Uuid::new_v4());
        assert!(read(&target).unwrap().is_none());
        store(&target, "test-fixture-first").unwrap();
        store(&target, "test-fixture-updated").unwrap();
        let matches = read(&target).unwrap().is_some_and(|key| key.as_str() == "test-fixture-updated");
        forget(&target).unwrap();
        assert!(matches);
        assert!(read(&target).unwrap().is_none());
        forget(&target).unwrap();
    }
}
