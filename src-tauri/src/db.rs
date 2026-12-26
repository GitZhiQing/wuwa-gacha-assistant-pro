//! SQLite persistence. Pull facts are append-only; assignments are a derived cache.

use crate::diag::now_utc_rfc3339;
use crate::merge::{make_fingerprint, MergeOutcome};
use crate::model::{Account, BannerAssignment, PullRecord};
use crate::normalize::NormalizedRecord;
use parking_lot::Mutex;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;

pub(crate) const SCHEMA_VERSION: i64 = 1;

pub struct Database {
    conn: Mutex<Connection>,
}

pub type RecentSyncRun = (i64, String, String, Option<String>);

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CatalogStateRow {
    pub sequence: u64,
    pub catalog_version: String,
    pub schema_version: u32,
    pub sha256: String,
    pub signature_key_id: String,
    pub installed_at: String,
    pub source: String,
    pub degraded: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AssetStateRow {
    pub pack_id: String,
    pub scope: String,
    pub sequence: u64,
    pub manifest_sha256: String,
    pub installed_at: String,
    pub bytes: i64,
    pub coverage_json: String,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self, rusqlite::Error> {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let conn = Connection::open(path)?;
        let _ = conn.pragma_update(None, "journal_mode", "WAL");
        Self::from_conn(conn)
    }

    pub fn open_in_memory() -> Result<Self, rusqlite::Error> {
        Self::from_conn(Connection::open_in_memory()?)
    }

    /// Writes a consistent snapshot of the live database (including WAL content)
    /// into a brand-new file, for data-directory migration.
    pub fn backup_to(&self, dest: &Path) -> Result<(), String> {
        if dest.exists() {
            return Err("目标数据库文件已存在。".into());
        }
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent).map_err(|_| "无法创建目标目录。".to_string())?;
        }
        let dest_str = dest.to_str().ok_or_else(|| "目标路径无效。".to_string())?;
        {
            let conn = self.conn.lock();
            conn.execute("VACUUM INTO ?1", [dest_str])
                .map_err(|_| "无法备份数据库。".to_string())?;
        }
        let conn = Connection::open(dest).map_err(|_| "无法校验迁移后的数据库。".to_string())?;
        let integrity: String = conn
            .query_row("PRAGMA integrity_check", [], |row| row.get(0))
            .map_err(|_| "无法校验迁移后的数据库。".to_string())?;
        if integrity != "ok" {
            return Err("迁移后的数据库校验失败。".into());
        }
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(|_| "无法校验迁移后的数据库。".to_string())?;
        if version != SCHEMA_VERSION {
            conn.pragma_update(None, "user_version", SCHEMA_VERSION)
                .map_err(|_| "无法更新迁移后的数据库版本。".to_string())?;
        }
        Ok(())
    }

    fn from_conn(mut conn: Connection) -> Result<Self, rusqlite::Error> {
        conn.pragma_update(None, "foreign_keys", "ON")?;
        migrate(&mut conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    // ---------- accounts ----------

    fn row_to_account(row: &rusqlite::Row<'_>) -> rusqlite::Result<Account> {
        Ok(Account {
            id: row.get(0)?,
            player_id: row.get(1)?,
            server_id: row.get(2)?,
            region: row.get(3)?,
            timezone: row.get(4)?,
            label: row.get(5)?,
            created_at: row.get(6)?,
            last_full_sync_at: row.get(7)?,
        })
    }

    pub fn list_accounts(&self) -> Result<Vec<Account>, rusqlite::Error> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, player_id, server_id, region, timezone, label, created_at, last_full_sync_at
             FROM accounts ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map([], Self::row_to_account)?;
        rows.collect()
    }

    pub fn get_account(&self, id: &str) -> Result<Option<Account>, rusqlite::Error> {
        let conn = self.conn.lock();
        conn.query_row(
            "SELECT id, player_id, server_id, region, timezone, label, created_at, last_full_sync_at
             FROM accounts WHERE id = ?1",
            params![id],
            Self::row_to_account,
        )
        .optional()
    }

    pub fn find_account(
        &self,
        player_id: &str,
        server_id: &str,
    ) -> Result<Option<Account>, rusqlite::Error> {
        let conn = self.conn.lock();
        conn.query_row(
            "SELECT id, player_id, server_id, region, timezone, label, created_at, last_full_sync_at
             FROM accounts WHERE player_id = ?1 AND server_id = ?2",
            params![player_id, server_id],
            Self::row_to_account,
        )
        .optional()
    }

    pub fn create_account(
        &self,
        player_id: &str,
        server_id: &str,
        region: &str,
        timezone: &str,
        label: &str,
    ) -> Result<Account, rusqlite::Error> {
        if let Some(existing) = self.find_account(player_id, server_id)? {
            return Ok(existing);
        }
        let id = uuid::Uuid::new_v4().to_string();
        let created = now_utc_rfc3339();
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO accounts (id, player_id, server_id, region, timezone, label, created_at, last_full_sync_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL)",
            params![id, player_id, server_id, region, timezone, label, created],
        )?;
        Ok(Account {
            id,
            player_id: player_id.to_string(),
            server_id: server_id.to_string(),
            region: region.to_string(),
            timezone: timezone.to_string(),
            label: label.to_string(),
            created_at: created,
            last_full_sync_at: None,
        })
    }

    pub fn update_account_label(&self, id: &str, label: &str) -> Result<(), rusqlite::Error> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE accounts SET label = ?2 WHERE id = ?1",
            params![id, label],
        )?;
        Ok(())
    }

    pub fn update_account_region_timezone(
        &self,
        id: &str,
        region: &str,
        timezone: &str,
    ) -> Result<(), rusqlite::Error> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE accounts SET region = ?2, timezone = ?3 WHERE id = ?1",
            params![id, region, timezone],
        )?;
        Ok(())
    }

    pub fn set_last_full_sync(&self, id: &str, at: &str) -> Result<(), rusqlite::Error> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE accounts SET last_full_sync_at = ?2 WHERE id = ?1",
            params![id, at],
        )?;
        Ok(())
    }

    pub fn delete_account(&self, id: &str) -> Result<bool, rusqlite::Error> {
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        tx.execute(
            "DELETE FROM banner_assignments WHERE pull_record_id IN (SELECT id FROM pull_records WHERE account_id = ?1)",
            params![id],
        )?;
        tx.execute(
            "DELETE FROM pull_records WHERE account_id = ?1",
            params![id],
        )?;
        tx.execute("DELETE FROM sync_runs WHERE account_id = ?1", params![id])?;
        let deleted = tx.execute("DELETE FROM accounts WHERE id = ?1", params![id])?;
        tx.commit()?;
        Ok(deleted > 0)
    }

    // ---------- pull records & merge ----------

    fn row_to_record(row: &rusqlite::Row<'_>) -> rusqlite::Result<PullRecord> {
        Ok(PullRecord {
            id: row.get(0)?,
            account_id: row.get(1)?,
            pool_type_id: row.get(2)?,
            resource_id: row.get(3)?,
            quality: row.get(4)?,
            resource_kind: row.get(5)?,
            units: row.get(6)?,
            pulled_at_raw: row.get(7)?,
            pulled_at_utc: row.get(8)?,
            snapshot_index: row.get(9)?,
            occurrence: row.get(10)?,
            fingerprint: row.get(11)?,
            api_name: row.get(12)?,
            raw_json: row.get(13)?,
            first_seen_at: row.get(14)?,
            source: row.get(15)?,
        })
    }

    pub fn list_records(&self, account_id: &str) -> Result<Vec<PullRecord>, rusqlite::Error> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, account_id, pool_type_id, resource_id, quality, resource_kind, units,
                    pulled_at_raw, pulled_at_utc, snapshot_index, occurrence, fingerprint,
                    api_name, raw_json, first_seen_at, source
             FROM pull_records WHERE account_id = ?1 ORDER BY id ASC",
        )?;
        let rows = stmt.query_map(params![account_id], Self::row_to_record)?;
        rows.collect()
    }

    /// Idempotent snapshot merge: for each K keep max(existing multiplicity, new
    /// multiplicity) and insert only missing occurrences; never deletes or reorders facts.
    pub fn merge_pool_snapshot(
        &self,
        account_id: &str,
        pool_type_id: u32,
        records: &[NormalizedRecord],
        source: &str,
        seen_at: &str,
    ) -> Result<MergeOutcome, rusqlite::Error> {
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        let mut existing: HashMap<(String, i64, u32), u32> = HashMap::new();
        {
            let mut stmt = tx.prepare(
                "SELECT pulled_at_raw, resource_id, units, MAX(occurrence)
                 FROM pull_records WHERE account_id = ?1 AND pool_type_id = ?2
                 GROUP BY pulled_at_raw, resource_id, units",
            )?;
            let rows = stmt.query_map(params![account_id, pool_type_id], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, u32>(2)?,
                    row.get::<_, u32>(3)?,
                ))
            })?;
            for row in rows {
                let (raw, rid, units, max_occ) = row?;
                existing.insert((raw, rid, units), max_occ + 1);
            }
        }

        let mut counters: HashMap<(String, i64, u32), u32> = HashMap::new();
        let mut outcome = MergeOutcome {
            total_in_snapshot: records.len(),
            inserted: 0,
            skipped: 0,
        };
        {
            let mut insert = tx.prepare(
                "INSERT OR IGNORE INTO pull_records
                 (account_id, pool_type_id, resource_id, quality, resource_kind, units,
                  pulled_at_raw, pulled_at_utc, snapshot_index, occurrence, fingerprint,
                  api_name, raw_json, first_seen_at, source)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            )?;
            for (idx, rec) in records.iter().enumerate() {
                let key = (rec.pulled_at_raw.clone(), rec.resource_id, rec.units);
                let occ = {
                    let c = counters.entry(key.clone()).or_insert(0);
                    let v = *c;
                    *c += 1;
                    v
                };
                let existing_count = existing.get(&key).copied().unwrap_or(0);
                if occ < existing_count {
                    outcome.skipped += 1;
                    continue;
                }
                let fp = make_fingerprint(
                    account_id,
                    pool_type_id,
                    &rec.pulled_at_raw,
                    rec.resource_id,
                    rec.units,
                    occ,
                );
                let changed = insert.execute(params![
                    account_id,
                    pool_type_id,
                    rec.resource_id,
                    rec.quality,
                    rec.resource_kind,
                    rec.units,
                    rec.pulled_at_raw,
                    idx as i64,
                    occ,
                    fp,
                    rec.api_name,
                    rec.raw_json,
                    seen_at,
                    source,
                ])?;
                if changed > 0 {
                    outcome.inserted += 1;
                } else {
                    outcome.skipped += 1;
                }
            }
        }
        tx.commit()?;
        Ok(outcome)
    }

    pub fn count_records(&self, account_id: &str) -> Result<i64, rusqlite::Error> {
        let conn = self.conn.lock();
        conn.query_row(
            "SELECT COUNT(*) FROM pull_records WHERE account_id = ?1",
            params![account_id],
            |row| row.get(0),
        )
    }

    // ---------- derived attribution cache ----------

    pub fn update_pulled_at_utc(
        &self,
        account_id: &str,
        updates: &[(i64, Option<String>)],
    ) -> Result<(), rusqlite::Error> {
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        {
            let mut stmt = tx.prepare(
                "UPDATE pull_records SET pulled_at_utc = ?2 WHERE id = ?1 AND account_id = ?3",
            )?;
            for (id, utc) in updates {
                stmt.execute(params![id, utc, account_id])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn replace_assignments(
        &self,
        account_id: &str,
        assignments: &[BannerAssignment],
    ) -> Result<(), rusqlite::Error> {
        let mut conn = self.conn.lock();
        let tx = conn.transaction()?;
        tx.execute(
            "DELETE FROM banner_assignments WHERE pull_record_id IN (SELECT id FROM pull_records WHERE account_id = ?1)",
            params![account_id],
        )?;
        {
            let mut stmt = tx.prepare(
                "INSERT OR REPLACE INTO banner_assignments
                 (pull_record_id, banner_id, status, catalog_sequence, reason)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
            )?;
            for a in assignments {
                stmt.execute(params![
                    a.pull_record_id,
                    a.banner_id,
                    a.status.as_str(),
                    a.catalog_sequence as i64,
                    a.reason,
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn list_assignments(
        &self,
        account_id: &str,
    ) -> Result<Vec<BannerAssignment>, rusqlite::Error> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT ba.pull_record_id, ba.banner_id, ba.status, ba.catalog_sequence, ba.reason
             FROM banner_assignments ba
             JOIN pull_records pr ON pr.id = ba.pull_record_id
             WHERE pr.account_id = ?1
             ORDER BY ba.pull_record_id",
        )?;
        let rows = stmt.query_map(params![account_id], |row| {
            let status: String = row.get(2)?;
            Ok(BannerAssignment {
                pull_record_id: row.get(0)?,
                banner_id: row.get(1)?,
                status: crate::model::AssignmentStatus::parse(&status),
                catalog_sequence: row.get::<_, i64>(3)? as u64,
                reason: row.get(4)?,
            })
        })?;
        rows.collect()
    }

    // ---------- sync runs ----------

    pub fn start_sync_run(
        &self,
        account_id: &str,
        provider: &str,
        catalog_sequence: u64,
        app_version: &str,
    ) -> Result<i64, rusqlite::Error> {
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO sync_runs (account_id, provider, started_at, result, pool_results_json, catalog_sequence, app_version)
             VALUES (?1, ?2, ?3, 'running', '[]', ?4, ?5)",
            params![account_id, provider, now_utc_rfc3339(), catalog_sequence as i64, app_version],
        )?;
        Ok(conn.last_insert_rowid())
    }

    pub fn finish_sync_run(
        &self,
        id: i64,
        result: &str,
        pool_results_json: &str,
        error_class: Option<&str>,
        error_detail_redacted: Option<&str>,
    ) -> Result<(), rusqlite::Error> {
        let conn = self.conn.lock();
        conn.execute(
            "UPDATE sync_runs SET finished_at = ?2, result = ?3, pool_results_json = ?4,
                    error_class = ?5, error_detail_redacted = ?6 WHERE id = ?1",
            params![
                id,
                now_utc_rfc3339(),
                result,
                pool_results_json,
                error_class,
                error_detail_redacted
            ],
        )?;
        Ok(())
    }

    pub fn cleanup_sync_runs(&self, cutoff_rfc3339: &str) -> Result<usize, rusqlite::Error> {
        let conn = self.conn.lock();
        conn.execute(
            "DELETE FROM sync_runs WHERE started_at < ?1",
            params![cutoff_rfc3339],
        )
    }

    pub fn recent_sync_runs(
        &self,
        account_id: &str,
        limit: u32,
    ) -> Result<Vec<RecentSyncRun>, rusqlite::Error> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, provider, result, started_at FROM sync_runs WHERE account_id = ?1 ORDER BY id DESC LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![account_id, limit], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })?;
        rows.collect()
    }

    // ---------- catalog / asset state ----------

    pub fn save_catalog_state(&self, s: &CatalogStateRow) -> Result<(), rusqlite::Error> {
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO catalog_state (id, sequence, catalog_version, schema_version, sha256,
                signature_key_id, installed_at, source, degraded)
             VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET
                sequence = excluded.sequence, catalog_version = excluded.catalog_version,
                schema_version = excluded.schema_version, sha256 = excluded.sha256,
                signature_key_id = excluded.signature_key_id, installed_at = excluded.installed_at,
                source = excluded.source, degraded = excluded.degraded",
            params![
                s.sequence as i64,
                s.catalog_version,
                s.schema_version as i64,
                s.sha256,
                s.signature_key_id,
                s.installed_at,
                s.source,
                s.degraded as i64
            ],
        )?;
        Ok(())
    }

    pub fn get_catalog_state(&self) -> Result<Option<CatalogStateRow>, rusqlite::Error> {
        let conn = self.conn.lock();
        conn.query_row(
            "SELECT sequence, catalog_version, schema_version, sha256, signature_key_id, installed_at, source, degraded
             FROM catalog_state WHERE id = 1",
            [],
            |row| {
                Ok(CatalogStateRow {
                    sequence: row.get::<_, i64>(0)? as u64,
                    catalog_version: row.get(1)?,
                    schema_version: row.get::<_, i64>(2)? as u32,
                    sha256: row.get(3)?,
                    signature_key_id: row.get(4)?,
                    installed_at: row.get(5)?,
                    source: row.get(6)?,
                    degraded: row.get::<_, i64>(7)? != 0,
                })
            },
        )
        .optional()
    }

    pub fn save_asset_state(&self, s: &AssetStateRow) -> Result<(), rusqlite::Error> {
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO asset_state (id, pack_id, scope, sequence, manifest_sha256, installed_at, bytes, coverage_json)
             VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET
                pack_id = excluded.pack_id, scope = excluded.scope, sequence = excluded.sequence,
                manifest_sha256 = excluded.manifest_sha256, installed_at = excluded.installed_at,
                bytes = excluded.bytes, coverage_json = excluded.coverage_json",
            params![
                s.pack_id,
                s.scope,
                s.sequence as i64,
                s.manifest_sha256,
                s.installed_at,
                s.bytes,
                s.coverage_json
            ],
        )?;
        Ok(())
    }

    pub fn get_asset_state(&self) -> Result<Option<AssetStateRow>, rusqlite::Error> {
        let conn = self.conn.lock();
        conn.query_row(
            "SELECT pack_id, scope, sequence, manifest_sha256, installed_at, bytes, coverage_json
             FROM asset_state WHERE id = 1",
            [],
            |row| {
                Ok(AssetStateRow {
                    pack_id: row.get(0)?,
                    scope: row.get(1)?,
                    sequence: row.get::<_, i64>(2)? as u64,
                    manifest_sha256: row.get(3)?,
                    installed_at: row.get(4)?,
                    bytes: row.get(5)?,
                    coverage_json: row.get(6)?,
                })
            },
        )
        .optional()
    }

    pub fn clear_asset_state(&self) -> Result<(), rusqlite::Error> {
        let conn = self.conn.lock();
        conn.execute("DELETE FROM asset_state WHERE id = 1", [])?;
        Ok(())
    }

    // ---------- settings ----------

    pub fn get_setting(&self, key: &str) -> Result<Option<String>, rusqlite::Error> {
        let conn = self.conn.lock();
        conn.query_row(
            "SELECT value FROM settings WHERE key = ?1",
            params![key],
            |row| row.get(0),
        )
        .optional()
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), rusqlite::Error> {
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn all_settings(&self) -> Result<HashMap<String, String>, rusqlite::Error> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare("SELECT key, value FROM settings")?;
        let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        let mut out = HashMap::new();
        for r in rows {
            let (k, v) = r?;
            out.insert(k, v);
        }
        Ok(out)
    }

    pub fn debug_dump_for_tests(&self) -> Result<String, rusqlite::Error> {
        // Only used by security regression tests to assert token non-persistence.
        let conn = self.conn.lock();
        let mut out = String::new();
        for table in [
            "accounts",
            "pull_records",
            "banner_assignments",
            "sync_runs",
            "catalog_state",
            "asset_state",
            "settings",
        ] {
            let mut stmt = conn.prepare(&format!("SELECT * FROM {table}"))?;
            let cols = stmt.column_count();
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                for i in 0..cols {
                    if let Ok(v) = row.get::<_, String>(i) {
                        out.push_str(&v);
                        out.push('|');
                    } else if let Ok(v) = row.get::<_, i64>(i) {
                        out.push_str(&v.to_string());
                        out.push('|');
                    }
                }
                out.push('\n');
            }
        }
        Ok(out)
    }
}

