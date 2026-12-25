//! Shared application state and orchestration methods used by Tauri commands,
//! the log watcher and the cloud capture window.

use crate::assets::AssetStore;
use crate::attribution::{attribute_account, derive_utc};
use crate::catalog::{CatalogManager, CatalogSource, LoadedCatalog};
use crate::constants::API_TIMEOUT_SECS;
use crate::credentials;
use crate::db::{AssetStateRow, CatalogStateRow, Database};
use crate::diag::{mask_identifier, now_utc_rfc3339};
use crate::import_export::ParsedImport;
use crate::link::GachaLink;
use crate::log_capture::{
    discover_log_paths, resolve_log_candidate, start_log_watcher, LogSignal, LogWatcherHandle,
};
use crate::model::Account;
use crate::net::build_client;
use crate::sync::{run_sync_at, LinkStore, PendingLinkSummary, SyncSummary};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AppSettings {
    /// system / dark / light
    pub theme: String,
    pub language: String,
    pub auto_sync_on_capture: bool,
    pub cloud_auto_assist: bool,
    pub asset_auto_download: bool,
    pub log_candidates: Vec<String>,
    /// Account ids whose link is remembered in Windows Credential Manager.
    pub remember_link_accounts: Vec<String>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: "system".into(),
            language: "zh-Hans".into(),
            auto_sync_on_capture: false,
            cloud_auto_assist: true,
            asset_auto_download: true,
            log_candidates: vec![],
            remember_link_accounts: vec![],
        }
    }
}

impl AppSettings {
    pub fn validate(&mut self) -> Result<(), String> {
        if !matches!(self.theme.as_str(), "system" | "dark" | "light") {
            return Err("invalid_theme".into());
        }
        if !matches!(self.language.as_str(), "zh-Hans" | "en") {
            self.language = "zh-Hans".into();
        }
        if self.log_candidates.len() > 30 {
            return Err("too_many_log_candidates".into());
        }
        self.log_candidates
            .retain(|p| !p.trim().is_empty() && p.len() <= 600);
        self.log_candidates.sort();
        self.log_candidates.dedup();
        self.remember_link_accounts.sort();
        self.remember_link_accounts.dedup();
        Ok(())
    }
}

#[derive(Clone, Debug, Default)]
pub struct CloudSessionState {
    pub label: Option<String>,
    pub profile_dir: Option<PathBuf>,
    pub host: Option<String>,
    pub captured: bool,
    pub opened_at: Option<String>,
}

#[derive(Clone, Debug)]
pub struct PendingImport {
    pub id: String,
    pub parsed: ParsedImport,
    pub created_at: String,
}

pub struct IngestOutcome {
    pub account_id: Option<String>,
    pub account_created: bool,
    pub known_region: Option<String>,
    pub known_timezone: Option<String>,
}

pub struct AppState {
    pub db: Arc<Database>,
    pub data_dir: PathBuf,
    pub catalog: parking_lot::RwLock<LoadedCatalog>,
    pub catalog_manager: CatalogManager,
    pub assets: AssetStore,
    pub links: parking_lot::RwLock<LinkStore>,
    pub log_watch: parking_lot::Mutex<Option<LogWatcherHandle>>,
    pub watched_paths: parking_lot::RwLock<Vec<PathBuf>>,
    pub settings: parking_lot::RwLock<AppSettings>,
    pub cloud: parking_lot::Mutex<CloudSessionState>,
    pub pending_imports: parking_lot::Mutex<HashMap<String, PendingImport>>,
    pub sync_running: AtomicBool,
    pub sync_summaries: parking_lot::RwLock<HashMap<String, SyncSummary>>,
    pub asset_cancel: parking_lot::Mutex<Option<Arc<AtomicBool>>>,
    pub client: reqwest::Client,
}

