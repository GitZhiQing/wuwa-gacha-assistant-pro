//! Reads a previous installation's own app-data directory (`wuwa-gacha-assistant.sqlite3`)
//! into the common import preview pipeline. The source is never opened in place: the main
//! database and its WAL are copied to a temporary directory so SQLite can recover the WAL
//! before validation.

use crate::constants::MAX_IMPORT_BYTES;
use crate::db::SCHEMA_VERSION;
use crate::import_export::{
    region_timezone, ParsedGroup, ParsedIdentity, ParsedImport, ParsedRecord, APP_DATA_FORMAT,
    SOURCE_APP_DATA,
};
use crate::normalize::sanitize_raw_json;
use crate::util::normalize_time_text;
use rusqlite::Connection;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

const DB_FILE_NAME: &str = "wuwa-gacha-assistant.sqlite3";
const MAX_RESTORE_ACCOUNTS: usize = 64;
const MAX_RESTORE_RECORDS: usize = 200_000;

struct TempDirGuard(PathBuf);

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn check_file_size(path: &Path, label: &str) -> Result<(), String> {
    let meta = fs::metadata(path).map_err(|_| format!("无法读取{label}。"))?;
    if meta.len() as usize > MAX_IMPORT_BYTES {
        return Err(format!("{label}超过导入大小上限。"));
    }
    Ok(())
}

fn table_exists(conn: &Connection, name: &str) -> bool {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)",
        [name],
        |row| row.get::<_, i64>(0),
    )
    .map(|value| value != 0)
    .unwrap_or(false)
}

