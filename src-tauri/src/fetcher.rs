//! Official gacha API fetcher: code-owned endpoints, bounded retries, no redirects,
//! error classes instead of raw response bodies.

use crate::constants::{
    API_MAX_RESPONSE_BYTES, API_MAX_RETRIES, API_PATH, API_TIMEOUT_SECS, CN_API_BASE,
    GLOBAL_API_BASE,
};
use crate::diag::redact_detail;
use crate::link::GachaLink;
use crate::net::build_client;
use crate::normalize::{parse_pool_response, NormalizedRecord, PoolResponseError};
use futures::StreamExt;
use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FetchErrorClass {
    LinkExpired,
    AuthOrScope,
    RateLimited,
    UpstreamUnavailable,
    ProtocolChanged,
    CatalogUnsupported,
}

impl FetchErrorClass {
    pub fn as_str(&self) -> &'static str {
        match self {
            FetchErrorClass::LinkExpired => "link_expired",
            FetchErrorClass::AuthOrScope => "auth_or_scope",
            FetchErrorClass::RateLimited => "rate_limited",
            FetchErrorClass::UpstreamUnavailable => "upstream_unavailable",
            FetchErrorClass::ProtocolChanged => "protocol_changed",
            FetchErrorClass::CatalogUnsupported => "catalog_unsupported",
        }
    }

    pub fn retryable(&self) -> bool {
        matches!(
            self,
            FetchErrorClass::RateLimited | FetchErrorClass::UpstreamUnavailable
        )
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PoolFetchError {
    pub class: FetchErrorClass,
    pub detail_redacted: String,
}

impl PoolFetchError {
    fn new(class: FetchErrorClass, detail: &str) -> Self {
        Self {
            class,
            detail_redacted: redact_detail(detail, 120),
        }
    }
}

impl std::fmt::Display for PoolFetchError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.class.as_str(), self.detail_redacted)
    }
}

pub fn api_base_for_region(region: &str) -> Option<&'static str> {
    match region {
        "cn" => Some(CN_API_BASE),
        "global" => Some(GLOBAL_API_BASE),
        _ => None,
    }
}

fn api_url(base: &str) -> String {
    format!("{}{}", base.trim_end_matches('/'), API_PATH)
}

struct RawResponse {
    status: u16,
    body: Vec<u8>,
}

async fn send_once(
    client: &reqwest::Client,
    url: &str,
    body: &serde_json::Value,
) -> Result<RawResponse, PoolFetchError> {
    let resp = client.post(url).json(body).send().await.map_err(|e| {
        if e.is_timeout() {
            PoolFetchError::new(FetchErrorClass::UpstreamUnavailable, "timeout")
        } else {
            PoolFetchError::new(FetchErrorClass::UpstreamUnavailable, "network_error")
        }
    })?;
    let status = resp.status().as_u16();

    if status == 429 {
        return Err(PoolFetchError::new(
            FetchErrorClass::RateLimited,
            "http_429",
        ));
    }
    if status >= 500 {
        return Err(PoolFetchError::new(
            FetchErrorClass::UpstreamUnavailable,
            "upstream_5xx",
        ));
    }
    if status != 200 {
        return Err(PoolFetchError::new(
            FetchErrorClass::AuthOrScope,
            "unexpected_http_status",
        ));
    }
    if let Some(len) = resp.content_length() {
        if len as usize > API_MAX_RESPONSE_BYTES {
            return Err(PoolFetchError::new(
                FetchErrorClass::ProtocolChanged,
                "response_too_large",
            ));
        }
    }
    let mut body_bytes = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| {
            PoolFetchError::new(FetchErrorClass::UpstreamUnavailable, "body_read_error")
        })?;
        if body_bytes.len() + chunk.len() > API_MAX_RESPONSE_BYTES {
            return Err(PoolFetchError::new(
                FetchErrorClass::ProtocolChanged,
                "response_too_large",
            ));
        }
        body_bytes.extend_from_slice(&chunk);
    }
    Ok(RawResponse {
        status,
        body: body_bytes,
    })
}

