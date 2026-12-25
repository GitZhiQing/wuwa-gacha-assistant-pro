//! Local Client.log discovery, bounded tail reading, multi-candidate decoding,
//! extraction and debounced watching. The log is never modified or locked, and
//! decoded plaintext is kept only in memory for the duration of a scan.

use crate::constants::{LOG_TAIL_DEFAULT_BYTES, LOG_TAIL_MAX_BYTES};
use crate::link::{parse_gacha_link, GachaLink};
use chrono::NaiveDateTime;
use notify::{RecursiveMode, Watcher};
use regex::Regex;
use std::collections::HashSet;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

/// Applies the documented parity-XOR scheme A to a byte buffer (stateless per byte).
pub fn decode_parity(input: &[u8], skip_header: usize) -> Vec<u8> {
    input
        .iter()
        .skip(skip_header)
        .map(|&b| if b % 2 == 1 { b ^ 0xA5 } else { b ^ 0xEF })
        .collect()
}

pub fn decode_xor55(input: &[u8]) -> Vec<u8> {
    input.iter().map(|&b| b ^ 0x55).collect()
}

/// All decoding candidates required by DESIGN §5.1: plain UTF-8, parity with and
/// without a 3-byte header, and legacy XOR 0x55.
pub fn decode_candidates(input: &[u8]) -> Vec<(&'static str, Vec<u8>)> {
    let mut out = Vec::with_capacity(4);
    out.push(("plain", input.to_vec()));
    out.push(("parity", decode_parity(input, 0)));
    if input.len() > 3 {
        out.push(("parity_header3", decode_parity(input, 3)));
    }
    out.push(("xor55", decode_xor55(input)));
    out
}

#[derive(Clone)]
pub struct ExtractedLink {
    pub link: GachaLink,
    pub timestamp: Option<NaiveDateTime>,
    pub position: usize,
}

const ANCHOR_PATTERNS: &[&str] = &[
    "aki/gacha/index.html",
    "aki%2Fgacha%2Findex.html",
    "aki%2fgacha%2findex.html",
    "aki\\/gacha\\/index.html",
];

fn timestamp_regex() -> &'static Regex {
    static RE: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"\[?(\d{4})[.\-/](\d{2})[.\-/](\d{2})[- T](\d{2})[.:](\d{2})[.:](\d{2})(?::(\d{3}))?\]?",
        )
        .expect("timestamp regex")
    })
}

fn parse_timestamp_prefix(prefix: &str) -> Option<NaiveDateTime> {
    let caps = timestamp_regex().captures(prefix)?;
    let num = |i: usize| caps.get(i).and_then(|m| m.as_str().parse::<u32>().ok());
    let (y, mo, d, h, mi, s) = (num(1)?, num(2)?, num(3)?, num(4)?, num(5)?, num(6)?);
    let ms = caps
        .get(7)
        .and_then(|m| m.as_str().parse::<u32>().ok())
        .unwrap_or(0);
    NaiveDateTime::parse_from_str(
        &format!("{y:04}-{mo:02}-{d:02} {h:02}:{mi:02}:{s:02}"),
        "%Y-%m-%d %H:%M:%S",
    )
    .ok()
    .map(|dt| dt + chrono::Duration::milliseconds(ms as i64))
}

fn is_url_end(c: char) -> bool {
    c.is_whitespace()
        || matches!(
            c,
            '"' | '\'' | '<' | '>' | '{' | '}' | '[' | ']' | '(' | ')' | ','
        )
        || c == '\u{3000}'
}

fn normal_anchor_start(line: &str, anchor_idx: usize, pattern: &str) -> Option<usize> {
    let lower = line[..anchor_idx].to_ascii_lowercase();
    let schemes: &[&str] = if pattern.contains('%') {
        &["https%3a%2f%2f"]
    } else if pattern.contains("\\/") {
        &["https:\\/\\/"]
    } else {
        &["https://"]
    };
    let pos = schemes.iter().filter_map(|s| lower.rfind(s)).max()?;
    // Only a short, plausible prefix may separate scheme from anchor.
    if anchor_idx - pos > 300 {
        return None;
    }
    // Preserve original casing from the source line for the scheme portion.
    Some(pos)
}

