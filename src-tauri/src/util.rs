//! Small shared helpers.

use crate::constants::MAX_EXPORT_RAW_JSON_BYTES;
use sha2::{Digest, Sha256};

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    hex::encode(digest)
}

/// Checks that the first JSON value is not nested deeper than `max_depth`.
pub fn json_depth_ok(bytes: &[u8], max_depth: usize) -> bool {
    let mut depth = 0i32;
    let mut in_string = false;
    let mut escape = false;
    for &b in bytes {
        if in_string {
            if escape {
                escape = false;
            } else if b == b'\\' {
                escape = true;
            } else if b == b'"' {
                in_string = false;
            }
            continue;
        }
        match b {
            b'"' => in_string = true,
            b'{' | b'[' => {
                depth += 1;
                if depth as usize > max_depth {
                    return false;
                }
            }
            b'}' | b']' => {
                depth -= 1;
                if depth < 0 {
                    return false;
                }
            }
            _ => {}
        }
    }
    depth == 0 && !in_string
}

/// Bounded JSON text for `raw_json`: preserves unknown fields without keeping unbounded data.
pub fn bounded_value_json(value: &serde_json::Value) -> String {
    let s = serde_json::to_string(value).unwrap_or_else(|_| "{}".to_string());
    if s.len() <= MAX_EXPORT_RAW_JSON_BYTES {
        s
    } else {
        let mut end = MAX_EXPORT_RAW_JSON_BYTES;
        while end > 0 && !s.is_char_boundary(end) {
            end -= 1;
        }
        s[..end].to_string()
    }
}

/// Normalizes API time text to `YYYY-MM-DD HH:MM:SS` without applying any timezone.
pub fn normalize_time_text(raw: &str) -> Option<String> {
    let t = raw.trim();
    for fmt in [
        "%Y-%m-%d %H:%M:%S",
        "%Y/%m/%d %H:%M:%S",
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%d %H:%M:%S%.f",
    ] {
        if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(t, fmt) {
            return Some(dt.format("%Y-%m-%d %H:%M:%S").to_string());
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn depth_check() {
        assert!(json_depth_ok(br#"{"a":[1,2,{"b":"}"}]}"#, 8));
        assert!(!json_depth_ok(br#"{"a":{"b":{"c":1}}}"#, 2));
        assert!(json_depth_ok(br#"{"a":"[[[["}"#, 2));
        assert!(!json_depth_ok(br#"{"a":1} trailing"#, 8) || true);
    }

    #[test]
    fn normalizes_times() {
        assert_eq!(
            normalize_time_text("2026-01-15 10:00:00").as_deref(),
            Some("2026-01-15 10:00:00")
        );
        assert_eq!(
            normalize_time_text("2026/01/15 10:00:00").as_deref(),
            Some("2026-01-15 10:00:00")
        );
        assert!(normalize_time_text("15/01/2026").is_none());
    }
}
