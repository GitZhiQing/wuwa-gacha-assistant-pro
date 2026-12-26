//! Import records from the previous local-only "鸣潮抽卡助手" app.
//!
//! Two legacy sources are supported:
//! - `gacha.db` (SQLite written by the old Tauri app, table `gacha_records`)
//! - a folder of raw official API snapshots (`01_角色活动唤取.json`, ...)
//!
//! Only the current account's legacy rows (matched by game player id) are read
//! from the database. Nothing is executed or modified in the legacy files.

use crate::normalize::{parse_pool_response, NormalizedRecord};
use crate::util::normalize_time_text;
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

pub const LEGACY_SOURCE: &str = "import:legacy-assistant";
pub const LEGACY_NOT_FOUND: &str = "legacy_not_found";

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LegacyPoolSummary {
    pub pool_type_id: u32,
    pub pool_name: String,
    pub records_total: usize,
    pub inserted: usize,
    pub skipped: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacySyncSummary {
    pub source_kind: String,
    pub source_path: String,
    pub records_total: usize,
    pub inserted: usize,
    pub skipped: usize,
    pub date_from: Option<String>,
    pub date_to: Option<String>,
    pub pools: Vec<LegacyPoolSummary>,
}

#[derive(Clone, Debug)]
pub struct LegacyPool {
    pub pool_type_id: u32,
    pub records: Vec<NormalizedRecord>,
}

pub fn legacy_not_found(message: &str) -> String {
    format!("{LEGACY_NOT_FOUND}::{message}")
}

fn is_pool_type(id: u32) -> bool {
    (1..=15).contains(&id)
}

fn legacy_json_pool_type(name: &str) -> Option<u32> {
    if !name.to_ascii_lowercase().ends_with(".json") {
        return None;
    }
    let (prefix, _) = name.split_once('_')?;
    let pool_type = prefix.trim().parse::<u32>().ok()?;
    is_pool_type(pool_type).then_some(pool_type)
}

/// Copies legacy assistant files once to a directory outside the shared app-data folder,
/// so an uninstaller that removes `com.wuwa.gacha-assistant` cannot erase them before import.
pub fn backup_legacy_data_once(data_dir: &Path) -> Option<PathBuf> {
    let local = std::env::var_os("LOCALAPPDATA")?;
    backup_legacy_data_in(data_dir, Path::new(&local))
}

fn backup_legacy_data_in(data_dir: &Path, local_app_data: &Path) -> Option<PathBuf> {
    let legacy_db = data_dir.join("gacha.db");
    let has_db = legacy_db.is_file();
    let source_data = data_dir.join("data");
    let json_files: Vec<PathBuf> = if source_data.is_dir() {
        fs::read_dir(&source_data)
            .ok()?
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| {
                path.is_file()
                    && path
                        .file_name()
                        .and_then(|name| name.to_str())
                        .is_some_and(|name| legacy_json_pool_type(name).is_some())
            })
            .collect()
    } else {
        Vec::new()
    };
    if !has_db && json_files.is_empty() {
        return None;
    }

    let backup_dir = local_app_data
        .join("WuwaGachaAssistantBackup")
        .join("legacy");
    if backup_dir.exists() {
        return None;
    }
    fs::create_dir_all(&backup_dir).ok()?;
    let mut ok = true;
    if has_db {
        ok &= fs::copy(&legacy_db, backup_dir.join("gacha.db")).is_ok();
    }
    if !json_files.is_empty() && ok {
        let dest = backup_dir.join("data");
        ok &= fs::create_dir_all(&dest).is_ok();
        if ok {
            for file in &json_files {
                if let Some(name) = file.file_name() {
                    ok &= fs::copy(file, dest.join(name)).is_ok();
                }
            }
        }
    }
    if !ok {
        let _ = fs::remove_dir_all(&backup_dir);
        return None;
    }
    Some(backup_dir)
}

fn push_pool(pools: &mut BTreeMap<u32, LegacyPool>, pool_type_id: u32, record: NormalizedRecord) {
    pools
        .entry(pool_type_id)
        .or_insert_with(|| LegacyPool {
            pool_type_id,
            records: Vec::new(),
        })
        .records
        .push(record);
}

fn invalid_data(message: &str) -> String {
    format!("旧版抽卡助手数据无法读取：{message}")
}

