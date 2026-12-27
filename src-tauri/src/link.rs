//! Strict validator for official convenience-record links. This is the only entry
//! point for links from logs, the cloud window, clipboard paste and imports.

use crate::constants::{MAX_LINK_INPUT_BYTES, MAX_PARAM_BYTES, MAX_URL_BYTES};
use serde::Serialize;
use std::collections::HashMap;
use url::Url;
use zeroize::Zeroize;

/// Exact whitelist of official convenience-page hosts (including historical `.com`/`.net`
/// combinations). No wildcard suffixes are accepted.
pub const ALLOWED_LINK_HOSTS: &[&str] = &[
    "aki-gm-resources.aki-game.com",
    "aki-gm-resources.aki-game.net",
    "aki-gm-resources-oversea.aki-game.com",
    "aki-gm-resources-oversea.aki-game.net",
];
const ALLOWED_PATH: &str = "/aki/gacha/index.html";
const REQUIRED_PARAMS: &[&str] = &["player_id", "record_id", "resources_id", "svr_id"];

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum LinkErrorKind {
    Empty,
    TooLong,
    InvalidEncoding,
    InvalidUrl,
    Scheme,
    UserInfo,
    Port,
    HostNotAllowed,
    Path,
    Fragment,
    MissingParam,
    DuplicateParam,
    InvalidParam,
    ControlChar,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct LinkError {
    pub kind: LinkErrorKind,
    pub message: &'static str,
}

impl LinkError {
    fn new(kind: LinkErrorKind, message: &'static str) -> Self {
        Self { kind, message }
    }
}

impl std::fmt::Display for LinkError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.message)
    }
}

/// Credential-bearing link kept only in Rust memory. `record_id` is redacted from
/// `Debug`, and zeroized on drop.
pub struct GachaLink {
    pub player_id: String,
    pub server_id: String,
    pub resources_id: String,
    pub lang: Option<String>,
    pub source_host: String,
    record_id: String,
    raw_url: String,
}

impl GachaLink {
    pub fn expose_record_id(&self) -> &str {
        &self.record_id
    }

    /// Only for writing to Windows Credential Manager; never log or serialize this.
    pub fn expose_raw_url(&self) -> &str {
        &self.raw_url
    }

    pub fn query_request(&self, pool_type_id: u32, language: &str) -> serde_json::Value {
        serde_json::json!({
            "playerId": self.player_id,
            "recordId": self.record_id,
            "cardPoolId": self.resources_id,
            "serverId": self.server_id,
            "languageCode": language,
            "cardPoolType": pool_type_id,
        })
    }

    /// Stable, redacted diagnostic identity (hash-free; no token).
    pub fn account_key(&self) -> String {
        format!("{}:{}", self.player_id, self.server_id)
    }
}

impl Clone for GachaLink {
    fn clone(&self) -> Self {
        Self {
            player_id: self.player_id.clone(),
            server_id: self.server_id.clone(),
            resources_id: self.resources_id.clone(),
            lang: self.lang.clone(),
            source_host: self.source_host.clone(),
            record_id: self.record_id.clone(),
            raw_url: self.raw_url.clone(),
        }
    }
}

impl Drop for GachaLink {
    fn drop(&mut self) {
        self.record_id.zeroize();
        self.raw_url.zeroize();
    }
}

impl std::fmt::Debug for GachaLink {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GachaLink")
            .field("player_id", &"[redacted]")
            .field("server_id", &self.server_id)
            .field("resources_id", &self.resources_id)
            .field("lang", &self.lang)
            .field("source_host", &self.source_host)
            .field("record_id", &"[redacted]")
            .field("raw_url", &"[redacted]")
            .finish()
    }
}

fn invalid(kind: LinkErrorKind, message: &'static str) -> LinkError {
    LinkError::new(kind, message)
}

