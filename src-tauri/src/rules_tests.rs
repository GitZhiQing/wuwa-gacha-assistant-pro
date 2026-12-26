use crate::attribution::attribute_account;
use crate::catalog::{Attribution, Banner, Catalog, RunKind, Verification};
use crate::model::{Account, AssignmentStatus, PullRecord};
use crate::rules::{analyze, Guarantee, InferenceState, Outcome, RuleAnalysis};
use chrono::NaiveDateTime;
use std::collections::BTreeMap;

fn account() -> Account {
    Account {
        id: "acc".into(),
        player_id: "10001".into(),
        server_id: "srv".into(),
        region: "cn".into(),
        timezone: "Asia/Shanghai".into(),
        label: "测试".into(),
        created_at: "2026-01-01T00:00:00Z".into(),
        last_full_sync_at: None,
    }
}

fn raw_at(minute: i64) -> String {
    let base = NaiveDateTime::parse_from_str("2026-01-10 10:00:00", "%Y-%m-%d %H:%M:%S").unwrap();
    (base + chrono::Duration::minutes(minute))
        .format("%Y-%m-%d %H:%M:%S")
        .to_string()
}

fn rec(
    id: i64,
    minute: i64,
    pool: u32,
    resource_id: i64,
    quality: u32,
    snapshot_index: i64,
) -> PullRecord {
    let pulled_at_raw = raw_at(minute);
    let pulled_at_utc = crate::attribution::derive_utc(&pulled_at_raw, "Asia/Shanghai")
        .map(|d| d.to_rfc3339_opts(chrono::SecondsFormat::Secs, true));
    PullRecord {
        id,
        account_id: "acc".into(),
        pool_type_id: pool,
        resource_id,
        quality,
        resource_kind: "resonator".into(),
        units: 1,
        pulled_at_raw,
        pulled_at_utc,
        snapshot_index,
        occurrence: 0,
        fingerprint: format!("fp-{id}"),
        api_name: format!("res-{resource_id}"),
        raw_json: "{}".into(),
        first_seen_at: "2026-01-10T00:00:00Z".into(),
        source: "official".into(),
    }
}

fn push_non_fives(
    records: &mut Vec<PullRecord>,
    next_id: &mut i64,
    minute: &mut i64,
    n: usize,
    pool: u32,
) {
    for _ in 0..n {
        *minute += 1;
        records.push(rec(*next_id, *minute, pool, 301, 3, 0));
        *next_id += 1;
    }
}

fn push_five(
    records: &mut Vec<PullRecord>,
    next_id: &mut i64,
    minute: &mut i64,
    pool: u32,
    resource_id: i64,
    snapshot_index: i64,
) -> i64 {
    *minute += 1;
    let id = *next_id;
    records.push(rec(id, *minute, pool, resource_id, 5, snapshot_index));
    *next_id += 1;
    id
}

fn banner(
    id: &str,
    pool: u32,
    start: &str,
    end: &str,
    featured: Vec<i64>,
    attr: bool,
    rule: &str,
) -> Banner {
    Banner {
        id: id.into(),
        pool_type: pool,
        region: "cn".into(),
        version: "4.0".into(),
        verification: Verification::Confirmed,
        title: BTreeMap::from([("zh-Hans".to_string(), id.to_string())]),
        run_kind: RunKind::Debut,
        rerun_ordinal: None,
        starts_at: start.into(),
        ends_at: end.into(),
        featured_five_star_ids: featured,
        featured_four_star_ids: vec![],
        attribution: if attr {
            Some(Attribution {
                strategy: "featured_resource".into(),
                scope: "five_star".into(),
            })
        } else {
            None
        },
        rule_pack: rule.into(),
        sources: vec!["official-convene-details".into()],
    }
}

fn run(catalog: &Catalog, records: &[PullRecord]) -> RuleAnalysis {
    let acc = account();
    let assignments = attribute_account(records, &acc, catalog);
    analyze(records, &assignments, catalog, "cn")
}