/// Reads `accounts` and `pull_records` from an exported app-data folder. `current_data_dir`
/// is the live app-data folder and must never be used as an import source.
pub fn read_app_data_dir(dir: &Path, current_data_dir: &Path) -> Result<ParsedImport, String> {
    if !dir.exists() {
        return Err("所选目录不存在，请重新选择。".into());
    }
    if !dir.is_dir() {
        return Err(
            "请选择解压后的数据文件夹，而不是压缩包或单个文件；如果拿到的是 .zip，请先解压再选择解压后的目录。"
                .into(),
        );
    }
    if let (Ok(selected), Ok(current)) = (fs::canonicalize(dir), fs::canonicalize(current_data_dir))
    {
        if selected == current {
            return Err(
                "不能导入当前正在使用的应用数据目录；请选择从旧设备或旧版本导出的数据目录。".into(),
            );
        }
    }

    let source_db = dir.join(DB_FILE_NAME);
    if !source_db.is_file() {
        return Err(
            "目录中没有找到 wuwa-gacha-assistant.sqlite3。请确认已把压缩包完整解压，并选择旧版应用的数据目录（通常位于 %APPDATA%\\com.wuwa.gacha-assistant）。"
                .into(),
        );
    }
    check_file_size(&source_db, "旧数据数据库")?;
    let source_wal = dir.join(format!("{DB_FILE_NAME}-wal"));
    let has_wal = source_wal.is_file();
    if has_wal {
        check_file_size(&source_wal, "旧数据数据库 WAL 文件")?;
    }

    let temp_dir = std::env::temp_dir().join(format!("wuwa-app-restore-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&temp_dir).map_err(|_| "无法创建临时目录，请检查磁盘空间。".to_string())?;
    let _temp_guard = TempDirGuard(temp_dir.clone());
    let temp_db = temp_dir.join(DB_FILE_NAME);
    fs::copy(&source_db, &temp_db)
        .map_err(|_| "无法读取旧数据数据库，请确认文件未被占用后重试。".to_string())?;
    if has_wal {
        fs::copy(&source_wal, temp_dir.join(format!("{DB_FILE_NAME}-wal")))
            .map_err(|_| "无法读取旧数据 WAL 文件，请先退出旧应用后重试。".to_string())?;
    }

    let conn = Connection::open(&temp_db).map_err(|_| {
        "无法打开旧数据数据库，文件可能被占用或损坏；请先退出旧应用后重试。".to_string()
    })?;

    let integrity: String = conn
        .query_row("PRAGMA integrity_check", [], |row| row.get(0))
        .map_err(|_| "旧数据数据库校验失败，文件可能损坏或仍在写入。".to_string())?;
    if integrity != "ok" {
        return Err(
            "旧数据数据库校验失败，文件可能损坏或仍在写入；请先退出旧应用后重新复制再试。".into(),
        );
    }

    let has_accounts = table_exists(&conn, "accounts");
    let has_records = table_exists(&conn, "pull_records");
    if !has_accounts || !has_records {
        if !has_wal {
            return Err(
                "旧数据的主数据库里没有表结构，数据可能保存在同目录的 wuwa-gacha-assistant.sqlite3-wal 中。请退出旧应用后把 .sqlite3 和 .sqlite3-wal 一起复制再试。"
                    .into(),
            );
        }
        return Err(
            "旧数据数据库不完整（缺少 accounts 或 pull_records 表），请确认选择的是本应用数据目录并先退出旧应用。"
                .into(),
        );
    }

    let version: i64 = conn
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|_| "无法读取旧数据版本。".to_string())?;
    if version > SCHEMA_VERSION {
        return Err("旧数据来自更新版本的应用，请先升级当前应用后再导入。".into());
    }
    if version < SCHEMA_VERSION {
        return Err("旧数据版本过旧，暂不支持直接导入。".into());
    }

    let mut account_stmt = conn
        .prepare(
            "SELECT id, player_id, server_id, region, timezone, label, created_at, last_full_sync_at
             FROM accounts ORDER BY rowid",
        )
        .map_err(|_| "读取旧数据账号失败。".to_string())?;
    let account_rows = account_stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, Option<String>>(6)?,
                row.get::<_, Option<String>>(7)?,
            ))
        })
        .map_err(|_| "读取旧数据账号失败。".to_string())?;

    let mut groups = Vec::new();
    let mut group_by_account_id: HashMap<String, usize> = HashMap::new();
    for row in account_rows {
        let (id, player_id, server_id, region, timezone, label, created_at, last_full_sync_at) =
            row.map_err(|_| "读取旧数据账号失败。".to_string())?;
        let player_id = player_id.trim();
        let server_id = server_id.trim();
        if id.trim().is_empty()
            || player_id.is_empty()
            || server_id.is_empty()
            || player_id.len() > 128
            || server_id.len() > 128
        {
            return Err("旧数据中存在无效的账号标识。".into());
        }
        let Some((region_norm, default_tz)) = region_timezone(region.trim()) else {
            return Err("旧数据中存在无法识别的服务器区域。".into());
        };
        if groups.len() >= MAX_RESTORE_ACCOUNTS {
            return Err("旧数据中的账号数量超过导入上限。".into());
        }
        let timezone = timezone
            .trim()
            .parse::<chrono_tz::Tz>()
            .map(|_| timezone.trim().to_string())
            .unwrap_or_else(|_| default_tz.to_string());
        let label = {
            let trimmed = label.trim();
            let text = if trimmed.is_empty() {
                "导入账号"
            } else {
                trimmed
            };
            text.chars().take(60).collect::<String>()
        };
        let idx = groups.len();
        group_by_account_id.insert(id, idx);
        groups.push(ParsedGroup {
            identity: Some(ParsedIdentity {
                player_id: player_id.to_string(),
                server_id: server_id.to_string(),
            }),
            region: Some(region_norm.to_string()),
            timezone: Some(timezone),
            label,
            created_at,
            last_full_sync_at,
        });
    }
    if groups.is_empty() {
        return Err("旧数据目录里没有可导入的账号。".into());
    }

    let mut record_stmt = conn
        .prepare(
            "SELECT account_id, pool_type_id, resource_id, quality, resource_kind, units,
                    pulled_at_raw, api_name, raw_json
             FROM pull_records ORDER BY id",
        )
        .map_err(|_| "读取旧数据记录失败。".to_string())?;
    let record_rows = record_stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, i64>(5)?,
                row.get::<_, String>(6)?,
                row.get::<_, String>(7)?,
                row.get::<_, String>(8)?,
            ))
        })
        .map_err(|_| "读取旧数据记录失败。".to_string())?;

    let mut records = Vec::new();
    let mut invalid_records = 0usize;
    for row in record_rows {
        let (
            account_id,
            pool_type_id,
            resource_id,
            quality,
            resource_kind,
            units,
            pulled_at_raw,
            api_name,
            raw_json,
        ) = row.map_err(|_| "读取旧数据记录失败。".to_string())?;
        let Some(&group_index) = group_by_account_id.get(&account_id) else {
            invalid_records += 1;
            continue;
        };
        let parsed = (|| -> Option<ParsedRecord> {
            let pool_type_id = u32::try_from(pool_type_id).ok()?;
            if pool_type_id == 0 || pool_type_id > 100_000 {
                return None;
            }
            let quality = u32::try_from(quality).ok()?;
            if !(1..=5).contains(&quality) {
                return None;
            }
            let units = u32::try_from(units).ok()?;
            if !(1..=1000).contains(&units) {
                return None;
            }
            let resource_kind = resource_kind.trim();
            if resource_kind.is_empty() || resource_kind.len() > 64 {
                return None;
            }
            let pulled_at_raw = normalize_time_text(&pulled_at_raw)?;
            let api_name = api_name.chars().take(200).collect::<String>();
            let raw_value = serde_json::from_str::<serde_json::Value>(&raw_json).ok();
            Some(ParsedRecord {
                group_index,
                pool_type_id,
                resource_id: resource_id.max(0),
                quality,
                resource_kind: resource_kind.to_string(),
                units,
                pulled_at_raw,
                api_name,
                raw_json: sanitize_raw_json(raw_value.as_ref()),
                source: SOURCE_APP_DATA.to_string(),
            })
        })();
        match parsed {
            Some(record) => {
                if records.len() >= MAX_RESTORE_RECORDS {
                    return Err("旧数据记录数量超过导入上限。".into());
                }
                records.push(record);
            }
            None => invalid_records += 1,
        }
    }
    if records.is_empty() {
        return Err("旧数据目录里没有可导入的抽卡记录。".into());
    }
    drop(record_stmt);
    drop(account_stmt);
    drop(conn);

    let mut notes = vec![
        "已识别本应用旧数据目录；只导入账号与抽卡记录，不同步设置、卡池缓存或云窗口数据。"
            .to_string(),
    ];
    if invalid_records > 0 {
        notes.push(format!("有 {invalid_records} 条记录字段不完整，已跳过。"));
    }

    Ok(ParsedImport {
        format: APP_DATA_FORMAT.to_string(),
        groups,
        records,
        invalid_records,
        notes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::params;

    fn create_schema(conn: &Connection, version: i64) {
        conn.execute_batch(
            "CREATE TABLE accounts (
                id TEXT PRIMARY KEY,
                player_id TEXT NOT NULL,
                server_id TEXT NOT NULL,
                region TEXT NOT NULL,
                timezone TEXT NOT NULL,
                label TEXT NOT NULL,
                created_at TEXT NOT NULL,
                last_full_sync_at TEXT
            );
            CREATE TABLE pull_records (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                account_id TEXT NOT NULL,
                pool_type_id INTEGER NOT NULL,
                resource_id INTEGER NOT NULL,
                quality INTEGER NOT NULL,
                resource_kind TEXT NOT NULL,
                units INTEGER NOT NULL,
                pulled_at_raw TEXT NOT NULL,
                pulled_at_utc TEXT,
                snapshot_index INTEGER NOT NULL,
                occurrence INTEGER NOT NULL,
                fingerprint TEXT NOT NULL UNIQUE,
                api_name TEXT NOT NULL,
                raw_json TEXT NOT NULL,
                first_seen_at TEXT NOT NULL,
                source TEXT NOT NULL DEFAULT 'official'
            );",
        )
        .unwrap();
        conn.pragma_update(None, "user_version", version).unwrap();
    }

    fn seed(conn: &Connection) {
        conn.execute(
            "INSERT INTO accounts
             (id, player_id, server_id, region, timezone, label, created_at, last_full_sync_at)
             VALUES (?1, ?2, ?3, 'cn', 'Asia/Shanghai', '国服账号', '2026-12-26T14:17:17Z', '2026-12-26T14:17:31Z')",
            params!["acc-1", "125549554", "76402e5b20be2c39f095a152"],
        )
        .unwrap();
        for (idx, name, time) in [
            (0, "角色甲", "2026-12-25 06:40:23"),
            (1, "武器乙", "2026-12-24 10:00:00"),
        ] {
            conn.execute(
                "INSERT INTO pull_records
                 (account_id, pool_type_id, resource_id, quality, resource_kind, units, pulled_at_raw,
                  pulled_at_utc, snapshot_index, occurrence, fingerprint, api_name, raw_json, first_seen_at, source)
                 VALUES ('acc-1', 1, ?1, 5, '角色', 1, ?2, NULL, ?3, 0, ?4, ?5, '{\"secret\":\"keep\"}', '2026-12-26T14:17:31Z', 'official')",
                params![1211 + idx, time, idx, format!("fp-{idx}"), name],
            )
            .unwrap();
        }
    }

    fn copy_db_and_wal(live_dir: &Path, export_dir: &Path, include_wal: bool) {
        fs::create_dir_all(export_dir).unwrap();
        fs::copy(live_dir.join(DB_FILE_NAME), export_dir.join(DB_FILE_NAME)).unwrap();
        if include_wal {
            fs::copy(
                live_dir.join(format!("{DB_FILE_NAME}-wal")),
                export_dir.join(format!("{DB_FILE_NAME}-wal")),
            )
            .unwrap();
        }
    }

    #[test]
    fn restores_records_from_main_db_plus_wal_without_shm() {
        let live = tempfile::tempdir().unwrap();
        let current = tempfile::tempdir().unwrap();
        let export = tempfile::tempdir().unwrap();
        let live_db = live.path().join(DB_FILE_NAME);
        let conn = Connection::open(&live_db).unwrap();
        conn.pragma_update(None, "journal_mode", "WAL").unwrap();
        conn.pragma_update(None, "wal_autocheckpoint", 0).unwrap();
        create_schema(&conn, SCHEMA_VERSION);
        seed(&conn);
        copy_db_and_wal(live.path(), export.path(), true);
        drop(conn);

        let parsed = read_app_data_dir(export.path(), current.path()).unwrap();
        assert_eq!(parsed.format, APP_DATA_FORMAT);
        assert_eq!(parsed.groups.len(), 1);
        let identity = parsed.groups[0].identity.as_ref().unwrap();
        assert_eq!(identity.player_id, "125549554");
        assert_eq!(parsed.records.len(), 2);
        assert_eq!(parsed.invalid_records, 0);
        assert!(parsed.records.iter().all(|r| r.source == SOURCE_APP_DATA));
        assert_eq!(parsed.records[0].pulled_at_raw, "2026-12-25 06:40:23");
        assert_eq!(parsed.groups[0].region.as_deref(), Some("cn"));
    }

    #[test]
    fn empty_main_without_wal_reports_missing_wal() {
        let live = tempfile::tempdir().unwrap();
        let current = tempfile::tempdir().unwrap();
        let export = tempfile::tempdir().unwrap();
        let conn = Connection::open(live.path().join(DB_FILE_NAME)).unwrap();
        conn.pragma_update(None, "journal_mode", "WAL").unwrap();
        conn.pragma_update(None, "wal_autocheckpoint", 0).unwrap();
        create_schema(&conn, SCHEMA_VERSION);
        seed(&conn);
        copy_db_and_wal(live.path(), export.path(), false);
        drop(conn);

        let err = read_app_data_dir(export.path(), current.path()).unwrap_err();
        assert!(err.contains("sqlite3-wal"), "{err}");
    }

    #[test]
    fn rejects_newer_schema_corrupt_files_and_self_import() {
        let current = tempfile::tempdir().unwrap();
        let export = tempfile::tempdir().unwrap();
        let conn = Connection::open(export.path().join(DB_FILE_NAME)).unwrap();
        create_schema(&conn, SCHEMA_VERSION + 1);
        drop(conn);
        let err = read_app_data_dir(export.path(), current.path()).unwrap_err();
        assert!(err.contains("更新版本"), "{err}");

        let corrupt = tempfile::tempdir().unwrap();
        fs::write(corrupt.path().join(DB_FILE_NAME), b"not a sqlite database").unwrap();
        let err = read_app_data_dir(corrupt.path(), current.path()).unwrap_err();
        assert!(err.contains("损坏") || err.contains("校验失败"), "{err}");

        let self_dir = tempfile::tempdir().unwrap();
        let conn = Connection::open(self_dir.path().join(DB_FILE_NAME)).unwrap();
        create_schema(&conn, SCHEMA_VERSION);
        seed(&conn);
        drop(conn);
        let err = read_app_data_dir(self_dir.path(), self_dir.path()).unwrap_err();
        assert!(err.contains("当前正在使用"), "{err}");
    }

    #[test]
    fn explains_zip_and_wrong_directory() {
        let current = tempfile::tempdir().unwrap();
        let export = tempfile::tempdir().unwrap();
        fs::create_dir(export.path().join("cloud")).unwrap();
        let err = read_app_data_dir(export.path(), current.path()).unwrap_err();
        assert!(err.contains("wuwa-gacha-assistant.sqlite3"), "{err}");

        let zip = tempfile::NamedTempFile::new().unwrap();
        let err = read_app_data_dir(zip.path(), current.path()).unwrap_err();
        assert!(err.contains("先解压"), "{err}");
    }
}
