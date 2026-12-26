import { useEffect, useRef, useState } from "react";
import {
  Database,
  Download,
  FileJson,
  FolderOpen,
  History,
  RotateCcw,
  Trash2,
  Upload,
} from "lucide-react";
import {
  api,
  errorText,
  pickAppDataDirectory,
  pickCatalogFile,
  pickJsonFile,
  pickLegacyAssistantSource,
  pickSavePath,
} from "../lib/api";
import type {
  Account,
  ApplyImportResult,
  ImportGroupPreview,
  ImportGroupSelection,
  ImportPreview,
  LegacySyncSummary,
} from "../lib/types";
import { useActiveAccount } from "../lib/app-context";
import { useInvalidateAll } from "../lib/query";
import { formatBytes, formatDateTime, formatNumber } from "../lib/format";
import { Button, InlineNotice, Modal, useToast } from "./ui";

type ImportSource = "backup" | "app_data" | "legacy";
type PreviewMode = "file" | "app_data";
type DataTab = "import" | "export" | "advanced";

function todayStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

const SOURCE_TABS: Array<{
  id: ImportSource;
  label: string;
  description: string;
  icon: typeof FileJson;
}> = [
  {
    id: "backup",
    label: "备份文件",
    description: "本应用完整备份或 WuWa Tracker 导出的 JSON 文件。",
    icon: FileJson,
  },
  {
    id: "app_data",
    label: "本应用旧数据",
    description: "旧版本应用导出的数据目录，包含 wuwa-gacha-assistant.sqlite3。",
    icon: Database,
  },
  {
    id: "legacy",
    label: "旧版助手",
    description: "旧版“鸣潮抽卡助手”的 gacha.db 或 data 快照目录。",
    icon: History,
  },
];

function regionDisplay(region: string | null): string {
  if (region === "cn") return "国服";
  if (region === "global") return "国际服";
  return "未指定区域";
}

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

function ImportResultView({
  result,
  onSwitchAccount,
  onContinue,
  onClose,
}: {
  result: ApplyImportResult;
  onSwitchAccount: (accountId: string) => void;
  onContinue: () => void;
  onClose: () => void;
}) {
  return (
    <div className="import-result">
      <InlineNotice tone="info" title="导入完成">
        新增 {formatNumber(result.added)} 条，跳过 {formatNumber(result.skipped)} 条重复；匹配{" "}
        {result.accountResults.length - result.accountsCreated} 个账号，新建 {result.accountsCreated} 个账号。
      </InlineNotice>
      {result.accountResults.length > 0 && (
        <div className="import-result-accounts">
          <span className="field-label">导入到的账号：</span>
          {result.accountResults.map((account) => (
            <div key={account.accountId} className="import-result-account">
              <span>
                {account.created ? "新建" : "已有"} · {account.label}（{regionDisplay(account.region)} · 玩家{" "}
                {account.playerIdMasked}）
              </span>
              <Button variant="secondary" size="sm" onClick={() => onSwitchAccount(account.accountId)}>
                切换到该账号
              </Button>
            </div>
          ))}
        </div>
      )}
      <div className="import-actions">
        <Button variant="ghost" onClick={onContinue}>
          继续导入
        </Button>
        <Button variant="primary" onClick={onClose}>
          完成
        </Button>
      </div>
    </div>
  );
}

