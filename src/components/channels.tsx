import { useState } from "react";
import {
  ExternalLink,
  FileSearch,
  FolderOpen,
  Link2,
  LoaderCircle,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { api, errorText, pickLogDirectory, pickLogFile } from "../lib/api";
import type {
  LogCandidate,
  PendingLink,
  Source,
  SyncSummary,
} from "../lib/types";
import { formatDateTime, formatNumber, originLabel, shortPath } from "../lib/format";
import { useInvalidateAll } from "../lib/query";
import { Button, ConfirmDialog, InlineNotice, useToast } from "./ui";

/* ---------------- external links ---------------- */

function sourceTitle(source: Source): string {
  const article = /^official-article-(\d+)$/.exec(source.id);
  if (article) return `官方公告 #${article[1]}`;
  if (source.id === "official-bilibili-dynamic") return "官方 Bilibili 动态";
  if (source.id === "official-convene-details") return "官方唤取规则说明";
  if (source.id === "demo-official") return "官方卡池公告";
  return source.kind === "official" || source.kind === "官方" ? "官方资料" : "外部资料来源";
}

function sourceMeta(source: Source): string {
  let host = "";
  try {
    host = new URL(source.url).hostname.replace(/^www\./, "");
  } catch {
    host = "";
  }
  const kind = /^(official|官方)/.test(source.kind)
    ? "官方来源"
    : /^(community|社区)/.test(source.kind)
      ? "社区来源"
      : "其他来源";
  const date = source.retrievedAt ? `收录于 ${formatDateTime(source.retrievedAt).slice(0, 10)}` : "";
  return [kind, host, date].filter(Boolean).join(" · ");
}

export function SourceLinks({
  sources,
  variant = "inline",
}: {
  sources: Source[];
  variant?: "inline" | "rows" | "compact";
}) {
  const [pending, setPending] = useState<Source | null>(null);
  const toast = useToast();
  if (!sources.length) return <span className="muted">暂无来源记录</span>;
  const list = variant === "compact" ? (
    <ul className="source-list source-list-compact">
      {sources.map((source) => (
        <li key={source.id}>
          <button
            type="button"
            className="source-link-btn"
            title={sourceMeta(source)}
            onClick={() => setPending(source)}
          >
            <span>{sourceTitle(source)}</span>
            <ExternalLink size={12} aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  ) : variant === "rows" ? (
    <ul className="source-list source-list-rows">
      {sources.map((source) => (
        <li key={source.id}>
          <button type="button" className="source-row" onClick={() => setPending(source)}>
            <span className="source-row-icon" aria-hidden>
              <ExternalLink size={14} />
            </span>
            <span className="source-row-copy">
              <strong>{sourceTitle(source)}</strong>
              <span>{sourceMeta(source)}</span>
            </span>
            <ExternalLink size={14} className="source-row-go" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  ) : (
    <ul className="source-list">
      {sources.map((source) => (
        <li key={source.id}>
          <button type="button" className="link-btn" onClick={() => setPending(source)}>
            <span className="source-label">{source.id}</span>
            <ExternalLink size={13} aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
  return (
    <>
      {list}
      <ConfirmDialog
        open={pending !== null}
        title="打开外部来源"
        confirmLabel="在系统浏览器打开"
        cancelLabel="取消"
        onCancel={() => setPending(null)}
        onConfirm={async () => {
          if (!pending) return;
          try {
            await api.openExternal(pending.url);
            setPending(null);
          } catch (error) {
            toast.push(errorText(error), "error");
          }
        }}
      >
        <p>即将离开本应用，在系统默认浏览器中打开以下链接：</p>
        <p className="mono-break">{pending?.url}</p>
      </ConfirmDialog>
    </>
  );
}

/* ---------------- pending link ---------------- */

export function PendingLinkCard({
  pending,
  onSynced,
  onDismissed,
}: {
  pending: PendingLink;
  onSynced?: (summary: SyncSummary) => void;
  onDismissed?: () => void;
}) {
  const invalidate = useInvalidateAll();
  const toast = useToast();
  const [region, setRegion] = useState(pending.region ?? "cn");
  const [busy, setBusy] = useState<"sync" | "discard" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const needsRegion = !pending.serverKnown || !pending.existingAccountId;

  async function syncExisting(accountId: string) {
    setBusy("sync");
    setError(null);
    try {
      const summary = await api.startSync(accountId, pending.origin);
      invalidate();
      onSynced?.(summary);
      toast.push(summary.message, summary.result === "full" ? "success" : summary.result === "partial" ? "info" : "error");
      if (summary.result === "full") onDismissed?.();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  async function confirmAndSync() {
    setBusy("sync");
    setError(null);
    try {
      const account = await api.confirmPendingRegion(pending.pendingId, region);
      invalidate();
      const summary = await api.startSync(account.id, pending.origin);
      invalidate();
      onSynced?.(summary);
      toast.push(summary.message, summary.result === "full" ? "success" : summary.result === "partial" ? "info" : "error");
      if (summary.result === "full") onDismissed?.();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  async function discard() {
    setBusy("discard");
    setError(null);
    try {
      await api.discardPendingLink(pending.pendingId);
      invalidate();
      onDismissed?.();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="pending-card" aria-label="待处理唤取记录链接">
      <div className="pending-head">
        <div className="pending-title">
          <span className="pulse-dot" aria-hidden />
          <h3>已捕获唤取记录链接</h3>
        </div>
        <span className="badge badge-accent">待拉取</span>
      </div>
      <div className="pending-meta">
        <span>来源：{originLabel(pending.origin)}{pending.sourceLabel ? ` · ${pending.sourceLabel}` : ""}</span>
        <span>玩家 {pending.playerIdMasked}</span>
        <span>服务器 {pending.serverIdMasked}</span>
        <span>捕获于 {formatDateTime(pending.capturedAt)}</span>
      </div>
      {needsRegion && (
        <div className="pending-region">
          <span className="field-label">首次遇到该服务器，请确认一次所属区域：</span>
          <div className="radio-row" role="radiogroup" aria-label="服务器区域">
            <label className={`radio-pill ${region === "cn" ? "is-active" : ""}`}>
              <input type="radio" name="pending-region" value="cn" checked={region === "cn"} onChange={() => setRegion("cn")} />
              国服（Asia/Shanghai）
            </label>
            <label className={`radio-pill ${region === "global" ? "is-active" : ""}`}>
              <input type="radio" name="pending-region" value="global" checked={region === "global"} onChange={() => setRegion("global")} />
              国际服（UTC）
            </label>
          </div>
          <p className="field-hint">服务器区域用于选择官方接口和时区，确认后会按账号保存。</p>
        </div>
      )}
      {error && (
        <InlineNotice tone="danger" title="未完成同步">
          {error}
        </InlineNotice>
      )}
      <div className="pending-actions">
        {needsRegion ? (
          <Button variant="primary" onClick={confirmAndSync} loading={busy === "sync"} icon={<RefreshCw size={16} />}>
            确认服务器并同步
          </Button>
        ) : (
          <Button
            variant="primary"
            onClick={() => pending.existingAccountId && syncExisting(pending.existingAccountId)}
            loading={busy === "sync"}
            icon={<RefreshCw size={16} />}
          >
            立即同步
          </Button>
        )}
        <Button variant="ghost" onClick={discard} loading={busy === "discard"} disabled={busy === "sync"}>
          忽略该唤取记录链接
        </Button>
      </div>
      <p className="field-hint">
        唤取记录链接会自动保存在 Windows 凭据管理器中直到失效，不会写入日志、数据库或导出文件。失效后需重新打开一次游戏内的唤取记录。
      </p>
    </section>
  );
}

/* ---------------- log source manager ---------------- */

export function LogSourceManager({
  candidates,
  watchedPaths,
  compact = false,
  showIntro = true,
}: {
  candidates: LogCandidate[];
  watchedPaths: string[];
  compact?: boolean;
  showIntro?: boolean;
}) {
  const invalidate = useInvalidateAll();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  async function add(path: string | null) {
    if (!path) return;
    setBusy("add");
    try {
      await api.addLogCandidate(path);
      invalidate();
      toast.push("日志候选路径已添加，正在监听。", "success");
    } catch (err) {
      toast.push(errorText(err), "error");
    } finally {
      setBusy(null);
    }
  }

  async function remove(path: string) {
    setBusy(`remove:${path}`);
    try {
      await api.removeLogCandidate(path);
      invalidate();
      toast.push("已移除该候选路径。", "success");
    } catch (err) {
      toast.push(errorText(err), "error");
    } finally {
      setBusy(null);
    }
  }

  async function refresh() {
    setBusy("refresh");
    try {
      await api.refreshLogCandidates();
      invalidate();
      toast.push("已重新发现并刷新本地日志监听。", "info");
    } catch (err) {
      toast.push(errorText(err), "error");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="log-manager">
      {showIntro && (
        <div className="log-instruction">
          <div>
            <strong>在游戏内打开一次 唤取 → 唤取记录，然后回到助手。</strong>
            <p>应用只读取本地日志，不会修改或锁定游戏文件。识别到唤取记录链接后会自动提示同步。</p>
          </div>
        </div>
      )}
      {candidates.length === 0 ? (
        <InlineNotice tone="neutral" title="尚未找到游戏日志">
          自动发现失败时，可以手动选择游戏目录或日志文件。
        </InlineNotice>
      ) : (
        <ul className={`log-list ${compact ? "is-compact" : ""}`}>
          {candidates.map((c) => (
            <li key={c.path} className="log-item">
              <span className="log-path" title={c.path}>
                <FileSearch size={15} aria-hidden />
                <code>{compact ? shortPath(c.path, 40) : c.path}</code>
              </span>
              <span className="log-badges">
                {c.watched && c.exists && <span className="badge badge-accent"><span className="live-dot" aria-hidden />监听中</span>}
                {!c.exists && <span className="badge badge-amber">文件不存在</span>}
                {c.userAdded ? <span className="badge">手动添加</span> : <span className="badge badge-neutral">自动发现</span>}
              </span>
              {c.userAdded && (
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`移除日志路径 ${c.path}`}
                  onClick={() => remove(c.path)}
                  disabled={busy === `remove:${c.path}`}
                >
                  <Trash2 size={15} aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="log-actions">
        <Button
          variant="secondary"
          icon={<FolderOpen size={16} />}
          loading={busy === "add"}
          onClick={async () => add(await pickLogDirectory())}
        >
          选择游戏目录
        </Button>
        <Button
          variant="secondary"
          icon={<FileSearch size={16} />}
          loading={busy === "add"}
          onClick={async () => add(await pickLogFile())}
        >
          选择日志文件
        </Button>
        <Button variant="ghost" icon={<RefreshCw size={16} />} loading={busy === "refresh"} onClick={refresh}>
          重新扫描
        </Button>
        {watchedPaths.length > 0 && (
          <span className="log-watch-count">正在监听 {watchedPaths.length} 个候选文件</span>
        )}
      </div>
    </div>
  );
}

/* ---------------- manual link ---------------- */

export function ManualLinkForm({ onCaptured }: { onCaptured?: (pending: PendingLink) => void }) {
  const invalidate = useInvalidateAll();
  const toast = useToast();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    if (!text.trim()) {
      setError("请粘贴官方唤取记录链接。");
      return;
    }
    setBusy(true);
    try {
      const pending = await api.submitManualLink(text);
      setText("");
      invalidate();
      toast.push("唤取记录链接校验通过，已准备同步。", "success");
      onCaptured?.(pending);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="manual-link-form">
      <label className="field-label" htmlFor="manual-link-input">官方唤取记录链接</label>
      <textarea
        id="manual-link-input"
        className="input textarea mono"
        rows={3}
        spellCheck={false}
        autoComplete="off"
        placeholder="https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?..."
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {error && (
        <InlineNotice tone="danger" title="唤取记录链接无效">
          {error}
        </InlineNotice>
      )}
      <div className="form-row">
        <Button variant="primary" icon={<Link2 size={16} />} loading={busy} onClick={submit}>
          校验并捕获
        </Button>
      </div>
    </div>
  );
}

export function BusyLine({ text }: { text: string }) {
  return (
    <span className="busy-line">
      <LoaderCircle size={14} className="spin" aria-hidden /> {text}
    </span>
  );
}
