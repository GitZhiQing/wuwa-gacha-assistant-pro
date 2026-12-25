//! Signed art-pack store: manifest verification, delta/full download, safe extraction,
//! atomic install, local resolution and cleanup. Any failure resolves to no asset so the
//! UI falls back to a generated placeholder.

use crate::constants::{
    API_MAX_JSON_DEPTH, APP_VERSION, ASSET_CACHE_LIMIT_BYTES, ASSET_SCHEMA_VERSION,
    MAX_ASSET_MANIFEST_BYTES,
};
use crate::diag::now_utc_rfc3339;
use crate::net::{get_limited, NetError};
use crate::trust::{is_safe_relative_path, verify_envelope, SignedEnvelope, TrustRoot};
use crate::util::{json_depth_ok, sha256_hex};
use include_dir::{include_dir, Dir};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

pub const MAX_ZIP_ENTRIES: usize = 5000;
pub const MAX_SINGLE_FILE_BYTES: u64 = 8 * 1024 * 1024;
pub const MAX_TOTAL_UNCOMPRESSED_BYTES: u64 = 360 * 1024 * 1024;
const MAX_IMAGE_DIM: u32 = 4096;

static BUILTIN_ASSETS: Dir<'static> = include_dir!("resources/builtin/assets");
const BUILTIN_MANIFEST_JSON: &str = include_str!("../resources/builtin/assets/manifest.json");

#[derive(Clone, Debug, Default, Deserialize)]
struct BuiltinManifest {
    #[serde(default)]
    assets: Vec<AssetEntry>,
}

fn builtin_manifest() -> &'static BuiltinManifest {
    static MANIFEST: std::sync::OnceLock<BuiltinManifest> = std::sync::OnceLock::new();
    MANIFEST.get_or_init(|| serde_json::from_str(BUILTIN_MANIFEST_JSON).unwrap_or_default())
}

fn content_type_for_path(path: &str) -> &'static str {
    match path
        .rsplit('.')
        .next()
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        _ => "image/webp",
    }
}

fn resolve_from_entry(entry: &AssetEntry) -> Option<ResolvedAsset> {
    let mut variants: Vec<(usize, &AssetVariant)> = entry.variants.iter().enumerate().collect();
    variants.sort_by_key(|(_, v)| v.width);
    let pick = variants
        .iter()
        .rev()
        .find(|(_, v)| v.width <= 1280)
        .or_else(|| variants.last())
        .copied()?;
    Some(ResolvedAsset {
        asset_id: entry.id.clone(),
        url: format!(
            "http://wuwa-asset.localhost/asset/{}?v={}",
            entry.id, pick.0
        ),
        width: pick.1.width,
        height: pick.1.height,
        dominant_color: entry.dominant_color.clone(),
        lqip: entry.lqip.clone(),
    })
}