fn scan_line_anchors(
    line: &str,
    base_pos: usize,
    timestamp: Option<NaiveDateTime>,
) -> Vec<ExtractedLink> {
    let mut out = Vec::new();
    for pattern in ANCHOR_PATTERNS {
        let mut search_from = 0usize;
        while let Some(rel) = line[search_from..].find(pattern) {
            let anchor_idx = search_from + rel;
            search_from = anchor_idx + pattern.len();
            let Some(start) = normal_anchor_start(line, anchor_idx, pattern) else {
                continue;
            };
            let rest = &line[start..];
            let mut end = rest.len();
            let mut prev_backslash = false;
            for (i, ch) in rest.char_indices() {
                if i == 0 {
                    continue;
                }
                if prev_backslash && ch == '"' {
                    // JSON escaped closing quote: the trailing backslash is not URL data.
                    end = i.saturating_sub(1);
                    break;
                }
                prev_backslash = ch == '\\';
                if is_url_end(ch) {
                    end = i;
                    break;
                }
            }
            let candidate = rest[..end].trim_end_matches('\\').trim();
            if candidate.len() > crate::constants::MAX_URL_BYTES + 16 {
                continue;
            }
            if let Ok(link) = parse_gacha_link(candidate) {
                out.push(ExtractedLink {
                    link,
                    timestamp,
                    position: base_pos + start,
                });
            }
        }
    }
    out
}

fn line_start_offset(text: &str, line_idx: usize) -> usize {
    text[..line_idx].rfind('\n').map(|p| p + 1).unwrap_or(0)
}

fn extract_url_from_sdk_json(line: &str) -> Option<String> {
    let start = line.find('{')?;
    let end = line.rfind('}')?;
    if end <= start {
        return None;
    }
    let value: serde_json::Value = serde_json::from_str(&line[start..=end]).ok()?;
    value
        .get("url")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
}

/// Extracts every valid official record link from decoded text.
pub fn extract_links_from_text(text: &str) -> Vec<ExtractedLink> {
    let mut out = Vec::new();
    let mut cursor = 0usize;
    for line in text.split('\n') {
        let base_pos = line_start_offset(text, cursor);
        cursor += line.len() + 1;
        let prefix_len = line.len().min(120);
        let prefix_len = (0..=prefix_len)
            .rev()
            .find(|&i| line.is_char_boundary(i))
            .unwrap_or(0);
        let timestamp = parse_timestamp_prefix(&line[..prefix_len]);

        let mut found_json = false;
        if line.contains("OpenWebView") && line.contains("sdkJson") {
            if let Some(url) = extract_url_from_sdk_json(line) {
                if let Ok(link) = parse_gacha_link(&url) {
                    out.push(ExtractedLink {
                        link,
                        timestamp,
                        position: base_pos,
                    });
                    found_json = true;
                }
            }
        }
        // Fallback (and supplementary) bounded anchor scan. This is only candidate
        // location; the URL parser performs all trust checks.
        if !found_json || line.contains("aki/gacha/index.html") || line.contains("aki%2F") {
            out.extend(scan_line_anchors(line, base_pos, timestamp));
        }
    }
    out
}

/// Picks the newest valid link: timestamp first, then position nearer the end of file.
pub fn latest_from_text(text: &str) -> Option<GachaLink> {
    let mut best: Option<ExtractedLink> = None;
    for item in extract_links_from_text(text) {
        let replace = match &best {
            None => true,
            Some(cur) => match (cur.timestamp, item.timestamp) {
                (Some(a), Some(b)) => (b, item.position) >= (a, cur.position),
                (None, Some(_)) => true,
                (Some(_), None) => false,
                (None, None) => item.position >= cur.position,
            },
        };
        if replace {
            best = Some(item);
        }
    }
    best.map(|b| b.link)
}

/// Bounded read from the tail of a log file. The file is opened read-only and never locked
/// against writers or rotation.
pub fn read_tail(path: &Path, max_bytes: usize) -> std::io::Result<Vec<u8>> {
    let mut file = File::open(path)?;
    let len = file.metadata()?.len();
    let start = len.saturating_sub(max_bytes as u64);
    if start > 0 {
        file.seek(SeekFrom::Start(start))?;
    }
    let mut buf = Vec::with_capacity((len - start).min(max_bytes as u64) as usize);
    let mut handle = file.take(max_bytes as u64);
    handle.read_to_end(&mut buf)?;
    Ok(buf)
}