function ImportFlow({
  mode,
  accounts,
  onSwitchAccount,
  onClose,
}: {
  mode: PreviewMode;
  accounts: Account[];
  onSwitchAccount: (accountId: string) => void;
  onClose: () => void;
}) {
  const invalidate = useInvalidateAll();
  const previewIdRef = useRef<string | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [choices, setChoices] = useState<Record<number, ImportGroupChoice>>({});
  const [lastResult, setLastResult] = useState<ApplyImportResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () => () => {
      const importId = previewIdRef.current;
      if (importId) void api.discardImport(importId).catch(() => undefined);
    },
    [],
  );

  const isAppData = mode === "app_data";
  const chooseLabel = isAppData ? "选择数据目录并预检" : "选择备份文件并预检";

  async function chooseSource() {
    setError(null);
    const path = isAppData ? await pickAppDataDirectory() : await pickJsonFile();
    if (!path) return;
    setLoading(true);
    try {
      const result = isAppData ? await api.previewAppDataImport(path) : await api.previewImport(path);
      previewIdRef.current = result.importId;
      setPreview(result);
      setChoices(initialImportChoices(result));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }

  async function closePreview() {
    if (preview) {
      previewIdRef.current = null;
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
        const ready = group.matchStatus === "existing" || group.matchStatus === "new";
        next[group.groupIndex] = { ...base, checked: checked && ready };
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
      previewIdRef.current = null;
      invalidate();
      setPreview(null);
      setChoices({});
      setLastResult(result);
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

  if (lastResult) {
    return (
      <ImportResultView
        result={lastResult}
        onSwitchAccount={onSwitchAccount}
        onContinue={() => setLastResult(null)}
        onClose={onClose}
      />
    );
  }

  if (preview) {
    return (
      <div className="import-preview">
        <div className="import-preview-head">
          <h3>导入预检</h3>
          <Button variant="ghost" size="sm" onClick={() => void closePreview()} disabled={applying}>
            重新选择
          </Button>
        </div>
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
              <h4>数据中的账号分组</h4>
              {preview.groups.length > 1 && (
                <div className="import-groups-tools">
                  <Button variant="ghost" size="sm" onClick={() => setAllChoices(true)}>全选可导入</Button>
                  <Button variant="ghost" size="sm" onClick={() => setAllChoices(false)}>清空</Button>
                </div>
              )}
            </div>
            <ul className="import-group-list">
              {preview.groups.map((group) => {
                const reserved = new Set<string>();
                for (const other of preview.groups) {
                  if (other.groupIndex === group.groupIndex || !choices[other.groupIndex]?.checked) continue;
                  if (other.existingAccountId) reserved.add(other.existingAccountId);
                  const target = choices[other.groupIndex]?.target;
                  if (target && !target.startsWith("new:")) reserved.add(target);
                }
                return (
                  <ImportGroupRow
                    key={group.groupIndex}
                    group={group}
                    accounts={accounts}
                    choice={choices[group.groupIndex] ?? { checked: false, region: "", target: "", newLabel: "" }}
                    onChange={(patch) => updateChoice(group.groupIndex, patch)}
                    reservedAccountIds={reserved}
                  />
                );
              })}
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
        <div className="import-actions">
          <Button variant="ghost" onClick={() => void closePreview()} disabled={applying}>
            取消
          </Button>
          <Button variant="primary" onClick={() => void apply()} loading={applying} disabled={selectedCount === 0}>
            导入所选的 {selectedCount} 个分组
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="import-source-body">
      <div className="import-source-intro">
        {isAppData ? <Database size={20} aria-hidden /> : <Upload size={20} aria-hidden />}
        <div>
          <strong>{isAppData ? "从本应用旧数据目录恢复" : "从备份文件导入"}</strong>
          <p>
            {isAppData
              ? "选择解压后的旧版本应用数据文件夹，其中应包含 wuwa-gacha-assistant.sqlite3（以及同目录的 -wal 文件）。如果拿到的是 .zip，请先解压；选择前请先退出旧应用。"
              : "支持本应用完整备份或 WuWa Tracker 导出的 JSON 文件；脱敏分享副本不能作为备份导入。"}
          </p>
        </div>
      </div>
      {error && (
        <InlineNotice tone="danger" title="无法读取该数据">
          {error}
        </InlineNotice>
      )}
      <div className="import-actions import-actions-start">
        <Button
          variant="primary"
          icon={isAppData ? <FolderOpen size={16} /> : <Upload size={16} />}
          loading={loading}
          onClick={() => void chooseSource()}
        >
          {error ? (isAppData ? "重新选择数据目录" : "重新选择备份文件") : chooseLabel}
        </Button>
      </div>
    </div>
  );
}

function legacyUnverifiedCount(message: string): number | null {
  const prefix = "legacy_json_unverified::";
  if (!message.startsWith(prefix)) return null;
  const count = Number(message.slice(prefix.length));
  return Number.isFinite(count) ? count : 0;
}

function LegacyImportPanel({
  accounts,
  accountId,
  onSwitchAccount,
  onClose,
}: {
  accounts: Account[];
  accountId: string | null;
  onSwitchAccount: (accountId: string) => void;
  onClose: () => void;
}) {
  const invalidate = useInvalidateAll();
  const [targetId, setTargetId] = useState(accountId ?? accounts[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmJson, setConfirmJson] = useState<{ path: string; count: number } | null>(null);
  const [summary, setSummary] = useState<LegacySyncSummary | null>(null);

  useEffect(() => {
    if (!accounts.some((account) => account.id === targetId)) {
      setTargetId(accountId ?? accounts[0]?.id ?? "");
    }
  }, [accounts, accountId, targetId]);

  const target = accounts.find((account) => account.id === targetId) ?? null;

  async function syncFrom(path: string, confirmJsonValue: boolean) {
    if (!targetId) return;
    setBusy(true);
    setError(null);
    setSummary(null);
    try {
      const result = await api.syncLegacyAssistant(targetId, path, confirmJsonValue);
      setConfirmJson(null);
      setSummary(result);
      invalidate();
    } catch (err) {
      const message = errorText(err);
      const count = legacyUnverifiedCount(message);
      if (count !== null && !confirmJsonValue) {
        setConfirmJson({ path, count });
      } else {
        setConfirmJson(null);
        setError(message.replace(/^legacy_not_found::/, ""));
      }
    } finally {
      setBusy(false);
    }
  }

  async function chooseLegacyDirectory() {
    setError(null);
    setSummary(null);
    setConfirmJson(null);
    const path = await pickLegacyAssistantSource();
    if (!path) return;
    await syncFrom(path, false);
  }

  return (
    <div className="import-source-body">
      <div className="import-source-intro">
        <History size={20} aria-hidden />
        <div>
          <strong>从旧版助手迁移</strong>
          <p>
            仅用于旧版“鸣潮抽卡助手”：请选择包含 gacha.db 或 data 文件夹的目录。如果你要导入的是本应用旧版本的数据目录，请改用“本应用旧数据”页签。
          </p>
        </div>
      </div>
      <p className="field-hint">
        旧版助手与新版共用应用数据目录；迁移完成前不要卸载旧版助手，也不要在卸载时勾选“删除应用数据”。
      </p>

      {accounts.length === 0 ? (
        <InlineNotice tone="neutral" title="还没有账号">
          旧版助手迁移需要先有一个账号。请先通过“获取抽卡记录”创建账号后再回来导入。
        </InlineNotice>
      ) : (
        <div className="import-target-field">
          <label className="field-label" htmlFor="legacy-import-account">导入到账号</label>
          <select
            id="legacy-import-account"
            className="select"
            value={targetId}
            disabled={busy || Boolean(confirmJson) || Boolean(summary)}
            onChange={(event) => setTargetId(event.target.value)}
          >
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.label}（{account.regionLabel} · 玩家 {account.playerIdMasked}）
              </option>
            ))}
          </select>
          <p className="field-hint">旧版 gacha.db 会按玩家 ID 校验归属；不匹配时会拒绝导入。</p>
        </div>
      )}

      {confirmJson && target && (
        <InlineNotice tone="amber" title="旧版 JSON 快照不包含玩家 ID">
          <p>
            识别到 <strong>{formatNumber(confirmJson.count)}</strong> 条记录。继续会把它们并入所选账号{" "}
            <strong>{target.label}（玩家 {target.playerIdMasked}）</strong>；如果这些数据来自其他玩家，请取消。
          </p>
          <div className="import-actions import-actions-start">
            <Button variant="ghost" size="sm" onClick={() => setConfirmJson(null)} disabled={busy}>
              取消
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={busy}
              onClick={() => void syncFrom(confirmJson.path, true)}
            >
              确认属于该账号并继续
            </Button>
          </div>
        </InlineNotice>
      )}

      {error && (
        <InlineNotice tone="danger" title="旧版助手导入失败">
          {error}
        </InlineNotice>
      )}

      {summary && target ? (
        <div className="import-result">
          <InlineNotice tone="info" title="旧版助手数据已导入">
            读取 {formatNumber(summary.recordsTotal)} 条，新增 {formatNumber(summary.inserted)} 条，跳过重复{" "}
            {formatNumber(summary.skipped)} 条。
            {summary.dateFrom && summary.dateTo && (
              <> 记录时间：{formatDateTime(summary.dateFrom)} ~ {formatDateTime(summary.dateTo)}。</>
            )}
          </InlineNotice>
          <div className="import-result-account">
            <span>
              导入到：{target.label}（{target.regionLabel} · 玩家 {target.playerIdMasked}）
            </span>
            <Button variant="secondary" size="sm" onClick={() => onSwitchAccount(target.id)}>
              切换到该账号
            </Button>
          </div>
          <div className="import-actions">
            <Button
              variant="ghost"
              onClick={() => {
                setSummary(null);
                setError(null);
              }}
            >
              继续迁移
            </Button>
            <Button variant="primary" onClick={onClose}>
              完成
            </Button>
          </div>
        </div>
      ) : (
        <div className="import-actions import-actions-start">
          <Button
            variant="primary"
            icon={<FolderOpen size={16} />}
            loading={busy}
            disabled={!target || Boolean(confirmJson)}
            onClick={() => void chooseLegacyDirectory()}
          >
            {error ? "重新选择旧版助手目录" : "选择旧版助手目录并迁移"}
          </Button>
        </div>
      )}
    </div>
  );
}