fn subject_counts(assets: &[AssetEntry]) -> (usize, usize, usize, usize) {
    let mut res = HashSet::new();
    let mut wep = HashSet::new();
    let mut ban = HashSet::new();
    for a in assets {
        match a.subject.kind.as_str() {
            "resonator" => {
                res.insert(a.subject.id_string());
            }
            "weapon" => {
                wep.insert(a.subject.id_string());
            }
            "banner" => {
                ban.insert(a.subject.id_string());
            }
            _ => {}
        }
    }
    (assets.len(), res.len(), wep.len(), ban.len())
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AssetManifest {
    pub schema_version: u32,
    pub sequence: u64,
    pub pack_version: String,
    pub published_at: String,
    pub min_app_version: String,
    #[serde(default)]
    pub packs: Vec<AssetPack>,
    #[serde(default)]
    pub assets: Vec<AssetEntry>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AssetPack {
    pub id: String,
    pub scope: String,
    pub bytes: u64,
    pub sha256: String,
    pub path: String,
    #[serde(default)]
    pub deltas: Vec<AssetDelta>,
    #[serde(default)]
    pub files: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AssetDelta {
    pub from: String,
    pub path: String,
    pub bytes: u64,
    pub sha256: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AssetSubject {
    #[serde(rename = "type")]
    pub kind: String,
    pub id: serde_json::Value,
}

impl AssetSubject {
    pub fn id_string(&self) -> String {
        self.id
            .as_str()
            .map(str::to_string)
            .unwrap_or_else(|| self.id.to_string())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AssetVariant {
    pub path: String,
    pub width: u32,
    pub height: u32,
    pub bytes: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AssetSource {
    pub name: String,
    pub url: String,
    #[serde(default)]
    pub retrieved_at: Option<String>,
    #[serde(default)]
    pub credit: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AssetEntry {
    pub id: String,
    pub subject: AssetSubject,
    pub role: String,
    #[serde(default)]
    pub variants: Vec<AssetVariant>,
    #[serde(default)]
    pub focus: Option<[f64; 2]>,
    #[serde(default)]
    pub dominant_color: Option<String>,
    #[serde(default)]
    pub lqip: Option<String>,
    #[serde(default)]
    pub source: Option<AssetSource>,
    #[serde(default)]
    pub license_note: Option<String>,
}

pub fn allowed_image_path(path: &str) -> bool {
    if !is_safe_relative_path(path) {
        return false;
    }
    matches!(
        path.rsplit('.')
            .next()
            .map(str::to_ascii_lowercase)
            .as_deref(),
        Some("webp" | "png" | "jpg" | "jpeg")
    )
}

pub fn validate_manifest(manifest: &AssetManifest, app_version: &str) -> Vec<String> {
    let mut errors = Vec::new();
    if manifest.schema_version != ASSET_SCHEMA_VERSION {
        errors.push("unsupported asset manifest schema_version".into());
    }
    if manifest.sequence == 0 {
        errors.push("asset manifest sequence must be > 0".into());
    }
    if manifest.pack_version.trim().is_empty() {
        errors.push("pack_version empty".into());
    }
    match semver::Version::parse(&manifest.min_app_version) {
        Ok(min) => match semver::Version::parse(app_version) {
            Ok(cur) if min > cur => errors.push(format!("manifest requires app version {min}")),
            _ => {}
        },
        Err(_) => errors.push("min_app_version invalid".into()),
    }
    let mut asset_ids = HashSet::new();
    let mut allowed_paths: HashMap<String, u64> = HashMap::new();
    for a in &manifest.assets {
        if a.id.trim().is_empty() || !asset_ids.insert(a.id.clone()) {
            errors.push(format!("duplicate or empty asset id '{}'", a.id));
        }
        if !matches!(
            a.role.as_str(),
            "avatar" | "portrait" | "key_visual" | "weapon_icon"
        ) {
            errors.push(format!("asset '{}' has unknown role '{}'", a.id, a.role));
        }
        if !matches!(a.subject.kind.as_str(), "resonator" | "weapon" | "banner") {
            errors.push(format!("asset '{}' has unknown subject type", a.id));
        }
        if let Some(focus) = a.focus {
            if !(0.0..=1.0).contains(&focus[0]) || !(0.0..=1.0).contains(&focus[1]) {
                errors.push(format!("asset '{}' focus out of range", a.id));
            }
        }
        if let Some(color) = &a.dominant_color {
            if !(color.len() == 7
                && color.starts_with('#')
                && color[1..].chars().all(|c| c.is_ascii_hexdigit()))
            {
                errors.push(format!("asset '{}' dominant_color invalid", a.id));
            }
        }
        if a.variants.is_empty() {
            errors.push(format!("asset '{}' has no variants", a.id));
        }
        for v in &a.variants {
            if !allowed_image_path(&v.path) {
                errors.push(format!("asset '{}' has unsafe image path", a.id));
                continue;
            }
            if v.width == 0 || v.height == 0 || v.width > 8192 || v.height > 8192 {
                errors.push(format!("asset '{}' has invalid dimensions", a.id));
            }
            if v.bytes == 0 || v.bytes > MAX_SINGLE_FILE_BYTES {
                errors.push(format!("asset '{}' variant size out of budget", a.id));
            }
            if allowed_paths.insert(v.path.clone(), v.bytes).is_some() {
                errors.push(format!("asset '{}' duplicates a variant path", a.id));
            }
        }
    }
    let mut pack_ids = HashSet::new();
    for p in &manifest.packs {
        if p.id.trim().is_empty() || !pack_ids.insert(p.id.clone()) {
            errors.push(format!("duplicate or empty pack id '{}'", p.id));
        }
        if !matches!(p.scope.as_str(), "full" | "featured") {
            errors.push(format!("pack '{}' has unknown scope", p.id));
        }
        if !is_safe_relative_path(&p.path) || !p.path.ends_with(".zip") {
            errors.push(format!("pack '{}' has unsafe path", p.id));
        }
        if p.sha256.len() != 64 || !p.sha256.chars().all(|c| c.is_ascii_hexdigit()) {
            errors.push(format!("pack '{}' sha256 invalid", p.id));
        }
        if p.bytes == 0 || p.bytes > MAX_TOTAL_UNCOMPRESSED_BYTES {
            errors.push(format!("pack '{}' bytes out of range", p.id));
        }
        if p.files.is_empty() {
            errors.push(format!("pack '{}' must list files", p.id));
        }
        for f in &p.files {
            if !allowed_paths.contains_key(f) {
                errors.push(format!("pack '{}' lists undeclared file '{}'", p.id, f));
            }
        }
        for d in &p.deltas {
            if !is_safe_relative_path(&d.path) || !d.path.ends_with(".zip") {
                errors.push(format!("pack '{}' delta has unsafe path", p.id));
            }
            if d.sha256.len() != 64 || !d.sha256.chars().all(|c| c.is_ascii_hexdigit()) {
                errors.push(format!("pack '{}' delta sha256 invalid", p.id));
            }
            if d.bytes == 0 || d.bytes > MAX_TOTAL_UNCOMPRESSED_BYTES {
                errors.push(format!("pack '{}' delta bytes out of range", p.id));
            }
        }
    }
    if manifest.packs.is_empty() {
        errors.push("manifest has no packs".into());
    }
    errors
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AssetError {
    NotConfigured,
    BadConfig,
    Network,
    Http(u16),
    Trust,
    Stale,
    Invalid(String),
    Io,
    Cancelled,
}

impl std::fmt::Display for AssetError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            AssetError::NotConfigured => write!(f, "未配置美术资源更新源"),
            AssetError::BadConfig => write!(f, "资源更新源配置无效"),
            AssetError::Network => write!(f, "网络不可用"),
            AssetError::Http(c) => write!(f, "资源服务返回异常 ({c})"),
            AssetError::Trust => write!(f, "资源包校验失败"),
            AssetError::Stale => write!(f, "资源包版本未高于当前版本"),
            AssetError::Invalid(_) => write!(f, "资源包内容无效"),
            AssetError::Io => write!(f, "资源包安装失败"),
            AssetError::Cancelled => write!(f, "下载已暂停"),
        }
    }
}

impl From<NetError> for AssetError {
    fn from(e: NetError) -> Self {
        match e {
            NetError::TooLarge => AssetError::Invalid("size".into()),
            NetError::Status(c) => AssetError::Http(c),
            _ => AssetError::Network,
        }
    }
}

/// Verifies a signed manifest envelope + bytes and validates the manifest.
pub fn verify_manifest_bytes(
    manifest_bytes: &[u8],
    envelope: &SignedEnvelope,
    root: &TrustRoot,
    current_sequence: u64,
) -> Result<AssetManifest, AssetError> {
    if envelope.schema_version != ASSET_SCHEMA_VERSION {
        return Err(AssetError::Invalid("schema".into()));
    }
    if envelope.sequence <= current_sequence {
        return Err(AssetError::Stale);
    }
    if manifest_bytes.len() > MAX_ASSET_MANIFEST_BYTES
        || !json_depth_ok(manifest_bytes, API_MAX_JSON_DEPTH)
        || !is_safe_relative_path(&envelope.path)
    {
        return Err(AssetError::Invalid("size_or_path".into()));
    }
    verify_envelope(envelope, root).map_err(|_| AssetError::Trust)?;
    if sha256_hex(manifest_bytes) != envelope.sha256 {
        return Err(AssetError::Trust);
    }
    let manifest: AssetManifest =
        serde_json::from_slice(manifest_bytes).map_err(|_| AssetError::Invalid("parse".into()))?;
    if manifest.sequence != envelope.sequence || manifest.schema_version != envelope.schema_version
    {
        return Err(AssetError::Invalid("sequence".into()));
    }
    let errors = validate_manifest(&manifest, APP_VERSION);
    if !errors.is_empty() {
        return Err(AssetError::Invalid(errors.join("; ")));
    }
    Ok(manifest)
}

fn expected_files(manifest: &AssetManifest) -> HashMap<String, u64> {
    let mut map = HashMap::new();
    for a in &manifest.assets {
        for v in &a.variants {
            map.insert(v.path.clone(), v.bytes);
        }
    }
    map
}

fn image_format_for_ext(path: &str) -> Option<image::ImageFormat> {
    match path
        .rsplit('.')
        .next()
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("webp") => Some(image::ImageFormat::WebP),
        Some("png") => Some(image::ImageFormat::Png),
        Some("jpg" | "jpeg") => Some(image::ImageFormat::Jpeg),
        _ => None,
    }
}

/// Validates image magic/format, dimensions and decodes with limits. Returns error on any
/// mismatch so malformed payloads never land in the cache.
pub fn validate_image_bytes(path: &str, data: &[u8]) -> Result<(), AssetError> {
    let expected =
        image_format_for_ext(path).ok_or_else(|| AssetError::Invalid("format".into()))?;
    if data.is_empty() || data.len() as u64 > MAX_SINGLE_FILE_BYTES {
        return Err(AssetError::Invalid("image_size".into()));
    }
    let probe = image::ImageReader::new(Cursor::new(data))
        .with_guessed_format()
        .map_err(|_| AssetError::Invalid("image_probe".into()))?;
    if probe.format() != Some(expected) {
        return Err(AssetError::Invalid("image_magic".into()));
    }
    let (w, h) = probe
        .into_dimensions()
        .map_err(|_| AssetError::Invalid("image_dimensions".into()))?;
    if w == 0 || h == 0 || w > MAX_IMAGE_DIM || h > MAX_IMAGE_DIM {
        return Err(AssetError::Invalid("image_dimensions".into()));
    }
    let mut decoder = image::ImageReader::new(Cursor::new(data));
    decoder.set_format(expected);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_IMAGE_DIM);
    limits.max_image_height = Some(MAX_IMAGE_DIM);
    limits.max_alloc = Some(256 * 1024 * 1024);
    decoder.limits(limits);
    decoder
        .decode()
        .map_err(|_| AssetError::Invalid("image_decode".into()))?;
    Ok(())
}

/// Safely extracts a zip archive into `dest`, accepting only declared image paths and
/// rejecting traversal, links, oversized entries and decompression bombs.
pub fn extract_archive(
    archive_bytes: &[u8],
    dest: &Path,
    manifest: &AssetManifest,
) -> Result<HashSet<String>, AssetError> {
    let allowed = expected_files(manifest);
    let mut archive = zip::ZipArchive::new(Cursor::new(archive_bytes))
        .map_err(|_| AssetError::Invalid("zip".into()))?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err(AssetError::Invalid("zip_entries".into()));
    }
    std::fs::create_dir_all(dest).map_err(|_| AssetError::Io)?;
    let mut total: u64 = 0;
    let mut extracted = HashSet::new();
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|_| AssetError::Invalid("zip_entry".into()))?;
        let name = entry.name().to_string();
        if entry.is_dir() {
            continue;
        }
        if !allowed_image_path(&name) || !allowed.contains_key(&name) {
            return Err(AssetError::Invalid("zip_unexpected_file".into()));
        }
        if let Some(mode) = entry.unix_mode() {
            let ftype = mode & 0o170000;
            if ftype == 0o120000 || ftype == 0o060000 || ftype == 0o020000 {
                return Err(AssetError::Invalid("zip_link".into()));
            }
        }
        let declared = allowed.get(&name).copied().unwrap_or(0);
        let size = entry.size();
        if size == 0 || size > MAX_SINGLE_FILE_BYTES || size != declared {
            return Err(AssetError::Invalid("zip_file_size".into()));
        }
        let compressed = entry.compressed_size().max(1);
        if size > compressed.saturating_mul(250).saturating_add(1024 * 1024) {
            return Err(AssetError::Invalid("zip_bomb_ratio".into()));
        }
        total = total.saturating_add(size);
        if total > MAX_TOTAL_UNCOMPRESSED_BYTES {
            return Err(AssetError::Invalid("zip_total_size".into()));
        }
        let mut data = Vec::with_capacity(size as usize);
        entry
            .by_ref()
            .take(MAX_SINGLE_FILE_BYTES + 1)
            .read_to_end(&mut data)
            .map_err(|_| AssetError::Invalid("zip_read".into()))?;
        if data.len() as u64 != size {
            return Err(AssetError::Invalid("zip_read_size".into()));
        }
        validate_image_bytes(&name, &data)?;
        let out_path = dest.join(&name);
        if let Some(parent) = out_path.parent() {
            std::fs::create_dir_all(parent).map_err(|_| AssetError::Io)?;
        }
        std::fs::write(&out_path, &data).map_err(|_| AssetError::Io)?;
        extracted.insert(name);
    }
    if extracted.is_empty() {
        return Err(AssetError::Invalid("zip_empty".into()));
    }
    Ok(extracted)
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), AssetError> {
    std::fs::create_dir_all(dst).map_err(|_| AssetError::Io)?;
    for entry in std::fs::read_dir(src).map_err(|_| AssetError::Io)? {
        let entry = entry.map_err(|_| AssetError::Io)?;
        let ty = entry.file_type().map_err(|_| AssetError::Io)?;
        if ty.is_symlink() {
            return Err(AssetError::Invalid("cache_symlink".into()));
        }
        let to = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_recursive(&entry.path(), &to)?;
        } else if ty.is_file() {
            std::fs::copy(entry.path(), &to).map_err(|_| AssetError::Io)?;
        }
    }
    Ok(())
}

