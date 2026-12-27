//! Tauri command surface. All commands return redacted DTOs or typed error code strings;
//! none accepts or returns full links/tokens.

use crate::cloud;
use crate::constants::{MAX_CATALOG_BYTES, MAX_IMPORT_BYTES};
use crate::dto::{
    self, AccountDto, ApplyImportResultDto, AssetStatusDto, BannerDetailDto, BannerListDto,
    BootstrapDto, CatalogStatusDto, CodexDto, GachaSummaryDto, ImportPreviewDto, LogCandidateDto,
    OverviewDto, PendingLinkSummaryDto, RecordsDto, ResolvedAssetDto, SyncStateDto,
};
use crate::import_export::{self, ImportGroupSelection, ParsedImport};
use crate::legacy::{LegacyPoolSummary, LegacySyncSummary};
use crate::link::parse_gacha_link;
use crate::model::Account;
use crate::state::{AppSettings, AppState, PendingImport};
use crate::sync::SyncSummary;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

type Shared = Arc<AppState>;

fn account_by_id(state: &AppState, id: &str) -> Result<Account, String> {
    state
        .db
        .get_account(id)
        .map_err(|_| "db_error".to_string())?
        .ok_or_else(|| "account_not_found".to_string())
}

#[tauri::command]
pub fn get_bootstrap(state: State<'_, Shared>) -> BootstrapDto {
    dto::build_bootstrap(state.inner())
}

#[tauri::command]
pub fn get_gacha_summary(
    state: State<'_, Shared>,
    account_id: String,
) -> Result<GachaSummaryDto, String> {
    dto::build_gacha_summary(state.inner(), &account_id)
}

#[tauri::command]
pub fn get_codex(state: State<'_, Shared>, account_id: String) -> Result<CodexDto, String> {
    dto::build_codex(state.inner(), &account_id)
}

#[tauri::command]
pub fn get_overview(state: State<'_, Shared>, account_id: String) -> Result<OverviewDto, String> {
    dto::build_overview(state.inner(), &account_id)
}

#[tauri::command]
pub fn get_banner_list(
    state: State<'_, Shared>,
    account_id: String,
) -> Result<BannerListDto, String> {
    dto::build_banner_list(state.inner(), &account_id)
}

#[tauri::command]
pub fn get_banner_detail(
    state: State<'_, Shared>,
    account_id: String,
    banner_id: String,
) -> Result<BannerDetailDto, String> {
    dto::build_banner_detail(state.inner(), &account_id, &banner_id)
}

#[tauri::command]
pub fn get_records(state: State<'_, Shared>, account_id: String) -> Result<RecordsDto, String> {
    dto::build_records(state.inner(), &account_id)
}

#[tauri::command]
pub fn get_sync_state(
    state: State<'_, Shared>,
    account_id: Option<String>,
) -> Result<SyncStateDto, String> {
    dto::build_sync_state(state.inner(), account_id.as_deref())
}

#[tauri::command]
pub async fn start_sync(
    app: AppHandle,
    state: State<'_, Shared>,
    account_id: String,
    provider: Option<String>,
) -> Result<SyncSummary, String> {
    let state = state.inner().clone();
    state
        .execute_sync(
            app,
            account_id,
            provider.unwrap_or_else(|| "manual".to_string()),
        )
        .await
}

#[tauri::command]
pub fn submit_manual_link(
    app: AppHandle,
    state: State<'_, Shared>,
    text: String,
) -> Result<PendingLinkSummaryDto, String> {
    let link = parse_gacha_link(&text).map_err(|e| e.message.to_string())?;
    let status = state.inner().clone();
    let outcome = status.ingest_link(link.clone(), "manual", None);
    let summary = status.pending_summary_for_link(&link);
    let _ = app.emit("gacha://link-captured", &summary);
    if let Some(account_id) = outcome.account_id {
        if status.settings.read().auto_sync_on_capture {
            let state2 = status.clone();
            let app2 = app.clone();
            tauri::async_runtime::spawn(async move {
                let _ = state2
                    .execute_sync(app2, account_id, "manual".to_string())
                    .await;
            });
        }
    }
    Ok(summary.into())
}

#[tauri::command]
pub fn confirm_pending_region(
    app: AppHandle,
    state: State<'_, Shared>,
    pending_id: String,
    region: String,
) -> Result<AccountDto, String> {
    let account = state
        .inner()
        .confirm_pending_link_region(&pending_id, &region)?;
    let _ = app.emit("accounts://updated", ());
    Ok(dto::account_dto(state.inner(), &account))
}