impl AppState {
    pub fn new(data_dir: PathBuf, db: Arc<Database>) -> Result<Arc<Self>, String> {
        let catalog_manager = CatalogManager::production(data_dir.clone());
        let loaded = catalog_manager.load();
        let assets = AssetStore::production(data_dir.clone());
        assets.load();

        let settings = db
            .get_setting("app_settings")
            .ok()
            .flatten()
            .and_then(|s| serde_json::from_str::<AppSettings>(&s).ok())
            .unwrap_or_default();

        let client =
            build_client(API_TIMEOUT_SECS).map_err(|_| "http_client_unavailable".to_string())?;

        let state = Arc::new(Self {
            db,
            data_dir,
            catalog: parking_lot::RwLock::new(loaded),
            catalog_manager,
            assets,
            links: parking_lot::RwLock::new(LinkStore::default()),
            log_watch: parking_lot::Mutex::new(None),
            watched_paths: parking_lot::RwLock::new(Vec::new()),
            settings: parking_lot::RwLock::new(settings),
            cloud: parking_lot::Mutex::new(CloudSessionState::default()),
            pending_imports: parking_lot::Mutex::new(HashMap::new()),
            sync_running: AtomicBool::new(false),
            sync_summaries: parking_lot::RwLock::new(HashMap::new()),
            asset_cancel: parking_lot::Mutex::new(None),
            client,
        });

        state.persist_catalog_state();
        let _ = state.recompute_all();
        let _ = state.db.cleanup_sync_runs(
            &(chrono::Utc::now()
                - chrono::Duration::days(crate::constants::SYNC_RUN_RETENTION_DAYS))
            .to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
        );
        Ok(state)
    }

    // ---------- settings ----------

    pub fn persist_settings(&self) -> Result<(), String> {
        let json = serde_json::to_string(&*self.settings.read())
            .map_err(|_| "serialize_failed".to_string())?;
        self.db
            .set_setting("app_settings", &json)
            .map_err(|_| "db_error".to_string())
    }

    pub fn update_settings(&self, mut patch: AppSettings) -> Result<AppSettings, String> {
        patch.validate()?;
        // Preserve remembered accounts only through explicit account commands.
        {
            let mut s = self.settings.write();
            let remembered = s.remember_link_accounts.clone();
            patch.remember_link_accounts = remembered;
            *s = patch;
        }
        self.persist_settings()?;
        Ok(self.settings.read().clone())
    }

    pub fn effective_log_paths(&self) -> Vec<PathBuf> {
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        let mut push = |p: PathBuf| {
            let key = p.to_string_lossy().to_lowercase();
            if seen.insert(key) {
                out.push(p);
            }
        };
        for raw in &self.settings.read().log_candidates {
            let p = PathBuf::from(raw);
            if let Some(resolved) = resolve_log_candidate(&p) {
                push(resolved);
            } else if p.is_file() {
                push(p);
            }
        }
        for p in discover_log_paths() {
            push(p);
        }
        out
    }

    // ---------- catalog ----------

    pub fn persist_catalog_state(&self) {
        let loaded = self.catalog.read().clone();
        let row = CatalogStateRow {
            sequence: loaded.catalog.sequence,
            catalog_version: loaded.catalog.catalog_version.clone(),
            schema_version: loaded.catalog.schema_version,
            sha256: loaded.sha256.clone(),
            signature_key_id: loaded.key_id.clone(),
            installed_at: loaded.installed_at.clone(),
            source: match loaded.source {
                CatalogSource::Installed => "installed".to_string(),
                CatalogSource::Local => "local".to_string(),
                CatalogSource::Baseline => "baseline".to_string(),
            },
            degraded: loaded.degraded,
        };
        let _ = self.db.save_catalog_state(&row);
    }

    pub async fn check_catalog_update(
        &self,
    ) -> Result<LoadedCatalog, crate::catalog::CatalogUpdateError> {
        let current = self.catalog.read().clone();
        let updated = self
            .catalog_manager
            .fetch_update(&current, &self.client)
            .await?;
        {
            *self.catalog.write() = updated.clone();
        }
        self.persist_catalog_state();
        let _ = self.recompute_all();
        Ok(updated)
    }

