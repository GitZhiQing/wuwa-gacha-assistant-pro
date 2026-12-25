//! Attribution engine: maps immutable pull records to a catalog banner, or marks
//! them ambiguous/unassigned with an explainable reason.

use crate::catalog::Catalog;
use crate::model::{Account, AssignmentStatus, BannerAssignment, PullRecord};
use chrono::{DateTime, NaiveDateTime, TimeZone, Utc};

/// Converts a raw server-local time into UTC using the account's timezone. Returns
/// `None` when parsing/zone lookup fails or a local time falls in a DST gap.
pub fn derive_utc(raw: &str, timezone: &str) -> Option<DateTime<Utc>> {
    let naive = NaiveDateTime::parse_from_str(raw.trim(), "%Y-%m-%d %H:%M:%S").ok()?;
    let tz: chrono_tz::Tz = timezone.parse().ok()?;
    tz.from_local_datetime(&naive)
        .earliest()
        .map(|local| local.with_timezone(&Utc))
}

pub fn attribute_record(
    record: &PullRecord,
    account: &Account,
    catalog: &Catalog,
    catalog_sequence: u64,
) -> BannerAssignment {
    let base =
        |status: AssignmentStatus, banner_id: Option<String>, reason: &str| BannerAssignment {
            pull_record_id: record.id,
            banner_id,
            status,
            catalog_sequence,
            reason: reason.to_string(),
        };

    if catalog.pool_type(record.pool_type_id).is_none() {
        return base(AssignmentStatus::Unassigned, None, "unregistered_type");
    }
    let utc = match record
        .pulled_at_utc
        .as_deref()
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .map(|d| d.with_timezone(&Utc))
    {
        Some(t) => t,
        None => return base(AssignmentStatus::Unassigned, None, "time_ambiguous"),
    };

    let candidates = catalog.banners_covering(record.pool_type_id, &account.region, utc);
    match candidates.len() {
        0 => base(AssignmentStatus::Unassigned, None, "no_matching_banner"),
        1 => base(
            AssignmentStatus::Exact,
            Some(candidates[0].id.clone()),
            "single_active_banner",
        ),
        _ => {
            // Only a five-star that uniquely matches one banner's explicit featured set may
            // be derived. Every overlapping banner must declare the supported strategy;
            // otherwise the catalog is unsafe and everything stays ambiguous.
            if record.quality == 5
                && candidates
                    .iter()
                    .all(|b| b.has_featured_resource_strategy())
            {
                let matches: Vec<&crate::catalog::Banner> = candidates
                    .iter()
                    .copied()
                    .filter(|b| b.featured_five_star_ids.contains(&record.resource_id))
                    .collect();
                if matches.len() == 1 {
                    return base(
                        AssignmentStatus::Derived,
                        Some(matches[0].id.clone()),
                        "featured_resource_match",
                    );
                }
            }
            base(AssignmentStatus::Ambiguous, None, "banner_ambiguous")
        }
    }
}