#[test]
fn coin_flip_golden_with_missing_history_and_carry_group_state() {
    let mut cat = crate::catalog::test_catalog_skeleton();
    cat.rosters[0].resource_ids = vec![201, 202];
    cat.banners = vec![banner(
        "b1",
        1,
        "2026-01-01T00:00:00+08:00",
        "2026-02-01T00:00:00+08:00",
        vec![101],
        false,
        "featured-resonator-2026",
    )];
    let mut records = Vec::new();
    let mut id = 1;
    let mut minute = 0;
    push_non_fives(&mut records, &mut id, &mut minute, 9, 1);
    let f1 = push_five(&mut records, &mut id, &mut minute, 1, 101, 0);
    push_non_fives(&mut records, &mut id, &mut minute, 10, 1);
    let f2 = push_five(&mut records, &mut id, &mut minute, 1, 201, 0);
    push_non_fives(&mut records, &mut id, &mut minute, 4, 1);
    let f3 = push_five(&mut records, &mut id, &mut minute, 1, 101, 0);
    push_non_fives(&mut records, &mut id, &mut minute, 3, 1);

    let analysis = run(&cat, &records);

    let d1 = &analysis.records[&f1];
    assert_eq!(d1.outcome, Some(Outcome::Featured));
    assert_eq!(d1.five_star_cost, None);
    assert_eq!(d1.five_star_cost_min, Some(10));
    assert_eq!(d1.guarantee_before, None);
    assert_eq!(d1.inference.state, InferenceState::Uncertain);
    assert!(d1.reasons.contains(&"history_before_records".to_string()));

    let d2 = &analysis.records[&f2];
    assert_eq!(d2.outcome, Some(Outcome::Standard));
    assert_eq!(d2.five_star_cost, Some(11));
    assert_eq!(d2.guarantee_before, Some(Guarantee::Small));
    assert_eq!(d2.inference.state, InferenceState::Confirmed);

    let d3 = &analysis.records[&f3];
    assert_eq!(d3.outcome, Some(Outcome::Featured));
    assert_eq!(d3.five_star_cost, Some(5));
    assert_eq!(d3.guarantee_before, Some(Guarantee::Large));
    assert_eq!(d3.inference.state, InferenceState::Confirmed);

    let group = analysis.groups.get("group:featured-resonator").unwrap();
    assert_eq!(group.current_pity, Some(3));
    assert_eq!(group.current_pity_min, None);
    assert_eq!(group.guarantee, Some(Guarantee::Small));
    assert_eq!(group.inference.state, InferenceState::Confirmed);
    assert_eq!(group.total_pulls, 29);
    assert_eq!(group.five_stars, 3);
}

#[test]
fn guaranteed_featured_and_no_featured_policies() {
    let mut cat = crate::catalog::test_catalog_skeleton();
    cat.rosters[1].resource_ids = vec![301];
    cat.banners = vec![
        banner(
            "weapon",
            2,
            "2026-01-01T00:00:00+08:00",
            "2026-02-01T00:00:00+08:00",
            vec![111],
            false,
            "featured-weapon-2026",
        ),
        banner(
            "standard",
            3,
            "2026-01-01T00:00:00+08:00",
            "2026-02-01T00:00:00+08:00",
            vec![201],
            false,
            "standard-resonator-2026",
        ),
    ];
    let mut records = Vec::new();
    let mut id = 1;
    let mut minute = 0;
    push_non_fives(&mut records, &mut id, &mut minute, 3, 2);
    let w1 = push_five(&mut records, &mut id, &mut minute, 2, 111, 0);
    push_non_fives(&mut records, &mut id, &mut minute, 2, 3);
    let s1 = push_five(&mut records, &mut id, &mut minute, 3, 201, 0);
    push_non_fives(&mut records, &mut id, &mut minute, 4, 3);

    let analysis = run(&cat, &records);
    let dw = &analysis.records[&w1];
    assert_eq!(dw.outcome, Some(Outcome::Featured));
    assert_eq!(dw.guarantee_before, Some(Guarantee::FeaturedGuaranteed));
    assert_eq!(dw.five_star_cost, None);
    assert_eq!(dw.five_star_cost_min, Some(4));
    let wg = analysis.groups.get("group:featured-weapon").unwrap();
    assert_eq!(wg.guarantee, Some(Guarantee::FeaturedGuaranteed));
    assert_eq!(wg.current_pity, Some(0));

    let ds = &analysis.records[&s1];
    assert_eq!(ds.outcome, Some(Outcome::NotApplicable));
    assert_eq!(ds.guarantee_before, None);
    assert_eq!(ds.five_star_cost, None);
    assert_eq!(ds.five_star_cost_min, Some(3));
    let sg = analysis.groups.get("none:3").unwrap();
    assert_eq!(sg.guarantee, None);
    assert_eq!(sg.current_pity, Some(4));
    assert_eq!(sg.inference.state, InferenceState::Confirmed);
}

