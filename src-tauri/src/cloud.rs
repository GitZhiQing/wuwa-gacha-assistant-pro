//! System-browser cloud capture helper: local bookmarklet page and a
//! Windows clipboard watcher that only runs while the cloud panel is open.

use crate::constants::CLOUD_ENTRY_URL;
use crate::link::{parse_gacha_link, GachaLink};
use crate::state::AppState;
use sha2::{Digest, Sha256};
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use zeroize::Zeroizing;

/// Compact bookmarklet copied into the helper page. It only reads the current
/// page's gacha-record iframe URL and writes it to the clipboard.
pub const CLOUD_BOOKMARKLET_SCRIPT: &str = r##"(function(){var f=Array.prototype.slice.call(document.querySelectorAll("iframe")).filter(function(x){return /\/aki\/gacha\/index\.html/.test(x.src)&&x.src.indexOf("#/record")>=0;})[0];if(!f){alert("请先在云鸣潮页面点：工具 → 唤取记录");return;}var u=f.src;function p(){prompt("请手动复制下面这条链接：",u);}if(navigator.clipboard&&window.isSecureContext){navigator.clipboard.writeText(u).then(function(){alert("已复制唤取记录链接，请回到抽卡助手");},p);}else{p();}})();"##;

const MAX_CLIPBOARD_CHARS: usize = 8192;