fn interpret_response(raw: RawResponse) -> Result<Vec<NormalizedRecord>, PoolFetchError> {
    if raw.status != 200 {
        return Err(PoolFetchError::new(
            FetchErrorClass::AuthOrScope,
            "unexpected_http_status",
        ));
    }
    parse_pool_response(&raw.body).map_err(|e| match e {
        PoolResponseError::LinkExpired => {
            PoolFetchError::new(FetchErrorClass::LinkExpired, "code_minus_one")
        }
        PoolResponseError::AuthOrScope => {
            PoolFetchError::new(FetchErrorClass::AuthOrScope, "api_non_zero_code")
        }
        PoolResponseError::ProtocolChanged(detail) => {
            PoolFetchError::new(FetchErrorClass::ProtocolChanged, detail)
        }
    })
}

/// Fetches one pool type from an explicit base URL with bounded retry for 429/5xx/network.
/// Production callers pass `api_base_for_region(region)`; tests pass a local mock server.
pub async fn fetch_pool_at(
    client: &reqwest::Client,
    base_url: &str,
    link: &GachaLink,
    pool_type_id: u32,
    language: &str,
) -> Result<Vec<NormalizedRecord>, PoolFetchError> {
    let url = api_url(base_url);
    let body = link.query_request(pool_type_id, language);
    let mut attempt = 0u32;
    loop {
        let result = match send_once(client, &url, &body).await {
            Ok(raw) => interpret_response(raw),
            Err(e) => Err(e),
        };
        match result {
            Ok(records) => return Ok(records),
            Err(e) if e.class.retryable() && attempt < API_MAX_RETRIES => {
                let delay = Duration::from_millis(350 * (1u64 << attempt));
                tokio::time::sleep(delay).await;
                attempt += 1;
            }
            Err(e) => return Err(e),
        }
    }
}

pub async fn fetch_pool(
    client: &reqwest::Client,
    link: &GachaLink,
    region: &str,
    pool_type_id: u32,
    language: &str,
) -> Result<Vec<NormalizedRecord>, PoolFetchError> {
    let base = api_base_for_region(region)
        .ok_or_else(|| PoolFetchError::new(FetchErrorClass::AuthOrScope, "unknown_region"))?;
    fetch_pool_at(client, base, link, pool_type_id, language).await
}