    /// Personal local mode: replace the active catalog with an unsigned JSON file.
    pub fn import_local_catalog(&self, bytes: &[u8]) -> Result<LoadedCatalog, String> {
        let updated = self
            .catalog_manager
            .import_local(bytes)
            .map_err(|e| match e {
                crate::catalog::CatalogUpdateError::Invalid(detail) => {
                    format!("目录内容校验失败：{detail}")
                }
                crate::catalog::CatalogUpdateError::Incompatible(detail) => {
                    format!("目录要求更高的客户端版本：{detail}")
                }
                other => other.to_string(),
            })?;
        *self.catalog.write() = updated.clone();
        self.persist_catalog_state();
        let _ = self.recompute_all();
        Ok(updated)
    }

    pub fn reset_local_catalog(&self) -> Result<LoadedCatalog, String> {
        self.catalog_manager
            .reset_local()
            .map_err(|e| e.to_string())?;
        let loaded = self.catalog_manager.load();
        *self.catalog.write() = loaded.clone();
        self.persist_catalog_state();
        let _ = self.recompute_all();
        Ok(loaded)
    }

    // ---------- attribution / rule recomputation ----------

    pub fn recompute_account(&self, account_id: &str) -> Result<(), String> {
        let account = self
            .db
            .get_account(account_id)
            .map_err(|_| "db_error".to_string())?
            .ok_or_else(|| "account_not_found".to_string())?;
        let catalog = self.catalog.read().catalog.clone();
        let mut records = self
            .db
            .list_records(account_id)
            .map_err(|_| "db_error".to_string())?;
        let mut updates = Vec::with_capacity(records.len());
        for r in &mut records {
            let utc = derive_utc(&r.pulled_at_raw, &account.timezone)
                .map(|d| d.to_rfc3339_opts(chrono::SecondsFormat::Secs, true));
            r.pulled_at_utc = utc.clone();
            updates.push((r.id, utc));
        }
        self.db
            .update_pulled_at_utc(account_id, &updates)
            .map_err(|_| "db_error".to_string())?;
        let assignments = attribute_account(&records, &account, &catalog);
        self.db
            .replace_assignments(account_id, &assignments)
            .map_err(|_| "db_error".to_string())?;
        Ok(())
    }

    pub fn recompute_all(&self) -> Result<(), String> {
        let accounts = self
            .db
            .list_accounts()
            .map_err(|_| "db_error".to_string())?;
        for a in accounts {
            self.recompute_account(&a.id)?;
        }
        Ok(())
    }

    // ---------- links / accounts ----------

    pub fn pending_summary_for_link(&self, link: &GachaLink) -> PendingLinkSummary {
        let existing = self
            .db
            .find_account(&link.player_id, &link.server_id)
            .ok()
            .flatten();
        let (region, timezone) = match &existing {
            Some(account) => (Some(account.region.clone()), Some(account.timezone.clone())),
            None => self
                .catalog
                .read()
                .catalog
                .server(&link.server_id)
                .map(|s| (Some(s.region.clone()), Some(s.timezone.clone())))
                .unwrap_or((None, None)),
        };
        let info = self.links.read();
        let captured_at = info
            .get_by_key(&link.account_key())
            .map(|p| p.captured_at.clone())
            .unwrap_or_else(now_utc_rfc3339);
        let (origin, source_label, needs_sync) = info
            .get_by_key(&link.account_key())
            .map(|p| (p.origin.clone(), p.source_label.clone(), !p.used))
            .unwrap_or_else(|| ("manual".to_string(), None, true));
        drop(info);
        PendingLinkSummary {
            pending_id: crate::sync::pending_id_for_key(&link.account_key()),
            player_id_masked: mask_identifier(&link.player_id),
            server_id_masked: mask_identifier(&link.server_id),
            origin,
            source_label,
            captured_at,
            server_known: region.is_some(),
            region,
            timezone,
            existing_account_id: existing.map(|a| a.id),
            needs_sync,
        }
    }

