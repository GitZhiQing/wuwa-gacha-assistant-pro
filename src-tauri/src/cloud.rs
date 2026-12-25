//! Isolated cloud WebView window: exact navigation whitelist, no Tauri IPC capability,
//! bounded static assist script, sentinel-channel capture and per-session profile cleanup.

use crate::constants::{CAPTURE_SENTINEL_HOST, CLOUD_ALLOWED_HOSTS, CLOUD_ENTRY_URL};
use crate::diag::now_utc_rfc3339;
use crate::link::{parse_gacha_link, GachaLink};
use crate::state::AppState;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use url::Url;

#[derive(Debug)]
pub enum CloudNav {
    Allow,
    Capture(GachaLink),
    Blocked,
}

pub fn is_allowed_cloud_host(host: &str) -> bool {
    CLOUD_ALLOWED_HOSTS.contains(&host)
}

/// Accepts only https, no userinfo, default port, and an exact code-maintained host.
pub fn is_allowed_cloud_navigation(url: &Url) -> bool {
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    if url.port().is_some() {
        return false;
    }
    url.host_str().is_some_and(is_allowed_cloud_host)
}

pub fn classify_navigation(url: &Url) -> CloudNav {
    if url.scheme() == "https" && url.host_str() == Some(CAPTURE_SENTINEL_HOST) {
        if let Some((_, raw)) = url.query_pairs().find(|(k, _)| k == "u") {
            if let Ok(link) = parse_gacha_link(&raw) {
                return CloudNav::Capture(link);
            }
        }
        return CloudNav::Blocked;
    }
    if is_allowed_cloud_navigation(url) {
        CloudNav::Allow
    } else {
        CloudNav::Blocked
    }
}

/// Static, auditable script injected into the cloud window's main frame only.
/// It may only: report official record URLs to Rust, observe iframe `src`, and click the
/// two navigation labels ("工具" then "唤取记录"). It never reads inputs, cookies,
/// storage or account text.
pub fn cloud_init_script(auto_assist: bool) -> String {
    let hosts = serde_json::to_string(CLOUD_ALLOWED_HOSTS).unwrap_or_else(|_| "[]".to_string());
    let template = r#"(function () {
  'use strict';
  if (window.top !== window) return;
  var HOSTS = __HOSTS__;
  if (location.protocol !== 'https:' || HOSTS.indexOf(location.hostname) < 0) return;
  var SENTINEL = 'https://__SENTINEL__/?u=';
  var sent = false;
  function send(raw) {
    if (sent) return;
    if (typeof raw !== 'string' || !/^https:\/\//i.test(raw)) return;
    if (raw.indexOf('/aki/gacha/index.html') < 0) return;
    sent = true;
    location.href = SENTINEL + encodeURIComponent(raw);
  }
  function checkSrc(src) {
    if (typeof src === 'string' && src.indexOf('/aki/gacha/index.html') >= 0 && src.indexOf('#/record') >= 0) {
      send(src);
      return true;
    }
    return false;
  }
  function scanFrames() {
    var frames = document.querySelectorAll('iframe');
    for (var i = 0; i < frames.length; i++) {
      var s = frames[i].getAttribute('src') || frames[i].src || '';
      if (checkSrc(s)) return true;
    }
    return false;
  }
  window.open = function (u) {
    var s = '';
    try { s = String(u || ''); } catch (e) { return null; }
    if (checkSrc(s)) return null;
    try {
      var p = new URL(s, location.href);
      if (p.protocol === 'https:' && HOSTS.indexOf(p.hostname) >= 0) { location.href = p.href; }
    } catch (e) {}
    return null;
  };
  try {
    new MutationObserver(function () { scanFrames(); }).observe(document.documentElement, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['src']
    });
  } catch (e) {}
  document.addEventListener('load', function (e) {
    var t = e.target;
    if (t && t.tagName === 'IFRAME') checkSrc(t.getAttribute('src') || t.src || '');
  }, true);
  scanFrames();
  if (!__AUTO__) return;
  var ticks = 0;
  var clickedTools = false;
  var clickedRecord = false;
  function norm(s) { return (s || '').replace(/\s+/g, ''); }
  function findClickable(label, exact) {
    var all = document.querySelectorAll('button, a, [role="button"], li, span, div');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.children && el.children.length > 6) continue;
      if (el.querySelector && el.querySelector('input,textarea,[contenteditable]')) continue;
      var t = norm(el.textContent);
      if (!t || t.length > 10) continue;
      if (exact ? t === label : t.indexOf(label) >= 0) return el;
    }
    return null;
  }
  var timer = setInterval(function () {
    if (sent) { clearInterval(timer); return; }
    ticks++;
    if (ticks > 24) { clearInterval(timer); return; }
    if (!clickedTools) {
      var tool = findClickable('工具', true);
      if (tool) { clickedTools = true; tool.click(); }
      return;
    }
    if (!clickedRecord) {
      var rec = findClickable('唤取记录', false);
      if (rec) { clickedRecord = true; rec.click(); clearInterval(timer); }
    }
  }, 1000);
})();"#;
    template
        .replace("__HOSTS__", &hosts)
        .replace("__SENTINEL__", CAPTURE_SENTINEL_HOST)
        .replace("__AUTO__", if auto_assist { "true" } else { "false" })
}