fn escape_html(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// Self-contained helper page opened in the system browser. No external
/// resources or network requests (the only external link points to the
/// official cloud page in the final step).
pub fn build_bookmarklet_helper_html() -> String {
    let href = format!("javascript:{}", escape_html(CLOUD_BOOKMARKLET_SCRIPT));
    let template = r##"<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>添加「鸣潮取链」收藏栏按钮 · 鸣潮抽卡助手</title>
<style>
  :root {
    --canvas: #f7f7f6;
    --surface: #ffffff;
    --surface-quiet: #fafaf9;
    --surface-tint: #eff5f4;
    --text: #211f1c;
    --text-muted: #6f6b63;
    --text-soft: #948d82;
    --line: #e7e6e3;
    --line-strong: #d5d4d0;
    --accent: #099da1;
    --accent-hover: #0aaab0;
    --accent-soft: #e2f6f6;
    --accent-ink: #06676a;
    --green: #3e7f63;
    --green-soft: #e8f3ed;
    --font-sans: "Noto Sans SC", "MiSans", "HarmonyOS Sans", "Microsoft YaHei UI", "Segoe UI", sans-serif;
    --font-mono: ui-monospace, "Cascadia Mono", Consolas, monospace;
    color-scheme: light;
  }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 28px 18px 36px; background: var(--canvas); color: var(--text);
    font-family: var(--font-sans); font-size: 13px; line-height: 1.55;
    -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; }
  .sheet { max-width: 760px; margin: 0 auto; background: var(--surface);
    border: 1px solid var(--line); border-radius: 14px; overflow: hidden;
    box-shadow: 0 1px 2px rgba(34, 30, 22, .03), 0 8px 22px rgba(34, 30, 22, .045); }
  .sheet-head { display: flex; align-items: center; gap: 10px; padding: 16px 22px;
    border-bottom: 1px solid var(--line); }
  .brand { flex: none; width: 30px; height: 30px; }
  .sheet-heading { min-width: 0; }
  .kicker { display: block; color: var(--text-muted); font-size: 11px; line-height: 1.4; }
  h1 { margin: 1px 0 0; font-size: 17px; font-weight: 700; line-height: 1.35; }
  .once-tag { margin-left: auto; flex: none; padding: 1px 7px; border-radius: 999px;
    background: var(--accent-soft); color: var(--accent-ink); font-size: 10.5px; font-weight: 600; line-height: 1.7; }
  .sheet-body { display: flex; flex-direction: column; gap: 12px; padding: 16px 22px 18px; }
  .lead { margin: 0; color: var(--text-muted); font-size: 12.5px; line-height: 1.65; }
  .steps { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 10px; }
  .step { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px;
    border: 1px solid var(--line); border-radius: 8px; background: var(--surface); }
  .step-head { display: flex; align-items: center; gap: 8px; }
  .step-num { display: inline-flex; align-items: center; justify-content: center; flex: none;
    width: 20px; height: 20px; border-radius: 999px; background: var(--accent); color: #ffffff;
    font-size: 11px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .step-head strong { font-size: 13px; font-weight: 700; line-height: 1.45; }
  .step p { margin: 0; color: var(--text-muted); font-size: 12px; line-height: 1.65; }
  .hint { color: var(--text-soft); font-size: 11px; line-height: 1.55; }
  .key { display: inline-block; padding: 1px 6px; border: 1px solid var(--line-strong);
    border-bottom-width: 2px; border-radius: 5px; background: var(--surface-quiet);
    font-family: var(--font-mono); font-size: 11px; color: var(--text); line-height: 1.45; }
  .drag-zone { display: grid; grid-template-columns: minmax(0, 1fr) 218px; gap: 14px; align-items: center; }
  .drag-primary { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; min-width: 0; }
  .bookmarklet { display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    min-height: 38px; padding: 0 16px; border-radius: 8px; background: var(--accent); color: #ffffff;
    text-decoration: none; font-size: 13px; font-weight: 600; cursor: grab; user-select: none;
    box-shadow: 0 1px 6px rgba(9, 157, 161, .2), inset 0 1px 0 rgba(255, 255, 255, .18); }
  .bookmarklet:hover { background: var(--accent-hover); }
  .bookmarklet:active { cursor: grabbing; }
  .bookmarklet svg { flex: none; }
  .drag-demo { position: relative; height: 56px; border: 1px solid var(--line); border-radius: 8px;
    background: var(--surface-quiet); overflow: hidden; }
  .drag-demo .bar { position: absolute; left: 9px; right: 9px; top: 8px; height: 14px;
    border: 1px solid #d6ecea; border-radius: 4px; background: var(--surface-tint); }
  .drag-demo .bar::before { content: ""; position: absolute; left: 5px; top: 3px; width: 42px;
    height: 6px; border-radius: 3px; background: var(--accent); }
  .drag-demo .chip { position: absolute; left: 64px; bottom: 6px; padding: 1px 7px; border-radius: 5px;
    background: var(--accent); color: #ffffff; font-size: 9.5px; font-weight: 600;
    animation: dragUp 2.4s ease-in-out infinite; }
  .drag-demo .arrow { position: absolute; right: 10px; top: 19px; color: var(--accent-ink);
    font-size: 10.5px; font-weight: 600; }
  @keyframes dragUp {
    0%, 20% { transform: translate(0, 0); opacity: 1; }
    55%, 70% { transform: translate(0, -29px); opacity: 1; }
    85%, 100% { transform: translate(0, -29px); opacity: 0; }
  }
  .copy-panel { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px;
    border: 1px solid var(--line); border-radius: 8px; background: var(--surface-quiet); }
  .copy-panel p { margin: 0; color: var(--text-muted); font-size: 11.5px; line-height: 1.6; }
  .copy-panel strong { color: var(--text); font-weight: 600; }
  .copy-row { display: flex; align-items: center; gap: 8px; }
  .copy-text { flex: 1; min-width: 0; height: 34px; padding: 0 10px; border: 1px solid var(--line-strong);
    border-radius: 8px; background: var(--surface); color: var(--text-muted); outline: none;
    font-family: var(--font-mono); font-size: 10.5px; }
  .copy-text:focus { border-color: var(--accent); box-shadow: 0 0 0 2px rgba(9, 157, 161, .14); }
  .copy-btn { flex: none; min-height: 34px; padding: 0 12px; border: 1px solid var(--line-strong);
    border-radius: 8px; background: var(--surface); color: var(--text); font-size: 12px;
    font-weight: 600; cursor: pointer; white-space: nowrap; }
  .copy-btn:hover { background: var(--surface-quiet); }
  .copy-btn.is-done { border-color: #b7e0cd; background: var(--green-soft); color: var(--green); }
  .actions-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .next-link { display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    min-height: 38px; padding: 0 16px; border-radius: 8px; background: var(--accent); color: #ffffff;
    text-decoration: none; font-size: 13px; font-weight: 600;
    box-shadow: 0 1px 6px rgba(9, 157, 161, .2), inset 0 1px 0 rgba(255, 255, 255, .18); }
  .next-link:hover { background: var(--accent-hover); }
  .tip { display: flex; align-items: flex-start; gap: 8px; padding: 10px 12px; border-radius: 8px;
    background: var(--surface-tint); border: 1px solid #c9ece9; color: #245b58;
    font-size: 12px; line-height: 1.65; }
  .tip svg { flex: none; margin-top: 2px; }
  .sheet-foot { display: flex; align-items: center; gap: 6px; padding: 0 22px 16px;
    color: var(--text-soft); font-size: 11px; }
  @media (max-width: 620px) {
    .drag-zone { grid-template-columns: 1fr; }
  }
</style>
</head>
<body>
<main class="sheet">
  <header class="sheet-head">
    <svg class="brand" viewBox="0 0 36 36" aria-hidden="true">
      <rect x="1" y="1" width="34" height="34" rx="10" fill="#2f2e2c" />
      <path d="M18 7.5l2.8 7.1L28 18l-7.2 3.4L18 28.5l-2.8-7.1L8 18l7.2-3.4z" fill="#ffffff" />
      <circle cx="26.2" cy="10.2" r="1.9" fill="#099da1" />
    </svg>
    <div class="sheet-heading">
      <span class="kicker">云鸣潮 · 首次设置</span>
      <h1>添加「鸣潮取链」收藏栏按钮</h1>
    </div>
    <span class="once-tag">仅需一次</span>
  </header>
  <div class="sheet-body">
    <p class="lead">「鸣潮取链」是浏览器收藏栏里的一个小按钮。以后在云鸣潮页面点一下，它就会把唤取记录地址复制给鸣潮抽卡助手。不需要安装插件，也可以随时从收藏夹里删除。</p>
    <ol class="steps">
      <li class="step">
        <div class="step-head"><span class="step-num">1</span><strong>显示浏览器收藏栏</strong></div>
        <p>Edge / Chrome 按 <span class="key">Ctrl</span> + <span class="key">Shift</span> + <span class="key">B</span>。<br>
          <span class="hint">如果浏览器顶部已经能看到收藏栏，直接看下一步。</span></p>
      </li>
      <li class="step">
        <div class="step-head"><span class="step-num">2</span><strong>添加到浏览器收藏栏</strong></div>
        <div class="drag-zone">
          <div class="drag-primary">
            <a class="bookmarklet" href="__HREF__" draggable="true">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M6 4h12a1 1 0 0 1 1 1v15l-7-4-7 4V5a1 1 0 0 1 1-1z" /></svg>
              鸣潮取链
            </a>
            <span class="hint"><strong>方法一：</strong>按住按钮，拖到浏览器顶部的收藏栏后松手。</span>
          </div>
          <div class="drag-demo" aria-hidden="true"><span class="bar"></span><span class="chip">鸣潮取链</span><span class="arrow">拖到 ↑ 收藏栏</span></div>
        </div>
        <div class="copy-panel">
          <p><strong>方法二（拖拽不方便）：</strong>复制下面的书签链接，在浏览器收藏夹里新建书签，名称填「鸣潮取链」，把链接粘贴到「网址 / URL」并保存到收藏栏。</p>
          <div class="copy-row">
            <input id="bookmarklet-code" class="copy-text" type="text" readonly aria-label="鸣潮取链书签链接" onclick="this.select()" onfocus="this.select()" value="__HREF__">
            <button type="button" class="copy-btn" id="copy-bookmarklet">复制书签链接</button>
          </div>
        </div>
      </li>
      <li class="step">
        <div class="step-head"><span class="step-num">3</span><strong>去云鸣潮使用</strong></div>
        <p>打开官方云鸣潮并登录 → 点 <strong>工具 → 唤取记录</strong> → 点收藏栏里的 <strong>「鸣潮取链」</strong>。</p>
        <div class="actions-row">
          <a class="next-link" href="__ENTRY__" target="_blank" rel="noreferrer">打开官方云鸣潮 →</a>
        </div>
        <p class="hint">完成后回到鸣潮抽卡助手，在云鸣潮面板点「我已添加好」；或者直接等它自动识别链接。</p>
      </li>
    </ol>
    <div class="tip">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 8h.01" /></svg>
      <span>隐私说明：这个按钮只会在你点击时，把当前云鸣潮页面里唤取记录页面的地址复制到剪贴板；不会读取账号密码、验证码、Cookie 或其他网页内容。</span>
    </div>
  </div>
  <div class="sheet-foot">页面由鸣潮抽卡助手在本机生成，无需联网加载。</div>
</main>
<script>
(function () {
  var code = document.getElementById("bookmarklet-code");
  var button = document.getElementById("copy-bookmarklet");
  if (!code || !button) return;
  function selectCode() { code.focus(); code.select(); }
  function markDone() { button.textContent = "已复制，去新建书签"; button.classList.add("is-done"); }
  function legacyCopy() { try { return document.execCommand("copy"); } catch (e) { return false; } }
  function fallback() {
    if (legacyCopy()) markDone();
    else button.textContent = "请按 Ctrl+C 复制";
  }
  code.addEventListener("focus", selectCode);
  button.addEventListener("click", function () {
    selectCode();
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(code.value).then(markDone, fallback);
    } else {
      fallback();
    }
  });
})();
</script>
</body>
</html>
"##;
    template
        .replace("__HREF__", &href)
        .replace("__ENTRY__", CLOUD_ENTRY_URL)
}

pub fn open_bookmarklet_helper(data_dir: &Path) -> Result<(), String> {
    let dir = data_dir.join("cloud");
    std::fs::create_dir_all(&dir).map_err(|_| "cloud_helper_failed".to_string())?;
    let path = dir.join("bookmarklet.html");
    std::fs::write(&path, build_bookmarklet_helper_html())
        .map_err(|_| "cloud_helper_failed".to_string())?;
    open::that_detached(&path).map_err(|_| "open_failed".to_string())
}

pub fn open_cloud_page() -> Result<(), String> {
    open::that_detached(CLOUD_ENTRY_URL).map_err(|_| "open_failed".to_string())
}

/// Removes stale per-session profiles left by the retired embedded cloud window.
pub fn cleanup_stale_profiles(data_dir: &Path) {
    let dir = data_dir.join("cloud").join("profiles");
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for e in entries.flatten() {
            let _ = std::fs::remove_dir_all(e.path());
        }
    }
}

#[cfg(windows)]
fn read_clipboard_text() -> Option<String> {
    use windows::Win32::Foundation::{HANDLE, HGLOBAL};
    use windows::Win32::System::DataExchange::{
        CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
    };
    use windows::Win32::System::Memory::{GlobalLock, GlobalUnlock};
    use windows::Win32::System::Ole::CF_UNICODETEXT;

    struct ClipboardGuard;
    impl Drop for ClipboardGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseClipboard();
            }
        }
    }

    unsafe {
        let format = u32::from(CF_UNICODETEXT.0);
        let mut opened = false;
        for attempt in 0..3 {
            if IsClipboardFormatAvailable(format).is_err() {
                return None;
            }
            if OpenClipboard(None).is_ok() {
                opened = true;
                break;
            }
            if attempt < 2 {
                std::thread::sleep(Duration::from_millis(15));
            }
        }
        if !opened {
            return None;
        }
        let _guard = ClipboardGuard;
        let handle: HANDLE = GetClipboardData(format).ok()?;
        let hglobal = HGLOBAL(handle.0);
        let ptr = GlobalLock(hglobal) as *const u16;
        if ptr.is_null() {
            return None;
        }
        let mut len = 0usize;
        while len < MAX_CLIPBOARD_CHARS && *ptr.add(len) != 0 {
            len += 1;
        }
        let text = String::from_utf16_lossy(std::slice::from_raw_parts(ptr, len));
        let _ = GlobalUnlock(hglobal);
        Some(text)
    }
}

