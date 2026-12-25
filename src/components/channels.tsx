import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ExternalLink,
  FileSearch,
  FolderOpen,
  Link2,
  LoaderCircle,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  api,
  errorText,
  pickJsonFile,
  pickLogDirectory,
  pickLogFile,
} from "../lib/api";
import type {
  Account,
  ApplyImportResult,
  ImportPreview,
  LogCandidate,
  PendingLink,
  Source,
  SyncSummary,
} from "../lib/types";
import { formatDateTime, formatNumber, originLabel, shortPath } from "../lib/format";
import { Button, ConfirmDialog, InlineNotice, Modal, useToast } from "./ui";

/* ---------------- external links ---------------- */

export function SourceLinks({ sources }: { sources: Source[] }) {
  const [pending, setPending] = useState<Source | null>(null);
  const toast = useToast();
  if (!sources.length) return <span className="muted">暂无来源记录</span>;
  return (
    <>
      <ul className="source-list">
        {sources.map((source) => (
          <li key={source.id}>
            <button type="button" className="link-btn" onClick={() => setPending(source)}>
              <span className="source-kind">{source.kind === "official" ? "官方" : "社区"}</span>
              <span className="source-label">{source.id}</span>
              <ExternalLink size={13} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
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
        <p>即将离开本应用，在系统默认浏览器中打开以下来源链接（仅供核对与审计）：</p>
        <p className="mono-break">{pending?.url}</p>
      </ConfirmDialog>
    </>
  );
}

/* ---------------- query invalidation helper ---------------- */

function useInvalidateAll() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
    void queryClient.invalidateQueries({ queryKey: ["gachaSummary"] });
    void queryClient.invalidateQueries({ queryKey: ["codex"] });
    void queryClient.invalidateQueries({ queryKey: ["syncState"] });
    void queryClient.invalidateQueries({ queryKey: ["asset"] });
  };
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
  const [remember, setRemember] = useState(false);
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
      const account = await api.confirmPendingRegion(pending.pendingId, region, remember);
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
    <section className="pending-card" aria-label="待处理链接">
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
          <label className="check-row">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            <span>同时“记住到失效”，交给 Windows 凭据管理器保存</span>
          </label>
          <p className="field-hint">服务器区域只用于选择官方接口区域和时区；确认后会记住该账号设置。</p>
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
          忽略该链接
        </Button>
      </div>
      <p className="field-hint">
        链接只保存在本次运行的内存中用于拉取，不写入日志、数据库或导出文件；失效后需要重新打开唤取记录。
      </p>
    </section>
  );
}

/* ---------------- log source manager ---------------- */

export function LogSourceManager({
  candidates,
  watchedPaths,
  compact = false,
}: {
  candidates: LogCandidate[];
  watchedPaths: string[];
  compact?: boolean;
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
      <div className="log-instruction">
        <div>
          <strong>在游戏内打开一次 唤取 → 唤取记录，然后回到助手。</strong>
          <p>应用只读监听本地日志，不会修改或锁定游戏文件；识别到唤取记录链接后会自动提示同步。</p>
        </div>
      </div>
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
      toast.push("链接校验通过，已准备同步。", "success");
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
        <InlineNotice tone="danger" title="链接无效">
          {error}
        </InlineNotice>
      )}
      <div className="form-row">
        <Button variant="primary" icon={<Link2 size={16} />} loading={busy} onClick={submit}>
          校验并捕获
        </Button>
        <span className="field-hint">
          只接受官方唤取记录链接；链接仅在本机校验，不会打开链接本身，也不会写入日志或数据库。
        </span>
      </div>
    </div>
  );
}

/* ---------------- import ---------------- */

