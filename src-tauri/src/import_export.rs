//! Local backup / masked share export and registered import adapters.
//! Export structures contain no tokens, cookies or links by construction.

use crate::constants::{APP_VERSION, MAX_IMPORT_BYTES};
use crate::db::Database;
use crate::diag::{mask_identifier, now_utc_rfc3339};
use crate::util::{json_depth_ok, normalize_time_text};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

pub const BACKUP_FORMAT: &str = "wuwa-gacha-assistant-backup";
pub const SHARE_FORMAT: &str = "wuwa-gacha-assistant-share";
pub const BACKUP_FORMAT_VERSION: u32 = 1;
pub const SOURCE_OFFICIAL: &str = "official";
pub const SOURCE_WUWA_TRACKER: &str = "import:wuwa_tracker";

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

#[derive(Clone, Debug)]
pub struct ParsedAccount {
    pub player_id: String,
    pub server_id: String,
    pub region: String,
    pub timezone: String,
    pub label: String,
    pub created_at: Option<String>,
    pub last_full_sync_at: Option<String>,
}

#[derive(Clone, Debug)]
pub struct ParsedRecord {
    pub account_index: Option<usize>,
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
    pub accounts: Vec<ParsedAccount>,
    pub records: Vec<ParsedRecord>,
    pub invalid_records: usize,
    pub notes: Vec<String>,
}

