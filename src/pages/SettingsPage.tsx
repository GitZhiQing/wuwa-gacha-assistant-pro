import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Database,
  FolderOpen,
  Info,
  KeyRound,
  Pencil,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { api, errorText, pickDataDirectory } from "../lib/api";
import { useActiveAccount } from "../lib/app-context";
import { formatDateTime, formatNumber } from "../lib/format";
import type { Account, Bootstrap, Settings } from "../lib/types";
import { DataDialog } from "../components/DataDialog";
import { BrandMark } from "../components/Shell";
import { SourceLinks } from "../components/channels";
import {
  Button,
  ConfirmDialog,
  InlineNotice,
  Modal,
  PageHeader,
  SectionHeading,
  Select,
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
    case "官方":
      return "官方";
    case "community":
    case "community-wiki":
    case "community-cross-check":
    case "社区":
      return "社区";
    default:
      return "其他";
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
  const [dataDirTarget, setDataDirTarget] = useState<string | null>(null);
  const [dataDirMode, setDataDirMode] = useState<"migrate" | "fresh">("migrate");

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

  const dataDirMutation = useMutation({
    mutationFn: ({ dir, mode }: { dir: string; mode: "migrate" | "fresh" }) =>
      api.changeDataDir(dir, mode),
    onSuccess: async (nextDir) => {
      setDataDirTarget(null);
      queryClient.setQueryData<Bootstrap>(["bootstrap"], (old) =>
        old ? { ...old, dataDir: nextDir } : old,
      );
      toast.push("数据目录已更新，正在重启应用…", "success");
      try {
        await api.restartApp();
      } catch (err) {
        toast.push(`应用未能自动重启，请手动关闭并重新打开：${errorText(err)}`, "error");
      }
    },
    onError: (err) => toast.push(errorText(err), "error"),
  });

  async function chooseDataDirectory() {
    try {
      const dir = await pickDataDirectory();
      if (!dir) return;
      setDataDirMode("migrate");
      setDataDirTarget(dir);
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

  const catalog = bootstrap.catalog;
  const assets = bootstrap.assets;
  const settings = bootstrap.settings;
  const credits = bootstrap.credits;

  return (
    <div className="page settings-page">
      <PageHeader title="应用设置" />

      <div className="settings-layout">
        <section className="card settings-card" aria-label="设置">
          <section className="settings-section" aria-labelledby="settings-accounts-title">
            <SectionHeading id="settings-accounts-title" title="账号" icon={<UserRound size={18} />} />
            {accounts.length === 0 ? (
              <InlineNotice tone="neutral" title="还没有账号">
                回到「数据」页点击右上角「获取抽卡记录」，或到下方「管理数据」导入已有记录后，账号会显示在这里。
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
                    <article key={account.id} className={`account-item ${active ? "is-active" : ""}`}>
                      <div className="account-head">
                        <span className={`account-status-dot ${active ? "is-current" : ""}`} aria-hidden />
                        <div className="account-identity">
                          <div className="account-name-row">
                            {editing ? (
                              <>
                                <input
                                  id={`label-${account.id}`}
                                  className="input account-name-input"
                                  aria-label="账号名称"
                                  value={editLabel}
                                  maxLength={40}
                                  disabled={labelMutation.isPending}
                                  onChange={(e) => setEditLabel(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") labelMutation.mutate({ id: account.id, label: editLabel });
                                    if (e.key === "Escape") setEditingId(null);
                                  }}
                                  autoFocus
                                />
                                <button
                                  type="button"
                                  className="account-name-action is-confirm"
                                  aria-label="确认重命名"
                                  title="确认"
                                  disabled={!editLabel.trim() || labelMutation.isPending}
                                  onClick={() => labelMutation.mutate({ id: account.id, label: editLabel })}
                                >
                                  <Check size={15} aria-hidden />
                                </button>
                                <button
                                  type="button"
                                  className="account-name-action"
                                  aria-label="取消重命名"
                                  title="取消"
                                  disabled={labelMutation.isPending}
                                  onClick={() => setEditingId(null)}
                                >
                                  <X size={15} aria-hidden />
                                </button>
                              </>
                            ) : (
                              <>
                                <strong className="account-name-text" title={account.label}>{account.label}</strong>
                                <button
                                  type="button"
                                  className="account-rename-icon"
                                  aria-label={`重命名账号「${account.label}」`}
                                  title="重命名"
                                  onClick={() => {
                                    setEditingId(account.id);
                                    setEditLabel(account.label);
                                  }}
                                >
                                  <Pencil size={13} aria-hidden />
                                </button>
                              </>
                            )}
                            {active && <span className="account-current">当前</span>}
                            {account.hasRememberedLink && (
                              <span className="account-remembered" title="已保存唤取记录链接">
                                <KeyRound size={13} aria-hidden />
                                <span className="sr-only">已保存唤取记录链接</span>
                              </span>
                            )}
                            {!account.hasActiveLink && !account.hasRememberedLink && (
                              <span className="account-offline">需重新连接</span>
                            )}
                          </div>
                          <span className="account-meta">
                            {account.regionLabel} · 玩家 {account.playerIdMasked} · {formatNumber(account.recordCount)} 条记录
                          </span>
                        </div>
                      </div>

                      <div className="settings-row account-timezone-row">
                        <div className="settings-row-copy">
                          <label htmlFor={`tz-${account.id}`} className="settings-row-title">记录时区</label>
                          <p className="settings-row-desc">
                            用于对齐记录时间与卡池开放时间；国际服默认使用 UTC，可按所在地区调整。
                          </p>
                        </div>
                        <Select
                          id={`tz-${account.id}`}
                          className="timezone-select"
                          ariaLabel="记录时区"
                          value={account.timezone}
                          disabled={timezoneMutation.isPending}
                          onChange={(timezone) => timezoneMutation.mutate({ id: account.id, timezone })}
                          options={tzOptions.map((tz) => ({ value: tz.value, label: tz.label }))}
                          minMenuWidth={200}
                        />
                      </div>

                      <div className="account-foot">
                        <span className="account-last-sync">最近完整同步 {formatDateTime(account.lastFullSyncAt)}</span>
                        <div className="account-actions">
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
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <section className="settings-section" aria-labelledby="settings-data-title">
            <SectionHeading id="settings-data-title" title="数据" icon={<Database size={18} />} />
            <div className="settings-list">
              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong className="settings-row-title">数据管理</strong>
                  <p className="settings-row-desc">
                    导入已有记录、导出完整备份或分享副本，并管理卡池数据和本地图片。
                  </p>
                </div>
                <Button variant="primary" icon={<Database size={15} />} onClick={() => setDataOpen(true)}>
                  管理数据
                </Button>
              </div>

              <div className="settings-row">
                <div className="settings-row-copy">
                  <div className="settings-row-title-inline">
                    <strong className="settings-row-title">数据目录</strong>
                    <span className="data-dir-path" title={bootstrap.dataDir}>
                      {bootstrap.dataDir}
                    </span>
                  </div>
                  <p className="settings-row-desc">
                    应用数据的保存位置；更改时可选择迁移现有数据或从头开始，旧目录中的文件会保留。
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<FolderOpen size={14} />}
                  onClick={() => void chooseDataDirectory()}
                >
                  更改目录
                </Button>
              </div>

              <div className="settings-row">
                <div className="settings-row-copy">
                  <label htmlFor="setting-auto-sync" className="settings-row-title">
                    自动同步
                  </label>
                  <p className="settings-row-desc">
                    捕获到新的唤取记录链接后自动同步；关闭时会在同步前先提醒，由你确认。
                  </p>
                </div>
                <label className="switch-row">
                  <input
                    id="setting-auto-sync"
                    type="checkbox"
                    checked={settings.autoSyncOnCapture}
                    disabled={settingsMutation.isPending}
                    onChange={(e) => settingsMutation.mutate({ autoSyncOnCapture: e.target.checked })}
                  />
                  <span className="switch-track" aria-hidden />
                </label>
              </div>

              <div className="settings-row">
                <div className="settings-row-copy">
                  <label htmlFor="setting-cloud-assist" className="settings-row-title">
                    云鸣潮导航
                  </label>
                  <p className="settings-row-desc">
                    在官方云鸣潮窗口内自动尝试进入「工具 → 唤取记录」，失败时会提示手动完成。
                  </p>
                </div>
                <label className="switch-row">
                  <input
                    id="setting-cloud-assist"
                    type="checkbox"
                    checked={settings.cloudAutoAssist}
                    disabled={settingsMutation.isPending}
                    onChange={(e) => settingsMutation.mutate({ cloudAutoAssist: e.target.checked })}
                  />
                  <span className="switch-track" aria-hidden />
                </label>
              </div>
            </div>
          </section>

          <section className="settings-section settings-about-card" aria-labelledby="settings-about-title">
          <SectionHeading id="settings-about-title" title="关于" icon={<Info size={18} />} />
          <div className="about-brand">
            <span className="about-logo" aria-hidden="true"><BrandMark /></span>
            <div className="about-brand-copy">
              <strong>鸣潮抽卡助手</strong>
              <span>本地优先的抽卡记录分析工具</span>
            </div>
            <span className="about-version">v{bootstrap.appVersion}</span>
          </div>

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
            无遥测，抽卡记录与账号信息仅保存在本机。
          </p>
          </section>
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
      >
        <p>将永久删除该账号在本机的以下数据：</p>
        <ul className="bullet-list">
          <li>全部抽卡原始记录与卡池归属缓存；</li>
          <li>该账号的同步记录与“最近完整同步”状态；</li>
          <li>内存中的唤取记录链接，以及 Windows 凭据管理器中该账号已保存的唤取记录链接。</li>
        </ul>
        <p>不会删除：内置卡池数据、本地图片目录、应用设置与其它账号。删除不是物理擦除，建议先在 设置 → 数据 → 管理数据 导出完整备份。</p>
      </ConfirmDialog>

      <Modal
        open={dataDirTarget !== null}
        onClose={dataDirMutation.isPending ? () => undefined : () => setDataDirTarget(null)}
        title="更改数据存储目录"
        width={560}
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => setDataDirTarget(null)}
              disabled={dataDirMutation.isPending}
            >
              取消
            </Button>
            <Button
              variant="primary"
              loading={dataDirMutation.isPending}
              onClick={() => {
                if (!dataDirTarget) return;
                dataDirMutation.mutate({ dir: dataDirTarget, mode: dataDirMode });
              }}
            >
              确认更改并重启
            </Button>
          </>
        }
      >
        <div className="data-dir-dialog">
          <div className="data-dir-target-wrap">
            <span className="field-label">新目录</span>
            <code className="data-dir-target">{dataDirTarget}</code>
          </div>
          <fieldset className="data-dir-options">
            <legend>如何处理现有数据？</legend>
            <label className={`data-dir-option ${dataDirMode === "migrate" ? "is-active" : ""}`}>
              <input
                type="radio"
                name="data-dir-mode"
                value="migrate"
                checked={dataDirMode === "migrate"}
                disabled={dataDirMutation.isPending}
                onChange={() => setDataDirMode("migrate")}
              />
              <span className="data-dir-option-copy">
                <strong>迁移现有数据</strong>
                <span>复制账号、设置和本地图片到新目录，然后重启应用。旧目录的数据会保留。</span>
              </span>
            </label>
            <label className={`data-dir-option ${dataDirMode === "fresh" ? "is-active" : ""}`}>
              <input
                type="radio"
                name="data-dir-mode"
                value="fresh"
                checked={dataDirMode === "fresh"}
                disabled={dataDirMutation.isPending}
                onChange={() => setDataDirMode("fresh")}
              />
              <span className="data-dir-option-copy">
                <strong>从头开始</strong>
                <span>不复制现有数据，重启后在新目录以空白状态开始。旧目录的数据会保留。</span>
              </span>
            </label>
          </fieldset>
          <p className="field-hint">所选目录必须是空文件夹。更改后应用会自动重启。</p>
        </div>
      </Modal>

      {dataOpen && <DataDialog onClose={() => setDataOpen(false)} />}
    </div>
  );
}
