import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Download,
  FolderOpen,
  Globe,
  History,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from "lucide-react";
import { api, errorText, pickCatalogFile, pickLegacyAssistantSource, pickSavePath } from "../lib/api";
import { useActiveAccount, useSyncDialog } from "../lib/app-context";
import { formatBytes, formatDateTime, formatNumber } from "../lib/format";
import type { Account, Bootstrap, LegacySyncSummary, Settings } from "../lib/types";
import { ImportPanel, LogSourceManager, SourceLinks } from "../components/channels";
import {
  Button,
  ConfirmDialog,
  InlineNotice,
  PageHeader,
  SectionHeading,
  useToast,
} from "../components/ui";

const COMMON_TIMEZONES = [
  { value: "Asia/Shanghai", label: "北京时间（UTC+8）" },
  { value: "Asia/Hong_Kong", label: "香港时间（UTC+8）" },
  { value: "Asia/Taipei", label: "台北时间（UTC+8）" },
  { value: "Asia/Tokyo", label: "东京时间（UTC+9）" },
  { value: "Asia/Seoul", label: "首尔时间（UTC+9）" },
  { value: "UTC", label: "协调世界时（UTC）" },
  { value: "Europe/London", label: "伦敦时间" },
  { value: "Europe/Berlin", label: "中欧时间" },
  { value: "Europe/Paris", label: "巴黎时间" },
  { value: "America/New_York", label: "纽约时间" },
  { value: "America/Chicago", label: "芝加哥时间" },
  { value: "America/Los_Angeles", label: "洛杉矶时间" },
];

function todayStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

function creditKindLabel(kind: string): string {
  switch (kind) {
    case "official":
      return "官方";
    case "community":
      return "社区数据";
    case "community-cross-check":
      return "构建期校对";
    case "manual":
      return "人工校对";
    default:
      return kind;
  }
}

