//! Configurable application data directory: a small pointer file in the fixed
//! local app-data folder, target validation, database-safe migration and a
//! clean-start initializer.

use crate::db::Database;
use serde::{Deserialize, Serialize};
use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};

pub const DB_FILE_NAME: &str = "wuwa-gacha-assistant.sqlite3";
const LOCATION_FILE_NAME: &str = "data-location.json";

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct DataLocationFile {
    data_dir: Option<String>,
}

fn strip_verbatim(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        path.to_path_buf()
    }
}

pub fn display_path(path: &Path) -> String {
    strip_verbatim(path).to_string_lossy().to_string()
}

fn comparable(path: &Path) -> PathBuf {
    let resolved = fs::canonicalize(path)
        .map(|p| strip_verbatim(&p))
        .unwrap_or_else(|_| {
            if let (Some(parent), Some(name)) = (path.parent(), path.file_name()) {
                if let Ok(parent) = fs::canonicalize(parent) {
                    return strip_verbatim(&parent.join(name));
                }
            }
            strip_verbatim(path)
        });
    #[cfg(windows)]
    {
        PathBuf::from(resolved.to_string_lossy().to_lowercase())
    }
    #[cfg(not(windows))]
    {
        resolved
    }
}

fn location_file(config_dir: &Path) -> PathBuf {
    config_dir.join(LOCATION_FILE_NAME)
}

/// Resolves the active data directory. A missing, malformed or unusable custom
/// location falls back to the default app-data directory so the app can start.
pub fn resolve_data_dir(default_dir: &Path, config_dir: &Path) -> PathBuf {
    let configured = fs::read_to_string(location_file(config_dir))
        .ok()
        .and_then(|raw| serde_json::from_str::<DataLocationFile>(&raw).ok())
        .and_then(|file| file.data_dir)
        .map(|raw| raw.trim().to_string())
        .filter(|raw| !raw.is_empty())
        .map(PathBuf::from)
        .filter(|path| path.is_absolute());
    match configured {
        Some(custom) => {
            if fs::create_dir_all(&custom).is_ok() {
                custom
            } else {
                log::warn!(
                    "configured data directory is unavailable; falling back to default: {}",
                    display_path(&custom)
                );
                default_dir.to_path_buf()
            }
        }
        None => default_dir.to_path_buf(),
    }
}

fn save_configured_dir(
    new_dir: &Path,
    default_dir: &Path,
    config_dir: &Path,
) -> Result<(), String> {
    fs::create_dir_all(config_dir).map_err(|_| "无法保存数据目录设置，请检查权限。".to_string())?;
    let file = location_file(config_dir);
    if comparable(new_dir) == comparable(default_dir) {
        return match fs::remove_file(&file) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err("无法保存数据目录设置，请检查权限。".to_string()),
        };
    }
    let payload = serde_json::to_string_pretty(&DataLocationFile {
        data_dir: Some(display_path(new_dir)),
    })
    .map_err(|_| "无法保存数据目录设置。".to_string())?;
    let tmp = config_dir.join(format!("{LOCATION_FILE_NAME}.tmp"));
    fs::write(&tmp, payload).map_err(|_| "无法保存数据目录设置，请检查权限。".to_string())?;
    if file.exists() {
        fs::remove_file(&file).map_err(|_| "无法保存数据目录设置，请检查权限。".to_string())?;
    }
    fs::rename(&tmp, &file).map_err(|_| "无法保存数据目录设置，请检查权限。".to_string())?;
    Ok(())
}

fn excluded_top_level(name: &OsStr) -> bool {
    let Some(name) = name.to_str() else {
        return false;
    };
    matches!(
        name,
        "wuwa-gacha-assistant.sqlite3"
            | "wuwa-gacha-assistant.sqlite3-wal"
            | "wuwa-gacha-assistant.sqlite3-shm"
            | "wuwa-gacha-assistant.sqlite3-journal"
            | "data-location.json"
            | "cloud"
    )
}

fn copy_error() -> String {
    "迁移数据失败，请确认目标目录有足够的磁盘空间和写入权限。".to_string()
}

