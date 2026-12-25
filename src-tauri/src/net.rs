//! Minimal outbound HTTP helpers: no redirects, bounded bodies, no debug logging.

use futures::StreamExt;
use std::time::Duration;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NetError {
    Build,
    Request,
    Timeout,
    Status(u16),
    TooLarge,
}

impl std::fmt::Display for NetError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            NetError::Build => write!(f, "http client unavailable"),
            NetError::Request => write!(f, "request failed"),
            NetError::Timeout => write!(f, "request timed out"),
            NetError::Status(code) => write!(f, "http status {code}"),
            NetError::TooLarge => write!(f, "response too large"),
        }
    }
}

pub fn build_client(timeout_secs: u64) -> Result<reqwest::Client, NetError> {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(timeout_secs))
        .connect_timeout(Duration::from_secs(8))
        .user_agent(format!(
            "wuwa-gacha-assistant-pro/{}",
            crate::constants::APP_VERSION
        ))
        .build()
        .map_err(|_| NetError::Build)
}

/// Downloads a GET body with a hard size limit, refusing redirects and non-200 statuses.
pub async fn get_limited(
    client: &reqwest::Client,
    url: &str,
    max_bytes: usize,
) -> Result<Vec<u8>, NetError> {
    let resp = client.get(url).send().await.map_err(|e| {
        if e.is_timeout() {
            NetError::Timeout
        } else {
            NetError::Request
        }
    })?;
    if resp.status().as_u16() != 200 {
        return Err(NetError::Status(resp.status().as_u16()));
    }
    if let Some(len) = resp.content_length() {
        if len as usize > max_bytes {
            return Err(NetError::TooLarge);
        }
    }
    let mut out = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| NetError::Request)?;
        if out.len() + chunk.len() > max_bytes {
            return Err(NetError::TooLarge);
        }
        out.extend_from_slice(&chunk);
    }
    Ok(out)
}