#[test]
fn unassigned_records_with_confirmed_type_rule_allow_type_level_pity_only() {
    let cat = crate::catalog::test_catalog_skeleton();
    let mut records = Vec::new();
    let mut id = 1;
    let mut minute = 0;
    push_non_fives(&mut records, &mut id, &mut minute, 5, 1);
    let f1 = push_five(&mut records, &mut id, &mut minute, 1, 101, 0);
    push_non_fives(&mut records, &mut id, &mut minute, 4, 1);

    let analysis = run(&cat, &records);
    let d = &analysis.records[&f1];
    assert_eq!(d.outcome, Some(Outcome::Unknown));
    assert_eq!(d.five_star_cost, None);
    assert_eq!(d.five_star_cost_min, Some(6));
    assert_eq!(d.inference.state, InferenceState::Uncertain);
    assert!(d.reasons.contains(&"unassigned_banner".to_string()));

    let g = analysis.groups.get("group:featured-resonator").unwrap();
    assert_eq!(g.current_pity, Some(4));
    assert_eq!(g.guarantee, None);
    assert_eq!(g.inference.state, InferenceState::Uncertain);
    assert!(g
        .inference
        .reasons
        .contains(&"unassigned_banner".to_string()));
}

#[test]
fn unassigned_guaranteed_featured_pool_classifies_featured_by_type_rule() {
    let cat = crate::catalog::test_catalog_skeleton();
    // Pool 6 (Beginner Choice) has a confirmed guaranteed-featured type rule and no
    // scheduled banners; every five-star there is the player-selected featured target.
    let mut records = Vec::new();
    let mut id = 1;
    let mut minute = 0;
    push_non_fives(&mut records, &mut id, &mut minute, 7, 6);
    let f1 = push_five(&mut records, &mut id, &mut minute, 6, 101, 0);

    let analysis = run(&cat, &records);
    let d = &analysis.records[&f1];
    assert_eq!(d.outcome, Some(Outcome::Featured));
    assert_eq!(d.guarantee_before, Some(Guarantee::FeaturedGuaranteed));
    assert_eq!(d.five_star_cost, None);
    assert_eq!(d.five_star_cost_min, Some(8));
    assert_eq!(d.inference.state, InferenceState::Uncertain);
    assert!(d.reasons.contains(&"unassigned_banner".to_string()));

    let g = analysis.groups.get("none:6").unwrap();
    assert_eq!(g.guarantee, Some(Guarantee::FeaturedGuaranteed));
    assert_eq!(g.current_pity, Some(0));
}

#[test]
fn provisional_rule_is_facts_only_and_never_infers() {
    let mut cat = crate::catalog::test_catalog_skeleton();
    // Simulate a pool type whose default rule is still provisional.
    if let Some(pool) = cat.pool_types.iter_mut().find(|p| p.id == 12) {
        pool.default_rule_pack = Some("provisional-special".into());
    }
    cat.banners = vec![banner(
        "reverb",
        12,
        "2026-01-01T00:00:00+08:00",
        "2026-02-01T00:00:00+08:00",
        vec![101],
        false,
        "provisional-special",
    )];
    let mut records = Vec::new();
    let mut id = 1;
    let mut minute = 0;
    push_non_fives(&mut records, &mut id, &mut minute, 10, 12);
    let f1 = push_five(&mut records, &mut id, &mut minute, 12, 101, 0);
    let analysis = run(&cat, &records);
    let d = &analysis.records[&f1];
    assert_eq!(d.inference.state, InferenceState::FactsOnly);
    assert_eq!(d.outcome, None);
    assert_eq!(d.five_star_cost, None);
    assert_eq!(d.five_star_cost_min, None);
    assert!(d.reasons.contains(&"rule_unconfirmed".to_string()));
    assert!(analysis.groups.is_empty());
    assert!(!analysis.type_groups.contains_key(&12));
}