function ExportTab() {
  const { accounts, accountId } = useActiveAccount();
  const invalidate = useInvalidateAll();
  const toast = useToast();
  const [shareAccountId, setShareAccountId] = useState("");
  const [backupBusy, setBackupBusy] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const shareAccount =
    accounts.find((account) => account.id === shareAccountId) ??
    accounts.find((account) => account.id === accountId) ??
    accounts[0] ??
    null;

  async function exportBackup() {
    const path = await pickSavePath(`wuwa-gacha-backup-${todayStamp()}.json`, "完整备份");
    if (!path) return;
    setBackupBusy(true);
    setError(null);
    try {
      await api.exportBackup(path);
      toast.push("完整备份已导出（含个人信息与完整记录，不含链接或凭证）。", "success");
    } catch (err) {
      const message = errorText(err);
      setError(message);
      toast.push(message, "error");
    } finally {
      setBackupBusy(false);
    }
  }

  async function exportShare(account: Account) {
    const path = await pickSavePath(`wuwa-share-${todayStamp()}.json`, "脱敏分享导出");
    if (!path) return;
    setShareBusy(true);
    setError(null);
    try {
      await api.exportShare(account.id, path);
      invalidate();
      toast.push("脱敏分享副本已保存，账号标识已遮罩。", "success");
    } catch (err) {
      const message = errorText(err);
      setError(message);
      toast.push(message, "error");
    } finally {
      setShareBusy(false);
    }
  }

  return (
    <div className="data-tab-body">
      <div className="data-row">
        <div className="data-row-copy">
          <strong>导出完整备份</strong>
          <p>包含全部账号和完整记录，用于迁移恢复；不含链接或凭证。</p>
        </div>
        <Button
          variant="secondary"
          icon={<Download size={15} />}
          loading={backupBusy}
          onClick={() => void exportBackup()}
        >
          导出完整备份
        </Button>
      </div>
      <div className="data-row">
        <div className="data-row-copy">
          <strong>导出分享副本</strong>
          <p>脱敏，不含账号标识，不能作为备份导入。</p>
        </div>
        <div className="data-row-controls">
          <select
            className="select"
            aria-label="分享副本账号"
            value={shareAccount?.id ?? ""}
            disabled={shareBusy || accounts.length === 0}
            onChange={(event) => setShareAccountId(event.target.value)}
          >
            {accounts.length === 0 && <option value="">暂无账号</option>}
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.label}（{account.regionLabel} · 玩家 {account.playerIdMasked}）
              </option>
            ))}
          </select>
          <Button
            variant="secondary"
            icon={<Download size={15} />}
            loading={shareBusy}
            disabled={!shareAccount}
            onClick={() => {
              if (shareAccount) void exportShare(shareAccount);
            }}
          >
            导出分享副本
          </Button>
        </div>
      </div>
      {error && (
        <InlineNotice tone="danger" title="导出失败">
          {error}
        </InlineNotice>
      )}
    </div>
  );
}

