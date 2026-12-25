import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Cloud,
  FileUp,
  FolderSearch,
  Link2,
  Lock,
  MonitorSmartphone,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import { api, errorText, onAppEvent } from "../lib/api";
import { useActiveAccount } from "../lib/app-context";
import type { SyncChannel } from "../lib/app-context";
import { formatDateTime } from "../lib/format";
import {
  ImportPanel,
  LogSourceManager,
  ManualLinkForm,
  PendingLinkCard,
} from "./channels";
import { Button, ConfirmDialog, InlineNotice, Modal, useToast } from "./ui";

const CHANNELS: Array<{ id: SyncChannel; label: string; icon: typeof FolderSearch }> = [
  { id: "local", label: "本地日志", icon: FolderSearch },
  { id: "cloud", label: "云鸣潮", icon: Cloud },
  { id: "link", label: "粘贴链接", icon: Link2 },
  { id: "file", label: "导入文件", icon: FileUp },
];

export function SyncDialog({
  open,
  initialChannel,
  onClose,
}: {
  open: boolean;
  initialChannel: SyncChannel;
  onClose: () => void;
}) {
  const { accountId, accounts, account, bootstrap } = useActiveAccount();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [channel, setChannel] = useState<SyncChannel>(initialChannel);
  const [cloudConfirm, setCloudConfirm] = useState(false);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudNotice, setCloudNotice] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastMessage, setLastMessage] = useState<{ result: string; message: string } | null>(null);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
    void queryClient.invalidateQueries({ queryKey: ["syncState"] });
    void queryClient.invalidateQueries({ queryKey: ["gachaSummary"] });
    void queryClient.invalidateQueries({ queryKey: ["codex"] });
  };

  useEffect(() => {
    if (open) {
      setChannel(initialChannel);
      setSyncError(null);
      setLastMessage(null);
    }
  }, [open, initialChannel]);

  const syncState = useQuery({
    queryKey: ["syncState", accountId],
    queryFn: () => api.getSyncState(accountId),
    enabled: open && Boolean(accountId),
    retry: false,
  });

  useEffect(() => {
    if (!open) return;
    let disposed = false;
    const unsubs: Array<() => void> = [];
    const handlers: Array<[string, (payload: unknown) => void]> = [
      [
        "cloud://blocked",
        (payload) => {
          const host = (payload as { host?: string } | null)?.host ?? "未知域名";
          setCloudNotice(`已拦截非官方页面（${host}），请只在官方云鸣潮页面内操作。`);
          invalidate();
        },
      ],
      [
        "cloud://manual-needed",
        () => {
          setCloudNotice("请在弹出的云鸣潮窗口中手动点击 工具 → 唤取记录。");
          invalidate();
        },
      ],
      [
        "cloud://captured",
        () => {
          setCloudNotice(null);
          setChannel("local");
          toast.push("已从云鸣潮页面捕获唤取记录链接，请在顶部确认并同步。", "success");
          invalidate();
        },
      ],
      ["cloud://closed", () => invalidate()],
      ["cloud://opened", () => { setCloudNotice(null); invalidate(); }],
      ["cloud://host", () => invalidate()],
      ["gacha://link-captured", () => invalidate()],
    ];
    void (async () => {
      for (const [name, handler] of handlers) {
        const un = await onAppEvent(name, handler);
        if (disposed) un();
        else unsubs.push(un);
      }
    })();
    return () => {
      disposed = true;
      unsubs.forEach((un) => un());
    };
  }, [open]);

  const syncMutation = useMutation({
    mutationFn: (provider: string) => api.startSync(accountId as string, provider),
    onSuccess: (summary) => {
      setSyncError(null);
      setLastMessage({ result: summary.result, message: summary.message });
      invalidate();
      toast.push(summary.message, summary.result === "full" ? "success" : summary.result === "partial" ? "info" : "error");
    },
    onError: (error) => {
      const text = errorText(error);
      if (text.includes("link_missing") || text.includes("未捕获") || text.includes("link")) {
        setSyncError("还没有捕获到有效链接，请先在游戏内打开一次 唤取 → 唤取记录，或改用其它方式。");
      } else if (text.includes("sync_busy")) {
        setSyncError("已有同步正在进行，请稍候。");
      } else {
        setSyncError(text);
      }
    },
  });

  const data = syncState.data;
  const pending = data?.pendingLink ?? bootstrap.pendingLinks[0] ?? null;
  const cloud = data?.cloud ?? bootstrap.cloud;
  const linkReady = data?.linkReady ?? Boolean(account && (account.hasActiveLink || account.hasRememberedLink));
  const syncBusy = Boolean(data?.syncBusy) || syncMutation.isPending;
  const cloudOpen = Boolean(cloud.open);

  async function openCloud() {
    setCloudBusy(true);
    try {
      await api.openCloudWindow();
      setCloudConfirm(false);
      setCloudNotice(null);
      toast.push("已打开云鸣潮窗口，请在官方页面内自行登录。", "success");
      invalidate();
    } catch (err) {
      const text = errorText(err);
      setCloudConfirm(false);
      toast.push(text.includes("cloud_already_open") ? "云鸣潮窗口已经打开。" : text, "error");
    } finally {
      setCloudBusy(false);
    }
  }

  async function closeCloud() {
    try {
      await api.closeCloudWindow();
      setCloudNotice(null);
      invalidate();
    } catch (err) {
      toast.push(errorText(err), "error");
    }
  }

  if (!open) return null;
  return (
    <>
      <Modal open={open} onClose={onClose} title={account ? `同步记录 · ${account.label}` : "同步记录"} width={820}>
        <div className="sync-dialog">
          {account && (
            <div className="sync-dialog-status">
              <div>
                <strong>{account.regionLabel} · 玩家 {account.playerIdMasked}</strong>
                <span className="muted small">最近完整同步 {formatDateTime(account.lastFullSyncAt)}</span>
              </div>
              <div className="sync-dialog-status-actions">
                {linkReady && (
                  <Button
                    variant="primary"
                    size="sm"
                    icon={<RefreshCw size={14} />}
                    loading={syncMutation.isPending}
                    onClick={() => accountId && syncMutation.mutate(pending?.origin ?? "manual")}
                  >
                    立即同步
                  </Button>
                )}
                {pending && <span className="badge badge-accent">待确认链接</span>}
              </div>
            </div>
          )}

          {!account && (
            <InlineNotice tone="info" title="第一次使用">
              在游戏内打开一次 唤取 → 唤取记录，回到这里点“重新扫描日志”即可自动捕获；也可以用云鸣潮、粘贴链接或导入已有记录。
            </InlineNotice>
          )}

          {syncBusy && (
            <InlineNotice tone="info" icon={<RefreshCw size={15} className="spin" />} title="正在同步">
              正在拉取最新记录，已有数据不会被清空。
            </InlineNotice>
          )}
          {lastMessage && (
            <InlineNotice
              tone={lastMessage.result === "full" ? "info" : "amber"}
              icon={lastMessage.result === "full" ? <CheckCircle2 size={15} /> : <TriangleAlert size={15} />}
              title={lastMessage.result === "full" ? "同步完成" : "同步部分完成"}
            >
              {lastMessage.message}
            </InlineNotice>
          )}
          {syncError && (
            <InlineNotice tone="amber" title="需要下一步操作">
              {syncError}
            </InlineNotice>
          )}

          {pending && (
            <PendingLinkCard
              pending={pending}
              onSynced={(summary) => {
                setSyncError(null);
                setLastMessage({ result: summary.result, message: summary.message });
                invalidate();
              }}
              onDismissed={() => invalidate()}
            />
          )}

          <div className="sync-tabs" role="tablist" aria-label="选择同步方式">
            {CHANNELS.map((item) => {
              const Icon = item.icon;
              const active = channel === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`sync-tab ${active ? "is-active" : ""}`}
                  onClick={() => setChannel(item.id)}
                >
                  <Icon size={15} aria-hidden />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="sync-panel" role="tabpanel">
            {channel === "local" && (
              <>
                <div className="sync-panel-head">
                  <div>
                    <h3>本地日志（推荐）</h3>
                    <p>在游戏里打开一次 唤取 → 唤取记录，应用会自动识别链接并提示同步。</p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<RefreshCw size={14} />}
                    onClick={async () => {
                      try {
                        await api.refreshLogCandidates();
                        invalidate();
                        toast.push("已重新扫描本地日志位置。", "info");
                      } catch (err) {
                        toast.push(errorText(err), "error");
                      }
                    }}
                  >
                    重新扫描日志
                  </Button>
                </div>
                <LogSourceManager
                  candidates={data?.logCandidates ?? bootstrap.logCandidates}
                  watchedPaths={data?.watchedPaths ?? bootstrap.watchedPaths}
                />
              </>
            )}

            {channel === "cloud" && (
              <>
                <div className="sync-panel-head">
                  <div>
                    <h3>云鸣潮</h3>
                    <p>没有本地客户端时使用。登录完全在官方页面内完成，应用不会读取账号、密码或验证码。</p>
                  </div>
                </div>
                {cloudOpen ? (
                  <div className="cloud-box">
                    <div className="cloud-host">
                      <MonitorSmartphone size={16} aria-hidden />
                      <span>当前官方页面：</span>
                      <strong>{cloud.host ?? "读取中…"}</strong>
                    </div>
                    {cloudNotice && (
                      <InlineNotice tone="amber" icon={<TriangleAlert size={15} />} title="需要手动完成一步">
                        {cloudNotice}
                      </InlineNotice>
                    )}
                    <ol className="manual-steps">
                      <li>在弹出的窗口中自行登录官方云鸣潮页面。</li>
                      <li>点击 <strong>工具 → 唤取记录</strong>；应用会在识别到记录页后自动捕获链接。</li>
                      <li>捕获后回到这里确认同步即可。</li>
                    </ol>
                    <Button variant="secondary" size="sm" onClick={closeCloud}>关闭云窗口</Button>
                  </div>
                ) : (
                  <div className="cloud-box">
                    <ul className="bullet-list cloud-notes">
                      <li>云鸣潮不支持多端同时在线，在工具内登录可能挤掉其它云会话。</li>
                      <li>应用使用独立隔离窗口，不与系统浏览器共享登录状态，关闭窗口即清理会话数据。</li>
                      <li>只辅助进入“工具 → 唤取记录”，不会自动填写登录信息或跳过验证码。</li>
                    </ul>
                    <Button variant="primary" icon={<Cloud size={16} />} onClick={() => setCloudConfirm(true)}>
                      打开云鸣潮窗口
                    </Button>
                  </div>
                )}
              </>
            )}

            {channel === "link" && (
              <>
                <div className="sync-panel-head">
                  <div>
                    <h3>粘贴官方链接</h3>
                    <p>从游戏内复制的唤取记录链接可以直接粘贴到这里，只接受官方唤取记录链接。</p>
                  </div>
                </div>
                <ManualLinkForm onCaptured={() => invalidate()} />
              </>
            )}

            {channel === "file" && (
              <>
                <div className="sync-panel-head">
                  <div>
                    <h3>导入已有记录</h3>
                    <p>支持本应用完整备份或 WuWa Tracker 导出文件，导入前会展示预览。</p>
                  </div>
                </div>
                <ImportPanel
                  accounts={accounts}
                  onDone={() => {
                    invalidate();
                    toast.push("导入完成。", "success");
                  }}
                />
              </>
            )}
          </div>

          <p className="sync-dialog-foot">
            <Lock size={14} aria-hidden />
            <span>不读取账号密码、不抓包、不修改游戏文件；链接与记录只保存在本机。</span>
          </p>
        </div>
      </Modal>

      <ConfirmDialog
        open={cloudConfirm}
        title="使用云鸣潮"
        confirmLabel="打开云窗口"
        cancelLabel="取消"
        busy={cloudBusy}
        onCancel={() => setCloudConfirm(false)}
        onConfirm={openCloud}
      >
        <p>云鸣潮会话与原设备可能互斥，在工具内登录可能挤掉其它云会话。</p>
        <ul className="bullet-list">
          <li>登录、验证码与协议确认由你在官方页面内完成，应用不读取输入内容。</li>
          <li>使用独立隔离窗口，关闭窗口或捕获完成后清理站点数据。</li>
          <li>只辅助进入“工具 → 唤取记录”，不绕过验证码、排队或任何限制。</li>
        </ul>
      </ConfirmDialog>
    </>
  );
}
