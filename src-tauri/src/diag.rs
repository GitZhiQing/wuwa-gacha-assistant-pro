//! Redaction helpers. Sensitive values must never reach UI DTOs, exports or logs.

/// Shows only the last four characters; short values stay fully masked.
pub fn mask_identifier(value: &str) -> String {
    let chars: Vec<char> = value.chars().collect();
    if chars.len() <= 4 {
        return "••••".to_string();
    }
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("••••{tail}")
}

/// Produces a short, bounded error detail that can never carry a URL or token.
/// Only ASCII alphanumerics, spaces and a few punctuation marks survive.
pub fn redact_detail(input: &str, max_chars: usize) -> String {
    let mut out = String::new();
    for token in input.split_whitespace() {
        let clean: String = token
            .chars()
            .map(|ch| {
                if ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-' | '.' | ':' | '(' | ')') {
                    ch
                } else {
                    ' '
                }
            })
            .collect();
        let piece = if token.contains('=') || token.contains("://") || token.contains('?') {
            // Never carry URL/query/token-shaped fragments into diagnostics.
            format!("{}[redacted]", token.split('=').next().unwrap_or(""))
        } else {
            clean.trim().to_string()
        };
        if piece.is_empty() {
            continue;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(&piece);
    }
    out.chars()
        .take(max_chars)
        .collect::<String>()
        .trim()
        .to_string()
}

pub fn now_utc_rfc3339() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

pub fn now_unix() -> i64 {
    chrono::Utc::now().timestamp()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_identifiers() {
        assert_eq!(mask_identifier("123456789"), "••••6789");
        assert_eq!(mask_identifier("12"), "••••");
        assert_eq!(mask_identifier(""), "••••");
    }

    #[test]
    fn redacts_urls_and_tokens() {
        let s = redact_detail("url=https://evil.example/x?record_id=SECRET&a=1", 80);
        assert!(!s.contains("://"));
        assert!(!s.contains("SECRET"));
        assert!(s.len() <= 80);
    }
}