/// Recomputes attribution for every record of one account.
pub fn attribute_account(
    records: &[PullRecord],
    account: &Account,
    catalog: &Catalog,
) -> Vec<BannerAssignment> {
    let seq = catalog.sequence;
    let mut out: Vec<BannerAssignment> = records
        .iter()
        .map(|r| attribute_record(r, account, catalog, seq))
        .collect();
    out.sort_by_key(|a| a.pull_record_id);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog::{Attribution, Banner, RunKind, Verification};
    use crate::model::PullRecord;
    use std::collections::BTreeMap;

    fn account(tz: &str) -> Account {
        Account {
            id: "acc".into(),
            player_id: "10001".into(),
            server_id: "srv".into(),
            region: "cn".into(),
            timezone: tz.into(),
            label: "主账号".into(),
            created_at: "2026-01-01T00:00:00Z".into(),
            last_full_sync_at: None,
        }
    }

    fn rec(id: i64, pool_type: u32, resource_id: i64, quality: u32, raw: &str) -> PullRecord {
        let utc = derive_utc(raw, "Asia/Shanghai")
            .map(|d| d.to_rfc3339_opts(chrono::SecondsFormat::Secs, true));
        PullRecord {
            id,
            account_id: "acc".into(),
            pool_type_id: pool_type,
            resource_id,
            quality,
            resource_kind: "resonator".into(),
            units: 1,
            pulled_at_raw: raw.into(),
            pulled_at_utc: utc,
            snapshot_index: 0,
            occurrence: 0,
            fingerprint: format!("fp-{id}"),
            api_name: "x".into(),
            raw_json: "{}".into(),
            first_seen_at: "2026-01-01T00:00:00Z".into(),
            source: "official".into(),
        }
    }

    fn banner(id: &str, start: &str, end: &str, featured: Vec<i64>, attr: bool) -> Banner {
        Banner {
            id: id.into(),
            pool_type: 1,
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
            rule_pack: "featured-resonator-2026".into(),
            sources: vec!["official-convene-details".into()],
        }
    }

    #[test]
    fn derives_utc_for_cn_timezone() {
        let utc = derive_utc("2026-01-15 10:00:00", "Asia/Shanghai").unwrap();
        assert_eq!(utc.to_rfc3339(), "2026-01-15T02:00:00+00:00");
        assert!(derive_utc("bad", "Asia/Shanghai").is_none());
        assert!(derive_utc("2026-01-15 10:00:00", "Not/AZone").is_none());
    }

    #[test]
    fn boundary_is_half_open_and_exact() {
        let mut cat = crate::catalog::test_catalog_skeleton();
        cat.banners = vec![
            banner(
                "a",
                "2026-01-01T11:00:00+08:00",
                "2026-01-15T11:00:00+08:00",
                vec![101],
                false,
            ),
            banner(
                "b",
                "2026-01-15T11:00:00+08:00",
                "2026-01-29T11:00:00+08:00",
                vec![102],
                false,
            ),
        ];
        let acc = account("Asia/Shanghai");
        let before_end = rec(1, 1, 101, 5, "2026-01-15 10:59:59");
        let at_boundary = rec(2, 1, 102, 5, "2026-01-15 11:00:00");
        assert_eq!(
            attribute_record(&before_end, &acc, &cat, 1)
                .banner_id
                .as_deref(),
            Some("a")
        );
        assert_eq!(
            attribute_record(&at_boundary, &acc, &cat, 1)
                .banner_id
                .as_deref(),
            Some("b")
        );
    }

    #[test]
    fn overlap_requires_unique_featured_match_for_derived() {
        let mut cat = crate::catalog::test_catalog_skeleton();
        cat.banners = vec![
            banner(
                "a",
                "2026-01-01T11:00:00+08:00",
                "2026-01-29T11:00:00+08:00",
                vec![101],
                true,
            ),
            banner(
                "b",
                "2026-01-10T11:00:00+08:00",
                "2026-01-29T11:00:00+08:00",
                vec![102],
                true,
            ),
        ];
        let acc = account("Asia/Shanghai");
        let up = rec(1, 1, 101, 5, "2026-01-12 10:00:00");
        let four = rec(2, 1, 101, 4, "2026-01-12 10:00:00");
        let three = rec(3, 1, 103, 3, "2026-01-12 10:00:00");
        let a = attribute_record(&up, &acc, &cat, 9);
        assert_eq!(a.status, AssignmentStatus::Derived);
        assert_eq!(a.banner_id.as_deref(), Some("a"));
        for r in [four, three] {
            let res = attribute_record(&r, &acc, &cat, 9);
            assert_eq!(res.status, AssignmentStatus::Ambiguous);
            assert_eq!(res.banner_id, None);
        }
    }

    #[test]
    fn unknown_pool_type_and_no_banner_are_unassigned_with_reasons() {
        let mut cat = crate::catalog::test_catalog_skeleton();
        let acc = account("Asia/Shanghai");
        let r = rec(1, 99, 1, 3, "2026-01-12 10:00:00");
        let a = attribute_record(&r, &acc, &cat, 1);
        assert_eq!(a.reason, "unregistered_type");
        let r2 = rec(2, 1, 1, 3, "2026-01-12 10:00:00");
        let a2 = attribute_record(&r2, &acc, &cat, 1);
        assert_eq!(a2.status, AssignmentStatus::Unassigned);
        assert_eq!(a2.reason, "no_matching_banner");

        // time ambiguity never guesses a banner
        let mut r3 = rec(3, 1, 1, 5, "2026-01-12 10:00:00");
        r3.pulled_at_utc = None;
        cat.banners = vec![banner(
            "a",
            "2026-01-01T11:00:00+08:00",
            "2026-01-29T11:00:00+08:00",
            vec![1],
            false,
        )];
        assert_eq!(
            attribute_record(&r3, &acc, &cat, 1).reason,
            "time_ambiguous"
        );
    }
}
