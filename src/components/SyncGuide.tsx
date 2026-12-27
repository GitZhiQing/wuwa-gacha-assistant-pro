import type { ReactNode } from "react";
import { Check, ChevronDown, Copy, Info } from "lucide-react";
import type { SyncChannel } from "../lib/app-context";

type GuideChannel = Exclude<SyncChannel, "cloud">;

type GuideVisual = "record-page" | "auto-capture" | "confirm" | "copy-link";

interface GuideStep {
  title: string;
  desc: string;
  visual: GuideVisual;
}

interface GuideContent {
  fit: string;
  steps: [GuideStep, GuideStep, GuideStep];
  help: string[];
}

const GUIDES: Record<GuideChannel, GuideContent> = {
  local: {
    fit: "电脑端已安装游戏",
    steps: [
      { title: "打开唤取记录", desc: "游戏内进入 唤取 → 唤取记录，并保持这个页面。", visual: "record-page" },
      { title: "回到本窗口", desc: "应用会自动识别日志；没找到时手动选择游戏目录。", visual: "auto-capture" },
      { title: "确认并同步", desc: "捕获后在上方核对账号，点击立即同步。", visual: "confirm" },
    ],
    help: [
      "没找到日志？选择游戏目录，或直接选择 Client.log。",
      "使用云游戏或其它启动器时，改用「云鸣潮」。",
    ],
  },
  link: {
    fit: "已能打开官方唤取记录页",
    steps: [
      { title: "打开官方记录页", desc: "游戏内进入 唤取 → 唤取记录，或直接打开官方页面。", visual: "record-page" },
      { title: "复制唤取记录链接", desc: "复制唤取记录页地址栏中的完整链接，不要复制分享页。", visual: "copy-link" },
      { title: "粘贴并校验", desc: "粘贴唤取记录链接后校验，再到上方确认同步。", visual: "confirm" },
    ],
    help: [
      "只接受官方唤取记录链接；公告页、首页或分享页会被拒绝。",
      "唤取记录链接只在本机校验，不打开该地址，也不写入数据库。",
    ],
  },
};

function ChannelVisual({ kind }: { kind: GuideVisual }) {
  if (kind === "record-page") {
    return (
      <span className="sync-vis sync-vis-record">
        <span className="sync-vis-tab">活动</span>
        <span className="sync-vis-tab is-on">唤取</span>
        <span className="sync-vis-arrow">→</span>
        <span className="sync-vis-path">唤取记录</span>
      </span>
    );
  }
  if (kind === "auto-capture") {
    return (
      <span className="sync-vis sync-vis-log">
        <span className="sync-vis-pulse" />
        <code>Client.log</code>
        <span className="sync-vis-ok">已识别</span>
      </span>
    );
  }
  if (kind === "confirm") {
    return (
      <span className="sync-vis sync-vis-confirm">
        <span className="sync-vis-dot" />
        <span className="sync-vis-main">已捕获唤取记录</span>
        <span className="sync-vis-mini-btn">同步</span>
      </span>
    );
  }
  return (
    <span className="sync-vis sync-vis-address">
      <span className="sync-vis-address-bar">…/aki/gacha/index.html<span className="sync-vis-hash">#/record?…</span></span>
      <span className="sync-vis-copy"><Copy size={13} aria-hidden /></span>
    </span>
  );
}

export function guideActiveStep(pending: boolean): number {
  return pending ? 2 : 0;
}

export function SyncGuide({
  channel,
  activeStep,
  collapsed,
  onToggle,
  children,
}: {
  channel: GuideChannel;
  activeStep: number;
  collapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const guide = GUIDES[channel];
  return (
    <div className="sync-guide">
      <div className="sync-guide-top">
        <span className="sync-fit"><Info size={13} aria-hidden />适合：{guide.fit}</span>
        <button
          type="button"
          className="sync-guide-toggle"
          aria-expanded={!collapsed}
          aria-controls={collapsed ? undefined : `sync-steps-${channel}`}
          onClick={onToggle}
        >
          {collapsed ? "查看步骤" : "收起步骤"}
          <ChevronDown size={13} aria-hidden />
        </button>
      </div>
      {!collapsed && (
        <div className="sync-step-strip" id={`sync-steps-${channel}`}>
          {guide.steps.map((step, index) => {
            const done = index < activeStep;
            const active = index === activeStep;
            return (
              <article key={step.title} className={`sync-step ${active ? "is-active" : ""} ${done ? "is-done" : ""}`}>
                <span className="sync-step-num" aria-hidden>
                  {done ? <Check size={11} /> : index + 1}
                </span>
                <div className="sync-step-visual" aria-hidden>
                  <ChannelVisual kind={step.visual} />
                </div>
                <strong>{step.title}</strong>
                <span className="sync-step-desc">{step.desc}</span>
              </article>
            );
          })}
        </div>
      )}
      <div className="sync-operation">{children}</div>
      <details className="sync-help">
        <summary>卡在这一步？<ChevronDown size={13} aria-hidden /></summary>
        <ul>
          {guide.help.map((line) => <li key={line}>{line}</li>)}
        </ul>
      </details>
    </div>
  );
}
