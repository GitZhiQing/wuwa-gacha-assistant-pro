import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CalendarDays, ChevronRight, Download, RefreshCw, Sparkles } from "lucide-react";
import { api, errorText } from "../lib/api";
import { useActiveAccount, useSyncDialog } from "../lib/app-context";
import {
  formatAverage,
  formatDateTime,
  formatNumber,
  guaranteeLabel,
} from "../lib/format";
import {
  bannerAvailability,
  POOL_GROUP_ORDER,
  yearOf,
} from "../lib/pools";
import type { Banner, GachaFiveStar, GachaGroup, GachaOtherRecord, GachaStats } from "../lib/types";
import { CharacterAvatar } from "../components/media";
import {
  BannerCover,
  BannerDetailModal,
  GachaRow,
  OtherRecordRow,
} from "../components/gacha";
import {
  Button,
  EmptyState,
  InlineNotice,
  PageHeader,
  Spinner,
} from "../components/ui";

const CORE_GROUPS = new Set(["featured-resonator", "featured-weapon", "standard"]);

const BANNER_TABS: Array<{ id: string; label: string; types: number[] }> = [
  { id: "resonator", label: "角色活动", types: [1] },
  { id: "weapon", label: "武器活动", types: [2] },
  { id: "collab", label: "联动", types: [10, 11] },
  { id: "standard", label: "常驻", types: [3, 4] },
];

const RUN_KIND_ORDER: Record<Banner["runKind"], number> = {
  debut: 0,
  rerun: 1,
  special: 2,
};

function avgText(exact: number | null, min: number | null, isCount: number, known: number): string {
  if (exact !== null && known === isCount) return formatAverage(exact);
  if (min !== null) return `≥${formatAverage(min)}`;
  if (exact !== null) return formatAverage(exact);
  return "—";
}

function upAvgText(stats: GachaStats): string {
  if (stats.averageUpPulls !== null) return formatAverage(stats.averageUpPulls);
  if (stats.averageUpPullsMin !== null) return `≥${formatAverage(stats.averageUpPullsMin)}`;
  return "—";
}

function groupSubtitle(group: GachaGroup): string {
  if (group.key === "standard") return "常驻池不计歪";
  if (group.ruleStatus !== "confirmed") return "规则待确认，仅计出卡";
  if (group.key === "featured-weapon" || group.key === "collab-weapon") return "必出 UP，不歪";
  return "";
}

function SummaryTile({
  group,
  active,
  onSelect,
}: {
  group: GachaGroup;
  active: boolean;
  onSelect: () => void;
}) {
  const stats = group.stats;
  const provisional = group.ruleStatus !== "confirmed";
  const standard = group.key === "standard";
  return (
    <button
      type="button"
      className={`summary-tile ${active ? "is-active" : ""}`}
      onClick={onSelect}
      aria-pressed={active}
    >
      <div className="summary-tile-head">
        <span className="summary-tile-label">{group.label}</span>
        {active && <span className="summary-tile-dot" aria-hidden />}
      </div>
      <div className="summary-tile-pulls">
        <strong className="num">{formatNumber(stats.totalPulls)}</strong>
        <span>抽</span>
      </div>
      <div className="summary-tile-stats">
        <div>
          <span className="summary-stat-value num">
            {formatNumber(stats.fiveStarCount)}
            {!provisional && !standard && (
              <>
                <em>/</em>
                <b className={stats.lossCount > 0 ? "is-loss" : ""}>{formatNumber(stats.lossCount)}</b>
              </>
            )}
          </span>
          <span className="summary-stat-label">
            {standard ? "出卡数" : provisional ? "出卡数" : "出卡 / 歪"}
          </span>
        </div>
        <div>
          <span className="summary-stat-value num">
            {standard || provisional ? (
              <span className="summary-stat-muted">{standard ? "—" : "待确认"}</span>
            ) : (
              upAvgText(stats)
            )}
          </span>
          <span className="summary-stat-label">UP 平均</span>
        </div>
      </div>
      {groupSubtitle(group) && <span className="summary-tile-note">{groupSubtitle(group)}</span>}
    </button>
  );
}

