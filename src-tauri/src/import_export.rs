//! Local backup / masked share export and registered import adapters.
//! Export structures contain no tokens, cookies or links by construction.

use crate::constants::{APP_VERSION, MAX_IMPORT_BYTES};
use crate::db::Database;
use crate::diag::{mask_identifier, now_utc_rfc3339};
use crate::model::Account;
use crate::normalize::NormalizedRecord;
use crate::util::{json_depth_ok, normalize_time_text};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

pub const BACKUP_FORMAT: &str = "wuwa-gacha-assistant-backup";
pub const SHARE_FORMAT: &str = "wuwa-gacha-assistant-share";
pub const APP_DATA_FORMAT: &str = "wuwa-gacha-assistant-app-data";
pub const BACKUP_FORMAT_VERSION: u32 = 1;
pub const SOURCE_OFFICIAL: &str = "official";
pub const SOURCE_WUWA_TRACKER: &str = "import:wuwa_tracker";
pub const SOURCE_APP_DATA: &str = "import:app-data-dir";

#[derive(Debug, Clone)]
pub struct ImportError {
    pub kind: &'static str,
    pub message: String,
}

impl ImportError {
    fn new(kind: &'static str, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }
}

impl std::fmt::Display for ImportError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

// ---------- export ----------

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct BackupFile {
    pub format: String,
    pub format_version: u32,
    pub exported_at: String,
    pub app_version: String,
    pub accounts: Vec<BackupAccount>,
    pub records: Vec<BackupRecord>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct BackupAccount {
    pub player_id: String,
    pub server_id: String,
    pub region: String,
    pub timezone: String,
    pub label: String,
    pub created_at: String,
    pub last_full_sync_at: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct BackupRecord {
    pub player_id: String,
    pub server_id: String,
    pub pool_type_id: u32,
    pub resource_id: i64,
    pub quality: u32,
    pub resource_kind: String,
    pub units: u32,
    pub pulled_at_raw: String,
    pub api_name: String,
    pub raw_json: String,
    pub source: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ShareExport {
    pub format: String,
    pub format_version: u32,
    pub exported_at: String,
    pub note: String,
    pub regions: Vec<String>,
    pub records: Vec<ShareRecord>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ShareRecord {
    pub pool_type_id: u32,
    pub resource_id: i64,
    pub quality: u32,
    pub resource_kind: String,
    pub units: u32,
    pub pulled_at_raw: String,
    pub api_name: String,
}

pub fn build_backup(db: &Database) -> Result<BackupFile, String> {
    let accounts = db.list_accounts().map_err(|_| "db_error".to_string())?;
    let mut backup_accounts = Vec::new();
    let mut backup_records = Vec::new();
    for acc in &accounts {
        backup_accounts.push(BackupAccount {
            player_id: acc.player_id.clone(),
            server_id: acc.server_id.clone(),
            region: acc.region.clone(),
            timezone: acc.timezone.clone(),
            label: acc.label.clone(),
            created_at: acc.created_at.clone(),
            last_full_sync_at: acc.last_full_sync_at.clone(),
        });
        let mut records = db
            .list_records(&acc.id)
            .map_err(|_| "db_error".to_string())?;
        records.sort_by(|a, b| {
            (
                a.pulled_at_raw.clone(),
                std::cmp::Reverse(a.snapshot_index),
                a.occurrence,
                a.id,
            )
                .cmp(&(
                    b.pulled_at_raw.clone(),
                    std::cmp::Reverse(b.snapshot_index),
                    b.occurrence,
                    b.id,
                ))
        });
        for r in records {
            backup_records.push(BackupRecord {
                player_id: acc.player_id.clone(),
                server_id: acc.server_id.clone(),
                pool_type_id: r.pool_type_id,
                resource_id: r.resource_id,
                quality: r.quality,
                resource_kind: r.resource_kind,
                units: r.units,
                pulled_at_raw: r.pulled_at_raw,
                api_name: r.api_name,
                raw_json: r.raw_json,
                source: r.source,
            });
        }
    }
    Ok(BackupFile {
        format: BACKUP_FORMAT.to_string(),
        format_version: BACKUP_FORMAT_VERSION,
        exported_at: now_utc_rfc3339(),
        app_version: APP_VERSION.to_string(),
        accounts: backup_accounts,
        records: backup_records,
    })
}

/// Masked share export: no player/server identifiers, no raw_json, no sync metadata.
pub fn build_share(db: &Database, account_id: &str) -> Result<ShareExport, String> {
    let acc = db
        .get_account(account_id)
        .map_err(|_| "db_error".to_string())?
        .ok_or_else(|| "account_not_found".to_string())?;
    let mut records = db
        .list_records(account_id)
        .map_err(|_| "db_error".to_string())?;
    records.sort_by(|a, b| {
        (
            a.pulled_at_raw.clone(),
            std::cmp::Reverse(a.snapshot_index),
            a.occurrence,
        )
            .cmp(&(
                b.pulled_at_raw.clone(),
                std::cmp::Reverse(b.snapshot_index),
                b.occurrence,
            ))
    });
    Ok(ShareExport {
        format: SHARE_FORMAT.to_string(),
        format_version: BACKUP_FORMAT_VERSION,
        exported_at: now_utc_rfc3339(),
        note: format!(
            "分享用脱敏导出：账号标识已遮罩（{} / {}），不含链接、token 或同步元数据。",
            mask_identifier(&acc.player_id),
            acc.region_label()
        ),
        regions: vec![acc.region.clone()],
        records: records
            .into_iter()
            .map(|r| ShareRecord {
                pool_type_id: r.pool_type_id,
                resource_id: r.resource_id,
                quality: r.quality,
                resource_kind: r.resource_kind,
                units: r.units,
                pulled_at_raw: r.pulled_at_raw,
                api_name: r.api_name,
            })
            .collect(),
    })
}

pub fn write_export_json<T: Serialize>(path: &std::path::Path, value: &T) -> Result<(), String> {
    let text = serde_json::to_string_pretty(value).map_err(|_| "serialize_failed".to_string())?;
    std::fs::write(path, text).map_err(|_| "write_failed".to_string())
}

// ---------- import parsing ----------

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ParsedIdentity {
    pub player_id: String,
    pub server_id: String,
}

/// One selectable import group. Identified groups route by `(player_id, server_id)`;
/// the single unidentified group (identity = None) requires an explicit target.
#[derive(Clone, Debug)]
pub struct ParsedGroup {
    pub identity: Option<ParsedIdentity>,
    pub region: Option<String>,
    pub timezone: Option<String>,
    pub label: String,
    pub created_at: Option<String>,
    pub last_full_sync_at: Option<String>,
}

impl ParsedGroup {
    pub fn unidentified() -> Self {
        Self {
            identity: None,
            region: None,
            timezone: None,
            label: "未识别身份".to_string(),
            created_at: None,
            last_full_sync_at: None,
        }
    }
}

#[derive(Clone, Debug)]
pub struct ParsedRecord {
    pub group_index: usize,
    pub pool_type_id: u32,
    pub resource_id: i64,
    pub quality: u32,
    pub resource_kind: String,
    pub units: u32,
    pub pulled_at_raw: String,
    pub api_name: String,
    pub raw_json: String,
    pub source: String,
}

#[derive(Clone, Debug)]
pub struct ParsedImport {
    pub format: String,
    pub groups: Vec<ParsedGroup>,
    pub records: Vec<ParsedRecord>,
    pub invalid_records: usize,
    pub notes: Vec<String>,
}

/// A frontend selection for one import group. `target_account_id` is only allowed
/// for an unidentified group; identified groups are always routed by backend identity.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportGroupSelection {
    pub group_index: usize,
    #[serde(default)]
    pub region: Option<String>,
    #[serde(default)]
    pub target_account_id: Option<String>,
    #[serde(default)]
    pub new_account_region: Option<String>,
    #[serde(default)]
    pub new_account_label: Option<String>,
}

pub fn region_timezone(region: &str) -> Option<(&'static str, &'static str)> {
    match region {
        "cn" => Some(("cn", "Asia/Shanghai")),
        "global" => Some(("global", "UTC")),
        _ => None,
    }
}

#[derive(Debug)]
pub struct AppliedImportAccount {
    pub account: Account,
    pub created: bool,
}

#[derive(Debug)]
pub struct ImportApplyOutcome {
    pub added: usize,
    pub skipped: usize,
    pub invalid_skipped: usize,
    pub accounts_created: usize,
    pub affected_account_ids: Vec<String>,
    pub accounts: Vec<AppliedImportAccount>,
}

enum ImportTargetPlan {
    Existing(Account),
    New {
        player_id: String,
        server_id: String,
        region: String,
        timezone: String,
        label: String,
    },
}

fn resolve_group_region(
    group: &ParsedGroup,
    selected_region: Option<&str>,
) -> Result<(String, String), String> {
    if let Some(region) = group.region.as_deref() {
        let (region_norm, default_tz) =
            region_timezone(region).ok_or_else(|| "invalid_region".to_string())?;
        let timezone = group
            .timezone
            .clone()
            .filter(|tz| tz.parse::<chrono_tz::Tz>().is_ok())
            .unwrap_or_else(|| default_tz.to_string());
        return Ok((region_norm.to_string(), timezone));
    }
    let chosen = selected_region
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "region_required".to_string())?;
    let (region_norm, timezone) =
        region_timezone(chosen).ok_or_else(|| "invalid_region".to_string())?;
    Ok((region_norm.to_string(), timezone.to_string()))
}

/// Applies only the explicitly selected import groups. Identified groups are always
/// routed by `(player_id, server_id)`; `target_account_id` is accepted only for an
/// unidentified group, and two different groups may never map to one account.
pub fn apply_selected_import(
    db: &Database,
    parsed: &ParsedImport,
    selections: &[ImportGroupSelection],
    seen_at: &str,
) -> Result<ImportApplyOutcome, String> {
    if selections.is_empty() {
        return Err("no_groups_selected".into());
    }

    let mut seen_groups: HashSet<usize> = HashSet::new();
    let mut reserved_accounts: HashMap<String, usize> = HashMap::new();
    let mut plans: Vec<(usize, ImportTargetPlan)> = Vec::with_capacity(selections.len());

    for selection in selections {
        if !seen_groups.insert(selection.group_index) {
            return Err("duplicate_group_selection".into());
        }
        let group = parsed
            .groups
            .get(selection.group_index)
            .ok_or_else(|| "invalid_group_selection".to_string())?;

        let plan = match &group.identity {
            Some(identity) => {
                if selection.target_account_id.is_some() {
                    return Err("target_not_allowed_for_identified_group".into());
                }
                match db
                    .find_account(&identity.player_id, &identity.server_id)
                    .map_err(|_| "db_error".to_string())?
                {
                    Some(account) => ImportTargetPlan::Existing(account),
                    None => {
                        let (region, timezone) =
                            resolve_group_region(group, selection.region.as_deref())?;
                        let label: String = group.label.trim().chars().take(60).collect();
                        ImportTargetPlan::New {
                            player_id: identity.player_id.clone(),
                            server_id: identity.server_id.clone(),
                            region,
                            timezone,
                            label: if label.is_empty() {
                                "导入账号".to_string()
                            } else {
                                label
                            },
                        }
                    }
                }
            }
            None => {
                if selection.target_account_id.is_some()
                    && (selection.new_account_region.is_some()
                        || selection.new_account_label.is_some())
                {
                    return Err("conflicting_target_selection".into());
                }
                if let Some(target_id) = &selection.target_account_id {
                    let account = db
                        .get_account(target_id)
                        .map_err(|_| "db_error".to_string())?
                        .ok_or_else(|| "account_not_found".to_string())?;
                    ImportTargetPlan::Existing(account)
                } else {
                    let region_raw = selection
                        .new_account_region
                        .as_deref()
                        .ok_or_else(|| "target_account_required".to_string())?;
                    let (region, timezone) =
                        region_timezone(region_raw).ok_or_else(|| "invalid_region".to_string())?;
                    let label: String = selection
                        .new_account_label
                        .as_deref()
                        .map(str::trim)
                        .unwrap_or("")
                        .chars()
                        .take(60)
                        .collect();
                    let short = uuid::Uuid::new_v4().to_string();
                    let short = &short[..8];
                    ImportTargetPlan::New {
                        player_id: format!("import-{short}"),
                        server_id: format!("import-{short}"),
                        region: region.to_string(),
                        timezone: timezone.to_string(),
                        label: if label.is_empty() {
                            "导入账号".to_string()
                        } else {
                            label
                        },
                    }
                }
            }
        };

        if let ImportTargetPlan::Existing(account) = &plan {
            if let Some(other_group) =
                reserved_accounts.insert(account.id.clone(), selection.group_index)
            {
                if other_group != selection.group_index {
                    return Err("target_account_conflict".into());
                }
            }
        }
        plans.push((selection.group_index, plan));
    }

    let mut accounts_created = 0usize;
    let mut group_to_account: HashMap<usize, String> = HashMap::new();
    let mut affected_account_ids: Vec<String> = Vec::new();
    let mut accounts: Vec<AppliedImportAccount> = Vec::new();

    for (group_index, plan) in plans {
        let (account, created) = match plan {
            ImportTargetPlan::Existing(account) => (account, false),
            ImportTargetPlan::New {
                player_id,
                server_id,
                region,
                timezone,
                label,
            } => {
                let account = db
                    .create_account(&player_id, &server_id, &region, &timezone, &label)
                    .map_err(|_| "db_error".to_string())?;
                accounts_created += 1;
                (account, true)
            }
        };
        group_to_account.insert(group_index, account.id.clone());
        if !affected_account_ids.contains(&account.id) {
            affected_account_ids.push(account.id.clone());
            accounts.push(AppliedImportAccount { account, created });
        }
    }

    type GroupKey = (String, u32, String);
    type MergeGroups<'a> = HashMap<GroupKey, Vec<(usize, &'a ParsedRecord)>>;
    let mut merges: MergeGroups<'_> = HashMap::new();
    for (idx, record) in parsed.records.iter().enumerate() {
        let Some(account_id) = group_to_account.get(&record.group_index) else {
            continue;
        };
        merges
            .entry((
                account_id.clone(),
                record.pool_type_id,
                record.source.clone(),
            ))
            .or_default()
            .push((idx, record));
    }

    let mut added = 0usize;
    let mut skipped = 0usize;
    for ((account_id, pool_type_id, source), mut items) in merges {
        items.sort_by(|a, b| {
            (a.1.pulled_at_raw.as_str(), a.0).cmp(&(b.1.pulled_at_raw.as_str(), b.0))
        });
        let normalized: Vec<NormalizedRecord> = items
            .iter()
            .map(|(_, r)| NormalizedRecord {
                resource_id: r.resource_id,
                quality: r.quality,
                resource_kind: r.resource_kind.clone(),
                units: r.units,
                pulled_at_raw: r.pulled_at_raw.clone(),
                api_name: r.api_name.clone(),
                raw_json: r.raw_json.clone(),
            })
            .collect();
        let outcome = db
            .merge_pool_snapshot(&account_id, pool_type_id, &normalized, &source, seen_at)
            .map_err(|_| "db_error".to_string())?;
        added += outcome.inserted;
        skipped += outcome.skipped;
    }

    Ok(ImportApplyOutcome {
        added,
        skipped,
        invalid_skipped: parsed.invalid_records,
        accounts_created,
        affected_account_ids,
        accounts,
    })
}

fn allowed_source(s: &str) -> bool {
    s == SOURCE_OFFICIAL || s == SOURCE_WUWA_TRACKER || s.starts_with("import:") && s.len() <= 64
}

pub fn parse_import_bytes(bytes: &[u8]) -> Result<ParsedImport, ImportError> {
    if bytes.len() > MAX_IMPORT_BYTES {
        return Err(ImportError::new("too_large", "文件超过导入大小上限"));
    }
    if !json_depth_ok(bytes, 64) {
        return Err(ImportError::new("invalid_file", "文件结构无效"));
    }
    let value: Value = serde_json::from_slice(bytes)
        .map_err(|_| ImportError::new("invalid_file", "文件不是有效 JSON"))?;
    let format = value.get("format").and_then(|v| v.as_str()).unwrap_or("");
    match format {
        BACKUP_FORMAT => parse_backup(&value),
        SHARE_FORMAT => Err(ImportError::new(
            "unsupported_format",
            "分享用脱敏导出不含账号标识，不能作为备份导入",
        )),
        _ => parse_wuwa_tracker(&value),
    }
}

fn parse_backup(value: &Value) -> Result<ParsedImport, ImportError> {
    let version = value
        .get("format_version")
        .and_then(|v| v.as_u64())
        .ok_or_else(|| ImportError::new("unsupported_version", "备份缺少版本信息"))?;
    if version != BACKUP_FORMAT_VERSION as u64 {
        return Err(ImportError::new(
            "unsupported_version",
            "备份版本不受支持，请升级客户端",
        ));
    }
    let accounts_val = value
        .get("accounts")
        .and_then(|v| v.as_array())
        .ok_or_else(|| ImportError::new("invalid_file", "备份缺少账号列表"))?;
    let mut groups = Vec::new();
    let mut index_by_identity: HashMap<(String, String), usize> = HashMap::new();
    for a in accounts_val {
        let player_id = a
            .get("player_id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        let server_id = a
            .get("server_id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        let region = a.get("region").and_then(|v| v.as_str()).unwrap_or("");
        let Some((region_norm, default_tz)) = region_timezone(region) else {
            return Err(ImportError::new("invalid_file", "备份中的服务器区域无效"));
        };
        if player_id.is_empty()
            || server_id.is_empty()
            || player_id.len() > 128
            || server_id.len() > 128
        {
            return Err(ImportError::new("invalid_file", "备份中的账号标识无效"));
        }
        let key = (player_id.to_string(), server_id.to_string());
        if index_by_identity.contains_key(&key) {
            continue;
        }
        let timezone = a
            .get("timezone")
            .and_then(|v| v.as_str())
            .filter(|tz| tz.parse::<chrono_tz::Tz>().is_ok())
            .unwrap_or(default_tz);
        let label = a
            .get("label")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("导入账号")
            .chars()
            .take(60)
            .collect::<String>();
        let idx = groups.len();
        index_by_identity.insert(key, idx);
        groups.push(ParsedGroup {
            identity: Some(ParsedIdentity {
                player_id: player_id.to_string(),
                server_id: server_id.to_string(),
            }),
            region: Some(region_norm.to_string()),
            timezone: Some(timezone.to_string()),
            label,
            created_at: a
                .get("created_at")
                .and_then(|v| v.as_str())
                .map(str::to_string),
            last_full_sync_at: a
                .get("last_full_sync_at")
                .and_then(|v| v.as_str())
                .map(str::to_string),
        });
    }
    let records_val = value
        .get("records")
        .and_then(|v| v.as_array())
        .ok_or_else(|| ImportError::new("invalid_file", "备份缺少抽卡记录"))?;
    let mut records = Vec::new();
    let mut invalid = 0usize;
    for raw in records_val {
        let Some(obj) = raw.as_object() else {
            invalid += 1;
            continue;
        };
        let player_id = obj.get("player_id").and_then(|v| v.as_str()).unwrap_or("");
        let server_id = obj.get("server_id").and_then(|v| v.as_str()).unwrap_or("");
        let Some(&acc_idx) = index_by_identity.get(&(player_id.to_string(), server_id.to_string()))
        else {
            invalid += 1;
            continue;
        };
        let parsed = (|| -> Option<ParsedRecord> {
            let pool_type_id = obj.get("pool_type_id")?.as_u64()?;
            if pool_type_id == 0 || pool_type_id > 100_000 {
                return None;
            }
            let resource_id = obj.get("resource_id")?.as_i64()?.max(0);
            let quality = obj.get("quality")?.as_u64()?;
            if !(1..=5).contains(&quality) {
                return None;
            }
            let resource_kind = obj
                .get("resource_kind")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty() && s.len() <= 64)?
                .to_string();
            let units = obj.get("units").and_then(|v| v.as_u64()).unwrap_or(1);
            if !(1..=1000).contains(&units) {
                return None;
            }
            let time_raw = obj.get("pulled_at_raw")?.as_str()?;
            let pulled_at_raw = normalize_time_text(time_raw)?;
            let api_name = obj
                .get("api_name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .chars()
                .take(200)
                .collect::<String>();
            let raw_json = crate::normalize::sanitize_raw_json(obj.get("raw_json"));
            let source = obj
                .get("source")
                .and_then(|v| v.as_str())
                .filter(|s| allowed_source(s))
                .unwrap_or(SOURCE_OFFICIAL)
                .to_string();
            Some(ParsedRecord {
                group_index: acc_idx,
                pool_type_id: pool_type_id as u32,
                resource_id,
                quality: quality as u32,
                resource_kind,
                units: units as u32,
                pulled_at_raw,
                api_name,
                raw_json,
                source,
            })
        })();
        match parsed {
            Some(r) => records.push(r),
            None => invalid += 1,
        }
    }
    Ok(ParsedImport {
        format: BACKUP_FORMAT.to_string(),
        groups,
        records,
        invalid_records: invalid,
        notes: vec!["已识别本应用完整备份；导出文件中不含链接或 token。".to_string()],
    })
}

fn parse_int_like(v: &Value) -> Option<i64> {
    match v {
        Value::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)),
        Value::String(s) => s.trim().parse::<i64>().ok(),
        _ => None,
    }
}

fn map_pool_type_name(name: &str) -> Option<u32> {
    let n = name.trim();
    if let Some(rest) = n.strip_prefix("角色") {
        if rest.contains("活动") || rest.contains("精准") {
            return Some(1);
        }
        if rest.contains("常驻") {
            return Some(3);
        }
        if rest.contains("新手") || rest.contains("自选") || rest.contains("定向") {
            return Some(5);
        }
        if rest.contains("新旅") {
            return Some(8);
        }
        if rest.contains("联动") {
            return Some(10);
        }
        if rest.contains("忆旅") {
            return Some(12);
        }
    }
    if let Some(rest) = n.strip_prefix("武器") {
        if rest.contains("活动") || rest.contains("精准") {
            return Some(2);
        }
        if rest.contains("常驻") {
            return Some(4);
        }
        if rest.contains("新旅") {
            return Some(9);
        }
        if rest.contains("联动") {
            return Some(11);
        }
        if rest.contains("忆旅") {
            return Some(13);
        }
    }
    None
}

fn parse_pool_type(v: &Value) -> Option<u32> {
    if let Some(i) = parse_int_like(v) {
        if (1..=100_000).contains(&i) {
            return Some(i as u32);
        }
    }
    v.as_str().and_then(map_pool_type_name)
}

fn pool_type_is_weapon(id: u32) -> bool {
    matches!(id, 2 | 4 | 9 | 11 | 13)
}

fn parse_tracker_time(v: &Value) -> Option<String> {
    let s = v.as_str()?.trim();
    if let Some(t) = normalize_time_text(s) {
        return Some(t);
    }
    // ISO-8601 exports: keep a deterministic UTC text representation without guessing a
    // non-UTC account timezone.
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(s) {
        return Some(
            dt.with_timezone(&chrono::Utc)
                .format("%Y-%m-%d %H:%M:%S")
                .to_string(),
        );
    }
    None
}

fn stable_numeric_id(name: &str) -> i64 {
    // Deterministic fallback for tracker exports that only expose textual item ids.
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in name.as_bytes() {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    (hash & 0x7fff_ffff_ffff_ffff) as i64
}

const TRACKER_PLAYER_KEYS: &[&str] = &[
    "playerId",
    "player_id",
    "uid",
    "playerUid",
    "userId",
    "user_id",
];
const TRACKER_SERVER_KEYS: &[&str] = &["serverId", "server_id", "svr_id", "svrId"];

fn tracker_field(obj: &serde_json::Map<String, Value>, keys: &[&str]) -> Option<String> {
    keys.iter()
        .find_map(|key| obj.get(*key))
        .and_then(|value| match value {
            Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
            Value::Number(n) => Some(n.to_string()),
            _ => None,
        })
}

fn tracker_region(obj: &serde_json::Map<String, Value>) -> Option<(&'static str, &'static str)> {
    obj.get("region")
        .or_else(|| obj.get("serverRegion"))
        .and_then(|v| v.as_str())
        .and_then(region_timezone)
}

type TrackerRecordParts = (
    ParsedRecord,
    Option<ParsedIdentity>,
    Option<(&'static str, &'static str)>,
);

/// WuWa Tracker export adapter. It accepts a top-level array or an object containing
/// `records`/`data`/`pulls`, and tolerates common field aliases. Records are grouped by
/// player identity (root hints are the fallback for records without their own identity);
/// records without a usable player+server identity form one unidentified group.
fn parse_wuwa_tracker(value: &Value) -> Result<ParsedImport, ImportError> {
    let (items, root_obj): (Vec<&Value>, Option<&serde_json::Map<String, Value>>) = match value {
        Value::Array(arr) => (arr.iter().collect(), None),
        Value::Object(obj) => {
            let arr = obj
                .get("records")
                .or_else(|| obj.get("data"))
                .or_else(|| obj.get("pulls"))
                .and_then(|v| v.as_array())
                .ok_or_else(|| ImportError::new("unsupported_format", "未登记的导入格式"))?;
            (arr.iter().collect(), Some(obj))
        }
        _ => return Err(ImportError::new("unsupported_format", "未登记的导入格式")),
    };
    if items.is_empty() {
        return Err(ImportError::new("unsupported_format", "导入文件中没有记录"));
    }
    // Require at least one recognizable gacha record field before claiming the format.
    let recognized = items.iter().any(|it| {
        it.get("gachaType").is_some()
            || it.get("poolType").is_some()
            || it.get("cardPoolType").is_some()
            || it.get("gacha_type").is_some()
    });
    if !recognized {
        return Err(ImportError::new("unsupported_format", "未登记的导入格式"));
    }

    let root_player = root_obj.and_then(|o| tracker_field(o, TRACKER_PLAYER_KEYS));
    let root_server = root_obj.and_then(|o| tracker_field(o, TRACKER_SERVER_KEYS));
    let root_region = root_obj.and_then(tracker_region);
    if [root_player.as_ref(), root_server.as_ref()]
        .into_iter()
        .flatten()
        .any(|v| v.len() > 128)
    {
        return Err(ImportError::new("invalid_file", "账号标识无效"));
    }

    let mut groups: Vec<ParsedGroup> = Vec::new();
    let mut group_by_identity: HashMap<(String, String), usize> = HashMap::new();
    let mut unidentified_index: Option<usize> = None;
    let mut records: Vec<ParsedRecord> = Vec::new();
    let mut invalid = 0usize;

    for item in items {
        let parsed = (|| -> Option<TrackerRecordParts> {
            let pool_v = item
                .get("gachaType")
                .or_else(|| item.get("poolType"))
                .or_else(|| item.get("cardPoolType"))
                .or_else(|| item.get("gacha_type"))?;
            let pool_type_id = parse_pool_type(pool_v)?;
            let rid_v = item
                .get("itemId")
                .or_else(|| item.get("resourceId"))
                .or_else(|| item.get("resource_id"))
                .or_else(|| item.get("id"))?;
            let resource_id = match parse_int_like(rid_v) {
                Some(v) if v >= 0 => v,
                _ => stable_numeric_id(rid_v.as_str()?),
            };
            let quality_v = item
                .get("rarity")
                .or_else(|| item.get("quality"))
                .or_else(|| item.get("qualityLevel"))
                .or_else(|| item.get("stars"))?;
            let quality = parse_int_like(quality_v)?;
            if !(1..=5).contains(&quality) {
                return None;
            }
            let time_v = item
                .get("time")
                .or_else(|| item.get("timestamp"))
                .or_else(|| item.get("pullTime"))
                .or_else(|| item.get("date"))?;
            let pulled_at_raw = parse_tracker_time(time_v)?;
            let units = item
                .get("count")
                .or_else(|| item.get("amount"))
                .or_else(|| item.get("units"))
                .and_then(parse_int_like)
                .unwrap_or(1);
            if !(1..=1000).contains(&units) {
                return None;
            }
            let name = item
                .get("name")
                .or_else(|| item.get("itemName"))
                .or_else(|| item.get("displayName"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .chars()
                .take(200)
                .collect::<String>();
            let raw_type = item
                .get("resourceType")
                .or_else(|| item.get("type"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let kind = if raw_type.contains("武器") || raw_type.eq_ignore_ascii_case("weapon") {
                "weapon"
            } else if raw_type.contains("角色") || raw_type.eq_ignore_ascii_case("resonator") {
                "resonator"
            } else if pool_type_is_weapon(pool_type_id) {
                "weapon"
            } else {
                "resonator"
            };

            let item_obj = item.as_object();
            let player = item_obj
                .and_then(|o| tracker_field(o, TRACKER_PLAYER_KEYS))
                .or_else(|| root_player.clone());
            let server = item_obj
                .and_then(|o| tracker_field(o, TRACKER_SERVER_KEYS))
                .or_else(|| root_server.clone());
            let region = item_obj.and_then(tracker_region).or(root_region);
            let identity = match (player, server) {
                (Some(player_id), Some(server_id)) => {
                    if player_id.len() > 128 || server_id.len() > 128 {
                        return None;
                    }
                    Some(ParsedIdentity {
                        player_id,
                        server_id,
                    })
                }
                _ => None,
            };

            Some((
                ParsedRecord {
                    group_index: 0,
                    pool_type_id,
                    resource_id,
                    quality: quality as u32,
                    resource_kind: kind.to_string(),
                    units: units as u32,
                    pulled_at_raw,
                    api_name: name,
                    raw_json: "{}".to_string(),
                    source: SOURCE_WUWA_TRACKER.to_string(),
                },
                identity,
                region,
            ))
        })();

        let Some((mut record, identity, region)) = parsed else {
            invalid += 1;
            continue;
        };

        let group_index = match identity {
            Some(identity) => {
                let key = (identity.player_id.clone(), identity.server_id.clone());
                if let Some(&idx) = group_by_identity.get(&key) {
                    if groups[idx].region.is_none() {
                        if let Some((r, tz)) = region {
                            groups[idx].region = Some(r.to_string());
                            groups[idx].timezone = Some(tz.to_string());
                        }
                    }
                    idx
                } else {
                    let idx = groups.len();
                    groups.push(ParsedGroup {
                        identity: Some(identity),
                        region: region.map(|(r, _)| r.to_string()),
                        timezone: region.map(|(_, tz)| tz.to_string()),
                        label: "导入账号".into(),
                        created_at: None,
                        last_full_sync_at: None,
                    });
                    group_by_identity.insert(key, idx);
                    idx
                }
            }
            None => match unidentified_index {
                Some(idx) => idx,
                None => {
                    let idx = groups.len();
                    groups.push(ParsedGroup::unidentified());
                    unidentified_index = Some(idx);
                    idx
                }
            },
        };
        record.group_index = group_index;
        records.push(record);
    }
    if records.is_empty() {
        return Err(ImportError::new(
            "unsupported_format",
            "未能在文件中识别出抽卡记录",
        ));
    }

    let identified_count = groups.iter().filter(|g| g.identity.is_some()).count();
    let mut notes = vec![
        "已识别 WuWa Tracker 导出格式；导入记录会标记来源为 import:wuwa_tracker，与官方同步数据区分显示。".to_string(),
    ];
    if identified_count > 1 {
        notes.push(format!(
            "文件包含 {identified_count} 个账号身份；请逐组选择要导入的账号，未勾选的分组不会写入。"
        ));
    }
    if groups
        .iter()
        .any(|g| g.identity.is_some() && g.region.is_none())
    {
        notes.push(
            "部分身份缺少所属区域，需要补选区域后按玩家 ID 与服务器标识匹配或新建账号。"
                .to_string(),
        );
    }
    if unidentified_index.is_some() {
        notes.push(
            "部分记录缺少可确认的玩家 ID 或服务器标识，需手动选择目标账号；默认不会导入。"
                .to_string(),
        );
    }

    Ok(ParsedImport {
        format: "wuwa_tracker".to_string(),
        groups,
        records,
        invalid_records: invalid,
        notes,
    })
}

/// Estimates how many records of an identified group are already present for the
/// matching local account. Returns None for groups without a verifiable identity.
pub fn estimate_group_duplicates(
    db: &Database,
    import: &ParsedImport,
    group_index: usize,
) -> Option<usize> {
    let identity = import.groups.get(group_index)?.identity.as_ref()?;
    let account = db
        .find_account(&identity.player_id, &identity.server_id)
        .ok()
        .flatten()?;
    let existing_records = db.list_records(&account.id).ok()?;

    type DupKey = (u32, String, i64, u32);
    let mut existing: HashMap<DupKey, usize> = HashMap::new();
    for r in existing_records {
        *existing
            .entry((
                r.pool_type_id,
                r.pulled_at_raw.clone(),
                r.resource_id,
                r.units,
            ))
            .or_insert(0) += 1;
    }
    let mut incoming: HashMap<DupKey, usize> = HashMap::new();
    for r in import
        .records
        .iter()
        .filter(|r| r.group_index == group_index)
    {
        *incoming
            .entry((
                r.pool_type_id,
                r.pulled_at_raw.clone(),
                r.resource_id,
                r.units,
            ))
            .or_insert(0) += 1;
    }

    let mut duplicates = 0usize;
    for (key, count) in incoming {
        duplicates += existing.get(&key).copied().unwrap_or(0).min(count);
    }
    Some(duplicates)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Account;
    use crate::normalize::NormalizedRecord;

    const TOKEN: &str = "fakeImportTokenShouldNeverLeak";

    fn seed_db() -> (Database, Account) {
        let db = Database::open_in_memory().unwrap();
        let acc = db
            .create_account("100012345", "srv-1", "cn", "Asia/Shanghai", "主账号")
            .unwrap();
        let recs = vec![
            NormalizedRecord {
                resource_id: 100,
                quality: 3,
                resource_kind: "角色".into(),
                units: 1,
                pulled_at_raw: "2026-01-15 10:00:00".into(),
                api_name: "三星".into(),
                raw_json: r#"{"resourceId":100}"#.into(),
            },
            NormalizedRecord {
                resource_id: 900,
                quality: 5,
                resource_kind: "角色".into(),
                units: 1,
                pulled_at_raw: "2026-01-15 10:00:00".into(),
                api_name: "五星".into(),
                raw_json: r#"{"resourceId":900}"#.into(),
            },
        ];
        db.merge_pool_snapshot(&acc.id, 1, &recs, "official", "2026-01-15T02:00:01Z")
            .unwrap();
        (db, acc)
    }

    #[test]
    fn backup_roundtrip_is_idempotent_and_has_no_tokens() {
        let (db, _acc) = seed_db();
        let backup = build_backup(&db).unwrap();
        assert_eq!(backup.records.len(), 2);
        let json = serde_json::to_string_pretty(&backup).unwrap();
        assert!(!json.contains(TOKEN));
        assert!(!json.contains("record_id"));
        assert!(!json.contains("http"));

        // Import into a fresh database.
        let db2 = Database::open_in_memory().unwrap();
        let parsed = parse_import_bytes(json.as_bytes()).unwrap();
        assert_eq!(parsed.groups.len(), 1);
        assert_eq!(parsed.records.len(), 2);
        assert_eq!(parsed.invalid_records, 0);
        let group = &parsed.groups[0];
        let identity = group.identity.as_ref().unwrap();
        assert_eq!(group.region.as_deref(), Some("cn"));
        // Apply manually like the command layer does.
        let new_acc = db2
            .create_account(
                &identity.player_id,
                &identity.server_id,
                group.region.as_deref().unwrap(),
                group.timezone.as_deref().unwrap(),
                &group.label,
            )
            .unwrap();
        for r in &parsed.records {
            let norm = NormalizedRecord {
                resource_id: r.resource_id,
                quality: r.quality,
                resource_kind: r.resource_kind.clone(),
                units: r.units,
                pulled_at_raw: r.pulled_at_raw.clone(),
                api_name: r.api_name.clone(),
                raw_json: r.raw_json.clone(),
            };
            db2.merge_pool_snapshot(&new_acc.id, r.pool_type_id, &[norm], &r.source, "t")
                .unwrap();
        }
        assert_eq!(db2.count_records(&new_acc.id).unwrap(), 2);
        let backup2 = build_backup(&db2).unwrap();
        assert_eq!(backup2.records.len(), 2);
    }

    #[test]
    fn share_export_is_masked_and_not_importable() {
        let (db, acc) = seed_db();
        let share = build_share(&db, &acc.id).unwrap();
        let json = serde_json::to_string(&share).unwrap();
        assert!(!json.contains("100012345"));
        assert!(!json.contains("srv-1"));
        assert!(json.contains("••••2345"));
        assert_eq!(share.records.len(), 2);
        let err = parse_import_bytes(json.as_bytes()).unwrap_err();
        assert_eq!(err.kind, "unsupported_format");
    }

    #[test]
    fn rejects_unregistered_formats_and_bad_shapes() {
        for raw in [
            r#"{"hello":"world"}"#,
            r#"{"format":"some-other-tool","records":[{"gachaType":1}]}"#,
            r#"[{"foo":1},{"bar":2}]"#,
            r#"[]"#,
        ] {
            let err = parse_import_bytes(raw.as_bytes()).unwrap_err();
            assert_eq!(err.kind, "unsupported_format", "{raw}");
        }
        assert_eq!(
            parse_import_bytes(b"not json").unwrap_err().kind,
            "invalid_file"
        );
    }

    #[test]
    fn wuwa_tracker_adapter_accepts_array_and_field_aliases() {
        let raw = r#"[
            {"gachaType":1,"itemId":1211,"rarity":5,"name":"角色A","count":1,"time":"2026-01-15 10:00:00"},
            {"poolType":"武器活动唤取","resourceId":"2211","qualityLevel":4,"itemName":"武器B","timestamp":"2026-01-15T10:00:00+08:00"},
            {"gachaType":1,"rarity":9,"time":"bad"}
        ]"#;
        let parsed = parse_import_bytes(raw.as_bytes()).unwrap();
        assert_eq!(parsed.format, "wuwa_tracker");
        assert_eq!(parsed.records.len(), 2);
        assert_eq!(parsed.invalid_records, 1);
        assert_eq!(parsed.records[0].pool_type_id, 1);
        assert_eq!(parsed.records[0].source, SOURCE_WUWA_TRACKER);
        assert_eq!(parsed.records[1].pool_type_id, 2);
        assert_eq!(parsed.records[1].resource_kind, "weapon");
        assert_eq!(parsed.groups.len(), 1);
        assert!(parsed.groups[0].identity.is_none());
        assert_eq!(parsed.records[0].group_index, 0);
        assert_eq!(parsed.records[1].group_index, 0);
    }

    #[test]
    fn wuwa_tracker_adapter_parses_identity_hints() {
        let raw = r#"{
            "playerId": 100012345,
            "serverId": "srv-1",
            "region": "cn",
            "records": [
                {"gachaType": 1, "itemId": 1211, "rarity": 5, "name": "A", "count": 1, "time": "2026-01-15 10:00:00"}
            ]
        }"#;
        let parsed = parse_import_bytes(raw.as_bytes()).unwrap();
        assert_eq!(parsed.groups.len(), 1);
        let identity = parsed.groups[0].identity.as_ref().unwrap();
        assert_eq!(identity.player_id, "100012345");
        assert_eq!(identity.server_id, "srv-1");
        assert_eq!(parsed.groups[0].region.as_deref(), Some("cn"));
        assert_eq!(parsed.records[0].group_index, 0);
    }

    #[test]
    fn wuwa_tracker_preserves_identity_when_region_is_missing() {
        let raw = r#"{
            "playerId": 100012345,
            "serverId": "srv-1",
            "records": [
                {"gachaType": 1, "itemId": 1211, "rarity": 5, "name": "A", "count": 1, "time": "2026-01-15 10:00:00"}
            ]
        }"#;
        let parsed = parse_import_bytes(raw.as_bytes()).unwrap();
        assert_eq!(parsed.groups.len(), 1);
        let identity = parsed.groups[0].identity.as_ref().unwrap();
        assert_eq!(identity.player_id, "100012345");
        assert_eq!(identity.server_id, "srv-1");
        assert!(parsed.groups[0].region.is_none());
        assert!(parsed
            .notes
            .iter()
            .any(|note| note.contains("缺少所属区域")));
    }

    #[test]
    fn wuwa_tracker_groups_multiple_identities_separately() {
        let raw = r#"{
            "playerId": 100012345,
            "serverId": "srv-1",
            "region": "cn",
            "records": [
                {"gachaType": 1, "itemId": 1211, "rarity": 5, "name": "A", "count": 1, "time": "2026-01-15 10:00:00"},
                {"gachaType": 1, "itemId": 1212, "rarity": 5, "name": "B", "count": 1, "time": "2026-01-15 10:00:01", "playerId": "200099999", "serverId": "srv-2"},
                {"gachaType": 1, "itemId": 900, "rarity": 3, "name": "C", "count": 1, "time": "2026-01-15 10:00:02"}
            ]
        }"#;
        let parsed = parse_import_bytes(raw.as_bytes()).unwrap();
        assert_eq!(parsed.groups.len(), 2);
        let first = parsed.groups[0].identity.as_ref().unwrap();
        let second = parsed.groups[1].identity.as_ref().unwrap();
        assert_eq!(first.player_id, "100012345");
        assert_eq!(second.player_id, "200099999");
        assert_eq!(second.server_id, "srv-2");
        assert_eq!(parsed.records[0].group_index, 0);
        assert_eq!(parsed.records[1].group_index, 1);
        assert_eq!(parsed.records[2].group_index, 0);
        assert!(parsed
            .notes
            .iter()
            .any(|note| note.contains("2 个账号身份")));
    }

    #[test]
    fn wuwa_tracker_keeps_unidentified_records_in_their_own_group() {
        let raw = r#"[
            {"gachaType": 1, "itemId": 1211, "rarity": 5, "name": "A", "count": 1, "time": "2026-01-15 10:00:00", "uid": "100012345", "svr_id": "srv-1"},
            {"gachaType": 1, "itemId": 1212, "rarity": 5, "name": "B", "count": 1, "time": "2026-01-15 10:00:01"}
        ]"#;
        let parsed = parse_import_bytes(raw.as_bytes()).unwrap();
        assert_eq!(parsed.groups.len(), 2);
        assert!(parsed.groups.iter().any(|g| g.identity.is_some()));
        assert!(parsed.groups.iter().any(|g| g.identity.is_none()));
        assert_ne!(parsed.records[0].group_index, parsed.records[1].group_index);
    }

    #[test]
    fn duplicate_estimate_counts_existing_records_for_identified_group() {
        let (db, _acc) = seed_db();
        let raw = r#"{
            "playerId": 100012345,
            "serverId": "srv-1",
            "region": "cn",
            "records": [
                {"gachaType":1,"itemId":900,"rarity":5,"name":"五星","count":1,"time":"2026-01-15 10:00:00"},
                {"gachaType":1,"itemId":901,"rarity":5,"name":"新","count":1,"time":"2026-01-15 10:00:01"}
            ]
        }"#;
        let parsed = parse_import_bytes(raw.as_bytes()).unwrap();
        assert_eq!(estimate_group_duplicates(&db, &parsed, 0), Some(1));

        let unidentified = r#"[{"gachaType":1,"itemId":900,"rarity":5,"name":"五星","count":1,"time":"2026-01-15 10:00:00"}]"#;
        let parsed_unidentified = parse_import_bytes(unidentified.as_bytes()).unwrap();
        assert_eq!(
            estimate_group_duplicates(&db, &parsed_unidentified, 0),
            None
        );
    }

    fn selection(group_index: usize) -> ImportGroupSelection {
        ImportGroupSelection {
            group_index,
            region: None,
            target_account_id: None,
            new_account_region: None,
            new_account_label: None,
        }
    }

    #[test]
    fn apply_selected_import_routes_only_selected_identified_groups() {
        let db = Database::open_in_memory().unwrap();
        let raw = r#"{
            "records": [
                {"gachaType":1,"itemId":1211,"rarity":5,"name":"A","count":1,"time":"2026-01-15 10:00:00","playerId":"111","serverId":"srv-a","region":"cn"},
                {"gachaType":1,"itemId":1212,"rarity":5,"name":"B","count":1,"time":"2026-01-15 10:00:01","playerId":"222","serverId":"srv-b","region":"global"}
            ]
        }"#;
        let parsed = parse_import_bytes(raw.as_bytes()).unwrap();
        assert_eq!(parsed.groups.len(), 2);

        let outcome = apply_selected_import(&db, &parsed, &[selection(0)], "t").unwrap();
        assert_eq!(outcome.added, 1);
        assert_eq!(outcome.accounts_created, 1);
        assert_eq!(outcome.accounts.len(), 1);
        assert!(outcome.accounts[0].created);
        assert_eq!(outcome.accounts[0].account.player_id, "111");

        let accounts = db.list_accounts().unwrap();
        assert_eq!(accounts.len(), 1);
        let second = apply_selected_import(&db, &parsed, &[selection(1)], "t").unwrap();
        assert_eq!(second.added, 1);
        assert_eq!(db.list_accounts().unwrap().len(), 2);
        assert_eq!(db.count_records(&accounts[0].id).unwrap(), 1);
    }

