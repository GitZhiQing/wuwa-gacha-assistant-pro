//! Code-owned network endpoints and limits. Catalog and asset manifests can never
//! override these destinations.

pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const APP_IDENTIFIER: &str = "com.wuwa.gacha-assistant";

pub const CN_API_BASE: &str = "https://gmserver-api.aki-game2.com";
pub const GLOBAL_API_BASE: &str = "https://gmserver-api.aki-game2.net";
pub const API_PATH: &str = "/gacha/record/query";

/// Official cloud entry opened in the user's system browser.
pub const CLOUD_ENTRY_URL: &str = "https://mc.kurogames.com/cloud/";

/// Compile-time update sources. Unset means "update source not configured"; the app
/// never invents a release endpoint.
pub const CATALOG_UPDATE_BASE_URL: Option<&str> = option_env!("WUWA_CATALOG_BASE_URL");
pub const ASSET_UPDATE_BASE_URL: Option<&str> = option_env!("WUWA_ASSET_BASE_URL");

pub const MAX_LINK_INPUT_BYTES: usize = 8192;
pub const MAX_URL_BYTES: usize = 4096;
pub const MAX_PARAM_BYTES: usize = 256;

pub const API_TIMEOUT_SECS: u64 = 15;
pub const API_MAX_RESPONSE_BYTES: usize = 8 * 1024 * 1024;
pub const API_MAX_JSON_DEPTH: usize = 64;
pub const API_MAX_RETRIES: u32 = 2;

pub const LOG_TAIL_DEFAULT_BYTES: usize = 2 * 1024 * 1024;
pub const LOG_TAIL_MAX_BYTES: usize = 16 * 1024 * 1024;

pub const MAX_IMPORT_BYTES: usize = 50 * 1024 * 1024;
pub const MAX_CATALOG_BYTES: usize = 5 * 1024 * 1024;
pub const MAX_ASSET_MANIFEST_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_EXPORT_RAW_JSON_BYTES: usize = 4096;

pub const SYNC_RUN_RETENTION_DAYS: i64 = 90;
pub const ASSET_CACHE_LIMIT_BYTES: u64 = 300 * 1024 * 1024;

pub const CATALOG_SCHEMA_VERSION: u32 = 2;
pub const ASSET_SCHEMA_VERSION: u32 = 1;
