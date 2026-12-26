import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  Database,
  Globe,
  KeyRound,
  Pencil,
  Save,
  Trash2,
} from "lucide-react";
import { api, errorText } from "../lib/api";
import { useActiveAccount } from "../lib/app-context";
import { formatDateTime, formatNumber } from "../lib/format";
import type { Account, Bootstrap, Settings } from "../lib/types";
import { DataDialog } from "../components/DataDialog";
import { SourceLinks } from "../components/channels";
import {
  Button,
  ConfirmDialog,
  InfoHint,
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
  const queryClient = useQueryClient();
  const toast = useToast();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Account | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [dataOpen, setDataOpen] = useState(false);
  const [expandedAccountId, setExpandedAccountId] = useState<string | null>(accountId);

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

  const catalog = bootstrap.catalog;
  const assets = bootstrap.assets;
  const settings = bootstrap.settings;
  const credits = bootstrap.credits;

  return (
    <div className="page settings-page">
      <PageHeader title="设置" />

      <div className="settings-layout">
        <div className="settings-main">
          <section className="card" aria-labelledby="settings-accounts-title">
            <SectionHeading id="settings-accounts-title" title="账号" />
            {accounts.length === 0 ? (
              <InlineNotice tone="neutral" title="还没有账号">
                点击右上角「获取抽卡记录」，或到下方「管理数据」导入已有记录后，账号会显示在这里。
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
            <div className="data-entry-row">
              <div className="data-entry-copy">
                <strong>管理本地数据</strong>
                <p>导入已有记录、导出备份，以及卡池数据与图片工具。</p>
              </div>
              <Button variant="primary" icon={<Database size={15} />} onClick={() => setDataOpen(true)}>
                管理数据
              </Button>
            </div>

            <div className="auto-sync-block">
              <h3>自动同步</h3>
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
      >
        <p>将永久删除该账号在本机的以下数据：</p>
        <ul className="bullet-list">
          <li>全部抽卡原始记录与卡池归属缓存；</li>
          <li>该账号的同步记录与“最近完整同步”状态；</li>
          <li>内存中的链接以及 Windows 凭据管理器中该账号已记住的链接。</li>
        </ul>
        <p>不会删除：内置卡池数据、本地图片目录、应用设置与其它账号。删除不是物理擦除，建议先在 设置 → 数据 → 管理数据 导出完整备份。</p>
      </ConfirmDialog>

      {dataOpen && <DataDialog onClose={() => setDataOpen(false)} />}
    </div>
  );
}