function CurrentBannerCard({
  banners,
  onOpen,
}: {
  banners: Banner[];
  onOpen: (banner: Banner) => void;
}) {
  const availableTabs = BANNER_TABS.map((tab) => ({
    ...tab,
    items: banners
      .filter((b) => tab.types.includes(b.poolTypeId))
      .sort((a, b) => RUN_KIND_ORDER[a.runKind] - RUN_KIND_ORDER[b.runKind]),
  })).filter((tab) => tab.items.length > 0);
  const [tabId, setTabId] = useState(availableTabs[0]?.id ?? "resonator");
  const [pickId, setPickId] = useState<string | null>(null);
  const tab = availableTabs.find((t) => t.id === tabId) ?? availableTabs[0];
  if (!tab) return null;
  const banner = tab.items.find((b) => b.id === pickId) ?? tab.items[0];
  if (!banner) return null;
  const isStandard = [3, 4].includes(banner.poolTypeId);
  return (
    <section className="side-card current-banner-card" aria-label="当期卡池">
      <div className="side-card-head">
        <h2>当期卡池</h2>
        <Link to="/codex" className="link-btn">
          全部卡池 <ChevronRight size={14} aria-hidden />
        </Link>
      </div>
      <div className="side-tabs" role="tablist" aria-label="当期卡池类别">
        {availableTabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={item.id === tab.id}
            className={`side-tab ${item.id === tab.id ? "is-active" : ""}`}
            onClick={() => {
              setTabId(item.id);
              setPickId(null);
            }}
          >
            {item.label}
          </button>
        ))}
      </div>
      <button type="button" className="current-banner-cover-btn" onClick={() => onOpen(banner)} aria-label={`查看 ${banner.title} 详情`}>
        <BannerCover banner={banner} eager className="side-cover" />
        <span className="current-banner-phase">{banner.phase === "current" ? bannerAvailability(banner) : banner.phase === "upcoming" ? "即将开放" : "已结束"}</span>
      </button>
      {tab.items.length > 1 && (
        <div className="banner-picks" role="tablist" aria-label="同类别卡池">
          {tab.items.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`banner-pick ${item.id === banner.id ? "is-active" : ""}`}
              onClick={() => setPickId(item.id)}
              title={item.title}
            >
              {item.title}
            </button>
          ))}
        </div>
      )}
      <h3 className="current-banner-title">{banner.title}</h3>
      <p className="current-banner-meta">
        {banner.poolTypeName} · {banner.phase === "current" ? bannerAvailability(banner) : formatDateTime(banner.endsAt).slice(0, 10)}
      </p>
      <div className="current-banner-up">
        {banner.featuredFiveStars.slice(0, 3).map((item) => (
          <div key={item.id} className="current-up-person">
            <CharacterAvatar
              subjectType={item.kind || (banner.poolTypeId === 2 ? "weapon" : "resonator")}
              subjectId={item.id}
              role={(item.kind || "resonator") === "weapon" ? "weapon_icon" : "avatar"}
              name={item.name}
              size={38}
              decorative
            />
            <span>{item.name}</span>
          </div>
        ))}
      </div>
      {banner.featuredFourStars.length > 0 && (
        <p className="current-banner-four">
          四星 UP：{banner.featuredFourStars.map((item) => item.name).join("、")}
        </p>
      )}
      <button type="button" className="btn btn-secondary btn-sm current-banner-detail" onClick={() => onOpen(banner)}>
        {isStandard ? "查看名单与规则" : "查看 UP 与规则"}
      </button>
    </section>
  );
}

