import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, RefreshCw, Search, Sparkles } from "lucide-react";
import { api, errorText } from "../lib/api";
import { useActiveAccount, useSyncDialog } from "../lib/app-context";
import { formatDateRange } from "../lib/format";
import { bannerAvailability, bannerPhaseLabel, isWeaponPool } from "../lib/pools";
import type { Banner, CodexResource } from "../lib/types";
import { CharacterAvatar, useResolvedAsset } from "../components/media";
import {
  BannerCover,
  BannerDetailModal,
  ResourceDetailModal,
  RarityStars,
} from "../components/gacha";
import { Button, EmptyState, InlineNotice, PageHeader, Spinner } from "../components/ui";

function categoryId(poolTypeId: number): string {
  if (poolTypeId === 1) return "featured-resonator";
  if (poolTypeId === 2) return "featured-weapon";
  if ([10, 11].includes(poolTypeId)) return "collab";
  if ([12, 13].includes(poolTypeId)) return "reverb";
  if ([3, 4].includes(poolTypeId)) return "standard";
  if ([14, 15].includes(poolTypeId)) return "anniversary";
  return "other";
}

const STANDARD_VERSION = "常驻";

const BANNER_CATEGORIES = [
  { id: "all", label: "全部" },
  { id: "featured-resonator", label: "角色活动" },
  { id: "featured-weapon", label: "武器活动" },
  { id: "collab", label: "联动" },
  { id: "reverb", label: "忆旅" },
  { id: "standard", label: "常驻" },
  { id: "anniversary", label: "周年" },
  { id: "other", label: "其他" },
];

const PHASES = [
  { id: "all", label: "全部" },
  { id: "current", label: "进行中" },
  { id: "upcoming", label: "即将开放" },
  { id: "ended", label: "已结束" },
];

function BannerGalleryCard({ banner, onOpen }: { banner: Banner; onOpen: () => void }) {
  const isStandard = [3, 4].includes(banner.poolTypeId);
  return (
    <article className="banner-card">
      <button type="button" className="banner-card-cover-btn" onClick={onOpen} aria-label={`查看 ${banner.title} 详情`}>
        <BannerCover banner={banner} className="banner-card-cover" />
        <span className={`banner-phase-tag phase-${banner.phase}`}>
          {banner.phase === "current" ? "进行中" : bannerPhaseLabel(banner.phase)}
        </span>
        {banner.phase === "current" && <span className="banner-countdown-tag">{bannerAvailability(banner)}</span>}
      </button>
      <div className="banner-card-body">
        <div className="banner-card-tag-row">
          <span className="pill pill-teal">{banner.poolTypeName}</span>
          <span className="pill pill-version">{banner.version === STANDARD_VERSION ? "常驻" : `${banner.version} 版本`}</span>
          <span className="pill pill-gold">{banner.runKindLabel}</span>
        </div>
        <h3>{banner.title}</h3>
        <p className="banner-card-date">
          <CalendarDays size={13} aria-hidden />
          {formatDateRange(banner.startsAt, banner.endsAt)}
        </p>
        <div className="banner-card-up">
          {banner.featuredFiveStars.slice(0, 4).map((item) => (
            <div key={item.id} className="banner-up-person">
              <CharacterAvatar
                subjectType={item.kind || (isWeaponPool(banner.poolTypeId) ? "weapon" : "resonator")}
                subjectId={item.id}
                role={(item.kind || (isWeaponPool(banner.poolTypeId) ? "weapon" : "resonator")) === "weapon" ? "weapon_icon" : "avatar"}
                name={item.name}
                size={32}
                decorative
              />
              <span>{item.name}</span>
            </div>
          ))}
        </div>
        {banner.featuredFourStars.length > 0 && (
          <p className="banner-card-four">
            四星：{banner.featuredFourStars.map((item) => item.name).join("、")}
          </p>
        )}
        {isStandard && <p className="banner-card-four">常驻名单 · 无 UP 与歪卡</p>}
      </div>
    </article>
  );
}