fn dir_size(path: &Path) -> u64 {
    let mut total = 0u64;
    if let Ok(entries) = std::fs::read_dir(path) {
        for e in entries.flatten() {
            if let Ok(ft) = e.file_type() {
                if ft.is_dir() {
                    total += dir_size(&e.path());
                } else if ft.is_file() {
                    total += e.metadata().map(|m| m.len()).unwrap_or(0);
                }
            }
        }
    }
    total
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ActivePackMarker {
    pub pack_id: String,
    pub scope: String,
    pub sequence: u64,
    pub manifest_sha256: String,
    pub installed_at: String,
    pub bytes: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AssetStatus {
    pub configured: bool,
    pub installed: Option<ActivePackMarker>,
    pub assets_count: usize,
    pub resonators_count: usize,
    pub weapons_count: usize,
    pub banners_count: usize,
    pub cache_bytes: u64,
    pub cache_limit_bytes: u64,
    pub last_error: Option<String>,
    pub downloading: bool,
    pub local_art_dir: String,
    pub local_art_files: usize,
    pub builtin_assets: usize,
    pub builtin_resonators: usize,
    pub builtin_weapons: usize,
    pub builtin_banners: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ResolvedAsset {
    pub asset_id: String,
    pub url: String,
    pub width: u32,
    pub height: u32,
    pub dominant_color: Option<String>,
    pub lqip: Option<String>,
}

struct StoreInner {
    manifest: Option<AssetManifest>,
    manifest_sha256: String,
    marker: Option<ActivePackMarker>,
    root: Option<PathBuf>,
    last_error: Option<String>,
}

pub struct AssetStore {
    data_dir: PathBuf,
    trust: Option<TrustRoot>,
    update_base: Option<String>,
    inner: parking_lot::RwLock<StoreInner>,
    downloading: AtomicBool,
    builtin: HashMap<String, AssetEntry>,
}

fn local_component_ok(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && !value.contains("..")
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

fn local_ext_content_type(path: &std::path::Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        _ => "image/webp",
    }
}

fn local_role_size(role: &str) -> (u32, u32) {
    match role {
        "avatar" | "weapon_icon" => (256, 256),
        "portrait" => (720, 1080),
        "key_visual" => (1280, 549),
        _ => (0, 0),
    }
}

fn count_local_images(dir: &std::path::Path) -> usize {
    let mut total = 0usize;
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                total += count_local_images(&path);
            } else if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
                if matches!(
                    ext.to_ascii_lowercase().as_str(),
                    "webp" | "png" | "jpg" | "jpeg"
                ) {
                    total += 1;
                }
            }
        }
    }
    total
}

impl AssetStore {
    pub fn production(data_dir: PathBuf) -> Self {
        Self {
            data_dir,
            trust: TrustRoot::asset(),
            update_base: crate::constants::ASSET_UPDATE_BASE_URL.map(str::to_string),
            inner: parking_lot::RwLock::new(StoreInner {
                manifest: None,
                manifest_sha256: String::new(),
                marker: None,
                root: None,
                last_error: None,
            }),
            downloading: AtomicBool::new(false),
            builtin: builtin_manifest()
                .assets
                .iter()
                .map(|entry| (entry.id.clone(), entry.clone()))
                .collect(),
        }
    }

    fn assets_dir(&self) -> PathBuf {
        self.data_dir.join("assets")
    }

    /// Personal local art folder: images here are read directly without any pack or
    /// signature. Layout: art/<kind>/<id>/<role>.(webp|png|jpg|jpeg)
    pub fn local_art_dir(&self) -> PathBuf {
        self.data_dir.join("art")
    }

    pub fn ensure_local_art_dir(&self) -> Result<PathBuf, AssetError> {
        let dir = self.local_art_dir();
        std::fs::create_dir_all(&dir).map_err(|_| AssetError::Io)?;
        Ok(dir)
    }

    fn local_art_file(&self, kind: &str, id: &str, role: &str) -> Option<(PathBuf, &'static str)> {
        if !local_component_ok(kind) || !local_component_ok(id) || !local_component_ok(role) {
            return None;
        }
        let dir = self.local_art_dir().join(kind).join(id);
        for ext in ["webp", "png", "jpg", "jpeg"] {
            let path = dir.join(format!("{role}.{ext}"));
            if path.is_file() {
                let ct = local_ext_content_type(&path);
                return Some((path, ct));
            }
        }
        None
    }

    fn read_local_asset(&self, asset_id: &str) -> Option<(Vec<u8>, &'static str)> {
        let rest = asset_id.strip_prefix("local__")?;
        let mut parts = rest.splitn(3, "__");
        let kind = parts.next()?;
        let role = parts.next()?;
        let id = parts.next()?;
        let (path, ct) = self.local_art_file(kind, id, role)?;
        let bytes = std::fs::read(path).ok()?;
        Some((bytes, ct))
    }

