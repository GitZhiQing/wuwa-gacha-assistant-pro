//! Fingerprint / merge helpers. Identity excludes display names and timezone-derived
//! UTC so catalog/timezone corrections never create duplicates.

use crate::util::sha256_hex;

/// K = (account_id, pool_type_id, pulled_at_raw, resource_id, units), occurrence.
pub fn make_fingerprint(
    account_id: &str,
    pool_type_id: u32,
    pulled_at_raw: &str,
    resource_id: i64,
    units: u32,
    occurrence: u32,
) -> String {
    let canonical = serde_json::to_string(&(
        account_id,
        pool_type_id,
        pulled_at_raw,
        resource_id,
        units,
        occurrence,
    ))
    .unwrap_or_default();
    sha256_hex(canonical.as_bytes())
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MergeOutcome {
    pub total_in_snapshot: usize,
    pub inserted: usize,
    pub skipped: usize,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fingerprint_is_stable_and_name_independent() {
        let a = make_fingerprint("acc", 1, "2026-01-15 10:00:00", 1211, 1, 0);
        let b = make_fingerprint("acc", 1, "2026-01-15 10:00:00", 1211, 1, 0);
        let c = make_fingerprint("acc", 1, "2026-01-15 10:00:00", 1211, 1, 1);
        assert_eq!(a, b);
        assert_ne!(a, c);
        assert_eq!(a.len(), 64);
    }
}