    /// Stores a validated link, creates/updates a known account, and optionally remembers it.
    pub fn ingest_link(
        &self,
        link: GachaLink,
        origin: &str,
        source_label: Option<String>,
    ) -> IngestOutcome {
        let key = link.account_key();
        self.links
            .write()
            .insert_link(link.clone(), origin, source_label);

        let existing = self
            .db
            .find_account(&link.player_id, &link.server_id)
            .ok()
            .flatten();
        if let Some(account) = existing {
            let remember = self
                .settings
                .read()
                .remember_link_accounts
                .contains(&account.id);
            if remember {
                let _ = credentials::store_link(&key, link.expose_raw_url());
            }
            return IngestOutcome {
                account_id: Some(account.id.clone()),
                account_created: false,
                known_region: Some(account.region.clone()),
                known_timezone: Some(account.timezone.clone()),
            };
        }

        let server = self.catalog.read().catalog.server(&link.server_id).cloned();
        let Some(server) = server else {
            return IngestOutcome {
                account_id: None,
                account_created: false,
                known_region: None,
                known_timezone: None,
            };
        };
        let label = if server.region == "cn" {
            "国服账号"
        } else {
            "国际服账号"
        };
        let account = match self.db.create_account(
            &link.player_id,
            &link.server_id,
            &server.region,
            &server.timezone,
            label,
        ) {
            Ok(a) => a,
            Err(_) => {
                return IngestOutcome {
                    account_id: None,
                    account_created: false,
                    known_region: Some(server.region),
                    known_timezone: Some(server.timezone),
                }
            }
        };
        let remember = self
            .settings
            .read()
            .remember_link_accounts
            .contains(&account.id);
        if remember {
            let _ = credentials::store_link(&key, link.expose_raw_url());
        }
        IngestOutcome {
            account_id: Some(account.id),
            account_created: true,
            known_region: Some(server.region),
            known_timezone: Some(server.timezone),
        }
    }

    pub fn confirm_pending_link_region(
        &self,
        pending_id: &str,
        region: &str,
        remember: bool,
    ) -> Result<Account, String> {
        let (region_norm, tz) = match region {
            "cn" => ("cn", "Asia/Shanghai"),
            "global" => ("global", "UTC"),
            _ => return Err("invalid_region".into()),
        };
        let (key, link_info) = {
            let links = self.links.read();
            let (k, info) = links
                .find_by_pending_id(pending_id)
                .ok_or_else(|| "link_missing".to_string())?;
            (k, info.link.clone())
        };
        let player_id = link_info.player_id.clone();
        let server_id = link_info.server_id.clone();
        let existed = self.db.find_account(&player_id, &server_id).ok().flatten();
        let (account, created) = match existed {
            Some(old) => (old, false),
            None => {
                let label = if region_norm == "cn" {
                    "国服账号"
                } else {
                    "国际服账号"
                };
                let account = self
                    .db
                    .create_account(&player_id, &server_id, region_norm, tz, label)
                    .map_err(|_| "db_error".to_string())?;
                (account, true)
            }
        };
        if remember {
            let mut s = self.settings.write();
            if !s.remember_link_accounts.contains(&account.id) {
                s.remember_link_accounts.push(account.id.clone());
            }
            drop(s);
            let _ = self.persist_settings();
            let _ = credentials::store_link(&key, link_info.expose_raw_url());
        }
        if created {
            let _ = self.recompute_account(&account.id);
        }
        Ok(account)
    }

    /// Corrects the display timezone used to interpret raw log timestamps for an
    /// account (useful for Global servers outside the catalog's default UTC).
    pub fn set_account_timezone(
        &self,
        account_id: &str,
        timezone: &str,
    ) -> Result<Account, String> {
        let account = self
            .db
            .get_account(account_id)
            .map_err(|_| "db_error".to_string())?
            .ok_or_else(|| "account_not_found".to_string())?;
        let trimmed = timezone.trim();
        if trimmed.is_empty() || trimmed.len() > 64 {
            return Err("invalid_timezone".into());
        }
        trimmed
            .parse::<chrono_tz::Tz>()
            .map_err(|_| "invalid_timezone".to_string())?;
        self.db
            .update_account_region_timezone(account_id, &account.region, trimmed)
            .map_err(|_| "db_error".to_string())?;
        let updated = self
            .db
            .get_account(account_id)
            .map_err(|_| "db_error".to_string())?
            .ok_or_else(|| "account_not_found".to_string())?;
        self.recompute_account(account_id)?;
        Ok(updated)
    }