export function SettingsPage() {
  const { bootstrap, accounts, accountId, setAccountId } = useActiveAccount();
  const { openSync } = useSyncDialog();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Account | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [clearAssetOpen, setClearAssetOpen] = useState(false);
  const [clearAssetBusy, setClearAssetBusy] = useState(false);
  const [catalogImportBusy, setCatalogImportBusy] = useState(false);
  const [catalogExportBusy, setCatalogExportBusy] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [resetCatalogOpen, setResetCatalogOpen] = useState(false);
  const [resetCatalogBusy, setResetCatalogBusy] = useState(false);
  const [artBusy, setArtBusy] = useState(false);
  const [legacyBusy, setLegacyBusy] = useState(false);
  const [legacySummary, setLegacySummary] = useState<LegacySyncSummary | null>(null);
  const [legacyError, setLegacyError] = useState<string | null>(null);
  const [legacyJsonConfirm, setLegacyJsonConfirm] = useState<{ path: string | null; count: number } | null>(null);
  const currentAccount = accounts.find((account) => account.id === accountId) ?? null;

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
    void queryClient.invalidateQueries({ queryKey: ["gachaSummary"] });
    void queryClient.invalidateQueries({ queryKey: ["codex"] });
    void queryClient.invalidateQueries({ queryKey: ["syncState"] });
    void queryClient.invalidateQueries({ queryKey: ["asset"] });
  };

  const settingsMutation = useMutation({
    mutationFn: (patch: Partial<Settings>) => api.updateSettings({ ...bootstrap.settings, ...patch }),
    onSuccess: (next) => {
      queryClient.setQueryData<Bootstrap>(["bootstrap"], (old) => (old ? { ...old, settings: next } : old));
      invalidateAll();
    },
    onError: (err) => toast.push(errorText(err), "error"),
  });

  const labelMutation = useMutation({
    mutationFn: ({ id, label }: { id: string; label: string }) => api.updateAccountLabel(id, label),
    onSuccess: (account) => {
      setEditingId(null);
      invalidateAll();
      toast.push(`账号名称已更新为“${account.label}”。`, "success");
    },
    onError: (err) => toast.push(errorText(err), "error"),
  });

  const timezoneMutation = useMutation({
    mutationFn: ({ id, timezone }: { id: string; timezone: string }) => api.setAccountTimezone(id, timezone),
    onSuccess: () => {
      invalidateAll();
      toast.push("记录时区已更新，卡池归属与统计已重新计算。", "success");
    },
    onError: (err) => toast.push(errorText(err), "error"),
  });

  const rememberMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => api.setRememberLink(id, enabled),
    onSuccess: (account) => {
      invalidateAll();
      toast.push(
        account.rememberLinkEnabled
          ? "已开启“记住到失效”；下次捕获链接时会自动保存。"
          : "已关闭“记住到失效”，并清除已记住的链接。",
        "success",
      );
    },
    onError: (err) => toast.push(errorText(err), "error"),
  });

  const clearRememberedMutation = useMutation({
    mutationFn: (id: string) => api.clearRememberedLink(id),
    onSuccess: () => {
      invalidateAll();
      toast.push("已清除记住的链接。", "success");
    },
    onError: (err) => toast.push(errorText(err), "error"),
  });

  async function importCatalog() {
    const path = await pickCatalogFile();
    if (!path) return;
    setCatalogImportBusy(true);
    setCatalogError(null);
    try {
      await api.importLocalCatalog(path);
      invalidateAll();
      toast.push("本地卡池数据已应用，统计已重新计算。", "success");
    } catch (err) {
      const message = errorText(err);
      setCatalogError(message);
      toast.push("本地数据未能应用，当前数据保持不变。", "error");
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
    setResetCatalogBusy(true);
    try {
      await api.resetLocalCatalog();
      invalidateAll();
      setResetCatalogOpen(false);
      setCatalogError(null);
      toast.push("已恢复随应用内置的卡池数据。", "success");
    } catch (err) {
      toast.push(errorText(err), "error");
    } finally {
      setResetCatalogBusy(false);
    }
  }

  async function openLocalArtDir() {
    setArtBusy(true);
    try {
      const dir = await api.openLocalArtDir();
      invalidateAll();
      toast.push(`已打开本地图片目录：${dir}`, "info");
    } catch (err) {
      toast.push(errorText(err), "error");
    } finally {
      setArtBusy(false);
    }
  }

  function legacyUnverifiedCount(message: string): number | null {
    const prefix = "legacy_json_unverified::";
    if (!message.startsWith(prefix)) return null;
    const count = Number(message.slice(prefix.length));
    return Number.isFinite(count) ? count : 0;
  }

  async function requestLegacySync(
    sourcePath: string | null,
    confirmJson: boolean,
  ): Promise<LegacySyncSummary | null> {
    if (!accountId) return null;
    try {
      return await api.syncLegacyAssistant(accountId, sourcePath, confirmJson);
    } catch (err) {
      const message = errorText(err);
      const unverifiedCount = legacyUnverifiedCount(message);
      if (unverifiedCount !== null && !confirmJson) {
        setLegacyJsonConfirm({ path: sourcePath, count: unverifiedCount });
        return null;
      }
      if (message.startsWith("legacy_not_found::") && sourcePath === null) {
        const path = await pickLegacyAssistantSource();
        if (!path) return null;
        try {
          return await api.syncLegacyAssistant(accountId, path, false);
        } catch (pickedErr) {
          const pickedMessage = errorText(pickedErr);
          const pickedCount = legacyUnverifiedCount(pickedMessage);
          if (pickedCount !== null) {
            setLegacyJsonConfirm({ path, count: pickedCount });
            return null;
          }
          throw pickedErr;
        }
      }
      throw err;
    }
  }

  async function syncLegacyData(options?: { path?: string | null; confirmJson?: boolean }) {
    if (!accountId) return;
    setLegacyBusy(true);
    setLegacyError(null);
    try {
      const summary = await requestLegacySync(options?.path ?? null, options?.confirmJson ?? false);
      if (!summary) return;
      setLegacySummary(summary);
      invalidateAll();
      if (summary.inserted === 0) {
        toast.push(
          `旧版数据此前已同步：本次没有新增记录（跳过重复 ${formatNumber(summary.skipped)} 条）。`,
          "info",
        );
      } else {
        toast.push(
          `旧版抽卡助手数据已同步：新增 ${formatNumber(summary.inserted)} 条，跳过重复 ${formatNumber(summary.skipped)} 条。`,
          "success",
        );
      }
    } catch (err) {
      const message = errorText(err).replace(/^legacy_not_found::/, "");
      setLegacyError(message);
      toast.push(message, "error");
    } finally {
      setLegacyBusy(false);
    }
  }

  async function confirmLegacyJson() {
    const pending = legacyJsonConfirm;
    if (!pending) return;
    await syncLegacyData({ path: pending.path, confirmJson: true });
    setLegacyJsonConfirm(null);
  }

  async function exportBackup() {
    const path = await pickSavePath(`wuwa-gacha-backup-${todayStamp()}.json`, "完整备份");
    if (!path) return;
    try {
      await api.exportBackup(path);
      toast.push("完整备份已导出（含个人信息与完整记录，不含链接或凭证）。", "success");
    } catch (err) {
      toast.push(errorText(err), "error");
    }
  }

  async function exportShare(account: Account) {
    const path = await pickSavePath(`wuwa-share-${todayStamp()}.json`, "脱敏分享导出");
    if (!path) return;
    try {
      await api.exportShare(account.id, path);
      toast.push("脱敏导出已保存，账号标识已遮罩。", "success");
    } catch (err) {
      toast.push(errorText(err), "error");
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    const removingId = deleteTarget.id;
    try {
      await api.deleteAccount(removingId);
      invalidateAll();
      const remaining = accounts.filter((a) => a.id !== removingId);
      if (accountId === removingId && remaining[0]) setAccountId(remaining[0].id);
      toast.push("账号数据已删除。", "success");
      setDeleteTarget(null);
    } catch (err) {
      toast.push(errorText(err), "error");
    } finally {
      setDeleteBusy(false);
    }
  }

  async function clearAssets() {
    setClearAssetBusy(true);
    try {
      await api.clearAssetCache();
      invalidateAll();
      toast.push("已清理下载缓存；内置图片与抽卡记录未受影响。", "success");
      setClearAssetOpen(false);
    } catch (err) {
      toast.push(errorText(err), "error");
    } finally {
      setClearAssetBusy(false);
    }
  }

  const catalog = bootstrap.catalog;
  const assets = bootstrap.assets;
  const settings = bootstrap.settings;
  const credits = bootstrap.credits;

  return (
    <div className="page settings-page">
      <PageHeader eyebrow="偏好与数据" title="设置" subtitle="账号、同步、数据备份与素材来源。" />

      <div className="settings-stack">
        <section className="card" aria-labelledby="settings-accounts-title">
          <SectionHeading
            title="账号"
            hint="每个账号独立保存抽卡记录与同步状态。"
            actions={
              <Button variant="secondary" size="sm" icon={<Plus size={14} />} onClick={() => openSync("local")}>
                连接新账号
              </Button>
            }
          />
          <h2 id="settings-accounts-title" className="sr-only">账号</h2>
          {accounts.length === 0 ? (
            <InlineNotice tone="neutral" title="还没有账号">
              同步一次抽卡记录或导入已有记录后，这里会出现你的账号。
            </InlineNotice>
          ) : (
            <div className="account-list">
              {accounts.map((account) => {
                const active = account.id === accountId;
                const editing = editingId === account.id;
                const tzOptions = COMMON_TIMEZONES.some((tz) => tz.value === account.timezone)
                  ? COMMON_TIMEZONES
                  : [{ value: account.timezone, label: account.timezone }, ...COMMON_TIMEZONES];
                return (
                  <article key={account.id} className={`account-card ${active ? "is-active" : ""}`}>
                    <div className="account-card-head">
                      <div className="account-title">
                        {editing ? (
                          <>
                            <label className="sr-only" htmlFor={`label-${account.id}`}>账号名称</label>
                            <input
                              id={`label-${account.id}`}
                              className="input"
                              value={editLabel}
                              maxLength={40}
                              onChange={(e) => setEditLabel(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") labelMutation.mutate({ id: account.id, label: editLabel });
                                if (e.key === "Escape") setEditingId(null);
                              }}
                              autoFocus
                            />
                            <Button
                              variant="primary"
                              size="sm"
                              icon={<Save size={14} />}
                              loading={labelMutation.isPending}
                              disabled={!editLabel.trim()}
                              onClick={() => labelMutation.mutate({ id: account.id, label: editLabel })}
                            >
                              保存
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => setEditingId(null)}>取消</Button>
                          </>
                        ) : (
                          <>
                            <h3>{account.label}</h3>
                            {active && <span className="badge badge-accent">当前账号</span>}
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label={`编辑账号名称 ${account.label}`}
                              onClick={() => {
                                setEditingId(account.id);
                                setEditLabel(account.label);
                              }}
                            >
                              <Pencil size={14} aria-hidden />
                            </button>
                          </>
                        )}
                      </div>
                      <div className="account-badges">
                        {account.hasActiveLink && <span className="badge badge-accent">链接就绪</span>}
                        {account.rememberLinkEnabled && <span className="badge badge-accent"><KeyRound size={12} aria-hidden />已记住</span>}
                        {!account.hasActiveLink && !account.rememberLinkEnabled && <span className="badge badge-neutral">需要重新捕获链接</span>}
                      </div>
                    </div>
                    <p className="account-meta">
                      {account.regionLabel} · 玩家 {account.playerIdMasked} · {formatNumber(account.recordCount)} 条记录 · 最近完整同步 {formatDateTime(account.lastFullSyncAt)}
                    </p>
                    <div className="account-timezone">
                      <label htmlFor={`tz-${account.id}`} className="account-timezone-label">
                        <Globe size={14} aria-hidden /> 记录时区
                      </label>
                      <select
                        id={`tz-${account.id}`}
                        className="select timezone-select"
                        value={account.timezone}
                        disabled={timezoneMutation.isPending}
                        onChange={(e) => timezoneMutation.mutate({ id: account.id, timezone: e.target.value })}
                      >
                        {tzOptions.map((tz) => (
                          <option key={tz.value} value={tz.value}>{tz.label}</option>
                        ))}
                      </select>
                      <span className="field-hint">用于把游戏内记录时间对齐到卡池开放时间；国际服默认 UTC，可按所在地区修正。</span>
                    </div>
                    <div className="account-controls">
                      <label className="check-row">
                        <input
                          type="checkbox"
                          checked={account.rememberLinkEnabled}
                          disabled={rememberMutation.isPending}
                          onChange={(e) => rememberMutation.mutate({ id: account.id, enabled: e.target.checked })}
                        />
                        <span>记住到失效（Windows 凭据管理器；不写入数据库、设置或导出）</span>
                      </label>
                      {account.hasRememberedLink && (
                        <Button
                          variant="ghost"
                          size="sm"
                          loading={clearRememberedMutation.isPending}
                          onClick={() => clearRememberedMutation.mutate(account.id)}
                        >
                          清除已记住链接
                        </Button>
                      )}
                    </div>
                    <div className="account-actions">
                      <Button variant="secondary" size="sm" icon={<Download size={14} />} onClick={() => void exportShare(account)}>
                        导出脱敏数据
                      </Button>
                      {!active && (
                        <Button variant="ghost" size="sm" onClick={() => setAccountId(account.id)}>
                          切换为当前账号
                        </Button>
                      )}
                      <Button variant="danger" size="sm" icon={<Trash2 size={14} />} onClick={() => setDeleteTarget(account)}>
                        删除账号数据
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <section className="card" aria-labelledby="settings-sync-title">
          <SectionHeading title="同步与导入" hint="同步记录、导入已有记录或管理本地日志位置。" />
          <h2 id="settings-sync-title" className="sr-only">同步与导入</h2>
          <div className="settings-action-row">
            <Button variant="primary" icon={<RefreshCw size={16} />} onClick={() => openSync("local")}>
              同步记录
            </Button>
            <Button variant="secondary" icon={<Upload size={16} />} onClick={() => openSync("file")}>
              导入已有记录
            </Button>
            <Button variant="secondary" icon={<Download size={16} />} onClick={() => openSync("link")}>
              粘贴链接
            </Button>
            <Button
              variant="secondary"
              icon={<History size={16} />}
              loading={legacyBusy}
              disabled={!accountId}
              onClick={() => void syncLegacyData()}
            >
              同步旧版助手数据
            </Button>
          </div>

          {legacySummary && (
            <InlineNotice tone="neutral" title="旧版抽卡助手数据已同步">
              共读取 {formatNumber(legacySummary.recordsTotal)} 条记录（
              {legacySummary.dateFrom?.slice(0, 10) ?? "—"} 至 {legacySummary.dateTo?.slice(0, 10) ?? "—"}）。
              {legacySummary.inserted === 0
                ? `这些记录此前已经同步到本地，本次没有新增，跳过重复 ${formatNumber(legacySummary.skipped)} 条。`
                : `新增 ${formatNumber(legacySummary.inserted)} 条，跳过重复 ${formatNumber(legacySummary.skipped)} 条。`}
              统计与卡池归属已重新计算。
            </InlineNotice>
          )}
          {legacyError && (
            <InlineNotice tone="danger" title="旧版数据同步失败">
              {legacyError}
            </InlineNotice>
          )}

          <details className="settings-details">
            <summary>本地日志位置与自动同步</summary>
            <div className="settings-details-body">
              <LogSourceManager candidates={bootstrap.logCandidates} watchedPaths={bootstrap.watchedPaths} />
              <div className="toggle-list">
                <label className="check-row toggle-row">
                  <input
                    type="checkbox"
                    checked={settings.autoSyncOnCapture}
                    disabled={settingsMutation.isPending}
                    onChange={(e) => settingsMutation.mutate({ autoSyncOnCapture: e.target.checked })}
                  />
                  <span>
                    <strong>捕获到新链接后自动同步</strong>
                    <em>关闭时保留提醒，由你确认后再同步。</em>
                  </span>
                </label>
                <label className="check-row toggle-row">
                  <input
                    type="checkbox"
                    checked={settings.cloudAutoAssist}
                    disabled={settingsMutation.isPending}
                    onChange={(e) => settingsMutation.mutate({ cloudAutoAssist: e.target.checked })}
                  />
                  <span>
                    <strong>云鸣潮自动导航辅助</strong>
                    <em>仅在官方云鸣潮页面内尝试进入“工具 → 唤取记录”，失败会转为手动步骤。</em>
                  </span>
                </label>
              </div>
            </div>
          </details>

          <div className="settings-backup-row">
            <div>
              <strong>数据备份</strong>
              <p className="field-hint">完整备份用于迁移，含账号标识与完整记录；脱敏导出用于分享，不能作为备份导入。导出均不含链接或凭证。</p>
            </div>
            <div className="settings-action-row">
              <Button variant="secondary" size="sm" icon={<Download size={14} />} onClick={() => void exportBackup()}>
                导出完整备份
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon={<Download size={14} />}
                disabled={!accounts.length}
                onClick={() => {
                  const target = accounts.find((a) => a.id === accountId) ?? accounts[0];
                  if (target) void exportShare(target);
                }}
              >
                导出脱敏数据
              </Button>
            </div>
          </div>

          <details className="settings-details">
            <summary>从文件导入已有记录</summary>
            <div className="settings-details-body">
              <ImportPanel
                accounts={accounts}
                onDone={() => invalidateAll()}
                onSwitchAccount={setAccountId}
              />
            </div>
          </details>
        </section>

        <section className="card" aria-labelledby="settings-about-title">
          <SectionHeading title="关于与素材来源" hint="卡池数据与图片已随应用内置，离线也能完整查看。" />
          <h2 id="settings-about-title" className="sr-only">关于与素材来源</h2>
          <div className="stat-grid">
            <div><span>卡池数据版本</span><strong>{catalog.catalogVersion}</strong></div>
            <div><span>游戏版本</span><strong>{catalog.gameVersion || "—"}</strong></div>
            <div><span>数据更新</span><strong>{formatDateTime(catalog.publishedAt)}</strong></div>
            <div><span>收录卡池</span><strong className="num">{formatNumber(catalog.bannersCount)} 个</strong></div>
            <div><span>角色 / 武器</span><strong className="num">{formatNumber(catalog.resonatorsCount)} / {formatNumber(catalog.weaponsCount)}</strong></div>
            <div><span>内置图片</span><strong className="num">{formatNumber(assets.builtinAssets)} 张</strong></div>
          </div>

          <div className="about-block">
            <h3>素材与版权</h3>
            <p>{credits.copyright || "本应用是非商业同人工具，与库洛游戏不存在隶属、授权或认可关系。《鸣潮》名称、角色、武器与游戏美术归库洛游戏所有。"}</p>
            <details className="settings-details">
              <summary>查看数据与图片来源</summary>
              <div className="settings-details-body credit-sources">
                {credits.sources.map((source) => (
                  <article key={source.id} className="credit-source">
                    <div className="credit-source-head">
                      <strong>{source.name}</strong>
                      <span className="badge badge-neutral">{creditKindLabel(source.kind)}</span>
                    </div>
                    <p>{source.usage}</p>
                    {source.note && <p className="credit-source-note">{source.note}</p>}
                    <SourceLinks
                      sources={[
                        {
                          id: source.id,
                          kind: creditKindLabel(source.kind),
                          url: source.url,
                          retrievedAt: credits.updatedAt || null,
                        },
                      ]}
                    />
                  </article>
                ))}
              </div>
            </details>
            <p className="field-hint">{credits.removal}</p>
          </div>

          <details className="settings-details">
            <summary>高级（排查用）</summary>
            <div className="settings-details-body">
              <p className="field-hint">
                本地数据与图片覆盖入口，普通使用不需要修改。当前图片占用 {formatBytes(assets.cacheBytes)}，本地覆盖图片 {assets.localArtFiles} 个。
              </p>
              <div className="settings-action-row">
                <Button variant="secondary" size="sm" icon={<Upload size={14} />} loading={catalogImportBusy} onClick={() => void importCatalog()}>
                  导入本地数据文件
                </Button>
                <Button variant="secondary" size="sm" icon={<Download size={14} />} loading={catalogExportBusy} onClick={() => void exportCatalog()}>
                  导出当前数据
                </Button>
                {catalog.source !== "baseline" && (
                  <Button variant="ghost" size="sm" icon={<RotateCcw size={14} />} onClick={() => setResetCatalogOpen(true)}>
                    恢复内置数据
                  </Button>
                )}
                <Button variant="secondary" size="sm" icon={<FolderOpen size={14} />} loading={artBusy} onClick={() => void openLocalArtDir()}>
                  打开本地图片目录
                </Button>
                {(assets.installed || assets.cacheBytes > 0) && (
                  <Button variant="ghost" size="sm" icon={<Trash2 size={14} />} onClick={() => setClearAssetOpen(true)}>
                    清理下载缓存
                  </Button>
                )}
              </div>
              {catalogError && (
                <InlineNotice tone="danger" title="本地数据导入失败">
                  {catalogError}
                </InlineNotice>
              )}
              {assets.lastError && <InlineNotice tone="amber" title="上次图片操作未完成">{assets.lastError}</InlineNotice>}
              <p className="field-hint">
                本地图片按 art/resonator/&lt;ID&gt;/avatar.webp、art/resonator/&lt;ID&gt;/portrait.webp、art/weapon/&lt;ID&gt;/weapon_icon.webp、art/banner/&lt;卡池ID&gt;/key_visual.webp 放置可优先于内置图片显示。
              </p>
            </div>
          </details>

          <p className="field-hint about-foot">
            版本 v{bootstrap.appVersion} · 本应用默认无遥测、无后台上传；抽卡记录与账号信息只保存在本机。
            {" "}<Link to="/" className="inline-link">返回抽卡分析</Link>
          </p>
        </section>
      </div>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={`删除账号${deleteTarget ? `「${deleteTarget.label}」` : ""}的数据？`}
        confirmLabel="确认删除账号数据"
        cancelLabel="取消"
        danger
        busy={deleteBusy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
        extraAction={
          <Button variant="secondary" icon={<Download size={15} />} disabled={deleteBusy} onClick={() => void exportBackup()}>
            先导出完整备份
          </Button>
        }
      >
        <p>将永久删除该账号在本机的以下数据：</p>
        <ul className="bullet-list">
          <li>全部抽卡原始记录与卡池归属缓存；</li>
          <li>该账号的同步记录与“最近完整同步”状态；</li>
          <li>内存中的链接以及 Windows 凭据管理器中该账号已记住的链接。</li>
        </ul>
        <p>不会删除：内置卡池数据、本地图片目录、应用设置与其它账号。删除不是物理擦除，建议先导出完整备份。</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={resetCatalogOpen}
        title="恢复内置卡池数据？"
        confirmLabel="恢复内置数据"
        cancelLabel="取消"
        busy={resetCatalogBusy}
        onCancel={() => setResetCatalogOpen(false)}
        onConfirm={() => void resetCatalog()}
      >
        <p>将移除当前本地覆盖的卡池数据，恢复随应用内置的卡池排期、角色与武器名单。</p>
        <p>已有抽卡记录不会删除，统计会按内置数据重新计算。</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={clearAssetOpen}
        title="清理图片下载缓存？"
        confirmLabel="清理缓存"
        cancelLabel="取消"
        busy={clearAssetBusy}
        onCancel={() => setClearAssetOpen(false)}
        onConfirm={() => void clearAssets()}
      >
        <p>将移除已下载的图片更新缓存，界面回到随应用内置的图片；不会删除本地图片目录里的图片。</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={legacyJsonConfirm !== null}
        title="旧版 JSON 快照不包含玩家 ID"
        confirmLabel="确认属于当前账号并继续"
        cancelLabel="取消"
        danger
        busy={legacyBusy}
        onCancel={() => setLegacyJsonConfirm(null)}
        onConfirm={() => void confirmLegacyJson()}
      >
        <p>所选目录是旧版抽卡助手的 JSON 快照格式，文件里没有可验证的玩家 ID。</p>
        {legacyJsonConfirm && (
          <p>
            继续会把识别出的 <strong>{formatNumber(legacyJsonConfirm.count)}</strong> 条记录并入当前账号{" "}
            <strong>
              {currentAccount ? `${currentAccount.label}（${currentAccount.playerIdMasked}）` : "（未知账号）"}
            </strong>
            。如果这些数据来自其他玩家，请取消。
          </p>
        )}
        <p>如果只是迁移自己的记录，也可以先取消，切换到对应账号后再同步；旧版 gacha.db 会按玩家 ID 校验，不受此确认影响。</p>
      </ConfirmDialog>
    </div>
  );
}