/// Restores JSON escapes and whole-URL percent encoding once. It deliberately does
/// not percent-decode a URL that is already a normal URL, so `%26` inside a parameter
/// value is decoded exactly once by the parameter parser instead of splitting it.
fn preprocess(input: &str) -> Result<String, LinkError> {
    let trimmed = input.trim().trim_matches('"').trim();
    if trimmed.is_empty() {
        return Err(invalid(LinkErrorKind::Empty, "链接为空"));
    }
    if trimmed.len() > MAX_LINK_INPUT_BYTES {
        return Err(invalid(LinkErrorKind::TooLong, "链接过长"));
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err(invalid(LinkErrorKind::ControlChar, "链接包含控制字符"));
    }

    let mut s = trimmed
        .replace("\\u0026", "&")
        .replace("\\u0026", "&")
        .replace("\\/", "/");

    if !s.contains("://") {
        let lower = s.to_ascii_lowercase();
        if lower.contains("%3a%2f%2f") {
            s = strict_percent_decode(&s)
                .map_err(|_| invalid(LinkErrorKind::InvalidEncoding, "链接编码无效"))?;
        } else {
            return Err(invalid(
                LinkErrorKind::InvalidUrl,
                "链接无效，请使用官方页面重新获取",
            ));
        }
    }
    if s.len() > MAX_URL_BYTES {
        return Err(invalid(LinkErrorKind::TooLong, "链接过长"));
    }
    if s.chars().any(|c| c.is_control()) {
        return Err(invalid(LinkErrorKind::ControlChar, "链接包含控制字符"));
    }
    Ok(s)
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Strict one-pass percent decoder (does not treat `+` as space).
fn strict_percent_decode(s: &str) -> Result<String, ()> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return Err(());
            }
            let hi = hex_val(bytes[i + 1]).ok_or(())?;
            let lo = hex_val(bytes[i + 2]).ok_or(())?;
            out.push((hi << 4) | lo);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| ())
}

fn parse_pairs(raw: &str) -> Result<Vec<(String, String)>, LinkError> {
    if raw.is_empty() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for part in raw.split('&') {
        if part.is_empty() {
            continue;
        }
        let (k, v) = match part.split_once('=') {
            Some((k, v)) => (k, v),
            None => (part, ""),
        };
        let key = strict_percent_decode(k)
            .map_err(|_| invalid(LinkErrorKind::InvalidEncoding, "链接参数编码无效"))?;
        let val = strict_percent_decode(v)
            .map_err(|_| invalid(LinkErrorKind::InvalidEncoding, "链接参数编码无效"))?;
        out.push((key, val));
    }
    Ok(out)
}

fn dedupe_pairs(pairs: Vec<(String, String)>) -> Result<HashMap<String, String>, LinkError> {
    let mut map: HashMap<String, String> = HashMap::new();
    for (k, v) in pairs {
        match map.get(&k) {
            Some(existing) if existing != &v => {
                return Err(invalid(LinkErrorKind::DuplicateParam, "链接参数重复冲突"));
            }
            Some(_) => {}
            None => {
                map.insert(k, v);
            }
        }
    }
    Ok(map)
}

fn merge_params(
    top: Vec<(String, String)>,
    hash: Vec<(String, String)>,
) -> Result<HashMap<String, String>, LinkError> {
    let mut map = dedupe_pairs(top)?;
    let hash_map = dedupe_pairs(hash)?;
    // Hash parameters take precedence over top-level query parameters of the same name.
    for (k, v) in hash_map {
        map.insert(k, v);
    }
    Ok(map)
}

fn validate_param_value(name: &str, value: &str) -> Result<(), LinkError> {
    if value.is_empty() {
        return Err(invalid(LinkErrorKind::MissingParam, "链接缺少必要参数"));
    }
    if value.len() > MAX_PARAM_BYTES {
        return Err(invalid(LinkErrorKind::InvalidParam, "链接参数过长"));
    }
    if !value.chars().all(|c| c.is_ascii_graphic()) {
        return Err(invalid(LinkErrorKind::InvalidParam, "链接参数包含无效字符"));
    }
    if name == "lang" && !value.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(invalid(LinkErrorKind::InvalidParam, "链接参数包含无效字符"));
    }
    Ok(())
}