#[tauri::command]
pub fn discard_pending_link(
    app: AppHandle,
    state: State<'_, Shared>,
    pending_id: String,
) -> Result<(), String> {
    state
        .inner()
        .links
        .write()
        .remove_by_pending_id(&pending_id);
    let _ = app.emit("gacha://link-discarded", ());
    Ok(())
}

#[tauri::command]
pub fn update_account_label(
    state: State<'_, Shared>,
    account_id: String,
    label: String,
) -> Result<AccountDto, String> {
    let trimmed: String = label.trim().chars().take(40).collect();
    if trimmed.is_empty() {
        return Err("label_empty".into());
    }
    state
        .db
        .update_account_label(&account_id, &trimmed)
        .map_err(|_| "db_error".to_string())?;
    let account = account_by_id(state.inner(), &account_id)?;
    Ok(dto::account_dto(state.inner(), &account))
}

#[tauri::command]
pub fn set_account_timezone(
    app: AppHandle,
    state: State<'_, Shared>,
    account_id: String,
    timezone: String,
) -> Result<AccountDto, String> {
    let account = state.inner().set_account_timezone(&account_id, &timezone)?;
    let _ = app.emit("accounts://updated", ());
    Ok(dto::account_dto(state.inner(), &account))
}

#[tauri::command]
pub fn delete_account(
    app: AppHandle,
    state: State<'_, Shared>,
    account_id: String,
) -> Result<(), String> {
    state.inner().delete_account(&account_id)?;
    let _ = app.emit("accounts://updated", ());
    Ok(())
}

// ---------- log sources ----------

#[tauri::command]
pub fn add_log_candidate(
    app: AppHandle,
    state: State<'_, Shared>,
    path: String,
) -> Result<Vec<LogCandidateDto>, String> {
    let raw = PathBuf::from(path.trim());
    if raw.as_os_str().is_empty() {
        return Err("path_empty".into());
    }
    let resolved = crate::log_capture::resolve_log_candidate(&raw)
        .ok_or_else(|| "log_not_found".to_string())?;
    let resolved_str = resolved.to_string_lossy().to_string();
    {
        let mut settings = state.settings.write();
        if !settings.log_candidates.iter().any(|p| p == &resolved_str) {
            settings.log_candidates.push(resolved_str);
        }
        settings.validate()?;
    }
    state.persist_settings()?;
    state.refresh_log_watcher(&app);
    let _ = app.emit("log://status", ());
    Ok(dto::log_candidate_dtos(state.inner()))
}

#[tauri::command]
pub fn remove_log_candidate(
    app: AppHandle,
    state: State<'_, Shared>,
    path: String,
) -> Result<Vec<LogCandidateDto>, String> {
    {
        let mut settings = state.settings.write();
        settings.log_candidates.retain(|p| p != &path);
    }
    state.persist_settings()?;
    state.refresh_log_watcher(&app);
    let _ = app.emit("log://status", ());
    Ok(dto::log_candidate_dtos(state.inner()))
}

#[tauri::command]
pub fn refresh_log_candidates(
    app: AppHandle,
    state: State<'_, Shared>,
) -> Result<Vec<LogCandidateDto>, String> {
    state.refresh_log_watcher(&app);
    let _ = app.emit("log://status", ());
    Ok(dto::log_candidate_dtos(state.inner()))
}

// ---------- cloud ----------

#[tauri::command]
pub fn open_cloud_page() -> Result<(), String> {
    cloud::open_cloud_page()
}

#[tauri::command]
pub fn open_cloud_bookmarklet_helper(state: State<'_, Shared>) -> Result<(), String> {
    cloud::open_bookmarklet_helper(&state.data_dir)
}

#[tauri::command]
pub fn start_cloud_clipboard_watch(app: AppHandle, state: State<'_, Shared>) -> Result<(), String> {
    cloud::start_clipboard_watch(app, state.inner().clone())
}

#[tauri::command]
pub fn stop_cloud_clipboard_watch(state: State<'_, Shared>) {
    cloud::stop_clipboard_watch(state.inner());
}

// ---------- catalog / assets ----------

#[tauri::command]
pub fn get_catalog_status(state: State<'_, Shared>) -> CatalogStatusDto {
    dto::catalog_status(state.inner())
}

