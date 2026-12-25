//! Optional "remember until expired" storage in Windows Credential Manager. Full links
//! never touch SQLite, settings JSON, exports or logs.

use crate::util::sha256_hex;

const SERVICE: &str = "wuwa-gacha-assistant-pro";

fn username_for(account_key: &str) -> String {
    sha256_hex(format!("gacha-link:{account_key}").as_bytes())
}

pub fn store_link(account_key: &str, raw_url: &str) -> Result<(), String> {
    let entry = keyring::Entry::new(SERVICE, &username_for(account_key))
        .map_err(|_| "credential_store_unavailable".to_string())?;
    entry
        .set_password(raw_url)
        .map_err(|_| "credential_store_failed".to_string())
}

pub fn load_link(account_key: &str) -> Result<Option<String>, String> {
    let entry = keyring::Entry::new(SERVICE, &username_for(account_key))
        .map_err(|_| "credential_store_unavailable".to_string())?;
    match entry.get_password() {
        Ok(p) => Ok(Some(p)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err("credential_store_failed".to_string()),
    }
}

pub fn clear_link(account_key: &str) -> Result<(), String> {
    let entry = keyring::Entry::new(SERVICE, &username_for(account_key))
        .map_err(|_| "credential_store_unavailable".to_string())?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("credential_store_failed".to_string()),
    }
}

pub fn has_link(account_key: &str) -> bool {
    matches!(load_link(account_key), Ok(Some(_)))
}
