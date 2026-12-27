import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Cloud,
  FolderSearch,
  Link2,
  Lock,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import { api, errorText, onAppEvent } from "../lib/api";
import { useActiveAccount } from "../lib/app-context";
import type { SyncChannel } from "../lib/app-context";
import { formatDateTime } from "../lib/format";
import type { Bootstrap, Settings } from "../lib/types";
import { LogSourceManager, ManualLinkForm, PendingLinkCard } from "./channels";
import { CloudWizard } from "./CloudWizard";
import type { CloudCaptureInfo, CloudCapturePhase } from "./CloudWizard";
import { SyncGuide, guideActiveStep } from "./SyncGuide";
import { Button, InlineNotice, Modal, useToast } from "./ui";

const CHANNELS: Array<{ id: SyncChannel; label: string; icon: typeof FolderSearch; recommended?: boolean }> = [
  { id: "local", label: "本地日志", icon: FolderSearch, recommended: true },
  { id: "cloud", label: "云鸣潮", icon: Cloud },
  { id: "link", label: "粘贴唤取记录链接", icon: Link2 },
];

const INITIAL_GUIDE_STATE: Record<SyncChannel, boolean> = {
  local: true,
  cloud: true,
  link: true,
};

export function SyncDialog({
  open,
  initialChannel,
  onClose,
}: {
  open: boolean;
  initialChannel: SyncChannel;
  onClose: () => void;
}) {
  const { accountId, account, bootstrap } = useActiveAccount();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [channel, setChannel] = useState<SyncChannel>(initialChannel);
  const [cloudWatchError, setCloudWatchError] = useState<string | null>(null);
  const [localReady, setLocalReady] = useState(false);
  const [installOpened, setInstallOpened] = useState(false);
  const [browserOpened, setBrowserOpened] = useState(false);
  const [captureInfo, setCaptureInfo] = useState<CloudCaptureInfo | null>(null);
  const [captureInvalid, setCaptureInvalid] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastMessage, setLastMessage] = useState<{ result: string; message: string } | null>(null);
  const [collapsedGuides, setCollapsedGuides] = useState<Record<SyncChannel, boolean>>(INITIAL_GUIDE_STATE);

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
      setCloudWatchError(null);
      setLocalReady(false);
      setInstallOpened(false);
      setBrowserOpened(false);
      setCaptureInfo(null);
      setCaptureInvalid(false);
      setCollapsedGuides(INITIAL_GUIDE_STATE);
    }
  }, [open, initialChannel]);

  const settingsMutation = useMutation({
    mutationFn: (patch: Partial<Settings>) => api.updateSettings({ ...bootstrap.settings, ...patch }),
    onSuccess: (next) => {
      queryClient.setQueryData<Bootstrap>(["bootstrap"], (old) => (old ? { ...old, settings: next } : old));
      invalidate();
    },
    onError: (err) => toast.push(errorText(err), "error"),
  });

  const syncState = useQuery({
    queryKey: ["syncState", accountId],
    queryFn: () => api.getSyncState(accountId),
    enabled: open && Boolean(accountId),
    retry: false,
  });

  useEffect(() => {
    if (!open || channel !== "cloud") return;
    let cancelled = false;
    setCloudWatchError(null);
    setCaptureInvalid(false);
    void api.startCloudClipboardWatch().catch((err) => {
      if (!cancelled) setCloudWatchError(errorText(err));
    });
    return () => {
      cancelled = true;
      void api.stopCloudClipboardWatch().catch(() => {});
    };
  }, [open, channel]);

  useEffect(() => {
    if (!open) return;
    let disposed = false;
    const unsubs: Array<() => void> = [];
    const handlers: Array<[string, (payload: unknown) => void]> = [
      [
        "cloud://captured",
        (payload) => {
          const info = (payload ?? {}) as { playerIdMasked?: string };
          setCaptureInfo({ playerIdMasked: info.playerIdMasked ?? null, phase: "captured" });
          setCaptureInvalid(false);
          setLastMessage(null);
          setSyncError(null);
          setLocalReady(true);
          const current = queryClient.getQueryData<Bootstrap>(["bootstrap"]) ?? bootstrap;
          if (!current.settings.cloudBookmarkletReady) {
            void api
              .updateSettings({ ...current.settings, cloudBookmarkletReady: true })
              .then((next) => {
                queryClient.setQueryData<Bootstrap>(["bootstrap"], (old) =>
                  old ? { ...old, settings: next } : old,
                );
              })
              .catch(() => {});
          }
          toast.push("已从剪贴板识别到唤取记录链接。", "success");
          invalidate();
        },
      ],
      [
        "cloud://capture-invalid",
        () => {
          setCaptureInvalid(true);
        },
      ],
      [
        "sync://started",
        () => {
          setLastMessage(null);
          setSyncError(null);
          setCaptureInfo((prev) => (prev ? { ...prev, phase: "syncing" } : prev));
          invalidate();
        },
      ],
      [
        "sync://finished",
        (payload) => {
          const summary = (payload ?? {}) as { result?: string; message?: string };
          const result = summary.result ?? "";
          if (typeof summary.message === "string" && summary.message) {
            setLastMessage({ result, message: summary.message });
          }
          const phase: CloudCapturePhase =
            result === "full" ? "done" : result === "partial" ? "partial" : "failed";
          setCaptureInfo((prev) => (prev ? { ...prev, phase } : prev));
          invalidate();
        },
      ],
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
      if (text.includes("link_missing") || text.includes("未捕获")) {
        setSyncError("还没有捕获到有效的唤取记录链接，请先在游戏内打开一次 唤取 → 唤取记录，或改用其它方式。");
      } else if (text.includes("sync_busy")) {
        setSyncError("已有同步正在进行，请稍候。");
      } else {
        setSyncError(text);
      }
    },
  });

  const data = syncState.data;
  const pending = data?.pendingLink ?? bootstrap.pendingLinks[0] ?? null;
  const linkReady = data?.linkReady ?? Boolean(account && (account.hasActiveLink || account.hasRememberedLink));
  const syncBusy = Boolean(data?.syncBusy) || syncMutation.isPending;
  const activeStep = guideActiveStep(Boolean(pending));
  const bookmarkletReady = localReady || bootstrap.settings.cloudBookmarkletReady;
  const toggleGuide = (target: SyncChannel) => {
    setCollapsedGuides((current) => ({ ...current, [target]: !current[target] }));
  };

  async function openCloudPage() {
    try {
      await api.openCloudPage();
      setBrowserOpened(true);
      toast.push("已在系统浏览器打开官方云鸣潮，请在浏览器中登录。", "success");
    } catch (err) {
      toast.push(errorText(err), "error");
    }
  }

  async function openCloudHelper() {
    try {
      await api.openCloudBookmarkletHelper();
      setInstallOpened(true);
      toast.push("已打开安装页，请把「鸣潮取链」拖到浏览器收藏栏。", "success");
    } catch (err) {
      toast.push(errorText(err), "error");
    }
  }

  function confirmBookmarkletReady() {
    setLocalReady(true);
    if (!bootstrap.settings.cloudBookmarkletReady) {
      settingsMutation.mutate({ cloudBookmarkletReady: true });
    }
    toast.push("已完成设置，以后直接打开云鸣潮即可。", "success");
  }

  if (!open) return null;
  return (
    <Modal open={open} onClose={onClose} title={account ? `获取抽卡记录 · ${account.label}` : "获取抽卡记录"} width={820}>
      <div className="sync-dialog">
        {account && (
          <div className="sync-dialog-status">
            <div>
              <strong>{account.regionLabel} · 玩家 {account.playerIdMasked}</strong>
              <span className="muted small">最近完整同步 {formatDateTime(account.lastFullSyncAt)}</span>
            </div>
            <div className="sync-dialog-status-actions">
              {linkReady && !pending && (
                <Button
                  variant="primary"
                  size="sm"
                  icon={<RefreshCw size={14} />}
                  loading={syncMutation.isPending}
                  onClick={() => accountId && syncMutation.mutate("manual")}
                >
                  立即同步
                </Button>
              )}
              {pending && <span className="badge badge-accent">待确认唤取记录链接</span>}
            </div>
          </div>
        )}

        {!account && (
          <InlineNotice tone="info" title="第一次使用">
            在游戏内打开一次 唤取 → 唤取记录，回到这里点“重新扫描日志”即可自动捕获。也可以用云鸣潮或粘贴唤取记录链接。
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
                {item.recommended && <span className="sync-rec">推荐</span>}
              </button>
            );
          })}
        </div>

        <div className="sync-panel" role="tabpanel">
          {channel === "local" && (
            <SyncGuide
              channel="local"
              activeStep={activeStep}
              collapsed={collapsedGuides.local}
              onToggle={() => toggleGuide("local")}
            >
              <LogSourceManager
                candidates={data?.logCandidates ?? bootstrap.logCandidates}
                watchedPaths={data?.watchedPaths ?? bootstrap.watchedPaths}
                showIntro={false}
              />
            </SyncGuide>
          )}

          {channel === "cloud" && (
            <CloudWizard
              ready={bookmarkletReady}
              installOpened={installOpened}
              browserOpened={browserOpened}
              pending={Boolean(pending)}
              capture={captureInfo}
              invalidLink={captureInvalid}
              watchError={cloudWatchError}
              onOpenHelper={() => void openCloudHelper()}
              onConfirmReady={confirmBookmarkletReady}
              onOpenCloud={() => void openCloudPage()}
              onManualCaptured={() => invalidate()}
            />
          )}

          {channel === "link" && (
            <SyncGuide
              channel="link"
              activeStep={activeStep}
              collapsed={collapsedGuides.link}
              onToggle={() => toggleGuide("link")}
            >
              <ManualLinkForm onCaptured={() => invalidate()} />
            </SyncGuide>
          )}

        </div>

        <p className="sync-dialog-foot">
          <Lock size={14} aria-hidden />
          <span>应用不读取账号密码、不抓包、不修改游戏文件。云鸣潮页面在你的系统浏览器中打开，应用只在云鸣潮面板打开时读取剪贴板中的合法链接；唤取记录链接与抽卡记录只保存在本机。</span>
        </p>
      </div>
    </Modal>
  );
}