#[tauri::command]
pub async fn check_catalog_update(
    app: AppHandle,
    state: State<'_, Shared>,
) -> Result<CatalogStatusDto, String> {
    let status = state.inner().clone();
    match status.check_catalog_update().await {
        Ok(_) => {
            let _ = app.emit("catalog://updated", dto::catalog_status(&status));
            Ok(dto::catalog_status(state.inner()))
        }
        Err(e) => {
            let _ = app.emit(
                "catalog://update-failed",
                serde_json::json!({"message": e.to_string(), "status": dto::catalog_status(state.inner())}),
            );
            Err(e.to_string())
        }
    }
}

#[tauri::command]
pub fn import_local_catalog(
    app: AppHandle,
    state: State<'_, Shared>,
    path: String,
) -> Result<CatalogStatusDto, String> {
    let p = PathBuf::from(path);
    let meta = std::fs::metadata(&p).map_err(|_| "file_not_found".to_string())?;
    if meta.len() as usize > MAX_CATALOG_BYTES {
        return Err("目录文件超过大小上限".into());
    }
    let bytes = std::fs::read(&p).map_err(|_| "file_read_failed".to_string())?;
    let _ = state.inner().import_local_catalog(&bytes)?;
    let _ = app.emit("catalog://updated", dto::catalog_status(state.inner()));
    Ok(dto::catalog_status(state.inner()))
}

#[tauri::command]
pub fn reset_local_catalog(
    app: AppHandle,
    state: State<'_, Shared>,
) -> Result<CatalogStatusDto, String> {
    let _ = state.inner().reset_local_catalog()?;
    let _ = app.emit("catalog://updated", dto::catalog_status(state.inner()));
    Ok(dto::catalog_status(state.inner()))
}

#[tauri::command]
pub fn export_current_catalog(state: State<'_, Shared>, path: String) -> Result<(), String> {
    if path.trim().is_empty() {
        return Err("path_empty".into());
    }
    let catalog = state.catalog.read().catalog.clone();
    let text =
        serde_json::to_string_pretty(&catalog).map_err(|_| "serialize_failed".to_string())?;
    std::fs::write(PathBuf::from(path), text).map_err(|_| "write_failed".to_string())
}

#[tauri::command]
pub fn open_local_art_dir(state: State<'_, Shared>) -> Result<String, String> {
    let dir = state
        .inner()
        .assets
        .ensure_local_art_dir()
        .map_err(|e| e.to_string())?;
    open::that_detached(&dir).map_err(|_| "open_failed".to_string())?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
pub fn get_asset_status(state: State<'_, Shared>) -> AssetStatusDto {
    state.inner().assets.status().into()
}

#[tauri::command]
pub fn start_asset_update(
    app: AppHandle,
    state: State<'_, Shared>,
    scope: String,
) -> Result<(), String> {
    if !matches!(scope.as_str(), "featured" | "full") {
        return Err("invalid_scope".into());
    }
    state.inner().start_asset_update(&app, scope);
    Ok(())
}

#[tauri::command]
pub fn pause_asset_download(state: State<'_, Shared>) -> Result<(), String> {
    state.inner().pause_asset_download();
    Ok(())
}

#[tauri::command]
pub fn clear_asset_cache(state: State<'_, Shared>) -> Result<AssetStatusDto, String> {
    state.inner().clear_asset_cache()?;
    Ok(state.inner().assets.status().into())
}

#[tauri::command]
pub fn resolve_asset(
    state: State<'_, Shared>,
    subject_type: String,
    subject_id: String,
    role: String,
) -> Option<ResolvedAssetDto> {
    state
        .inner()
        .assets
        .resolve(&subject_type, &subject_id, &role)
        .map(Into::into)
}

// ---------- settings / data ----------

#[tauri::command]
pub fn get_settings(state: State<'_, Shared>) -> AppSettings {
    state.settings.read().clone()
}

#[tauri::command]
pub fn update_settings(
    app: AppHandle,
    state: State<'_, Shared>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    let updated = state.inner().update_settings(settings)?;
    state.inner().refresh_log_watcher(&app);
    let _ = app.emit("settings://updated", &updated);
    Ok(updated)
}

#[tauri::command]
pub fn export_backup(state: State<'_, Shared>, path: String) -> Result<(), String> {
    if path.trim().is_empty() {
        return Err("path_empty".into());
    }
    let backup = import_export::build_backup(&state.inner().db)?;
    import_export::write_export_json(&PathBuf::from(path), &backup)
}

#[tauri::command]
pub fn export_share(
    state: State<'_, Shared>,
    account_id: String,
    path: String,
) -> Result<(), String> {
    if path.trim().is_empty() {
        return Err("path_empty".into());
    }
    let share = import_export::build_share(&state.inner().db, &account_id)?;
    import_export::write_export_json(&PathBuf::from(path), &share)
}

#[tauri::command]
pub async fn change_data_dir(
    app: AppHandle,
    state: State<'_, Shared>,
    new_dir: String,
    mode: String,
) -> Result<String, String> {
    let state = state.inner().clone();
    let default_dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "无法读取默认数据目录。".to_string())?;
    let config_dir = app
        .path()
        .app_local_data_dir()
        .unwrap_or_else(|_| default_dir.clone());
    let target = PathBuf::from(new_dir.trim());
    tauri::async_runtime::spawn_blocking(move || {
        crate::storage::change_data_dir(
            &state.db,
            &state.data_dir,
            &target,
            &default_dir,
            &config_dir,
            &mode,
        )
    })
    .await
    .map_err(|_| "更改数据目录失败，请重试。".to_string())?
}