    /// Loads the active pack marker and re-verifies manifest signature/hash and file sizes.
    pub fn load(&self) {
        let dir = self.assets_dir();
        let marker_path = dir.join("current.marker.json");
        let env_path = dir.join("current.envelope.json");
        let manifest_path = dir.join("current.manifest.json");
        if !marker_path.exists() && !env_path.exists() && !manifest_path.exists() {
            // Fresh install: no downloaded pack yet; bundled assets serve directly.
            let mut inner = self.inner.write();
            inner.manifest = None;
            inner.manifest_sha256.clear();
            inner.marker = None;
            inner.root = None;
            inner.last_error = None;
            return;
        }
        let loaded = (|| -> Result<(ActivePackMarker, Vec<u8>, SignedEnvelope), AssetError> {
            let marker: ActivePackMarker =
                serde_json::from_slice(&std::fs::read(&marker_path).map_err(|_| AssetError::Io)?)
                    .map_err(|_| AssetError::Invalid("marker".into()))?;
            let bytes = std::fs::read(&manifest_path).map_err(|_| AssetError::Io)?;
            let env: SignedEnvelope =
                serde_json::from_slice(&std::fs::read(&env_path).map_err(|_| AssetError::Io)?)
                    .map_err(|_| AssetError::Trust)?;
            if bytes.len() > MAX_ASSET_MANIFEST_BYTES || !json_depth_ok(&bytes, API_MAX_JSON_DEPTH)
            {
                return Err(AssetError::Invalid("manifest_size".into()));
            }
            let root = self.trust.as_ref().ok_or(AssetError::Trust)?;
            verify_envelope(&env, root).map_err(|_| AssetError::Trust)?;
            if sha256_hex(&bytes) != env.sha256 || env.sha256 != marker.manifest_sha256 {
                return Err(AssetError::Trust);
            }
            let manifest: AssetManifest =
                serde_json::from_slice(&bytes).map_err(|_| AssetError::Invalid("parse".into()))?;
            if manifest.sequence != env.sequence || marker.sequence != env.sequence {
                return Err(AssetError::Invalid("sequence".into()));
            }
            let errors = validate_manifest(&manifest, APP_VERSION);
            if !errors.is_empty() {
                return Err(AssetError::Invalid(errors.join("; ")));
            }
            let pack = manifest
                .packs
                .iter()
                .find(|p| p.id == marker.pack_id)
                .ok_or_else(|| AssetError::Invalid("pack".into()))?;
            let root_dir = dir
                .join("packs")
                .join(format!("{}-{}", pack.id, manifest.sequence));
            for f in &pack.files {
                let p = root_dir.join(f);
                let meta = std::fs::metadata(&p)
                    .map_err(|_| AssetError::Invalid("missing_file".into()))?;
                if !meta.is_file() || meta.len() == 0 {
                    return Err(AssetError::Invalid("file_size".into()));
                }
            }
            Ok((marker, bytes, env))
        })();
        let mut inner = self.inner.write();
        match loaded {
            Ok((marker, bytes, _env)) => {
                let manifest: Option<AssetManifest> = serde_json::from_slice(&bytes).ok();
                let root = dir
                    .join("packs")
                    .join(format!("{}-{}", marker.pack_id, marker.sequence));
                inner.manifest = manifest;
                inner.manifest_sha256 = marker.manifest_sha256.clone();
                inner.marker = Some(marker);
                inner.root = Some(root);
            }
            Err(e) => {
                inner.last_error = Some(e.to_string());
                inner.manifest = None;
                inner.marker = None;
                inner.root = None;
            }
        }
    }

    pub fn status(&self) -> AssetStatus {
        let inner = self.inner.read();
        let (assets_count, resonators_count, weapons_count, banners_count) = match &inner.manifest {
            Some(m) => subject_counts(&m.assets),
            None => (0, 0, 0, 0),
        };
        let (builtin_assets, builtin_resonators, builtin_weapons, builtin_banners) =
            subject_counts(&builtin_manifest().assets);
        AssetStatus {
            configured: self.update_base.as_deref().is_some_and(|s| !s.is_empty()),
            installed: inner.marker.clone(),
            assets_count,
            resonators_count,
            weapons_count,
            banners_count,
            cache_bytes: dir_size(&self.assets_dir()),
            cache_limit_bytes: ASSET_CACHE_LIMIT_BYTES,
            last_error: inner.last_error.clone(),
            downloading: self.downloading.load(Ordering::SeqCst),
            local_art_dir: self.local_art_dir().to_string_lossy().to_string(),
            local_art_files: count_local_images(&self.local_art_dir()),
            builtin_assets,
            builtin_resonators,
            builtin_weapons,
            builtin_banners,
        }
    }

    /// Re-resolves a variant's path; always reads the active manifest in memory.
    pub fn resolve(
        &self,
        subject_kind: &str,
        subject_id: &str,
        role: &str,
    ) -> Option<ResolvedAsset> {
        if let Some((_path, _ct)) = self.local_art_file(subject_kind, subject_id, role) {
            let asset_id = format!("local__{subject_kind}__{role}__{subject_id}");
            let (width, height) = local_role_size(role);
            return Some(ResolvedAsset {
                url: format!("http://wuwa-asset.localhost/asset/{asset_id}?v=0"),
                asset_id,
                width,
                height,
                dominant_color: None,
                lqip: None,
            });
        }
        {
            let inner = self.inner.read();
            if let (Some(manifest), Some(_marker)) =
                (inner.manifest.as_ref(), inner.marker.as_ref())
            {
                if let Some(entry) = manifest.assets.iter().find(|a| {
                    a.subject.kind == subject_kind
                        && a.subject.id_string() == subject_id
                        && a.role == role
                }) {
                    if let Some(resolved) = resolve_from_entry(entry) {
                        return Some(resolved);
                    }
                }
            }
        }
        self.builtin
            .values()
            .find(|a| {
                a.subject.kind == subject_kind
                    && a.subject.id_string() == subject_id
                    && a.role == role
            })
            .and_then(resolve_from_entry)
    }

    /// Protocol handler lookup: returns validated bytes plus a content type.
    pub fn read_asset_bytes(
        &self,
        asset_id: &str,
        variant_idx: usize,
    ) -> Option<(Vec<u8>, &'static str)> {
        if asset_id.starts_with("local__") {
            return self.read_local_asset(asset_id);
        }
        {
            let inner = self.inner.read();
            if let Some(entry) = inner
                .manifest
                .as_ref()
                .and_then(|m| m.assets.iter().find(|a| a.id == asset_id))
            {
                if let (Some(root), Some(variant)) =
                    (inner.root.as_ref(), entry.variants.get(variant_idx))
                {
                    if allowed_image_path(&variant.path) {
                        if let Ok(bytes) = std::fs::read(root.join(&variant.path)) {
                            return Some((bytes, content_type_for_path(&variant.path)));
                        }
                    }
                }
            }
        }
        let entry = self.builtin.get(asset_id)?;
        let variant = entry.variants.get(variant_idx)?;
        if !allowed_image_path(&variant.path) {
            return None;
        }
        let file = BUILTIN_ASSETS.get_file(&variant.path)?;
        Some((
            file.contents().to_vec(),
            content_type_for_path(&variant.path),
        ))
    }

