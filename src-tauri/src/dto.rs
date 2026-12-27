//! Redacted view models sent to the frontend. No DTO contains a link, record_id,
//! cookie or raw HTTP body.

use crate::assets::{AssetStatus, ResolvedAsset};
use crate::catalog::{Banner, Catalog, FeaturedPolicy, RulePack, RuleStatus, RunKind, SourceEntry};
use crate::constants::APP_VERSION;
use crate::diag::mask_identifier;
use crate::model::{Account, AssignmentStatus, BannerAssignment, PullRecord};
use crate::rules::{self, GroupState, InferenceState, Outcome, RecordDerived, RuleAnalysis};
use crate::state::AppState;
use crate::sync::{PendingLinkSummary, SyncSummary};
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingLinkSummaryDto {
    pub pending_id: String,
    pub player_id_masked: String,
    pub server_id_masked: String,
    pub origin: String,
    pub source_label: Option<String>,
    pub captured_at: String,
    pub server_known: bool,
    pub region: Option<String>,
    pub timezone: Option<String>,
    pub existing_account_id: Option<String>,
    pub needs_sync: bool,
}

impl From<PendingLinkSummary> for PendingLinkSummaryDto {
    fn from(p: PendingLinkSummary) -> Self {
        Self {
            pending_id: p.pending_id,
            player_id_masked: p.player_id_masked,
            server_id_masked: p.server_id_masked,
            origin: p.origin,
            source_label: p.source_label,
            captured_at: p.captured_at,
            server_known: p.server_known,
            region: p.region,
            timezone: p.timezone,
            existing_account_id: p.existing_account_id,
            needs_sync: p.needs_sync,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountDto {
    pub id: String,
    pub label: String,
    pub player_id_masked: String,
    pub server_id_masked: String,
    pub region: String,
    pub region_label: String,
    pub timezone: String,
    pub created_at: String,
    pub last_full_sync_at: Option<String>,
    pub has_active_link: bool,
    pub has_remembered_link: bool,
    pub record_count: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceDto {
    pub id: String,
    pub kind: String,
    pub url: String,
    pub retrieved_at: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogStatusDto {
    pub sequence: u64,
    pub catalog_version: String,
    pub schema_version: u32,
    pub game_version: String,
    pub published_at: String,
    pub installed_at: String,
    pub source: String,
    pub degraded: bool,
    pub update_configured: bool,
    pub pool_types_count: usize,
    pub banners_count: usize,
    pub resources_count: usize,
    pub resonators_count: usize,
    pub weapons_count: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledAssetDto {
    pub pack_id: String,
    pub scope: String,
    pub sequence: u64,
    pub installed_at: String,
    pub bytes: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetStatusDto {
    pub configured: bool,
    pub installed: Option<InstalledAssetDto>,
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

impl From<AssetStatus> for AssetStatusDto {
    fn from(s: AssetStatus) -> Self {
        Self {
            configured: s.configured,
            installed: s.installed.map(|m| InstalledAssetDto {
                pack_id: m.pack_id,
                scope: m.scope,
                sequence: m.sequence,
                installed_at: m.installed_at,
                bytes: m.bytes,
            }),
            assets_count: s.assets_count,
            resonators_count: s.resonators_count,
            weapons_count: s.weapons_count,
            banners_count: s.banners_count,
            cache_bytes: s.cache_bytes,
            cache_limit_bytes: s.cache_limit_bytes,
            last_error: s.last_error,
            downloading: s.downloading,
            local_art_dir: s.local_art_dir,
            local_art_files: s.local_art_files,
            builtin_assets: s.builtin_assets,
            builtin_resonators: s.builtin_resonators,
            builtin_weapons: s.builtin_weapons,
            builtin_banners: s.builtin_banners,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedAssetDto {
    pub asset_id: String,
    pub url: String,
    pub width: u32,
    pub height: u32,
    pub dominant_color: Option<String>,
    pub lqip: Option<String>,
}

impl From<ResolvedAsset> for ResolvedAssetDto {
    fn from(r: ResolvedAsset) -> Self {
        Self {
            asset_id: r.asset_id,
            url: r.url,
            width: r.width,
            height: r.height,
            dominant_color: r.dominant_color,
            lqip: r.lqip,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudStateDto {
    pub open: bool,
    pub label: Option<String>,
    pub host: Option<String>,
    pub captured: bool,
    pub opened_at: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogCandidateDto {
    pub path: String,
    pub exists: bool,
    pub user_added: bool,
    pub watched: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapDto {
    pub app_version: String,
    pub data_dir: String,
    pub accounts: Vec<AccountDto>,
    pub settings: crate::state::AppSettings,
    pub catalog: CatalogStatusDto,
    pub assets: AssetStatusDto,
    pub pending_links: Vec<PendingLinkSummaryDto>,
    pub log_candidates: Vec<LogCandidateDto>,
    pub watched_paths: Vec<String>,
    pub cloud: CloudStateDto,
    pub is_first_run: bool,
    pub credits: CreditsDto,
    pub has_builtin_assets: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditSourceDto {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub url: String,
    pub usage: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditsDto {
    pub copyright: String,
    pub updated_at: String,
    pub sources: Vec<CreditSourceDto>,
    pub removal: String,
}

#[derive(Deserialize)]
struct CreditsFileRaw {
    #[serde(default)]
    copyright: String,
    #[serde(default)]
    updated_at: String,
    #[serde(default)]
    sources: Vec<CreditSourceRaw>,
    #[serde(default)]
    removal: String,
}

#[derive(Deserialize)]
struct CreditSourceRaw {
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    kind: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    usage: String,
    #[serde(default)]
    note: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InferenceDto {
    pub state: String,
    pub reasons: Vec<String>,
    pub reasons_text: Vec<String>,
}

pub fn reason_label(code: &str) -> String {
    match code {
        "rule_unconfirmed" => "规则待确认",
        "banner_ambiguous" => "同期多池 / 归属待确认",
        "unassigned_banner" => "未归档，后续更新后会自动归类",
        "gap_in_carry_chain" => "保底链存在规则缺口",
        "unknown_outcome" => "五星结果无法确认",
        "order_ambiguous" => "同秒多条五星，顺序不确定",
        "history_before_records" => "较早历史缺失，仅能给出至少值",
        "type_rule_varies" => "该池类型不同期规则不一致",
        "time_ambiguous" => "服务器时区未知，无法定位卡池",
        "unregistered_type" => "尚未登记的池类型",
        "no_matching_banner" => "尚无匹配卡池",
        "mixed_rule_packs" => "保底组内规则包不一致",
        "guarantee_unknown" => "大保底状态无法确定",
        "guarantee_violated" => "记录与保底规则矛盾，需核对",
        "outcome_contradicts_rule" => "五星结果与卡池规则不符，需核对",
        "multi_unit_ambiguous" => "单条记录包含多抽，结果待确认",
        "banner_ambiguous_consensus" => "同期多池，按规则判断结果",
        "single_active_banner" => "当前仅一期卡池",
        "featured_resource_match" => "按 UP 五星集合唯一匹配",
        "no_featured_data" => "暂无可推断的五星记录",
        "no_records_yet" => "尚无该保底组的记录",
        "no_featured_pool" => "该池类型没有 UP 概念",
        "unassigned" => "归属信息不足",
        other => other,
    }
    .to_string()
}

fn inference_state_str(s: &InferenceState) -> &'static str {
    match s {
        InferenceState::Confirmed => "confirmed",
        InferenceState::Uncertain => "uncertain",
        InferenceState::FactsOnly => "facts_only",
    }
}

pub fn inference_dto(state: &InferenceState, reasons: &[String]) -> InferenceDto {
    InferenceDto {
        state: inference_state_str(state).to_string(),
        reasons: reasons.to_vec(),
        reasons_text: reasons.iter().map(|r| reason_label(r)).collect(),
    }
}

pub fn rule_status_str(s: &RuleStatus) -> &'static str {
    match s {
        RuleStatus::Confirmed => "confirmed",
        RuleStatus::Provisional => "provisional",
        RuleStatus::Unknown => "unknown",
    }
}

pub fn rule_status_label(s: &str) -> &'static str {
    match s {
        "confirmed" => "规则已确认",
        "provisional" => "规则待确认",
        _ => "规则未知",
    }
}

pub fn assignment_status_label(s: &AssignmentStatus) -> &'static str {
    match s {
        AssignmentStatus::Exact => "已归档",
        AssignmentStatus::Derived => "已归档（按 UP 推导）",
        AssignmentStatus::Ambiguous => "归属待确认",
        AssignmentStatus::Unassigned => "未归档",
    }
}

pub fn outcome_label(o: &Outcome) -> &'static str {
    match o {
        Outcome::Featured => "UP",
        Outcome::Standard => "常驻",
        Outcome::Unknown => "无法确定",
        Outcome::NotApplicable => "常驻池（无 UP）",
    }
}

pub fn outcome_str(o: &Outcome) -> &'static str {
    match o {
        Outcome::Featured => "featured",
        Outcome::Standard => "standard",
        Outcome::Unknown => "unknown",
        Outcome::NotApplicable => "not_applicable",
    }
}

fn featured_policy_label(p: &FeaturedPolicy) -> &'static str {
    match p {
        FeaturedPolicy::CoinFlipWithGuarantee => "50/50 大小保底",
        FeaturedPolicy::GuaranteedFeatured => "五星必为 UP",
        FeaturedPolicy::NoFeatured => "常驻池，无 UP",
        FeaturedPolicy::Selectable => "自选 UP",
        FeaturedPolicy::Unknown => "待确认",
    }
}

fn sources_for(catalog: &Catalog, ids: &[String]) -> Vec<SourceDto> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for id in ids {
        if !seen.insert(id.clone()) {
            continue;
        }
        if let Some(s) = catalog.source(id) {
            out.push(source_dto(s));
        }
    }
    out
}

fn source_dto(s: &SourceEntry) -> SourceDto {
    SourceDto {
        id: s.id.clone(),
        kind: s.kind.clone(),
        url: s.url.clone(),
        retrieved_at: s.retrieved_at.clone(),
    }
}

// ---------- rules / pity ----------

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleInfoDto {
    pub pack_id: Option<String>,
    pub status: String,
    pub status_label: String,
    pub hard_pity: Option<u32>,
    pub featured_policy: String,
    pub featured_policy_label: String,
    pub carry_mode: String,
    pub carry_group: Option<String>,
    pub standard_roster_id: Option<String>,
    pub description: String,
    pub sources: Vec<SourceDto>,
}

fn carry_mode_str(mode: &crate::catalog::CarryMode) -> &'static str {
    match mode {
        crate::catalog::CarryMode::Group => "group",
        crate::catalog::CarryMode::None => "none",
        crate::catalog::CarryMode::Unknown => "unknown",
    }
}

fn rule_info_for_pack(catalog: &Catalog, pack: Option<&RulePack>) -> RuleInfoDto {
    match pack {
        Some(p) => {
            let status = rule_status_str(&p.status).to_string();
            let description = if p.is_confirmed() {
                let carry = match p.carry.mode {
                    crate::catalog::CarryMode::Group => format!(
                        "保底跨同组卡池继承（{}）",
                        p.carry.group.as_deref().unwrap_or("未命名组")
                    ),
                    crate::catalog::CarryMode::None => "保底不跨池继承".to_string(),
                    crate::catalog::CarryMode::Unknown => "保底继承关系待确认".to_string(),
                };
                format!(
                    "五星硬保底 {} 抽；{}；{}。",
                    p.hard_pity
                        .map(|n| n.to_string())
                        .unwrap_or_else(|| "—".into()),
                    featured_policy_label(&p.featured_policy),
                    carry
                )
            } else {
                "规则尚未确认，仅展示抽数与五星等事实统计，不输出保底、歪卡或 UP 推断。".to_string()
            };
            RuleInfoDto {
                pack_id: Some(p.id.clone()),
                status_label: rule_status_label(&status).to_string(),
                status,
                hard_pity: p.hard_pity,
                featured_policy: match p.featured_policy {
                    FeaturedPolicy::CoinFlipWithGuarantee => "coin_flip_with_guarantee",
                    FeaturedPolicy::GuaranteedFeatured => "guaranteed_featured",
                    FeaturedPolicy::NoFeatured => "no_featured",
                    FeaturedPolicy::Selectable => "selectable",
                    FeaturedPolicy::Unknown => "unknown",
                }
                .to_string(),
                featured_policy_label: featured_policy_label(&p.featured_policy).to_string(),
                carry_mode: carry_mode_str(&p.carry.mode).to_string(),
                carry_group: p.carry.group.clone(),
                standard_roster_id: p.standard_roster.clone(),
                description,
                sources: sources_for(catalog, &p.sources),
            }
        }
        None => RuleInfoDto {
            pack_id: None,
            status: "unknown".into(),
            status_label: rule_status_label("unknown").into(),
            hard_pity: None,
            featured_policy: "unknown".into(),
            featured_policy_label: featured_policy_label(&FeaturedPolicy::Unknown).into(),
            carry_mode: "unknown".into(),
            carry_group: None,
            standard_roster_id: None,
            description: "尚未找到适用的规则包，仅展示事实统计。".into(),
            sources: vec![],
        },
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PityDto {
    pub current: Option<u32>,
    pub minimum: Option<u32>,
    pub hard_pity: Option<u32>,
    pub distance: Option<u32>,
    pub guarantee: Option<String>,
    pub rule_status: String,
    pub rule_status_label: String,
    pub inference: InferenceDto,
}

fn pity_for_pack(
    pack: Option<&RulePack>,
    group_state: Option<&GroupState>,
    fallback_reason: &str,
) -> PityDto {
    let status = pack
        .map(|p| rule_status_str(&p.status))
        .unwrap_or("unknown")
        .to_string();
    match group_state {
        Some(g) => {
            let hard = pack.and_then(|p| {
                if p.inference_ready() {
                    p.hard_pity
                } else {
                    None
                }
            });
            let distance = match (hard, g.current_pity) {
                (Some(h), Some(c)) => Some(h.saturating_sub(c)),
                _ => None,
            };
            PityDto {
                current: g.current_pity,
                minimum: g.current_pity_min,
                hard_pity: hard,
                distance,
                guarantee: g.guarantee.as_ref().map(|x| {
                    match x {
                        crate::rules::Guarantee::Small => "small",
                        crate::rules::Guarantee::Large => "large",
                        crate::rules::Guarantee::FeaturedGuaranteed => "featured_guaranteed",
                    }
                    .to_string()
                }),
                rule_status_label: rule_status_label(&status).into(),
                rule_status: status,
                inference: inference_dto(&g.inference.state, &g.inference.reasons),
            }
        }
        None => {
            let reasons = vec![fallback_reason.to_string()];
            PityDto {
                current: None,
                minimum: None,
                hard_pity: None,
                distance: None,
                guarantee: None,
                rule_status_label: rule_status_label(&status).into(),
                rule_status: status,
                inference: inference_dto(&InferenceState::FactsOnly, &reasons),
            }
        }
    }
}

// ---------- banners ----------

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceRefDto {
    pub id: i64,
    pub name: String,
    pub kind: String,
    pub rarity: u32,
}

pub fn resource_ref(catalog: &Catalog, id: i64) -> ResourceRefDto {
    match catalog.resource(id) {
        Some(r) => ResourceRefDto {
            id,
            name: r
                .name_for("zh-Hans")
                .unwrap_or_else(|| format!("资源 #{}", id)),
            kind: r.kind.clone(),
            rarity: r.rarity,
        },
        None => ResourceRefDto {
            id,
            name: format!("资源 #{}", id),
            kind: "unknown".into(),
            rarity: 0,
        },
    }
}

pub fn catalog_resource_name(catalog: &Catalog, id: i64, fallback: &str) -> String {
    if let Some(name) = catalog.resource_name(id, "zh-Hans") {
        if !name.trim().is_empty() {
            return name;
        }
    }
    if !fallback.trim().is_empty() {
        fallback.to_string()
    } else {
        format!("资源 #{}", id)
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BannerDto {
    pub id: String,
    pub pool_type_id: u32,
    pub pool_type_name: String,
    pub region: String,
    pub version: String,
    pub title: String,
    pub run_kind: String,
    pub run_kind_label: String,
    pub rerun_ordinal: Option<u32>,
    pub rerun_label: String,
    pub starts_at: String,
    pub ends_at: String,
    pub verification: String,
    pub rule_pack_id: String,
    pub rule_status: String,
    pub rule_status_label: String,
    pub featured_five_star_ids: Vec<i64>,
    pub featured_four_star_ids: Vec<i64>,
    pub featured_five_stars: Vec<ResourceRefDto>,
    pub featured_four_stars: Vec<ResourceRefDto>,
    pub sources: Vec<SourceDto>,
    pub has_attribution: bool,
    /// current / upcoming / ended
    pub phase: String,
}

fn run_kind_str(k: &RunKind) -> &'static str {
    match k {
        RunKind::Debut => "debut",
        RunKind::Rerun => "rerun",
        RunKind::Special => "special",
    }
}

fn run_kind_label(k: &RunKind) -> &'static str {
    match k {
        RunKind::Debut => "首次",
        RunKind::Rerun => "复刻",
        RunKind::Special => "特殊",
    }
}

fn run_kind_sort_rank(k: &RunKind) -> u8 {
    match k {
        RunKind::Debut => 0,
        RunKind::Rerun => 1,
        RunKind::Special => 2,
    }
}

fn sort_current_banners(banners: &mut [&Banner]) {
    banners.sort_by_key(|b| (b.pool_type, run_kind_sort_rank(&b.run_kind), b.start_utc()));
}

fn rerun_label(b: &Banner) -> String {
    match (&b.run_kind, b.rerun_ordinal) {
        (RunKind::Debut, _) => "首次".into(),
        (RunKind::Rerun, Some(n)) => format!("第 {n} 次复刻"),
        (RunKind::Rerun, None) => "复刻次数待确认".into(),
        (RunKind::Special, _) => "特殊卡池".into(),
    }
}

fn banner_dto(catalog: &Catalog, banner: &Banner, now: DateTime<Utc>) -> BannerDto {
    let pack = catalog.rule_pack(&banner.rule_pack);
    let status = pack
        .map(|p| rule_status_str(&p.status))
        .unwrap_or("unknown")
        .to_string();
    let phase = if banner.contains(now) {
        "current"
    } else if banner.start_utc().is_some_and(|s| s > now) {
        "upcoming"
    } else {
        "ended"
    };
    BannerDto {
        id: banner.id.clone(),
        pool_type_id: banner.pool_type,
        pool_type_name: catalog.pool_type_name(banner.pool_type, "zh-Hans"),
        region: banner.region.clone(),
        version: banner.version.clone(),
        title: banner.title_for("zh-Hans"),
        run_kind: run_kind_str(&banner.run_kind).to_string(),
        run_kind_label: run_kind_label(&banner.run_kind).to_string(),
        rerun_ordinal: banner.rerun_ordinal,
        rerun_label: rerun_label(banner),
        starts_at: banner.starts_at.clone(),
        ends_at: banner.ends_at.clone(),
        verification: match banner.verification {
            crate::catalog::Verification::Confirmed => "confirmed",
            crate::catalog::Verification::Provisional => "provisional",
        }
        .to_string(),
        rule_pack_id: banner.rule_pack.clone(),
        rule_status_label: rule_status_label(&status).to_string(),
        rule_status: status,
        featured_five_star_ids: banner.featured_five_star_ids.clone(),
        featured_four_star_ids: banner.featured_four_star_ids.clone(),
        featured_five_stars: banner
            .featured_five_star_ids
            .iter()
            .map(|id| resource_ref(catalog, *id))
            .collect(),
        featured_four_stars: banner
            .featured_four_star_ids
            .iter()
            .map(|id| resource_ref(catalog, *id))
            .collect(),
        sources: sources_for(catalog, &banner.sources),
        has_attribution: banner.has_featured_resource_strategy(),
        phase: phase.to_string(),
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BannerHeroDto {
    pub banner: BannerDto,
    pub rule: RuleInfoDto,
    pub pity: PityDto,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FiveStarDto {
    pub record_id: i64,
    pub resource_id: i64,
    pub name: String,
    pub quality: u32,
    pub pulled_at_raw: String,
    pub pool_type_id: u32,
    pub pool_type_name: String,
    pub banner_id: Option<String>,
    pub banner_title: Option<String>,
    pub outcome: Option<String>,
    pub outcome_label: Option<String>,
    pub five_star_cost: Option<u32>,
    pub five_star_cost_min: Option<u32>,
    pub reasons: Vec<String>,
    pub reasons_text: Vec<String>,
    pub source: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetricsDto {
    pub total_pulls: u64,
    pub five_star_count: u64,
    pub average_five_star_pulls: Option<f64>,
    pub featured_count: u64,
    pub standard_count: u64,
    pub classified_five_stars: u64,
    pub up_rate: Option<f64>,
    pub up_inference: InferenceDto,
    pub latest_five_stars: Vec<FiveStarDto>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordDto {
    pub id: i64,
    pub pool_type_id: u32,
    pub pool_type_name: String,
    pub resource_id: i64,
    pub name: String,
    pub quality: u32,
    pub resource_kind: String,
    pub units: u32,
    pub pulled_at_raw: String,
    pub pulled_at_utc: Option<String>,
    pub snapshot_index: i64,
    pub occurrence: u32,
    pub source: String,
    pub is_imported: bool,
    pub assignment_status: String,
    pub assignment_status_label: String,
    pub assignment_reason: String,
    pub assignment_reason_label: String,
    pub banner_id: Option<String>,
    pub banner_title: Option<String>,
    pub five_star_cost: Option<u32>,
    pub five_star_cost_min: Option<u32>,
    pub outcome: Option<String>,
    pub outcome_label: Option<String>,
    pub guarantee_before: Option<String>,
    pub inference: InferenceDto,
    pub reasons: Vec<String>,
    pub reasons_text: Vec<String>,
    pub is_five_star: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordsDto {
    pub records: Vec<RecordDto>,
    pub total: usize,
    pub five_star_count: u64,
    pub imported_count: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttributionCountsDto {
    pub exact: u64,
    pub derived: u64,
    pub ambiguous: u64,
    pub unassigned: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BannerDetailDto {
    pub banner: BannerDto,
    pub rule: RuleInfoDto,
    pub pity: PityDto,
    pub metrics: MetricsDto,
    pub records: Vec<RecordDto>,
    pub attribution_counts: AttributionCountsDto,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnarchivedGroupDto {
    pub pool_type_id: u32,
    pub pool_type_name: String,
    pub rule_status: String,
    pub rule_status_label: String,
    pub total_pulls: u64,
    pub five_stars: u64,
    pub record_count: usize,
    pub ambiguous_count: usize,
    pub unassigned_count: usize,
    pub latest_pulled_at: Option<String>,
    pub pity: PityDto,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BannerListDto {
    pub current: Vec<BannerHeroDto>,
    pub upcoming: Vec<BannerDto>,
    pub history: Vec<BannerDto>,
    pub unarchived: Vec<UnarchivedGroupDto>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlertDto {
    pub kind: String,
    pub severity: String,
    pub title: String,
    pub detail: String,
    pub action: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PoolTypeStatDto {
    pub pool_type_id: u32,
    pub pool_type_name: String,
    pub total_pulls: u64,
    pub five_stars: u64,
    pub rule_status: String,
    pub rule_status_label: String,
    pub inference: InferenceDto,
    pub current_pity: Option<u32>,
    pub current_pity_min: Option<u32>,
    pub guarantee: Option<String>,
    pub has_records: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverviewDto {
    pub account: AccountDto,
    pub hero_banners: Vec<BannerHeroDto>,
    pub metrics: MetricsDto,
    pub alerts: Vec<AlertDto>,
    pub pool_stats: Vec<PoolTypeStatDto>,
    pub record_count: usize,
    pub imported_count: usize,
    pub last_sync: Option<SyncSummary>,
}

// ---------- sync / settings / import ----------

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRunDto {
    pub id: i64,
    pub provider: String,
    pub result: String,
    pub started_at: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStateDto {
    pub account_id: Option<String>,
    pub last_sync: Option<SyncSummary>,
    pub pending_link: Option<PendingLinkSummaryDto>,
    pub has_active_link: bool,
    pub has_remembered_link: bool,
    pub link_ready: bool,
    pub log_candidates: Vec<LogCandidateDto>,
    pub watched_paths: Vec<String>,
    pub cloud: CloudStateDto,
    pub sync_busy: bool,
    pub recent_runs: Vec<SyncRunDto>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportGroupPreviewDto {
    pub group_index: usize,
    pub label: String,
    pub player_id_masked: Option<String>,
    pub server_id_masked: Option<String>,
    pub region: Option<String>,
    pub record_count: usize,
    pub duplicate_estimate: Option<usize>,
    /// existing | new | needs_region | unidentified
    pub match_status: String,
    pub existing_account_id: Option<String>,
    pub existing_account_label: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreviewDto {
    pub import_id: String,
    pub format: String,
    pub format_label: String,
    pub groups: Vec<ImportGroupPreviewDto>,
    pub records_total: usize,
    pub invalid_records: usize,
    pub duplicate_estimate: usize,
    pub notes: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportAccountResultDto {
    pub account_id: String,
    pub label: String,
    pub region: String,
    pub player_id_masked: String,
    pub created: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyImportResultDto {
    pub added: usize,
    pub skipped: usize,
    pub invalid_skipped: usize,
    pub accounts_created: usize,
    pub account_ids: Vec<String>,
    pub account_results: Vec<ImportAccountResultDto>,
}

// ---------- bundle loading ----------

struct Bundle {
    account: Account,
    records: Vec<PullRecord>,
    assignments: HashMap<i64, BannerAssignment>,
    catalog: Catalog,
    analysis: RuleAnalysis,
}

fn load_bundle(state: &AppState, account_id: &str) -> Result<Bundle, String> {
    let account = state
        .db
        .get_account(account_id)
        .map_err(|_| "db_error".to_string())?
        .ok_or_else(|| "account_not_found".to_string())?;
    let catalog = state.catalog.read().catalog.clone();
    let mut records = state
        .db
        .list_records(account_id)
        .map_err(|_| "db_error".to_string())?;
    let mut assignments_vec = state
        .db
        .list_assignments(account_id)
        .map_err(|_| "db_error".to_string())?;
    let stale = assignments_vec.len() != records.len()
        || assignments_vec
            .iter()
            .any(|a| a.catalog_sequence != catalog.sequence)
        || records.iter().any(|r| r.pulled_at_utc.is_none());
    if stale && !records.is_empty() {
        state.recompute_account(account_id)?;
        records = state
            .db
            .list_records(account_id)
            .map_err(|_| "db_error".to_string())?;
        assignments_vec = state
            .db
            .list_assignments(account_id)
            .map_err(|_| "db_error".to_string())?;
    }
    let assignments: HashMap<i64, BannerAssignment> = assignments_vec
        .into_iter()
        .map(|a| (a.pull_record_id, a))
        .collect();
    let analysis = rules::analyze(
        &records,
        assignments.values().cloned().collect::<Vec<_>>().as_slice(),
        &catalog,
        &account.region,
    );
    Ok(Bundle {
        account,
        records,
        assignments,
        catalog,
        analysis,
    })
}

fn record_name(catalog: &Catalog, record: &PullRecord) -> String {
    catalog_resource_name(catalog, record.resource_id, &record.api_name)
}

fn sort_newest<'a>(records: &[&'a PullRecord]) -> Vec<&'a PullRecord> {
    let mut sorted = records.to_vec();
    sorted.sort_by(|a, b| {
        let ka = (
            std::cmp::Reverse(
                a.pulled_at_utc
                    .clone()
                    .unwrap_or_else(|| a.pulled_at_raw.clone()),
            ),
            a.snapshot_index,
            a.occurrence,
            std::cmp::Reverse(a.id),
        );
        let kb = (
            std::cmp::Reverse(
                b.pulled_at_utc
                    .clone()
                    .unwrap_or_else(|| b.pulled_at_raw.clone()),
            ),
            b.snapshot_index,
            b.occurrence,
            std::cmp::Reverse(b.id),
        );
        ka.cmp(&kb)
    });
    sorted
}

pub fn account_dto(state: &AppState, account: &Account) -> AccountDto {
    let settings = state.settings.read();
    let links = state.links.read();
    let record_count = state.db.count_records(&account.id).unwrap_or(0);
    AccountDto {
        id: account.id.clone(),
        label: account.label.clone(),
        player_id_masked: mask_identifier(&account.player_id),
        server_id_masked: mask_identifier(&account.server_id),
        region: account.region.clone(),
        region_label: account.region_label().to_string(),
        timezone: account.timezone.clone(),
        created_at: account.created_at.clone(),
        last_full_sync_at: account.last_full_sync_at.clone(),
        has_active_link: links.contains_for_account(account),
        has_remembered_link: settings.remember_link_accounts.contains(&account.id),
        record_count,
    }
}

pub fn catalog_status(state: &AppState) -> CatalogStatusDto {
    let loaded = state.catalog.read().clone();
    CatalogStatusDto {
        sequence: loaded.catalog.sequence,
        catalog_version: loaded.catalog.catalog_version.clone(),
        schema_version: loaded.catalog.schema_version,
        game_version: loaded.catalog.game_version.clone(),
        published_at: loaded.catalog.published_at.clone(),
        installed_at: loaded.installed_at.clone(),
        source: match loaded.source {
            crate::catalog::CatalogSource::Installed => "installed".into(),
            crate::catalog::CatalogSource::Local => "local".into(),
            crate::catalog::CatalogSource::Baseline => "baseline".into(),
        },
        degraded: loaded.degraded,
        update_configured: state
            .catalog_manager
            .update_base
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty()),
        pool_types_count: loaded.catalog.pool_types.len(),
        banners_count: loaded.catalog.banners.len(),
        resources_count: loaded.catalog.resources.len(),
        resonators_count: loaded
            .catalog
            .resources
            .iter()
            .filter(|r| r.kind == "resonator")
            .count(),
        weapons_count: loaded
            .catalog
            .resources
            .iter()
            .filter(|r| r.kind == "weapon")
            .count(),
    }
}

fn cloud_state(state: &AppState) -> CloudStateDto {
    let c = state.cloud.lock().clone();
    CloudStateDto {
        open: c.label.is_some(),
        label: c.label,
        host: c.host,
        captured: c.captured,
        opened_at: c.opened_at,
    }
}

pub fn log_candidate_dtos(state: &AppState) -> Vec<LogCandidateDto> {
    let user: HashSet<String> = state
        .settings
        .read()
        .log_candidates
        .iter()
        .cloned()
        .collect();
    let watched: HashSet<String> = state
        .watched_paths
        .read()
        .iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect();
    let paths = if watched.is_empty() {
        state.effective_log_paths()
    } else {
        state.watched_paths.read().clone()
    };
    let mut out: Vec<LogCandidateDto> = paths
        .into_iter()
        .map(|p| {
            let s = p.to_string_lossy().to_string();
            LogCandidateDto {
                exists: p.is_file(),
                user_added: user.contains(&s),
                watched: watched.contains(&s),
                path: s,
            }
        })
        .collect();
    out.sort_by(|a, b| {
        b.user_added
            .cmp(&a.user_added)
            .then_with(|| a.path.cmp(&b.path))
    });
    out
}

pub fn build_bootstrap(state: &Arc<AppState>) -> BootstrapDto {
    let accounts = state.db.list_accounts().unwrap_or_default();
    let account_dtos: Vec<AccountDto> = accounts.iter().map(|a| account_dto(state, a)).collect();
    let pending_links: Vec<PendingLinkSummaryDto> = state
        .links
        .read()
        .all_links()
        .iter()
        .map(|l| PendingLinkSummaryDto::from(state.pending_summary_for_link(l)))
        .filter(|p| p.needs_sync)
        .collect();
    let watched_paths: Vec<String> = state
        .watched_paths
        .read()
        .iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect();
    BootstrapDto {
        app_version: APP_VERSION.to_string(),
        data_dir: crate::storage::display_path(&state.data_dir),
        is_first_run: accounts.is_empty(),
        accounts: account_dtos,
        settings: state.settings.read().clone(),
        catalog: catalog_status(state),
        assets: state.assets.status().into(),
        pending_links,
        log_candidates: log_candidate_dtos(state),
        watched_paths,
        cloud: cloud_state(state),
        credits: builtin_credits(),
        has_builtin_assets: state.assets.status().builtin_assets > 0,
    }
}

const BUILTIN_CREDITS_JSON: &str = include_str!("../resources/builtin/credits.json");

pub fn builtin_credits() -> CreditsDto {
    let raw: CreditsFileRaw =
        serde_json::from_str(BUILTIN_CREDITS_JSON).unwrap_or(CreditsFileRaw {
            copyright: String::new(),
            updated_at: String::new(),
            sources: Vec::new(),
            removal: String::new(),
        });
    CreditsDto {
        copyright: raw.copyright,
        updated_at: raw.updated_at,
        sources: raw
            .sources
            .into_iter()
            .map(|s| CreditSourceDto {
                id: s.id,
                name: s.name,
                kind: s.kind,
                url: s.url,
                usage: s.usage,
                note: s.note,
            })
            .collect(),
        removal: raw.removal,
    }
}

// ---------- metrics & records ----------

fn five_star_dto(record: &PullRecord, bundle: &Bundle) -> FiveStarDto {
    let derived = bundle.analysis.records.get(&record.id);
    let assignment = bundle.assignments.get(&record.id);
    let banner = assignment
        .and_then(|a| a.banner_id.as_deref())
        .and_then(|id| bundle.catalog.banner(id));
    let outcome = derived.and_then(|d| d.outcome.clone());
    let reasons = derived.map(|d| d.reasons.clone()).unwrap_or_default();
    FiveStarDto {
        record_id: record.id,
        resource_id: record.resource_id,
        name: record_name(&bundle.catalog, record),
        quality: record.quality,
        pulled_at_raw: record.pulled_at_raw.clone(),
        pool_type_id: record.pool_type_id,
        pool_type_name: bundle
            .catalog
            .pool_type_name(record.pool_type_id, "zh-Hans"),
        banner_id: banner.map(|b| b.id.clone()),
        banner_title: banner.map(|b| b.title_for("zh-Hans")),
        outcome_label: outcome.as_ref().map(|o| outcome_label(o).to_string()),
        outcome: outcome.as_ref().map(|o| outcome_str(o).to_string()),
        five_star_cost: derived.and_then(|d| d.five_star_cost),
        five_star_cost_min: derived.and_then(|d| d.five_star_cost_min),
        reasons_text: reasons.iter().map(|r| reason_label(r)).collect(),
        reasons,
        source: record.source.clone(),
    }
}

fn metrics_for<'a>(
    records: impl Iterator<Item = &'a PullRecord>,
    bundle: &Bundle,
    include_latest: bool,
) -> MetricsDto {
    let list: Vec<&PullRecord> = records.collect();
    let total_pulls: u64 = list.iter().map(|r| r.units as u64).sum();
    let fives: Vec<&PullRecord> = list.iter().copied().filter(|r| r.quality == 5).collect();
    let five_star_count = fives.len() as u64;
    let mut cost_sum = 0u64;
    let mut cost_count = 0u64;
    let mut featured = 0u64;
    let mut standard = 0u64;
    let mut unknown_reasons: Vec<String> = Vec::new();
    let mut has_unknown = false;
    let mut has_not_applicable = false;
    for r in &fives {
        if let Some(d) = bundle.analysis.records.get(&r.id) {
            if let Some(c) = d.five_star_cost {
                cost_sum += c as u64;
                cost_count += 1;
            }
            match d.outcome {
                Some(Outcome::Featured) => featured += 1,
                Some(Outcome::Standard) => standard += 1,
                Some(Outcome::Unknown) => {
                    has_unknown = true;
                    for reason in &d.reasons {
                        if !unknown_reasons.contains(reason) {
                            unknown_reasons.push(reason.clone());
                        }
                    }
                }
                Some(Outcome::NotApplicable) => has_not_applicable = true,
                None => {}
            }
        }
    }
    let classified = featured + standard;
    let up_rate = if classified > 0 {
        Some(featured as f64 / classified as f64)
    } else {
        None
    };
    let up_inference = if unknown_reasons.is_empty() && classified > 0 {
        inference_dto(&InferenceState::Confirmed, &[])
    } else if classified > 0 {
        inference_dto(&InferenceState::Uncertain, &unknown_reasons)
    } else if has_unknown {
        inference_dto(&InferenceState::FactsOnly, &unknown_reasons)
    } else if has_not_applicable {
        inference_dto(
            &InferenceState::FactsOnly,
            &["no_featured_pool".to_string()],
        )
    } else {
        inference_dto(
            &InferenceState::FactsOnly,
            &["no_featured_data".to_string()],
        )
    };
    let latest_five_stars = if include_latest {
        let mut sorted = sort_newest(&fives);
        sorted.truncate(5);
        sorted
            .into_iter()
            .map(|r| five_star_dto(r, bundle))
            .collect()
    } else {
        vec![]
    };
    MetricsDto {
        total_pulls,
        five_star_count,
        average_five_star_pulls: if cost_count > 0 {
            Some(cost_sum as f64 / cost_count as f64)
        } else {
            None
        },
        featured_count: featured,
        standard_count: standard,
        classified_five_stars: classified,
        up_rate,
        up_inference,
        latest_five_stars,
    }
}

fn record_dto(record: &PullRecord, bundle: &Bundle) -> RecordDto {
    let assignment = bundle.assignments.get(&record.id);
    let status = assignment
        .map(|a| a.status.clone())
        .unwrap_or(AssignmentStatus::Unassigned);
    let reason = assignment
        .map(|a| a.reason.clone())
        .unwrap_or_else(|| "unassigned".to_string());
    let banner = assignment
        .and_then(|a| a.banner_id.as_deref())
        .and_then(|id| bundle.catalog.banner(id));
    let derived = bundle
        .analysis
        .records
        .get(&record.id)
        .cloned()
        .unwrap_or_else(|| RecordDerived::facts_only(vec!["unassigned".into()]));
    let outcome = derived.outcome.clone();
    let reasons = derived.reasons.clone();
    RecordDto {
        id: record.id,
        pool_type_id: record.pool_type_id,
        pool_type_name: bundle
            .catalog
            .pool_type_name(record.pool_type_id, "zh-Hans"),
        resource_id: record.resource_id,
        name: record_name(&bundle.catalog, record),
        quality: record.quality,
        resource_kind: record_resource_kind(record, &bundle.catalog),
        units: record.units,
        pulled_at_raw: record.pulled_at_raw.clone(),
        pulled_at_utc: record.pulled_at_utc.clone(),
        snapshot_index: record.snapshot_index,
        occurrence: record.occurrence,
        source: record.source.clone(),
        is_imported: record.source != "official",
        assignment_status: status.as_str().to_string(),
        assignment_status_label: assignment_status_label(&status).to_string(),
        assignment_reason_label: reason_label(&reason),
        assignment_reason: reason,
        banner_id: banner.map(|b| b.id.clone()),
        banner_title: banner.map(|b| b.title_for("zh-Hans")),
        five_star_cost: derived.five_star_cost,
        five_star_cost_min: derived.five_star_cost_min,
        outcome_label: outcome.as_ref().map(|o| outcome_label(o).to_string()),
        outcome: outcome.as_ref().map(|o| outcome_str(o).to_string()),
        guarantee_before: derived.guarantee_before.as_ref().map(|g| {
            match g {
                crate::rules::Guarantee::Small => "small",
                crate::rules::Guarantee::Large => "large",
                crate::rules::Guarantee::FeaturedGuaranteed => "featured_guaranteed",
            }
            .to_string()
        }),
        inference: inference_dto(&derived.inference.state, &derived.inference.reasons),
        reasons_text: reasons.iter().map(|r| reason_label(r)).collect(),
        reasons,
        is_five_star: record.quality == 5,
    }
}

fn records_for_bundle(bundle: &Bundle, filter: Option<&HashSet<i64>>) -> Vec<RecordDto> {
    let refs: Vec<&PullRecord> = bundle
        .records
        .iter()
        .filter(|r| filter.is_none_or(|f| f.contains(&r.id)))
        .collect();
    sort_newest(&refs)
        .into_iter()
        .map(|r| record_dto(r, bundle))
        .collect()
}

pub fn build_records(state: &AppState, account_id: &str) -> Result<RecordsDto, String> {
    let bundle = load_bundle(state, account_id)?;
    let records = records_for_bundle(&bundle, None);
    let five_star_count = bundle.records.iter().filter(|r| r.quality == 5).count() as u64;
    let imported_count = bundle
        .records
        .iter()
        .filter(|r| r.source != "official")
        .count();
    let total = records.len();
    Ok(RecordsDto {
        records,
        total,
        five_star_count,
        imported_count,
    })
}

fn banner_hero(bundle: &Bundle, banner: &Banner, now: DateTime<Utc>) -> BannerHeroDto {
    let pack = bundle.catalog.rule_pack(&banner.rule_pack);
    let group_key = bundle.analysis.banner_groups.get(&banner.id);
    let group_state = group_key.and_then(|gk| bundle.analysis.groups.get(gk));
    let fallback = if pack.is_some_and(|p| p.inference_ready()) {
        "no_records_yet"
    } else {
        "rule_unconfirmed"
    };
    BannerHeroDto {
        banner: banner_dto(&bundle.catalog, banner, now),
        rule: rule_info_for_pack(&bundle.catalog, pack),
        pity: pity_for_pack(pack, group_state, fallback),
    }
}

fn unarchived_groups(bundle: &Bundle) -> Vec<UnarchivedGroupDto> {
    let mut by_pool: BTreeMap<u32, Vec<&PullRecord>> = BTreeMap::new();
    for r in &bundle.records {
        let status = bundle
            .assignments
            .get(&r.id)
            .map(|a| a.status.clone())
            .unwrap_or(AssignmentStatus::Unassigned);
        if matches!(
            status,
            AssignmentStatus::Unassigned | AssignmentStatus::Ambiguous
        ) {
            by_pool.entry(r.pool_type_id).or_default().push(r);
        }
    }
    let mut out: Vec<UnarchivedGroupDto> = by_pool
        .into_iter()
        .map(|(pt_id, recs)| {
            let pt = bundle.catalog.pool_type(pt_id);
            let pack = pt
                .and_then(|p| p.default_rule_pack.as_deref())
                .and_then(|id| bundle.catalog.rule_pack(id));
            let status = pack
                .map(|p| rule_status_str(&p.status))
                .unwrap_or("unknown")
                .to_string();
            let group_state = bundle
                .analysis
                .type_groups
                .get(&pt_id)
                .and_then(|gk| bundle.analysis.groups.get(gk));
            let fallback = if pt.is_none() {
                "unregistered_type"
            } else if pack.is_some_and(|p| p.is_confirmed()) {
                "type_rule_varies"
            } else {
                "rule_unconfirmed"
            };
            let total_pulls: u64 = recs.iter().map(|r| r.units as u64).sum();
            let five_stars = recs.iter().filter(|r| r.quality == 5).count() as u64;
            let ambiguous_count = recs
                .iter()
                .filter(|r| {
                    bundle
                        .assignments
                        .get(&r.id)
                        .is_some_and(|a| a.status == AssignmentStatus::Ambiguous)
                })
                .count();
            let unassigned_count = recs.len() - ambiguous_count;
            let latest = recs.iter().map(|r| r.pulled_at_raw.clone()).max();
            UnarchivedGroupDto {
                pool_type_id: pt_id,
                pool_type_name: bundle.catalog.pool_type_name(pt_id, "zh-Hans"),
                rule_status_label: rule_status_label(&status).to_string(),
                rule_status: status,
                total_pulls,
                five_stars,
                record_count: recs.len(),
                ambiguous_count,
                unassigned_count,
                latest_pulled_at: latest,
                pity: pity_for_pack(pack, group_state, fallback),
            }
        })
        .collect();
    out.sort_by_key(|item| std::cmp::Reverse(item.total_pulls));
    out
}

pub fn build_banner_list(state: &AppState, account_id: &str) -> Result<BannerListDto, String> {
    let bundle = load_bundle(state, account_id)?;
    let now = Utc::now();
    let mut current: Vec<&Banner> = Vec::new();
    let mut upcoming: Vec<&Banner> = Vec::new();
    let mut history: Vec<&Banner> = Vec::new();
    for b in &bundle.catalog.banners {
        if b.region != bundle.account.region {
            continue;
        }
        if b.contains(now) {
            current.push(b);
        } else if b.start_utc().is_some_and(|s| s > now) {
            upcoming.push(b);
        } else {
            history.push(b);
        }
    }
    current.sort_by_key(|b| (b.pool_type != 1, b.start_utc()));
    upcoming.sort_by_key(|b| b.start_utc());
    history.sort_by_key(|b| std::cmp::Reverse(b.start_utc()));
    Ok(BannerListDto {
        current: current
            .into_iter()
            .map(|b| banner_hero(&bundle, b, now))
            .collect(),
        upcoming: upcoming
            .into_iter()
            .map(|b| banner_dto(&bundle.catalog, b, now))
            .collect(),
        history: history
            .into_iter()
            .map(|b| banner_dto(&bundle.catalog, b, now))
            .collect(),
        unarchived: unarchived_groups(&bundle),
    })
}

pub fn build_banner_detail(
    state: &AppState,
    account_id: &str,
    banner_id: &str,
) -> Result<BannerDetailDto, String> {
    let bundle = load_bundle(state, account_id)?;
    let banner = bundle
        .catalog
        .banner(banner_id)
        .ok_or_else(|| "banner_not_found".to_string())?;
    let now = Utc::now();
    let hero = banner_hero(&bundle, banner, now);
    let assigned_ids: HashSet<i64> = bundle
        .assignments
        .values()
        .filter(|a| {
            a.banner_id.as_deref() == Some(banner.id.as_str())
                && matches!(
                    a.status,
                    AssignmentStatus::Exact | AssignmentStatus::Derived
                )
        })
        .map(|a| a.pull_record_id)
        .collect();
    let metrics = metrics_for(
        bundle
            .records
            .iter()
            .filter(|r| assigned_ids.contains(&r.id)),
        &bundle,
        false,
    );
    let records = records_for_bundle(&bundle, Some(&assigned_ids));

    // Attribution coverage in the banner's pool-type/region time window.
    let (start, end) = match (banner.start_utc(), banner.end_utc()) {
        (Some(s), Some(e)) => (s, e),
        _ => (now, now),
    };
    let mut counts = AttributionCountsDto {
        exact: 0,
        derived: 0,
        ambiguous: 0,
        unassigned: 0,
    };
    for r in &bundle.records {
        if r.pool_type_id != banner.pool_type || r.pool_type_id == 0 {
            continue;
        }
        let Some(utc) = r
            .pulled_at_utc
            .as_deref()
            .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
            .map(|d| d.with_timezone(&Utc))
        else {
            continue;
        };
        if utc < start || utc >= end {
            continue;
        }
        let status = bundle
            .assignments
            .get(&r.id)
            .map(|a| a.status.clone())
            .unwrap_or(AssignmentStatus::Unassigned);
        let to_this = bundle
            .assignments
            .get(&r.id)
            .is_some_and(|a| a.banner_id.as_deref() == Some(banner.id.as_str()));
        match status {
            AssignmentStatus::Exact if to_this => counts.exact += 1,
            AssignmentStatus::Derived if to_this => counts.derived += 1,
            AssignmentStatus::Ambiguous => counts.ambiguous += 1,
            AssignmentStatus::Unassigned => counts.unassigned += 1,
            _ => {}
        }
    }

    Ok(BannerDetailDto {
        banner: hero.banner,
        rule: hero.rule,
        pity: hero.pity,
        metrics,
        records,
        attribution_counts: counts,
    })
}

fn build_alerts(
    state: &AppState,
    bundle: &Bundle,
    hero_count: usize,
    last_sync: Option<&SyncSummary>,
) -> Vec<AlertDto> {
    let mut alerts: Vec<(u8, AlertDto)> = Vec::new();
    let has_pending = state
        .links
        .read()
        .get_for_account(&bundle.account)
        .is_some_and(|p| !p.used);
    if has_pending {
        alerts.push((
            0,
            AlertDto {
                kind: "pending_link".into(),
                severity: "info".into(),
                title: "已捕获新链接，等待同步".into(),
                detail: "确认后即可拉取最新记录。".into(),
                action: "/sync".into(),
            },
        ));
    }
    if let Some(sync) = last_sync {
        if sync.result == "partial" {
            alerts.push((
                1,
                AlertDto {
                    kind: "sync_partial".into(),
                    severity: "amber".into(),
                    title: "上次同步部分完成".into(),
                    detail: format!(
                        "{} 个卡池未成功，已保留成功拉取的记录。",
                        sync.total_pools - sync.completed_pools
                    ),
                    action: "/sync".into(),
                },
            ));
        } else if sync.result == "expired" {
            alerts.push((
                1,
                AlertDto {
                    kind: "sync_expired".into(),
                    severity: "info".into(),
                    title: "链接已过期".into(),
                    detail: "请在游戏内重新打开一次 唤取 → 唤取记录。".into(),
                    action: "/sync".into(),
                },
            ));
        }
    }
    let catalog = state.catalog.read();
    if catalog.degraded {
        alerts.push((
            2,
            AlertDto {
                kind: "catalog_degraded".into(),
                severity: "neutral".into(),
                title: "当前使用内置基线（降级）".into(),
                detail: "目录更新后会自动重新归类，抽卡记录不会丢失。".into(),
                action: "/settings".into(),
            },
        ));
    }
    if hero_count == 0 {
        alerts.push((
            4,
            AlertDto {
                kind: "catalog_no_current".into(),
                severity: "neutral".into(),
                title: "没有当期卡池资料".into(),
                detail: "卡池目录更新后会显示当期卡池；已有记录仍会保留并归入未归档。".into(),
                action: "/banners".into(),
            },
        ));
    }
    let account_dto = account_dto(state, &bundle.account);
    if !account_dto.has_active_link && !account_dto.has_remembered_link && !has_pending {
        alerts.push((
            3,
            AlertDto {
                kind: "link_missing".into(),
                severity: "neutral".into(),
                title: "需要连接唤取记录".into(),
                detail: "在游戏内打开一次 唤取 → 唤取记录，即可自动捕获。".into(),
                action: "/sync".into(),
            },
        ));
    }
    let assets = state.assets.status();
    if assets.installed.is_none() && assets.local_art_files == 0 {
        alerts.push((
            5,
            AlertDto {
                kind: "assets_placeholder".into(),
                severity: "neutral".into(),
                title: "美术资源未安装".into(),
                detail: "当前使用自绘占位图，不影响记录、统计和同步。".into(),
                action: "/settings".into(),
            },
        ));
    }
    drop(catalog);
    alerts.sort_by_key(|(p, _)| *p);
    alerts.into_iter().map(|(_, a)| a).collect()
}

pub fn build_overview(state: &AppState, account_id: &str) -> Result<OverviewDto, String> {
    let bundle = load_bundle(state, account_id)?;
    let now = Utc::now();
    let mut current_banners: Vec<&Banner> = bundle
        .catalog
        .banners
        .iter()
        .filter(|b| b.region == bundle.account.region && b.contains(now))
        .collect();
    current_banners.sort_by_key(|b| {
        (
            b.pool_type != 1,
            run_kind_sort_rank(&b.run_kind),
            b.start_utc(),
        )
    });
    let hero_banners: Vec<BannerHeroDto> = current_banners
        .iter()
        .map(|b| banner_hero(&bundle, b, now))
        .collect();
    let metrics = metrics_for(bundle.records.iter(), &bundle, true);
    let pool_stats = build_pool_stats(&bundle);
    let imported_count = bundle
        .records
        .iter()
        .filter(|r| r.source != "official")
        .count();
    let last_sync = state.sync_summaries.read().get(account_id).cloned();
    let alerts = build_alerts(state, &bundle, hero_banners.len(), last_sync.as_ref());
    Ok(OverviewDto {
        account: account_dto(state, &bundle.account),
        hero_banners,
        metrics,
        alerts,
        pool_stats,
        record_count: bundle.records.len(),
        imported_count,
        last_sync,
    })
}

fn build_pool_stats(bundle: &Bundle) -> Vec<PoolTypeStatDto> {
    let mut by_pool: BTreeMap<u32, Vec<&PullRecord>> = BTreeMap::new();
    for r in &bundle.records {
        by_pool.entry(r.pool_type_id).or_default().push(r);
    }
    let mut out: Vec<PoolTypeStatDto> = by_pool
        .into_iter()
        .map(|(pt_id, recs)| {
            let pt = bundle.catalog.pool_type(pt_id);
            let pack = pt
                .and_then(|p| p.default_rule_pack.as_deref())
                .and_then(|id| bundle.catalog.rule_pack(id));
            let status = pack
                .map(|p| rule_status_str(&p.status))
                .unwrap_or("unknown")
                .to_string();
            let group_state = bundle
                .analysis
                .type_groups
                .get(&pt_id)
                .and_then(|gk| bundle.analysis.groups.get(gk));
            let fallback = if pt.is_none() {
                "unregistered_type"
            } else if pack.is_some_and(|p| p.is_confirmed()) {
                "type_rule_varies"
            } else {
                "rule_unconfirmed"
            };
            let pity = pity_for_pack(pack, group_state, fallback);
            PoolTypeStatDto {
                pool_type_id: pt_id,
                pool_type_name: bundle.catalog.pool_type_name(pt_id, "zh-Hans"),
                total_pulls: recs.iter().map(|r| r.units as u64).sum(),
                five_stars: recs.iter().filter(|r| r.quality == 5).count() as u64,
                rule_status_label: rule_status_label(&status).to_string(),
                rule_status: status,
                inference: pity.inference.clone(),
                current_pity: pity.current,
                current_pity_min: pity.minimum,
                guarantee: pity.guarantee.clone(),
                has_records: true,
            }
        })
        .collect();
    out.sort_by_key(|item| std::cmp::Reverse(item.total_pulls));
    out
}

pub fn build_sync_state(
    state: &AppState,
    account_id: Option<&str>,
) -> Result<SyncStateDto, String> {
    let account = match account_id {
        Some(id) => state
            .db
            .get_account(id)
            .map_err(|_| "db_error".to_string())?,
        None => None,
    };
    let dto = account.as_ref().map(|a| account_dto(state, a));
    let pending = account.as_ref().and_then(|a| {
        let links = state.links.read();
        let info = links.get_for_account(a)?;
        if info.used {
            return None;
        }
        let link = info.link.clone();
        drop(links);
        Some(PendingLinkSummaryDto::from(
            state.pending_summary_for_link(&link),
        ))
    });
    let recent_runs = account
        .as_ref()
        .map(|a| state.db.recent_sync_runs(&a.id, 6).unwrap_or_default())
        .unwrap_or_default()
        .into_iter()
        .map(|(id, provider, result, started_at)| SyncRunDto {
            id,
            provider,
            result,
            started_at,
        })
        .collect();
    Ok(SyncStateDto {
        account_id: account.as_ref().map(|a| a.id.clone()),
        last_sync: account
            .as_ref()
            .and_then(|a| state.sync_summaries.read().get(&a.id).cloned()),
        pending_link: pending,
        has_active_link: dto.as_ref().is_some_and(|d| d.has_active_link),
        has_remembered_link: dto.as_ref().is_some_and(|d| d.has_remembered_link),
        link_ready: dto
            .as_ref()
            .is_some_and(|d| d.has_active_link || d.has_remembered_link),
        log_candidates: log_candidate_dtos(state),
        watched_paths: state
            .watched_paths
            .read()
            .iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect(),
        cloud: cloud_state(state),
        sync_busy: state.sync_running.load(std::sync::atomic::Ordering::SeqCst),
        recent_runs,
    })
}

pub fn build_import_preview(
    state: &AppState,
    import_id: String,
    parsed: &crate::import_export::ParsedImport,
) -> ImportPreviewDto {
    let format_label = if parsed.format == crate::import_export::BACKUP_FORMAT {
        "本应用完整备份".to_string()
    } else if parsed.format == crate::import_export::APP_DATA_FORMAT {
        "本应用旧数据目录".to_string()
    } else {
        "WuWa Tracker 导出".to_string()
    };
    let mut duplicate_estimate = 0usize;
    let mut groups = Vec::with_capacity(parsed.groups.len());
    for (group_index, group) in parsed.groups.iter().enumerate() {
        let record_count = parsed
            .records
            .iter()
            .filter(|r| r.group_index == group_index)
            .count();
        let (player_id_masked, server_id_masked) = match &group.identity {
            Some(identity) => (
                Some(mask_identifier(&identity.player_id)),
                Some(mask_identifier(&identity.server_id)),
            ),
            None => (None, None),
        };

        let mut match_status = "unidentified";
        let mut existing_account_id = None;
        let mut existing_account_label = None;
        let mut group_duplicate_estimate = None;

        if let Some(identity) = &group.identity {
            let existing = state
                .db
                .find_account(&identity.player_id, &identity.server_id)
                .ok()
                .flatten();
            if let Some(account) = existing {
                match_status = "existing";
                existing_account_id = Some(account.id.clone());
                existing_account_label = Some(account.label.clone());
                group_duplicate_estimate =
                    crate::import_export::estimate_group_duplicates(&state.db, parsed, group_index);
            } else {
                match_status = if group.region.is_some() {
                    "new"
                } else {
                    "needs_region"
                };
                group_duplicate_estimate = Some(0);
            }
            if let Some(count) = group_duplicate_estimate {
                duplicate_estimate += count;
            }
        }

        groups.push(ImportGroupPreviewDto {
            group_index,
            label: group.label.clone(),
            player_id_masked,
            server_id_masked,
            region: group.region.clone(),
            record_count,
            duplicate_estimate: group_duplicate_estimate,
            match_status: match_status.to_string(),
            existing_account_id,
            existing_account_label,
        });
    }

    ImportPreviewDto {
        import_id,
        format: parsed.format.clone(),
        format_label,
        groups,
        records_total: parsed.records.len(),
        invalid_records: parsed.invalid_records,
        duplicate_estimate,
        notes: parsed.notes.clone(),
    }
}

// ---------- gacha summary & codex (single-page stats + gallery) ----------

#[derive(Clone, Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GachaStatsDto {
    pub total_pulls: u64,
    pub five_star_count: u64,
    pub up_count: u64,
    pub loss_count: u64,
    pub guaranteed_featured_count: u64,
    pub unknown_count: u64,
    pub unclassified_count: u64,
    pub standard_five_star_count: u64,
    pub average_five_star_pulls: Option<f64>,
    pub average_five_star_pulls_min: Option<f64>,
    pub known_cost_count: u64,
    pub average_up_pulls: Option<f64>,
    pub average_up_pulls_min: Option<f64>,
    pub featured_character_count: u64,
    pub average_featured_character_pulls: Option<f64>,
    pub average_featured_character_pulls_min: Option<f64>,
    pub loss_rate: Option<f64>,
    pub up_rate: Option<f64>,
    pub inference: Option<InferenceDto>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GachaFiveStarDto {
    pub record_id: i64,
    pub resource_id: i64,
    pub name: String,
    pub kind: String,
    pub rarity: u32,
    pub pool_type_id: u32,
    pub pool_type_name: String,
    pub banner_id: Option<String>,
    pub banner_title: Option<String>,
    pub pulled_at_raw: String,
    pub pulled_at_utc: Option<String>,
    pub cost: Option<u32>,
    pub cost_min: Option<u32>,
    pub outcome: Option<String>,
    pub outcome_label: String,
    pub is_loss: bool,
    pub guarantee_before: Option<String>,
    pub inference_state: String,
    pub reasons: Vec<String>,
    pub reasons_text: Vec<String>,
    pub units: u32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GachaOtherRecordDto {
    pub record_id: i64,
    pub resource_id: i64,
    pub name: String,
    pub kind: String,
    pub quality: u32,
    pub units: u32,
    pub pool_type_id: u32,
    pub pool_type_name: String,
    pub banner_title: Option<String>,
    pub pulled_at_raw: String,
    pub pulled_at_utc: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GachaGroupDto {
    pub key: String,
    pub label: String,
    pub pool_type_ids: Vec<u32>,
    pub stats: GachaStatsDto,
    pub current_pity: Option<u32>,
    pub current_pity_min: Option<u32>,
    pub hard_pity: Option<u32>,
    pub guarantee: Option<String>,
    pub rule_status: String,
    pub rule_status_label: String,
    pub five_stars: Vec<GachaFiveStarDto>,
    pub other_records: Vec<GachaOtherRecordDto>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GachaSummaryDto {
    pub account: AccountDto,
    pub totals: GachaStatsDto,
    pub groups: Vec<GachaGroupDto>,
    pub current_banners: Vec<BannerDto>,
    pub catalog_version: String,
    pub game_version: String,
    pub record_count: usize,
    pub first_record_at: Option<String>,
    pub last_record_at: Option<String>,
    pub span_days: Option<i64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexResourceDto {
    pub id: i64,
    pub kind: String,
    pub rarity: u32,
    pub name: String,
    pub name_en: String,
    pub aliases: Vec<String>,
    pub banner_ids: Vec<String>,
    pub standard: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexDto {
    pub region: String,
    pub catalog_version: String,
    pub game_version: String,
    pub banners: Vec<BannerDto>,
    pub resources: Vec<CodexResourceDto>,
}

fn guarantee_str(g: &crate::rules::Guarantee) -> &'static str {
    match g {
        crate::rules::Guarantee::Small => "small",
        crate::rules::Guarantee::Large => "large",
        crate::rules::Guarantee::FeaturedGuaranteed => "featured_guaranteed",
    }
}

fn pack_for_record<'a>(
    catalog: &'a Catalog,
    assignment: Option<&BannerAssignment>,
    pool_type: u32,
) -> Option<&'a crate::catalog::RulePack> {
    if let Some(banner) = assignment
        .and_then(|a| a.banner_id.as_deref())
        .and_then(|id| catalog.banner(id))
    {
        if let Some(pack) = catalog.rule_pack(&banner.rule_pack) {
            return Some(pack);
        }
    }
    catalog
        .pool_type(pool_type)
        .and_then(|pt| pt.default_rule_pack.as_deref())
        .and_then(|id| catalog.rule_pack(id))
}

fn record_kind_label(raw: &str) -> Option<&'static str> {
    let raw = raw.trim();
    if raw.eq_ignore_ascii_case("resonator") || raw == "角色" {
        Some("resonator")
    } else if raw.eq_ignore_ascii_case("weapon") || raw == "武器" {
        Some("weapon")
    } else {
        None
    }
}

/// Resolves the canonical kind ("resonator" / "weapon") for a stored record.
/// Direct API sync and legacy imports keep the localized `resourceType`
/// ("角色" / "武器") verbatim, so raw record values cannot be compared with
/// catalog kinds directly.
fn record_resource_kind(record: &PullRecord, catalog: &Catalog) -> String {
    catalog
        .resource(record.resource_id)
        .map(|r| r.kind.clone())
        .or_else(|| record_kind_label(&record.resource_kind).map(str::to_string))
        .unwrap_or_else(|| record.resource_kind.clone())
}

fn record_is_resonator(record: &PullRecord, catalog: &Catalog) -> bool {
    record_resource_kind(record, catalog) == "resonator"
}

struct StatsAccum {
    total_pulls: u64,
    five_star_count: u64,
    up_count: u64,
    loss_count: u64,
    guaranteed_featured_count: u64,
    unknown_count: u64,
    unclassified_count: u64,
    standard_five_star_count: u64,
    exact_sum: f64,
    exact_count: u64,
    min_sum: f64,
    min_count: u64,
    featured_character_count: u64,
    character_five_star_count: u64,
    character_exact_sum: f64,
    character_exact_count: u64,
    character_min_sum: f64,
    character_min_count: u64,
    reasons: Vec<String>,
}

impl StatsAccum {
    fn new() -> Self {
        Self {
            total_pulls: 0,
            five_star_count: 0,
            up_count: 0,
            loss_count: 0,
            guaranteed_featured_count: 0,
            unknown_count: 0,
            unclassified_count: 0,
            standard_five_star_count: 0,
            exact_sum: 0.0,
            exact_count: 0,
            min_sum: 0.0,
            min_count: 0,
            featured_character_count: 0,
            character_five_star_count: 0,
            character_exact_sum: 0.0,
            character_exact_count: 0,
            character_min_sum: 0.0,
            character_min_count: 0,
            reasons: Vec::new(),
        }
    }

    fn add_reason(&mut self, reason: &str) {
        if !self.reasons.iter().any(|r| r == reason) {
            self.reasons.push(reason.to_string());
        }
    }

    fn add_record(
        &mut self,
        record: &PullRecord,
        assignment: Option<&BannerAssignment>,
        derived: Option<&RecordDerived>,
        catalog: &Catalog,
    ) {
        self.total_pulls += record.units as u64;
        if record.quality != 5 {
            return;
        }
        self.five_star_count += 1;
        let pack = pack_for_record(catalog, assignment, record.pool_type_id);
        let policy = pack.map(|p| p.featured_policy.clone());
        let inference_ready = pack.is_some_and(|p| p.inference_ready());
        let outcome = derived.and_then(|d| d.outcome.clone());
        // 总览「每个限定角色平均」与「限定角色池」卡片的 UP 均保持同一口径：
        // 只统计限定角色池（pool_type 1）的五星，不把联动 / 新手自选等角色池混入。
        let featured_character_pool = record.pool_type_id == 1
            && inference_ready
            && record_is_resonator(record, catalog)
            && matches!(
                policy.as_ref(),
                Some(FeaturedPolicy::CoinFlipWithGuarantee | FeaturedPolicy::GuaranteedFeatured)
            );
        if featured_character_pool {
            self.character_five_star_count += 1;
        }
        if let Some(d) = derived {
            if let Some(cost) = d.five_star_cost {
                self.exact_sum += cost as f64;
                self.exact_count += 1;
                if featured_character_pool {
                    self.character_exact_sum += cost as f64;
                    self.character_exact_count += 1;
                }
            } else if let Some(min) = d.five_star_cost_min {
                self.min_sum += min as f64;
                self.min_count += 1;
                if featured_character_pool {
                    self.character_min_sum += min as f64;
                    self.character_min_count += 1;
                }
            }
            for r in &d.reasons {
                if matches!(
                    r.as_str(),
                    "rule_unconfirmed"
                        | "banner_ambiguous"
                        | "gap_in_carry_chain"
                        | "unknown_outcome"
                        | "guarantee_violated"
                        | "outcome_contradicts_rule"
                        | "multi_unit_ambiguous"
                        | "order_ambiguous"
                        | "history_before_records"
                        | "type_rule_varies"
                ) {
                    self.add_reason(r);
                }
            }
        }
        match (inference_ready, policy, outcome) {
            (false, _, _) | (_, _, None) => {
                self.unclassified_count += 1;
                if !inference_ready {
                    self.add_reason("rule_unconfirmed");
                }
            }
            (true, Some(FeaturedPolicy::CoinFlipWithGuarantee), Some(Outcome::Featured)) => {
                self.up_count += 1;
                if featured_character_pool {
                    self.featured_character_count += 1;
                }
            }
            (true, Some(FeaturedPolicy::CoinFlipWithGuarantee), Some(Outcome::Standard)) => {
                self.loss_count += 1;
            }
            (true, Some(FeaturedPolicy::GuaranteedFeatured), Some(Outcome::Featured)) => {
                self.guaranteed_featured_count += 1;
                if featured_character_pool {
                    self.featured_character_count += 1;
                }
            }
            (true, Some(FeaturedPolicy::NoFeatured), Some(Outcome::NotApplicable)) => {
                self.standard_five_star_count += 1;
            }
            (_, _, Some(Outcome::Unknown)) => {
                self.unknown_count += 1;
            }
            (_, _, Some(Outcome::Featured)) => {
                self.up_count += 1;
            }
            (_, _, Some(Outcome::Standard)) => {
                self.loss_count += 1;
            }
            (_, _, Some(Outcome::NotApplicable)) => {
                self.standard_five_star_count += 1;
            }
        }
    }

    fn finish(self) -> GachaStatsDto {
        let total_costed = self.exact_count + self.min_count;
        let average_five_star_pulls = if self.exact_count > 0 {
            Some(self.exact_sum / self.exact_count as f64)
        } else {
            None
        };
        let average_five_star_pulls_min = if total_costed > 0 {
            Some((self.exact_sum + self.min_sum) / total_costed as f64)
        } else {
            None
        };
        let featured_total = self.up_count + self.guaranteed_featured_count;
        let average_up_pulls = if featured_total > 0
            && self.min_count == 0
            && self.exact_count == self.five_star_count
        {
            Some(self.exact_sum / featured_total as f64)
        } else {
            None
        };
        let average_up_pulls_min = if featured_total > 0 && total_costed > 0 {
            Some((self.exact_sum + self.min_sum) / featured_total as f64)
        } else {
            None
        };
        let character_costed = self.character_exact_count + self.character_min_count;
        let average_featured_character_pulls = if self.featured_character_count > 0
            && self.character_min_count == 0
            && self.character_exact_count == self.character_five_star_count
        {
            Some(self.character_exact_sum / self.featured_character_count as f64)
        } else {
            None
        };
        let average_featured_character_pulls_min =
            if self.featured_character_count > 0 && character_costed > 0 {
                Some(
                    (self.character_exact_sum + self.character_min_sum)
                        / self.featured_character_count as f64,
                )
            } else {
                None
            };
        let coin_classified = self.up_count + self.loss_count;
        let loss_rate = if coin_classified > 0 && self.guaranteed_featured_count == 0 {
            Some(self.loss_count as f64 / coin_classified as f64)
        } else {
            None
        };
        let up_rate = if coin_classified > 0 && self.guaranteed_featured_count == 0 {
            Some(self.up_count as f64 / coin_classified as f64)
        } else {
            None
        };
        let classified =
            coin_classified + self.guaranteed_featured_count + self.standard_five_star_count;
        let inference = if self.unclassified_count == 0 && self.unknown_count == 0 {
            if self.five_star_count == 0 {
                Some(inference_dto(
                    &InferenceState::FactsOnly,
                    &["no_featured_data".to_string()],
                ))
            } else {
                Some(inference_dto(&InferenceState::Confirmed, &[]))
            }
        } else if classified > 0 {
            Some(inference_dto(&InferenceState::Uncertain, &self.reasons))
        } else {
            Some(inference_dto(&InferenceState::FactsOnly, &self.reasons))
        };
        GachaStatsDto {
            total_pulls: self.total_pulls,
            five_star_count: self.five_star_count,
            up_count: self.up_count,
            loss_count: self.loss_count,
            guaranteed_featured_count: self.guaranteed_featured_count,
            unknown_count: self.unknown_count,
            unclassified_count: self.unclassified_count,
            standard_five_star_count: self.standard_five_star_count,
            average_five_star_pulls,
            average_five_star_pulls_min,
            known_cost_count: total_costed,
            average_up_pulls,
            average_up_pulls_min,
            featured_character_count: self.featured_character_count,
            average_featured_character_pulls,
            average_featured_character_pulls_min,
            loss_rate,
            up_rate,
            inference,
        }
    }
}

const GACHA_GROUPS: &[(&str, &str, &[u32])] = &[
    ("featured-resonator", "限定角色池", &[1]),
    ("featured-weapon", "专武池", &[2]),
    ("collab-resonator", "联动角色池", &[10]),
    ("collab-weapon", "联动武器池", &[11]),
    ("reverb", "忆旅池", &[12, 13]),
    ("standard", "常驻池", &[3, 4]),
    ("other", "其他池", &[5, 6, 7, 8, 9, 14, 15]),
];

fn five_star_history_dto(record: &PullRecord, bundle: &Bundle) -> GachaFiveStarDto {
    let derived = bundle.analysis.records.get(&record.id);
    let assignment = bundle.assignments.get(&record.id);
    let banner = assignment
        .and_then(|a| a.banner_id.as_deref())
        .and_then(|id| bundle.catalog.banner(id));
    let resource = bundle.catalog.resource(record.resource_id);
    let pack = pack_for_record(&bundle.catalog, assignment, record.pool_type_id);
    let policy = pack.map(|p| p.featured_policy.clone());
    let inference_ready = pack.is_some_and(|p| p.inference_ready());
    let outcome = derived.and_then(|d| d.outcome.clone());
    let is_loss = inference_ready
        && policy == Some(FeaturedPolicy::CoinFlipWithGuarantee)
        && outcome == Some(Outcome::Standard);
    let outcome_label = if is_loss {
        "歪".to_string()
    } else if policy == Some(FeaturedPolicy::NoFeatured) && outcome == Some(Outcome::NotApplicable)
    {
        "常驻".to_string()
    } else {
        match outcome {
            Some(Outcome::Featured) => "UP".to_string(),
            Some(Outcome::Standard) => "歪".to_string(),
            Some(Outcome::NotApplicable) => "常驻".to_string(),
            _ => "待确认".to_string(),
        }
    };
    let reasons = derived.map(|d| d.reasons.clone()).unwrap_or_default();
    GachaFiveStarDto {
        record_id: record.id,
        resource_id: record.resource_id,
        name: catalog_resource_name(&bundle.catalog, record.resource_id, &record.api_name),
        kind: record_resource_kind(record, &bundle.catalog),
        rarity: resource.map(|r| r.rarity).unwrap_or(record.quality),
        pool_type_id: record.pool_type_id,
        pool_type_name: bundle
            .catalog
            .pool_type_name(record.pool_type_id, "zh-Hans"),
        banner_id: banner.map(|b| b.id.clone()),
        banner_title: banner.map(|b| b.title_for("zh-Hans")),
        pulled_at_raw: record.pulled_at_raw.clone(),
        pulled_at_utc: record.pulled_at_utc.clone(),
        cost: derived.and_then(|d| d.five_star_cost),
        cost_min: derived.and_then(|d| d.five_star_cost_min),
        outcome: outcome.as_ref().map(|o| outcome_str(o).to_string()),
        outcome_label,
        is_loss,
        guarantee_before: derived
            .and_then(|d| d.guarantee_before.as_ref())
            .map(|g| guarantee_str(g).to_string()),
        inference_state: derived
            .map(|d| inference_dto(&d.inference.state, &d.inference.reasons).state)
            .unwrap_or_else(|| "facts_only".to_string()),
        reasons_text: reasons.iter().map(|r| reason_label(r)).collect(),
        reasons,
        units: record.units,
    }
}

fn other_record_dto(record: &PullRecord, bundle: &Bundle) -> GachaOtherRecordDto {
    let assignment = bundle.assignments.get(&record.id);
    let banner = assignment
        .and_then(|a| a.banner_id.as_deref())
        .and_then(|id| bundle.catalog.banner(id));
    GachaOtherRecordDto {
        record_id: record.id,
        resource_id: record.resource_id,
        name: catalog_resource_name(&bundle.catalog, record.resource_id, &record.api_name),
        kind: record_resource_kind(record, &bundle.catalog),
        quality: record.quality,
        units: record.units,
        pool_type_id: record.pool_type_id,
        pool_type_name: bundle
            .catalog
            .pool_type_name(record.pool_type_id, "zh-Hans"),
        banner_title: banner.map(|b| b.title_for("zh-Hans")),
        pulled_at_raw: record.pulled_at_raw.clone(),
        pulled_at_utc: record.pulled_at_utc.clone(),
    }
}

fn group_rule_info(catalog: &Catalog, pool_types: &[u32]) -> (String, String, Option<u32>) {
    let packs: Vec<&crate::catalog::RulePack> = pool_types
        .iter()
        .filter_map(|pt| {
            catalog
                .pool_type(*pt)
                .and_then(|p| p.default_rule_pack.as_deref())
                .and_then(|id| catalog.rule_pack(id))
        })
        .collect();
    let confirmed = !packs.is_empty() && packs.iter().all(|p| p.is_confirmed());
    let status = if confirmed {
        "confirmed".to_string()
    } else if packs.iter().any(|p| p.status == RuleStatus::Provisional) {
        "provisional".to_string()
    } else {
        "unknown".to_string()
    };
    let hard_pity = if confirmed {
        packs.iter().find_map(|p| p.hard_pity)
    } else {
        None
    };
    (
        status.clone(),
        rule_status_label(&status).to_string(),
        hard_pity,
    )
}

pub fn build_gacha_summary(state: &AppState, account_id: &str) -> Result<GachaSummaryDto, String> {
    let bundle = load_bundle(state, account_id)?;
    let now = Utc::now();
    let mut totals_acc = StatsAccum::new();
    for record in &bundle.records {
        totals_acc.add_record(
            record,
            bundle.assignments.get(&record.id),
            bundle.analysis.records.get(&record.id),
            &bundle.catalog,
        );
    }
    let totals = totals_acc.finish();

    let mut groups = Vec::new();
    for (key, label, pool_types) in GACHA_GROUPS {
        let mut acc = StatsAccum::new();
        let mut five_stars: Vec<&PullRecord> = Vec::new();
        let mut others: Vec<&PullRecord> = Vec::new();
        for record in &bundle.records {
            if !pool_types.contains(&record.pool_type_id) {
                continue;
            }
            acc.add_record(
                record,
                bundle.assignments.get(&record.id),
                bundle.analysis.records.get(&record.id),
                &bundle.catalog,
            );
            if record.quality == 5 {
                five_stars.push(record);
            } else {
                others.push(record);
            }
        }
        let (rule_status, rule_status_label, hard_pity) =
            group_rule_info(&bundle.catalog, pool_types);
        let group_key = match *key {
            "featured-resonator" => bundle.analysis.groups.get("group:featured-resonator"),
            "featured-weapon" => bundle.analysis.groups.get("group:featured-weapon"),
            "standard" => bundle
                .analysis
                .groups
                .get("none:3")
                .or_else(|| bundle.analysis.groups.get("none:4")),
            _ => None,
        };
        let five_stars = sort_newest(&five_stars)
            .into_iter()
            .map(|r| five_star_history_dto(r, &bundle))
            .collect();
        let other_records = sort_newest(&others)
            .into_iter()
            .map(|r| other_record_dto(r, &bundle))
            .collect();
        groups.push(GachaGroupDto {
            key: (*key).to_string(),
            label: (*label).to_string(),
            pool_type_ids: pool_types.to_vec(),
            stats: acc.finish(),
            current_pity: group_key.and_then(|g| g.current_pity),
            current_pity_min: group_key.and_then(|g| g.current_pity_min),
            hard_pity: hard_pity.or_else(|| {
                group_key.and_then(|g| {
                    bundle
                        .catalog
                        .rule_pack(g.rule_pack_id.as_deref().unwrap_or(""))
                        .and_then(|p| p.hard_pity)
                })
            }),
            guarantee: group_key
                .and_then(|g| g.guarantee.as_ref().map(guarantee_str).map(str::to_string)),
            rule_status,
            rule_status_label,
            five_stars,
            other_records,
        });
    }

    let mut current_banners: Vec<&Banner> = bundle
        .catalog
        .banners
        .iter()
        .filter(|b| b.region == bundle.account.region && b.contains(now))
        .collect();
    sort_current_banners(&mut current_banners);
    let current_banners = current_banners
        .into_iter()
        .map(|b| banner_dto(&bundle.catalog, b, now))
        .collect();

    let mut first_record_at: Option<&str> = None;
    let mut last_record_at: Option<&str> = None;
    for record in &bundle.records {
        let raw = record.pulled_at_raw.as_str();
        if first_record_at.is_none_or(|cur| raw < cur) {
            first_record_at = Some(raw);
        }
        if last_record_at.is_none_or(|cur| raw > cur) {
            last_record_at = Some(raw);
        }
    }
    let parse_day = |value: Option<&str>| {
        value
            .and_then(|s| s.get(0..10))
            .and_then(|day| NaiveDate::parse_from_str(day, "%Y-%m-%d").ok())
    };
    let span_days = match (parse_day(first_record_at), parse_day(last_record_at)) {
        (Some(from), Some(to)) if to >= from => Some((to - from).num_days() + 1),
        _ => None,
    };

    Ok(GachaSummaryDto {
        account: account_dto(state, &bundle.account),
        totals,
        groups,
        current_banners,
        catalog_version: bundle.catalog.catalog_version.clone(),
        game_version: bundle.catalog.game_version.clone(),
        record_count: bundle.records.len(),
        first_record_at: first_record_at.map(str::to_string),
        last_record_at: last_record_at.map(str::to_string),
        span_days,
    })
}

pub fn build_codex(state: &AppState, account_id: &str) -> Result<CodexDto, String> {
    let account = state
        .db
        .get_account(account_id)
        .map_err(|_| "db_error".to_string())?
        .ok_or_else(|| "account_not_found".to_string())?;
    let catalog = state.catalog.read().catalog.clone();
    let now = Utc::now();
    let mut banners: Vec<&Banner> = catalog
        .banners
        .iter()
        .filter(|b| b.region == account.region)
        .collect();
    banners.sort_by(|a, b| {
        let phase_rank = |x: &Banner| {
            if x.contains(now) {
                0
            } else if x.start_utc().is_some_and(|s| s > now) {
                1
            } else {
                2
            }
        };
        phase_rank(a)
            .cmp(&phase_rank(b))
            .then_with(|| b.start_utc().cmp(&a.start_utc()))
    });
    let banner_dtos: Vec<BannerDto> = banners
        .iter()
        .map(|b| banner_dto(&catalog, b, now))
        .collect();
    let mut banner_ids_by_resource: HashMap<i64, Vec<String>> = HashMap::new();
    for banner in &catalog.banners {
        if banner.region != account.region {
            continue;
        }
        for id in banner
            .featured_five_star_ids
            .iter()
            .chain(banner.featured_four_star_ids.iter())
        {
            let list = banner_ids_by_resource.entry(*id).or_default();
            if !list.contains(&banner.id) {
                list.push(banner.id.clone());
            }
        }
    }
    let standard_ids: HashSet<i64> = catalog
        .rosters
        .iter()
        .filter(|roster| roster.id.starts_with("standard-"))
        .flat_map(|roster| roster.resource_ids.iter().copied())
        .collect();
    let resources = catalog
        .resources
        .iter()
        .map(|r| CodexResourceDto {
            id: r.id,
            kind: r.kind.clone(),
            rarity: r.rarity,
            name: r
                .name_for("zh-Hans")
                .unwrap_or_else(|| format!("资源 #{}", r.id)),
            name_en: r.name_for("en").unwrap_or_default(),
            aliases: r.aliases.clone(),
            banner_ids: banner_ids_by_resource.remove(&r.id).unwrap_or_default(),
            standard: standard_ids.contains(&r.id),
        })
        .collect();
    Ok(CodexDto {
        region: account.region,
        catalog_version: catalog.catalog_version,
        game_version: catalog.game_version,
        banners: banner_dtos,
        resources,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn baseline_resources_resolve_names_for_banners_and_records() {
        let catalog = crate::catalog::baseline_catalog().unwrap();
        let banner = catalog
            .banners
            .iter()
            .find(|b| !b.featured_five_star_ids.is_empty())
            .expect("baseline has featured banners");
        let refs: Vec<ResourceRefDto> = banner
            .featured_five_star_ids
            .iter()
            .map(|id| resource_ref(&catalog, *id))
            .collect();
        assert!(!refs.is_empty());
        assert_ne!(refs[0].kind, "unknown");
        assert!(!refs[0].name.starts_with("资源 #"));
        assert_eq!(
            catalog_resource_name(&catalog, 9_999_999, "回退名"),
            "回退名"
        );
        assert_eq!(
            catalog_resource_name(&catalog, 9_999_999, ""),
            "资源 #9999999"
        );
    }

    #[test]
    fn featured_character_average_only_counts_featured_resonator_pool() {
        use crate::model::PullRecord;
        use crate::rules::{Inference, InferenceState, Outcome, RecordDerived};

        fn record(id: i64, pool_type_id: u32, resource_kind: &str) -> PullRecord {
            PullRecord {
                id,
                account_id: "acc".into(),
                pool_type_id,
                resource_id: 1213,
                quality: 5,
                resource_kind: resource_kind.into(),
                units: 1,
                pulled_at_raw: "2026-12-25 12:00:00".into(),
                pulled_at_utc: Some("2026-12-25T04:00:00Z".into()),
                snapshot_index: 0,
                occurrence: 0,
                fingerprint: format!("fp-{id}"),
                api_name: "安娜".into(),
                raw_json: "{}".into(),
                first_seen_at: "2026-12-25T04:00:00Z".into(),
                source: "official".into(),
            }
        }

        fn derived(cost: u32, outcome: Outcome) -> RecordDerived {
            RecordDerived {
                five_star_cost: Some(cost),
                five_star_cost_min: Some(cost),
                outcome: Some(outcome),
                guarantee_before: None,
                inference: Inference {
                    state: InferenceState::Confirmed,
                    reasons: vec![],
                },
                reasons: vec![],
            }
        }

        let catalog = crate::catalog::baseline_catalog().unwrap();
        let mut acc = StatsAccum::new();
        let featured = record(1, 1, "角色");
        let loss = record(2, 1, "角色");
        let collab = record(3, 10, "角色");
        acc.add_record(
            &featured,
            None,
            Some(&derived(60, Outcome::Featured)),
            &catalog,
        );
        acc.add_record(&loss, None, Some(&derived(40, Outcome::Standard)), &catalog);
        // 联动角色池的 UP 不应计入总览「每个限定角色平均」
        acc.add_record(
            &collab,
            None,
            Some(&derived(20, Outcome::Featured)),
            &catalog,
        );
        let stats = acc.finish();
        assert_eq!(stats.featured_character_count, 1);
        assert_eq!(stats.average_featured_character_pulls, Some(100.0));
        assert_eq!(stats.average_featured_character_pulls_min, Some(100.0));
    }

    #[test]
    fn localized_record_kinds_map_to_canonical_entries() {
        assert_eq!(record_kind_label("角色"), Some("resonator"));
        assert_eq!(record_kind_label("武器"), Some("weapon"));
        assert_eq!(record_kind_label("resonator"), Some("resonator"));
        assert_eq!(record_kind_label("Resonator"), Some("resonator"));
        assert_eq!(record_kind_label("weapon"), Some("weapon"));
        assert_eq!(record_kind_label("unknown"), None);
    }

    #[test]
    fn active_debut_banner_sorts_before_reruns() {
        let catalog = crate::catalog::baseline_catalog().unwrap();
        let now = DateTime::parse_from_rfc3339("2026-12-26T00:00:00+08:00")
            .unwrap()
            .with_timezone(&Utc);
        let mut active: Vec<&Banner> = catalog
            .banners
            .iter()
            .filter(|b| b.region == "cn" && b.pool_type == 1 && b.contains(now))
            .collect();
        sort_current_banners(&mut active);
        assert_eq!(active.len(), 3);
        assert_eq!(active[0].title_for("zh-Hans"), "沉溺猩红夜色");
        assert_eq!(active[0].run_kind, RunKind::Debut);
        assert!(active[1..].iter().all(|b| b.run_kind == RunKind::Rerun));
    }

    #[test]
    fn gacha_summary_counts_overlap_loss_and_codex_lists_resources() {
        use crate::normalize::NormalizedRecord;
        let dir = tempfile::tempdir().unwrap();
        let db =
            std::sync::Arc::new(crate::db::Database::open(&dir.path().join("s.sqlite3")).unwrap());
        let state = crate::state::AppState::new(dir.path().to_path_buf(), db).unwrap();
        let account = state
            .db
            .create_account("10001", "srv-sum", "cn", "Asia/Shanghai", "测试")
            .unwrap();
        let mut records = Vec::new();
        for i in 0..10 {
            records.push(NormalizedRecord {
                resource_id: 1202,
                quality: 4,
                resource_kind: "resonator".into(),
                units: 1,
                pulled_at_raw: format!("2026-12-25 12:00:{i:02}"),
                api_name: "炽霞".into(),
                raw_json: "{}".into(),
            });
        }
        records.push(NormalizedRecord {
            resource_id: 1503,
            quality: 5,
            resource_kind: "角色".into(),
            units: 1,
            pulled_at_raw: "2026-12-25 12:00:10".into(),
            api_name: "维里奈".into(),
            raw_json: "{}".into(),
        });
        for i in 11..16 {
            records.push(NormalizedRecord {
                resource_id: 1202,
                quality: 4,
                resource_kind: "resonator".into(),
                units: 1,
                pulled_at_raw: format!("2026-12-25 12:00:{i:02}"),
                api_name: "炽霞".into(),
                raw_json: "{}".into(),
            });
        }
        records.push(NormalizedRecord {
            resource_id: 1213,
            quality: 5,
            resource_kind: "角色".into(),
            units: 1,
            pulled_at_raw: "2026-12-25 12:00:16".into(),
            api_name: "安娜".into(),
            raw_json: "{}".into(),
        });
        state
            .db
            .merge_pool_snapshot(&account.id, 1, &records, "official", "2026-12-25T04:00:00Z")
            .unwrap();
        state.recompute_account(&account.id).unwrap();
        let summary = build_gacha_summary(&state, &account.id).unwrap();
        let group = summary
            .groups
            .iter()
            .find(|g| g.key == "featured-resonator")
            .unwrap();
        assert_eq!(group.stats.five_star_count, 2);
        assert_eq!(group.stats.loss_count, 1);
        assert_eq!(group.stats.up_count, 1);
        assert_eq!(group.stats.total_pulls, 17);
        assert_eq!(summary.totals.featured_character_count, 1);
        assert_eq!(summary.totals.average_featured_character_pulls, None);
        assert_eq!(
            summary.totals.average_featured_character_pulls_min,
            Some(17.0)
        );
        assert_eq!(summary.record_count, 17);
        assert!(summary.first_record_at.is_some());
        assert!(summary.last_record_at.is_some());
        assert!(summary.span_days.is_some_and(|days| days >= 1));
        assert_eq!(group.five_stars.len(), 2);
        let lose = group.five_stars.iter().find(|f| f.is_loss).unwrap();
        assert_eq!(lose.resource_id, 1503);
        assert_eq!(lose.outcome.as_deref(), Some("standard"));
        assert_eq!(lose.banner_id, None);
        let win = group.five_stars.iter().find(|f| !f.is_loss).unwrap();
        assert_eq!(win.kind, "resonator");
        assert_eq!(win.guarantee_before.as_deref(), Some("large"));
        assert_eq!(win.cost, Some(6));
        assert_eq!(group.current_pity, Some(0));

        let codex = build_codex(&state, &account.id).unwrap();
        assert!(codex.banners.len() >= 100);
        assert_eq!(
            codex.resources.len(),
            state.catalog.read().catalog.resources.len()
        );
        let anna = codex.resources.iter().find(|r| r.id == 1213).unwrap();
        assert_eq!(anna.name, "安娜");
        assert!(anna
            .banner_ids
            .iter()
            .any(|id| id.contains("night-drowned-in-crimson")));
        let lumi = codex.resources.iter().find(|r| r.id == 1504).unwrap();
        assert_eq!(lumi.rarity, 4);
        assert_eq!(lumi.name, "灯灯");
        assert!(!anna.standard);
        let verina = codex.resources.iter().find(|r| r.id == 1503).unwrap();
        assert!(verina.standard);
    }

    #[test]
    fn unassigned_beginner_choice_five_star_is_counted_as_guaranteed_featured() {
        use crate::normalize::NormalizedRecord;
        let dir = tempfile::tempdir().unwrap();
        let db =
            std::sync::Arc::new(crate::db::Database::open(&dir.path().join("s.sqlite3")).unwrap());
        let state = crate::state::AppState::new(dir.path().to_path_buf(), db).unwrap();
        let account = state
            .db
            .create_account("10001", "srv-beginner", "cn", "Asia/Shanghai", "测试")
            .unwrap();
        let records = vec![NormalizedRecord {
            resource_id: 1503,
            quality: 5,
            resource_kind: "resonator".into(),
            units: 1,
            pulled_at_raw: "2026-01-07 00:18:09".into(),
            api_name: "维里奈".into(),
            raw_json: "{}".into(),
        }];
        state
            .db
            .merge_pool_snapshot(
                &account.id,
                6,
                &records,
                "import:legacy-assistant",
                "2026-01-06T16:20:00Z",
            )
            .unwrap();
        state.recompute_account(&account.id).unwrap();
        let summary = build_gacha_summary(&state, &account.id).unwrap();
        assert_eq!(summary.totals.five_star_count, 1);
        assert_eq!(summary.totals.guaranteed_featured_count, 1);
        assert_eq!(summary.totals.unknown_count, 0);
        assert_eq!(summary.totals.unclassified_count, 0);
        let group = summary.groups.iter().find(|g| g.key == "other").unwrap();
        let row = &group.five_stars[0];
        assert_eq!(row.outcome.as_deref(), Some("featured"));
        assert_eq!(row.outcome_label, "UP");
        assert_eq!(row.guarantee_before.as_deref(), Some("featured_guaranteed"));
        assert_eq!(row.banner_id, None);
    }

    #[test]
    fn builtin_credits_are_embedded() {
        let credits = builtin_credits();
        assert!(credits.copyright.contains("库洛游戏"));
        assert!(credits
            .sources
            .iter()
            .any(|s| s.id == "official-announcements"));
        assert!(credits.sources.iter().any(|s| s.id == "nanoka"));
        assert!(!credits.removal.is_empty());
        assert!(!credits.updated_at.is_empty());
    }

    #[test]
    fn import_preview_reports_identity_match_region_and_unidentified_groups() {
        let dir = tempfile::tempdir().unwrap();
        let db = std::sync::Arc::new(
            crate::db::Database::open(&dir.path().join("preview.sqlite3")).unwrap(),
        );
        let state = crate::state::AppState::new(dir.path().to_path_buf(), db).unwrap();
        let existing = state
            .db
            .create_account("10001", "srv-1", "cn", "Asia/Shanghai", "主账号")
            .unwrap();
        let raw = serde_json::json!([
            {"gachaType":1,"itemId":1211,"rarity":5,"name":"A","count":1,"time":"2026-01-15 10:00:00","playerId":"10001","serverId":"srv-1","region":"cn"},
            {"gachaType":1,"itemId":1212,"rarity":5,"name":"B","count":1,"time":"2026-01-15 10:00:01","playerId":"20002","serverId":"srv-2"},
            {"gachaType":1,"itemId":1213,"rarity":5,"name":"C","count":1,"time":"2026-01-15 10:00:02"}
        ]);
        let parsed = crate::import_export::parse_import_bytes(raw.to_string().as_bytes()).unwrap();
        let preview = build_import_preview(&state, "import-1".to_string(), &parsed);
        assert_eq!(preview.records_total, 3);
        assert_eq!(preview.groups.len(), 3);

        let matched = &preview.groups[0];
        assert_eq!(matched.match_status, "existing");
        assert_eq!(
            matched.existing_account_id.as_deref(),
            Some(existing.id.as_str())
        );
        assert_eq!(matched.existing_account_label.as_deref(), Some("主账号"));
        assert_eq!(matched.duplicate_estimate, Some(0));

        let needs_region = &preview.groups[1];
        assert_eq!(needs_region.match_status, "needs_region");
        assert!(needs_region.region.is_none());
        assert_eq!(needs_region.duplicate_estimate, Some(0));

        let unidentified = &preview.groups[2];
        assert_eq!(unidentified.match_status, "unidentified");
        assert!(unidentified.player_id_masked.is_none());
        assert_eq!(unidentified.duplicate_estimate, None);
    }
}