export function ImportPanel({
  accounts,
  onDone,
}: {
  accounts: Account[];
  onDone?: (result: ApplyImportResult) => void;
}) {
  const invalidate = useInvalidateAll();
  const toast = useToast();
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [target, setTarget] = useState<string>(accounts[0]?.id ?? "new:cn");
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function chooseFile() {
    setError(null);
    const path = await pickJsonFile();
    if (!path) return;
    setLoading(true);
    try {
      const result = await api.previewImport(path);
      setPreview(result);
      if (!accounts.some((a) => a.id === target) && !target.startsWith("new:")) {
        setTarget(accounts[0]?.id ?? "new:cn");
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }

  async function closePreview() {
    if (preview) {
      try {
        await api.discardImport(preview.importId);
      } catch {
        // ignore
      }
    }
    setPreview(null);
    setError(null);
  }

  async function apply() {
    if (!preview) return;
    if (preview.requiresTargetAccount && !target) {
      setError("请选择一个现有账号，或选择新建导入账号的区域。");
      return;
    }
    const wantsNew = preview.requiresTargetAccount && target.startsWith("new:");
    const targetAccountId = preview.requiresTargetAccount && !wantsNew ? target : null;
    const newAccountRegion = wantsNew ? target.slice(4) : null;
    setApplying(true);
    setError(null);
    try {
      const result = await api.applyImport(preview.importId, targetAccountId, newAccountRegion);
      invalidate();
      toast.push(`导入完成：新增 ${result.added} 条，跳过 ${result.skipped} 条重复${result.invalidSkipped ? `，忽略 ${result.invalidSkipped} 条无效记录` : ""}。`, "success");
      setPreview(null);
      onDone?.(result);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setApplying(false);
    }
  }

  return (
    <div className="import-panel">
      <p className="body-text">
        支持本应用完整备份与已登记的 WuWa Tracker 导出；每种格式独立适配，未登记格式会被拒绝。导入前会展示预检结果和变更摘要。
      </p>
      {error && !preview && (
        <InlineNotice tone="danger" title="无法读取该文件">
          {error}
        </InlineNotice>
      )}
      <Button variant="secondary" icon={<Upload size={16} />} loading={loading} onClick={chooseFile}>
        选择文件并预检
      </Button>
      <p className="field-hint">导入文件不会修改原文件；分享用脱敏导出不含账号标识，不能作为备份导入。</p>
      <Modal
        open={preview !== null}
        onClose={applying ? () => undefined : closePreview}
        title="导入预检"
        width={620}
        footer={
          <>
            <Button variant="ghost" onClick={closePreview} disabled={applying}>
              取消
            </Button>
            <Button variant="primary" onClick={apply} loading={applying}>
              确认导入
            </Button>
          </>
        }
      >
        {preview && (
          <div className="import-preview">
            <div className="preview-stats">
              <div><span>识别格式</span><strong>{preview.formatLabel}</strong></div>
              <div><span>将读取记录</span><strong>{formatNumber(preview.recordsTotal)} 条</strong></div>
              <div><span>预计已存在</span><strong>{formatNumber(preview.duplicateEstimate)} 条</strong></div>
              <div><span>忽略无效记录</span><strong>{formatNumber(preview.invalidRecords)} 条</strong></div>
            </div>
            {preview.accounts.length > 0 && (
              <div className="preview-accounts">
                <h4>文件中的账号</h4>
                <ul>
                  {preview.accounts.map((a, i) => (
                    <li key={`${a.playerIdMasked}-${i}`}>
                      <span>{a.label}</span>
                      <span>{a.playerIdMasked} · {a.region === "cn" ? "国服" : "国际服"} · {a.recordCount} 条</span>
                    </li>
                  ))}
                </ul>
                <p className="field-hint">账号按玩家 ID 与服务器标识自动匹配；不存在时会新建账号。</p>
              </div>
            )}
            {preview.requiresTargetAccount && (
              <div className="form-field">
                <label className="field-label" htmlFor="import-target">导入到哪个账号？</label>
                <select id="import-target" className="input" value={target} onChange={(e) => setTarget(e.target.value)}>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}（{a.regionLabel} · {a.playerIdMasked}）
                    </option>
                  ))}
                  <option value="new:cn">新建导入账号（国服 · Asia/Shanghai）</option>
                  <option value="new:global">新建导入账号（国际服 · UTC）</option>
                </select>
                <p className="field-hint">
                  文件没有可确认的账号标识或区域时，可选择一个现有账号，或按所选区域新建“导入账号”。导入记录会标记来源，不会冒充官方同步数据。
                </p>
              </div>
            )}
            {preview.notes.length > 0 && (
              <ul className="preview-notes">
                {preview.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            )}
            {error && (
              <InlineNotice tone="danger" title="导入未完成">
                {error}
              </InlineNotice>
            )}
          </div>
        )}
      </Modal>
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
