import { NavLink, Outlet } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { useActiveAccount, useSyncDialog } from "../lib/app-context";

const NAV = [
  { to: "/", label: "抽卡分析", end: true },
  { to: "/codex", label: "卡池图鉴", end: false },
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
  const { bootstrap, accounts, accountId, setAccountId } = useActiveAccount();
  const { openSync } = useSyncDialog();
  const active = accounts.find((a) => a.id === accountId) ?? null;
  const pendingCount = bootstrap.pendingLinks.length;
  const linkReady = Boolean(active && (active.hasActiveLink || active.hasRememberedLink));

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">跳到主要内容</a>
      <header className="topbar">
        <div className="topbar-inner">
          <NavLink to="/" className="topbar-brand" aria-label="鸣潮抽卡助手首页">
            <BrandMark />
            <span>鸣潮抽卡助手</span>
          </NavLink>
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
          <div className="topbar-right">
            {accounts.length > 0 ? (
              <label className="account-switch">
                <span className="sr-only">切换账号</span>
                <select
                  value={accountId ?? ""}
                  onChange={(event) => setAccountId(event.target.value)}
                  aria-label="切换账号"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label} · {a.regionLabel}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <span className="topbar-muted">尚未连接账号</span>
            )}
            {active && (
              <span className="topbar-sync-status" title={linkReady ? "链接已就绪" : "需要打开唤取记录或导入已有记录"}>
                <span className={`dot ${pendingCount > 0 || linkReady ? "is-on" : ""}`} aria-hidden />
                {pendingCount > 0 ? `待确认 ${pendingCount}` : linkReady ? "链接就绪" : "未连接"}
              </span>
            )}
            <button type="button" className="topbar-button" onClick={() => openSync("local")}>
              <RefreshCw size={15} aria-hidden />
              <span>获取抽卡记录</span>
            </button>
          </div>
        </div>
      </header>
      <main id="main-content" className="main" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}