fn copy_dir_contents(src: &Path, dest: &Path, top_level: bool) -> Result<(), String> {
    fs::create_dir_all(dest).map_err(|_| copy_error())?;
    let entries = fs::read_dir(src).map_err(|_| copy_error())?;
    for entry in entries {
        let entry = entry.map_err(|_| copy_error())?;
        if top_level && excluded_top_level(&entry.file_name()) {
            continue;
        }
        let file_type = entry.file_type().map_err(|_| copy_error())?;
        let src_path = entry.path();
        let dest_path = dest.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_contents(&src_path, &dest_path, false)?;
        } else if file_type.is_file() {
            fs::copy(&src_path, &dest_path).map_err(|_| copy_error())?;
        }
    }
    Ok(())
}

fn clear_target_dir(target: &Path) {
    let Ok(entries) = fs::read_dir(target) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let _ = if path.is_dir() {
            fs::remove_dir_all(&path)
        } else {
            fs::remove_file(&path)
        };
    }
}

fn validate_target(current_dir: &Path, target_dir: &Path) -> Result<(), String> {
    if target_dir.as_os_str().is_empty() {
        return Err("请选择新的数据目录。".into());
    }
    if !target_dir.is_absolute() {
        return Err("请选择完整的数据目录路径。".into());
    }
    let current = comparable(current_dir);
    let target = comparable(target_dir);
    if target == current {
        return Err("不能选择当前正在使用的数据目录。".into());
    }
    if target.starts_with(&current) || current.starts_with(&target) {
        return Err("不能选择当前数据目录内部或外层的文件夹，请另选一个独立目录。".into());
    }
    if target_dir.exists() {
        if !target_dir.is_dir() {
            return Err("所选路径不是文件夹。".into());
        }
        let mut entries = fs::read_dir(target_dir)
            .map_err(|_| "无法读取所选目录，请检查访问权限。".to_string())?;
        if entries.next().is_some() {
            return Err("所选目录不是空目录，请选择一个空文件夹。".into());
        }
    } else {
        fs::create_dir_all(target_dir)
            .map_err(|_| "无法创建目标数据目录，请检查路径与权限。".to_string())?;
    }
    Ok(())
}

fn initialize_fresh(target_dir: &Path) -> Result<(), String> {
    let db = Database::open(&target_dir.join(DB_FILE_NAME))
        .map_err(|_| "无法在目标目录创建数据库，请检查写入权限。".to_string())?;
    drop(db);
    Ok(())
}

fn migrate_into(db: &Database, current_dir: &Path, target_dir: &Path) -> Result<(), String> {
    db.backup_to(&target_dir.join(DB_FILE_NAME))?;
    copy_dir_contents(current_dir, target_dir, true)
}