    pub fn set_remember_link(&self, account_id: &str, enabled: bool) -> Result<(), String> {
        let account = self
            .db
            .get_account(account_id)
            .map_err(|_| "db_error".to_string())?
            .ok_or_else(|| "account_not_found".to_string())?;
        let key = format!("{}:{}", account.player_id, account.server_id);
        {
            let mut s = self.settings.write();
            s.remember_link_accounts.retain(|id| id != account_id);
            if enabled {
                s.remember_link_accounts.push(account_id.to_string());
            }
        }
        self.persist_settings()?;
        if enabled {
            if let Some(link) = self.links.read().get_by_key(&key).map(|p| p.link.clone()) {
                credentials::store_link(&key, link.expose_raw_url())?;
            }
        } else {
            credentials::clear_link(&key)?;
        }
        Ok(())
    }

    pub fn clear_remembered_link(&self, account_id: &str) -> Result<(), String> {
        let account = self
            .db
            .get_account(account_id)
            .map_err(|_| "db_error".to_string())?
            .ok_or_else(|| "account_not_found".to_string())?;
        let key = format!("{}:{}", account.player_id, account.server_id);
        credentials::clear_link(&key)?;
        {
            let mut s = self.settings.write();
            s.remember_link_accounts.retain(|id| id != account_id);
        }
        self.persist_settings()?;
        Ok(())
    }

    pub fn has_remembered_link(&self, account_id: &str) -> bool {
        self.settings
            .read()
            .remember_link_accounts
            .contains(&account_id.to_string())
    }

    pub fn resolve_link_for_account(&self, account: &Account) -> Option<GachaLink> {
        if let Some(link) = self
            .links
            .read()
            .get_for_account(account)
            .map(|p| p.link.clone())
        {
            return Some(link);
        }
        let key = format!("{}:{}", account.player_id, account.server_id);
        if !self.has_remembered_link(&account.id) {
            return None;
        }
        let raw = credentials::load_link(&key).ok().flatten()?;
        match crate::link::parse_gacha_link(&raw) {
            Ok(link) => {
                self.links
                    .write()
                    .insert_link(link.clone(), "remembered", None);
                Some(link)
            }
            Err(_) => {
                let _ = credentials::clear_link(&key);
                None
            }
        }
    }

    pub fn remove_link_for_account(&self, account: &Account, clear_remembered: bool) {
        self.links.write().remove_for_account(account);
        if clear_remembered {
            let key = format!("{}:{}", account.player_id, account.server_id);
            let _ = credentials::clear_link(&key);
        }
    }

    pub fn delete_account(&self, account_id: &str) -> Result<(), String> {
        let account = self
            .db
            .get_account(account_id)
            .map_err(|_| "db_error".to_string())?
            .ok_or_else(|| "account_not_found".to_string())?;
        let key = format!("{}:{}", account.player_id, account.server_id);
        self.links.write().remove_for_account(&account);
        let _ = credentials::clear_link(&key);
        {
            let mut s = self.settings.write();
            s.remember_link_accounts.retain(|id| id != account_id);
        }
        let _ = self.persist_settings();
        self.db
            .delete_account(account_id)
            .map_err(|_| "db_error".to_string())?;
        self.sync_summaries.write().remove(account_id);
        Ok(())
    }

    // ---------- sync ----------

    pub async fn execute_sync(
        self: Arc<Self>,
        app: AppHandle,
        account_id: String,
        provider: String,
    ) -> Result<SyncSummary, String> {
        if self.sync_running.swap(true, Ordering::SeqCst) {
            return Err("sync_busy".into());
        }
        let result = self.execute_sync_inner(&app, &account_id, &provider).await;
        self.sync_running.store(false, Ordering::SeqCst);
        result
    }

