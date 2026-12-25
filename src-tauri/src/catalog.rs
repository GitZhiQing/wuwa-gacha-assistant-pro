//! Signed declarative catalog: schema, validation, baseline fallback, atomic install
//! and update verification. Catalog data never supplies network endpoints or code.

use crate::constants::{
    API_MAX_JSON_DEPTH, APP_VERSION, CATALOG_SCHEMA_VERSION, MAX_CATALOG_BYTES,
};
use crate::diag::now_utc_rfc3339;
use crate::net::{get_limited, NetError};
use crate::trust::{is_safe_relative_path, verify_envelope, SignedEnvelope, TrustRoot};
use crate::util::{json_depth_ok, sha256_hex};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;

const BASELINE_JSON: &str = include_str!("../../catalog/baseline.json");

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Catalog {
    pub schema_version: u32,
    pub sequence: u64,
    pub catalog_version: String,
    pub published_at: String,
    pub min_app_version: String,
    #[serde(default)]
    pub game_version: String,
    #[serde(default)]
    pub servers: Vec<ServerEntry>,
    #[serde(default)]
    pub pool_types: Vec<PoolType>,
    #[serde(default)]
    pub resources: Vec<ResourceEntry>,
    #[serde(default)]
    pub rosters: Vec<Roster>,
    #[serde(default)]
    pub rule_packs: Vec<RulePack>,
    #[serde(default)]
    pub banners: Vec<Banner>,
    #[serde(default)]
    pub sources: Vec<SourceEntry>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ServerEntry {
    pub id: String,
    pub region: String,
    pub timezone: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PoolType {
    pub id: u32,
    pub key: String,
    pub resource_kind: String,
    #[serde(default)]
    pub display_name: BTreeMap<String, String>,
    #[serde(default)]
    pub fetch_enabled: BTreeMap<String, bool>,
    #[serde(default)]
    pub default_rule_pack: Option<String>,
}

impl PoolType {
    pub fn display_name_for(&self, lang: &str) -> String {
        self.display_name
            .get(lang)
            .or_else(|| self.display_name.get("zh-Hans"))
            .or_else(|| self.display_name.get("en"))
            .cloned()
            .unwrap_or_else(|| self.key.clone())
    }

    pub fn fetch_enabled_for(&self, region: &str) -> bool {
        self.fetch_enabled.get(region).copied().unwrap_or(false)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ResourceEntry {
    pub id: i64,
    /// "resonator" or "weapon"
    pub kind: String,
    #[serde(default)]
    pub rarity: u32,
    #[serde(default)]
    pub name: BTreeMap<String, String>,
    #[serde(default)]
    pub aliases: Vec<String>,
}

impl ResourceEntry {
    pub fn name_for(&self, lang: &str) -> Option<String> {
        self.name
            .get(lang)
            .or_else(|| self.name.get("zh-Hans"))
            .or_else(|| self.name.get("en"))
            .filter(|value| !value.trim().is_empty())
            .cloned()
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Roster {
    pub id: String,
    #[serde(default)]
    pub resource_ids: Vec<i64>,
}

impl Roster {
    pub fn contains(&self, resource_id: i64) -> bool {
        self.resource_ids.contains(&resource_id)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RuleStatus {
    Confirmed,
    Provisional,
    Unknown,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FeaturedPolicy {
    CoinFlipWithGuarantee,
    GuaranteedFeatured,
    NoFeatured,
    Selectable,
    Unknown,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CarryMode {
    Group,
    None,
    Unknown,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Carry {
    pub mode: CarryMode,
    #[serde(default)]
    pub group: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RulePack {
    pub id: String,
    pub status: RuleStatus,
    #[serde(default)]
    pub hard_pity: Option<u32>,
    pub featured_policy: FeaturedPolicy,
    pub carry: Carry,
    #[serde(default)]
    pub standard_roster: Option<String>,
    #[serde(default)]
    pub sources: Vec<String>,
}

impl RulePack {
    pub fn is_confirmed(&self) -> bool {
        self.status == RuleStatus::Confirmed
    }

    /// A rule pack can drive inference only when every policy input is known.
    pub fn inference_ready(&self) -> bool {
        self.is_confirmed()
            && self.featured_policy != FeaturedPolicy::Unknown
            && self.carry.mode != CarryMode::Unknown
            && (self.carry.mode != CarryMode::Group
                || self.carry.group.as_deref().is_some_and(|g| !g.is_empty()))
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Verification {
    Confirmed,
    Provisional,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RunKind {
    Debut,
    Rerun,
    Special,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Attribution {
    pub strategy: String,
    pub scope: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Banner {
    pub id: String,
    pub pool_type: u32,
    pub region: String,
    #[serde(default)]
    pub version: String,
    pub verification: Verification,
    #[serde(default)]
    pub title: BTreeMap<String, String>,
    pub run_kind: RunKind,
    #[serde(default)]
    pub rerun_ordinal: Option<u32>,
    pub starts_at: String,
    pub ends_at: String,
    #[serde(default)]
    pub featured_five_star_ids: Vec<i64>,
    #[serde(default)]
    pub featured_four_star_ids: Vec<i64>,
    #[serde(default)]
    pub attribution: Option<Attribution>,
    pub rule_pack: String,
    #[serde(default)]
    pub sources: Vec<String>,
}

impl Banner {
    pub fn title_for(&self, lang: &str) -> String {
        self.title
            .get(lang)
            .or_else(|| self.title.get("zh-Hans"))
            .or_else(|| self.title.get("en"))
            .cloned()
            .unwrap_or_else(|| self.id.clone())
    }

    pub fn start_utc(&self) -> Option<DateTime<Utc>> {
        DateTime::parse_from_rfc3339(&self.starts_at)
            .ok()
            .map(|d| d.with_timezone(&Utc))
    }

    pub fn end_utc(&self) -> Option<DateTime<Utc>> {
        DateTime::parse_from_rfc3339(&self.ends_at)
            .ok()
            .map(|d| d.with_timezone(&Utc))
    }

    pub fn contains(&self, at: DateTime<Utc>) -> bool {
        match (self.start_utc(), self.end_utc()) {
            (Some(s), Some(e)) => at >= s && at < e,
            _ => false,
        }
    }

    pub fn overlaps(&self, other: &Banner) -> bool {
        match (
            self.start_utc(),
            self.end_utc(),
            other.start_utc(),
            other.end_utc(),
        ) {
            (Some(a), Some(b), Some(c), Some(d)) => a < d && c < b,
            _ => false,
        }
    }

    pub fn has_featured_resource_strategy(&self) -> bool {
        self.attribution
            .as_ref()
            .is_some_and(|a| a.strategy == "featured_resource" && a.scope == "five_star")
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SourceEntry {
    pub id: String,
    pub kind: String,
    pub url: String,
    #[serde(default)]
    pub retrieved_at: Option<String>,
}

impl Catalog {
    pub fn pool_type(&self, id: u32) -> Option<&PoolType> {
        self.pool_types.iter().find(|p| p.id == id)
    }

    pub fn resource(&self, id: i64) -> Option<&ResourceEntry> {
        self.resources.iter().find(|r| r.id == id)
    }

    pub fn resource_name(&self, id: i64, lang: &str) -> Option<String> {
        self.resource(id).and_then(|r| r.name_for(lang))
    }

    pub fn rule_pack(&self, id: &str) -> Option<&RulePack> {
        self.rule_packs.iter().find(|r| r.id == id)
    }

    pub fn roster(&self, id: &str) -> Option<&Roster> {
        self.rosters.iter().find(|r| r.id == id)
    }

    pub fn banner(&self, id: &str) -> Option<&Banner> {
        self.banners.iter().find(|b| b.id == id)
    }

    pub fn server(&self, id: &str) -> Option<&ServerEntry> {
        self.servers.iter().find(|s| s.id == id)
    }

    pub fn source(&self, id: &str) -> Option<&SourceEntry> {
        self.sources.iter().find(|s| s.id == id)
    }

    pub fn pool_type_name(&self, id: u32, lang: &str) -> String {
        self.pool_type(id)
            .map(|p| p.display_name_for(lang))
            .unwrap_or_else(|| format!("未知池类型 #{id}"))
    }

    /// Banners for a pool type + region active at a given UTC instant.
    pub fn banners_covering(
        &self,
        pool_type: u32,
        region: &str,
        at: DateTime<Utc>,
    ) -> Vec<&Banner> {
        self.banners
            .iter()
            .filter(|b| b.pool_type == pool_type && b.region == region && b.contains(at))
            .collect()
    }

    pub fn official_source_exists(&self, source_id: &str) -> bool {
        self.source(source_id).is_some_and(|s| s.kind == "official")
    }
}

pub fn baseline_catalog() -> Result<Catalog, String> {
    let catalog: Catalog =
        serde_json::from_str(BASELINE_JSON).map_err(|e| format!("baseline parse: {e}"))?;
    let errors = validate_catalog(&catalog, APP_VERSION);
    if errors.is_empty() {
        Ok(catalog)
    } else {
        Err(format!("baseline catalog invalid: {}", errors.join("; ")))
    }
}

/// Test-only structural catalog based on the real bundled snapshot (keeps resources,
/// pool types, rule packs and sources; clears real banners and installs test fixtures).
#[cfg(test)]
pub(crate) fn test_catalog_skeleton() -> Catalog {
    let mut c = baseline_catalog().expect("bundled baseline must be valid");
    c.sequence = 0;
    c.catalog_version = "test-baseline".into();
    c.banners.clear();
    c.rosters = vec![
        Roster {
            id: "standard-resonators".into(),
            resource_ids: vec![101, 102],
        },
        Roster {
            id: "standard-weapons".into(),
            resource_ids: vec![301, 302],
        },
    ];
    let fixtures: &[(i64, &str, u32, &str)] = &[
        (101, "resonator", 5, "测试角色甲"),
        (102, "resonator", 5, "测试角色乙"),
        (111, "weapon", 5, "测试武器甲"),
        (201, "resonator", 5, "测试角色丙"),
        (202, "resonator", 5, "测试角色丁"),
        (301, "weapon", 5, "测试武器乙"),
        (302, "weapon", 5, "测试武器丙"),
        (900101, "resonator", 5, "测试角色戊"),
        (900102, "resonator", 5, "测试角色己"),
    ];
    for (id, kind, rarity, name) in fixtures {
        if c.resources.iter().any(|r| r.id == *id) {
            continue;
        }
        c.resources.push(ResourceEntry {
            id: *id,
            kind: (*kind).into(),
            rarity: *rarity,
            name: BTreeMap::from([
                ("zh-Hans".to_string(), (*name).to_string()),
                ("en".to_string(), format!("Test {id}")),
            ]),
            aliases: vec![],
        });
    }
    c
}

pub fn validate_catalog(catalog: &Catalog, app_version: &str) -> Vec<String> {
    let mut errors = Vec::new();
    if catalog.schema_version != CATALOG_SCHEMA_VERSION {
        errors.push(format!(
            "unsupported schema_version {} (supported {})",
            catalog.schema_version, CATALOG_SCHEMA_VERSION
        ));
    }
    if catalog.catalog_version.trim().is_empty() {
        errors.push("catalog_version must not be empty".into());
    }
    if DateTime::parse_from_rfc3339(&catalog.published_at).is_err() {
        errors.push("published_at must be RFC3339 with offset".into());
    }
    match semver::Version::parse(&catalog.min_app_version) {
        Ok(min) => match semver::Version::parse(app_version) {
            Ok(cur) if min > cur => errors.push(format!(
                "catalog requires app version {min} but current is {cur}"
            )),
            Ok(_) => {}
            Err(_) => errors.push("current app version is not semver".into()),
        },
        Err(_) => errors.push("min_app_version is not semver".into()),
    }

    let mut server_ids = HashSet::new();
    for s in &catalog.servers {
        if s.id.trim().is_empty() || !server_ids.insert(s.id.clone()) {
            errors.push(format!("duplicate or empty server id '{}'", s.id));
        }
        if !matches!(s.region.as_str(), "cn" | "global") {
            errors.push(format!(
                "server '{}' has unknown region '{}'",
                s.id, s.region
            ));
        }
        if s.timezone.parse::<chrono_tz::Tz>().is_err() {
            errors.push(format!(
                "server '{}' has unknown timezone '{}'",
                s.id, s.timezone
            ));
        }
    }

    let mut source_map: HashMap<&str, &SourceEntry> = HashMap::new();
    for s in &catalog.sources {
        if s.id.trim().is_empty() || source_map.insert(s.id.as_str(), s).is_some() {
            errors.push(format!("duplicate or empty source id '{}'", s.id));
        }
        if s.kind.trim().is_empty() {
            errors.push(format!("source '{}' has empty kind", s.id));
        }
        match url::Url::parse(&s.url) {
            Ok(u)
                if matches!(u.scheme(), "http" | "https")
                    && u.host_str().is_some()
                    && s.url.len() <= 2048 => {}
            _ => errors.push(format!("source '{}' has invalid http(s) url", s.id)),
        }
    }
    let source_valid = |id: &str| source_map.get(id).is_some_and(|s| s.kind == "official");

    let mut resource_map: HashMap<i64, &ResourceEntry> = HashMap::new();
    for r in &catalog.resources {
        if r.id < 0 {
            errors.push(format!("resource {} has invalid id", r.id));
        }
        if !matches!(r.kind.as_str(), "resonator" | "weapon") {
            errors.push(format!("resource {} has unknown kind '{}'", r.id, r.kind));
        }
        if !(3..=5).contains(&r.rarity) {
            errors.push(format!("resource {} has invalid rarity {}", r.id, r.rarity));
        }
        if r.name_for("zh-Hans").is_none() && r.name_for("en").is_none() {
            errors.push(format!("resource {} has no display name", r.id));
        }
        if resource_map.insert(r.id, r).is_some() {
            errors.push(format!("duplicate resource id {}", r.id));
        }
    }
    if resource_map.len() < 180 {
        errors.push(format!(
            "resource registry too small ({} entries)",
            resource_map.len()
        ));
    }

    let mut roster_ids = HashSet::new();
    for r in &catalog.rosters {
        if r.id.trim().is_empty() || !roster_ids.insert(r.id.clone()) {
            errors.push(format!("duplicate or empty roster id '{}'", r.id));
        }
        if r.resource_ids.is_empty() {
            errors.push(format!("roster '{}' is empty", r.id));
        }
        for rid in &r.resource_ids {
            match resource_map.get(rid) {
                None => errors.push(format!(
                    "roster '{}' references unknown resource {}",
                    r.id, rid
                )),
                Some(resource) => {
                    if resource.rarity != 5 {
                        errors.push(format!("roster '{}' resource {} must be 5-star", r.id, rid));
                    }
                    let expected_kind = if r.id.contains("weapon") {
                        Some("weapon")
                    } else if r.id.contains("resonator") {
                        Some("resonator")
                    } else {
                        None
                    };
                    if let Some(kind) = expected_kind {
                        if resource.kind != kind {
                            errors.push(format!(
                                "roster '{}' resource {} kind '{}' does not match '{}'",
                                r.id, rid, resource.kind, kind
                            ));
                        }
                    }
                }
            }
        }
    }
    let standard_resource_ids: HashSet<i64> = catalog
        .rosters
        .iter()
        .flat_map(|r| r.resource_ids.iter().copied())
        .collect();

    let mut rule_ids = HashSet::new();
    for r in &catalog.rule_packs {
        if r.id.trim().is_empty() || !rule_ids.insert(r.id.clone()) {
            errors.push(format!("duplicate or empty rule pack id '{}'", r.id));
        }
        if let Some(roster) = &r.standard_roster {
            if !roster_ids.contains(roster) {
                errors.push(format!(
                    "rule pack '{}' references unknown roster '{}'",
                    r.id, roster
                ));
            }
        }
        for src in &r.sources {
            if !source_map.contains_key(src.as_str()) {
                errors.push(format!(
                    "rule pack '{}' references unknown source '{}'",
                    r.id, src
                ));
            }
        }
        match r.status {
            RuleStatus::Confirmed => {
                if r.sources.is_empty() || !r.sources.iter().any(|s| source_valid(s)) {
                    errors.push(format!(
                        "confirmed rule pack '{}' needs an official source",
                        r.id
                    ));
                }
                if r.hard_pity.is_none() {
                    errors.push(format!(
                        "confirmed rule pack '{}' must declare hard_pity",
                        r.id
                    ));
                }
                if r.featured_policy == FeaturedPolicy::Unknown {
                    errors.push(format!(
                        "confirmed rule pack '{}' has unknown featured_policy",
                        r.id
                    ));
                }
                if r.carry.mode == CarryMode::Unknown {
                    errors.push(format!(
                        "confirmed rule pack '{}' has unknown carry mode",
                        r.id
                    ));
                }
                if r.featured_policy == FeaturedPolicy::CoinFlipWithGuarantee
                    && r.standard_roster.is_none()
                {
                    errors.push(format!(
                        "confirmed coin-flip rule pack '{}' needs standard_roster",
                        r.id
                    ));
                }
                if r.carry.mode == CarryMode::Group
                    && r.carry
                        .group
                        .as_deref()
                        .map(str::trim)
                        .unwrap_or("")
                        .is_empty()
                {
                    errors.push(format!("rule pack '{}' carry group is empty", r.id));
                }
            }
            RuleStatus::Provisional | RuleStatus::Unknown => {
                if r.hard_pity.is_some()
                    || r.featured_policy != FeaturedPolicy::Unknown
                    || r.carry.mode != CarryMode::Unknown
                    || r.standard_roster.is_some()
                {
                    errors.push(format!(
                        "unconfirmed rule pack '{}' must keep rule values null/unknown",
                        r.id
                    ));
                }
            }
        }
    }

    let mut pool_ids = HashSet::new();
    let mut pool_keys = HashSet::new();
    for p in &catalog.pool_types {
        if !pool_ids.insert(p.id) {
            errors.push(format!("duplicate pool type id {}", p.id));
        }
        if p.key.trim().is_empty() || !pool_keys.insert(p.key.clone()) {
            errors.push(format!("duplicate or empty pool type key '{}'", p.key));
        }
        if !matches!(p.resource_kind.as_str(), "resonator" | "weapon") {
            errors.push(format!("pool type {} has unknown resource_kind", p.id));
        }
        if p.display_name.is_empty() {
            errors.push(format!("pool type {} has no display_name", p.id));
        }
        for region in p.fetch_enabled.keys() {
            if !matches!(region.as_str(), "cn" | "global") {
                errors.push(format!(
                    "pool type {} has unknown fetch region '{}'",
                    p.id, region
                ));
            }
        }
        if let Some(rp) = &p.default_rule_pack {
            if !rule_ids.contains(rp) {
                errors.push(format!(
                    "pool type {} references unknown rule pack '{}'",
                    p.id, rp
                ));
            }
        }
    }

    let mut banner_ids = HashSet::new();
    let mut parsed_banners: Vec<(&Banner, DateTime<Utc>, DateTime<Utc>)> = Vec::new();
    for b in &catalog.banners {
        if b.id.trim().is_empty() || !banner_ids.insert(b.id.clone()) {
            errors.push(format!("duplicate or empty banner id '{}'", b.id));
        }
        if !pool_ids.contains(&b.pool_type) {
            errors.push(format!(
                "banner '{}' references unknown pool type {}",
                b.id, b.pool_type
            ));
        }
        if !matches!(b.region.as_str(), "cn" | "global") {
            errors.push(format!(
                "banner '{}' has unknown region '{}'",
                b.id, b.region
            ));
        }
        if !rule_ids.contains(&b.rule_pack) {
            errors.push(format!(
                "banner '{}' references unknown rule pack '{}'",
                b.id, b.rule_pack
            ));
        }
        for src in &b.sources {
            if !source_map.contains_key(src.as_str()) {
                errors.push(format!(
                    "banner '{}' references unknown source '{}'",
                    b.id, src
                ));
            }
        }
        if b.title.is_empty() {
            errors.push(format!("banner '{}' has no title", b.id));
        }
        if b.verification == Verification::Confirmed {
            if b.sources.is_empty() || !b.sources.iter().any(|s| source_valid(s)) {
                errors.push(format!(
                    "confirmed banner '{}' needs an official source",
                    b.id
                ));
            }
            if b.featured_five_star_ids.is_empty() {
                errors.push(format!(
                    "confirmed banner '{}' must declare featured_five_star_ids",
                    b.id
                ));
            }
        }
        for (rid, expected_rarity, is_five) in b
            .featured_five_star_ids
            .iter()
            .map(|id| (*id, 5u32, true))
            .chain(b.featured_four_star_ids.iter().map(|id| (*id, 4u32, false)))
        {
            match resource_map.get(&rid) {
                None => errors.push(format!(
                    "banner '{}' references unknown resource {}",
                    b.id, rid
                )),
                Some(resource) => {
                    if let Some(pool) = catalog.pool_type(b.pool_type) {
                        if resource.kind != pool.resource_kind {
                            errors.push(format!(
                                "banner '{}' resource {} kind '{}' does not match pool kind '{}'",
                                b.id, rid, resource.kind, pool.resource_kind
                            ));
                        }
                    }
                    if resource.rarity != expected_rarity {
                        errors.push(format!(
                            "banner '{}' resource {} must be {}-star",
                            b.id, rid, expected_rarity
                        ));
                    }
                    if is_five
                        && !matches!(b.pool_type, 3 | 4)
                        && standard_resource_ids.contains(&rid)
                    {
                        errors.push(format!(
                            "banner '{}' featured five-star {} overlaps standard roster",
                            b.id, rid
                        ));
                    }
                }
            }
        }
        match (b.run_kind.clone(), b.rerun_ordinal) {
            (RunKind::Rerun, Some(0)) => {
                errors.push(format!("banner '{}' rerun_ordinal must be >= 1", b.id));
            }
            (RunKind::Debut | RunKind::Special, Some(_)) => {
                errors.push(format!(
                    "banner '{}' may only set rerun_ordinal when run_kind=rerun",
                    b.id
                ));
            }
            _ => {}
        }
        if let Some(attr) = &b.attribution {
            if !(attr.strategy == "featured_resource" && attr.scope == "five_star") {
                errors.push(format!(
                    "banner '{}' uses unsupported attribution strategy",
                    b.id
                ));
            }
        }
        let start = DateTime::parse_from_rfc3339(&b.starts_at)
            .map(|d| d.with_timezone(&Utc))
            .ok();
        let end = DateTime::parse_from_rfc3339(&b.ends_at)
            .map(|d| d.with_timezone(&Utc))
            .ok();
        match (start, end) {
            (Some(s), Some(e)) if e > s => parsed_banners.push((b, s, e)),
            (Some(_), Some(_)) => {
                errors.push(format!("banner '{}' ends_at must be after starts_at", b.id))
            }
            _ => errors.push(format!(
                "banner '{}' starts_at/ends_at must be RFC3339 with explicit offset",
                b.id
            )),
        }
    }

    for i in 0..parsed_banners.len() {
        for j in (i + 1)..parsed_banners.len() {
            let (a, a_start, a_end) = parsed_banners[i];
            let (b, b_start, b_end) = parsed_banners[j];
            if a.pool_type == b.pool_type
                && a.region == b.region
                && a_start < b_end
                && b_start < a_end
                && (!a.has_featured_resource_strategy() || !b.has_featured_resource_strategy())
            {
                errors.push(format!(
                        "overlapping banners '{}' and '{}' must declare featured_resource/five_star attribution",
                        a.id, b.id
                    ));
            }
        }
    }

    errors
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CatalogSource {
    Installed,
    Local,
    Baseline,
}

#[derive(Clone, Debug)]
pub struct LoadedCatalog {
    pub catalog: Catalog,
    pub source: CatalogSource,
    pub degraded: bool,
    pub sha256: String,
    pub key_id: String,
    pub installed_at: String,
}

impl LoadedCatalog {
    pub fn from_baseline(catalog: Catalog) -> Self {
        let sha256 = sha256_hex(BASELINE_JSON.as_bytes());
        Self {
            catalog,
            source: CatalogSource::Baseline,
            degraded: false,
            sha256,
            key_id: "baseline".to_string(),
            installed_at: now_utc_rfc3339(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CatalogUpdateError {
    NotConfigured,
    BadConfig,
    Network,
    Http(u16),
    TooLarge,
    Trust,
    Stale,
    Invalid(String),
    Incompatible(String),
    Io,
}

impl std::fmt::Display for CatalogUpdateError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CatalogUpdateError::NotConfigured => write!(f, "未配置卡池目录更新源"),
            CatalogUpdateError::BadConfig => write!(f, "目录更新源配置无效"),
            CatalogUpdateError::Network => write!(f, "网络不可用"),
            CatalogUpdateError::Http(_) => write!(f, "目录更新服务返回异常"),
            CatalogUpdateError::TooLarge => write!(f, "目录文件超过大小限制"),
            CatalogUpdateError::Trust => write!(f, "目录签名校验失败"),
            CatalogUpdateError::Stale => write!(f, "目录版本未高于当前版本"),
            CatalogUpdateError::Invalid(_) => write!(f, "目录内容校验失败"),
            CatalogUpdateError::Incompatible(_) => write!(f, "目录需要更新客户端"),
            CatalogUpdateError::Io => write!(f, "目录安装失败"),
        }
    }
}

impl From<NetError> for CatalogUpdateError {
    fn from(e: NetError) -> Self {
        match e {
            NetError::TooLarge => CatalogUpdateError::TooLarge,
            NetError::Status(c) => CatalogUpdateError::Http(c),
            _ => CatalogUpdateError::Network,
        }
    }
}

pub struct CatalogManager {
    pub data_dir: PathBuf,
    pub trust: Option<TrustRoot>,
    pub update_base: Option<String>,
}

impl CatalogManager {
    pub fn production(data_dir: PathBuf) -> Self {
        Self {
            data_dir,
            trust: TrustRoot::catalog(),
            update_base: crate::constants::CATALOG_UPDATE_BASE_URL.map(str::to_string),
        }
    }

    fn current_paths(&self) -> (PathBuf, PathBuf) {
        (
            self.data_dir.join("catalog").join("current.json"),
            self.data_dir.join("catalog").join("current.envelope.json"),
        )
    }

    /// Loads the installed catalog when present and valid, otherwise falls back to
    /// the bundled baseline and marks the app degraded.
    pub fn load(&self) -> LoadedCatalog {
        let mut failure = false;
        if self.local_paths().0.exists() {
            match self.try_load_local() {
                Ok(loaded) => return loaded,
                Err(_) => failure = true,
            }
        }
        if self.current_paths().0.exists() {
            match self.try_load_installed() {
                Ok(loaded) => return loaded,
                Err(_) => failure = true,
            }
        }
        match baseline_catalog() {
            Ok(c) => {
                let mut loaded = LoadedCatalog::from_baseline(c);
                // A missing catalog is the normal baseline state; only an existing file
                // that fails validation is marked degraded.
                loaded.degraded = failure;
                loaded
            }
            Err(_) => panic!("built-in catalog baseline is invalid"),
        }
    }

    fn local_paths(&self) -> (PathBuf, PathBuf) {
        (
            self.data_dir.join("catalog").join("local.json"),
            self.data_dir.join("catalog").join("local.meta.json"),
        )
    }

    fn try_load_local(&self) -> Result<LoadedCatalog, CatalogUpdateError> {
        let (path, meta_path) = self.local_paths();
        let bytes = std::fs::read(&path).map_err(|_| CatalogUpdateError::Io)?;
        if bytes.len() > MAX_CATALOG_BYTES || !json_depth_ok(&bytes, API_MAX_JSON_DEPTH) {
            return Err(CatalogUpdateError::Invalid("size or depth".into()));
        }
        let catalog: Catalog = serde_json::from_slice(&bytes)
            .map_err(|e| CatalogUpdateError::Invalid(e.to_string()))?;
        let errors = validate_catalog(&catalog, APP_VERSION);
        if !errors.is_empty() {
            let text = errors.join("; ");
            if text.contains("requires app version") {
                return Err(CatalogUpdateError::Incompatible(text));
            }
            return Err(CatalogUpdateError::Invalid(text));
        }
        let installed_at = std::fs::read(&meta_path)
            .ok()
            .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
            .and_then(|v| {
                v.get("installed_at")
                    .and_then(|x| x.as_str())
                    .map(str::to_string)
            })
            .unwrap_or_else(now_utc_rfc3339);
        Ok(LoadedCatalog {
            catalog,
            source: CatalogSource::Local,
            degraded: false,
            sha256: sha256_hex(&bytes),
            key_id: "local".to_string(),
            installed_at,
        })
    }

    /// Imports an unsigned local catalog JSON for personal use. No network or signature is
    /// involved; the same schema/reference validation as the baseline still applies.
    pub fn import_local(&self, bytes: &[u8]) -> Result<LoadedCatalog, CatalogUpdateError> {
        if bytes.len() > MAX_CATALOG_BYTES || !json_depth_ok(bytes, API_MAX_JSON_DEPTH) {
            return Err(CatalogUpdateError::Invalid("size or depth".into()));
        }
        let catalog: Catalog = serde_json::from_slice(bytes)
            .map_err(|e| CatalogUpdateError::Invalid(e.to_string()))?;
        let errors = validate_catalog(&catalog, APP_VERSION);
        if !errors.is_empty() {
            let text = errors.join("; ");
            if text.contains("requires app version") {
                return Err(CatalogUpdateError::Incompatible(text));
            }
            return Err(CatalogUpdateError::Invalid(text));
        }
        let dir = self.data_dir.join("catalog");
        std::fs::create_dir_all(&dir).map_err(|_| CatalogUpdateError::Io)?;
        let (data_path, meta_path) = self.local_paths();
        let data_tmp = dir.join("local.json.tmp");
        let meta_tmp = dir.join("local.meta.json.tmp");
        std::fs::write(&data_tmp, bytes).map_err(|_| CatalogUpdateError::Io)?;
        let meta = serde_json::json!({
            "installed_at": now_utc_rfc3339(),
            "sequence": catalog.sequence,
            "catalog_version": catalog.catalog_version,
        });
        std::fs::write(&meta_tmp, meta.to_string()).map_err(|_| CatalogUpdateError::Io)?;
        std::fs::rename(&data_tmp, &data_path).map_err(|_| CatalogUpdateError::Io)?;
        std::fs::rename(&meta_tmp, &meta_path).map_err(|_| CatalogUpdateError::Io)?;
        self.try_load_local()
    }

    /// Restores the built-in baseline for personal local mode.
    pub fn reset_local(&self) -> Result<(), CatalogUpdateError> {
        let (local_data, local_meta) = self.local_paths();
        let (current_data, current_env) = self.current_paths();
        for path in [local_data, local_meta, current_data, current_env] {
            match std::fs::remove_file(path) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(_) => return Err(CatalogUpdateError::Io),
            }
        }
        Ok(())
    }

    fn try_load_installed(&self) -> Result<LoadedCatalog, CatalogUpdateError> {
        let (data_path, env_path) = self.current_paths();
        let bytes = std::fs::read(&data_path).map_err(|_| CatalogUpdateError::Io)?;
        let env_bytes = std::fs::read(&env_path).map_err(|_| CatalogUpdateError::Io)?;
        if bytes.len() > MAX_CATALOG_BYTES || env_bytes.len() > 16 * 1024 {
            return Err(CatalogUpdateError::TooLarge);
        }
        let root = self.trust.as_ref().ok_or(CatalogUpdateError::Trust)?;
        let envelope: SignedEnvelope =
            serde_json::from_slice(&env_bytes).map_err(|_| CatalogUpdateError::Trust)?;
        verify_envelope(&envelope, root).map_err(|_| CatalogUpdateError::Trust)?;
        if envelope.schema_version != CATALOG_SCHEMA_VERSION {
            return Err(CatalogUpdateError::Incompatible(
                "envelope schema".to_string(),
            ));
        }
        if envelope.sequence == 0 {
            return Err(CatalogUpdateError::Invalid("sequence".into()));
        }
        if sha256_hex(&bytes) != envelope.sha256 {
            return Err(CatalogUpdateError::Trust);
        }
        if !json_depth_ok(&bytes, 64) {
            return Err(CatalogUpdateError::Invalid("depth".into()));
        }
        let catalog: Catalog = serde_json::from_slice(&bytes)
            .map_err(|e| CatalogUpdateError::Invalid(e.to_string()))?;
        if catalog.sequence != envelope.sequence {
            return Err(CatalogUpdateError::Invalid("sequence mismatch".into()));
        }
        let errors = validate_catalog(&catalog, APP_VERSION);
        if !errors.is_empty() {
            return Err(CatalogUpdateError::Invalid(errors.join("; ")));
        }
        Ok(LoadedCatalog {
            catalog,
            source: CatalogSource::Installed,
            degraded: false,
            sha256: envelope.sha256,
            key_id: envelope.signature_key_id,
            installed_at: now_utc_rfc3339(),
        })
    }

    /// Verifies and atomically installs a catalog. Any failure leaves current files intact.
    pub fn install(
        &self,
        bytes: &[u8],
        envelope: &SignedEnvelope,
        current_sequence: u64,
    ) -> Result<LoadedCatalog, CatalogUpdateError> {
        let root = self.trust.as_ref().ok_or(CatalogUpdateError::Trust)?;
        if envelope.schema_version != CATALOG_SCHEMA_VERSION {
            return Err(CatalogUpdateError::Incompatible(
                "catalog schema".to_string(),
            ));
        }
        if envelope.sequence <= current_sequence {
            return Err(CatalogUpdateError::Stale);
        }
        if bytes.len() > MAX_CATALOG_BYTES || !json_depth_ok(bytes, API_MAX_JSON_DEPTH) {
            return Err(CatalogUpdateError::Invalid("size or depth".into()));
        }
        if !is_safe_relative_path(&envelope.path) {
            return Err(CatalogUpdateError::Invalid("path".into()));
        }
        verify_envelope(envelope, root).map_err(|_| CatalogUpdateError::Trust)?;
        if sha256_hex(bytes) != envelope.sha256 {
            return Err(CatalogUpdateError::Trust);
        }
        let catalog: Catalog = serde_json::from_slice(bytes)
            .map_err(|e| CatalogUpdateError::Invalid(e.to_string()))?;
        if catalog.sequence != envelope.sequence {
            return Err(CatalogUpdateError::Invalid("sequence mismatch".into()));
        }
        if catalog.schema_version != envelope.schema_version {
            return Err(CatalogUpdateError::Invalid("schema mismatch".into()));
        }
        let errors = validate_catalog(&catalog, APP_VERSION);
        if !errors.is_empty() {
            let text = errors.join("; ");
            if text.contains("requires app version") {
                return Err(CatalogUpdateError::Incompatible(text));
            }
            return Err(CatalogUpdateError::Invalid(text));
        }

        let dir = self.data_dir.join("catalog");
        std::fs::create_dir_all(&dir).map_err(|_| CatalogUpdateError::Io)?;
        let (data_path, env_path) = self.current_paths();
        let data_tmp = dir.join("current.json.tmp");
        let env_tmp = dir.join("current.envelope.json.tmp");
        std::fs::write(&data_tmp, bytes).map_err(|_| CatalogUpdateError::Io)?;
        let env_json = serde_json::to_vec(envelope)
            .map_err(|_| CatalogUpdateError::Invalid("envelope".into()))?;
        std::fs::write(&env_tmp, env_json).map_err(|_| CatalogUpdateError::Io)?;
        std::fs::rename(&data_tmp, &data_path).map_err(|_| CatalogUpdateError::Io)?;
        std::fs::rename(&env_tmp, &env_path).map_err(|_| CatalogUpdateError::Io)?;

        Ok(LoadedCatalog {
            catalog,
            source: CatalogSource::Installed,
            degraded: false,
            sha256: envelope.sha256.clone(),
            key_id: envelope.signature_key_id.clone(),
            installed_at: now_utc_rfc3339(),
        })
    }

    pub async fn fetch_update(
        &self,
        current: &LoadedCatalog,
        client: &reqwest::Client,
    ) -> Result<LoadedCatalog, CatalogUpdateError> {
        let base_str = self
            .update_base
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .ok_or(CatalogUpdateError::NotConfigured)?;
        let mut base = url::Url::parse(base_str).map_err(|_| CatalogUpdateError::BadConfig)?;
        if base.scheme() != "https" || base.host_str().is_none() {
            return Err(CatalogUpdateError::BadConfig);
        }
        if !base.path().ends_with('/') {
            base.set_path(&format!("{}/", base.path()));
        }
        let manifest_url = base
            .join("manifest.json")
            .map_err(|_| CatalogUpdateError::BadConfig)?;
        let manifest_bytes = get_limited(client, manifest_url.as_str(), 16 * 1024).await?;
        let envelope: SignedEnvelope =
            serde_json::from_slice(&manifest_bytes).map_err(|_| CatalogUpdateError::Trust)?;
        let root = self.trust.as_ref().ok_or(CatalogUpdateError::Trust)?;
        verify_envelope(&envelope, root).map_err(|_| CatalogUpdateError::Trust)?;
        if envelope.schema_version != CATALOG_SCHEMA_VERSION {
            return Err(CatalogUpdateError::Incompatible("schema".into()));
        }
        if envelope.sequence <= current.catalog.sequence {
            return Err(CatalogUpdateError::Stale);
        }
        if !is_safe_relative_path(&envelope.path) {
            return Err(CatalogUpdateError::Invalid("path".into()));
        }
        let data_url = base
            .join(&envelope.path)
            .map_err(|_| CatalogUpdateError::Invalid("url".into()))?;
        if data_url.host_str() != base.host_str() || data_url.scheme() != "https" {
            return Err(CatalogUpdateError::BadConfig);
        }
        let bytes = get_limited(client, data_url.as_str(), MAX_CATALOG_BYTES).await?;
        self.install(&bytes, &envelope, current.catalog.sequence)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::trust::test_support::{signed_envelope, test_key};

    fn temp_mgr() -> (tempfile::TempDir, CatalogManager, ed25519_dalek::SigningKey) {
        let dir = tempfile::tempdir().unwrap();
        let (signing, root) = test_key(9);
        let mgr = CatalogManager {
            data_dir: dir.path().to_path_buf(),
            trust: Some(root.clone()),
            update_base: None,
        };
        (dir, mgr, signing)
    }

    fn catalog_with_banner(seq: u64) -> Catalog {
        let mut c = test_catalog_skeleton();
        c.sequence = seq;
        c.catalog_version = format!("test-{seq}");
        c.banners.push(Banner {
            id: "cn-test-banner".into(),
            pool_type: 1,
            region: "cn".into(),
            version: "4.0".into(),
            verification: Verification::Confirmed,
            title: BTreeMap::from([("zh-Hans".to_string(), "测试角色活动唤取".to_string())]),
            run_kind: RunKind::Debut,
            rerun_ordinal: None,
            starts_at: "2026-01-01T11:00:00+08:00".into(),
            ends_at: "2026-01-15T11:00:00+08:00".into(),
            featured_five_star_ids: vec![900101],
            featured_four_star_ids: vec![],
            attribution: None,
            rule_pack: "featured-resonator-2026".into(),
            sources: vec!["official-convene-details".into()],
        });
        c
    }

    #[test]
    fn baseline_is_valid_and_has_15_pool_types() {
        let c = baseline_catalog().unwrap();
        assert_eq!(c.schema_version, 2);
        assert_eq!(c.pool_types.len(), 15);
        assert!(c.sequence > 0);
        assert!(!c.banners.is_empty());
        assert!(c.resources.len() >= 180);
        assert!(c.rosters.iter().any(|r| r.id == "standard-resonators"));
        assert_eq!(c.pool_type(12).unwrap().key, "reverb_resonator");
        let current = c.banner("cn-night-drowned-in-crimson-2026-12-22").unwrap();
        assert_eq!(current.version, "4.0");
        let standard = c.banner("cn-standard-resonator-2026").unwrap();
        assert_eq!(standard.version, "常驻");
        // Names resolve from the resource registry.
        let any = c
            .resources
            .iter()
            .find(|r| r.name_for("zh-Hans").is_some())
            .unwrap();
        assert_eq!(c.resource_name(any.id, "zh-Hans"), any.name_for("zh-Hans"));
        assert!(c.resource_name(999_999, "zh-Hans").is_none());
    }

    #[test]
    fn validation_rejects_unknown_resource_and_dangling_roster() {
        let mut c = test_catalog_skeleton();
        c.resources.retain(|r| r.id != 900101);
        c.rosters[0].resource_ids.push(888888);
        let errors = validate_catalog(&c, APP_VERSION);
        assert!(
            errors
                .iter()
                .any(|e| e
                    .contains("roster 'standard-resonators' references unknown resource 888888"))
        );
        // catalog_with_banner references 900101, so the banner must be rejected too.
        let mut c2 = catalog_with_banner(3);
        c2.resources.retain(|r| r.id != 900101);
        let errors2 = validate_catalog(&c2, APP_VERSION);
        assert!(errors2
            .iter()
            .any(|e| e.contains("references unknown resource 900101")));
        assert!(errors.is_empty() || errors.iter().any(|e| e.contains("unknown resource")));
    }

    #[test]
    fn missing_catalog_uses_clean_baseline() {
        let (_dir, mgr, _) = temp_mgr();
        let loaded = mgr.load();
        assert!(!loaded.degraded);
        assert_eq!(loaded.source, CatalogSource::Baseline);
        assert!(loaded.catalog.sequence > 0);
        assert!(!loaded.catalog.banners.is_empty());
        assert!(loaded.catalog.resources.len() >= 180);
    }

    #[test]
    fn installs_verified_catalog_and_rejects_rollback_and_tamper() {
        let (_dir, mgr, signing) = temp_mgr();
        let root = mgr.trust.clone().unwrap();
        let cat = catalog_with_banner(5);
        let bytes = serde_json::to_vec(&cat).unwrap();
        let sha = sha256_hex(&bytes);
        let env = signed_envelope(
            &signing,
            &root.key_id,
            CATALOG_SCHEMA_VERSION,
            5,
            &sha,
            "catalog-5.json",
        );
        let loaded = mgr.install(&bytes, &env, 0).unwrap();
        assert!(!loaded.degraded);
        assert_eq!(loaded.catalog.banners.len(), 1);

        // Persisted catalog loads without degradation.
        let reloaded = mgr.load();
        assert!(!reloaded.degraded);
        assert_eq!(reloaded.catalog.sequence, 5);

        // Rollback attempt (lower/equal sequence) rejected.
        let err = mgr.install(&bytes, &env, 5).unwrap_err();
        assert_eq!(err, CatalogUpdateError::Stale);

        // Tampered bytes rejected and current remains.
        let env6 = signed_envelope(
            &signing,
            &root.key_id,
            CATALOG_SCHEMA_VERSION,
            6,
            &"00".repeat(32),
            "catalog-6.json",
        );
        let err = mgr.install(&bytes, &env6, 5).unwrap_err();
        assert_eq!(err, CatalogUpdateError::Trust);
        assert_eq!(mgr.load().catalog.sequence, 5);
    }

    #[test]
    fn corrupt_current_catalog_falls_back_to_baseline() {
        let (_dir, mgr, _) = temp_mgr();
        let dir = mgr.data_dir.join("catalog");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("current.json"), b"{not json").unwrap();
        std::fs::write(dir.join("current.envelope.json"), b"{}").unwrap();
        let loaded = mgr.load();
        assert!(loaded.degraded);
        assert_eq!(loaded.source, CatalogSource::Baseline);
    }

    #[test]
    fn validation_rejects_provisional_numbers_and_unattributed_overlap() {
        let mut c = test_catalog_skeleton();
        let provisional = c
            .rule_packs
            .iter_mut()
            .find(|r| r.id == "provisional-special")
            .unwrap();
        provisional.hard_pity = Some(80);
        let mut b1 = catalog_with_banner(1).banners.pop().unwrap();
        b1.id = "a".into();
        b1.ends_at = "2026-02-01T00:00:00+08:00".into();
        let mut b2 = b1.clone();
        b2.id = "b".into();
        b2.starts_at = "2026-01-10T00:00:00+08:00".into();
        b2.ends_at = "2026-02-10T00:00:00+08:00".into();
        c.banners = vec![b1, b2];
        let errors = validate_catalog(&c, APP_VERSION);
        assert!(errors.iter().any(|e| e.contains("must keep rule values")));
        assert!(errors.iter().any(|e| e.contains("overlapping banners")));
    }

    #[test]
    fn validation_accepts_attributed_overlap_and_half_open_boundary() {
        let mut c = test_catalog_skeleton();
        let mut b1 = catalog_with_banner(1).banners.pop().unwrap();
        b1.id = "a".into();
        b1.attribution = Some(Attribution {
            strategy: "featured_resource".into(),
            scope: "five_star".into(),
        });
        b1.ends_at = "2026-01-15T11:00:00+08:00".into();
        let mut b2 = b1.clone();
        b2.id = "b".into();
        b2.starts_at = "2026-01-15T11:00:00+08:00".into();
        b2.ends_at = "2026-01-29T11:00:00+08:00".into();
        b2.featured_five_star_ids = vec![900102];
        c.banners = vec![b1, b2];
        assert!(validate_catalog(&c, APP_VERSION).is_empty());
        let at_boundary = DateTime::parse_from_rfc3339("2026-01-15T11:00:00+08:00")
            .unwrap()
            .with_timezone(&Utc);
        let active = c.banners_covering(1, "cn", at_boundary);
        assert_eq!(active.len(), 1);
        assert_eq!(active[0].id, "b");
    }

    #[test]
    fn local_catalog_import_works_without_signature_and_can_be_reset() {
        let (_dir, mgr, _) = temp_mgr();
        let cat = catalog_with_banner(7);
        let bytes = serde_json::to_vec(&cat).unwrap();
        let loaded = mgr.import_local(&bytes).unwrap();
        assert_eq!(loaded.source, CatalogSource::Local);
        assert!(!loaded.degraded);
        assert_eq!(loaded.catalog.banners.len(), 1);
        let reloaded = mgr.load();
        assert_eq!(reloaded.source, CatalogSource::Local);
        assert_eq!(reloaded.catalog.sequence, 7);

        let bad = br#"{"schema_version":1,"sequence":8}"#;
        assert!(mgr.import_local(bad).is_err());
        assert_eq!(mgr.load().catalog.sequence, 7);

        std::fs::write(mgr.data_dir.join("catalog").join("local.json"), b"{oops").unwrap();
        let fallback = mgr.load();
        assert_eq!(fallback.source, CatalogSource::Baseline);
        assert!(fallback.degraded);

        mgr.reset_local().unwrap();
        let clean = mgr.load();
        assert_eq!(clean.source, CatalogSource::Baseline);
        assert!(!clean.degraded);
    }
}
