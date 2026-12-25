//! Sync orchestration, link store and per-pool results.

use crate::catalog::Catalog;
use crate::constants::APP_VERSION;
use crate::db::Database;
use crate::diag::{now_utc_rfc3339, redact_detail};
use crate::fetcher::{api_base_for_region, fetch_pool_at, FetchErrorClass, PoolFetchError};
use crate::link::GachaLink;
use crate::model::Account;
use crate::normalize::NormalizedRecord;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;

#[derive(Clone, Debug)]
pub struct PendingLinkInfo {
    pub link: GachaLink,
    pub origin: String,
    pub captured_at: String,
    pub source_label: Option<String>,
    /// False until a sync using this capture has merged at least one successful pool.
    pub used: bool,
}

pub fn pending_id_for_key(account_key: &str) -> String {
    crate::util::sha256_hex(format!("pending:{account_key}").as_bytes())[..16].to_string()
}

#[derive(Default)]
pub struct LinkStore {
    links: HashMap<String, PendingLinkInfo>,
}

impl LinkStore {
    pub fn key_for(link: &GachaLink) -> String {
        link.account_key()
    }

    pub fn insert(&mut self, info: PendingLinkInfo) {
        let key = Self::key_for(&info.link);
        self.links.insert(key, info);
    }

    pub fn insert_link(&mut self, link: GachaLink, origin: &str, source_label: Option<String>) {
        let info = PendingLinkInfo {
            link,
            origin: origin.to_string(),
            captured_at: now_utc_rfc3339(),
            source_label,
            used: false,
        };
        self.insert(info);
    }

    pub fn get_for_account(&self, account: &Account) -> Option<&PendingLinkInfo> {
        self.links
            .get(&format!("{}:{}", account.player_id, account.server_id))
    }

    pub fn get_by_key(&self, key: &str) -> Option<&PendingLinkInfo> {
        self.links.get(key)
    }

    /// Finds a pending link by its opaque, non-reversible summary id.
    pub fn find_by_pending_id(&self, pending_id: &str) -> Option<(String, &PendingLinkInfo)> {
        self.links
            .iter()
            .find(|(key, _)| pending_id_for_key(key) == pending_id)
            .map(|(k, v)| (k.clone(), v))
    }

    pub fn remove_by_pending_id(&mut self, pending_id: &str) -> Option<PendingLinkInfo> {
        let key = self
            .links
            .keys()
            .find(|k| pending_id_for_key(k) == pending_id)
            .cloned()?;
        self.links.remove(&key)
    }

    pub fn remove_for_account(&mut self, account: &Account) -> Option<PendingLinkInfo> {
        self.links
            .remove(&format!("{}:{}", account.player_id, account.server_id))
    }

    pub fn remove_by_key(&mut self, key: &str) -> Option<PendingLinkInfo> {
        self.links.remove(key)
    }

    pub fn contains_for_account(&self, account: &Account) -> bool {
        self.get_for_account(account).is_some()
    }

    pub fn len(&self) -> usize {
        self.links.len()
    }

    pub fn is_empty(&self) -> bool {
        self.links.is_empty()
    }

    pub fn all_links(&self) -> Vec<GachaLink> {
        self.links.values().map(|p| p.link.clone()).collect()
    }