fn cloud_profiles_dir(data_dir: &std::path::Path) -> PathBuf {
    data_dir.join("cloud").join("profiles")
}

/// Removes stale per-session profiles left by an unclean shutdown.
pub fn cleanup_stale_profiles(data_dir: &std::path::Path) {
    let dir = cloud_profiles_dir(data_dir);
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for e in entries.flatten() {
            let _ = std::fs::remove_dir_all(e.path());
        }
    }
}

pub fn close_cloud_window(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<Arc<AppState>>().inner().clone();
    let label = state.cloud.lock().label.clone();
    if let Some(label) = label {
        if let Some(window) = app.get_webview_window(&label) {
            let _ = window.close();
        }
    }
    Ok(())
}

fn handle_navigation(app: &AppHandle, label: &str, url: &Url) -> bool {
    match classify_navigation(url) {
        CloudNav::Allow => {
            let host = url.host_str().unwrap_or("").to_string();
            if let Some(state) = app.try_state::<Arc<AppState>>() {
                let state = state.inner().clone();
                let mut cloud = state.cloud.lock();
                if cloud.label.as_deref() == Some(label) {
                    cloud.host = Some(host.clone());
                }
            }
            if let Some(window) = app.get_webview_window(label) {
                let _ = window.set_title(&format!("云鸣潮 · {host}"));
            }
            let _ = app.emit(
                "cloud://host",
                serde_json::json!({"label": label, "host": host}),
            );
            true
        }
        CloudNav::Capture(link) => {
            if let Some(state) = app.try_state::<Arc<AppState>>() {
                let state = state.inner().clone();
                {
                    let mut cloud = state.cloud.lock();
                    if cloud.label.as_deref() == Some(label) {
                        cloud.captured = true;
                    }
                }
                let outcome = state.ingest_link(link.clone(), "cloud", None);
                let summary = state.pending_summary_for_link(&link);
                let _ = app.emit("gacha://link-captured", &summary);
                let _ = app.emit("cloud://captured", &summary);
                if let Some(account_id) = outcome.account_id {
                    if state.settings.read().auto_sync_on_capture {
                        let state2 = state.clone();
                        let app2 = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = state2
                                .execute_sync(app2, account_id, "cloud".to_string())
                                .await;
                        });
                    }
                }
            }
            if let Some(window) = app.get_webview_window(label) {
                let _ = window.close();
            }
            false
        }
        CloudNav::Blocked => {
            let host = url.host_str().unwrap_or("").to_string();
            let _ = app.emit(
                "cloud://blocked",
                serde_json::json!({"label": label, "host": host}),
            );
            false
        }
    }
}