#[cfg(not(windows))]
fn read_clipboard_text() -> Option<String> {
    None
}

/// Pure clipboard-change tracker: skips the initial baseline, dedupes by
/// content hash and only emits strictly validated official links.
#[derive(Debug, Default)]
pub struct ClipboardTracker {
    last_hash: Option<String>,
    baseline_set: bool,
}

#[derive(Debug)]
pub enum ClipboardUpdate {
    Unchanged,
    Invalid,
    Captured(GachaLink),
}

impl ClipboardTracker {
    pub fn with_baseline(text: Option<&str>) -> Self {
        Self {
            last_hash: text.map(|value| hex::encode(Sha256::digest(value.as_bytes()))),
            baseline_set: true,
        }
    }

    pub fn observe(&mut self, text: &str) -> ClipboardUpdate {
        let hash = hex::encode(Sha256::digest(text.as_bytes()));
        if !self.baseline_set {
            self.baseline_set = true;
            self.last_hash = Some(hash);
            return ClipboardUpdate::Unchanged;
        }
        if self.last_hash.as_deref() == Some(hash.as_str()) {
            return ClipboardUpdate::Unchanged;
        }
        self.last_hash = Some(hash);
        match parse_gacha_link(text) {
            Ok(link) => ClipboardUpdate::Captured(link),
            Err(_) => ClipboardUpdate::Invalid,
        }
    }
}

