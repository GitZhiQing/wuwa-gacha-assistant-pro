//! "Remember until expired" storage in Windows Credential Manager. Full links
//! never touch SQLite, settings JSON, exports or logs.

#[cfg(not(test))]
use crate::util::sha256_hex;

#[cfg(not(test))]
const SERVICE: &str = "wuwa-gacha-assistant-pro";

#[cfg(not(test))]
fn username_for(account_key: &str) -> String {
    sha256_hex(format!("gacha-link:{account_key}").as_bytes())
}

#[cfg(not(test))]
pub fn store_link(account_key: &str, raw_url: &str) -> Result<(), String> {
    let entry = keyring::Entry::new(SERVICE, &username_for(account_key))
        .map_err(|_| "credential_store_unavailable".to_string())?;
    entry
        .set_password(raw_url)
        .map_err(|_| "credential_store_failed".to_string())
}

#[cfg(test)]
pub fn store_link(_account_key: &str, _raw_url: &str) -> Result<(), String> {
    // Unit tests must not touch the real Windows Credential Manager.
    Ok(())
}

#[cfg(not(test))]
pub fn load_link(account_key: &str) -> Result<Option<String>, String> {
    let entry = keyring::Entry::new(SERVICE, &username_for(account_key))
        .map_err(|_| "credential_store_unavailable".to_string())?;
    match entry.get_password() {
        Ok(p) => Ok(Some(p)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err("credential_store_failed".to_string()),
    }
}

#[cfg(test)]
pub fn load_link(_account_key: &str) -> Result<Option<String>, String> {
    Ok(None)
}

#[cfg(not(test))]
pub fn clear_link(account_key: &str) -> Result<(), String> {
    let entry = keyring::Entry::new(SERVICE, &username_for(account_key))
        .map_err(|_| "credential_store_unavailable".to_string())?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("credential_store_failed".to_string()),
    }
}

#[cfg(test)]
pub fn clear_link(_account_key: &str) -> Result<(), String> {
    Ok(())
}

pub fn has_link(account_key: &str) -> bool {
    matches!(load_link(account_key), Ok(Some(_)))
}