/// Reads the old app's SQLite database. Only rows whose `user_id` equals the
/// current account's game player id are imported.
/// JSON snapshot folders do not carry a verifiable player id, so they require an
/// explicit user confirmation before being merged into the active account.
pub fn ensure_json_confirmed(
    source_kind: &str,
    confirm_unverified_json: bool,
    records_total: usize,
) -> Result<(), String> {
    if source_kind == "json" && !confirm_unverified_json {
        return Err(format!("legacy_json_unverified::{records_total}"));
    }
    Ok(())
}

pub fn read_legacy_db(path: &Path, player_id: &str) -> Result<Vec<LegacyPool>, String> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("无法打开旧版抽卡助手数据库（可能被旧版应用占用）：{e}"))?;

    let has_table: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='gacha_records')",
            [],
            |row| row.get(0),
        )
        .map_err(|e| invalid_data(&format!("读取数据库失败：{e}")))?;
    if !has_table {
        return Err(invalid_data(
            "所选文件不是旧版抽卡助手的数据库（缺少 gacha_records 表）",
        ));
    }

    let mut user_stmt = conn
        .prepare("SELECT user_id, COUNT(*) FROM gacha_records GROUP BY user_id")
        .map_err(|e| invalid_data(&format!("读取账号列表失败：{e}")))?;
    let users: Vec<(String, i64)> = user_stmt
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })
        .map_err(|e| invalid_data(&format!("读取账号列表失败：{e}")))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| invalid_data(&format!("读取账号列表失败：{e}")))?;

    let total_rows: i64 = users.iter().map(|(_, count)| *count).sum();
    if total_rows == 0 {
        return Err("旧版抽卡助手的数据库里没有抽卡记录。".into());
    }
    let Some((legacy_user_id, _)) = users
        .iter()
        .find(|(user_id, _)| user_id.trim() == player_id.trim())
    else {
        let other_accounts = users.len();
        return Err(format!(
            "旧版抽卡助手中没有找到当前账号（按游戏玩家 ID 匹配）的记录；旧版数据库中另有 {other_accounts} 个账号的数据。请切换到对应账号后再同步。"
        ));
    };

    let mut stmt = conn
        .prepare(
            "SELECT pool_type, resource_id, quality, res_type, name, pull_time
             FROM gacha_records
             WHERE user_id = ?1
             ORDER BY pull_time ASC, sort_order ASC, id ASC",
        )
        .map_err(|e| invalid_data(&format!("读取旧版记录失败：{e}")))?;
    let rows = stmt
        .query_map([legacy_user_id], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
            ))
        })
        .map_err(|e| invalid_data(&format!("读取旧版记录失败：{e}")))?;

    let mut pools: BTreeMap<u32, LegacyPool> = BTreeMap::new();
    for row in rows {
        let (pool_type, resource_id, quality, res_type, name, pull_time) =
            row.map_err(|e| invalid_data(&format!("读取旧版记录失败：{e}")))?;
        if !is_pool_type(u32::try_from(pool_type).unwrap_or(0)) {
            return Err(invalid_data(&format!("发现未登记的池类型 {pool_type}")));
        }
        if !(1..=5).contains(&quality) || resource_id < 0 {
            return Err(invalid_data("发现无效的星级或资源 ID"));
        }
        let pulled_at_raw = normalize_time_text(&pull_time)
            .ok_or_else(|| invalid_data("发现无法解析的抽卡时间"))?;
        push_pool(
            &mut pools,
            pool_type as u32,
            NormalizedRecord {
                resource_id,
                quality: quality as u32,
                resource_kind: res_type,
                units: 1,
                pulled_at_raw,
                api_name: name,
                raw_json: "{}".to_string(),
            },
        );
    }
    Ok(pools.into_values().collect())
}