fn scan_bytes(bytes: &[u8]) -> Option<GachaLink> {
    let mut best: Option<ExtractedLink> = None;
    for (_name, decoded) in decode_candidates(bytes) {
        let text = String::from_utf8_lossy(&decoded);
        for item in extract_links_from_text(&text) {
            let replace = match &best {
                None => true,
                Some(cur) => match (cur.timestamp, item.timestamp) {
                    (Some(a), Some(b)) => (b, item.position) >= (a, cur.position),
                    (None, Some(_)) => true,
                    (Some(_), None) => false,
                    (None, None) => item.position >= cur.position,
                },
            };
            if replace {
                best = Some(item);
            }
        }
    }
    best.map(|b| b.link)
}

/// Scans from a bounded tail first, then expands once up to the configured maximum.
pub fn scan_log_file(path: &Path) -> std::io::Result<Option<GachaLink>> {
    let size = std::fs::metadata(path)?.len();
    let first_limit = (size as usize).min(LOG_TAIL_DEFAULT_BYTES);
    let tail = read_tail(path, first_limit.max(1))?;
    if let Some(link) = scan_bytes(&tail) {
        return Ok(Some(link));
    }
    if (size as usize) > first_limit && LOG_TAIL_MAX_BYTES > first_limit {
        let bigger = read_tail(path, LOG_TAIL_MAX_BYTES)?;
        return Ok(scan_bytes(&bigger));
    }
    Ok(None)
}

/// Scans raw bytes directly (used by tests and the log decoder).
pub fn scan_log_bytes(bytes: &[u8]) -> Option<GachaLink> {
    scan_bytes(bytes)
}

/// Converts a user-picked file or game directory into a concrete Client.log candidate.
pub fn resolve_log_candidate(path: &Path) -> Option<PathBuf> {
    if path.is_file() {
        return Some(path.to_path_buf());
    }
    if path.is_dir() {
        for rel in [
            "Client/Saved/Logs/Client.log",
            "Saved/Logs/Client.log",
            "Wuthering Waves Game/Client/Saved/Logs/Client.log",
            "Wuthering Waves/Client/Saved/Logs/Client.log",
        ] {
            let p = path.join(rel);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

/// Best-effort discovery from running game processes and common install roots.
pub fn discover_log_paths() -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = Vec::new();
    let mut seen = HashSet::new();
    let mut push_if_file = |p: PathBuf| {
        if p.is_file() && seen.insert(p.clone()) {
            found.push(p);
        }
    };

    let mut sys = sysinfo::System::new_all();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    for proc_ in sys.processes().values() {
        if let Some(exe) = proc_.exe() {
            let name = exe.file_name().and_then(|s| s.to_str()).unwrap_or("");
            if name.to_ascii_lowercase().contains("client-win64-shipping")
                || name.to_ascii_lowercase().contains("wuthering")
            {
                for anc in exe.ancestors().take(8) {
                    push_if_file(anc.join("Client/Saved/Logs/Client.log"));
                    push_if_file(anc.join("Saved/Logs/Client.log"));
                }
            }
        }
    }

    let mut roots: Vec<PathBuf> = Vec::new();
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        roots.push(PathBuf::from(local).join("Wuthering Waves"));
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        roots.push(PathBuf::from(profile).join("Wuthering Waves"));
    }
    for drive in ["C", "D", "E", "F"] {
        roots.push(PathBuf::from(format!("{drive}:/Wuthering Waves Game")));
        roots.push(PathBuf::from(format!(
            "{drive}:/Wuthering Waves/Wuthering Waves Game"
        )));
        roots.push(PathBuf::from(format!("{drive}:/Wuthering Waves")));
    }
    for root in roots {
        push_if_file(root.join("Client/Saved/Logs/Client.log"));
        push_if_file(root.join("Wuthering Waves Game/Client/Saved/Logs/Client.log"));
    }
    found
}

/// Chooses the most recently modified existing candidate and scans it.
pub fn pick_and_scan(paths: &[PathBuf]) -> Option<(PathBuf, GachaLink)> {
    let mut metas: Vec<(PathBuf, std::time::SystemTime)> = paths
        .iter()
        .filter(|p| p.is_file())
        .filter_map(|p| {
            p.metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .map(|t| (p.clone(), t))
        })
        .collect();
    metas.sort_by_key(|item| std::cmp::Reverse(item.1));
    for (p, _) in metas {
        if let Ok(Some(link)) = scan_log_file(&p) {
            return Some((p, link));
        }
    }
    None
}

pub enum LogSignal {
    Captured { path: PathBuf, link: GachaLink },
}

pub struct LogWatcherHandle {
    stop: Arc<AtomicBool>,
    join: Option<JoinHandle<()>>,
}

impl Drop for LogWatcherHandle {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(j) = self.join.take() {
            let _ = j.join();
        }
    }
}