#[test]
fn overlapping_banners_use_derived_for_unique_five_star_and_ambiguous_for_others() {
    let mut cat = crate::catalog::test_catalog_skeleton();
    cat.rosters[0].resource_ids = vec![201, 202];
    cat.banners = vec![
        banner(
            "a",
            1,
            "2026-01-01T00:00:00+08:00",
            "2026-02-01T00:00:00+08:00",
            vec![101],
            true,
            "featured-resonator-2026",
        ),
        banner(
            "b",
            1,
            "2026-01-05T00:00:00+08:00",
            "2026-02-05T00:00:00+08:00",
            vec![102],
            true,
            "featured-resonator-2026",
        ),
    ];
    let mut records = Vec::new();
    let mut id = 1;
    let mut minute = 0;
    minute += 1;
    records.push(rec(id, minute, 1, 101, 5, 0));
    let f1 = id;
    id += 1;
    minute += 1;
    records.push(rec(id, minute, 1, 301, 4, 0));
    let amb1 = id;
    id += 1;
    minute += 1;
    records.push(rec(id, minute, 1, 102, 5, 0));
    let f2 = id;
    id += 1;
    minute += 1;
    records.push(rec(id, minute, 1, 302, 3, 0));
    let amb2 = id;

    let acc = account();
    let assignments = attribute_account(&records, &acc, &cat);
    let a1 = assignments.iter().find(|a| a.pull_record_id == f1).unwrap();
    assert_eq!(a1.status, AssignmentStatus::Derived);
    assert_eq!(a1.banner_id.as_deref(), Some("a"));
    assert_eq!(
        assignments
            .iter()
            .find(|a| a.pull_record_id == amb1)
            .unwrap()
            .status,
        AssignmentStatus::Ambiguous
    );
    let a2 = assignments.iter().find(|a| a.pull_record_id == f2).unwrap();
    assert_eq!(a2.status, AssignmentStatus::Derived);
    assert_eq!(a2.banner_id.as_deref(), Some("b"));
    assert_eq!(
        assignments
            .iter()
            .find(|a| a.pull_record_id == amb2)
            .unwrap()
            .status,
        AssignmentStatus::Ambiguous
    );

    let analysis = analyze(&records, &assignments, &cat, "cn");
    let d1 = &analysis.records[&f1];
    assert_eq!(d1.outcome, Some(Outcome::Featured));
    assert_eq!(d1.five_star_cost, None);
    assert_eq!(d1.five_star_cost_min, Some(1));
    let d2 = &analysis.records[&f2];
    assert_eq!(d2.outcome, Some(Outcome::Featured));
    assert_eq!(d2.guarantee_before, Some(Guarantee::Small));
    assert_eq!(d2.five_star_cost, Some(2));
    assert_eq!(d2.inference.state, InferenceState::Confirmed);
    let amb = &analysis.records[&amb1];
    assert_eq!(amb.inference.state, InferenceState::Uncertain);
    assert!(amb.reasons.contains(&"banner_ambiguous".to_string()));
    let g = analysis.groups.get("group:featured-resonator").unwrap();
    assert_eq!(g.current_pity, Some(1));
    assert_eq!(g.guarantee, Some(Guarantee::Small));
    assert_eq!(g.inference.state, InferenceState::Confirmed);
}

#[test]
fn unknown_outcome_breaks_guarantee_until_next_classified_five_star() {
    let mut cat = crate::catalog::test_catalog_skeleton();
    cat.rosters[0].resource_ids = vec![201];
    cat.banners = vec![banner(
        "b1",
        1,
        "2026-01-01T00:00:00+08:00",
        "2026-02-01T00:00:00+08:00",
        vec![101],
        false,
        "featured-resonator-2026",
    )];
    let mut records = Vec::new();
    let mut id = 1;
    let mut minute = 0;
    push_non_fives(&mut records, &mut id, &mut minute, 3, 1);
    let unknown = push_five(&mut records, &mut id, &mut minute, 1, 999, 0);
    push_non_fives(&mut records, &mut id, &mut minute, 2, 1);
    let next = push_five(&mut records, &mut id, &mut minute, 1, 101, 0);
    let analysis = run(&cat, &records);

    let du = &analysis.records[&unknown];
    assert_eq!(du.outcome, Some(Outcome::Unknown));
    assert_eq!(du.five_star_cost, None);
    assert_eq!(du.five_star_cost_min, Some(4));
    assert!(du.reasons.contains(&"unknown_outcome".to_string()));

    let dn = &analysis.records[&next];
    assert_eq!(dn.outcome, Some(Outcome::Featured));
    assert_eq!(dn.five_star_cost, Some(3));
    assert_eq!(dn.guarantee_before, None);
    assert_eq!(dn.inference.state, InferenceState::Uncertain);
    assert!(dn.reasons.contains(&"unknown_outcome".to_string()));

    let g = analysis.groups.get("group:featured-resonator").unwrap();
    assert_eq!(g.guarantee, Some(Guarantee::Small));
    assert_eq!(g.current_pity, Some(0));
    assert_eq!(g.inference.state, InferenceState::Confirmed);

    let mut records2 = Vec::new();
    let mut id2 = 1;
    let mut minute2 = 0;
    push_non_fives(&mut records2, &mut id2, &mut minute2, 3, 1);
    push_five(&mut records2, &mut id2, &mut minute2, 1, 999, 0);
    push_non_fives(&mut records2, &mut id2, &mut minute2, 1, 1);
    let a2 = run(&cat, &records2);
    let g2 = a2.groups.get("group:featured-resonator").unwrap();
    assert_eq!(g2.current_pity, Some(1));
    assert_eq!(g2.guarantee, None);
    assert_eq!(g2.inference.state, InferenceState::Uncertain);
    assert!(g2
        .inference
        .reasons
        .contains(&"unknown_outcome".to_string()));
}