/// Validates and switches the app data directory. `mode` is `"migrate"` or
/// `"fresh"`. The old directory is left intact in both modes. Returns the
/// user-facing path stored for the next launch.
pub fn change_data_dir(
    db: &Database,
    current_dir: &Path,
    target_dir: &Path,
    default_dir: &Path,
    config_dir: &Path,
    mode: &str,
) -> Result<String, String> {
    if !matches!(mode, "migrate" | "fresh") {
        return Err("无效的数据目录更改方式。".into());
    }
    validate_target(current_dir, target_dir)?;
    let result = if mode == "migrate" {
        migrate_into(db, current_dir, target_dir)
    } else {
        initialize_fresh(target_dir)
    };
    if let Err(error) = result {
        clear_target_dir(target_dir);
        return Err(error);
    }
    if let Err(error) = save_configured_dir(target_dir, default_dir, config_dir) {
        clear_target_dir(target_dir);
        return Err(error);
    }
    Ok(display_path(target_dir))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn source_fixture(dir: &Path) -> Database {
        let db = Database::open(&dir.join(DB_FILE_NAME)).unwrap();
        db.create_account("10001", "srv-data", "cn", "Asia/Shanghai", "迁移测试账号")
            .unwrap();
        db.set_setting("app_settings", r#"{"theme":"light"}"#)
            .unwrap();
        fs::create_dir_all(dir.join("catalog")).unwrap();
        fs::write(dir.join("catalog").join("local.json"), "{\"ok\":true}").unwrap();
        fs::create_dir_all(dir.join("art").join("resonator").join("1211")).unwrap();
        fs::write(
            dir.join("art")
                .join("resonator")
                .join("1211")
                .join("avatar.png"),
            b"png",
        )
        .unwrap();
        fs::create_dir_all(dir.join("cloud").join("profiles").join("main")).unwrap();
        fs::write(
            dir.join("cloud")
                .join("profiles")
                .join("main")
                .join("cache"),
            b"cache",
        )
        .unwrap();
        db
    }

    #[test]
    fn pointer_file_round_trip_and_default_fallback() {
        let root = tempfile::tempdir().unwrap();
        let default = root.path().join("default");
        let config = root.path().join("config");
        let custom = root.path().join("custom");
        fs::create_dir_all(&default).unwrap();
        fs::create_dir_all(&custom).unwrap();
        assert_eq!(resolve_data_dir(&default, &config), default);
        save_configured_dir(&custom, &default, &config).unwrap();
        assert_eq!(resolve_data_dir(&default, &config), custom);
        save_configured_dir(&default, &default, &config).unwrap();
        assert_eq!(resolve_data_dir(&default, &config), default);
        assert!(!location_file(&config).exists());
    }

    #[test]
    fn rejects_same_nested_and_non_empty_targets() {
        let root = tempfile::tempdir().unwrap();
        let current = root.path().join("current");
        let config = root.path().join("config");
        let db = source_fixture(&current);
        assert!(validate_target(&current, &current)
            .unwrap_err()
            .contains("当前"));
        assert!(validate_target(&current, &current.join("child"))
            .unwrap_err()
            .contains("内部"));
        assert!(validate_target(&current, root.path())
            .unwrap_err()
            .contains("外层"));
        let non_empty = root.path().join("non-empty");
        fs::create_dir_all(&non_empty).unwrap();
        fs::write(non_empty.join("keep.txt"), "x").unwrap();
        let error =
            change_data_dir(&db, &current, &non_empty, &current, &config, "fresh").unwrap_err();
        assert!(error.contains("空目录"));
        assert!(non_empty.join("keep.txt").exists());
    }

    #[test]
    fn migration_copies_database_and_local_files_but_not_cloud_cache() {
        let root = tempfile::tempdir().unwrap();
        let current = root.path().join("current");
        let config = root.path().join("config");
        let db = source_fixture(&current);
        let target = root.path().join("target");
        let stored = change_data_dir(&db, &current, &target, &current, &config, "migrate").unwrap();
        assert_eq!(stored, display_path(&target));
        assert_eq!(resolve_data_dir(&current, &config), target);
        let copied = Database::open(&target.join(DB_FILE_NAME)).unwrap();
        let accounts = copied.list_accounts().unwrap();
        assert_eq!(accounts.len(), 1);
        assert_eq!(accounts[0].label, "迁移测试账号");
        assert_eq!(
            copied.get_setting("app_settings").unwrap().as_deref(),
            Some(r#"{"theme":"light"}"#)
        );
        assert_eq!(
            fs::read(target.join("catalog").join("local.json")).unwrap(),
            b"{\"ok\":true}"
        );
        assert!(target
            .join("art")
            .join("resonator")
            .join("1211")
            .join("avatar.png")
            .is_file());
        assert!(!target.join("cloud").exists());
        // The original directory is left intact.
        assert!(current.join(DB_FILE_NAME).is_file());
        assert!(current.join("cloud").exists());
    }

    #[test]
    fn fresh_mode_creates_empty_database_and_keeps_old_directory() {
        let root = tempfile::tempdir().unwrap();
        let current = root.path().join("current");
        let config = root.path().join("config");
        let db = source_fixture(&current);
        let target = root.path().join("fresh");
        change_data_dir(&db, &current, &target, &current, &config, "fresh").unwrap();
        let fresh = Database::open(&target.join(DB_FILE_NAME)).unwrap();
        assert!(fresh.list_accounts().unwrap().is_empty());
        assert!(!target.join("catalog").exists());
        assert!(current.join(DB_FILE_NAME).is_file());
        assert_eq!(resolve_data_dir(&current, &config), target);
    }

    #[test]
    fn invalid_mode_is_rejected_without_creating_pointer() {
        let root = tempfile::tempdir().unwrap();
        let current = root.path().join("current");
        let config = root.path().join("config");
        let db = source_fixture(&current);
        let target = root.path().join("target");
        let error = change_data_dir(&db, &current, &target, &current, &config, "move").unwrap_err();
        assert!(error.contains("无效"));
        assert!(!target.exists());
        assert!(!location_file(&config).exists());
    }
}
