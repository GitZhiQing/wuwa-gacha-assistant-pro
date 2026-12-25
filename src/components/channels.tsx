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
  ImportGroupPreview,
  ImportGroupSelection,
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

interface ImportGroupChoice {
  checked: boolean;
  region: string;
  target: string;
  newLabel: string;
}

function initialImportChoices(preview: ImportPreview): Record<number, ImportGroupChoice> {
  const choices: Record<number, ImportGroupChoice> = {};
  for (const group of preview.groups) {
    choices[group.groupIndex] = {
      checked: group.matchStatus === "existing",
      region: group.region ?? "",
      target: "",
      newLabel: "",
    };
  }
  return choices;
}

function regionDisplay(region: string | null): string {
  if (region === "cn") return "国服";
  if (region === "global") return "国际服";
  return "未指定区域";
}

function importActionError(error: unknown): string {
  const raw = errorText(error);
  if (raw.includes("target_account_conflict")) {
    return "同一个账号不能同时接收两个不同身份的分组；请为未识别身份的数据选择其他账号或新建导入账号。";
  }
  if (raw.includes("target_not_allowed_for_identified_group")) {
    return "带玩家 ID 与服务器标识的分组只能按身份匹配或新建账号，不能指定到其他账号。";
  }
  if (raw.includes("region_required")) {
    return "请为缺少所属区域的分组选择区域。";
  }
  if (raw.includes("target_account_required")) {
    return "请为未识别身份的分组选择目标账号。";
  }
  if (raw.includes("duplicate_group_selection") || raw.includes("invalid_group_selection")) {
    return "导入预览状态已失效，请取消后重新选择文件。";
  }
  return raw;
}

function ImportGroupRow({
  group,
  accounts,
  choice,
  onChange,
  reservedAccountIds,
}: {
  group: ImportGroupPreview;
  accounts: Account[];
  choice: ImportGroupChoice;
  onChange: (patch: Partial<ImportGroupChoice>) => void;
  reservedAccountIds: Set<string>;
}) {
  const playerLabel = group.playerIdMasked ? `玩家 ${group.playerIdMasked}` : "未识别身份";
  const meta = group.playerIdMasked
    ? `${group.serverIdMasked ?? "服务器未知"} · ${regionDisplay(group.region)} · ${formatNumber(group.recordCount)} 条`
    : `文件未包含可验证的玩家 ID · ${formatNumber(group.recordCount)} 条`;
  const knownDuplicates =
    group.duplicateEstimate !== null && group.duplicateEstimate > 0
      ? ` · 预计已存在 ${formatNumber(group.duplicateEstimate)} 条`
      : "";
  const selectedTargetIsExisting = Boolean(choice.target && !choice.target.startsWith("new:"));

  return (
    <li className={`import-group ${choice.checked ? "is-selected" : ""}`}>
      <label className="check-row import-group-check">
        <input
          type="checkbox"
          checked={choice.checked}
          onChange={(event) => onChange({ checked: event.target.checked })}
        />
        <span className="import-group-title">
          <strong>{playerLabel}</strong>
          <span className="import-group-meta">{meta}</span>
        </span>
      </label>

      <div className="import-group-dest">
        {group.matchStatus === "existing" && (
          <span>
            将并入已有账号「{group.existingAccountLabel ?? "未命名账号"}」{knownDuplicates}
          </span>
        )}
        {group.matchStatus === "new" && (
          <span>将在本机新建独立账号（{regionDisplay(group.region)}），不会合并到现有账号。</span>
        )}
        {group.matchStatus === "needs_region" && (
          <>
            <span>玩家 ID 与服务器标识完整，但文件未声明所属区域；请补选区域后按身份匹配或新建账号。</span>
            {choice.checked && (
              <select
                className="input"
                aria-label={`${playerLabel} 所属区域`}
                value={choice.region}
                onChange={(event) => onChange({ region: event.target.value })}
              >
                <option value="">请选择所属区域…</option>
                <option value="cn">国服（Asia/Shanghai）</option>
                <option value="global">国际服（UTC）</option>
              </select>
            )}
          </>
        )}
        {group.matchStatus === "unidentified" && (
          <>
            <span>无法验证账号身份；默认不导入，勾选后必须明确选择归属。</span>
            {choice.checked && (
              <>
                <select
                  className="input"
                  aria-label="未识别身份记录的目标账号"
                  value={choice.target}
                  onChange={(event) => onChange({ target: event.target.value })}
                >
                  <option value="">请选择目标账号…</option>
                  {accounts.map((account) => {
                    const reserved = reservedAccountIds.has(account.id);
                    return (
                      <option key={account.id} value={account.id} disabled={reserved}>
                        并入「{account.label}」（{account.regionLabel} · {account.playerIdMasked}）
                        {reserved ? " · 已被其他分组匹配" : ""}
                      </option>
                    );
                  })}
                  <option value="new:cn">新建导入账号（国服 · Asia/Shanghai）</option>
                  <option value="new:global">新建导入账号（国际服 · UTC）</option>
                </select>
                {choice.target.startsWith("new:") && (
                  <input
                    className="input"
                    maxLength={60}
                    placeholder="新账号名称（可选，默认“导入账号”）"
                    value={choice.newLabel}
                    onChange={(event) => onChange({ newLabel: event.target.value })}
                  />
                )}
                {selectedTargetIsExisting && (
                  <p className="field-hint import-warning">
                    该文件无法验证账号身份，继续将把记录并入所选现有账号；如不确定，请取消勾选或改为新建导入账号。
                  </p>
                )}
                <p className="field-hint">未识别身份的分组无法预估与目标账号的重复记录数。</p>
              </>
            )}
          </>
        )}
      </div>
    </li>
  );
}

