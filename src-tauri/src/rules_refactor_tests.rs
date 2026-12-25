use crate::attribution::attribute_account;
use crate::catalog::{Attribution, Banner, RunKind, Verification};
use crate::model::{Account, AssignmentStatus, PullRecord};
use crate::rules::{analyze, Guarantee, InferenceState, Outcome};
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

fn rec_at(
    id: i64,
    raw: &str,
    pool: u32,
    resource_id: i64,
    quality: u32,
    snapshot_index: i64,
) -> PullRecord {
    let utc = crate::attribution::derive_utc(raw, "Asia/Shanghai")
        .map(|d| d.to_rfc3339_opts(chrono::SecondsFormat::Secs, true));
    PullRecord {
        id,
        account_id: "acc".into(),
        pool_type_id: pool,
        resource_id,
        quality,
        resource_kind: "resonator".into(),
        units: 1,
        pulled_at_raw: raw.into(),
        pulled_at_utc: utc,
        snapshot_index,
        occurrence: 0,
        fingerprint: format!("fp-{id}"),
        api_name: format!("res-{resource_id}"),
        raw_json: "{}".into(),
        first_seen_at: "2026-01-01T00:00:00Z".into(),
        source: "official".into(),
    }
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

fn run(catalog: &crate::catalog::Catalog, records: &[PullRecord]) -> crate::rules::RuleAnalysis {
    let acc = account();
    let assignments = attribute_account(records, &acc, catalog);
    analyze(records, &assignments, catalog, "cn")
}

#[test]
fn overlapping_banners_consensus_counts_loss_and_sets_large_guarantee() {
    let mut cat = crate::catalog::test_catalog_skeleton();
    cat.rosters[0].resource_ids = vec![201];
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
            "2026-01-01T00:00:00+08:00",
            "2026-02-01T00:00:00+08:00",
            vec![102],
            true,
            "featured-resonator-2026",
        ),
        banner(
            "c",
            1,
            "2026-01-01T00:00:00+08:00",
            "2026-02-01T00:00:00+08:00",
            vec![103],
            true,
            "featured-resonator-2026",
        ),
    ];
    let mut records = Vec::new();
    let mut id = 1;
    for i in 0..10 {
        records.push(rec_at(
            id,
            &format!("2026-01-10 10:{:02}:00", i),
            1,
            301,
            3,
            0,
        ));
        id += 1;
    }
    let lose = id;
    records.push(rec_at(id, "2026-01-10 10:10:00", 1, 201, 5, 0));
    id += 1;
    for i in 11..16 {
        records.push(rec_at(id, &format!("2026-01-10 10:{i}:00"), 1, 301, 3, 0));
        id += 1;
    }
    let win = id;
    records.push(rec_at(id, "2026-01-10 10:16:00", 1, 101, 5, 0));

    let acc = account();
    let assignments = attribute_account(&records, &acc, &cat);
    let lose_assign = assignments
        .iter()
        .find(|a| a.pull_record_id == lose)
        .unwrap();
    assert_eq!(lose_assign.status, AssignmentStatus::Ambiguous);
    assert_eq!(lose_assign.banner_id, None);

    let analysis = run(&cat, &records);
    let dl = &analysis.records[&lose];
    assert_eq!(dl.outcome, Some(Outcome::Standard));
    assert!(dl.reasons.contains(&"banner_ambiguous".to_string()));
    assert!(!dl.reasons.contains(&"unknown_outcome".to_string()));

    let dw = &analysis.records[&win];
    assert_eq!(dw.outcome, Some(Outcome::Featured));
    assert_eq!(dw.guarantee_before, Some(Guarantee::Large));
    assert_eq!(dw.five_star_cost, Some(6));
    assert_eq!(dw.inference.state, InferenceState::Confirmed);

    let group = analysis.groups.get("group:featured-resonator").unwrap();
    assert_eq!(group.guarantee, Some(Guarantee::Small));
    assert_eq!(group.current_pity, Some(0));
}

#[test]
fn overlapping_banners_with_diverging_candidates_stay_unknown() {
    let mut cat = crate::catalog::test_catalog_skeleton();
    cat.rosters[0].resource_ids = vec![201];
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
            "2026-01-01T00:00:00+08:00",
            "2026-02-01T00:00:00+08:00",
            vec![102],
            true,
            "provisional-special",
        ),
    ];
    let records = vec![
        rec_at(1, "2026-01-10 10:00:00", 1, 301, 3, 0),
        rec_at(2, "2026-01-10 10:01:00", 1, 201, 5, 0),
    ];
    let analysis = run(&cat, &records);
    let dl = &analysis.records[&2];
    assert_eq!(dl.outcome, Some(Outcome::Unknown));
    assert!(dl.reasons.contains(&"banner_ambiguous".to_string()));
    assert!(dl.reasons.contains(&"gap_in_carry_chain".to_string()));
    assert_eq!(dl.inference.state, InferenceState::Uncertain);
}