    async fn execute_sync_inner(
        &self,
        app: &AppHandle,
        account_id: &str,
        provider: &str,
    ) -> Result<SyncSummary, String> {
        let account = self
            .db
            .get_account(account_id)
            .map_err(|_| "db_error".to_string())?
            .ok_or_else(|| "account_not_found".to_string())?;
        let catalog = self.catalog.read().catalog.clone();
        let link = self
            .resolve_link_for_account(&account)
            .ok_or_else(|| "link_missing".to_string())?;
        if !matches!(account.region.as_str(), "cn" | "global") {
            return Err("unknown_region".into());
        }
        let _ = app.emit(
            "sync://started",
            serde_json::json!({"accountId": account.id, "provider": provider}),
        );
        let summary = run_sync_at(
            &self.db,
            &catalog,
            &account,
            &link,
            provider,
            &self.client,
            None,
        )
        .await;
        let _ = self.recompute_account(&account.id);
        if summary.expired {
            self.remove_link_for_account(&account, false);
        } else if matches!(summary.result.as_str(), "full" | "partial") {
            self.links
                .write()
                .mark_used_by_key(&format!("{}:{}", account.player_id, account.server_id));
        }
        self.sync_summaries
            .write()
            .insert(account.id.clone(), summary.clone());
        let _ = app.emit("sync://finished", &summary);
        Ok(summary)
    }

    // ---------- log watcher ----------