export function ImportPanel({
  accounts,
  onDone,
  onSwitchAccount,
}: {
  accounts: Account[];
  onDone?: (result: ApplyImportResult) => void;
  onSwitchAccount?: (accountId: string) => void;
}) {
  const invalidate = useInvalidateAll();
  const toast = useToast();
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [choices, setChoices] = useState<Record<number, ImportGroupChoice>>({});
  const [lastResult, setLastResult] = useState<ApplyImportResult | null>(null);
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
      setChoices(initialImportChoices(result));
      setLastResult(null);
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
    setChoices({});
    setError(null);
  }

  function updateChoice(groupIndex: number, patch: Partial<ImportGroupChoice>) {
    setChoices((current) => ({
      ...current,
      [groupIndex]: {
        ...(current[groupIndex] ?? { checked: false, region: "", target: "", newLabel: "" }),
        ...patch,
      },
    }));
  }

  function setAllChoices(checked: boolean) {
    if (!preview) return;
    setChoices((current) => {
      const next: Record<number, ImportGroupChoice> = { ...current };
      for (const group of preview.groups) {
        const base = next[group.groupIndex] ?? { checked: false, region: "", target: "", newLabel: "" };
        next[group.groupIndex] = { ...base, checked };
      }
      return next;
    });
  }

  async function apply() {
    if (!preview) return;
    const selections: ImportGroupSelection[] = [];
    for (const group of preview.groups) {
      const choice = choices[group.groupIndex];
      if (!choice?.checked) continue;
      if (group.matchStatus === "needs_region") {
        if (!choice.region) {
          setError(`请为玩家 ${group.playerIdMasked ?? ""} 选择所属区域。`);
          return;
        }
        selections.push({ groupIndex: group.groupIndex, region: choice.region });
        continue;
      }
      if (group.matchStatus === "unidentified") {
        if (!choice.target) {
          setError("请为未识别身份的分组选择目标账号，或取消勾选该分组。");
          return;
        }
        if (choice.target.startsWith("new:")) {
          selections.push({
            groupIndex: group.groupIndex,
            newAccountRegion: choice.target.slice(4),
            newAccountLabel: choice.newLabel.trim() || null,
          });
        } else {
          selections.push({ groupIndex: group.groupIndex, targetAccountId: choice.target });
        }
        continue;
      }
      selections.push({ groupIndex: group.groupIndex });
    }
    if (selections.length === 0) {
      setError("请至少勾选一个要导入的账号分组。");
      return;
    }

    setApplying(true);
    setError(null);
    try {
      const result = await api.applyImport(preview.importId, selections);
      invalidate();
      const summary = `导入完成：新增 ${result.added} 条，跳过 ${result.skipped} 条重复${result.invalidSkipped ? `，忽略 ${result.invalidSkipped} 条无效记录` : ""}；匹配 ${result.accountResults.length - result.accountsCreated} 个账号，新建 ${result.accountsCreated} 个账号。`;
      toast.push(summary, "success");
      setPreview(null);
      setChoices({});
      setLastResult(result);
      onDone?.(result);
    } catch (err) {
      setError(importActionError(err));
    } finally {
      setApplying(false);
    }
  }

  const checkedGroups = preview
    ? preview.groups.filter((group) => choices[group.groupIndex]?.checked)
    : [];
  const selectedCount = checkedGroups.length;
  const allDuplicatesKnown = checkedGroups.every((group) => group.duplicateEstimate !== null);
  const selectedDuplicateEstimate = checkedGroups.reduce(
    (sum, group) => sum + (group.duplicateEstimate ?? 0),
    0,
  );
  const hasUnidentifiedGroup = preview?.groups.some((group) => group.matchStatus === "unidentified") ?? false;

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

      {lastResult && (
        <div className="import-result">
          <InlineNotice tone="info" title="导入完成">
            新增 {formatNumber(lastResult.added)} 条，跳过 {formatNumber(lastResult.skipped)} 条重复；匹配{" "}
            {lastResult.accountResults.length - lastResult.accountsCreated} 个账号，新建 {lastResult.accountsCreated} 个账号。
          </InlineNotice>
          {lastResult.accountResults.length > 0 && (
            <div className="import-result-accounts">
              <span className="field-label">导入到的账号：</span>
              {lastResult.accountResults.map((account) => (
                <div key={account.accountId} className="import-result-account">
                  <span>
                    {account.created ? "新建" : "已有"} · {account.label}（{regionDisplay(account.region)} · 玩家{" "}
                    {account.playerIdMasked}）
                  </span>
                  {onSwitchAccount && (
                    <Button variant="secondary" size="sm" onClick={() => onSwitchAccount(account.accountId)}>
                      切换到该账号
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <Modal
        open={preview !== null}
        onClose={applying ? () => undefined : closePreview}
        title="导入预检"
        width={680}
        footer={
          <>
            <Button variant="ghost" onClick={closePreview} disabled={applying}>
              取消
            </Button>
            <Button variant="primary" onClick={apply} loading={applying} disabled={selectedCount === 0}>
              导入所选的 {selectedCount} 个分组
            </Button>
          </>
        }
      >
        {preview && (
          <div className="import-preview">
            <div className="preview-stats">
              <div><span>识别格式</span><strong>{preview.formatLabel}</strong></div>
              <div><span>将读取记录</span><strong>{formatNumber(preview.recordsTotal)} 条</strong></div>
              <div>
                <span>所选分组预计已存在</span>
                <strong>{allDuplicatesKnown ? `${formatNumber(selectedDuplicateEstimate)} 条` : "—"}</strong>
              </div>
              <div><span>忽略无效记录</span><strong>{formatNumber(preview.invalidRecords)} 条</strong></div>
            </div>

            {preview.groups.length > 0 && (
              <div className="preview-accounts">
                <div className="import-groups-head">
                  <h4>文件中的账号分组</h4>
                  {preview.groups.length > 1 && (
                    <div className="import-groups-tools">
                      <Button variant="ghost" size="sm" onClick={() => setAllChoices(true)}>全选</Button>
                      <Button variant="ghost" size="sm" onClick={() => setAllChoices(false)}>清空</Button>
                    </div>
                  )}
                </div>
                <ul className="import-group-list">
                  {preview.groups.map((group) => (
                    <ImportGroupRow
                      key={group.groupIndex}
                      group={group}
                      accounts={accounts}
                      choice={choices[group.groupIndex] ?? { checked: false, region: "", target: "", newLabel: "" }}
                      onChange={(patch) => updateChoice(group.groupIndex, patch)}
                      reservedAccountIds={
                        new Set(
                          preview.groups
                            .filter(
                              (other) =>
                                other.groupIndex !== group.groupIndex &&
                                choices[other.groupIndex]?.checked &&
                                Boolean(other.existingAccountId),
                            )
                            .map((other) => other.existingAccountId as string),
                        )
                      }
                    />
                  ))}
                </ul>
                <p className="field-hint">
                  默认只勾选已匹配到本机账号的分组；将新建账号或无法验证身份的分组需要手动勾选。未勾选的分组不会写入。
                  {hasUnidentifiedGroup && " 未识别身份的分组无法预估重复数，勾选后“所选分组预计已存在”会显示为 —。"}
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