function AdvancedTab() {
  const { bootstrap } = useActiveAccount();
  const invalidate = useInvalidateAll();
  const toast = useToast();
  const catalog = bootstrap.catalog;
  const assets = bootstrap.assets;
  const [catalogImportBusy, setCatalogImportBusy] = useState(false);
  const [catalogExportBusy, setCatalogExportBusy] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [artBusy, setArtBusy] = useState(false);
  const [confirm, setConfirm] = useState<"reset_catalog" | "clear_assets" | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  async function importCatalog() {
    const path = await pickCatalogFile();
    if (!path) return;
    setCatalogImportBusy(true);
    setCatalogError(null);
    try {
      await api.importLocalCatalog(path);
      invalidate();
      toast.push("卡池数据已应用，统计已重新计算。", "success");
    } catch (err) {
      const message = errorText(err);
      setCatalogError(message);
      toast.push("卡池数据未能应用，当前数据保持不变。", "error");
    } finally {
      setCatalogImportBusy(false);
    }
  }

  async function exportCatalog() {
    const path = await pickSavePath(`wuwa-catalog-${todayStamp()}.json`, "卡池数据文件");
    if (!path) return;
    setCatalogExportBusy(true);
    try {
      await api.exportCurrentCatalog(path);
      toast.push("当前卡池数据已导出。", "success");
    } catch (err) {
      toast.push(errorText(err), "error");
    } finally {
      setCatalogExportBusy(false);
    }
  }

  async function resetCatalog() {
    setActionBusy(true);
    try {
      await api.resetLocalCatalog();
      invalidate();
      setConfirm(null);
      setCatalogError(null);
      toast.push("已恢复随应用内置的卡池数据。", "success");
    } catch (err) {
      toast.push(errorText(err), "error");
    } finally {
      setActionBusy(false);
    }
  }

  async function openLocalArtDir() {
    setArtBusy(true);
    try {
      const dir = await api.openLocalArtDir();
      invalidate();
      toast.push(`已打开本地图片目录：${dir}`, "info");
    } catch (err) {
      toast.push(errorText(err), "error");
    } finally {
      setArtBusy(false);
    }
  }

  async function clearAssets() {
    setActionBusy(true);
    try {
      await api.clearAssetCache();
      invalidate();
      setConfirm(null);
      toast.push("已清理图片下载缓存；内置图片与抽卡记录未受影响。", "success");
    } catch (err) {
      toast.push(errorText(err), "error");
    } finally {
      setActionBusy(false);
    }
  }

  return (
    <div className="data-tab-body">
      <p className="field-hint">
        卡池数据与图片工具，普通使用不需要修改。当前图片缓存占用 {formatBytes(assets.cacheBytes)}，本地覆盖图片{" "}
        {assets.localArtFiles} 个。
      </p>

      <div className="data-row">
        <div className="data-row-copy">
          <strong>卡池数据</strong>
          <p>
            当前版本 {catalog.catalogVersion}
            {catalog.source === "baseline" ? "（随应用内置）" : "（使用本地覆盖）"}。
          </p>
        </div>
        <div className="data-row-controls">
          <Button
            variant="secondary"
            size="sm"
            icon={<Upload size={14} />}
            loading={catalogImportBusy}
            onClick={() => void importCatalog()}
          >
            导入卡池数据文件
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon={<Download size={14} />}
            loading={catalogExportBusy}
            onClick={() => void exportCatalog()}
          >
            导出当前卡池数据
          </Button>
          {catalog.source !== "baseline" && (
            <Button
              variant="ghost"
              size="sm"
              icon={<RotateCcw size={14} />}
              disabled={actionBusy}
              onClick={() => setConfirm("reset_catalog")}
            >
              恢复内置卡池数据
            </Button>
          )}
        </div>
      </div>

      {confirm === "reset_catalog" && (
        <InlineNotice tone="amber" title="恢复内置卡池数据？">
          <p>将移除当前本地覆盖的卡池数据，恢复随应用内置的卡池排期、角色与武器名单。已有抽卡记录不会删除。</p>
          <div className="import-actions import-actions-start">
            <Button variant="ghost" size="sm" disabled={actionBusy} onClick={() => setConfirm(null)}>
              取消
            </Button>
            <Button variant="primary" size="sm" loading={actionBusy} onClick={() => void resetCatalog()}>
              恢复内置卡池数据
            </Button>
          </div>
        </InlineNotice>
      )}

      <div className="data-row">
        <div className="data-row-copy">
          <strong>图片数据</strong>
          <p>
            本地图片按 art/resonator/&lt;ID&gt;/、art/weapon/&lt;ID&gt;/、art/banner/&lt;卡池ID&gt;/ 放置时优先于内置图片显示。
          </p>
        </div>
        <div className="data-row-controls">
          <Button
            variant="secondary"
            size="sm"
            icon={<FolderOpen size={14} />}
            loading={artBusy}
            onClick={() => void openLocalArtDir()}
          >
            打开本地图片目录
          </Button>
          {(assets.installed || assets.cacheBytes > 0) && (
            <Button
              variant="ghost"
              size="sm"
              icon={<Trash2 size={14} />}
              disabled={actionBusy}
              onClick={() => setConfirm("clear_assets")}
            >
              清理图片缓存
            </Button>
          )}
        </div>
      </div>

      {confirm === "clear_assets" && (
        <InlineNotice tone="amber" title="清理图片缓存？">
          <p>将移除已下载的图片更新缓存，界面回到随应用内置的图片；不会删除本地图片目录里的图片。</p>
          <div className="import-actions import-actions-start">
            <Button variant="ghost" size="sm" disabled={actionBusy} onClick={() => setConfirm(null)}>
              取消
            </Button>
            <Button variant="primary" size="sm" loading={actionBusy} onClick={() => void clearAssets()}>
              清理图片缓存
            </Button>
          </div>
        </InlineNotice>
      )}

      {catalogError && (
        <InlineNotice tone="danger" title="卡池数据操作失败">
          {catalogError}
        </InlineNotice>
      )}
      {assets.lastError && <InlineNotice tone="amber" title="上次图片操作未完成">{assets.lastError}</InlineNotice>}
    </div>
  );
}

