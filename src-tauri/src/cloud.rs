//! Isolated cloud WebView window: exact navigation whitelist, no Tauri IPC capability,
//! bounded static assist script, sentinel-channel capture and per-session profile cleanup.

use crate::constants::{CAPTURE_SENTINEL_HOST, CLOUD_ALLOWED_HOSTS, CLOUD_ENTRY_URL};
use crate::diag::now_utc_rfc3339;
use crate::link::{parse_gacha_link, GachaLink};
use crate::state::AppState;
use std::path::PathBuf;
use std::sync::{mpsc, Arc};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use url::Url;

#[derive(Debug)]
pub enum CloudNav {
    Allow,
    Capture(GachaLink),
    Blocked,
    /// WebView2's internal initial blank document; safe to load without touching session state.
    Internal,
}

#[derive(Debug)]
enum CloudNavEvent {
    Allowed { host: String },
    Capture(GachaLink),
    Blocked { host: String },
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
    if url.scheme() == "about" && url.path() == "blank" {
        return CloudNav::Internal;
    }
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

fn clear_cloud_session_if(state: &AppState, label: &str) -> bool {
    let mut cloud = state.cloud.lock();
    if cloud.label.as_deref() == Some(label) {
        *cloud = crate::state::CloudSessionState::default();
        true
    } else {
        false
    }
}

fn session_is_active(state: &AppState, label: &str) -> bool {
    state.cloud.lock().label.as_deref() == Some(label)
}

pub fn close_cloud_window(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<Arc<AppState>>().inner().clone();
    let label = state.cloud.lock().label.clone();
    let Some(label) = label else {
        return Ok(());
    };
    if let Some(window) = app.get_webview_window(&label) {
        if window.close().is_ok() {
            return Ok(());
        }
        return window
            .destroy()
            .map_err(|_| "cloud_close_failed".to_string());
    }
    if clear_cloud_session_if(&state, &label) {
        let _ = app.emit("cloud://closed", serde_json::json!({"label": label}));
    }
    Ok(())
}

/// Runs inside the WebView2 navigation callback, so it must stay non-blocking and
/// must not call Tauri window/event APIs or take state locks.
fn dispatch_navigation(tx: &mpsc::Sender<CloudNavEvent>, url: &Url) -> bool {
    match classify_navigation(url) {
        CloudNav::Allow => {
            let _ = tx.send(CloudNavEvent::Allowed {
                host: url.host_str().unwrap_or("").to_string(),
            });
            true
        }
        CloudNav::Capture(link) => {
            let _ = tx.send(CloudNavEvent::Capture(link));
            false
        }
        CloudNav::Blocked => {
            let _ = tx.send(CloudNavEvent::Blocked {
                host: url.host_str().unwrap_or("").to_string(),
            });
            false
        }
        CloudNav::Internal => true,
    }
}

/// Consumes queued navigation decisions on a dedicated thread so window APIs,
/// event emission and database/credential work never run inside WebView2 callbacks.
fn process_navigation_event(app: &AppHandle, label: &str, event: CloudNavEvent) {
    let Some(state) = app.try_state::<Arc<AppState>>() else {
        return;
    };
    let state = state.inner().clone();

    match event {
        CloudNavEvent::Allowed { host } => {
            let active = {
                let mut cloud = state.cloud.lock();
                if cloud.label.as_deref() == Some(label) {
                    cloud.host = Some(host.clone());
                    true
                } else {
                    false
                }
            };
            if !active {
                return;
            }
            if let Some(window) = app.get_webview_window(label) {
                let _ = window.set_title(&format!("云鸣潮 · {host}"));
            }
            let _ = app.emit(
                "cloud://host",
                serde_json::json!({"label": label, "host": host}),
            );
        }
        CloudNavEvent::Blocked { host } => {
            if !session_is_active(&state, label) {
                return;
            }
            let _ = app.emit(
                "cloud://blocked",
                serde_json::json!({"label": label, "host": host}),
            );
        }
        CloudNavEvent::Capture(link) => {
            let active = {
                let mut cloud = state.cloud.lock();
                if cloud.label.as_deref() == Some(label) {
                    cloud.captured = true;
                    true
                } else {
                    false
                }
            };
            if !active {
                return;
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
            if let Some(window) = app.get_webview_window(label) {
                if window.close().is_err() {
                    let _ = window.destroy();
                }
            }
        }
    }
}

/// Opens a fresh isolated cloud WebView session. The caller must have shown the session
/// mutex/cleanup notice and received explicit user confirmation before invoking.
pub fn open_cloud_window(app: &AppHandle, auto_assist: bool) -> Result<(), String> {
    let state = app.state::<Arc<AppState>>().inner().clone();
    let label = format!("cloud-{}", &uuid::Uuid::new_v4().to_string()[..8]);
    let profile_dir = cloud_profiles_dir(&state.data_dir).join(&label);
    let entry = Url::parse(CLOUD_ENTRY_URL).map_err(|_| "cloud_entry_invalid".to_string())?;
    let initial_host = entry.host_str().unwrap_or("cloud").to_string();

    // Claim the session atomically before creating the profile/window so concurrent
    // async invocations cannot open two cloud windows.
    {
        let mut cloud = state.cloud.lock();
        if cloud.label.is_some() {
            return Err("cloud_already_open".into());
        }
        *cloud = crate::state::CloudSessionState {
            label: Some(label.clone()),
            profile_dir: Some(profile_dir.clone()),
            host: Some(initial_host.clone()),
            captured: false,
            opened_at: Some(now_utc_rfc3339()),
        };
    }

    if std::fs::create_dir_all(&profile_dir).is_err() {
        clear_cloud_session_if(&state, &label);
        return Err("cloud_profile_failed".into());
    }

    let app_event = app.clone();
    let label_event = label.clone();
    let profile_event = profile_dir.clone();
    let (nav_tx, nav_rx) = mpsc::channel::<CloudNavEvent>();

    let window_res = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(entry))
        .title(format!("云鸣潮 · {initial_host}"))
        .inner_size(1120.0, 780.0)
        .min_inner_size(900.0, 640.0)
        .data_directory(profile_dir.clone())
        .devtools(false)
        .initialization_script(cloud_init_script(auto_assist))
        .on_navigation(move |url| dispatch_navigation(&nav_tx, url))
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .build();

    match window_res {
        Ok(window) => {
            if !session_is_active(state.as_ref(), &label) {
                let _ = window.destroy();
                let _ = std::fs::remove_dir_all(&profile_dir);
                return Err("cloud_session_closed".into());
            }
            let app_worker = app.clone();
            let label_worker = label.clone();
            std::thread::spawn(move || {
                for event in nav_rx {
                    process_navigation_event(&app_worker, &label_worker, event);
                }
            });
            window.on_window_event(move |event| {
                if let tauri::WindowEvent::Destroyed = event {
                    if let Some(state) = app_event.try_state::<Arc<AppState>>() {
                        clear_cloud_session_if(state.inner().as_ref(), &label_event);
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
                    let should_notify = {
                        let cloud = state.cloud.lock();
                        cloud.label.as_deref() == Some(label_timer.as_str()) && !cloud.captured
                    };
                    if should_notify {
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
            clear_cloud_session_if(&state, &label);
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

    fn encode_component(raw: &str) -> String {
        raw.bytes()
            .map(|b| match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                    (b as char).to_string()
                }
                _ => format!("%{b:02X}"),
            })
            .collect()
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
        let sentinel = format!(
            "https://{CAPTURE_SENTINEL_HOST}/?u={}",
            encode_component(raw)
        );
        match classify_navigation(&u(&sentinel)) {
            CloudNav::Capture(link) => assert_eq!(link.expose_record_id(), "fakeCloudToken"),
            other => panic!("expected capture, got {other:?}"),
        }
        let evil = "https://aki-gm-resources.aki-game.com.evil.example/aki/gacha/index.html#/record?svr_id=a&player_id=b&record_id=c&resources_id=d";
        assert!(matches!(
            classify_navigation(&u(&format!(
                "https://{CAPTURE_SENTINEL_HOST}/?u={}",
                encode_component(evil)
            ))),
            CloudNav::Blocked
        ));
        assert!(matches!(
            classify_navigation(&u(&format!("https://{CAPTURE_SENTINEL_HOST}/"))),
            CloudNav::Blocked
        ));
    }

    #[test]
    fn about_blank_is_internal_and_silent() {
        assert!(matches!(
            classify_navigation(&u("about:blank")),
            CloudNav::Internal
        ));
        assert!(matches!(
            classify_navigation(&u("about:srcdoc")),
            CloudNav::Blocked
        ));
        let (tx, rx) = mpsc::channel();
        assert!(dispatch_navigation(&tx, &u("about:blank")));
        assert!(rx.try_recv().is_err());
    }

    #[test]
    fn navigation_dispatch_only_enqueues_decisions() {
        let raw = "https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?svr_id=srv&player_id=10001&record_id=fakeCloudToken&resources_id=42";
        let sentinel = format!(
            "https://{CAPTURE_SENTINEL_HOST}/?u={}",
            encode_component(raw)
        );
        let (tx, rx) = mpsc::channel();

        assert!(dispatch_navigation(
            &tx,
            &u("https://cloud.wutheringwaves.com/login")
        ));
        assert!(!dispatch_navigation(&tx, &u("https://evil.example/")));
        assert!(!dispatch_navigation(&tx, &u(&sentinel)));

        match rx.try_recv().expect("allow event") {
            CloudNavEvent::Allowed { host } => {
                assert_eq!(host, "cloud.wutheringwaves.com");
            }
            other => panic!("expected allow, got {other:?}"),
        }
        match rx.try_recv().expect("blocked event") {
            CloudNavEvent::Blocked { host } => assert_eq!(host, "evil.example"),
            other => panic!("expected blocked, got {other:?}"),
        }
        match rx.try_recv().expect("capture event") {
            CloudNavEvent::Capture(link) => {
                assert_eq!(link.expose_record_id(), "fakeCloudToken");
            }
            other => panic!("expected capture, got {other:?}"),
        }
        assert!(rx.try_recv().is_err());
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
