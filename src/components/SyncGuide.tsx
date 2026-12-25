import type { ReactNode } from "react";
import { Check, ChevronDown, Cloud, Copy, FileText, Info, Lock } from "lucide-react";
import type { SyncChannel } from "../lib/app-context";

type GuideVisual =
  | "record-page"
  | "auto-capture"
  | "confirm"
  | "cloud-window"
  | "copy-link"
  | "file-source"
  | "file-pick"
  | "precheck";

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

const GUIDES: Record<SyncChannel, GuideContent> = {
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
  cloud: {
    fit: "没装客户端，或本地日志不可用",
    steps: [
      { title: "打开云鸣潮", desc: "点下方按钮打开独立窗口，在官方页面自行登录。", visual: "cloud-window" },
      { title: "进入唤取记录", desc: "在官方页面进入 工具 → 唤取记录。", visual: "record-page" },
      { title: "确认并同步", desc: "捕获后在本窗口核对账号并同步。", visual: "confirm" },
    ],
    help: [
      "云鸣潮不支持多端同时在线，可能挤掉其它会话。",
      "关闭窗口会清理站点数据；登录和验证码始终由你在官方页面完成。",
    ],
  },
  link: {
    fit: "已能打开官方唤取记录页",
    steps: [
      { title: "打开官方记录页", desc: "游戏内进入 唤取 → 唤取记录，或直接打开官方页面。", visual: "record-page" },
      { title: "复制完整链接", desc: "复制地址栏中的完整地址，不要复制分享页。", visual: "copy-link" },
      { title: "粘贴并校验", desc: "粘贴链接后校验捕获，再到上方确认同步。", visual: "confirm" },
    ],
    help: [
      "只接受官方唤取记录链接；公告页、首页或分享页会被拒绝。",
      "链接只在本机校验，不打开链接本身，也不写入数据库。",
    ],
  },
  file: {
    fit: "已有本应用备份或 WuWa Tracker 导出",
    steps: [
      { title: "准备文件", desc: "在 设置 → 数据 → 导出 生成完整备份，或准备 Tracker 导出。", visual: "file-source" },
      { title: "选择并预检", desc: "选择 JSON 文件，应用会先展示预检结果。", visual: "file-pick" },
      { title: "核对并导入", desc: "确认账号分组与重复条数后导入。", visual: "precheck" },
    ],
    help: [
      "脱敏分享副本不能作为备份导入，请使用「完整备份」。",
      "未登记的格式会被拒绝；导入不会修改原文件。",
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
  if (kind === "cloud-window") {
    return (
      <span className="sync-vis sync-vis-cloud">
        <span className="sync-vis-winbar"><i /><i /><i /></span>
        <span className="sync-vis-cloud-copy"><Cloud size={13} aria-hidden />官方云鸣潮</span>
        <span className="sync-vis-lock"><Lock size={11} aria-hidden />独立窗口</span>
      </span>
    );
  }
  if (kind === "copy-link") {
    return (
      <span className="sync-vis sync-vis-address">
        <span className="sync-vis-address-bar">…/aki/gacha/index.html<span className="sync-vis-hash">#/record?…</span></span>
        <span className="sync-vis-copy"><Copy size={13} aria-hidden /></span>
      </span>
    );
  }
  if (kind === "file-source") {
    return (
      <span className="sync-vis sync-vis-source">
        <span className="sync-vis-chip">完整备份</span>
        <span className="sync-vis-chip">Tracker 导出</span>
        <span className="sync-vis-arrow">→</span>
        <span className="sync-vis-file"><FileText size={13} aria-hidden /></span>
      </span>
    );
  }
  if (kind === "file-pick") {
    return (
      <span className="sync-vis sync-vis-filepick">
        <FileText size={13} aria-hidden />
        <span>备份文件 .json</span>
        <span className="sync-vis-mini-btn">预检</span>
      </span>
    );
  }
  return (
    <span className="sync-vis sync-vis-precheck">
      <span className="sync-vis-check"><Check size={12} aria-hidden />核对账号分组</span>
      <span className="sync-vis-check"><Check size={12} aria-hidden />核对重复记录</span>
    </span>
  );
}

export function guideActiveStep(channel: SyncChannel, pending: boolean, cloudOpen: boolean): number {
  if (pending) return 2;
  if (channel === "cloud" && cloudOpen) return 1;
  return 0;
}

export function SyncGuide({
  channel,
  activeStep,
  collapsed,
  onToggle,
  children,
}: {
  channel: SyncChannel;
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