    #[test]
    fn apply_selected_import_requires_region_only_when_creating_a_regionless_identity() {
        let db = Database::open_in_memory().unwrap();
        let raw = r#"{
            "playerId": "100012345",
            "serverId": "srv-1",
            "records": [
                {"gachaType":1,"itemId":1211,"rarity":5,"name":"A","count":1,"time":"2026-01-15 10:00:00"}
            ]
        }"#;
        let parsed = parse_import_bytes(raw.as_bytes()).unwrap();
        assert_eq!(
            apply_selected_import(&db, &parsed, &[selection(0)], "t").unwrap_err(),
            "region_required"
        );
        assert!(db.list_accounts().unwrap().is_empty());

        let mut with_region = selection(0);
        with_region.region = Some("global".to_string());
        let outcome = apply_selected_import(&db, &parsed, &[with_region], "t").unwrap();
        assert_eq!(outcome.accounts_created, 1);
        let account = &outcome.accounts[0].account;
        assert_eq!(account.player_id, "100012345");
        assert_eq!(account.region, "global");
        assert_eq!(account.timezone, "UTC");

        // A second import with the same identity routes to the existing account and no
        // longer requires a region choice.
        let repeat = apply_selected_import(&db, &parsed, &[selection(0)], "t").unwrap();
        assert_eq!(repeat.accounts_created, 0);
        assert_eq!(repeat.skipped, 1);
        assert_eq!(db.list_accounts().unwrap().len(), 1);
    }

    #[test]
    fn apply_selected_import_rejects_target_override_for_identified_group() {
        let (db, existing) = seed_db();
        let raw = r#"{
            "playerId": "200099999",
            "serverId": "srv-2",
            "region": "cn",
            "records": [
                {"gachaType":1,"itemId":1211,"rarity":5,"name":"A","count":1,"time":"2026-01-15 10:00:00"}
            ]
        }"#;
        let parsed = parse_import_bytes(raw.as_bytes()).unwrap();
        let mut forced = selection(0);
        forced.target_account_id = Some(existing.id.clone());
        assert_eq!(
            apply_selected_import(&db, &parsed, &[forced], "t").unwrap_err(),
            "target_not_allowed_for_identified_group"
        );
        assert_eq!(db.list_accounts().unwrap().len(), 1);
        assert_eq!(db.count_records(&existing.id).unwrap(), 2);
    }

    #[test]
    fn apply_selected_import_handles_unidentified_group_with_explicit_target_or_new_account() {
        let (db, existing) = seed_db();
        let raw = r#"[{"gachaType":1,"itemId":900,"rarity":5,"name":"五星","count":1,"time":"2026-01-15 10:00:00"}]"#;
        let parsed = parse_import_bytes(raw.as_bytes()).unwrap();
        assert_eq!(
            apply_selected_import(&db, &parsed, &[selection(0)], "t").unwrap_err(),
            "target_account_required"
        );

        let mut to_existing = selection(0);
        to_existing.target_account_id = Some(existing.id.clone());
        let merged = apply_selected_import(&db, &parsed, &[to_existing], "t").unwrap();
        assert_eq!(merged.added, 0);
        assert_eq!(merged.skipped, 1);
        assert_eq!(merged.accounts_created, 0);

        let mut to_new = selection(0);
        to_new.new_account_region = Some("global".to_string());
        to_new.new_account_label = Some("朋友的导入数据".to_string());
        let created = apply_selected_import(&db, &parsed, &[to_new], "t").unwrap();
        assert_eq!(created.accounts_created, 1);
        assert_eq!(created.accounts[0].account.label, "朋友的导入数据");
        assert!(created.accounts[0].account.player_id.starts_with("import-"));
        assert_eq!(created.accounts[0].account.region, "global");
        assert_eq!(created.added, 1);
    }

    #[test]
    fn apply_selected_import_forbids_two_groups_sharing_one_target_account() {
        let (db, existing) = seed_db();
        let raw = r#"{
            "records": [
                {"gachaType":1,"itemId":1211,"rarity":5,"name":"A","count":1,"time":"2026-01-15 10:00:00","playerId":"100012345","serverId":"srv-1","region":"cn"},
                {"gachaType":1,"itemId":1212,"rarity":5,"name":"B","count":1,"time":"2026-01-15 10:00:01"}
            ]
        }"#;
        let parsed = parse_import_bytes(raw.as_bytes()).unwrap();
        assert_eq!(parsed.groups.len(), 2);
        let identified = selection(0);
        let mut unidentified = selection(1);
        unidentified.target_account_id = Some(existing.id.clone());
        assert_eq!(
            apply_selected_import(&db, &parsed, &[identified, unidentified], "t").unwrap_err(),
            "target_account_conflict"
        );
        assert_eq!(db.count_records(&existing.id).unwrap(), 2);
        assert_eq!(db.list_accounts().unwrap().len(), 1);
    }
}