/// Parses and strictly validates an official convenience-record link.
pub fn parse_gacha_link(input: &str) -> Result<GachaLink, LinkError> {
    let normalized = preprocess(input)?;
    let url = Url::parse(&normalized).map_err(|_| {
        invalid(
            LinkErrorKind::InvalidUrl,
            "链接无效，请使用官方页面重新获取",
        )
    })?;

    if url.scheme() != "https" {
        return Err(invalid(LinkErrorKind::Scheme, "链接必须使用 https"));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(invalid(LinkErrorKind::UserInfo, "链接不能包含用户信息"));
    }
    // `url` normalizes the default https port to None; any remaining port is non-default.
    if url.port().is_some() {
        return Err(invalid(LinkErrorKind::Port, "链接不能使用非标准端口"));
    }
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    if !ALLOWED_LINK_HOSTS.contains(&host.as_str()) {
        return Err(invalid(
            LinkErrorKind::HostNotAllowed,
            "不是官方唤取记录链接",
        ));
    }
    if url.path() != ALLOWED_PATH {
        return Err(invalid(LinkErrorKind::Path, "不是官方唤取记录链接"));
    }
    let fragment = url.fragment().unwrap_or("");
    let hash_query = if fragment == "/record" {
        ""
    } else if let Some(rest) = fragment.strip_prefix("/record?") {
        rest
    } else {
        return Err(invalid(LinkErrorKind::Fragment, "不是官方唤取记录页面"));
    };

    let top = parse_pairs(url.query().unwrap_or(""))?;
    let hash = parse_pairs(hash_query)?;
    let mut params = merge_params(top, hash)?;

    for required in REQUIRED_PARAMS {
        let value = params.get(*required).ok_or_else(|| {
            invalid(
                LinkErrorKind::MissingParam,
                "链接缺少必要参数，请重新打开唤取记录",
            )
        })?;
        validate_param_value(required, value)?;
    }
    if let Some(lang) = params.get("lang") {
        validate_param_value("lang", lang)?;
    }

    // Move sensitive value directly to avoid extra copies where possible.
    let mut record_id = params.remove("record_id").unwrap_or_default();
    let player_id = params.remove("player_id").unwrap_or_default();
    let resources_id = params.remove("resources_id").unwrap_or_default();
    let server_id = params.remove("svr_id").unwrap_or_default();
    let lang = params.remove("lang").filter(|s| !s.is_empty());

    if record_id.is_empty()
        || player_id.is_empty()
        || resources_id.is_empty()
        || server_id.is_empty()
    {
        record_id.zeroize();
        return Err(invalid(
            LinkErrorKind::MissingParam,
            "链接缺少必要参数，请重新打开唤取记录",
        ));
    }

    Ok(GachaLink {
        player_id,
        server_id,
        resources_id,
        lang,
        source_host: host,
        record_id,
        raw_url: normalized,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOKEN: &str = "fakeRecordToken1234567890";

    fn base() -> String {
        format!(
            "https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?svr_id=cn-server-1&player_id=100012345&lang=zh-Hans&gacha_type=1&record_id={TOKEN}&resources_id=42"
        )
    }

    #[test]
    fn accepts_official_link_and_keeps_secret_redacted() {
        let link = parse_gacha_link(&base()).unwrap();
        assert_eq!(link.player_id, "100012345");
        assert_eq!(link.server_id, "cn-server-1");
        assert_eq!(link.resources_id, "42");
        assert_eq!(link.lang.as_deref(), Some("zh-Hans"));
        assert_eq!(link.expose_record_id(), TOKEN);
        let dbg = format!("{link:?}");
        assert!(!dbg.contains(TOKEN));
        assert!(!dbg.contains("100012345"));
    }

    #[test]
    fn accepts_cloud_console_link_with_duplicate_query_and_fragment_params() {
        let link = format!(
            "https://aki-gm-resources.aki-game.com/aki/gacha/index.html?svr_id=76402e5b20be2c39f095a152090afddc&player_id=100012345&record_id={TOKEN}&resources_id=5c13a63f85465e9fcc0f24d6efb15083&gacha_type=1&lang=zh-Hans&svr_area=cn&platform=PC&gacha_id=100001&_t=1798374546389&jsbridge_upgrade_postMessage=1&packageId_cloud=A1493&channelId_cloud=211&client_entry=1#/record?svr_id=76402e5b20be2c39f095a152090afddc&player_id=100012345&record_id={TOKEN}&resources_id=5c13a63f85465e9fcc0f24d6efb15083&gacha_type=1&lang=zh-Hans&svr_area=cn&platform=PC&gacha_id=100001&packageId_cloud=A1493&channelId_cloud=211&client_entry=1"
        );
        let parsed = parse_gacha_link(&link).unwrap();
        assert_eq!(parsed.player_id, "100012345");
        assert_eq!(parsed.server_id, "76402e5b20be2c39f095a152090afddc");
        assert_eq!(parsed.resources_id, "5c13a63f85465e9fcc0f24d6efb15083");
        assert_eq!(parsed.lang.as_deref(), Some("zh-Hans"));
        assert_eq!(parsed.expose_record_id(), TOKEN);
    }

    #[test]
    fn accepts_all_four_whitelisted_hosts() {
        for host in ALLOWED_LINK_HOSTS {
            let s = base().replace("aki-gm-resources.aki-game.com", host);
            assert!(parse_gacha_link(&s).is_ok(), "{host}");
        }
    }

    #[test]
    fn rejects_spoofed_hosts_and_userinfo_and_ports() {
        let cases = [
            "https://aki-gm-resources.aki-game.com.evil.example/aki/gacha/index.html#/record?svr_id=a&player_id=b&record_id=c&resources_id=d",
            "https://aki-gm-resources.aki-game.com@evil.example/aki/gacha/index.html#/record?svr_id=a&player_id=b&record_id=c&resources_id=d",
            "https://user:pass@aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?svr_id=a&player_id=b&record_id=c&resources_id=d",
            "https://aki-gm-resources.aki-game.com:8443/aki/gacha/index.html#/record?svr_id=a&player_id=b&record_id=c&resources_id=d",
            "http://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?svr_id=a&player_id=b&record_id=c&resources_id=d",
            "https://aki-gm-resources.aki-game.com/aki/gacha/other.html#/record?svr_id=a&player_id=b&record_id=c&resources_id=d",
            "https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/notice?svr_id=a&player_id=b&record_id=c&resources_id=d",
        ];
        for case in cases {
            assert!(parse_gacha_link(case).is_err(), "should reject {case}");
        }
    }

    #[test]
    fn restores_json_escape_and_whole_url_encoding_once() {
        let escaped = base().replace('&', "\\u0026");
        assert_eq!(
            parse_gacha_link(&escaped).unwrap().expose_record_id(),
            TOKEN
        );
        let encoded = urlencoding::encode(&base());
        let link = parse_gacha_link(&encoded).unwrap();
        assert_eq!(link.expose_record_id(), TOKEN);
        let slashes = base().replace('/', "\\/");
        assert_eq!(
            parse_gacha_link(&slashes).unwrap().expose_record_id(),
            TOKEN
        );
    }

    #[test]
    fn hash_parameters_override_top_level_and_do_not_split_encoded_ampersand() {
        let top = "https://aki-gm-resources.aki-game.com/aki/gacha/index.html?svr_id=top&player_id=p1&record_id=old&resources_id=1#/record?svr_id=hash&player_id=p1&record_id=tok&resources_id=2&note=a%26b";
        let link = parse_gacha_link(top).unwrap();
        assert_eq!(link.server_id, "hash");
        assert_eq!(link.expose_record_id(), "tok");
        // `%26` must not split `note`, and must not break parsing of resources_id.
        assert_eq!(link.resources_id, "2");
    }

    #[test]
    fn rejects_missing_duplicate_and_invalid_params() {
        let missing = "https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?svr_id=a&player_id=b&record_id=c";
        assert_eq!(
            parse_gacha_link(missing).unwrap_err().kind,
            LinkErrorKind::MissingParam
        );
        let conflict = base() + "&player_id=other";
        assert_eq!(
            parse_gacha_link(&conflict).unwrap_err().kind,
            LinkErrorKind::DuplicateParam
        );
        let bad_chars = base().replace("100012345", "bad%20value");
        assert_eq!(
            parse_gacha_link(&bad_chars).unwrap_err().kind,
            LinkErrorKind::InvalidParam
        );
        let bad_encoding = base() + "&x=%ZZ";
        assert_eq!(
            parse_gacha_link(&bad_encoding).unwrap_err().kind,
            LinkErrorKind::InvalidEncoding
        );
    }

    #[test]
    fn rejects_double_encoded_or_unrelated_text() {
        let once = urlencoding::encode(&base());
        let twice = urlencoding::encode(&once);
        assert!(parse_gacha_link(&twice).is_err());
        assert!(parse_gacha_link("not a link").is_err());
        assert!(parse_gacha_link("").is_err());
    }
}

// Tiny helper to avoid pulling another crate just for tests.
#[cfg(test)]
mod urlencoding {
    pub fn encode(s: &str) -> String {
        let mut out = String::new();
        for b in s.bytes() {
            match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                    out.push(b as char)
                }
                _ => out.push_str(&format!("%{b:02X}")),
            }
        }
        out
    }
}
