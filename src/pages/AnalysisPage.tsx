import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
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
  InfoHint,
  InlineNotice,
  PageHeader,
  Select,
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

function pairedAverageText(exact: number | null, min: number | null): string {
  if (exact !== null) return formatAverage(exact);
  if (min !== null) return `≥${formatAverage(min)}`;
  return "—";
}

function upAvgText(stats: GachaStats): string {
  if (stats.averageUpPulls !== null) return formatAverage(stats.averageUpPulls);
  if (stats.averageUpPullsMin !== null) return `≥${formatAverage(stats.averageUpPullsMin)}`;
  return "—";
}

function PoolGroupCards({
  groups,
  activeKey,
  onSelect,
}: {
  groups: GachaGroup[];
  activeKey: string;
  onSelect: (key: string) => void;
}) {
  return (
    <section className="pool-group-cards" role="tablist" aria-label="卡池分组">
      {groups.map((group) => {
        const stats = group.stats;
        const active = group.key === activeKey;
        const provisional = group.ruleStatus !== "confirmed";
        const standard = group.key === "standard";
        const meta = provisional
          ? `${formatNumber(stats.fiveStarCount)} 金 · 暂不计歪卡`
          : standard
            ? `${formatNumber(stats.fiveStarCount)} 金 · 常驻不计歪`
            : `${formatNumber(stats.fiveStarCount)} 金 / ${formatNumber(stats.lossCount)} 歪 · UP 均 ${upAvgText(stats)}`;
        return (
          <button
            key={group.key}
            type="button"
            role="tab"
            id={`pool-tab-${group.key}`}
            aria-selected={active}
            aria-controls="history-panel"
            className="pool-group-card"
            onClick={() => onSelect(group.key)}
          >
            <span className="pool-group-name">{group.label}</span>
            <span className="pool-group-pulls">
              <strong className="num">{formatNumber(stats.totalPulls)}</strong>
              <span>抽</span>
            </span>
            <span className="pool-group-meta">{meta}</span>
          </button>
        );
      })}
    </section>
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
      <div className="current-banner-cover">
        <BannerCover banner={banner} eager className="side-cover" />
        <span className="current-banner-phase">
          {banner.phase === "current" ? bannerAvailability(banner) : banner.phase === "upcoming" ? "即将开放" : "已结束"}
        </span>
      </div>
      {tab.items.length > 1 && (
        <Select
          className="banner-pick-select"
          ariaLabel="选择同类别卡池"
          value={banner.id}
          onChange={setPickId}
          options={tab.items.map((item) => ({ value: item.id, label: item.title }))}
        />
      )}
      <h3 className="current-banner-title">{banner.title}</h3>
      <div className="current-banner-up">
        {banner.featuredFiveStars.slice(0, 3).map((item) => {
          const kind = item.kind || (banner.poolTypeId === 2 ? "weapon" : "resonator");
          return (
            <div key={item.id} className="current-up-person">
              <CharacterAvatar
                subjectType={kind}
                subjectId={item.id}
                role={kind === "weapon" ? "weapon_icon" : "avatar"}
                name={item.name}
                size={38}
                rounded={kind === "weapon" ? "card" : "circle"}
                rarity={5}
                decorative
              />
              <span>{item.name}</span>
            </div>
          );
        })}
      </div>
      <Button variant="secondary" size="sm" className="current-banner-detail" onClick={() => onOpen(banner)}>
        {isStandard ? "查看名单与规则" : "查看 UP 与规则"}
      </Button>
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
                    ? "暂未统计"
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
              {confirmed && group.guarantee && (
                <div className="pity-row-foot">
                  <span className="pity-guarantee">
                    下一金：{group.guarantee === "small" ? "小保底（50/50）" : guaranteeLabel(group.guarantee)}
                  </span>
                </div>
              )}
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
  const { accounts, accountId, account, setAccountId } = useActiveAccount();
  const { openSync } = useSyncDialog();
  const [activeKey, setActiveKey] = useState("featured-resonator");
  const [showFour, setShowFour] = useState(false);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [modalBanner, setModalBanner] = useState<Banner | null>(null);

  const accountInitial = account?.label?.trim().slice(0, 1) || "账";
  const headerActions = (
    <>
      {accounts.length > 0 ? (
        <Select
          className="header-account-select"
          ariaLabel="切换账号"
          value={accountId ?? ""}
          onChange={setAccountId}
          options={accounts.map((a) => ({
            value: a.id,
            label: `${a.label} · ${a.regionLabel}`,
          }))}
          icon={<span className="header-account-initial" aria-hidden>{accountInitial}</span>}
          align="end"
          minMenuWidth={220}
        />
      ) : (
        <span className="header-account-empty">尚未连接账号</span>
      )}
      <Button
        variant="primary"
        size="sm"
        className="header-sync-button"
        icon={<RefreshCw size={14} aria-hidden />}
        onClick={() => openSync("local")}
      >
        获取抽卡记录
      </Button>
    </>
  );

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
        <PageHeader title="抽卡数据" actions={headerActions} />
        <EmptyState
          title="从第一次唤取记录开始"
          description={<><strong>唤取 → 唤取记录</strong> 打开一次后同步。</>}
          action={
            <Button variant="primary" icon={<RefreshCw size={16} />} onClick={() => openSync("local")}>
              获取抽卡记录
            </Button>
          }
        >
          <p className="field-hint">已有备份或旧数据？到 设置 → 数据 → 管理数据 导入。</p>
          <p className="field-hint">不读取账号密码，不抓包；记录只保存在本机。</p>
        </EmptyState>
      </div>
    );
  }

  if (summaryQuery.isPending) {
    return (
      <div className="page analysis-page">
        <PageHeader title="抽卡数据" actions={headerActions} />
        <Spinner label="正在整理抽卡记录…" />
      </div>
    );
  }
  if (summaryQuery.isError || !summaryQuery.data) {
    return (
      <div className="page analysis-page">
        <PageHeader title="抽卡数据" actions={headerActions} />
        <InlineNotice tone="danger" title="无法读取抽卡数据">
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
  const averageFeaturedCharacter = pairedAverageText(
    data.totals.averageFeaturedCharacterPulls,
    data.totals.averageFeaturedCharacterPullsMin,
  );

  const header = (
    <PageHeader
      title="抽卡数据"
      actions={headerActions}
      meta={
        <>
          <span>最近同步 {formatDateTime(account.lastFullSyncAt)}</span>
          {coverageFrom && coverageTo && (
            <>
              <span className="analysis-meta-sep" aria-hidden>·</span>
              <span className="analysis-meta-range" aria-label="抽卡数据时间跨度">
                <span>{coverageFrom === coverageTo ? coverageFrom : `${coverageFrom} 至 ${coverageTo}`}</span>
                {data.spanDays !== null && data.spanDays !== undefined && (
                  <>
                    <span className="analysis-meta-sep" aria-hidden>·</span>
                    <span>{formatNumber(data.spanDays)} 天</span>
                  </>
                )}
                <span className="analysis-meta-sep" aria-hidden>·</span>
                <span>{formatNumber(data.recordCount)} 条记录</span>
              </span>
            </>
          )}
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
              description={<><strong>唤取 → 唤取记录</strong> 打开一次后同步。</>}
              action={
                <Button variant="primary" icon={<RefreshCw size={16} />} onClick={() => openSync("local")}>
                  获取抽卡记录
                </Button>
              }
            >
              <p className="field-hint">已有备份或旧数据？到 设置 → 数据 → 管理数据 导入。</p>
            </EmptyState>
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
          <section className="totals-strip" aria-label="总体统计">
            <div>
              <span>总抽数</span>
              <strong className="num">{formatNumber(data.totals.totalPulls)}</strong>
              <small>抽</small>
            </div>
            <div>
              <span>每个限定角色平均</span>
              <strong className="num is-gold">{averageFeaturedCharacter}</strong>
              <small>抽</small>
            </div>
            <div>
              <span>每个五星平均</span>
              <strong className="num is-gold">{averageFive}</strong>
              <small>抽</small>
            </div>
            <div>
              <span>歪卡</span>
              <strong className={`num ${data.totals.lossCount > 0 ? "is-loss" : ""}`}>{formatNumber(data.totals.lossCount)}</strong>
              <small>次</small>
            </div>
          </section>

          <PoolGroupCards
            groups={visibleGroups}
            activeKey={activeGroup?.key ?? activeKey}
            onSelect={(key) => {
              setActiveKey(key);
              setExpandedId(null);
            }}
          />

          {unclassified > 0 && (
            <p className="analysis-note">
              另有 {formatNumber(unclassified)} 条五星记录暂未归类，未计入歪卡与 UP 平均。
            </p>
          )}

          {activeGroup && (
            <section
              className="history-panel card"
              id="history-panel"
              role="tabpanel"
              aria-labelledby={`pool-tab-${activeGroup.key}`}
            >
              <div className="history-head">
                <h3>{activeGroup.label}</h3>
                <div className="history-head-actions">
                  {activeGroup.ruleStatus !== "confirmed" && (
                    <InfoHint label={`${activeGroup.label}统计说明`}>
                      这类卡池暂只统计抽数和出卡，不计算歪卡与 UP 平均。
                    </InfoHint>
                  )}
                  <label className="switch-row">
                    <input type="checkbox" checked={showFour} onChange={(e) => setShowFour(e.target.checked)} />
                    <span className="switch-track" aria-hidden />
                    <span>显示四星</span>
                  </label>
                </div>
              </div>

              {activeGroup.fiveStars.length === 0 && (!showFour || activeGroup.otherRecords.length === 0) ? (
                <div className="history-empty">
                  <p>这个卡池下还没有记录。</p>
                </div>
              ) : (
                <ol className="gacha-list">{rendered}</ol>
              )}
              {showFour && activeGroup.fiveStars.length > 0 && activeGroup.otherRecords.length === 0 && (
                <p className="field-hint history-four-hint">暂无四星记录。</p>
              )}
            </section>
          )}
        </div>

        <aside className="analysis-side">
          <CurrentBannerCard banners={data.currentBanners} onOpen={setModalBanner} />
          <PityPanel groups={data.groups} />
        </aside>
      </div>

      <BannerDetailModal banner={modalBanner} onClose={() => setModalBanner(null)} />
    </div>
  );
}