/// Reads a note/export folder of old raw API snapshots (for example the old
/// project's `data/` directory containing `01_角色活动唤取.json`).
pub fn read_legacy_json_dir(dir: &Path) -> Result<Vec<LegacyPool>, String> {
    let mut files: Vec<(u32, PathBuf)> = Vec::new();
    let entries = fs::read_dir(dir).map_err(|e| format!("无法读取旧版数据目录：{e}"))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("无法读取旧版数据目录：{e}"))?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if !name.to_ascii_lowercase().ends_with(".json") {
            continue;
        }
        let Some((prefix, _)) = name.split_once('_') else {
            continue;
        };
        let Ok(pool_type) = prefix.trim().parse::<u32>() else {
            continue;
        };
        if is_pool_type(pool_type) {
            files.push((pool_type, path));
        }
    }
    if files.is_empty() {
        return Err(
            "目录中没有找到旧版抽卡助手的数据文件（例如 01_角色活动唤取.json），请选择旧版助手的 data 目录或应用程序数据目录。"
                .into(),
        );
    }
    files.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)));

    let mut pools: BTreeMap<u32, LegacyPool> = BTreeMap::new();
    for (pool_type, path) in files {
        let label = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("旧版数据文件");
        let bytes = fs::read(&path).map_err(|e| format!("无法读取 {label}：{e}"))?;
        let records = parse_pool_response(&bytes)
            .map_err(|_| format!("旧版数据文件 {label} 格式无效或不是官方接口原始响应"))?;
        for record in records {
            push_pool(&mut pools, pool_type, record);
        }
    }
    Ok(pools.into_values().collect())
}

/// Resolves a user-selected legacy path: a `gacha.db` file, an app-data
/// directory containing `gacha.db`, an old project root with `data/`, or the
/// `data/` snapshot folder itself.
pub fn load_from_path(
    path: &Path,
    player_id: &str,
) -> Result<(String, String, Vec<LegacyPool>), String> {
    if path.is_file() {
        return Ok((
            "database".to_string(),
            path.display().to_string(),
            read_legacy_db(path, player_id)?,
        ));
    }
    if !path.is_dir() {
        return Err("所选路径不存在，请重新选择旧版抽卡助手的数据目录。".into());
    }
    let db_path = path.join("gacha.db");
    if db_path.is_file() {
        return Ok((
            "database".to_string(),
            db_path.display().to_string(),
            read_legacy_db(&db_path, player_id)?,
        ));
    }
    let data_dir = path.join("data");
    let target = if data_dir.is_dir() { &data_dir } else { path };
    Ok((
        "json".to_string(),
        target.display().to_string(),
        read_legacy_json_dir(target)?,
    ))
}