/// Watches parent directories of candidate logs and rescans after a debounce. The loop
/// reopens files on every scan, so truncation/rotation never leaves a stale handle.
pub fn start_log_watcher(
    paths: Vec<PathBuf>,
    tx: tokio::sync::mpsc::UnboundedSender<LogSignal>,
) -> Option<LogWatcherHandle> {
    let dirs: Vec<PathBuf> = paths
        .iter()
        .filter_map(|p| p.parent().map(|d| d.to_path_buf()))
        .filter(|d| d.is_dir())
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    if dirs.is_empty() {
        return None;
    }
    let stop = Arc::new(AtomicBool::new(false));
    let stop_thread = stop.clone();
    let paths_thread = paths.clone();
    let join = thread::spawn(move || {
        let (evt_tx, evt_rx) = mpsc::channel();
        let mut watcher = match notify::recommended_watcher(move |res| {
            if let Ok(ev) = res {
                let _ = evt_tx.send(ev);
            }
        }) {
            Ok(w) => w,
            Err(_) => return,
        };
        for d in &dirs {
            if watcher.watch(d, RecursiveMode::NonRecursive).is_err() {
                // Directory may disappear during rotation; next restart re-adds it.
            }
        }
        let mut pending_until: Option<Instant> = None;
        let debounce = Duration::from_millis(350);
        while !stop_thread.load(Ordering::SeqCst) {
            let timeout = match pending_until {
                Some(deadline) => deadline.saturating_duration_since(Instant::now()),
                None => Duration::from_millis(300),
            };
            match evt_rx.recv_timeout(timeout.max(Duration::from_millis(1))) {
                Ok(_ev) => {
                    pending_until = Some(Instant::now() + debounce);
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if pending_until.is_some_and(|d| Instant::now() >= d) {
                        pending_until = None;
                        if let Some((path, link)) = pick_and_scan(&paths_thread) {
                            if tx.send(LogSignal::Captured { path, link }).is_err() {
                                break;
                            }
                        }
                    }
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
    });
    Some(LogWatcherHandle {
        stop,
        join: Some(join),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOKEN: &str = "fakeTokenA1B2C3D4E5F6";

    fn url(token: &str) -> String {
        format!(
            "https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?svr_id=srv1&player_id=100012345&lang=zh-Hans&gacha_type=1&record_id={token}&resources_id=42"
        )
    }

    fn encode_parity(plain: &[u8]) -> Vec<u8> {
        plain
            .iter()
            .map(|&b| if b % 2 == 0 { b ^ 0xA5 } else { b ^ 0xEF })
            .collect()
    }

    fn encode_xor55(plain: &[u8]) -> Vec<u8> {
        plain.iter().map(|&b| b ^ 0x55).collect()
    }

    fn log_line(ts: &str, token: &str) -> String {
        format!(
            "[{ts}] OpenWebView sdkJson={{\"url\":\"{}\",\"other\":1}}\n",
            url(token).replace('&', "\\u0026")
        )
    }

    #[test]
    fn decodes_plain_text_log_with_escaped_json() {
        let text = log_line("2026.01.15-10.00.00:000", TOKEN);
        let link = latest_from_text(&text).unwrap();
        assert_eq!(link.expose_record_id(), TOKEN);
        assert_eq!(link.resources_id, "42");
    }

    #[test]
    fn decodes_parity_with_and_without_three_byte_header() {
        let text = log_line("2026.01.15-10.00.00:000", TOKEN);
        let encoded = encode_parity(text.as_bytes());
        let link = scan_log_bytes(&encoded).unwrap();
        assert_eq!(link.expose_record_id(), TOKEN);

        let mut with_header = vec![0x00, 0x7F, 0x01];
        with_header.extend_from_slice(&encoded);
        let link = scan_log_bytes(&with_header).unwrap();
        assert_eq!(link.expose_record_id(), TOKEN);
    }

    #[test]
    fn decodes_legacy_xor55() {
        let text = log_line("2026.01.15-10.00.00:000", TOKEN);
        let encoded = encode_xor55(text.as_bytes());
        assert_eq!(scan_log_bytes(&encoded).unwrap().expose_record_id(), TOKEN);
    }

    #[test]
    fn picks_latest_timestamp_and_latest_without_timestamp() {
        let a = log_line("2026.01.15-10.00.00:000", "tokenOld");
        let b = log_line("2026.01.16-10.00.00:000", "tokenNew");
        assert_eq!(
            latest_from_text(&format!("{a}{b}"))
                .unwrap()
                .expose_record_id(),
            "tokenNew"
        );
        assert_eq!(
            latest_from_text(&format!("{b}{a}"))
                .unwrap()
                .expose_record_id(),
            "tokenNew"
        );

        // No timestamps: the occurrence nearer the end wins.
        let line_a = format!("OpenWebView url={}\n", url("tokenOldNoTs"));
        let line_b = format!("OpenWebView url={}\n", url("tokenNewNoTs"));
        assert_eq!(
            latest_from_text(&format!("{line_a}{line_b}"))
                .unwrap()
                .expose_record_id(),
            "tokenNewNoTs"
        );
    }

    #[test]
    fn ignores_notice_links_spoofed_hosts_and_missing_params() {
        let notice = "[2026.01.15-10.00.00:000] OpenWebView sdkJson={\"url\":\"https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/notice?record_id=x\"}\n";
        let spoof = format!(
            "[2026.01.16-10.00.00:000] OpenWebView url=https://aki-gm-resources.aki-game.com.evil.example/aki/gacha/index.html#/record?svr_id=a&player_id=b&record_id={TOKEN}&resources_id=1\n"
        );
        let missing = "[2026.01.16-10.00.00:000] OpenWebView url=https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?svr_id=a&player_id=b\n";
        assert!(latest_from_text(&format!("{notice}{spoof}{missing}")).is_none());
    }

    #[test]
    fn extracts_after_invalid_utf8_and_from_truncated_line() {
        let mut bytes = vec![0xFF, 0xFE, 0x80];
        bytes.extend_from_slice(log_line("2026.01.15-10.00.00:000", TOKEN).as_bytes());
        let link = scan_log_bytes(&bytes).unwrap();
        assert_eq!(link.expose_record_id(), TOKEN);

        let truncated = format!(
            "[2026.01.15-10.00.00:000] OpenWebView url=https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?svr_id=a&player_id=b&record_id={TOKEN}&resources_id=1"
        );
        assert_eq!(
            latest_from_text(&truncated).unwrap().expose_record_id(),
            TOKEN
        );
    }

    #[test]
    fn extracts_percent_encoded_url_from_fallback_anchor() {
        let full = url(TOKEN);
        let mut encoded = String::new();
        for b in full.bytes() {
            match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                    encoded.push(b as char)
                }
                _ => encoded.push_str(&format!("%{b:02X}")),
            }
        }
        let line = format!("2026-01-15 10:00:00 something {encoded}\n");
        let link = latest_from_text(&line).unwrap();
        assert_eq!(link.expose_record_id(), TOKEN);
    }

    #[test]
    fn plain_text_decoder_does_not_mutate_source_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Client.log");
        let content = log_line("2026.01.15-10.00.00:000", TOKEN);
        std::fs::write(&path, &content).unwrap();
        let link = scan_log_file(&path).unwrap().unwrap();
        assert_eq!(link.expose_record_id(), TOKEN);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), content);
    }

    #[test]
    fn resolve_user_directory_to_log_candidate() {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("Client/Saved/Logs/Client.log");
        std::fs::create_dir_all(log.parent().unwrap()).unwrap();
        std::fs::write(&log, b"x").unwrap();
        assert_eq!(resolve_log_candidate(dir.path()).unwrap(), log);
    }
}