const DATA_TABS: Array<{ id: DataTab; label: string }> = [
  { id: "import", label: "导入" },
  { id: "export", label: "导出" },
  { id: "advanced", label: "高级" },
];

export function DataDialog({
  initialTab = "import",
  onClose,
}: {
  initialTab?: DataTab;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<DataTab>(initialTab);
  const [source, setSource] = useState<ImportSource>("backup");
  const { accounts, accountId, setAccountId } = useActiveAccount();

  return (
    <Modal open onClose={onClose} title="管理数据" width={760}>
      <div className="data-dialog">
        <div className="sync-tabs data-tabs" role="tablist" aria-label="数据管理">
          {DATA_TABS.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`sync-tab ${active ? "is-active" : ""}`}
                onClick={() => setTab(item.id)}
              >
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {tab === "import" && (
          <div className="import-dialog">
            <p className="field-hint">
              按来源选择要导入的数据；导入前会先展示账号分组和重复情况，确认后才会写入本机。
            </p>
            <div className="sync-tabs import-source-tabs" role="tablist" aria-label="选择导入来源">
              {SOURCE_TABS.map((item) => {
                const Icon = item.icon;
                const active = source === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`sync-tab ${active ? "is-active" : ""}`}
                    onClick={() => setSource(item.id)}
                  >
                    <Icon size={15} aria-hidden />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
            <p className="field-hint import-source-desc">
              {SOURCE_TABS.find((item) => item.id === source)?.description}
            </p>
            <div className="import-source-panel" role="tabpanel">
              {source === "backup" && (
                <ImportFlow mode="file" accounts={accounts} onSwitchAccount={setAccountId} onClose={onClose} />
              )}
              {source === "app_data" && (
                <ImportFlow mode="app_data" accounts={accounts} onSwitchAccount={setAccountId} onClose={onClose} />
              )}
              {source === "legacy" && (
                <LegacyImportPanel
                  accounts={accounts}
                  accountId={accountId}
                  onSwitchAccount={setAccountId}
                  onClose={onClose}
                />
              )}
            </div>
          </div>
        )}

        {tab === "export" && <ExportTab />}
        {tab === "advanced" && <AdvancedTab />}
      </div>
    </Modal>
  );
}