fn region_and_timezone(region: &str) -> Option<(&'static str, &'static str)> {
    match region {
        "cn" => Some(("cn", "Asia/Shanghai")),
        "global" => Some(("global", "UTC")),
        _ => None,
    }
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
    let mut accounts = Vec::new();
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
        let Some((region_norm, default_tz)) = region_and_timezone(region) else {
            return Err(ImportError::new("invalid_file", "备份中的服务器区域无效"));
        };
        if player_id.is_empty()
            || server_id.is_empty()
            || player_id.len() > 128
            || server_id.len() > 128
        {
            return Err(ImportError::new("invalid_file", "备份中的账号标识无效"));
        }
        let timezone = a
            .get("timezone")
            .and_then(|v| v.as_str())
            .filter(|tz| tz.parse::<chrono_tz::Tz>().is_ok())
            .unwrap_or(default_tz);
        let label = a
            .get("label")
            .and_then(|v| v.as_str())
            .unwrap_or("导入账号")
            .chars()
            .take(60)
            .collect::<String>();
        let idx = accounts.len();
        index_by_identity.insert((player_id.to_string(), server_id.to_string()), idx);
        accounts.push(ParsedAccount {
            player_id: player_id.to_string(),
            server_id: server_id.to_string(),
            region: region_norm.to_string(),
            timezone: timezone.to_string(),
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
                account_index: Some(acc_idx),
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
        accounts,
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

/// WuWa Tracker export adapter. It accepts a top-level array or an object containing
/// `records`/`data`/`pulls`, and tolerates common field aliases. Unregistered shapes are
/// rejected with a clear error instead of being guessed into the database.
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

    // Optional identity hints at root level.
    let root_player = root_obj.and_then(|o| {
        ["playerId", "player_id", "uid", "playerUid"]
            .iter()
            .find_map(|k| o.get(*k))
            .and_then(|v| match v {
                Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
                Value::Number(n) => Some(n.to_string()),
                _ => None,
            })
    });
    let root_server = root_obj.and_then(|o| {
        ["serverId", "server_id", "svr_id", "svrId"]
            .iter()
            .find_map(|k| o.get(*k))
            .and_then(|v| match v {
                Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
                Value::Number(n) => Some(n.to_string()),
                _ => None,
            })
    });
    let root_region = root_obj
        .and_then(|o| o.get("region").or_else(|| o.get("serverRegion")))
        .and_then(|v| v.as_str())
        .and_then(|r| region_and_timezone(r))
        .map(|(r, tz)| (r.to_string(), tz.to_string()));

    let mut accounts: Vec<ParsedAccount> = Vec::new();
    let mut records: Vec<ParsedRecord> = Vec::new();
    let mut invalid = 0usize;
    let mut account_index: Option<usize> = None;

    if let (Some(pid), Some(sid), Some((region, tz))) = (
        root_player.as_ref(),
        root_server.as_ref(),
        root_region.clone(),
    ) {
        accounts.push(ParsedAccount {
            player_id: pid.clone(),
            server_id: sid.clone(),
            region,
            timezone: tz,
            label: "导入账号".into(),
            created_at: None,
            last_full_sync_at: None,
        });
        account_index = Some(0);
    } else if root_player.is_some() || root_server.is_some() {
        // Identity present but region not declared: let the user pick an existing target
        // or create a new import account with an explicit region instead of guessing.
    }

    for item in items {
        let parsed = (|| -> Option<ParsedRecord> {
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
            Some(ParsedRecord {
                account_index,
                pool_type_id,
                resource_id,
                quality: quality as u32,
                resource_kind: kind.to_string(),
                units: units as u32,
                pulled_at_raw,
                api_name: name,
                raw_json: "{}".to_string(),
                source: SOURCE_WUWA_TRACKER.to_string(),
            })
        })();
        match parsed {
            Some(r) => records.push(r),
            None => invalid += 1,
        }
    }
    if records.is_empty() {
        return Err(ImportError::new(
            "unsupported_format",
            "未能在文件中识别出抽卡记录",
        ));
    }
    Ok(ParsedImport {
        format: "wuwa_tracker".to_string(),
        accounts,
        records,
        invalid_records: invalid,
        notes: vec![
            "已识别 WuWa Tracker 导出格式；导入记录会标记来源为 import:wuwa_tracker，与官方同步数据区分显示。".to_string(),
            "未声明所属区域或账号标识时，请选择一个现有账号，或在导入时按所选区域新建导入账号。".to_string(),
        ],
    })
}

/// Estimates how many records are already present for a target account (best effort).
pub fn estimate_duplicates(
    db: &Database,
    import: &ParsedImport,
    target_account_id: Option<&str>,
) -> usize {
    let accounts = match db.list_accounts() {
        Ok(a) => a,
        Err(_) => return 0,
    };
    let existing_identity: HashMap<(String, String), String> = accounts
        .iter()
        .map(|a| ((a.player_id.clone(), a.server_id.clone()), a.id.clone()))
        .collect();

    type DupKey = (u32, String, i64, u32);
    let mut per_account_counts: HashMap<String, HashMap<DupKey, usize>> = HashMap::new();
    for r in &import.records {
        let target = if let Some(t) = target_account_id {
            Some(t.to_string())
        } else if let Some(idx) = r.account_index {
            import.accounts.get(idx).and_then(|a| {
                existing_identity
                    .get(&(a.player_id.clone(), a.server_id.clone()))
                    .cloned()
            })
        } else {
            None
        };
        let Some(target) = target else { continue };
        *per_account_counts
            .entry(target)
            .or_default()
            .entry((
                r.pool_type_id,
                r.pulled_at_raw.clone(),
                r.resource_id,
                r.units,
            ))
            .or_insert(0) += 1;
    }

    let mut duplicates = 0usize;
    for (account_id, counts) in per_account_counts {
        let Ok(records) = db.list_records(&account_id) else {
            continue;
        };
        let mut existing: HashMap<DupKey, usize> = HashMap::new();
        for r in records {
            *existing
                .entry((r.pool_type_id, r.pulled_at_raw, r.resource_id, r.units))
                .or_insert(0) += 1;
        }
        for (k, count) in counts {
            duplicates += existing.get(&k).copied().unwrap_or(0).min(count);
        }
    }
    duplicates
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
        assert_eq!(parsed.accounts.len(), 1);
        assert_eq!(parsed.records.len(), 2);
        assert_eq!(parsed.invalid_records, 0);
        // Apply manually like the command layer does.
        let new_acc = db2
            .create_account(
                &parsed.accounts[0].player_id,
                &parsed.accounts[0].server_id,
                &parsed.accounts[0].region,
                &parsed.accounts[0].timezone,
                &parsed.accounts[0].label,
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
        assert!(parsed.accounts.is_empty());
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
        assert_eq!(parsed.accounts.len(), 1);
        assert_eq!(parsed.accounts[0].player_id, "100012345");
        assert_eq!(parsed.records[0].account_index, Some(0));
    }

    #[test]
    fn duplicate_estimate_counts_existing_records() {
        let (db, acc) = seed_db();
        let raw = r#"[
            {"gachaType":1,"itemId":900,"rarity":5,"name":"五星","count":1,"time":"2026-01-15 10:00:00"},
            {"gachaType":1,"itemId":901,"rarity":5,"name":"新","count":1,"time":"2026-01-15 10:00:01"}
        ]"#;
        let parsed = parse_import_bytes(raw.as_bytes()).unwrap();
        let dup = estimate_duplicates(&db, &parsed, Some(&acc.id));
        assert_eq!(dup, 1);
    }
}