fn migrate(conn: &mut Connection) -> Result<(), rusqlite::Error> {
    let current: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if current >= SCHEMA_VERSION {
        return Ok(());
    }
    let tx = conn.transaction()?;
    tx.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS accounts (
            id TEXT PRIMARY KEY,
            player_id TEXT NOT NULL,
            server_id TEXT NOT NULL,
            region TEXT NOT NULL,
            timezone TEXT NOT NULL,
            label TEXT NOT NULL,
            created_at TEXT NOT NULL,
            last_full_sync_at TEXT,
            UNIQUE(player_id, server_id)
        );
        CREATE TABLE IF NOT EXISTS pull_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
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
        );
        CREATE INDEX IF NOT EXISTS idx_pull_account_pool ON pull_records(account_id, pool_type_id);
        CREATE TABLE IF NOT EXISTS banner_assignments (
            pull_record_id INTEGER PRIMARY KEY REFERENCES pull_records(id) ON DELETE CASCADE,
            banner_id TEXT,
            status TEXT NOT NULL,
            catalog_sequence INTEGER NOT NULL,
            reason TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_assign_banner ON banner_assignments(banner_id);
        CREATE TABLE IF NOT EXISTS sync_runs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
            provider TEXT NOT NULL,
            started_at TEXT NOT NULL,
            finished_at TEXT,
            result TEXT NOT NULL,
            pool_results_json TEXT NOT NULL DEFAULT '[]',
            error_class TEXT,
            error_detail_redacted TEXT,
            catalog_sequence INTEGER NOT NULL,
            app_version TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_sync_account_started ON sync_runs(account_id, started_at);
        CREATE TABLE IF NOT EXISTS catalog_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            sequence INTEGER NOT NULL,
            catalog_version TEXT NOT NULL,
            schema_version INTEGER NOT NULL,
            sha256 TEXT NOT NULL,
            signature_key_id TEXT NOT NULL,
            installed_at TEXT NOT NULL,
            source TEXT NOT NULL,
            degraded INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS asset_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            pack_id TEXT NOT NULL,
            scope TEXT NOT NULL,
            sequence INTEGER NOT NULL,
            manifest_sha256 TEXT NOT NULL,
            installed_at TEXT NOT NULL,
            bytes INTEGER NOT NULL,
            coverage_json TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        "#,
    )?;
    tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn norm(
        resource_id: i64,
        quality: u32,
        time: &str,
        name: &str,
        count: u32,
    ) -> NormalizedRecord {
        NormalizedRecord {
            resource_id,
            quality,
            resource_kind: "角色".into(),
            units: count,
            pulled_at_raw: time.into(),
            api_name: name.into(),
            raw_json: format!(r#"{{"resourceId":{resource_id},"name":"{name}"}}"#),
        }
    }

    #[test]
    fn snapshot_merge_is_idempotent_and_insert_only() {
        let db = Database::open_in_memory().unwrap();
        let acc = db
            .create_account("p1", "s1", "cn", "Asia/Shanghai", "账号")
            .unwrap();
        let snap = vec![
            norm(100, 3, "2026-01-15 10:00:00", "a", 1),
            norm(100, 3, "2026-01-15 10:00:00", "a", 1),
            norm(900, 5, "2026-01-15 10:00:00", "up", 1),
        ];
        let first = db
            .merge_pool_snapshot(&acc.id, 1, &snap, "official", "2026-01-15T02:00:01Z")
            .unwrap();
        assert_eq!(first.inserted, 3);
        assert_eq!(first.skipped, 0);

        let second = db
            .merge_pool_snapshot(&acc.id, 1, &snap, "official", "2026-01-15T02:00:02Z")
            .unwrap();
        assert_eq!(second.inserted, 0);
        assert_eq!(second.skipped, 3);

        // Window shrinks: nothing is deleted.
        let smaller = db
            .merge_pool_snapshot(&acc.id, 1, &snap[2..], "official", "2026-01-16T00:00:00Z")
            .unwrap();
        assert_eq!(smaller.inserted, 0);
        assert_eq!(db.count_records(&acc.id).unwrap(), 3);

        // Snapshot grows multiplicity for the same K: only missing occurrences are added.
        let mut grown = snap.clone();
        grown.push(norm(100, 3, "2026-01-15 10:00:00", "renamed", 1));
        let third = db
            .merge_pool_snapshot(&acc.id, 1, &grown, "official", "2026-01-16T00:00:00Z")
            .unwrap();
        assert_eq!(third.inserted, 1);
        assert_eq!(db.count_records(&acc.id).unwrap(), 4);
        let records = db.list_records(&acc.id).unwrap();
        let dup: Vec<_> = records.iter().filter(|r| r.resource_id == 100).collect();
        assert_eq!(dup.len(), 3);
        assert_eq!(
            dup.iter().map(|r| r.occurrence).collect::<Vec<_>>(),
            vec![0, 1, 2]
        );
        // Original display name never changes existing facts.
        assert_eq!(dup[0].api_name, "a");
    }

    #[test]
    fn name_change_and_snapshot_order_change_do_not_duplicate() {
        let db = Database::open_in_memory().unwrap();
        let acc = db
            .create_account("p1", "s1", "cn", "Asia/Shanghai", "账号")
            .unwrap();
        let first = vec![
            norm(900, 5, "2026-01-15 10:00:00", "旧名", 1),
            norm(100, 3, "2026-01-14 10:00:00", "x", 1),
        ];
        db.merge_pool_snapshot(&acc.id, 1, &first, "official", "t1")
            .unwrap();
        let second = vec![
            norm(100, 3, "2026-01-14 10:00:00", "x", 1),
            norm(900, 5, "2026-01-15 10:00:00", "新名", 1),
        ];
        let out = db
            .merge_pool_snapshot(&acc.id, 1, &second, "official", "t2")
            .unwrap();
        assert_eq!(out.inserted, 0);
        assert_eq!(db.count_records(&acc.id).unwrap(), 2);
    }

    #[test]
    fn account_delete_removes_derived_and_runs() {
        let db = Database::open_in_memory().unwrap();
        let acc = db
            .create_account("p1", "s1", "cn", "Asia/Shanghai", "账号")
            .unwrap();
        let snap = vec![norm(1, 3, "2026-01-15 10:00:00", "a", 1)];
        db.merge_pool_snapshot(&acc.id, 1, &snap, "official", "t")
            .unwrap();
        let rec = db.list_records(&acc.id).unwrap().remove(0);
        db.replace_assignments(
            &acc.id,
            &[BannerAssignment {
                pull_record_id: rec.id,
                banner_id: None,
                status: crate::model::AssignmentStatus::Unassigned,
                catalog_sequence: 1,
                reason: "no_matching_banner".into(),
            }],
        )
        .unwrap();
        db.start_sync_run(&acc.id, "log", 1, "0.1.0").unwrap();
        assert!(db.delete_account(&acc.id).unwrap());
        assert!(db.list_accounts().unwrap().is_empty());
        assert!(db.list_records(&acc.id).unwrap().is_empty());
        assert!(db.list_assignments(&acc.id).unwrap().is_empty());
    }

    #[test]
    fn catalog_and_settings_round_trip() {
        let db = Database::open_in_memory().unwrap();
        let st = CatalogStateRow {
            sequence: 7,
            catalog_version: "2026.12.25.1".into(),
            schema_version: 1,
            sha256: "abc".into(),
            signature_key_id: "k".into(),
            installed_at: "2026-12-25T00:00:00Z".into(),
            source: "installed".into(),
            degraded: false,
        };
        db.save_catalog_state(&st).unwrap();
        let got = db.get_catalog_state().unwrap().unwrap();
        assert_eq!(got.sequence, 7);
        assert!(!got.degraded);
        db.set_setting("theme", "dark").unwrap();
        assert_eq!(db.get_setting("theme").unwrap().as_deref(), Some("dark"));
        assert_eq!(db.all_settings().unwrap().len(), 1);
    }
}