/// Opens a fresh isolated cloud WebView session. The caller must have shown the session
/// mutex/cleanup notice and received explicit user confirmation before invoking.
pub fn open_cloud_window(app: &AppHandle, auto_assist: bool) -> Result<(), String> {
    let state = app.state::<Arc<AppState>>().inner().clone();
    {
        let cloud = state.cloud.lock();
        if let Some(label) = &cloud.label {
            if app.get_webview_window(label).is_some() {
                return Err("cloud_already_open".into());
            }
        }
    }
    let label = format!("cloud-{}", &uuid::Uuid::new_v4().to_string()[..8]);
    let profile_dir = cloud_profiles_dir(&state.data_dir).join(&label);
    std::fs::create_dir_all(&profile_dir).map_err(|_| "cloud_profile_failed".to_string())?;
    let entry = Url::parse(CLOUD_ENTRY_URL).map_err(|_| "cloud_entry_invalid".to_string())?;
    let initial_host = entry.host_str().unwrap_or("cloud").to_string();

    {
        let mut cloud = state.cloud.lock();
        *cloud = crate::state::CloudSessionState {
            label: Some(label.clone()),
            profile_dir: Some(profile_dir.clone()),
            host: Some(initial_host.clone()),
            captured: false,
            opened_at: Some(now_utc_rfc3339()),
        };
    }

    let app_nav = app.clone();
    let label_nav = label.clone();
    let app_event = app.clone();
    let label_event = label.clone();
    let profile_event = profile_dir.clone();

    let window_res = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(entry))
        .title(format!("云鸣潮 · {initial_host}"))
        .inner_size(1120.0, 780.0)
        .min_inner_size(900.0, 640.0)
        .data_directory(profile_dir.clone())
        .devtools(false)
        .initialization_script(cloud_init_script(auto_assist))
        .on_navigation(move |url| handle_navigation(&app_nav, &label_nav, url))
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .build();

    match window_res {
        Ok(window) => {
            window.on_window_event(move |event| {
                if let tauri::WindowEvent::Destroyed = event {
                    if let Some(state) = app_event.try_state::<Arc<AppState>>() {
                        let state = state.inner().clone();
                        let mut cloud = state.cloud.lock();
                        if cloud.label.as_deref() == Some(label_event.as_str()) {
                            *cloud = crate::state::CloudSessionState::default();
                        }
                    }
                    let _ =
                        app_event.emit("cloud://closed", serde_json::json!({"label": label_event}));
                    let profile = profile_event.clone();
                    std::thread::spawn(move || {
                        for _ in 0..25 {
                            if !profile.exists() || std::fs::remove_dir_all(&profile).is_ok() {
                                break;
                            }
                            std::thread::sleep(Duration::from_millis(160));
                        }
                    });
                }
            });
            // Manual fallback hint after the bounded auto-assist window has elapsed.
            let app_timer = app.clone();
            let label_timer = label.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(22)).await;
                if let Some(state) = app_timer.try_state::<Arc<AppState>>() {
                    let cloud = state.cloud.lock();
                    if cloud.label.as_deref() == Some(label_timer.as_str()) && !cloud.captured {
                        let _ = app_timer.emit(
                            "cloud://manual-needed",
                            serde_json::json!({"label": label_timer}),
                        );
                    }
                }
            });
            let _ = app.emit(
                "cloud://opened",
                serde_json::json!({"label": label, "host": initial_host}),
            );
            Ok(())
        }
        Err(_) => {
            *state.cloud.lock() = crate::state::CloudSessionState::default();
            let _ = std::fs::remove_dir_all(&profile_dir);
            Err("cloud_window_failed".into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn allows_only_exact_https_official_cloud_hosts() {
        assert!(is_allowed_cloud_navigation(&u(
            "https://cloud.wutheringwaves.com/login?x=1"
        )));
        assert!(is_allowed_cloud_navigation(&u("https://mc.kurogames.com/")));
        for bad in [
            "http://cloud.wutheringwaves.com/",
            "https://cloud.wutheringwaves.com.evil.example/",
            "https://cloud.wutheringwaves.com@evil.example/",
            "https://user:pass@cloud.wutheringwaves.com/",
            "https://cloud.wutheringwaves.com:8443/",
            "https://evil.example/",
            "javascript:alert(1)",
            "file:///C:/Windows/win.ini",
        ] {
            assert!(!is_allowed_cloud_navigation(&u(bad)), "{bad}");
        }
    }

    #[test]
    fn sentinel_captures_only_valid_official_links() {
        let raw = "https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?svr_id=srv&player_id=10001&record_id=fakeCloudToken&resources_id=42";
        let encoded: String = raw
            .bytes()
            .map(|b| match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                    (b as char).to_string()
                }
                _ => format!("%{b:02X}"),
            })
            .collect();
        let sentinel = format!("https://{CAPTURE_SENTINEL_HOST}/?u={encoded}");
        match classify_navigation(&u(&sentinel)) {
            CloudNav::Capture(link) => assert_eq!(link.expose_record_id(), "fakeCloudToken"),
            other => panic!("expected capture, got {other:?}"),
        }
        let evil = "https://aki-gm-resources.aki-game.com.evil.example/aki/gacha/index.html#/record?svr_id=a&player_id=b&record_id=c&resources_id=d";
        let evil_encoded: String = evil.bytes().map(|b| format!("%{b:02X}")).collect();
        assert!(matches!(
            classify_navigation(&u(&format!(
                "https://{CAPTURE_SENTINEL_HOST}/?u={evil_encoded}"
            ))),
            CloudNav::Blocked
        ));
        assert!(matches!(
            classify_navigation(&u(&format!("https://{CAPTURE_SENTINEL_HOST}/"))),
            CloudNav::Blocked
        ));
    }

    #[test]
    fn script_is_limited_and_has_no_forbidden_capabilities() {
        let script = cloud_init_script(true);
        for forbidden in [
            ".value",
            "localStorage",
            "sessionStorage",
            "document.cookie",
            "eval(",
            "XMLHttpRequest",
            "fetch(",
            "passport",
            "通行证",
            "验证码",
            "__TAURI",
        ] {
            assert!(
                !script.contains(forbidden),
                "script must not contain {forbidden}"
            );
        }
        assert!(script.contains("findClickable('工具'"));
        assert!(script.contains("唤取记录"));
        assert!(script.contains("MutationObserver"));
        let no_assist = cloud_init_script(false);
        assert!(no_assist.contains("if (!false) return;"));
    }
}