#[tauri::command]
pub fn restart_app(app: AppHandle) -> Result<(), String> {
    app.request_restart();
    Ok(())
}

fn prune_pending_imports(state: &AppState) {
    let mut map = state.pending_imports.lock();
    if map.len() >= 8 {
        if let Some(oldest) = map
            .iter()
            .min_by(|a, b| a.1.created_at.cmp(&b.1.created_at))
            .map(|(k, _)| k.clone())
        {
            map.remove(&oldest);
        }
    }
}

fn store_pending_import(state: &AppState, parsed: ParsedImport) -> ImportPreviewDto {
    let import_id = uuid::Uuid::new_v4().to_string();
    let preview = dto::build_import_preview(state, import_id.clone(), &parsed);
    prune_pending_imports(state);
    state.pending_imports.lock().insert(
        import_id,
        PendingImport {
            id: preview.import_id.clone(),
            parsed,
            created_at: crate::diag::now_utc_rfc3339(),
        },
    );
    preview
}

#[tauri::command]
pub async fn preview_import(
    state: State<'_, Shared>,
    path: String,
) -> Result<ImportPreviewDto, String> {
    let state = state.inner().clone();
    let p = PathBuf::from(path);
    let parsed = tauri::async_runtime::spawn_blocking(move || -> Result<ParsedImport, String> {
        let meta = std::fs::metadata(&p).map_err(|_| "file_not_found".to_string())?;
        if meta.len() as usize > MAX_IMPORT_BYTES {
            return Err("文件超过导入大小上限".into());
        }
        let bytes = std::fs::read(&p).map_err(|_| "file_read_failed".to_string())?;
        import_export::parse_import_bytes(&bytes).map_err(|e| e.message)
    })
    .await
    .map_err(|_| "file_read_failed".to_string())??;
    Ok(store_pending_import(&state, parsed))
}

#[tauri::command]
pub async fn preview_app_data_import(
    state: State<'_, Shared>,
    path: String,
) -> Result<ImportPreviewDto, String> {
    let state = state.inner().clone();
    let p = PathBuf::from(path);
    let current_data_dir = state.data_dir.clone();
    let parsed = tauri::async_runtime::spawn_blocking(move || {
        crate::app_restore::read_app_data_dir(&p, &current_data_dir)
    })
    .await
    .map_err(|_| "file_read_failed".to_string())??;
    Ok(store_pending_import(&state, parsed))
}

#[tauri::command]
pub fn discard_import(state: State<'_, Shared>, import_id: String) -> Result<(), String> {
    state.pending_imports.lock().remove(&import_id);
    Ok(())
}

