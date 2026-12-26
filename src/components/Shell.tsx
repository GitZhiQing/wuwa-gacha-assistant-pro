import { useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Minus, RefreshCw, Square, UserRound, X } from "lucide-react";
import { useActiveAccount, useSyncDialog } from "../lib/app-context";
import { Select } from "./ui";

function isDesktopRuntime(): boolean {
  return typeof window !== "undefined" && typeof window.__TAURI_INTERNALS__ !== "undefined";
}

const NAV = [
  { to: "/", label: "数据", end: true },
  { to: "/codex", label: "图鉴", end: false },
  { to: "/settings", label: "设置", end: false },
];

export function BrandMark() {
  return (
    <svg viewBox="0 0 36 36" className="brand-mark" aria-hidden focusable="false">
      <rect x="1" y="1" width="34" height="34" rx="10" fill="var(--header-elevated)" />
      <path d="M18 7.5l2.8 7.1L28 18l-7.2 3.4L18 28.5l-2.8-7.1L8 18l7.2-3.4z" fill="#ffffff" />
      <circle cx="26.2" cy="10.2" r="1.9" fill="var(--header-accent)" />
    </svg>
  );
}

export function Shell() {
  const { accounts, accountId, setAccountId } = useActiveAccount();
  const { openSync } = useSyncDialog();
  const [desktop] = useState(isDesktopRuntime);
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!desktop) return;
    const appWindow = getCurrentWindow();
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const syncMaximized = () => {
      void appWindow.isMaximized().then((value) => {
        if (!disposed) setMaximized(value);
      }).catch(() => {});
    };
    syncMaximized();
    void appWindow.onResized(syncMaximized).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    }).catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [desktop]);

  const minimizeWindow = () => {
    if (!desktop) return;
    void getCurrentWindow().minimize().catch(() => {});
  };

  const toggleMaximizeWindow = () => {
    if (!desktop) return;
    void getCurrentWindow().toggleMaximize().catch(() => {});
  };

  const closeWindow = () => {
    if (!desktop) return;
    void getCurrentWindow().close().catch(() => {});
  };

  return (
    <div className={`app-shell ${desktop ? "is-frameless" : ""} ${maximized ? "is-maximized" : ""}`.trim()}>
      <a className="skip-link" href="#main-content">跳到主要内容</a>
      <header className="topbar" data-tauri-drag-region={desktop ? "" : undefined}>
        <div className="topbar-inner" data-tauri-drag-region={desktop ? "" : undefined}>
          <NavLink to="/" className="topbar-brand" aria-label="鸣潮抽卡助手首页">
            <BrandMark />
            <span>鸣潮抽卡助手</span>
          </NavLink>
          <div className="topbar-right">
            <nav className="topbar-nav" aria-label="主导航">
              {NAV.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) => `topbar-nav-item ${isActive ? "is-active" : ""}`}
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
            {accounts.length > 0 ? (
              <Select
                className="account-switch"
                variant="dark"
                ariaLabel="切换账号"
                value={accountId ?? ""}
                onChange={setAccountId}
                options={accounts.map((a) => ({
                  value: a.id,
                  label: `${a.label} · ${a.regionLabel}`,
                }))}
                icon={<UserRound size={14} aria-hidden />}
                align="end"
                minMenuWidth={180}
              />
            ) : (
              <span className="topbar-muted">尚未连接账号</span>
            )}
            <button type="button" className="topbar-button" onClick={() => openSync("local")}>
              <RefreshCw size={15} aria-hidden />
              <span>获取抽卡记录</span>
            </button>
            {desktop && (
              <div className="window-controls" role="group" aria-label="窗口控制">
                <button type="button" className="window-control" aria-label="最小化" onClick={minimizeWindow}>
                  <Minus size={16} aria-hidden />
                </button>
                <button
                  type="button"
                  className="window-control"
                  aria-label={maximized ? "还原窗口" : "最大化"}
                  onClick={toggleMaximizeWindow}
                >
                  {maximized ? <Copy size={14} aria-hidden /> : <Square size={14} aria-hidden />}
                </button>
                <button type="button" className="window-control is-close" aria-label="关闭窗口" onClick={closeWindow}>
                  <X size={16} aria-hidden />
                </button>
              </div>
            )}
          </div>
        </div>
      </header>
      <main id="main-content" className="main" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}