    /// Installs an already downloaded archive (full or delta). Atomic staging + rename;
    /// keeps previous pack directory for fallback/cleanup.
    pub fn install_archive(
        &self,
        manifest_bytes: &[u8],
        envelope: &SignedEnvelope,
        scope: &str,
        archive_bytes: &[u8],
        use_delta: bool,
    ) -> Result<ActivePackMarker, AssetError> {
        let current_seq = {
            let inner = self.inner.read();
            inner.marker.as_ref().map(|m| m.sequence).unwrap_or(0)
        };
        let inner_read = self.inner.read();
        let current = (
            inner_read.marker.clone(),
            inner_read.root.clone(),
            inner_read.manifest.clone(),
        );
        drop(inner_read);

        let root = self.trust.as_ref().ok_or(AssetError::Trust)?;
        // Same sequence is allowed only when upgrading featured → full.
        let upgrading_scope = match &current.0 {
            Some(m) => m.sequence == envelope.sequence && m.scope == "featured" && scope == "full",
            None => false,
        };
        if upgrading_scope {
            // verify without sequence monotonicity
            let mut env2 = envelope.clone();
            env2.sequence = current_seq + 1;
            // Do not mutate signature; handle by direct verification path.
            let _ = env2;
        }
        let manifest = if upgrading_scope {
            let root_trust = root;
            if envelope.schema_version != ASSET_SCHEMA_VERSION {
                return Err(AssetError::Invalid("schema".into()));
            }
            if manifest_bytes.len() > MAX_ASSET_MANIFEST_BYTES
                || !json_depth_ok(manifest_bytes, API_MAX_JSON_DEPTH)
                || !is_safe_relative_path(&envelope.path)
            {
                return Err(AssetError::Invalid("size_or_path".into()));
            }
            verify_envelope(envelope, root_trust).map_err(|_| AssetError::Trust)?;
            if sha256_hex(manifest_bytes) != envelope.sha256 {
                return Err(AssetError::Trust);
            }
            let m: AssetManifest = serde_json::from_slice(manifest_bytes)
                .map_err(|_| AssetError::Invalid("parse".into()))?;
            if m.sequence != envelope.sequence || m.schema_version != envelope.schema_version {
                return Err(AssetError::Invalid("sequence".into()));
            }
            let errors = validate_manifest(&m, APP_VERSION);
            if !errors.is_empty() {
                return Err(AssetError::Invalid(errors.join("; ")));
            }
            m
        } else {
            verify_manifest_bytes(manifest_bytes, envelope, root, current_seq)?
        };

        let pack = manifest
            .packs
            .iter()
            .find(|p| p.scope == scope)
            .or_else(|| manifest.packs.iter().find(|p| p.scope == "full"))
            .ok_or_else(|| AssetError::Invalid("pack_missing".into()))?;

        let delta_opt = if use_delta {
            current.0.as_ref().and_then(|m| {
                pack.deltas
                    .iter()
                    .find(|d| d.from == m.manifest_sha256 || d.from == pack.sha256 && false)
                    .cloned()
                    .map(|d| (d, m.clone()))
            })
        } else {
            None
        };

        // Archive checksum depends on whether this is delta or full.
        let (archive_sha, archive_len) = match &delta_opt {
            Some((d, _)) => (d.sha256.as_str(), d.bytes),
            None => (pack.sha256.as_str(), pack.bytes),
        };
        if archive_bytes.len() as u64 != archive_len || sha256_hex(archive_bytes) != archive_sha {
            return Err(AssetError::Trust);
        }

        let dir = self.assets_dir();
        std::fs::create_dir_all(dir.join("packs")).map_err(|_| AssetError::Io)?;
        let staging = dir.join(format!("staging-{}", uuid::Uuid::new_v4()));
        let _ = std::fs::remove_dir_all(&staging);
        let extract_res = (|| -> Result<(), AssetError> {
            if let Some((_d, old_marker)) = &delta_opt {
                let old_root = dir
                    .join("packs")
                    .join(format!("{}-{}", old_marker.pack_id, old_marker.sequence));
                if !old_root.is_dir() {
                    return Err(AssetError::Invalid("delta_base_missing".into()));
                }
                copy_dir_recursive(&old_root, &staging)?;
            }
            extract_archive(archive_bytes, &staging, &manifest)?;
            // Every file declared by the target pack must now exist with the manifest size.
            let expected = expected_files(&manifest);
            for f in &pack.files {
                let p = staging.join(f);
                let meta = std::fs::metadata(&p)
                    .map_err(|_| AssetError::Invalid("pack_file_missing".into()))?;
                if meta.len() != expected.get(f).copied().unwrap_or(0) {
                    return Err(AssetError::Invalid("pack_file_size".into()));
                }
            }
            Ok(())
        })();
        if let Err(e) = extract_res {
            let _ = std::fs::remove_dir_all(&staging);
            return Err(e);
        }

        let final_root = dir
            .join("packs")
            .join(format!("{}-{}", pack.id, manifest.sequence));
        let _ = std::fs::remove_dir_all(&final_root);
        std::fs::rename(&staging, &final_root).map_err(|_| {
            let _ = std::fs::remove_dir_all(&staging);
            AssetError::Io
        })?;

        let installed_at = now_utc_rfc3339();
        let marker = ActivePackMarker {
            pack_id: pack.id.clone(),
            scope: pack.scope.clone(),
            sequence: manifest.sequence,
            manifest_sha256: envelope.sha256.clone(),
            installed_at,
            bytes: pack.bytes,
        };
        let write_marker = || -> Result<(), AssetError> {
            let tmp_m = dir.join("current.marker.json.tmp");
            let tmp_e = dir.join("current.envelope.json.tmp");
            let tmp_f = dir.join("current.manifest.json.tmp");
            std::fs::write(
                &tmp_m,
                serde_json::to_vec(&marker).map_err(|_| AssetError::Io)?,
            )
            .map_err(|_| AssetError::Io)?;
            std::fs::write(
                &tmp_e,
                serde_json::to_vec(envelope).map_err(|_| AssetError::Io)?,
            )
            .map_err(|_| AssetError::Io)?;
            std::fs::write(&tmp_f, manifest_bytes).map_err(|_| AssetError::Io)?;
            std::fs::rename(&tmp_f, dir.join("current.manifest.json"))
                .map_err(|_| AssetError::Io)?;
            std::fs::rename(&tmp_e, dir.join("current.envelope.json"))
                .map_err(|_| AssetError::Io)?;
            std::fs::rename(&tmp_m, dir.join("current.marker.json")).map_err(|_| AssetError::Io)?;
            Ok(())
        };
        if let Err(e) = write_marker() {
            let _ = std::fs::remove_dir_all(&final_root);
            return Err(e);
        }

        {
            let mut inner = self.inner.write();
            inner.manifest = Some(manifest);
            inner.manifest_sha256 = envelope.sha256.clone();
            inner.marker = Some(marker.clone());
            inner.root = Some(final_root);
            inner.last_error = None;
        }
        self.cleanup_old_packs();
        Ok(marker)
    }