#[test]
fn unconfirmed_banner_between_confirmed_banners_poisons_carry_chain() {
    let mut cat = crate::catalog::test_catalog_skeleton();
    cat.rosters[0].resource_ids = vec![201];
    cat.banners = vec![
        banner(
            "a",
            1,
            "2026-01-01T00:00:00+08:00",
            "2026-01-15T00:00:00+08:00",
            vec![101],
            false,
            "featured-resonator-2026",
        ),
        banner(
            "b",
            1,
            "2026-01-15T00:00:00+08:00",
            "2026-01-31T00:00:00+08:00",
            vec![102],
            false,
            "provisional-special",
        ),
        banner(
            "c",
            1,
            "2026-01-31T00:00:00+08:00",
            "2026-02-15T00:00:00+08:00",
            vec![103],
            false,
            "featured-resonator-2026",
        ),
    ];
    let records = vec![
        rec_at(1, "2026-01-02 10:00:00", 1, 101, 5, 0),
        rec_at(2, "2026-01-20 10:00:00", 1, 301, 3, 0),
        rec_at(3, "2026-02-02 10:00:00", 1, 301, 3, 0),
        rec_at(4, "2026-02-05 10:00:00", 1, 103, 5, 0),
    ];
    let analysis = run(&cat, &records);
    assert_eq!(analysis.records[&1].outcome, Some(Outcome::Featured));
    let d2 = &analysis.records[&4];
    assert_eq!(d2.outcome, Some(Outcome::Featured));
    assert_eq!(d2.five_star_cost, None);
    assert_eq!(d2.five_star_cost_min, Some(3));
    assert_eq!(d2.guarantee_before, None);
    assert!(d2.reasons.contains(&"gap_in_carry_chain".to_string()));
    assert_eq!(d2.inference.state, InferenceState::Uncertain);
    let group = analysis.groups.get("group:featured-resonator").unwrap();
    // The last 5★ resets the chain; subsequent pulls are certain again.
    assert_eq!(group.current_pity, Some(0));
}

#[test]
fn standard_pool_uses_canonical_group_key_and_pity() {
    let mut cat = crate::catalog::test_catalog_skeleton();
    cat.banners = vec![banner(
        "std",
        3,
        "2026-01-01T00:00:00+08:00",
        "2027-02-01T00:00:00+08:00",
        vec![101],
        false,
        "standard-resonator-2026",
    )];
    let mut records = Vec::new();
    let mut id = 1;
    for i in 0..5 {
        records.push(rec_at(
            id,
            &format!("2026-01-10 10:{:02}:00", i),
            3,
            301,
            3,
            0,
        ));
        id += 1;
    }
    let five = id;
    records.push(rec_at(id, "2026-01-10 10:10:00", 3, 201, 5, 0));
    id += 1;
    for i in 11..14 {
        records.push(rec_at(id, &format!("2026-01-10 10:{i}:00"), 3, 301, 3, 0));
        id += 1;
    }
    let analysis = run(&cat, &records);
    assert_eq!(
        analysis.records[&five].outcome,
        Some(Outcome::NotApplicable)
    );
    let group = analysis.groups.get("none:3").unwrap();
    assert_eq!(group.current_pity, Some(3));
    assert_eq!(group.five_stars, 1);
    assert_eq!(group.total_pulls, 9);
}

#[test]
fn guaranteed_weapon_contradiction_is_not_a_loss() {
    let mut cat = crate::catalog::test_catalog_skeleton();
    cat.rosters[1].resource_ids = vec![301];
    cat.banners = vec![banner(
        "wep",
        2,
        "2026-01-01T00:00:00+08:00",
        "2026-02-01T00:00:00+08:00",
        vec![111],
        false,
        "featured-weapon-2026",
    )];
    let records = vec![
        rec_at(1, "2026-01-10 10:00:00", 2, 301, 3, 0),
        rec_at(2, "2026-01-10 10:01:00", 2, 301, 5, 0),
    ];
    let analysis = run(&cat, &records);
    let d = &analysis.records[&2];
    assert_eq!(d.outcome, Some(Outcome::Unknown));
    assert!(d.reasons.contains(&"outcome_contradicts_rule".to_string()));
    assert_ne!(d.outcome, Some(Outcome::Standard));
}