function PityPanel({ groups }: { groups: GachaGroup[] }) {
  const featured = groups.find((g) => g.key === "featured-resonator");
  const weapon = groups.find((g) => g.key === "featured-weapon");
  return (
    <section className="side-card pity-panel" aria-label="当前保底">
      <div className="side-card-head">
        <h2>当前保底</h2>
      </div>
      <div className="pity-rows">
        {[
          { group: featured, label: "限定角色池" },
          { group: weapon, label: "专武池" },
        ].map(({ group, label }) => {
          if (!group) return null;
          const hard = group.hardPity ?? 80;
          const current = group.currentPity;
          const min = group.currentPityMin;
          const confirmed = group.ruleStatus === "confirmed";
          const pct = current !== null ? Math.min(100, Math.round((current / hard) * 100)) : min !== null ? Math.min(100, Math.round((min / hard) * 100)) : 0;
          return (
            <div key={label} className="pity-row">
              <div className="pity-row-head">
                <strong>{label}</strong>
                <span className="muted small">
                  {!confirmed
                    ? "规则待确认"
                    : current !== null
                      ? `${current} / ${hard} 抽`
                      : min !== null
                        ? `≥${min} / ${hard} 抽`
                        : "尚无记录"}
                </span>
              </div>
              <div className="pity-progress" aria-hidden>
                <div className={`pity-progress-fill ${min !== null && current === null ? "is-min" : ""}`} style={{ width: `${pct}%` }} />
              </div>
              <div className="pity-row-foot">
                {!confirmed ? (
                  <span className="muted small">该池仅统计抽数与出卡</span>
                ) : group.guarantee ? (
                  <span className="pity-guarantee">
                    下一金：{group.guarantee === "small" ? "小保底（50/50）" : guaranteeLabel(group.guarantee)}
                  </span>
                ) : (
                  <span className="muted small">下一金状态待确认</span>
                )}
                {confirmed && current !== null && (
                  <span className="muted small">距保底 {Math.max(0, hard - current)} 抽</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

type TimelineEntry =
  | { type: "five"; key: string; ts: string; record: GachaFiveStar }
  | { type: "other"; key: string; ts: string; record: GachaOtherRecord };

export function AnalysisPage() {
  const { accountId, account } = useActiveAccount();
  const { openSync } = useSyncDialog();
  const [activeKey, setActiveKey] = useState("featured-resonator");
  const [showFour, setShowFour] = useState(false);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [modalBanner, setModalBanner] = useState<Banner | null>(null);

  const summaryQuery = useQuery({
    queryKey: ["gachaSummary", accountId],
    queryFn: () => api.getGachaSummary(accountId as string),
    enabled: Boolean(accountId),
  });

  const timeline = useMemo(() => {
    const group = summaryQuery.data?.groups.find((g) => g.key === activeKey) ?? summaryQuery.data?.groups[0];
    if (!group) return { entries: [] as TimelineEntry[], years: [] as string[] };
    const entries: TimelineEntry[] = group.fiveStars.map((record) => ({
      type: "five" as const,
      key: `f-${record.recordId}`,
      ts: record.pulledAtUtc ?? record.pulledAtRaw,
      record,
    }));
    if (showFour) {
      for (const record of group.otherRecords) {
        if (record.quality !== 4) continue;
        entries.push({
          type: "other",
          key: `o-${record.recordId}`,
          ts: record.pulledAtUtc ?? record.pulledAtRaw,
          record,
        });
      }
    }
    entries.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0));
    const years: string[] = [];
    for (const entry of entries) {
      const y = yearOf(entry.record.pulledAtRaw);
      if (years[years.length - 1] !== y) years.push(y);
    }
    return { entries, years };
  }, [summaryQuery.data, activeKey, showFour]);

  if (!accountId || !account) {
    return (
      <div className="page analysis-page">
        <PageHeader title="抽卡分析" subtitle="同步你的抽卡记录，查看每个卡池的出卡、歪卡与保底进度。" />
        <div className="first-run-card card">
          <div className="first-run-art" aria-hidden>
            <Sparkles size={34} />
          </div>
          <h2>从第一次唤取记录开始</h2>
          <p>
            在游戏里打开一次 <strong>唤取 → 唤取记录</strong>，回到这里点击“同步记录”，应用会自动识别并读取你的抽卡记录。也可以导入已有记录。
          </p>
          <div className="first-run-actions">
            <Button variant="primary" icon={<RefreshCw size={16} />} onClick={() => openSync("local")}>
              同步记录
            </Button>
            <Button variant="secondary" icon={<Download size={16} />} onClick={() => openSync("file")}>
              导入已有记录
            </Button>
          </div>
          <p className="field-hint">不读取账号密码、不抓包、不修改游戏文件；记录只保存在本机。</p>
        </div>
      </div>
    );
  }

  if (summaryQuery.isPending) {
    return (
      <div className="page analysis-page">
        <PageHeader eyebrow="抽卡分析" title="抽卡分析" />
        <Spinner label="正在整理抽卡记录…" />
      </div>
    );
  }
  if (summaryQuery.isError || !summaryQuery.data) {
    return (
      <div className="page analysis-page">
        <PageHeader eyebrow="抽卡分析" title="抽卡分析" />
        <InlineNotice tone="danger" title="无法读取抽卡统计">
          {errorText(summaryQuery.error)}
        </InlineNotice>
        <Button onClick={() => void summaryQuery.refetch()}>重试</Button>
      </div>
    );
  }

  const data = summaryQuery.data;
  const visibleGroups = POOL_GROUP_ORDER
    .map((key) => data.groups.find((g) => g.key === key))
    .filter((g): g is GachaGroup => Boolean(g && (CORE_GROUPS.has(g.key) || g.stats.totalPulls > 0)));
  const activeGroup = visibleGroups.find((g) => g.key === activeKey) ?? visibleGroups[0];
  const hasRecords = data.totals.totalPulls > 0 || data.totals.fiveStarCount > 0;
  const unclassified = data.totals.unclassifiedCount + data.totals.unknownCount;
  const totalFive = data.totals.fiveStarCount;
  const coverageFrom = data.firstRecordAt?.slice(0, 10) ?? null;
  const coverageTo = data.lastRecordAt?.slice(0, 10) ?? null;
  const averageFive = avgText(
    data.totals.averageFiveStarPulls,
    data.totals.averageFiveStarPullsMin,
    totalFive,
    data.totals.knownCostCount,
  );

  const header = (
    <PageHeader
      title="抽卡分析"
      subtitle={
        <>
          {account.label} · {account.regionLabel} · 最近同步 {formatDateTime(account.lastFullSyncAt)}
          <span className="dot-sep" aria-hidden> · </span>
          抽卡数据 {data.catalogVersion}
        </>
      }
      actions={
        <>
          <Button variant="primary" icon={<RefreshCw size={16} />} onClick={() => openSync("local")}>
            同步记录
          </Button>
          <Button variant="secondary" icon={<Download size={16} />} onClick={() => openSync("file")}>
            导入记录
          </Button>
        </>
      }
    />
  );

  if (!hasRecords) {
    return (
      <div className="page analysis-page">
        {header}
        <div className="analysis-layout">
          <div className="analysis-main">
            <EmptyState
              title="还没有抽卡记录"
              description="在游戏里打开一次 唤取 → 唤取记录，然后点击“同步记录”；也可以导入已有记录。同步完成后，这里会按卡池展示每个五星的抽数、歪卡与大保底情况。"
              action={
                <Button variant="primary" icon={<RefreshCw size={16} />} onClick={() => openSync("local")}>
                  同步记录
                </Button>
              }
              secondary={
                <Button variant="secondary" icon={<Download size={16} />} onClick={() => openSync("file")}>
                  导入已有记录
                </Button>
              }
            />
          </div>
          <aside className="analysis-side">
            <CurrentBannerCard banners={data.currentBanners} onOpen={setModalBanner} />
          </aside>
        </div>
        <BannerDetailModal banner={modalBanner} onClose={() => setModalBanner(null)} />
      </div>
    );
  }

  let lastYear = "";
  const rendered: JSX.Element[] = [];
  for (const entry of timeline.entries) {
    const year = yearOf(entry.record.pulledAtRaw);
    if (year !== lastYear) {
      lastYear = year;
      rendered.push(
        <li key={`year-${year}`} className="year-separator">
          <span>{year}年</span>
        </li>,
      );
    }
    if (entry.type === "five") {
      rendered.push(
        <GachaRow
          key={entry.key}
          record={entry.record}
          hardPity={activeGroup?.hardPity ?? 80}
          expanded={expandedId === entry.record.recordId}
          onToggle={() => setExpandedId(expandedId === entry.record.recordId ? null : entry.record.recordId)}
        />,
      );
    } else {
      rendered.push(<OtherRecordRow key={entry.key} record={entry.record} />);
    }
  }

  return (
    <div className="page analysis-page">
      {header}

      <div className="analysis-layout">
        <div className="analysis-main">
          {coverageFrom && coverageTo && (
            <p className="analysis-coverage" aria-label="抽卡数据时间跨度">
              <CalendarDays size={15} aria-hidden />
              <span>记录时间跨度</span>
              <strong>{coverageFrom === coverageTo ? coverageFrom : `${coverageFrom} 至 ${coverageTo}`}</strong>
              {data.spanDays !== null && data.spanDays !== undefined && (
                <>
                  <span className="coverage-sep" aria-hidden>·</span>
                  <span>共 {formatNumber(data.spanDays)} 天</span>
                </>
              )}
              <span className="coverage-sep" aria-hidden>·</span>
              <span>{formatNumber(data.recordCount)} 条记录</span>
            </p>
          )}
          <section className="totals-strip" aria-label="总体统计">
            <div>
              <span>总抽数</span>
              <strong className="num">{formatNumber(data.totals.totalPulls)}</strong>
              <small>抽</small>
            </div>
            <div>
              <span>五星出卡</span>
              <strong className="num">{formatNumber(totalFive)}</strong>
              <small>个</small>
            </div>
            <div>
              <span>歪卡</span>
              <strong className={`num ${data.totals.lossCount > 0 ? "is-loss" : ""}`}>{formatNumber(data.totals.lossCount)}</strong>
              <small>次</small>
            </div>
            <div>
              <span>出金平均</span>
              <strong className="num">{averageFive}</strong>
              <small>抽</small>
            </div>
          </section>

          <section className="summary-tiles" aria-label="卡池统计">
            {visibleGroups.map((group) => (
              <SummaryTile
                key={group.key}
                group={group}
                active={group.key === (activeGroup?.key ?? activeKey)}
                onSelect={() => {
                  setActiveKey(group.key);
                  setExpandedId(null);
                }}
              />
            ))}
          </section>

          {unclassified > 0 && (
            <p className="analysis-note">
              另有 {formatNumber(unclassified)} 条五星记录规则待确认或结果无法判定，暂未计入歪卡与 UP 平均。
            </p>
          )}

          {activeGroup && (
            <section className="history-panel card" aria-label={`${activeGroup.label}记录`}>
              <div className="history-head">
                <div className="history-tabs" role="tablist" aria-label="卡池分组">
                  {visibleGroups.map((group) => (
                    <button
                      key={group.key}
                      type="button"
                      role="tab"
                      aria-selected={group.key === activeGroup.key}
                      className={`history-tab ${group.key === activeGroup.key ? "is-active" : ""}`}
                      onClick={() => {
                        setActiveKey(group.key);
                        setExpandedId(null);
                      }}
                    >
                      {group.label}
                      <span>{group.stats.fiveStarCount}</span>
                    </button>
                  ))}
                </div>
                <label className="switch-row">
                  <input type="checkbox" checked={showFour} onChange={(e) => setShowFour(e.target.checked)} />
                  <span className="switch-track" aria-hidden />
                  <span>显示四星</span>
                </label>
              </div>

              <div className="history-subhead">
                <div>
                  <strong>{activeGroup.label}</strong>
                  <span className="muted small">
                    {formatNumber(activeGroup.stats.totalPulls)} 抽 · 出卡 {activeGroup.stats.fiveStarCount}
                    {activeGroup.ruleStatus === "confirmed" && activeGroup.key !== "standard" && (
                      <> · 歪 {activeGroup.stats.lossCount}</>
                    )}
                    {activeGroup.ruleStatus === "confirmed" && activeGroup.key !== "standard" && (
                      <> · UP 平均 {upAvgText(activeGroup.stats)} 抽</>
                    )}
                  </span>
                </div>
                {activeGroup.ruleStatus !== "confirmed" && (
                  <span className="badge badge-neutral">特殊池仅统计出卡</span>
                )}
              </div>

              {activeGroup.fiveStars.length === 0 && (!showFour || activeGroup.otherRecords.length === 0) ? (
                <div className="history-empty">
                  <p>这个卡池分组下还没有记录。</p>
                </div>
              ) : (
                <ol className="gacha-list">{rendered}</ol>
              )}
              {showFour && activeGroup.fiveStars.length > 0 && activeGroup.otherRecords.length === 0 && (
                <p className="field-hint history-four-hint">该分组暂无四星记录可展示。</p>
              )}
            </section>
          )}
        </div>

        <aside className="analysis-side">
          <CurrentBannerCard banners={data.currentBanners} onOpen={setModalBanner} />
          <PityPanel groups={data.groups} />
          <Link to="/codex" className="side-link-card">
            <div>
              <strong>卡池图鉴</strong>
              <span>查看全部当期与历史卡池、角色和武器</span>
            </div>
            <ArrowRight size={16} aria-hidden />
          </Link>
        </aside>
      </div>

      <BannerDetailModal banner={modalBanner} onClose={() => setModalBanner(null)} />
    </div>
  );
}
