//! Table-driven rule engine. Only confirmed rule packs produce inference; every
//! degraded conclusion carries explicit reasons and, where applicable, a lower bound.

use crate::catalog::{Banner, CarryMode, Catalog, FeaturedPolicy, RulePack};
use crate::model::{AssignmentStatus, BannerAssignment, PullRecord};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap, HashSet};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum InferenceState {
    Confirmed,
    Uncertain,
    FactsOnly,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Inference {
    pub state: InferenceState,
    pub reasons: Vec<String>,
}

impl Inference {
    pub fn facts_only(reason: &str) -> Self {
        Self {
            state: InferenceState::FactsOnly,
            reasons: vec![reason.to_string()],
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Featured,
    Standard,
    Unknown,
    NotApplicable,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Guarantee {
    /// Next five-star is a 50/50 (or equivalent small guarantee).
    Small,
    /// Next five-star is guaranteed featured.
    Large,
    /// Policy guarantees every five-star is featured.
    FeaturedGuaranteed,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct RecordDerived {
    pub five_star_cost: Option<u32>,
    pub five_star_cost_min: Option<u32>,
    pub outcome: Option<Outcome>,
    pub guarantee_before: Option<Guarantee>,
    pub inference: Inference,
    pub reasons: Vec<String>,
}

impl RecordDerived {
    pub fn facts_only(reasons: Vec<String>) -> Self {
        let reasons = if reasons.is_empty() {
            vec!["unassigned".to_string()]
        } else {
            reasons
        };
        Self {
            five_star_cost: None,
            five_star_cost_min: None,
            outcome: None,
            guarantee_before: None,
            inference: Inference {
                state: InferenceState::FactsOnly,
                reasons: reasons.clone(),
            },
            reasons,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct GroupState {
    pub key: String,
    pub rule_pack_id: Option<String>,
    pub total_pulls: u64,
    pub five_stars: u64,
    pub current_pity: Option<u32>,
    pub current_pity_min: Option<u32>,
    pub guarantee: Option<Guarantee>,
    pub inference: Inference,
}

#[derive(Clone, Debug, Default)]
pub struct RuleAnalysis {
    pub records: HashMap<i64, RecordDerived>,
    pub groups: HashMap<String, GroupState>,
    pub banner_groups: HashMap<String, String>,
    pub type_groups: HashMap<u32, String>,
    pub unregistered_pool_types: BTreeSet<u32>,
}

#[derive(Clone, Debug)]
struct TypeCtx {
    pack_id: String,
    group_key: String,
    policy: FeaturedPolicy,
    consistent: bool,
}

fn group_key_for_pack(pack: &RulePack, pool_type: u32, _banner_id: Option<&str>) -> Option<String> {
    if !pack.inference_ready() {
        return None;
    }
    match pack.carry.mode {
        CarryMode::Group => pack
            .carry
            .group
            .as_deref()
            .filter(|g| !g.trim().is_empty())
            .map(|g| format!("group:{g}")),
        // Standard / no-carry pools share one canonical group per pool type so that
        // banner-level and type-level lookups (pool stats) always agree.
        CarryMode::None => Some(format!("none:{pool_type}")),
        CarryMode::Unknown => None,
    }
}

/// Type-level context is allowed only when the type declares a confirmed default rule
/// pack and every banner of that type uses that same pack (DESIGN §8.3).
fn type_contexts(catalog: &Catalog) -> (HashMap<u32, TypeCtx>, HashMap<u32, &'static str>) {
    let mut ok = HashMap::new();
    let mut reasons = HashMap::new();
    for pt in &catalog.pool_types {
        let Some(default_id) = pt.default_rule_pack.as_deref() else {
            reasons.insert(pt.id, "rule_unconfirmed");
            continue;
        };
        let Some(pack) = catalog.rule_pack(default_id) else {
            reasons.insert(pt.id, "rule_unconfirmed");
            continue;
        };
        if !pack.inference_ready() {
            reasons.insert(pt.id, "rule_unconfirmed");
            continue;
        }
        let consistent = catalog
            .banners
            .iter()
            .filter(|b| b.pool_type == pt.id)
            .all(|b| b.rule_pack == default_id);
        if !consistent {
            reasons.insert(pt.id, "type_rule_varies");
        }
        if let Some(gk) = group_key_for_pack(pack, pt.id, None) {
            ok.insert(
                pt.id,
                TypeCtx {
                    pack_id: pack.id.clone(),
                    group_key: gk,
                    policy: pack.featured_policy.clone(),
                    consistent,
                },
            );
        } else {
            reasons.insert(pt.id, "rule_unconfirmed");
        }
    }
    (ok, reasons)
}

/// Public helper for DTO assembly: the type-level carry group when inference exists.
pub fn inferred_type_group_key(catalog: &Catalog, pool_type: u32) -> Option<String> {
    let (ok, _) = type_contexts(catalog);
    ok.get(&pool_type).map(|c| c.group_key.clone())
}

/// Public helper for DTO assembly: the carry group of a confirmed banner.
pub fn banner_group_key(catalog: &Catalog, banner_id: &str) -> Option<String> {
    let banner = catalog.banner(banner_id)?;
    let pack = catalog.rule_pack(&banner.rule_pack)?;
    if !pack.inference_ready() {
        return None;
    }
    group_key_for_pack(pack, banner.pool_type, Some(&banner.id))
}

#[derive(Clone, Debug)]
struct Ctx {
    group_key: Option<String>,
    pack_id: Option<String>,
    policy: Option<FeaturedPolicy>,
    banner_id: Option<String>,
    outcome_allowed: bool,
    fixed_outcome: Option<Outcome>,
    gap: bool,
    facts_only: bool,
    reasons: Vec<String>,
}

impl Ctx {
    fn facts(reasons: Vec<String>) -> Self {
        Self {
            group_key: None,
            pack_id: None,
            policy: None,
            banner_id: None,
            outcome_allowed: false,
            fixed_outcome: None,
            gap: false,
            facts_only: true,
            reasons,
        }
    }
}

fn consensus_outcome(
    record: &PullRecord,
    catalog: &Catalog,
    region: &str,
    tc: &TypeCtx,
) -> Option<Outcome> {
    let utc = record
        .pulled_at_utc
        .as_deref()
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .map(|d| d.with_timezone(&Utc))?;
    let candidates = catalog.banners_covering(record.pool_type_id, region, utc);
    if candidates.len() < 2 {
        return None;
    }
    let pack = catalog.rule_pack(&tc.pack_id)?;
    let roster = pack
        .standard_roster
        .as_deref()
        .and_then(|id| catalog.roster(id));
    let mut outcomes = Vec::new();
    for banner in &candidates {
        if banner.rule_pack != tc.pack_id {
            return None;
        }
        if banner_group_key(catalog, &banner.id).as_deref() != Some(tc.group_key.as_str()) {
            return None;
        }
        let outcome = if banner.featured_five_star_ids.contains(&record.resource_id) {
            Outcome::Featured
        } else if pack.featured_policy == FeaturedPolicy::GuaranteedFeatured {
            return None;
        } else if roster.is_some_and(|r| r.contains(record.resource_id)) {
            Outcome::Standard
        } else {
            return None;
        };
        outcomes.push(outcome);
    }
    if outcomes.windows(2).all(|w| w[0] == w[1]) {
        outcomes.into_iter().next()
    } else {
        None
    }
}

fn build_ctx(
    record: &PullRecord,
    assignment: Option<&BannerAssignment>,
    catalog: &Catalog,
    region: &str,
    type_ok: &HashMap<u32, TypeCtx>,
    type_reasons: &HashMap<u32, &'static str>,
) -> Ctx {
    if catalog.pool_type(record.pool_type_id).is_none() {
        return Ctx::facts(vec!["unregistered_type".into()]);
    }
    if record
        .pulled_at_utc
        .as_deref()
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .is_none()
    {
        return Ctx::facts(vec!["time_ambiguous".into()]);
    }
    let status = assignment
        .map(|a| a.status.clone())
        .unwrap_or(AssignmentStatus::Unassigned);
    let assigned_banner: Option<&Banner> =
        if matches!(status, AssignmentStatus::Exact | AssignmentStatus::Derived) {
            assignment
                .and_then(|a| a.banner_id.as_deref())
                .and_then(|id| catalog.banner(id))
        } else {
            None
        };

    if let Some(banner) = assigned_banner {
        if let Some(pack) = catalog.rule_pack(&banner.rule_pack) {
            if pack.inference_ready() {
                if let Some(gk) = group_key_for_pack(pack, record.pool_type_id, Some(&banner.id)) {
                    return Ctx {
                        group_key: Some(gk),
                        pack_id: Some(pack.id.clone()),
                        policy: Some(pack.featured_policy.clone()),
                        banner_id: Some(banner.id.clone()),
                        outcome_allowed: true,
                        fixed_outcome: None,
                        gap: false,
                        facts_only: false,
                        reasons: vec![],
                    };
                }
            }
        }
        // Assigned to a banner whose own rule pack is not confirmed: if the pool type has
        // a confirmed default, the record counts toward the carry chain as an explicit gap
        // so later records cannot claim an exact pity/guarantee.
        if let Some(tc) = type_ok.get(&record.pool_type_id) {
            let mut reasons = vec!["rule_unconfirmed".to_string()];
            if !tc.consistent {
                reasons.push("type_rule_varies".into());
            }
            reasons.push("gap_in_carry_chain".into());
            return Ctx {
                group_key: Some(tc.group_key.clone()),
                pack_id: Some(tc.pack_id.clone()),
                policy: Some(tc.policy.clone()),
                banner_id: None,
                outcome_allowed: false,
                fixed_outcome: None,
                gap: true,
                facts_only: false,
                reasons,
            };
        }
        return Ctx::facts(vec!["rule_unconfirmed".into()]);
    }

    match status {
        AssignmentStatus::Ambiguous => {
            if let Some(tc) = type_ok.get(&record.pool_type_id) {
                let consensus = if record.quality == 5 {
                    consensus_outcome(record, catalog, region, tc)
                } else {
                    None
                };
                let consensus_ok = consensus.is_some();
                let mut reasons = vec!["banner_ambiguous".to_string()];
                if !tc.consistent {
                    reasons.push("type_rule_varies".into());
                    if !consensus_ok {
                        reasons.push("gap_in_carry_chain".into());
                    }
                }
                Ctx {
                    group_key: Some(tc.group_key.clone()),
                    pack_id: Some(tc.pack_id.clone()),
                    policy: Some(tc.policy.clone()),
                    banner_id: None,
                    outcome_allowed: consensus_ok,
                    fixed_outcome: consensus,
                    gap: !tc.consistent && !consensus_ok,
                    facts_only: false,
                    reasons,
                }
            } else {
                let mut reasons = vec!["banner_ambiguous".to_string()];
                reasons.push(
                    type_reasons
                        .get(&record.pool_type_id)
                        .copied()
                        .unwrap_or("rule_unconfirmed")
                        .to_string(),
                );
                Ctx::facts(reasons)
            }
        }
        AssignmentStatus::Unassigned => {
            let assignment_reason = assignment
                .map(|a| a.reason.as_str())
                .unwrap_or("no_matching_banner");
            if matches!(assignment_reason, "unregistered_type" | "time_ambiguous") {
                return Ctx::facts(vec![assignment_reason.to_string()]);
            }
            if let Some(tc) = type_ok.get(&record.pool_type_id) {
                let mut reasons = vec!["unassigned_banner".to_string()];
                if !tc.consistent {
                    reasons.push("type_rule_varies".into());
                    reasons.push("gap_in_carry_chain".into());
                }
                // A confirmed guaranteed-featured pool (for example Beginner Choice,
                // whose featured target is player-selected and has no catalog banner)
                // guarantees every five-star is the featured target. The type rule is
                // therefore sufficient to classify the outcome without a banner match.
                let guaranteed_featured = tc.consistent
                    && catalog.rule_pack(&tc.pack_id).is_some_and(|pack| {
                        pack.featured_policy == FeaturedPolicy::GuaranteedFeatured
                    });
                Ctx {
                    group_key: Some(tc.group_key.clone()),
                    pack_id: Some(tc.pack_id.clone()),
                    policy: Some(tc.policy.clone()),
                    banner_id: None,
                    outcome_allowed: guaranteed_featured,
                    fixed_outcome: if guaranteed_featured {
                        Some(Outcome::Featured)
                    } else {
                        None
                    },
                    gap: !tc.consistent,
                    facts_only: false,
                    reasons,
                }
            } else {
                let mut reasons = vec!["unassigned_banner".to_string()];
                reasons.push(
                    type_reasons
                        .get(&record.pool_type_id)
                        .copied()
                        .unwrap_or("rule_unconfirmed")
                        .to_string(),
                );
                Ctx::facts(reasons)
            }
        }
        AssignmentStatus::Exact | AssignmentStatus::Derived => {
            Ctx::facts(vec!["no_matching_banner".into()])
        }
    }
}

fn classify_outcome(
    ctx: &Ctx,
    record: &PullRecord,
    catalog: &Catalog,
) -> (Outcome, Option<String>) {
    let Some(pack) = ctx.pack_id.as_deref().and_then(|id| catalog.rule_pack(id)) else {
        return (Outcome::Unknown, Some("rule_unconfirmed".into()));
    };
    if pack.featured_policy == FeaturedPolicy::NoFeatured {
        return (Outcome::NotApplicable, None);
    }
    if let Some(fixed) = &ctx.fixed_outcome {
        return (fixed.clone(), None);
    }
    if !ctx.outcome_allowed {
        let reason = ctx
            .reasons
            .iter()
            .find(|r| r.as_str() == "banner_ambiguous" || r.as_str() == "unassigned_banner")
            .cloned()
            .unwrap_or_else(|| "banner_ambiguous".to_string());
        return (Outcome::Unknown, Some(reason));
    }
    let Some(banner) = ctx.banner_id.as_deref().and_then(|id| catalog.banner(id)) else {
        return (Outcome::Unknown, Some("banner_ambiguous".into()));
    };
    if banner.featured_five_star_ids.contains(&record.resource_id) {
        return (Outcome::Featured, None);
    }
    if pack.featured_policy == FeaturedPolicy::GuaranteedFeatured {
        // A guaranteed-featured weapon banner can never yield a non-featured 5★;
        // treat such a log as a rule contradiction instead of a 50/50 loss.
        return (Outcome::Unknown, Some("outcome_contradicts_rule".into()));
    }
    if let Some(roster) = pack
        .standard_roster
        .as_deref()
        .and_then(|id| catalog.roster(id))
    {
        if roster.contains(record.resource_id) {
            return (Outcome::Standard, None);
        }
    }
    (Outcome::Unknown, Some("unknown_outcome".into()))
}

fn guarantee_applicable(policy: &FeaturedPolicy) -> bool {
    matches!(
        policy,
        FeaturedPolicy::CoinFlipWithGuarantee | FeaturedPolicy::GuaranteedFeatured
    )
}

fn push_unique(v: &mut Vec<String>, s: impl Into<String>) {
    let s = s.into();
    if !v.contains(&s) {
        v.push(s);
    }
}

struct GroupProc<'a> {
    catalog: &'a Catalog,
    group_key: String,
    pack_id: Option<String>,
    policy: Option<FeaturedPolicy>,
    mixed: bool,
    compute_guarantee: bool,
    since_five: u64,
    total_pulls: u64,
    five_stars: u64,
    pity_certain: bool,
    pity_reason: Option<String>,
    guarantee: Option<Guarantee>,
    guarantee_certain: bool,
    guarantee_reason: Option<String>,
}

impl<'a> GroupProc<'a> {
    fn new(catalog: &'a Catalog, group_key: String, ctxs: &[&Ctx]) -> Self {
        let mut packs = HashSet::new();
        for ctx in ctxs {
            if let Some(id) = &ctx.pack_id {
                packs.insert(id.clone());
            }
        }
        let mixed = packs.len() > 1;
        let first = ctxs.first();
        let pack_id = if mixed {
            None
        } else {
            first.and_then(|c| c.pack_id.clone())
        };
        let policy = if mixed {
            None
        } else {
            first.and_then(|c| c.policy.clone())
        };
        let compute_guarantee = policy.as_ref().is_some_and(guarantee_applicable);
        let always_featured = policy.as_ref() == Some(&FeaturedPolicy::GuaranteedFeatured);
        Self {
            catalog,
            group_key,
            pack_id,
            policy,
            mixed,
            compute_guarantee,
            since_five: 0,
            total_pulls: 0,
            five_stars: 0,
            pity_certain: false,
            pity_reason: Some("history_before_records".into()),
            guarantee: if always_featured {
                Some(Guarantee::FeaturedGuaranteed)
            } else {
                None
            },
            guarantee_certain: always_featured,
            guarantee_reason: if compute_guarantee && !always_featured {
                Some("history_before_records".into())
            } else {
                None
            },
        }
    }

    fn apply_gap(&mut self) {
        self.pity_certain = false;
        self.pity_reason = Some("gap_in_carry_chain".into());
        if self.compute_guarantee {
            self.guarantee_certain = false;
            self.guarantee = None;
            self.guarantee_reason = Some("gap_in_carry_chain".into());
        }
    }

    fn non_five_derived(&self, ctx: &Ctx) -> RecordDerived {
        let state = if ctx.reasons.iter().any(|r| r == "gap_in_carry_chain") {
            InferenceState::Uncertain
        } else if ctx.reasons.is_empty() {
            InferenceState::Confirmed
        } else {
            InferenceState::Uncertain
        };
        RecordDerived {
            five_star_cost: None,
            five_star_cost_min: None,
            outcome: None,
            guarantee_before: None,
            inference: Inference {
                state,
                reasons: ctx.reasons.clone(),
            },
            reasons: ctx.reasons.clone(),
        }
    }

    fn process_non_five(&mut self, record: &PullRecord, ctx: &Ctx) -> RecordDerived {
        if ctx.gap {
            self.apply_gap();
        }
        self.total_pulls += record.units as u64;
        self.since_five += record.units as u64;
        self.non_five_derived(ctx)
    }

    fn process_five(&mut self, record: &PullRecord, ctx: &Ctx) -> RecordDerived {
        if ctx.gap {
            self.apply_gap();
        }
        let units = record.units as u64;
        let cost_total = self.since_five + units;
        let pity_was_certain = self.pity_certain;
        let (outcome, outcome_reason) = classify_outcome(ctx, record, self.catalog);
        let ctx_policy = ctx
            .pack_id
            .as_deref()
            .and_then(|id| self.catalog.rule_pack(id))
            .map(|p| p.featured_policy.clone());
        let applicable = ctx_policy.as_ref().is_some_and(guarantee_applicable);
        let no_featured = ctx_policy.as_ref() == Some(&FeaturedPolicy::NoFeatured);

        // The standard pool has no featured concept, so banner ambiguity/unassignment does
        // not reduce its pity-only inference (DESIGN §8.3).
        let mut reasons: Vec<String> = if no_featured {
            ctx.reasons
                .iter()
                .filter(|r| r.as_str() == "gap_in_carry_chain" || r.as_str() == "rule_unconfirmed")
                .cloned()
                .collect()
        } else {
            ctx.reasons.clone()
        };
        if let Some(r) = &outcome_reason {
            push_unique(&mut reasons, r.clone());
        }
        if self.mixed {
            push_unique(&mut reasons, "mixed_rule_packs");
        }
        if record.units > 1 {
            push_unique(&mut reasons, "multi_unit_ambiguous");
        }
        if !pity_was_certain {
            push_unique(
                &mut reasons,
                self.pity_reason
                    .clone()
                    .unwrap_or_else(|| "history_before_records".into()),
            );
        }
        let guarantee_before = if self.mixed || !applicable {
            None
        } else {
            match ctx_policy.as_ref().unwrap() {
                FeaturedPolicy::CoinFlipWithGuarantee => {
                    if self.guarantee_certain {
                        self.guarantee.clone()
                    } else {
                        None
                    }
                }
                FeaturedPolicy::GuaranteedFeatured => {
                    if ctx.gap {
                        None
                    } else {
                        Some(Guarantee::FeaturedGuaranteed)
                    }
                }
                _ => None,
            }
        };
        if guarantee_before.is_none()
            && !self.mixed
            && applicable
            && !ctx.gap
            && self.guarantee_reason.is_some()
        {
            push_unique(
                &mut reasons,
                self.guarantee_reason
                    .clone()
                    .unwrap_or_else(|| "history_before_records".into()),
            );
        }

        let mut guarantee_violated = false;
        if applicable
            && !self.mixed
            && !ctx.gap
            && ctx_policy.as_ref() == Some(&FeaturedPolicy::CoinFlipWithGuarantee)
            && guarantee_before == Some(Guarantee::Large)
            && outcome == Outcome::Standard
        {
            push_unique(&mut reasons, "guarantee_violated");
            guarantee_violated = true;
        }
        let outcome_known = matches!(outcome, Outcome::Featured | Outcome::Standard)
            || (outcome == Outcome::NotApplicable && no_featured);
        let blocking_reason = reasons.iter().any(|r| match r.as_str() {
            "banner_ambiguous" => ctx.fixed_outcome.is_none(),
            "rule_unconfirmed"
            | "unassigned_banner"
            | "gap_in_carry_chain"
            | "unknown_outcome"
            | "guarantee_violated"
            | "outcome_contradicts_rule"
            | "multi_unit_ambiguous"
            | "mixed_rule_packs" => true,
            _ => false,
        });
        let state = if ctx.facts_only {
            InferenceState::FactsOnly
        } else if !ctx.gap
            && !blocking_reason
            && !guarantee_violated
            && pity_was_certain
            && outcome_known
            && (!applicable || guarantee_before.is_some())
        {
            InferenceState::Confirmed
        } else {
            InferenceState::Uncertain
        };

        let derived = RecordDerived {
            five_star_cost: if pity_was_certain {
                Some(cost_total as u32)
            } else {
                None
            },
            five_star_cost_min: if pity_was_certain {
                None
            } else {
                Some(cost_total as u32)
            },
            outcome: Some(outcome.clone()),
            guarantee_before: guarantee_before.clone(),
            inference: Inference {
                state,
                reasons: reasons.clone(),
            },
            reasons,
        };

        // Advance group state.
        self.total_pulls += units;
        self.five_stars += 1;
        self.since_five = 0;
        self.pity_certain = true;
        self.pity_reason = None;

        if self.mixed || !applicable {
            return derived;
        }
        if ctx.gap {
            self.guarantee = None;
            self.guarantee_certain = false;
            self.guarantee_reason = Some("gap_in_carry_chain".into());
            return derived;
        }
        match ctx_policy.as_ref().unwrap() {
            FeaturedPolicy::CoinFlipWithGuarantee => match outcome {
                Outcome::Featured => {
                    self.guarantee = Some(Guarantee::Small);
                    self.guarantee_certain = true;
                    self.guarantee_reason = None;
                }
                Outcome::Standard => {
                    if guarantee_violated {
                        self.guarantee = None;
                        self.guarantee_certain = false;
                        self.guarantee_reason = Some("guarantee_violated".into());
                    } else {
                        self.guarantee = Some(Guarantee::Large);
                        self.guarantee_certain = true;
                        self.guarantee_reason = None;
                    }
                }
                Outcome::Unknown | Outcome::NotApplicable => {
                    self.guarantee = None;
                    self.guarantee_certain = false;
                    self.guarantee_reason = Some(
                        outcome_reason
                            .clone()
                            .unwrap_or_else(|| "unknown_outcome".into()),
                    );
                }
            },
            FeaturedPolicy::GuaranteedFeatured => match outcome {
                Outcome::Featured => {
                    self.guarantee = Some(Guarantee::FeaturedGuaranteed);
                    self.guarantee_certain = true;
                    self.guarantee_reason = None;
                }
                Outcome::Unknown | Outcome::Standard | Outcome::NotApplicable => {
                    self.guarantee = None;
                    self.guarantee_certain = false;
                    self.guarantee_reason = Some(
                        outcome_reason
                            .clone()
                            .unwrap_or_else(|| "unknown_outcome".into()),
                    );
                }
            },
            _ => {}
        }
        derived
    }

    fn process_multi_five_batch(
        &mut self,
        batch: &[(i64, &PullRecord, &Ctx)],
        out: &mut HashMap<i64, RecordDerived>,
    ) {
        let any_gap = batch.iter().any(|(_, _, c)| c.gap);
        if any_gap {
            self.apply_gap();
        }
        let since_before = self.since_five;
        let pity_certain_before = self.pity_certain;
        let mut five_outcomes: Vec<(Outcome, Option<String>, bool)> = Vec::new();

        for (_, record, ctx) in batch {
            if record.quality != 5 {
                let derived = self.non_five_derived(ctx);
                out.insert(record.id, derived);
                continue;
            }
            let (outcome, outcome_reason) = classify_outcome(ctx, record, self.catalog);
            let mut reasons: Vec<String> = ctx.reasons.clone();
            push_unique(&mut reasons, "order_ambiguous");
            if self.mixed {
                push_unique(&mut reasons, "mixed_rule_packs");
            }
            if record.units > 1 {
                push_unique(&mut reasons, "multi_unit_ambiguous");
            }
            if let Some(r) = &outcome_reason {
                push_unique(&mut reasons, r.clone());
            }
            if !pity_certain_before {
                push_unique(
                    &mut reasons,
                    self.pity_reason
                        .clone()
                        .unwrap_or_else(|| "history_before_records".into()),
                );
            }
            let derived = RecordDerived {
                five_star_cost: None,
                five_star_cost_min: Some((since_before + record.units as u64) as u32),
                outcome: Some(outcome.clone()),
                guarantee_before: None,
                inference: Inference {
                    state: InferenceState::Uncertain,
                    reasons: reasons.clone(),
                },
                reasons,
            };
            out.insert(record.id, derived);
            five_outcomes.push((outcome, outcome_reason, ctx.gap));
            self.five_stars += 1;
            self.total_pulls += record.units as u64;
        }

        // Count non-five units and total units (five units were counted above).
        let non_five_units: u64 = batch
            .iter()
            .filter(|(_, r, _)| r.quality != 5)
            .map(|(_, r, _)| r.units as u64)
            .sum();
        self.total_pulls += non_five_units;

        // With >1 five-star in the same second, order is unverified: after the batch the
        // pity is only known to be at least zero, and guarantee depends on ordering.
        self.since_five = 0;
        self.pity_certain = false;
        self.pity_reason = Some("order_ambiguous".into());
        if !self.compute_guarantee || self.mixed {
            return;
        }
        if any_gap {
            self.guarantee = None;
            self.guarantee_certain = false;
            self.guarantee_reason = Some("gap_in_carry_chain".into());
            return;
        }
        let all_known = five_outcomes
            .iter()
            .all(|(o, _, _)| matches!(o, Outcome::Featured | Outcome::Standard));
        let all_same = five_outcomes
            .iter()
            .all(|(o, _, _)| o == &five_outcomes[0].0);
        let policy = self.policy.clone().unwrap_or(FeaturedPolicy::Unknown);
        if all_known && all_same {
            match (policy, &five_outcomes[0].0) {
                (FeaturedPolicy::CoinFlipWithGuarantee, Outcome::Featured) => {
                    self.guarantee = Some(Guarantee::Small);
                    self.guarantee_certain = true;
                    self.guarantee_reason = None;
                }
                (FeaturedPolicy::CoinFlipWithGuarantee, Outcome::Standard) => {
                    // Two or more consecutive standard 5★s cannot happen under a
                    // coin-flip-with-guarantee rule; mark the chain inconsistent.
                    self.guarantee = None;
                    self.guarantee_certain = false;
                    self.guarantee_reason = Some("guarantee_violated".into());
                    for (_, record, _) in batch {
                        if record.quality == 5 {
                            if let Some(derived) = out.get_mut(&record.id) {
                                push_unique(&mut derived.reasons, "guarantee_violated");
                                push_unique(&mut derived.inference.reasons, "guarantee_violated");
                            }
                        }
                    }
                }
                (FeaturedPolicy::GuaranteedFeatured, Outcome::Featured) => {
                    self.guarantee = Some(Guarantee::FeaturedGuaranteed);
                    self.guarantee_certain = true;
                    self.guarantee_reason = None;
                }
                _ => {
                    self.guarantee = None;
                    self.guarantee_certain = false;
                    self.guarantee_reason = Some("order_ambiguous".into());
                }
            }
        } else if all_known {
            self.guarantee = None;
            self.guarantee_certain = false;
            self.guarantee_reason = Some("order_ambiguous".into());
        } else {
            self.guarantee = None;
            self.guarantee_certain = false;
            self.guarantee_reason = Some(
                five_outcomes
                    .iter()
                    .find_map(|(_, r, _)| r.clone())
                    .unwrap_or_else(|| "order_ambiguous".into()),
            );
        }
    }

    fn finalize(self) -> GroupState {
        let mut reasons: Vec<String> = Vec::new();
        if self.mixed {
            push_unique(&mut reasons, "mixed_rule_packs");
        }
        if !self.pity_certain {
            push_unique(
                &mut reasons,
                self.pity_reason
                    .clone()
                    .unwrap_or_else(|| "history_before_records".into()),
            );
        }
        if self.compute_guarantee && !self.mixed {
            if self.guarantee_certain {
                if self.guarantee.is_none() {
                    push_unique(&mut reasons, "guarantee_unknown");
                }
            } else {
                push_unique(
                    &mut reasons,
                    self.guarantee_reason
                        .clone()
                        .unwrap_or_else(|| "history_before_records".into()),
                );
            }
        }
        let state = if reasons.is_empty() {
            InferenceState::Confirmed
        } else {
            InferenceState::Uncertain
        };
        GroupState {
            key: self.group_key,
            rule_pack_id: self.pack_id,
            total_pulls: self.total_pulls,
            five_stars: self.five_stars,
            current_pity: if self.pity_certain {
                Some(self.since_five as u32)
            } else {
                None
            },
            current_pity_min: if self.pity_certain {
                None
            } else {
                Some(self.since_five as u32)
            },
            guarantee: if self.guarantee_certain || self.guarantee.is_some() {
                self.guarantee
            } else {
                None
            },
            inference: Inference { state, reasons },
        }
    }
}

/// Computes rule metrics for one account's full record set.
pub fn analyze(
    records: &[PullRecord],
    assignments: &[BannerAssignment],
    catalog: &Catalog,
    region: &str,
) -> RuleAnalysis {
    let (type_ok, type_reasons) = type_contexts(catalog);
    let assignment_map: HashMap<i64, &BannerAssignment> =
        assignments.iter().map(|a| (a.pull_record_id, a)).collect();

    // Banner → group helper map for DTO assembly.
    let mut banner_groups = HashMap::new();
    for b in &catalog.banners {
        if let Some(gk) = banner_group_key(catalog, &b.id) {
            banner_groups.insert(b.id.clone(), gk);
        }
    }
    let mut type_groups = HashMap::new();
    for (pt, tc) in &type_ok {
        type_groups.insert(*pt, tc.group_key.clone());
    }
    let mut unregistered_pool_types = BTreeSet::new();

    let mut out = RuleAnalysis {
        banner_groups,
        type_groups,
        unregistered_pool_types: BTreeSet::new(),
        ..Default::default()
    };

    // Group records by carry group, sorted chronologically. Same-second order follows
    // the API's reverse-chronological snapshot order (snapshot_index descending).
    let mut by_group: HashMap<String, Vec<(i64, &PullRecord, Ctx)>> = HashMap::new();
    let mut facts_only: Vec<(i64, Vec<String>)> = Vec::new();

    for record in records {
        if catalog.pool_type(record.pool_type_id).is_none() {
            unregistered_pool_types.insert(record.pool_type_id);
        }
        let ctx = build_ctx(
            record,
            assignment_map.get(&record.id).copied(),
            catalog,
            region,
            &type_ok,
            &type_reasons,
        );
        if ctx.facts_only {
            facts_only.push((record.id, ctx.reasons.clone()));
            continue;
        }
        let utc = DateTime::parse_from_rfc3339(record.pulled_at_utc.as_deref().unwrap_or(""))
            .ok()
            .map(|d| d.with_timezone(&Utc));
        let Some(utc) = utc else {
            facts_only.push((record.id, vec!["time_ambiguous".into()]));
            continue;
        };
        let gk = ctx.group_key.clone().unwrap_or_default();
        by_group
            .entry(gk)
            .or_default()
            .push((utc.timestamp_millis(), record, ctx));
    }
    out.unregistered_pool_types = unregistered_pool_types;

    for (gk, mut items) in by_group {
        items.sort_by(|a, b| {
            let ka = (
                a.0,
                std::cmp::Reverse(a.1.snapshot_index),
                std::cmp::Reverse(a.1.occurrence),
                a.1.id,
            );
            let kb = (
                b.0,
                std::cmp::Reverse(b.1.snapshot_index),
                std::cmp::Reverse(b.1.occurrence),
                b.1.id,
            );
            ka.cmp(&kb)
        });
        let ctx_refs: Vec<&Ctx> = items.iter().map(|(_, _, c)| c).collect();
        if ctx_refs.is_empty() {
            continue;
        }
        let mut proc = GroupProc::new(catalog, gk.clone(), &ctx_refs);
        let mut i = 0;
        while i < items.len() {
            let raw_time = &items[i].1.pulled_at_raw;
            let mut j = i + 1;
            while j < items.len() && &items[j].1.pulled_at_raw == raw_time {
                j += 1;
            }
            let batch = &items[i..j];
            let fives = batch.iter().filter(|(_, r, _)| r.quality == 5).count();
            if fives > 1 {
                let borrowed: Vec<(i64, &PullRecord, &Ctx)> =
                    batch.iter().map(|(idx, r, c)| (*idx, *r, c)).collect();
                proc.process_multi_five_batch(&borrowed, &mut out.records);
            } else {
                for (_, record, ctx) in batch {
                    let derived = if record.quality == 5 {
                        proc.process_five(record, ctx)
                    } else {
                        proc.process_non_five(record, ctx)
                    };
                    out.records.insert(record.id, derived);
                }
            }
            i = j;
        }
        let state = proc.finalize();
        out.groups.insert(gk, state);
    }

    for (id, reasons) in facts_only {
        out.records.insert(id, RecordDerived::facts_only(reasons));
    }

    out
}