function ResourceArt({ resource }: { resource: CodexResource }) {
  const isWeapon = resource.kind === "weapon";
  const asset = useResolvedAsset(resource.kind, resource.id, isWeapon ? "weapon_icon" : "portrait");
  const [failed, setFailed] = useState(false);
  if (asset && !failed) {
    return (
      <img
        className={isWeapon ? "resource-art is-weapon" : "resource-art is-portrait"}
        src={asset.url}
        alt={resource.name}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <div className={`resource-art-fallback ${isWeapon ? "is-weapon" : "is-portrait"}`}>
      <CharacterAvatar
        subjectType={resource.kind}
        subjectId={resource.id}
        role={isWeapon ? "weapon_icon" : "portrait"}
        name={resource.name}
        size={isWeapon ? 96 : 128}
        decorative
      />
    </div>
  );
}

function ResourceCard({ resource, onOpen }: { resource: CodexResource; onOpen: () => void }) {
  return (
    <button type="button" className={`resource-card rarity-border-${resource.rarity}`} onClick={onOpen}>
      <div className={`resource-card-art rarity-bg-${resource.rarity}`}>
        <ResourceArt resource={resource} />
      </div>
      <div className="resource-card-copy">
        <strong>{resource.name}</strong>
        <span>{resource.nameEn}</span>
        <RarityStars quality={resource.rarity} />
      </div>
    </button>
  );
}

export function CodexPage() {
  const { accountId, account } = useActiveAccount();
  const { openSync } = useSyncDialog();
  const [tab, setTab] = useState<"banners" | "resources">("banners");
  const [phase, setPhase] = useState("all");
  const [category, setCategory] = useState("all");
  const [version, setVersion] = useState("all");
  const [year, setYear] = useState("all");
  const [query, setQuery] = useState("");
  const [bannerLimit, setBannerLimit] = useState(48);
  const [kind, setKind] = useState("all");
  const [rarity, setRarity] = useState("all");
  const [resourceQuery, setResourceQuery] = useState("");
  const [selectedBanner, setSelectedBanner] = useState<Banner | null>(null);
  const [selectedResource, setSelectedResource] = useState<CodexResource | null>(null);

  const codexQuery = useQuery({
    queryKey: ["codex", accountId],
    queryFn: () => api.getCodex(accountId as string),
    enabled: Boolean(accountId),
  });

  const versionOptions = useMemo(() => {
    const set = new Set<string>();
    for (const banner of codexQuery.data?.banners ?? []) {
      if (/^\d+\.\d+$/.test(banner.version)) set.add(banner.version);
    }
    return Array.from(set).sort((a, b) => Number.parseFloat(b) - Number.parseFloat(a));
  }, [codexQuery.data]);

  const hasStandardVersion = useMemo(
    () => (codexQuery.data?.banners ?? []).some((banner) => banner.version === STANDARD_VERSION),
    [codexQuery.data],
  );

  const years = useMemo(() => {
    const set = new Set<string>();
    for (const banner of codexQuery.data?.banners ?? []) {
      const y = banner.startsAt.slice(0, 4);
      if (y) set.add(y);
    }
    return Array.from(set).sort().reverse();
  }, [codexQuery.data]);

  const filteredBanners = useMemo(() => {
    const list = codexQuery.data?.banners ?? [];
    const q = query.trim().toLowerCase();
    return list.filter((banner) => {
      if (phase !== "all" && banner.phase !== phase) return false;
      if (category !== "all" && categoryId(banner.poolTypeId) !== category) return false;
      if (version !== "all" && banner.version !== version) return false;
      if (year !== "all" && !banner.startsAt.startsWith(year)) return false;
      if (q) {
        const haystack = [
          banner.title,
          banner.poolTypeName,
          ...banner.featuredFiveStars.map((item) => item.name),
          ...banner.featuredFourStars.map((item) => item.name),
        ].join(" ").toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [codexQuery.data, phase, category, version, year, query]);

  const filteredResources = useMemo(() => {
    const list = codexQuery.data?.resources ?? [];
    const q = resourceQuery.trim().toLowerCase();
    const order = { 5: 0, 4: 1, 3: 2 } as Record<number, number>;
    return list
      .filter((resource) => {
        if (kind !== "all" && resource.kind !== kind) return false;
        if (rarity !== "all" && String(resource.rarity) !== rarity) return false;
        if (q) {
          const haystack = [resource.name, resource.nameEn, ...resource.aliases].join(" ").toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => (order[a.rarity] ?? 9) - (order[b.rarity] ?? 9) || a.name.localeCompare(b.name, "zh-Hans"));
  }, [codexQuery.data, kind, rarity, resourceQuery]);

  const header = (
    <PageHeader
      title="卡池图鉴"
      subtitle={
        codexQuery.data
          ? `收录 ${codexQuery.data.banners.length} 个卡池 · ${codexQuery.data.resources.length} 个角色与武器 · 游戏版本 ${codexQuery.data.gameVersion || "—"}`
          : "查看当期与历史卡池、角色立绘与武器图标。"
      }
      actions={
        <>
          <div className="codex-tabs" role="tablist" aria-label="图鉴类别">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "banners"}
              className={`codex-tab ${tab === "banners" ? "is-active" : ""}`}
              onClick={() => setTab("banners")}
            >
              卡池
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "resources"}
              className={`codex-tab ${tab === "resources" ? "is-active" : ""}`}
              onClick={() => setTab("resources")}
            >
              角色与武器
            </button>
          </div>
        </>
      }
    />
  );

  if (!accountId || !account) {
    return (
      <div className="page codex-page">
        {header}
        <EmptyState
          title="连接账号后查看卡池图鉴"
          description="卡池排期、角色立绘与武器图标已随应用内置，连接账号后会按你所在区服展示。"
          action={
            <Button variant="primary" icon={<RefreshCw size={16} />} onClick={() => openSync("local")}>
              同步记录
            </Button>
          }
        />
      </div>
    );
  }

  if (codexQuery.isPending) {
    return (
      <div className="page codex-page">
        {header}
        <Spinner label="正在整理卡池图鉴…" />
      </div>
    );
  }
  if (codexQuery.isError || !codexQuery.data) {
    return (
      <div className="page codex-page">
        {header}
        <InlineNotice tone="danger" title="无法读取卡池图鉴">
          {errorText(codexQuery.error)}
        </InlineNotice>
        <Button onClick={() => void codexQuery.refetch()}>重试</Button>
      </div>
    );
  }

  const data = codexQuery.data;

  return (
    <div className="page codex-page">
      {header}

      {tab === "banners" && (
        <section className="codex-panel">
          <div className="codex-filters card">
            <div className="filter-group">
              <span className="filter-label">状态</span>
              <div className="filter-pills">
                {PHASES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`filter-pill ${phase === item.id ? "is-active" : ""}`}
                    onClick={() => {
                      setPhase(item.id);
                      setBannerLimit(48);
                    }}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="filter-group">
              <span className="filter-label">类型</span>
              <div className="filter-pills">
                {BANNER_CATEGORIES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`filter-pill ${category === item.id ? "is-active" : ""}`}
                    onClick={() => {
                      setCategory(item.id);
                      setBannerLimit(48);
                    }}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="filter-row">
              <label className="search-box">
                <Search size={15} aria-hidden />
                <input
                  type="search"
                  placeholder="搜索卡池名或 UP 角色"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setBannerLimit(48);
                  }}
                  aria-label="搜索卡池"
                />
              </label>
              <select
                className="select filter-version"
                value={version}
                onChange={(e) => {
                  setVersion(e.target.value);
                  setBannerLimit(48);
                }}
                aria-label="按版本筛选"
              >
                <option value="all">全部版本</option>
                {versionOptions.map((v) => (
                  <option key={v} value={v}>{v} 版本</option>
                ))}
                {hasStandardVersion && <option value={STANDARD_VERSION}>常驻池</option>}
              </select>
              <select
                className="select filter-year"
                value={year}
                onChange={(e) => {
                  setYear(e.target.value);
                  setBannerLimit(48);
                }}
                aria-label="按年份筛选"
              >
                <option value="all">全部年份</option>
                {years.map((y) => (
                  <option key={y} value={y}>{y} 年</option>
                ))}
              </select>
            </div>
          </div>

          {filteredBanners.length === 0 ? (
            <div className="codex-empty">
              <Sparkles size={22} aria-hidden />
              <p>没有符合筛选条件的卡池。</p>
            </div>
          ) : (
            <>
              <div className="banner-grid">
                {filteredBanners.slice(0, bannerLimit).map((banner) => (
                  <BannerGalleryCard key={banner.id} banner={banner} onOpen={() => setSelectedBanner(banner)} />
                ))}
              </div>
              {filteredBanners.length > bannerLimit && (
                <div className="load-more-row">
                  <Button variant="secondary" onClick={() => setBannerLimit((n) => n + 48)}>
                    显示更多卡池（剩余 {filteredBanners.length - bannerLimit}）
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {tab === "resources" && (
        <section className="codex-panel">
          <div className="codex-filters card">
            <div className="filter-group">
              <span className="filter-label">类别</span>
              <div className="filter-pills">
                {[
                  { id: "all", label: "全部" },
                  { id: "resonator", label: "角色" },
                  { id: "weapon", label: "武器" },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`filter-pill ${kind === item.id ? "is-active" : ""}`}
                    onClick={() => setKind(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="filter-group">
              <span className="filter-label">稀有度</span>
              <div className="filter-pills">
                {[
                  { id: "all", label: "全部" },
                  { id: "5", label: "5★" },
                  { id: "4", label: "4★" },
                  { id: "3", label: "3★" },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`filter-pill ${rarity === item.id ? "is-active" : ""}`}
                    onClick={() => setRarity(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="filter-row">
              <label className="search-box">
                <Search size={15} aria-hidden />
                <input
                  type="search"
                  placeholder="搜索角色或武器名称"
                  value={resourceQuery}
                  onChange={(e) => setResourceQuery(e.target.value)}
                  aria-label="搜索角色或武器"
                />
              </label>
              <span className="muted small">共 {filteredResources.length} 项</span>
            </div>
          </div>

          <div className="resource-grid">
            {filteredResources.map((resource) => (
              <ResourceCard key={`${resource.kind}-${resource.id}`} resource={resource} onOpen={() => setSelectedResource(resource)} />
            ))}
          </div>
        </section>
      )}

      <BannerDetailModal banner={selectedBanner} onClose={() => setSelectedBanner(null)} />
      <ResourceDetailModal
        resource={selectedResource}
        banners={data.banners}
        onClose={() => setSelectedResource(null)}
      />
    </div>
  );
}