fn looks_like_gacha_link(text: &str) -> bool {
    text.contains("/aki/gacha/index.html") || text.contains("record_id=")
}

fn handle_captured_link(app: &AppHandle, state: &Arc<AppState>, link: GachaLink) {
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

pub fn start_clipboard_watch(app: AppHandle, state: Arc<AppState>) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = (app, state);
        return Err("clipboard_unavailable".into());
    }
    #[cfg(windows)]
    {
        let generation = state.cloud_watch_generation.fetch_add(1, Ordering::SeqCst) + 1;
        let thread_state = state.clone();
        let mut tracker = {
            let initial = read_clipboard_text().map(Zeroizing::new);
            ClipboardTracker::with_baseline(initial.as_ref().map(|s| s.as_str()))
        };
        std::thread::spawn(move || {
            while thread_state.cloud_watch_generation.load(Ordering::SeqCst) == generation {
                if let Some(text) = read_clipboard_text() {
                    let text = Zeroizing::new(text);
                    match tracker.observe(&text) {
                        ClipboardUpdate::Captured(link) => {
                            handle_captured_link(&app, &thread_state, link);
                        }
                        ClipboardUpdate::Invalid => {
                            if looks_like_gacha_link(&text) {
                                let _ = app.emit("cloud://capture-invalid", ());
                            }
                        }
                        ClipboardUpdate::Unchanged => {}
                    }
                }
                for _ in 0..5 {
                    if thread_state.cloud_watch_generation.load(Ordering::SeqCst) != generation {
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(100));
                }
            }
        });
        Ok(())
    }
}