#[test]
fn coin_flip_contradictions_are_flagged() {
    let mut cat = crate::catalog::test_catalog_skeleton();
    cat.rosters[0].resource_ids = vec![201];
    cat.banners = vec![banner(
        "char",
        1,
        "2026-01-01T00:00:00+08:00",
        "2026-02-01T00:00:00+08:00",
        vec![101],
        false,
        "featured-resonator-2026",
    )];
    // Standard after large guarantee.
    let records = vec![
        rec_at(1, "2026-01-10 10:00:00", 1, 301, 3, 0),
        rec_at(2, "2026-01-10 10:01:00", 1, 201, 5, 0),
        rec_at(3, "2026-01-10 10:02:00", 1, 301, 3, 0),
        rec_at(4, "2026-01-10 10:03:00", 1, 201, 5, 0),
    ];
    let analysis = run(&cat, &records);
    assert_eq!(analysis.records[&2].outcome, Some(Outcome::Standard));
    let d2 = &analysis.records[&4];
    assert_eq!(d2.guarantee_before, Some(Guarantee::Large));
    assert!(d2.reasons.contains(&"guarantee_violated".to_string()));
    assert_eq!(d2.inference.state, InferenceState::Uncertain);
    let group = analysis.groups.get("group:featured-resonator").unwrap();
    assert_eq!(group.guarantee, None);
    assert_ne!(group.inference.state, InferenceState::Confirmed);

    // Two standard 5★ in the same second.
    let records = vec![
        rec_at(1, "2026-01-10 10:00:00", 1, 301, 3, 0),
        rec_at(2, "2026-01-10 10:01:00", 1, 201, 5, 0),
        rec_at(3, "2026-01-10 10:01:00", 1, 201, 5, 1),
    ];
    let analysis = run(&cat, &records);
    for id in [2, 3] {
        let d = &analysis.records[&id];
        assert!(d.reasons.contains(&"order_ambiguous".to_string()));
        assert!(d.reasons.contains(&"guarantee_violated".to_string()));
        assert_eq!(d.inference.state, InferenceState::Uncertain);
    }
    let group = analysis.groups.get("group:featured-resonator").unwrap();
    assert_eq!(group.guarantee, None);
}

#[test]
fn multi_unit_five_star_is_flagged_ambiguous() {
    let mut cat = crate::catalog::test_catalog_skeleton();
    cat.rosters[0].resource_ids = vec![201];
    cat.banners = vec![banner(
        "b",
        1,
        "2026-01-01T00:00:00+08:00",
        "2026-02-01T00:00:00+08:00",
        vec![101],
        false,
        "featured-resonator-2026",
    )];
    let mut r = rec_at(1, "2026-01-10 10:00:00", 1, 101, 5, 0);
    r.units = 2;
    let analysis = run(&cat, &[r]);
    let d = &analysis.records[&1];
    assert!(d.reasons.contains(&"multi_unit_ambiguous".to_string()));
    assert_eq!(d.inference.state, InferenceState::Uncertain);
}

#[test]
fn cn_debut_banners_restored_from_dynamics_classify_hsin_and_suoming_as_featured() {
    let cat = crate::catalog::baseline_catalog().expect("bundled baseline");
    // Real records: servers opened early on 3.7 launch day (pulls at 09:53 before 10:00).
    // 2026-09-30 09:53:30 (Asia/Shanghai): 心 [但愿长圆如此夜].
    // 2026-10-22 12:36:11 (Asia/Shanghai): 锁暝 [余心所向九死未悔].
    let records = vec![
        rec_at(1, "2026-09-30 09:53:30", 1, 1311, 5, 0),
        rec_at(2, "2026-10-22 12:36:11", 1, 1312, 5, 0),
    ];
    let acc = account();
    let assignments = attribute_account(&records, &acc, &cat);
    let hsin = assignments.iter().find(|a| a.pull_record_id == 1).unwrap();
    let suoming = assignments.iter().find(|a| a.pull_record_id == 2).unwrap();
    assert_eq!(
        hsin.banner_id.as_deref(),
        Some("cn-wish-for-endless-nights-like-this-2026-09-30")
    );
    assert_eq!(
        suoming.banner_id.as_deref(),
        Some("cn-hearts-desire-without-regret-2026-10-22")
    );
    let analysis = analyze(&records, &assignments, &cat, "cn");
    for id in [1, 2] {
        let derived = &analysis.records[&id];
        assert_eq!(derived.outcome, Some(Outcome::Featured));
        assert!(!derived.reasons.contains(&"unknown_outcome".to_string()));
        assert!(!derived.reasons.contains(&"banner_ambiguous".to_string()));
    }
}

#[test]
fn restored_3_2_phase_i_classifies_verina_as_standard_consensus() {
    let cat = crate::catalog::baseline_catalog().expect("bundled baseline");
    // Real record: 维里奈 (standard 5-star, resource 1503) on 2026-04-04 during 3.2 Phase I.
    let records = vec![rec_at(1, "2026-04-04 22:31:46", 1, 1503, 5, 0)];
    let acc = account();
    let assignments = attribute_account(&records, &acc, &cat);
    let assignment = assignments.iter().find(|a| a.pull_record_id == 1).unwrap();
    assert_eq!(assignment.status, AssignmentStatus::Ambiguous);
    assert_eq!(assignment.reason, "banner_ambiguous");
    let analysis = analyze(&records, &assignments, &cat, "cn");
    let derived = &analysis.records[&1];
    assert_eq!(derived.outcome, Some(Outcome::Standard));
    assert!(derived.reasons.contains(&"banner_ambiguous".to_string()));
    assert!(!derived.reasons.contains(&"unknown_outcome".to_string()));
}