pub fn production_client() -> Result<reqwest::Client, PoolFetchError> {
    build_client(API_TIMEOUT_SECS)
        .map_err(|_| PoolFetchError::new(FetchErrorClass::UpstreamUnavailable, "client_build"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    struct MockServer {
        url: String,
        hits: Arc<AtomicUsize>,
    }

    fn spawn_mock(responses: Vec<(u16, String)>) -> MockServer {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let hits = Arc::new(AtomicUsize::new(0));
        let hits_thread = hits.clone();
        std::thread::spawn(move || {
            for (idx, stream) in listener.incoming().enumerate() {
                let mut stream = match stream {
                    Ok(s) => s,
                    Err(_) => break,
                };
                let mut buf = Vec::new();
                let mut tmp = [0u8; 4096];
                let mut content_length = 0usize;
                loop {
                    let n = match stream.read(&mut tmp) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => n,
                    };
                    buf.extend_from_slice(&tmp[..n]);
                    if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        let head = String::from_utf8_lossy(&buf[..pos]);
                        if content_length == 0 {
                            for line in head.lines() {
                                if let Some(v) =
                                    line.to_ascii_lowercase().strip_prefix("content-length:")
                                {
                                    content_length = v.trim().parse().unwrap_or(0);
                                }
                            }
                        }
                        if buf.len() >= pos + 4 + content_length {
                            break;
                        }
                    }
                }
                hits_thread.fetch_add(1, Ordering::SeqCst);
                let (status, body) = responses
                    .get(idx)
                    .cloned()
                    .unwrap_or_else(|| (500, "{}".to_string()));
                let reason = if status == 200 { "OK" } else { "ERR" };
                let resp = format!(
                    "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes());
                let _ = stream.flush();
                if idx + 1 >= responses.len() {
                    // Keep the listener alive briefly for stray retries.
                    std::thread::sleep(Duration::from_millis(50));
                    break;
                }
            }
        });
        MockServer {
            url: format!("http://{}", addr),
            hits,
        }
    }

    fn test_link() -> GachaLink {
        crate::link::parse_gacha_link(
            "https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?svr_id=srv&player_id=10001&record_id=fakeTokenForTest&resources_id=42",
        )
        .unwrap()
    }

    fn ok_body() -> String {
        r#"{"code":0,"message":"","data":[{"resourceId":1211,"qualityLevel":5,"resourceType":"角色","name":"A","count":1,"time":"2026-01-15 10:00:00"}]}"#.to_string()
    }

    #[tokio::test]
    async fn parses_successful_response() {
        let server = spawn_mock(vec![(200, ok_body())]);
        let client = production_client().unwrap();
        let records = fetch_pool_at(&client, &server.url, &test_link(), 1, "zh-Hans")
            .await
            .unwrap();
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].resource_id, 1211);
        assert_eq!(server.hits.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn code_minus_one_is_expired_and_not_retried() {
        let server = spawn_mock(vec![(
            200,
            r#"{"code":-1,"message":"expired"}"#.to_string(),
        )]);
        let client = production_client().unwrap();
        let err = fetch_pool_at(&client, &server.url, &test_link(), 1, "zh-Hans")
            .await
            .unwrap_err();
        assert_eq!(err.class, FetchErrorClass::LinkExpired);
        assert_eq!(server.hits.load(Ordering::SeqCst), 1);
        // The display must never contain the raw response message or token.
        assert!(!format!("{err:?}").contains("fakeTokenForTest"));
        assert!(!format!("{err:?}").contains("expired"));
    }

    #[tokio::test]
    async fn retries_5xx_and_429_with_bounds() {
        let server = spawn_mock(vec![
            (500, "{}".into()),
            (500, "{}".into()),
            (200, ok_body()),
        ]);
        let client = production_client().unwrap();
        let records = fetch_pool_at(&client, &server.url, &test_link(), 1, "zh-Hans")
            .await
            .unwrap();
        assert_eq!(records.len(), 1);
        assert_eq!(server.hits.load(Ordering::SeqCst), 3);

        let server = spawn_mock(vec![
            (429, "{}".into()),
            (429, "{}".into()),
            (429, "{}".into()),
            (429, "{}".into()),
        ]);
        let err = fetch_pool_at(&client, &server.url, &test_link(), 1, "zh-Hans")
            .await
            .unwrap_err();
        assert_eq!(err.class, FetchErrorClass::RateLimited);
        // 1 initial + 2 retries = 3 requests; extra mock response unused.
        assert_eq!(server.hits.load(Ordering::SeqCst), 3);
    }

    #[tokio::test]
    async fn redirect_is_not_followed_and_counts_as_scope_error() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 2048];
                let _ = stream.read(&mut buf);
                let resp = "HTTP/1.1 302 Found\r\nLocation: http://evil.example/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                let _ = stream.write_all(resp.as_bytes());
            }
        });
        let client = production_client().unwrap();
        let err = fetch_pool_at(
            &client,
            &format!("http://{}", addr),
            &test_link(),
            1,
            "zh-Hans",
        )
        .await
        .unwrap_err();
        assert_eq!(err.class, FetchErrorClass::AuthOrScope);
    }

    #[tokio::test]
    async fn malformed_json_and_invalid_records_are_protocol_changed() {
        let server = spawn_mock(vec![(200, "not json".into())]);
        let client = production_client().unwrap();
        let err = fetch_pool_at(&client, &server.url, &test_link(), 1, "zh-Hans")
            .await
            .unwrap_err();
        assert_eq!(err.class, FetchErrorClass::ProtocolChanged);

        let bad =
            r#"{"code":0,"data":[{"resourceId":1,"qualityLevel":5,"time":"bad"}]}"#.to_string();
        let server = spawn_mock(vec![(200, bad)]);
        let err = fetch_pool_at(&client, &server.url, &test_link(), 1, "zh-Hans")
            .await
            .unwrap_err();
        assert_eq!(err.class, FetchErrorClass::ProtocolChanged);
        assert_eq!(server.hits.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn api_base_has_no_user_controlled_input() {
        assert_eq!(api_base_for_region("cn"), Some(CN_API_BASE));
        assert_eq!(api_base_for_region("global"), Some(GLOBAL_API_BASE));
        assert_eq!(api_base_for_region("evil"), None);
        assert!(api_url(CN_API_BASE).ends_with("/gacha/record/query"));
    }
}