#[test]
fn multiple_five_stars_in_same_second_are_order_ambiguous() {
    let mut cat = crate::catalog::test_catalog_skeleton();
    cat.rosters[0].resource_ids = vec![201];
    cat.banners = vec![banner(
        "b1",
        1,
        "2026-01-01T00:00:00+08:00",
        "2026-02-01T00:00:00+08:00",
        vec![101],
        false,
        "featured-resonator-2026",
    )];
    let mut records = Vec::new();
    let mut id = 1;
    let mut minute = 0;
    push_non_fives(&mut records, &mut id, &mut minute, 3, 1);
    minute += 1;
    records.push(rec(id, minute, 1, 101, 5, 0));
    let f1 = id;
    id += 1;
    records.push(rec(id, minute, 1, 201, 5, 1));
    let f2 = id;
    id += 1;
    records.push(rec(id, minute, 1, 301, 3, 2));
    id += 1;
    push_non_fives(&mut records, &mut id, &mut minute, 1, 1);

    let analysis = run(&cat, &records);
    for id in [f1, f2] {
        let d = &analysis.records[&id];
        assert_eq!(d.five_star_cost, None);
        assert_eq!(d.five_star_cost_min, Some(4));
        assert_eq!(d.guarantee_before, None);
        assert_eq!(d.inference.state, InferenceState::Uncertain);
        assert!(d.reasons.contains(&"order_ambiguous".to_string()));
    }
    let g = analysis.groups.get("group:featured-resonator").unwrap();
    assert_eq!(g.current_pity, None);
    assert_eq!(g.current_pity_min, Some(1));
    assert_eq!(g.guarantee, None);
    assert_eq!(g.inference.state, InferenceState::Uncertain);
    assert!(g.inference.reasons.contains(&"order_ambiguous".to_string()));
}

#[test]
fn type_rule_varies_and_time_ambiguous_are_explained_not_guessed() {
    let mut cat = crate::catalog::test_catalog_skeleton();
    cat.banners = vec![
        banner(
            "b1",
            1,
            "2026-01-01T00:00:00+08:00",
            "2026-01-15T00:00:00+08:00",
            vec![101],
            false,
            "featured-resonator-2026",
        ),
        banner(
            "b2",
            1,
            "2026-01-20T00:00:00+08:00",
            "2026-01-30T00:00:00+08:00",
            vec![102],
            false,
            "provisional-special",
        ),
    ];
    let mut records = Vec::new();
    let mut id = 1;
    let mut minute = 0;
    push_non_fives(&mut records, &mut id, &mut minute, 2, 1);
    let f1 = push_five(&mut records, &mut id, &mut minute, 1, 101, 0);

    let mut outside = rec(id, 0, 1, 101, 5, 0);
    outside.pulled_at_raw = "2026-02-05 10:00:00".to_string();
    outside.pulled_at_utc = crate::attribution::derive_utc(&outside.pulled_at_raw, "Asia/Shanghai")
        .map(|d| d.to_rfc3339_opts(chrono::SecondsFormat::Secs, true));
    records.push(outside.clone());
    id += 1;
    let mut time_bad = rec(id, 0, 1, 101, 5, 0);
    time_bad.pulled_at_utc = None;
    records.push(time_bad.clone());

    let analysis = run(&cat, &records);
    let d = &analysis.records[&f1];
    assert_eq!(d.outcome, Some(Outcome::Featured));
    assert!(analysis.groups.contains_key("group:featured-resonator"));

    let d_out = &analysis.records[&outside.id];
    // With mixed confirmed/unconfirmed banners of the same type, an out-of-window
    // record poisons the carry chain instead of silently disappearing.
    assert_eq!(d_out.inference.state, InferenceState::Uncertain);
    assert!(d_out.reasons.contains(&"type_rule_varies".to_string()));
    assert!(d_out.reasons.contains(&"gap_in_carry_chain".to_string()));
    assert_eq!(d_out.outcome, Some(Outcome::Unknown));

    let d_bad = &analysis.records[&time_bad.id];
    assert_eq!(d_bad.inference.state, InferenceState::FactsOnly);
    assert!(d_bad.reasons.contains(&"time_ambiguous".to_string()));
}