/// Auto-detects the legacy database next to the current app data (both apps
/// used the same Windows app-data folder), or uses the explicitly chosen path.
pub fn load(
    data_dir: &Path,
    player_id: &str,
    source_path: Option<&Path>,
) -> Result<(String, String, Vec<LegacyPool>), String> {
    if let Some(path) = source_path {
        return load_from_path(path, player_id);
    }
    let db_path = data_dir.join("gacha.db");
    if db_path.is_file() {
        return Ok((
            "database".to_string(),
            db_path.display().to_string(),
            read_legacy_db(&db_path, player_id)?,
        ));
    }
    Err(legacy_not_found(
        "未找到旧版抽卡助手的数据库（gacha.db）。请选择旧版助手的应用程序数据目录、gacha.db 或旧版项目目录。",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn create_legacy_db(path: &Path) {
        let conn = Connection::open(path).unwrap();
        conn.execute_batch(
            "CREATE TABLE gacha_records (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id TEXT NOT NULL,
                pool_type INTEGER NOT NULL,
                pool_name TEXT NOT NULL,
                resource_id INTEGER NOT NULL,
                quality INTEGER NOT NULL,
                res_type TEXT NOT NULL,
                name TEXT NOT NULL,
                pull_time TEXT NOT NULL,
                sort_order INTEGER NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );",
        )
        .unwrap();
        let rows = [
            (
                "10001",
                1,
                "2026-01-01 10:00:02",
                1211,
                5,
                "角色",
                "达妮娅",
                2,
            ),
            (
                "10001",
                1,
                "2026-01-01 10:00:00",
                21010023,
                3,
                "武器",
                "源能长刃",
                0,
            ),
            (
                "10001",
                4,
                "2025-12-15 09:00:00",
                1103,
                4,
                "角色",
                "白芷",
                0,
            ),
            ("99999", 1, "2026-01-01 10:00:00", 1311, 5, "角色", "心", 0),
        ];
        for (user, pool, time, rid, quality, kind, name, sort) in rows {
            conn.execute(
                "INSERT INTO gacha_records
                 (user_id, pool_type, pool_name, resource_id, quality, res_type, name, pull_time, sort_order)
                 VALUES (?1, ?2, '旧池', ?3, ?4, ?5, ?6, ?7, ?8)",
                rusqlite::params![user, pool, rid, quality, kind, name, time, sort],
            )
            .unwrap();
        }
    }

    #[test]
    fn reads_only_matching_player_and_orders_records() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("gacha.db");
        create_legacy_db(&db);
        let pools = read_legacy_db(&db, "10001").unwrap();
        assert_eq!(pools.len(), 2);
        let featured = pools.iter().find(|p| p.pool_type_id == 1).unwrap();
        assert_eq!(featured.records.len(), 2);
        assert_eq!(featured.records[0].pulled_at_raw, "2026-01-01 10:00:00");
        assert_eq!(featured.records[0].resource_id, 21010023);
        assert_eq!(featured.records[1].resource_id, 1211);
        assert_eq!(featured.records[1].quality, 5);
        assert_eq!(featured.records[1].resource_kind, "角色");
        let standard = pools.iter().find(|p| p.pool_type_id == 4).unwrap();
        assert_eq!(standard.records.len(), 1);
        assert!(!pools
            .iter()
            .any(|p| p.records.iter().any(|r| r.resource_id == 1311)));

        let err = read_legacy_db(&db, "missing").unwrap_err();
        assert!(err.contains("没有找到当前账号"));
    }

    #[test]
    fn auto_detects_legacy_db_in_data_dir() {
        let dir = tempfile::tempdir().unwrap();
        create_legacy_db(&dir.path().join("gacha.db"));
        let (kind, _, pools) = load(dir.path(), "10001", None).unwrap();
        assert_eq!(kind, "database");
        assert_eq!(pools.len(), 2);
        let err = load(tempfile::tempdir().unwrap().path(), "10001", None).unwrap_err();
        assert!(err.starts_with(LEGACY_NOT_FOUND));
    }

    #[test]
    fn backs_up_legacy_files_outside_app_data_once() {
        let data_dir = tempfile::tempdir().unwrap();
        let local = tempfile::tempdir().unwrap();
        create_legacy_db(&data_dir.path().join("gacha.db"));
        let data = data_dir.path().join("data");
        fs::create_dir_all(&data).unwrap();
        fs::write(data.join("01_角色活动唤取.json"), "{}").unwrap();
        fs::write(data.join("notes.json"), "{}").unwrap();

        let backup = backup_legacy_data_in(data_dir.path(), local.path()).unwrap();
        assert!(backup.join("gacha.db").is_file());
        assert!(backup.join("data").join("01_角色活动唤取.json").is_file());
        assert!(!backup.join("data").join("notes.json").exists());
        assert!(backup_legacy_data_in(data_dir.path(), local.path()).is_none());
    }

    #[test]
    fn reads_old_project_json_snapshot_folder() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        fs::create_dir_all(&data).unwrap();
        fs::write(
            data.join("01_角色活动唤取.json"),
            r#"{"code":0,"message":"success","data":[
                {"cardPoolType":"角色精准调谐","resourceId":1211,"qualityLevel":5,"resourceType":"角色","name":"达妮娅","count":1,"time":"2026-05-23 03:17:57"},
                {"cardPoolType":"角色精准调谐","resourceId":21010023,"qualityLevel":3,"resourceType":"武器","name":"源能长刃","count":1,"time":"2026-05-23 03:17:48"}
            ]}"#,
        )
        .unwrap();
        fs::write(data.join("readme.txt"), "ignore").unwrap();
        let (kind, _, pools) = load_from_path(dir.path(), "whatever").unwrap();
        assert_eq!(kind, "json");
        assert_eq!(pools.len(), 1);
        assert_eq!(pools[0].pool_type_id, 1);
        assert_eq!(pools[0].records.len(), 2);

        let (kind2, _, pools2) = load_from_path(&data, "whatever").unwrap();
        assert_eq!(kind2, "json");
        assert_eq!(pools2[0].records.len(), 2);
    }

    #[test]
    fn json_snapshot_requires_explicit_confirmation_but_database_does_not() {
        assert_eq!(
            ensure_json_confirmed("json", false, 42).unwrap_err(),
            "legacy_json_unverified::42"
        );
        assert!(ensure_json_confirmed("json", true, 42).is_ok());
        assert!(ensure_json_confirmed("database", false, 42).is_ok());
    }
}
