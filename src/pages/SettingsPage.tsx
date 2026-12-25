import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  Download,
  FolderOpen,
  Globe,
  History,
  KeyRound,
  Link2,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from "lucide-react";
import { api, errorText, pickCatalogFile, pickLegacyAssistantSource, pickSavePath } from "../lib/api";
import { useActiveAccount, useSyncDialog } from "../lib/app-context";
import { formatBytes, formatDateTime, formatNumber } from "../lib/format";
import type { Account, Bootstrap, LegacySyncSummary, Settings } from "../lib/types";
import { LogSourceManager, SourceLinks } from "../components/channels";
import {
  ActionMenu,
  Button,
  ConfirmDialog,
  InfoHint,
  InlineNotice,
  MenuItem,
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
  const [legacyError, setLegacyError] = useState<string | null>(null);
  const [legacyJsonConfirm, setLegacyJsonConfirm] = useState<{ path: string | null; count: number } | null>(null);
  const [expandedAccountId, setExpandedAccountId] = useState<string | null>(accountId);
  const currentAccount = accounts.find((account) => account.id === accountId) ?? null;

  useEffect(() => {
    setExpandedAccountId(accountId);
  }, [accountId]);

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
      invalidateAll();
      if (summary.inserted === 0) {
        toast.push(
          `旧版助手数据已同步：没有新增记录，跳过重复 ${formatNumber(summary.skipped)} 条。`,
          "info",
        );
      } else {
        toast.push(
          `旧版抽卡助手数据已同步：新增 ${formatNumber(summary.inserted)} 条，跳过重复 ${formatNumber(summary.skipped)} 条。`,
          "success",
        );
      }
    } catch (err) {
      setLegacyError(errorText(err).replace(/^legacy_not_found::/, ""));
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

  const shareTarget = currentAccount ?? accounts[0] ?? null;

  return (
    <div className="page settings-page">
      <PageHeader title="设置" />

      <div className="settings-layout">
        <div className="settings-main">
          <section className="card" aria-labelledby="settings-accounts-title">
            <SectionHeading
              id="settings-accounts-title"
              title="账号"
              actions={
                <Button variant="secondary" size="sm" icon={<Plus size={14} />} onClick={() => openSync("local")}>
                  连接新账号
                </Button>
              }
            />
            {accounts.length === 0 ? (
              <InlineNotice tone="neutral" title="还没有账号">
                连接新账号或导入记录后，账号会显示在这里。
              </InlineNotice>
            ) : (
              <div className="account-list">
                {accounts.map((account) => {
                  const active = account.id === accountId;
                  const expanded = expandedAccountId === account.id;
                  const editing = editingId === account.id;
                  const tzOptions = COMMON_TIMEZONES.some((tz) => tz.value === account.timezone)
                    ? COMMON_TIMEZONES
                    : [{ value: account.timezone, label: account.timezone }, ...COMMON_TIMEZONES];
                  return (
                    <article key={account.id} className={`account-item ${active ? "is-active" : ""} ${expanded ? "is-expanded" : ""}`}>
                      <button
                        type="button"
                        className="account-summary"
                        aria-expanded={expanded}
                        aria-controls={`account-body-${account.id}`}
                        onClick={() => setExpandedAccountId(expanded ? null : account.id)}
                      >
                        <span className={`account-status-dot ${active ? "is-current" : ""}`} aria-hidden />
                        <span className="account-summary-copy">
                          <strong>{account.label}</strong>
                          <span>
                            {account.regionLabel} · 玩家 {account.playerIdMasked} · {formatNumber(account.recordCount)} 条记录
                          </span>
                        </span>
                        <span className="account-summary-side">
                          {active && <span className="account-current">当前</span>}
                          {account.hasRememberedLink && (
                            <span className="account-remembered" title="已记住链接">
                              <KeyRound size={13} aria-hidden />
                              <span className="sr-only">已记住链接</span>
                            </span>
                          )}
                          {!account.hasActiveLink && !account.hasRememberedLink && (
                            <span className="account-offline">需重新连接</span>
                          )}
                          <ChevronDown size={15} className={`account-chevron ${expanded ? "is-open" : ""}`} aria-hidden />
                        </span>
                      </button>

                      {expanded && (
                        <div className="account-body" id={`account-body-${account.id}`}>
                          <p className="account-last-sync">最近完整同步 {formatDateTime(account.lastFullSyncAt)}</p>

                          <div className="account-field">
                            <div className="account-field-label">
                              <label htmlFor={`tz-${account.id}`}>
                                <Globe size={14} aria-hidden /> 记录时区
                              </label>
                              <InfoHint label="记录时区说明">
                                用于把游戏内记录时间对齐到卡池开放时间；国际服默认 UTC，可按所在地区修正。
                              </InfoHint>
                            </div>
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
                          </div>

                          <div className="account-field account-remember-field">
                            <div className="account-field-label">
                              <label>
                                <input
                                  type="checkbox"
                                  checked={account.rememberLinkEnabled}
                                  disabled={rememberMutation.isPending}
                                  onChange={(e) => rememberMutation.mutate({ id: account.id, enabled: e.target.checked })}
                                />
                                <span>记住链接</span>
                              </label>
                              <InfoHint label="记住链接说明">
                                通过 Windows 凭据管理器保存到失效；不写入数据库、设置或导出。
                              </InfoHint>
                            </div>
                            {account.hasRememberedLink && (
                              <Button
                                variant="ghost"
                                size="sm"
                                loading={clearRememberedMutation.isPending}
                                onClick={() => clearRememberedMutation.mutate(account.id)}
                              >
                                清除已记住的链接
                              </Button>
                            )}
                          </div>

                          {editing && (
                            <div className="account-rename">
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
                            </div>
                          )}

                          <div className="account-actions">
                            {!editing && (
                              <Button
                                variant="ghost"
                                size="sm"
                                icon={<Pencil size={14} />}
                                onClick={() => {
                                  setEditingId(account.id);
                                  setEditLabel(account.label);
                                }}
                              >
                                重命名
                              </Button>
                            )}
                            {!active && (
                              <Button variant="ghost" size="sm" onClick={() => setAccountId(account.id)}>
                                设为当前账号
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              icon={<Trash2 size={14} />}
                              className="account-delete"
                              onClick={() => setDeleteTarget(account)}
                            >
                              删除账号
                            </Button>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <section className="card" aria-labelledby="settings-data-title">
            <SectionHeading id="settings-data-title" title="数据" />
            <div className="settings-action-row">
              <Button variant="secondary" icon={<Upload size={15} />} onClick={() => openSync("file")}>
                导入记录
              </Button>
              <ActionMenu label="更多导入" icon={<History size={14} />} align="start" disabled={legacyBusy}>
                <MenuItem
                  title="粘贴链接"
                  description="使用官方唤取记录链接"
                  icon={<Link2 size={15} />}
                  onSelect={() => openSync("link")}
                />
                <MenuItem
                  title="同步旧版助手数据"
                  description="从旧版助手迁移已有记录"
                  icon={<History size={15} />}
                  disabled={!accountId}
                  onSelect={() => void syncLegacyData()}
                />
              </ActionMenu>
              <ActionMenu label="导出" icon={<Download size={14} />}>
                <MenuItem
                  title="完整备份"
                  description="迁移用，含账号标识与完整记录"
                  icon={<Download size={15} />}
                  onSelect={() => void exportBackup()}
                />
                <MenuItem
                  title="分享副本"
                  description="脱敏，不含链接与凭据；不能作为备份导入"
                  icon={<Download size={15} />}
                  disabled={!shareTarget}
                  onSelect={() => {
                    if (shareTarget) void exportShare(shareTarget);
                  }}
                />
              </ActionMenu>
            </div>

            {legacyError && (
              <InlineNotice tone="danger" title="旧版数据同步失败">
                {legacyError}
              </InlineNotice>
            )}

            <details className="settings-details">
              <summary>日志与自动同步</summary>
              <div className="settings-details-body">
                <LogSourceManager candidates={bootstrap.logCandidates} watchedPaths={bootstrap.watchedPaths} />
                <div className="toggle-list">
                  <div className="setting-toggle-row">
                    <label className="check-row toggle-row">
                      <input
                        type="checkbox"
                        checked={settings.autoSyncOnCapture}
                        disabled={settingsMutation.isPending}
                        onChange={(e) => settingsMutation.mutate({ autoSyncOnCapture: e.target.checked })}
                      />
                      <span><strong>捕获到新链接后自动同步</strong></span>
                    </label>
                    <InfoHint label="自动同步说明">关闭时保留提醒，由你确认后再同步。</InfoHint>
                  </div>
                  <div className="setting-toggle-row">
                    <label className="check-row toggle-row">
                      <input
                        type="checkbox"
                        checked={settings.cloudAutoAssist}
                        disabled={settingsMutation.isPending}
                        onChange={(e) => settingsMutation.mutate({ cloudAutoAssist: e.target.checked })}
                      />
                      <span><strong>云鸣潮自动导航辅助</strong></span>
                    </label>
                    <InfoHint label="云鸣潮自动导航说明">
                      仅在官方云鸣潮页面内尝试进入“工具 → 唤取记录”，失败会转为手动步骤。
                    </InfoHint>
                  </div>
                </div>
              </div>
            </details>
          </section>
        </div>

        <aside className="settings-side">
          <section className="card" aria-labelledby="settings-about-title">
            <SectionHeading id="settings-about-title" title="关于" />
            <dl className="about-meta">
              <div><dt>卡池数据</dt><dd>{catalog.catalogVersion}</dd></div>
              <div><dt>游戏版本</dt><dd>{catalog.gameVersion || "—"}</dd></div>
              <div><dt>数据更新</dt><dd>{formatDateTime(catalog.publishedAt)}</dd></div>
              <div><dt>收录卡池</dt><dd className="num">{formatNumber(catalog.bannersCount)} 个</dd></div>
              <div><dt>角色 / 武器</dt><dd className="num">{formatNumber(catalog.resonatorsCount)} / {formatNumber(catalog.weaponsCount)}</dd></div>
              <div><dt>内置图片</dt><dd className="num">{formatNumber(assets.builtinAssets)} 张</dd></div>
            </dl>

            <details className="settings-details">
              <summary>版权与素材来源</summary>
              <div className="settings-details-body">
                <p className="about-copyright">
                  {credits.copyright || "本应用是非商业同人工具，与库洛游戏不存在隶属、授权或认可关系。《鸣潮》名称、角色、武器与游戏美术归库洛游戏所有。"}
                </p>
                <div className="credit-sources">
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
                <p className="field-hint">{credits.removal}</p>
              </div>
            </details>

            <details className="settings-details">
              <summary>高级排查</summary>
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
              版本 v{bootstrap.appVersion} · 无遥测，抽卡记录与账号信息仅保存在本机。
            </p>
          </section>
        </aside>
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