pub fn stop_clipboard_watch(state: &AppState) {
    state.cloud_watch_generation.fetch_add(1, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;

    const FAKE_TOKEN: &str = "fakeRecordToken1234567890";

    fn cloud_console_link() -> String {
        format!(
            "https://aki-gm-resources.aki-game.com/aki/gacha/index.html?svr_id=76402e5b20be2c39f095a152090afddc&player_id=100012345&record_id={FAKE_TOKEN}&resources_id=5c13a63f85465e9fcc0f24d6efb15083&gacha_type=1&lang=zh-Hans&svr_area=cn&platform=PC&gacha_id=100001&_t=1798374546389&jsbridge_upgrade_postMessage=1&packageId_cloud=A1493&channelId_cloud=211&client_entry=1#/record?svr_id=76402e5b20be2c39f095a152090afddc&player_id=100012345&record_id={FAKE_TOKEN}&resources_id=5c13a63f85465e9fcc0f24d6efb15083&gacha_type=1&lang=zh-Hans&svr_area=cn&platform=PC&gacha_id=100001&packageId_cloud=A1493&channelId_cloud=211&client_entry=1"
        )
    }

    #[test]
    fn bookmarklet_script_is_limited_and_has_no_forbidden_capabilities() {
        for forbidden in [
            "document.cookie",
            "localStorage",
            "sessionStorage",
            "fetch(",
            "XMLHttpRequest",
            "eval(",
            "__TAURI",
            ".value",
            "验证码",
            "通行证",
        ] {
            assert!(
                !CLOUD_BOOKMARKLET_SCRIPT.contains(forbidden),
                "bookmarklet must not contain {forbidden}"
            );
        }
        assert!(CLOUD_BOOKMARKLET_SCRIPT.contains("iframe"));
        assert!(CLOUD_BOOKMARKLET_SCRIPT.contains(r"/\/aki\/gacha\/index\.html/"));
        assert!(CLOUD_BOOKMARKLET_SCRIPT.contains("#/record"));
        assert!(CLOUD_BOOKMARKLET_SCRIPT.contains("navigator.clipboard.writeText"));
        assert!(CLOUD_BOOKMARKLET_SCRIPT.contains("prompt("));
        assert!(CLOUD_BOOKMARKLET_SCRIPT.contains("已复制唤取记录链接"));
    }

    #[test]
    fn helper_html_is_self_contained_and_embeds_escaped_bookmarklet() {
        let html = build_bookmarklet_helper_html();
        assert!(html.contains("draggable=\"true\""));
        assert!(html.contains("href=\"javascript:"));
        assert!(html.contains("&amp;&amp;"));
        assert!(html.contains("工具 → 唤取记录"));
        assert!(html.contains("鸣潮取链"));
        assert!(html.contains("仅需一次"));
        assert!(html.contains("云鸣潮 · 首次设置"));
        assert!(html.contains("Ctrl"));
        assert!(html.contains("dragUp"));
        assert!(html.contains("copy-bookmarklet"));
        assert!(html.contains("bookmarklet-code"));
        assert!(html.contains("<input"));
        assert!(html.contains("readonly"));
        assert!(html.contains("复制书签链接"));
        assert!(html.contains("var(--accent)"));
        assert!(html.contains("<script>"));
        assert!(!html.contains("<script src"));
        assert!(html.contains(CLOUD_ENTRY_URL));
        assert_eq!(html.matches("https://").count(), 1);
        assert!(!html.contains("fetch("));
        assert!(!html.contains("XMLHttpRequest"));
        assert!(!html.contains("document.cookie"));
        assert!(!html.contains("localStorage"));
        assert!(!html.contains("eval("));
        assert!(!html.contains("<img"));
    }

    #[test]
    fn clipboard_tracker_ignores_baseline_and_dedupes() {
        let link = cloud_console_link();
        let mut tracker = ClipboardTracker::default();
        assert!(matches!(tracker.observe(&link), ClipboardUpdate::Unchanged));
        assert!(matches!(tracker.observe(&link), ClipboardUpdate::Unchanged));
        assert!(matches!(
            tracker.observe("not a link"),
            ClipboardUpdate::Invalid
        ));
        let captured = tracker.observe(&link);
        assert!(matches!(captured, ClipboardUpdate::Captured(_)));
        assert!(matches!(tracker.observe(&link), ClipboardUpdate::Unchanged));
    }

    #[test]
    fn clipboard_tracker_accepts_valid_link_after_baseline() {
        let link = cloud_console_link();
        let mut tracker = ClipboardTracker::default();
        assert!(matches!(
            tracker.observe("baseline text"),
            ClipboardUpdate::Unchanged
        ));
        let ClipboardUpdate::Captured(captured) = tracker.observe(&link) else {
            panic!("expected captured link");
        };
        assert_eq!(captured.player_id, "100012345");
        assert_eq!(captured.expose_record_id(), FAKE_TOKEN);
    }

    #[test]
    fn clipboard_tracker_captures_first_link_when_initial_clipboard_has_no_text() {
        let link = cloud_console_link();
        let mut tracker = ClipboardTracker::with_baseline(None);
        assert!(matches!(
            tracker.observe(&link),
            ClipboardUpdate::Captured(_)
        ));
        assert!(matches!(tracker.observe(&link), ClipboardUpdate::Unchanged));
    }

    #[test]
    fn partial_gacha_links_are_classified_as_invalid_but_detected() {
        let mut tracker = ClipboardTracker::with_baseline(Some("baseline"));
        let invalid =
            "https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?player_id=1";
        assert!(matches!(tracker.observe(invalid), ClipboardUpdate::Invalid));
        assert!(looks_like_gacha_link(invalid));
        assert!(!looks_like_gacha_link("ordinary clipboard text"));
    }

    #[test]
    fn cleanup_stale_profiles_keeps_helper_page() {
        let dir = tempfile::tempdir().unwrap();
        let cloud = dir.path().join("cloud");
        let profile = cloud.join("profiles").join("cloud-old");
        std::fs::create_dir_all(&profile).unwrap();
        std::fs::write(profile.join("Cache.bin"), b"cache").unwrap();
        let helper = cloud.join("bookmarklet.html");
        std::fs::write(&helper, b"helper").unwrap();

        cleanup_stale_profiles(dir.path());

        assert!(!profile.exists());
        assert!(helper.exists());
    }
}
