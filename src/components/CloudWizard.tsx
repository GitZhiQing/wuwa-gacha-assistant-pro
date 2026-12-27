import { useState } from "react";
import { Bookmark, Check, CheckCircle2, ChevronDown, Globe, Info } from "lucide-react";
import { ManualLinkForm } from "./channels";
import { Button, InlineNotice } from "./ui";

export type CloudCapturePhase = "captured" | "syncing" | "done" | "partial" | "failed";

export interface CloudCaptureInfo {
  playerIdMasked?: string | null;
  phase: CloudCapturePhase;
}

interface CloudWizardProps {
  ready: boolean;
  installOpened: boolean;
  browserOpened: boolean;
  pending: boolean;
  capture: CloudCaptureInfo | null;
  invalidLink: boolean;
  watchError: string | null;
  onOpenHelper: () => void;
  onConfirmReady: () => void;
  onOpenCloud: () => void;
  onManualCaptured: () => void;
}

export function CloudWizard({
  ready,
  installOpened,
  browserOpened,
  pending,
  capture,
  invalidLink,
  watchError,
  onOpenHelper,
  onConfirmReady,
  onOpenCloud,
  onManualCaptured,
}: CloudWizardProps) {
  const [showManual, setShowManual] = useState(false);
  const captured = Boolean(capture) && !invalidLink;
  const step1Class = ready ? "is-done" : "is-active";
  const step2Class = ready ? (browserOpened || captured ? "is-done" : "is-active") : "is-upcoming";
  const step3Class = captured
    ? "is-success"
    : pending
      ? "is-done"
      : ready && browserOpened
        ? "is-active"
        : "is-upcoming";
  const waitText = pending
    ? "已识别到链接，请在上方确认并同步。"
    : ready
      ? "等待链接… 回到本窗口会自动识别。"
      : "添加「鸣潮取链」按钮后，这里会自动等待链接。";
  const playerPrefix = capture?.playerIdMasked ? `玩家 ${capture.playerIdMasked} · ` : "";
  const captureTitle = capture?.phase === "done" ? "已识别并同步完成" : "已识别到唤取记录链接";
  const captureDetail = (() => {
    if (!capture) return "";
    switch (capture.phase) {
      case "syncing":
        return `${playerPrefix}正在同步最新抽卡记录…`;
      case "done":
        return `${playerPrefix}记录已更新。`;
      case "partial":
        return `${playerPrefix}同步部分完成，详情见上方提示。`;
      case "failed":
        return `${playerPrefix}同步未完成，详情见上方提示。`;
      default:
        return pending
          ? `${playerPrefix}请在上方确认并同步。`
          : `${playerPrefix}链接已交给抽卡助手，可点击上方「立即同步」。`;
    }
  })();

  return (
    <div className="cloud-wizard">
      <div className="cloud-wizard-top">
        <Info size={13} aria-hidden />
        <span>适合：没装客户端，或本地日志不可用 · 设置只需一次</span>
      </div>

      <section className={`cloud-step ${step1Class}`}>
        <div className="cloud-step-head">
          <span className="cloud-step-num" aria-hidden>{ready ? <Check size={12} /> : "1"}</span>
          <strong>添加「鸣潮取链」按钮</strong>
          <span className="cloud-step-tag">仅需一次</span>
        </div>
        {ready ? (
          <div className="cloud-step-done">
            <span><Check size={13} aria-hidden /> 已添加到浏览器收藏栏</span>
            <button type="button" className="cloud-text-link" onClick={onOpenHelper}>重新打开安装页</button>
          </div>
        ) : (
          <>
            <p className="cloud-step-desc">
              它是浏览器收藏栏里的一个小按钮。以后在云鸣潮页面点一下，就会把抽卡记录地址交给助手。不需要安装插件，也可以随时删除。
            </p>
            <p className="cloud-step-hint">
              打开安装页后，按住 <strong>「鸣潮取链」</strong> 按钮，拖到浏览器顶部的收藏栏。
            </p>
            {installOpened && (
              <InlineNotice tone="info" title="安装页已打开">
                在浏览器里把按钮拖到收藏栏后，回到这里点「我已添加好」。
              </InlineNotice>
            )}
            <div className="cloud-step-actions">
              <Button
                variant={installOpened ? "secondary" : "primary"}
                icon={<Bookmark size={15} />}
                onClick={onOpenHelper}
              >
                {installOpened ? "重新打开安装页" : "打开安装页"}
              </Button>
              <Button variant={installOpened ? "primary" : "secondary"} onClick={onConfirmReady}>
                我已添加好
              </Button>
            </div>
          </>
        )}
      </section>

      <section className={`cloud-step ${step2Class}`}>
        <div className="cloud-step-head">
          <span className="cloud-step-num" aria-hidden>{step2Class === "is-done" ? <Check size={12} /> : "2"}</span>
          <strong>打开云鸣潮并登录</strong>
        </div>
        <p className="cloud-step-desc">用系统默认浏览器打开官方云鸣潮，在官方页面完成登录。</p>
        <div className="cloud-step-actions">
          <Button
            variant={ready && !browserOpened ? "primary" : "secondary"}
            icon={<Globe size={15} />}
            onClick={onOpenCloud}
          >
            {browserOpened ? "重新打开官方云鸣潮" : "打开官方云鸣潮"}
          </Button>
        </div>
        {browserOpened && !pending && (
          <p className="cloud-step-hint">浏览器已打开：登录完成后继续第 3 步。</p>
        )}
        {!browserOpened && (
          <p className="cloud-step-hint">如果浏览器里已经打开了云鸣潮，可以直接做第 3 步，不需要重新打开。</p>
        )}
      </section>

      <section className={`cloud-step ${step3Class}`}>
        <div className="cloud-step-head">
          <span className="cloud-step-num" aria-hidden>{pending || captured ? <Check size={12} /> : "3"}</span>
          <strong>获取抽卡记录</strong>
        </div>
        <p className="cloud-step-desc">
          在云鸣潮页面点 <strong>工具 → 唤取记录</strong>，然后点浏览器收藏栏里的 <strong>「鸣潮取链」</strong> 按钮。
        </p>
        {captured ? (
          <div className="cloud-capture-success" role="status" aria-live="polite">
            <CheckCircle2 size={16} aria-hidden />
            <div className="cloud-capture-copy">
              <strong>{captureTitle}</strong>
              <span>{captureDetail}</span>
            </div>
          </div>
        ) : (
          <div className="cloud-watch">
            <span className="cloud-watch-dot" aria-hidden />
            <span>{waitText}</span>
          </div>
        )}
        {invalidLink && (
          <InlineNotice tone="amber" title="检测到剪贴板变化">
            剪贴板里像是唤取记录链接，但内容不完整或不是官方链接。请在云鸣潮里重新进入 工具 → 唤取记录，再点一次「鸣潮取链」。
          </InlineNotice>
        )}
        {watchError && (
          <InlineNotice tone="amber" title="无法监听剪贴板">
            你仍可复制合法链接后手动粘贴，或重新打开安装页确认按钮已添加。
          </InlineNotice>
        )}
        <div className="cloud-fallback">
          <button
            type="button"
            className="cloud-text-link"
            aria-expanded={showManual}
            onClick={() => setShowManual((value) => !value)}
          >
            {showManual ? "收起手动粘贴" : "没反应？手动粘贴链接"}
          </button>
          {showManual && <ManualLinkForm onCaptured={onManualCaptured} />}
        </div>
      </section>

      <details className="sync-help">
        <summary>卡在这一步？<ChevronDown size={13} aria-hidden /></summary>
        <ul>
          <li>首次使用只需要添加一次「鸣潮取链」按钮，以后直接打开云鸣潮并点击它即可。</li>
          <li>浏览器收藏栏默认可能隐藏：Edge / Chrome 按 Ctrl+Shift+B 显示。</li>
          <li>云鸣潮不支持多端同时在线；登录、验证码和账号操作始终由你在官方页面完成。</li>
          <li>点击「鸣潮取链」会把当前唤取记录地址复制到剪贴板，本窗口只读取并校验官方唤取记录链接。</li>
        </ul>
      </details>
    </div>
  );
}