    pub fn refresh_log_watcher(self: &Arc<Self>, app: &AppHandle) {
        let paths = self.effective_log_paths();
        *self.watched_paths.write() = paths.clone();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let handle = start_log_watcher(paths, tx);
        *self.log_watch.lock() = handle;
        let state = self.clone();
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            while let Some(signal) = rx.recv().await {
                match signal {
                    LogSignal::Captured { path, link } => {
                        let label = path.file_name().map(|s| s.to_string_lossy().to_string());
                        let outcome = state.ingest_link(link.clone(), "log", label);
                        let summary = state.pending_summary_for_link(&link);
                        let _ = app.emit("gacha://link-captured", &summary);
                        if let Some(account_id) = outcome.account_id {
                            if state.settings.read().auto_sync_on_capture {
                                let state2 = state.clone();
                                let app2 = app.clone();
                                tauri::async_runtime::spawn(async move {
                                    let _ = state2
                                        .execute_sync(app2, account_id, "log".to_string())
                                        .await;
                                });
                            }
                        }
                    }
                }
            }
        });
    }

    // ---------- assets ----------

    pub fn persist_asset_state(&self) {
        let status = self.assets.status();
        if let Some(marker) = &status.installed {
            let row = AssetStateRow {
                pack_id: marker.pack_id.clone(),
                scope: marker.scope.clone(),
                sequence: marker.sequence,
                manifest_sha256: marker.manifest_sha256.clone(),
                installed_at: marker.installed_at.clone(),
                bytes: marker.bytes as i64,
                coverage_json: serde_json::json!({
                    "assets": status.assets_count,
                    "resonators": status.resonators_count,
                    "weapons": status.weapons_count,
                    "banners": status.banners_count,
                })
                .to_string(),
            };
            let _ = self.db.save_asset_state(&row);
        }
    }

    pub fn start_asset_update(self: &Arc<Self>, app: &AppHandle, scope: String) {
        if self.assets.is_downloading() {
            return;
        }
        let cancel = Arc::new(AtomicBool::new(false));
        *self.asset_cancel.lock() = Some(cancel.clone());
        let state = self.clone();
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let result = state.assets.update(&scope, &state.client, cancel).await;
            if result.is_ok() {
                state.persist_asset_state();
            }
            let status = state.assets.status();
            let _ = app.emit(
                "asset://status",
                serde_json::json!({
                    "status": status,
                    "error": result.err().map(|e| e.to_string()),
                }),
            );
        });
    }

    pub fn pause_asset_download(&self) {
        if let Some(c) = self.asset_cancel.lock().as_ref() {
            c.store(true, Ordering::SeqCst);
        }
    }

    pub fn clear_asset_cache(&self) -> Result<(), String> {
        self.assets.clear_cache().map_err(|e| e.to_string())?;
        let _ = self.db.clear_asset_state();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn account_timezone_correction_validates_and_persists() {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Database::open(&dir.path().join("tz.sqlite3")).unwrap());
        let state = AppState::new(dir.path().to_path_buf(), db).unwrap();
        let account = state
            .db
            .create_account("10001", "srv-tz", "global", "UTC", "国际服账号")
            .unwrap();
        let updated = state
            .set_account_timezone(&account.id, "Asia/Tokyo")
            .unwrap();
        assert_eq!(updated.timezone, "Asia/Tokyo");
        assert_eq!(updated.region, "global");
        assert_eq!(
            state.db.get_account(&account.id).unwrap().unwrap().timezone,
            "Asia/Tokyo"
        );
        assert!(state
            .set_account_timezone(&account.id, "Not/AZone")
            .is_err());
        assert!(state.set_account_timezone(&account.id, "  ").is_err());
        assert_eq!(
            state.db.get_account(&account.id).unwrap().unwrap().timezone,
            "Asia/Tokyo"
        );
    }

    #[test]
    fn settings_validation_clamps_and_rejects_bad_theme() {
        let mut s = AppSettings {
            log_candidates: vec!["a".into(), "a".into(), "".into()],
            ..AppSettings::default()
        };
        assert!(s.validate().is_ok());
        assert_eq!(s.log_candidates, vec!["a".to_string()]);
        s.theme = "neon".into();
        assert!(s.validate().is_err());
    }

    fn test_link(player_id: &str, server_id: &str) -> GachaLink {
        let raw = format!(
            "https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?svr_id={server_id}&player_id={player_id}&record_id=test-token&resources_id=1"
        );
        crate::link::parse_gacha_link(&raw).unwrap()
    }

    #[test]
    fn existing_account_link_uses_account_identity_without_asking_or_overwriting() {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Database::open(&dir.path().join("link-existing.sqlite3")).unwrap());
        let state = AppState::new(dir.path().to_path_buf(), db).unwrap();
        let account = state
            .db
            .create_account("10001", "srv-existing", "global", "UTC", "国际服账号")
            .unwrap();
        state
            .set_account_timezone(&account.id, "Asia/Tokyo")
            .unwrap();

        let link = test_link("10001", "srv-existing");
        let outcome = state.ingest_link(link.clone(), "manual", None);
        assert_eq!(outcome.account_id.as_deref(), Some(account.id.as_str()));

        let summary = state.pending_summary_for_link(&link);
        assert!(summary.server_known);
        assert_eq!(summary.region.as_deref(), Some("global"));
        assert_eq!(summary.timezone.as_deref(), Some("Asia/Tokyo"));
        assert_eq!(
            summary.existing_account_id.as_deref(),
            Some(account.id.as_str())
        );

        // Even if the user confirms a conflicting region, an existing account keeps
        // its region and timezone.
        let confirmed = state
            .confirm_pending_link_region(&summary.pending_id, "cn", false)
            .unwrap();
        assert_eq!(confirmed.region, "global");
        assert_eq!(confirmed.timezone, "Asia/Tokyo");
        let stored = state.db.get_account(&account.id).unwrap().unwrap();
        assert_eq!(stored.region, "global");
        assert_eq!(stored.timezone, "Asia/Tokyo");
        assert_eq!(state.db.list_accounts().unwrap().len(), 1);
    }

    #[test]
    fn new_link_still_requires_an_explicit_region_once() {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Database::open(&dir.path().join("link-new.sqlite3")).unwrap());
        let state = AppState::new(dir.path().to_path_buf(), db).unwrap();
        let link = test_link("20002", "srv-new");
        let outcome = state.ingest_link(link.clone(), "manual", None);
        assert!(outcome.account_id.is_none());

        let summary = state.pending_summary_for_link(&link);
        assert!(!summary.server_known);
        assert!(summary.existing_account_id.is_none());

        let created = state
            .confirm_pending_link_region(&summary.pending_id, "global", false)
            .unwrap();
        assert_eq!(created.player_id, "20002");
        assert_eq!(created.server_id, "srv-new");
        assert_eq!(created.region, "global");
        assert_eq!(created.timezone, "UTC");

        let again = state.ingest_link(link.clone(), "manual", None);
        assert_eq!(again.account_id.as_deref(), Some(created.id.as_str()));
        assert!(!again.account_created);
        assert!(state.pending_summary_for_link(&link).server_known);
    }
}