    pub fn mark_used_by_key(&mut self, key: &str) {
        if let Some(info) = self.links.get_mut(key) {
            info.used = true;
        }
    }
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingLinkSummary {
    pub pending_id: String,
    pub player_id_masked: String,
    pub server_id_masked: String,
    pub origin: String,
    pub source_label: Option<String>,
    pub captured_at: String,
    pub server_known: bool,
    pub region: Option<String>,
    pub timezone: Option<String>,
    pub existing_account_id: Option<String>,
    pub needs_sync: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct PoolSyncResult {
    pub pool_type_id: u32,
    pub pool_type_key: String,
    pub pool_type_name: String,
    /// ok / failed / skipped
    pub status: String,
    pub records_in_snapshot: usize,
    pub inserted: usize,
    pub error_class: Option<String>,
    pub error_detail_redacted: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SyncSummary {
    pub account_id: String,
    pub provider: String,
    /// full / partial / failed / expired
    pub result: String,
    pub error_class: Option<String>,
    pub error_detail_redacted: Option<String>,
    pub pools: Vec<PoolSyncResult>,
    pub inserted_total: usize,
    pub total_pools: usize,
    pub completed_pools: usize,
    pub catalog_sequence: u64,
    pub started_at: String,
    pub finished_at: String,
    pub last_full_sync_at: Option<String>,
    pub expired: bool,
    pub message: String,
}

fn message_for(result: &str, expired: bool, failed_pools: usize) -> String {
    match result {
        "full" => "同步完成，已合并全部卡池记录。".to_string(),
        "expired" if expired => "链接已过期，请在游戏内重新打开一次 唤取 → 唤取记录。".to_string(),
        "partial" => {
            format!("部分完成：{failed_pools} 个卡池未成功，已保留成功拉取的记录，可稍后重试。")
        }
        _ => "同步未完成，已保留本地已有记录，请稍后重试或重新获取链接。".to_string(),
    }
}

pub fn public_catalog_client() -> Result<reqwest::Client, PoolFetchError> {
    crate::fetcher::production_client()
}

/// Runs a full sync for one account. `base_override` is for tests only; production uses
/// the code-constant host for the account region.
#[allow(clippy::too_many_arguments)]
pub async fn run_sync_at(
    db: &Arc<Database>,
    catalog: &Catalog,
    account: &Account,
    link: &GachaLink,
    provider: &str,
    client: &reqwest::Client,
    base_override: Option<&str>,
) -> SyncSummary {
    let started_at = now_utc_rfc3339();
    let run_id = db
        .start_sync_run(&account.id, provider, catalog.sequence, APP_VERSION)
        .unwrap_or(0);

    let base = match base_override {
        Some(b) => Some(b.to_string()),
        None => api_base_for_region(&account.region).map(str::to_string),
    };
    let Some(base) = base else {
        let summary = failed_before_pools(
            db,
            run_id,
            account,
            provider,
            catalog.sequence,
            started_at,
            "auth_or_scope",
            "unknown_region",
        );
        return summary;
    };

    let language = link.lang.clone().unwrap_or_else(|| "zh-Hans".to_string());
    let enabled: Vec<(u32, String, String)> = catalog
        .pool_types
        .iter()
        .filter(|p| p.fetch_enabled_for(&account.region))
        .map(|p| (p.id, p.key.clone(), p.display_name_for("zh-Hans")))
        .collect();

    if enabled.is_empty() {
        return failed_before_pools(
            db,
            run_id,
            account,
            provider,
            catalog.sequence,
            started_at,
            "catalog_unsupported",
            "no_enabled_pool_types",
        );
    }

    let mut results: Vec<PoolSyncResult> = Vec::new();
    let mut stop_all = false;
    let mut fatal_class: Option<FetchErrorClass> = None;
    let mut inserted_total = 0usize;

    for chunk in enabled.chunks(2) {
        if stop_all {
            for (id, key, name) in chunk {
                results.push(PoolSyncResult {
                    pool_type_id: *id,
                    pool_type_key: key.clone(),
                    pool_type_name: name.clone(),
                    status: "skipped".into(),
                    records_in_snapshot: 0,
                    inserted: 0,
                    error_class: None,
                    error_detail_redacted: None,
                });
            }
            continue;
        }
        let mut batch_results: Vec<(u32, Result<Vec<NormalizedRecord>, PoolFetchError>)> =
            Vec::new();
        {
            use futures::stream::{self, StreamExt};
            let base_ref = base.clone();
            let lang_ref = language.clone();
            let mut stream = stream::iter(chunk.iter().cloned())
                .map(move |(id, _key, _name)| {
                    let base = base_ref.clone();
                    let lang = lang_ref.clone();
                    async move {
                        let res = fetch_pool_at(client, &base, link, id, &lang).await;
                        (id, res)
                    }
                })
                .buffer_unordered(2);
            while let Some(item) = stream.next().await {
                batch_results.push(item);
            }
        }
        // Preserve catalog order when recording results.
        for (idx, (id, key, name)) in chunk.iter().enumerate() {
            let found = batch_results.iter().find(|(pid, _)| pid == id);
            let Some((_, res)) = found else {
                results.push(PoolSyncResult {
                    pool_type_id: *id,
                    pool_type_key: key.clone(),
                    pool_type_name: name.clone(),
                    status: "skipped".into(),
                    records_in_snapshot: 0,
                    inserted: 0,
                    error_class: None,
                    error_detail_redacted: None,
                });
                continue;
            };
            match res {
                Ok(records) => {
                    let merge = db.merge_pool_snapshot(
                        &account.id,
                        *id,
                        records,
                        "official",
                        &now_utc_rfc3339(),
                    );
                    let inserted = merge.map(|m| m.inserted).unwrap_or(0);
                    inserted_total += inserted;
                    results.push(PoolSyncResult {
                        pool_type_id: *id,
                        pool_type_key: key.clone(),
                        pool_type_name: name.clone(),
                        status: "ok".into(),
                        records_in_snapshot: records.len(),
                        inserted,
                        error_class: None,
                        error_detail_redacted: None,
                    });
                }
                Err(e) => {
                    results.push(PoolSyncResult {
                        pool_type_id: *id,
                        pool_type_key: key.clone(),
                        pool_type_name: name.clone(),
                        status: "failed".into(),
                        records_in_snapshot: 0,
                        inserted: 0,
                        error_class: Some(e.class.as_str().into()),
                        error_detail_redacted: Some(e.detail_redacted.clone()),
                    });
                    if matches!(
                        e.class,
                        FetchErrorClass::LinkExpired | FetchErrorClass::AuthOrScope
                    ) {
                        stop_all = true;
                        fatal_class = Some(e.class);
                    }
                }
            }
            let _ = idx;
        }
    }

    let total_pools = results.len();
    let ok_count = results.iter().filter(|r| r.status == "ok").count();
    let failed_count = results.iter().filter(|r| r.status == "failed").count();
    let expired = results
        .iter()
        .any(|r| r.error_class.as_deref() == Some("link_expired"))
        || fatal_class == Some(FetchErrorClass::LinkExpired);
    let (result, error_class, error_detail) = if expired {
        (
            "expired",
            Some("link_expired".to_string()),
            Some("code_minus_one".to_string()),
        )
    } else if ok_count == total_pools {
        ("full", None, None)
    } else if ok_count > 0 {
        (
            "partial",
            fatal_class
                .map(|c| c.as_str().to_string())
                .or_else(|| results.iter().find_map(|r| r.error_class.clone())),
            fatal_class.map(|c| redact_detail(c.as_str(), 80)),
        )
    } else {
        let class = fatal_class
            .map(|c| c.as_str().to_string())
            .or_else(|| results.iter().find_map(|r| r.error_class.clone()))
            .unwrap_or_else(|| "upstream_unavailable".to_string());
        ("failed", Some(class), Some("all_pools_failed".to_string()))
    };

    let finished_at = now_utc_rfc3339();
    let mut last_full_sync_at = account.last_full_sync_at.clone();
    if result == "full" && db.set_last_full_sync(&account.id, &finished_at).is_ok() {
        last_full_sync_at = Some(finished_at.clone());
    }
    let pool_json = serde_json::to_string(&results).unwrap_or_else(|_| "[]".to_string());
    let _ = db.finish_sync_run(
        run_id,
        result,
        &pool_json,
        error_class.as_deref(),
        error_detail.as_deref(),
    );

    SyncSummary {
        account_id: account.id.clone(),
        provider: provider.to_string(),
        result: result.to_string(),
        error_class,
        error_detail_redacted: error_detail,
        pools: results,
        inserted_total,
        total_pools,
        completed_pools: ok_count,
        catalog_sequence: catalog.sequence,
        started_at,
        finished_at,
        last_full_sync_at,
        expired,
        message: message_for(result, expired, failed_count),
    }
}

#[allow(clippy::too_many_arguments)]
fn failed_before_pools(
    db: &Arc<Database>,
    run_id: i64,
    account: &Account,
    provider: &str,
    catalog_sequence: u64,
    started_at: String,
    error_class: &str,
    detail: &str,
) -> SyncSummary {
    let finished_at = now_utc_rfc3339();
    let _ = db.finish_sync_run(run_id, "failed", "[]", Some(error_class), Some(detail));
    SyncSummary {
        account_id: account.id.clone(),
        provider: provider.to_string(),
        result: "failed".into(),
        error_class: Some(error_class.to_string()),
        error_detail_redacted: Some(detail.to_string()),
        pools: vec![],
        inserted_total: 0,
        total_pools: 0,
        completed_pools: 0,
        catalog_sequence,
        started_at,
        finished_at,
        last_full_sync_at: account.last_full_sync_at.clone(),
        expired: false,
        message: message_for("failed", false, 0),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog::baseline_catalog;

    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn test_account() -> Account {
        Account {
            id: "acc-1".into(),
            player_id: "10001".into(),
            server_id: "srv".into(),
            region: "cn".into(),
            timezone: "Asia/Shanghai".into(),
            label: "测试".into(),
            created_at: "2026-01-01T00:00:00Z".into(),
            last_full_sync_at: None,
        }
    }

    fn test_link() -> GachaLink {
        crate::link::parse_gacha_link(
            "https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?svr_id=srv&player_id=10001&record_id=fakeSyncToken&resources_id=42",
        )
        .unwrap()
    }

    fn two_pool_catalog() -> Catalog {
        let mut c = baseline_catalog().unwrap();
        c.sequence = 3;
        // Keep only two fetch-enabled pool types for a deterministic sync test.
        for pt in c.pool_types.iter_mut() {
            for region in ["cn", "global"] {
                pt.fetch_enabled.insert(region.to_string(), false);
            }
        }
        for pt in c.pool_types.iter_mut().filter(|p| p.id == 1 || p.id == 2) {
            pt.fetch_enabled.insert("cn".into(), true);
        }
        c
    }

    fn single_pool_catalog(id: u32) -> Catalog {
        let mut c = two_pool_catalog();
        for pt in c.pool_types.iter_mut() {
            pt.fetch_enabled.insert("cn".into(), pt.id == id);
        }
        c
    }

    fn three_pool_catalog() -> Catalog {
        let mut c = two_pool_catalog();
        for pt in c.pool_types.iter_mut() {
            pt.fetch_enabled.insert("cn".into(), matches!(pt.id, 1..=3));
        }
        c
    }

    fn ok_body(name: &str) -> String {
        format!(
            r#"{{"code":0,"data":[{{"resourceId":1211,"qualityLevel":5,"resourceType":"角色","name":"{name}","count":1,"time":"2026-01-15 10:00:00"}}]}}"#
        )
    }

    fn spawn_server(responses: Vec<(u16, String)>) -> (String, Arc<AtomicUsize>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let hits = Arc::new(AtomicUsize::new(0));
        let hits2 = hits.clone();
        std::thread::spawn(move || {
            for (idx, conn) in listener.incoming().enumerate() {
                let Ok(mut stream) = conn else { break };
                let mut buf = Vec::new();
                let mut tmp = [0u8; 2048];
                loop {
                    let n = match stream.read(&mut tmp) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => n,
                    };
                    buf.extend_from_slice(&tmp[..n]);
                    if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        let head = String::from_utf8_lossy(&buf[..pos]);
                        let cl = head
                            .lines()
                            .find_map(|l| {
                                l.to_ascii_lowercase()
                                    .strip_prefix("content-length:")
                                    .and_then(|v| v.trim().parse::<usize>().ok())
                            })
                            .unwrap_or(0);
                        if buf.len() >= pos + 4 + cl {
                            break;
                        }
                    }
                }
                hits2.fetch_add(1, Ordering::SeqCst);
                let (status, body) = responses
                    .get(idx)
                    .cloned()
                    .unwrap_or_else(|| (500, "{}".to_string()));
                let resp = format!(
                    "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes());
            }
        });
        (format!("http://{}", addr), hits)
    }

    #[tokio::test]
    async fn full_sync_merges_idempotently_and_updates_full_time() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let acc = db
            .create_account("10001", "srv", "cn", "Asia/Shanghai", "测试")
            .unwrap();
        let cat = single_pool_catalog(1);
        let (url, _hits) = spawn_server(vec![(200, ok_body("A")), (200, ok_body("B"))]);
        let client = public_catalog_client().unwrap();

        let first = run_sync_at(&db, &cat, &acc, &test_link(), "log", &client, Some(&url)).await;
        assert_eq!(first.result, "full");
        assert_eq!(first.inserted_total, 1);
        assert!(first.last_full_sync_at.is_some());
        assert_eq!(db.count_records(&acc.id).unwrap(), 1);

        let acc2 = db.get_account(&acc.id).unwrap().unwrap();
        let second = run_sync_at(&db, &cat, &acc2, &test_link(), "log", &client, Some(&url)).await;
        assert_eq!(second.result, "full");
        assert_eq!(second.inserted_total, 0);
        assert_eq!(second.completed_pools, 1);
        assert_eq!(db.count_records(&acc.id).unwrap(), 1);
    }

    #[tokio::test]
    async fn partial_success_keeps_records_without_marking_full_sync() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let acc = db
            .create_account("10001", "srv", "cn", "Asia/Shanghai", "测试")
            .unwrap();
        let cat = two_pool_catalog();
        // Pool 1 succeeds, pool 2 fails 500 three times (1 + 2 retries).
        let (url, _) = spawn_server(vec![
            (200, ok_body("A")),
            (500, "{}".into()),
            (500, "{}".into()),
            (500, "{}".into()),
        ]);
        let client = public_catalog_client().unwrap();
        let out = run_sync_at(&db, &cat, &acc, &test_link(), "log", &client, Some(&url)).await;
        assert_eq!(out.result, "partial");
        assert_eq!(out.inserted_total, 1);
        assert_eq!(db.count_records(&acc.id).unwrap(), 1);
        let acc_after = db.get_account(&acc.id).unwrap().unwrap();
        assert!(acc_after.last_full_sync_at.is_none());
        assert!(out
            .pools
            .iter()
            .any(|p| p.status == "failed"
                && p.error_class.as_deref() == Some("upstream_unavailable")));
    }

    #[tokio::test]
    async fn expired_link_stops_remaining_pools_and_marks_expired() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let acc = db
            .create_account("10001", "srv", "cn", "Asia/Shanghai", "测试")
            .unwrap();
        let cat = three_pool_catalog();
        // First concurrent batch: one pool reports expired, the other returns normally.
        // The third pool must never be requested.
        let (url, hits) = spawn_server(vec![
            (200, r#"{"code":-1,"message":"expired"}"#.into()),
            (200, ok_body("B")),
        ]);
        let client = public_catalog_client().unwrap();
        let out = run_sync_at(&db, &cat, &acc, &test_link(), "log", &client, Some(&url)).await;
        assert_eq!(out.result, "expired");
        assert!(out.expired);
        assert!(out.last_full_sync_at.is_none());
        assert_eq!(hits.load(Ordering::SeqCst), 2);
        assert_eq!(
            out.pools.iter().filter(|p| p.status == "skipped").count(),
            1
        );
        // The successful pool in the same batch is still merged and kept.
        assert_eq!(db.count_records(&acc.id).unwrap(), 1);
        assert!(!format!("{out:?}").contains("fakeSyncToken"));
    }

    #[tokio::test]
    async fn empty_enabled_pool_set_is_catalog_unsupported() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let acc = db
            .create_account("10001", "srv", "cn", "Asia/Shanghai", "测试")
            .unwrap();
        let mut cat = single_pool_catalog(1);
        for pt in cat.pool_types.iter_mut() {
            pt.fetch_enabled.insert("cn".into(), false);
        }
        let client = public_catalog_client().unwrap();
        let out = run_sync_at(
            &db,
            &cat,
            &acc,
            &test_link(),
            "log",
            &client,
            Some("http://127.0.0.1:9"),
        )
        .await;
        assert_eq!(out.result, "failed");
        assert_eq!(out.error_class.as_deref(), Some("catalog_unsupported"));
    }

    #[test]
    fn link_store_is_keyed_by_identity_and_redacted_in_debug() {
        let mut store = LinkStore::default();
        store.insert_link(test_link(), "log", Some("Client.log".into()));
        let acc = test_account();
        assert!(store.contains_for_account(&acc));
        let info = store.get_for_account(&acc).unwrap();
        assert!(!format!("{info:?}").contains("fakeSyncToken"));
        assert!(store.remove_for_account(&acc).is_some());
        assert!(store.is_empty());
    }
}
