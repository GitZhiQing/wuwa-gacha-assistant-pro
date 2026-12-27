//! Code-owned network endpoints and limits. Catalog and asset manifests can never
//! override these destinations.

pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const APP_IDENTIFIER: &str = "com.wuwa.gacha-assistant";

pub const CN_API_BASE: &str = "https://gmserver-api.aki-game2.com";
pub const GLOBAL_API_BASE: &str = "https://gmserver-api.aki-game2.net";
pub const API_PATH: &str = "/gacha/record/query";

/// Official cloud entry. Only exact hosts in `CLOUD_ALLOWED_HOSTS` may be loaded in
/// the cloud WebView; any change requires code review and must keep the exact-host allowlist.
pub const CLOUD_ENTRY_URL: &str = "https://cloud.wutheringwaves.com/";
pub const CLOUD_ALLOWED_HOSTS: &[&str] = &[
    "cloud.wutheringwaves.com",
    "cloud-mc.kurogames.com",
    "mc.kurogames.com",
    "login.kurogames.com",
    "sdk.kurogames.com",
    "account.kurogames.com",
    "aki-gm-resources.aki-game.com",
    "aki-gm-resources-oversea.aki-game.net",
];

/// Blocked loopback host used by the injected cloud script to hand a candidate back
/// to Rust. Navigation to it is intercepted and never loaded.
pub const CAPTURE_SENTINEL_HOST: &str = "capture.wuwa-assistant.invalid";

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