    fn cleanup_old_packs(&self) {
        let dir = self.assets_dir();
        let active = {
            let inner = self.inner.read();
            inner
                .marker
                .as_ref()
                .map(|m| format!("{}-{}", m.pack_id, m.sequence))
        };
        let packs_dir = dir.join("packs");
        let mut keep_previous: Option<(PathBuf, std::time::SystemTime)> = None;
        if let Ok(entries) = std::fs::read_dir(&packs_dir) {
            for e in entries.flatten() {
                let name = e.file_name().to_string_lossy().to_string();
                if Some(name.as_str()) == active.as_deref() {
                    continue;
                }
                if e.path().is_dir() {
                    let modified = e
                        .metadata()
                        .and_then(|m| m.modified())
                        .unwrap_or(std::time::SystemTime::UNIX_EPOCH);
                    if keep_previous.as_ref().is_none_or(|(_, t)| modified > *t) {
                        keep_previous = Some((e.path(), modified));
                    }
                }
            }
        }
        if let Ok(entries) = std::fs::read_dir(&packs_dir) {
            for e in entries.flatten() {
                let p = e.path();
                let keep_active = active
                    .as_deref()
                    .is_some_and(|a| p.file_name().and_then(|n| n.to_str()) == Some(a));
                let keep_prev = keep_previous.as_ref().is_some_and(|(pp, _)| pp == &p);
                if !keep_active && !keep_prev && p.is_dir() {
                    let _ = std::fs::remove_dir_all(p);
                }
            }
        }
        // Remove stale staging dirs.
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for e in entries.flatten() {
                let name = e.file_name().to_string_lossy().to_string();
                if name.starts_with("staging-") {
                    let _ = std::fs::remove_dir_all(e.path());
                }
            }
        }
    }

    /// Clears cached image files and state. Never touches pull records.
    pub fn clear_cache(&self) -> Result<(), AssetError> {
        let dir = self.assets_dir();
        if dir.exists() {
            std::fs::remove_dir_all(&dir).map_err(|_| AssetError::Io)?;
        }
        let mut inner = self.inner.write();
        inner.manifest = None;
        inner.manifest_sha256.clear();
        inner.marker = None;
        inner.root = None;
        inner.last_error = None;
        Ok(())
    }

    fn set_error(&self, error: impl Into<String>) {
        self.inner.write().last_error = Some(error.into());
    }

    pub fn is_downloading(&self) -> bool {
        self.downloading.load(Ordering::SeqCst)
    }

    /// Downloads and installs the best pack for `scope` ("featured" or "full"). Delta is
    /// attempted first when the active pack matches; any delta failure falls back to full.
    pub async fn update(
        &self,
        scope: &str,
        client: &reqwest::Client,
        cancel: Arc<AtomicBool>,
    ) -> Result<ActivePackMarker, AssetError> {
        if self.downloading.swap(true, Ordering::SeqCst) {
            return Err(AssetError::Invalid("busy".into()));
        }
        let result = self.update_inner(scope, client, cancel).await;
        self.downloading.store(false, Ordering::SeqCst);
        if let Err(e) = &result {
            self.set_error(e.to_string());
        }
        result
    }

    async fn update_inner(
        &self,
        scope: &str,
        client: &reqwest::Client,
        cancel: Arc<AtomicBool>,
    ) -> Result<ActivePackMarker, AssetError> {
        let base_str = self
            .update_base
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .ok_or(AssetError::NotConfigured)?;
        let mut base = url::Url::parse(base_str).map_err(|_| AssetError::BadConfig)?;
        if base.scheme() != "https" || base.host_str().is_none() {
            return Err(AssetError::BadConfig);
        }
        if !base.path().ends_with('/') {
            base.set_path(&format!("{}/", base.path()));
        }
        if cancel.load(Ordering::SeqCst) {
            return Err(AssetError::Cancelled);
        }
        let env_url = base
            .join("manifest.envelope.json")
            .map_err(|_| AssetError::BadConfig)?;
        let env_bytes = get_limited(client, env_url.as_str(), 16 * 1024).await?;
        let envelope: SignedEnvelope =
            serde_json::from_slice(&env_bytes).map_err(|_| AssetError::Trust)?;
        let root = self.trust.as_ref().ok_or(AssetError::Trust)?;
        verify_envelope(&envelope, root).map_err(|_| AssetError::Trust)?;
        if envelope.schema_version != ASSET_SCHEMA_VERSION {
            return Err(AssetError::Invalid("schema".into()));
        }
        if !is_safe_relative_path(&envelope.path) {
            return Err(AssetError::Invalid("path".into()));
        }
        let current_seq = self
            .inner
            .read()
            .marker
            .as_ref()
            .map(|m| m.sequence)
            .unwrap_or(0);
        let current_scope_full = self
            .inner
            .read()
            .marker
            .as_ref()
            .is_some_and(|m| m.scope == "full");
        if envelope.sequence <= current_seq
            && !(envelope.sequence == current_seq && current_scope_full && scope == "full")
            && (envelope.sequence < current_seq || current_scope_full)
        {
            return Err(AssetError::Stale);
        }
        let manifest_url = base
            .join(&envelope.path)
            .map_err(|_| AssetError::BadConfig)?;
        if manifest_url.host_str() != base.host_str() {
            return Err(AssetError::BadConfig);
        }
        let manifest_bytes =
            get_limited(client, manifest_url.as_str(), MAX_ASSET_MANIFEST_BYTES).await?;
        // Verify manifest signature/hash without rejecting same-sequence featured→full upgrade.
        let manifest: AssetManifest = if envelope.sequence == current_seq {
            let fresh_root = TrustRoot {
                key_id: root.key_id.clone(),
                public_key_hex: root.public_key_hex.clone(),
            };
            let mut probe_env = envelope.clone();
            probe_env.sequence = 0; // placeholder; direct verify below
            let _ = probe_env;
            if manifest_bytes.len() > MAX_ASSET_MANIFEST_BYTES
                || !json_depth_ok(&manifest_bytes, API_MAX_JSON_DEPTH)
            {
                return Err(AssetError::Invalid("size".into()));
            }
            verify_envelope(&envelope, &fresh_root).map_err(|_| AssetError::Trust)?;
            if sha256_hex(&manifest_bytes) != envelope.sha256 {
                return Err(AssetError::Trust);
            }
            let m: AssetManifest = serde_json::from_slice(&manifest_bytes)
                .map_err(|_| AssetError::Invalid("parse".into()))?;
            if m.sequence != envelope.sequence {
                return Err(AssetError::Invalid("sequence".into()));
            }
            let errors = validate_manifest(&m, APP_VERSION);
            if !errors.is_empty() {
                return Err(AssetError::Invalid(errors.join("; ")));
            }
            m
        } else {
            verify_manifest_bytes(&manifest_bytes, &envelope, root, current_seq)?
        };

        let pack = if scope == "full" {
            manifest
                .packs
                .iter()
                .find(|p| p.scope == "full")
                .or_else(|| manifest.packs.iter().find(|p| p.scope == "featured"))
        } else {
            manifest
                .packs
                .iter()
                .find(|p| p.scope == "featured")
                .or_else(|| manifest.packs.iter().find(|p| p.scope == "full"))
        }
        .ok_or_else(|| AssetError::Invalid("pack_missing".into()))?;

        // Try delta first when active manifest matches delta.from.
        let current_marker = self.inner.read().marker.clone();
        if let Some(marker) = current_marker {
            if let Some(delta) = pack
                .deltas
                .iter()
                .find(|d| d.from == marker.manifest_sha256)
            {
                if let Ok(delta_bytes) = self
                    .download_pack(
                        &base,
                        &delta.path,
                        delta.bytes,
                        &delta.sha256,
                        client,
                        &cancel,
                    )
                    .await
                {
                    match self.install_archive(
                        &manifest_bytes,
                        &envelope,
                        &pack.scope,
                        &delta_bytes,
                        true,
                    ) {
                        Ok(m) => return Ok(m),
                        Err(_) => { /* fall through to full */ }
                    }
                }
            }
        }
        let full_bytes = self
            .download_pack(&base, &pack.path, pack.bytes, &pack.sha256, client, &cancel)
            .await?;
        self.install_archive(&manifest_bytes, &envelope, &pack.scope, &full_bytes, false)
    }

    async fn download_pack(
        &self,
        base: &url::Url,
        path: &str,
        expected_bytes: u64,
        expected_sha: &str,
        client: &reqwest::Client,
        cancel: &AtomicBool,
    ) -> Result<Vec<u8>, AssetError> {
        if cancel.load(Ordering::SeqCst) {
            return Err(AssetError::Cancelled);
        }
        if !is_safe_relative_path(path) {
            return Err(AssetError::Invalid("path".into()));
        }
        let url = base.join(path).map_err(|_| AssetError::BadConfig)?;
        if url.host_str() != base.host_str() || url.scheme() != "https" {
            return Err(AssetError::BadConfig);
        }
        let max = (expected_bytes as usize).min(MAX_TOTAL_UNCOMPRESSED_BYTES as usize);
        let bytes = get_limited(client, url.as_str(), max.saturating_add(1)).await?;
        if cancel.load(Ordering::SeqCst) {
            return Err(AssetError::Cancelled);
        }
        if bytes.len() as u64 != expected_bytes || sha256_hex(&bytes) != expected_sha {
            return Err(AssetError::Trust);
        }
        Ok(bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::trust::test_support::{signed_envelope, test_key};
    use base64::Engine;
    use std::io::Write;

    fn png_bytes(w: u32, h: u32) -> Vec<u8> {
        let mut img = image::RgbaImage::new(w, h);
        for p in img.pixels_mut() {
            *p = image::Rgba([121, 215, 200, 255]);
        }
        let mut out = Vec::new();
        image::DynamicImage::ImageRgba8(img)
            .write_to(&mut Cursor::new(&mut out), image::ImageFormat::Png)
            .unwrap();
        out
    }

    fn make_zip(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut zip = zip::ZipWriter::new(&mut buf);
            let opts = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated);
            for (name, data) in files {
                zip.start_file(*name, opts).unwrap();
                zip.write_all(data).unwrap();
            }
            zip.finish().unwrap();
        }
        buf.into_inner()
    }

    struct Fixture {
        dir: tempfile::TempDir,
        store: AssetStore,
        signing: ed25519_dalek::SigningKey,
        root: TrustRoot,
        manifest_bytes: Vec<u8>,
        envelope: SignedEnvelope,
        full_zip: Vec<u8>,
        delta_zip: Vec<u8>,
        img1: Vec<u8>,
        img2: Vec<u8>,
    }

    fn fixture() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let (signing, root) = test_key(11);
        let img1 = png_bytes(8, 8);
        let img2 = png_bytes(8, 8);
        let full_files: Vec<(&str, &[u8])> = vec![
            ("resonator/1211/avatar-256.png", &img1),
            ("resonator/1211/portrait-1080.png", &img2),
        ];
        let full_zip = make_zip(&full_files);
        let delta_zip = make_zip(&[("resonator/1211/avatar-256.png", &img2)]);
        let full_sha = sha256_hex(&full_zip);
        let manifest = serde_json::json!({
            "schema_version": 1,
            "sequence": 7,
            "pack_version": "2026.12.25.1",
            "published_at": "2026-12-25T12:00:00Z",
            "min_app_version": "0.1.0",
            "packs": [{
                "id": "wuwa-art-full",
                "scope": "full",
                "bytes": full_zip.len(),
                "sha256": full_sha,
                "path": "packs/wuwa-art-full-7.zip",
                "deltas": [{
                    "from": "old-manifest-sha",
                    "path": "packs/delta.zip",
                    "bytes": delta_zip.len(),
                    "sha256": sha256_hex(&delta_zip)
                }],
                "files": ["resonator/1211/avatar-256.png", "resonator/1211/portrait-1080.png"]
            }],
            "assets": [
                {
                    "id": "resonator-1211-avatar",
                    "subject": {"type": "resonator", "id": 1211},
                    "role": "avatar",
                    "variants": [{"path": "resonator/1211/avatar-256.png", "width": 256, "height": 256, "bytes": img1.len()}],
                    "dominant_color": "#79D7C8",
                    "source": {"name": "self-drawn", "url": "https://example.invalid/source"},
                    "license_note": "test"
                },
                {
                    "id": "resonator-1211-portrait",
                    "subject": {"type": "resonator", "id": 1211},
                    "role": "portrait",
                    "variants": [{"path": "resonator/1211/portrait-1080.png", "width": 300, "height": 1080, "bytes": img2.len()}],
                    "focus": [0.5, 0.35]
                }
            ]
        });
        let manifest_bytes = serde_json::to_vec(&manifest).unwrap();
        let _env = signed_envelope(
            &signing,
            &root.key_id,
            1,
            7,
            &sha256_hex(&manifest_bytes),
            "asset-manifest.json",
        );
        let store = AssetStore {
            data_dir: dir.path().to_path_buf(),
            trust: Some(root.clone()),
            update_base: None,
            inner: parking_lot::RwLock::new(StoreInner {
                manifest: None,
                manifest_sha256: String::new(),
                marker: None,
                root: None,
                last_error: None,
            }),
            downloading: AtomicBool::new(false),
            builtin: HashMap::new(),
        };
        // Fix declared variant bytes to actual png sizes.
        let mut manifest_val: serde_json::Value = serde_json::from_slice(&manifest_bytes).unwrap();
        manifest_val["assets"][0]["variants"][0]["bytes"] = serde_json::json!(img1.len());
        manifest_val["assets"][1]["variants"][0]["bytes"] = serde_json::json!(img2.len());
        let manifest_bytes = serde_json::to_vec(&manifest_val).unwrap();
        let envelope = signed_envelope(
            &signing,
            &root.key_id,
            1,
            7,
            &sha256_hex(&manifest_bytes),
            "asset-manifest.json",
        );
        Fixture {
            dir,
            store,
            signing,
            root,
            manifest_bytes,
            envelope,
            full_zip,
            delta_zip,
            img1,
            img2,
        }
    }

    #[test]
    fn installs_verifies_resolves_and_cleans_cache() {
        let f = fixture();
        let manifest: AssetManifest = serde_json::from_slice(&f.manifest_bytes).unwrap();
        assert!(validate_manifest(&manifest, APP_VERSION).is_empty());

        let marker = f
            .store
            .install_archive(&f.manifest_bytes, &f.envelope, "full", &f.full_zip, false)
            .unwrap();
        assert_eq!(marker.sequence, 7);
        let resolved = f.store.resolve("resonator", "1211", "avatar").unwrap();
        assert!(resolved
            .url
            .starts_with("http://wuwa-asset.localhost/asset/resonator-1211-avatar"));
        let (bytes, ct) = f
            .store
            .read_asset_bytes("resonator-1211-avatar", 0)
            .unwrap();
        assert_eq!(ct, "image/png");
        assert_eq!(bytes, f.img1);
        let status = f.store.status();
        assert_eq!(status.resonators_count, 1);
        assert_eq!(status.assets_count, 2);

        // Reload from disk works.
        let f2 = AssetStore {
            data_dir: f.dir.path().to_path_buf(),
            trust: Some(f.root.clone()),
            update_base: None,
            inner: parking_lot::RwLock::new(StoreInner {
                manifest: None,
                manifest_sha256: String::new(),
                marker: None,
                root: None,
                last_error: None,
            }),
            downloading: AtomicBool::new(false),
            builtin: HashMap::new(),
        };
        f2.load();
        assert!(f2.resolve("resonator", "1211", "portrait").is_some());

        f.store.clear_cache().unwrap();
        assert!(f.store.resolve("resonator", "1211", "avatar").is_none());
        assert!(status.cache_limit_bytes > 0);
        let _ = (&f.signing, &f.delta_zip);
    }

    #[test]
    fn rejects_bad_hash_signature_and_rollback() {
        let f = fixture();
        // Wrong archive hash.
        let mut bad_zip = f.full_zip.clone();
        bad_zip.push(0);
        let err = f
            .store
            .install_archive(&f.manifest_bytes, &f.envelope, "full", &bad_zip, false)
            .unwrap_err();
        assert_eq!(err, AssetError::Trust);

        // Tampered manifest bytes.
        let mut bad_manifest = f.manifest_bytes.clone();
        bad_manifest.push(b' ');
        let err = f
            .store
            .install_archive(&bad_manifest, &f.envelope, "full", &f.full_zip, false)
            .unwrap_err();
        assert_eq!(err, AssetError::Trust);

        // Install valid, then reject an older sequence.
        f.store
            .install_archive(&f.manifest_bytes, &f.envelope, "full", &f.full_zip, false)
            .unwrap();
        let old_env = signed_envelope(
            &f.signing,
            &f.root.key_id,
            1,
            6,
            &sha256_hex(&f.manifest_bytes),
            "asset-manifest.json",
        );
        let err = f
            .store
            .install_archive(&f.manifest_bytes, &old_env, "full", &f.full_zip, false)
            .unwrap_err();
        assert!(matches!(
            err,
            AssetError::Trust | AssetError::Stale | AssetError::Invalid(_)
        ));
    }

    #[test]
    fn delta_install_overlays_previous_pack() {
        let f = fixture();
        f.store
            .install_archive(&f.manifest_bytes, &f.envelope, "full", &f.full_zip, false)
            .unwrap();
        // Build a new manifest (sequence 8) whose delta replaces the avatar image.
        let new_img = png_bytes(9, 9);
        let delta_zip = make_zip(&[("resonator/1211/avatar-256.png", &new_img)]);
        let old_marker = f.store.inner.read().marker.clone().unwrap();
        let manifest_val: serde_json::Value = serde_json::from_slice(&f.manifest_bytes).unwrap();
        let mut m2 = manifest_val.clone();
        m2["sequence"] = serde_json::json!(8);
        m2["assets"][0]["variants"][0]["bytes"] = serde_json::json!(new_img.len());
        m2["packs"][0]["deltas"] = serde_json::json!([{
            "from": old_marker.manifest_sha256,
            "path": "packs/delta-7-8.zip",
            "bytes": delta_zip.len(),
            "sha256": sha256_hex(&delta_zip)
        }]);
        let m2_bytes = serde_json::to_vec(&m2).unwrap();
        let env2 = signed_envelope(
            &f.signing,
            &f.root.key_id,
            1,
            8,
            &sha256_hex(&m2_bytes),
            "asset-manifest.json",
        );
        let marker = f
            .store
            .install_archive(&m2_bytes, &env2, "full", &delta_zip, true)
            .unwrap();
        assert_eq!(marker.sequence, 8);
        let (bytes, _) = f
            .store
            .read_asset_bytes("resonator-1211-avatar", 0)
            .unwrap();
        assert_eq!(bytes, new_img);
        // Inherited file from previous pack is preserved.
        let (portrait, _) = f
            .store
            .read_asset_bytes("resonator-1211-portrait", 0)
            .unwrap();
        assert_eq!(portrait, f.img2);
    }

    #[test]
    fn rejects_path_traversal_undeclared_files_and_non_images() {
        let f = fixture();
        let manifest: AssetManifest = serde_json::from_slice(&f.manifest_bytes).unwrap();
        let dest = f.dir.path().join("dest");

        // Traversal entry.
        let evil = make_zip(&[("../evil.png", &f.img1)]);
        assert_eq!(
            extract_archive(&evil, &dest, &manifest).unwrap_err(),
            AssetError::Invalid("zip_unexpected_file".into())
        );
        // Undeclared but safe-looking file.
        let extra = make_zip(&[("resonator/1211/other.png", &f.img1)]);
        assert_eq!(
            extract_archive(&extra, &dest, &manifest).unwrap_err(),
            AssetError::Invalid("zip_unexpected_file".into())
        );
        // Declared image path but wrong magic bytes.
        let fake = make_zip(&[("resonator/1211/avatar-256.png", b"not an image")]);
        assert!(matches!(
            extract_archive(&fake, &dest, &manifest).unwrap_err(),
            AssetError::Invalid(_)
        ));
    }

    #[test]
    fn manifest_validation_rejects_unsafe_paths_and_svg() {
        let mut m: AssetManifest = serde_json::from_slice(&fixture().manifest_bytes).unwrap();
        m.assets[0].variants[0].path = "resonator/1211/avatar.svg".into();
        m.packs[0].path = "../evil.zip".into();
        let errors = validate_manifest(&m, APP_VERSION);
        assert!(errors.iter().any(|e| e.contains("unsafe image path")));
        assert!(errors.iter().any(|e| e.contains("unsafe path")));
    }

    #[test]
    fn resolve_returns_none_without_installed_pack() {
        let f = fixture();
        assert!(f.store.resolve("resonator", "1211", "avatar").is_none());
        assert!(f.store.read_asset_bytes("x", 0).is_none());
        let _ = base64::engine::general_purpose::STANDARD.encode("x");
    }

    #[test]
    fn builtin_assets_resolve_and_serve_without_pack() {
        let dir = tempfile::tempdir().unwrap();
        let store = AssetStore::production(dir.path().to_path_buf());
        let status = store.status();
        assert!(status.builtin_assets >= 180);
        assert!(status.builtin_resonators >= 60);
        assert!(status.builtin_weapons >= 120);
        assert!(status.builtin_banners >= 1);
        assert_eq!(status.assets_count, 0);

        let avatar = store
            .resolve("resonator", "1211", "avatar")
            .expect("builtin avatar");
        assert_eq!(avatar.asset_id, "resonator-1211-avatar");
        assert!(avatar
            .url
            .starts_with("http://wuwa-asset.localhost/asset/resonator-1211-avatar?v=0"));
        let (bytes, ct) = store.read_asset_bytes(&avatar.asset_id, 0).unwrap();
        assert_eq!(ct, "image/webp");
        assert!(bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP");

        let portrait = store
            .resolve("resonator", "1211", "portrait")
            .expect("builtin portrait");
        assert!(portrait.height >= 720 && portrait.height <= 1080);
        assert!(portrait.width > 0);

        // Local art folder still has the highest priority.
        let art_dir = dir.path().join("art").join("resonator").join("1211");
        std::fs::create_dir_all(&art_dir).unwrap();
        std::fs::write(art_dir.join("avatar.png"), png_bytes(8, 8)).unwrap();
        let local = store.resolve("resonator", "1211", "avatar").unwrap();
        assert_eq!(local.asset_id, "local__resonator__avatar__1211");
        let (local_bytes, local_ct) = store.read_asset_bytes(&local.asset_id, 0).unwrap();
        assert_eq!(local_ct, "image/png");
        assert_eq!(local_bytes, png_bytes(8, 8));
    }

    #[test]
    fn local_art_folder_is_served_without_pack_and_survives_cache_clear() {
        let dir = tempfile::tempdir().unwrap();
        let store = AssetStore::production(dir.path().to_path_buf());
        let art_dir = dir.path().join("art").join("resonator").join("1211");
        std::fs::create_dir_all(&art_dir).unwrap();
        std::fs::write(art_dir.join("avatar.png"), png_bytes(8, 8)).unwrap();

        let status = store.status();
        assert_eq!(status.local_art_files, 1);
        assert!(status.local_art_dir.ends_with("art"));

        let resolved = store.resolve("resonator", "1211", "avatar").unwrap();
        assert_eq!(resolved.asset_id, "local__resonator__avatar__1211");
        assert!(resolved
            .url
            .contains("/asset/local__resonator__avatar__1211"));
        let (bytes, ct) = store.read_asset_bytes(&resolved.asset_id, 0).unwrap();
        assert_eq!(ct, "image/png");
        assert!(!bytes.is_empty());

        // Unsafe components never escape the local art folder.
        assert!(store.resolve("resonator", "../secret", "avatar").is_none());
        assert!(store
            .read_asset_bytes("local__resonator__avatar__../secret", 0)
            .is_none());
        assert!(store.resolve("resonator", "1211", "other").is_none());

        // Clearing downloaded cache must not remove the user's local images.
        store.clear_cache().unwrap();
        assert!(store.resolve("resonator", "1211", "avatar").is_some());
        assert!(art_dir.join("avatar.png").exists());
    }
}