#[tauri::command]
pub fn apply_import(
    app: AppHandle,
    state: State<'_, Shared>,
    import_id: String,
    selections: Vec<ImportGroupSelection>,
) -> Result<ApplyImportResultDto, String> {
    let pending = state
        .pending_imports
        .lock()
        .get(&import_id)
        .cloned()
        .ok_or_else(|| "import_expired".to_string())?;
    let parsed = pending.parsed;
    let seen_at = crate::diag::now_utc_rfc3339();
    let outcome =
        import_export::apply_selected_import(&state.inner().db, &parsed, &selections, &seen_at)?;

    for account_id in &outcome.affected_account_ids {
        let _ = state.inner().recompute_account(account_id);
    }
    state.pending_imports.lock().remove(&import_id);
    let _ = app.emit(
        "records://updated",
        serde_json::json!({"accountIds": outcome.affected_account_ids}),
    );
    Ok(ApplyImportResultDto {
        added: outcome.added,
        skipped: outcome.skipped,
        invalid_skipped: outcome.invalid_skipped,
        accounts_created: outcome.accounts_created,
        account_ids: outcome.affected_account_ids,
        account_results: outcome
            .accounts
            .into_iter()
            .map(|entry| dto::ImportAccountResultDto {
                label: entry.account.label.clone(),
                region: entry.account.region.clone(),
                player_id_masked: crate::diag::mask_identifier(&entry.account.player_id),
                account_id: entry.account.id,
                created: entry.created,
            })
            .collect(),
    })
}

/// Imports records from the previous local-only gacha assistant. Auto-detects
/// `gacha.db` in the shared app-data folder; when `source_path` is supplied,
/// accepts an old `gacha.db`, an old app-data folder, a legacy project folder
/// (with `data/`) or the raw JSON snapshot folder itself.
#[tauri::command]
pub fn sync_legacy_assistant(
    app: AppHandle,
    state: State<'_, Shared>,
    account_id: String,
    source_path: Option<String>,
    confirm_unverified_json: Option<bool>,
) -> Result<LegacySyncSummary, String> {
    let account = account_by_id(state.inner(), &account_id)?;
    let explicit = source_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from);
    let (source_kind, resolved_path, pools) = crate::legacy::load(
        &state.inner().data_dir,
        &account.player_id,
        explicit.as_deref(),
    )?;
    if pools.is_empty() {
        return Err("旧版抽卡助手中没有可同步的记录。".into());
    }
    let source_records_total: usize = pools.iter().map(|p| p.records.len()).sum();
    crate::legacy::ensure_json_confirmed(
        &source_kind,
        confirm_unverified_json.unwrap_or(false),
        source_records_total,
    )?;

    let seen_at = crate::diag::now_utc_rfc3339();
    let mut pool_summaries = Vec::new();
    let mut records_total = 0usize;
    let mut inserted = 0usize;
    let mut skipped = 0usize;
    let mut date_from: Option<String> = None;
    let mut date_to: Option<String> = None;

    for pool in pools {
        if pool.records.is_empty() {
            continue;
        }
        for rec in &pool.records {
            date_from = Some(match &date_from {
                Some(cur) if cur.as_str() <= rec.pulled_at_raw.as_str() => cur.clone(),
                _ => rec.pulled_at_raw.clone(),
            });
            date_to = Some(match &date_to {
                Some(cur) if cur.as_str() >= rec.pulled_at_raw.as_str() => cur.clone(),
                _ => rec.pulled_at_raw.clone(),
            });
        }
        let outcome = state
            .db
            .merge_pool_snapshot(
                &account_id,
                pool.pool_type_id,
                &pool.records,
                crate::legacy::LEGACY_SOURCE,
                &seen_at,
            )
            .map_err(|_| "db_error".to_string())?;
        records_total += outcome.total_in_snapshot;
        inserted += outcome.inserted;
        skipped += outcome.skipped;
        pool_summaries.push(LegacyPoolSummary {
            pool_type_id: pool.pool_type_id,
            pool_name: state
                .catalog
                .read()
                .catalog
                .pool_type_name(pool.pool_type_id, "zh-Hans"),
            records_total: outcome.total_in_snapshot,
            inserted: outcome.inserted,
            skipped: outcome.skipped,
        });
    }

    if records_total == 0 {
        return Err("旧版抽卡助手中没有可同步的记录。".into());
    }
    state.recompute_account(&account_id)?;
    let _ = app.emit(
        "records://updated",
        serde_json::json!({"accountIds": [account_id]}),
    );
    Ok(LegacySyncSummary {
        source_kind,
        source_path: resolved_path,
        records_total,
        inserted,
        skipped,
        date_from,
        date_to,
        pools: pool_summaries,
    })
}

#[tauri::command]
pub fn open_external(url: String) -> Result<(), String> {
    let parsed = url::Url::parse(url.trim()).map_err(|_| "invalid_url".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https")
        || parsed.host_str().is_none()
        || url.len() > 2048
    {
        return Err("invalid_url".into());
    }
    open::that_detached(parsed.as_str()).map_err(|_| "open_failed".to_string())
}
