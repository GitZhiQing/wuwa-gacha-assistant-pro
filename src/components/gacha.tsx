import { useState } from "react";
import { ChevronDown, Sparkles, Star } from "lucide-react";
import { formatDateRange, formatDateTime, guaranteeLabel } from "../lib/format";
import {
  bannerAvailability,
  bannerPhaseLabel,
  costBand,
  costBarWidth,
  extraBadge,
  isWeaponPool,
  poolKind,
  ruleSummaryText,
} from "../lib/pools";
import type { Banner, CodexResource, GachaFiveStar, GachaOtherRecord } from "../lib/types";
import { CharacterAvatar, useResolvedAsset } from "./media";
import { Modal, RarityMark } from "./ui";
import { SourceLinks } from "./channels";

export function BannerCover({
  banner,
  eager = false,
  className = "",
}: {
  banner: Pick<Banner, "id" | "title" | "poolTypeId">;
  eager?: boolean;
  className?: string;
}) {
  const asset = useResolvedAsset("banner", banner.id, "key_visual");
  const [failed, setFailed] = useState(false);
  if (asset && !failed) {
    return (
      <div className={`cover-image ${className}`}>
        <img
          src={asset.url}
          alt={`${banner.title} 卡池封面`}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          onError={() => setFailed(true)}
        />
      </div>
    );
  }
  return (
    <div className={`cover-image cover-fallback pool-${banner.poolTypeId} ${className}`} aria-hidden>
      <Sparkles size={28} />
      <span>{banner.title}</span>
    </div>
  );
}

function costText(record: GachaFiveStar): string {
  if (record.cost !== null) return `${record.cost} 抽`;
  if (record.costMin !== null) return `≥${record.costMin} 抽`;
  return "抽数待确认";
}

function fiveStarBadges(record: GachaFiveStar): Array<{ label: string; tone: string }> {
  const badges: Array<{ label: string; tone: string }> = [];
  if (record.isLoss) {
    badges.push({ label: "歪", tone: "loss" });
  } else if (record.outcome === "featured") {
    if (record.guaranteeBefore === "large") badges.push({ label: "大保底", tone: "large" });
    else if (record.guaranteeBefore === "featured_guaranteed") badges.push({ label: "必出", tone: "guaranteed" });
    else badges.push({ label: "UP", tone: "up" });
  } else if (record.outcome === "not_applicable") {
    badges.push({ label: "常驻", tone: "standard" });
  } else {
    badges.push({ label: "待确认", tone: "pending" });
  }
  if (record.inferenceState === "confirmed") {
    const extra = extraBadge(record);
    if (extra) badges.push(extra);
  }
  return badges;
}

export function GachaRow({
  record,
  hardPity,
  expanded,
  onToggle,
}: {
  record: GachaFiveStar;
  hardPity: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const cost = record.cost ?? record.costMin;
  const band = costBand(cost);
  const badges = fiveStarBadges(record);
  const isWeapon = record.kind === "weapon";
  const isUp = !record.isLoss && record.outcome === "featured";
  const isStandard = record.outcome === "standard" || record.outcome === "not_applicable";
  return (
    <li className={`gacha-row ${record.isLoss ? "is-loss" : ""} ${isStandard ? "is-standard" : ""} ${isUp ? "is-up" : ""} ${expanded ? "is-open" : ""}`}>
      <button type="button" className="gacha-row-main" onClick={onToggle} aria-expanded={expanded}>
        <span className="gacha-avatar-wrap">
          <CharacterAvatar
            subjectType={isWeapon ? "weapon" : "resonator"}
            subjectId={record.resourceId}
            role={isWeapon ? "weapon_icon" : "avatar"}
            name={record.name}
            size={54}
            className="gacha-avatar"
            decorative
          />
          {isUp && (
            <span className="gacha-up-mark" aria-hidden="true">
              UP
            </span>
          )}
        </span>
        <div className="gacha-body">
          <div className="gacha-meta-line">
            <strong className="gacha-name">{record.name}</strong>
            <span className="gacha-banner">{record.bannerTitle ?? record.poolTypeName}</span>
            <time className="gacha-date">{formatDateTime(record.pulledAtRaw).slice(0, 10)}</time>
          </div>
          <div className="gacha-bar-line">
            <div className="pull-track">
              <div
                className={`pull-bar band-${band} ${record.cost === null ? "is-min" : ""}`}
                style={{ width: costBarWidth(cost, hardPity) }}
              >
                <span>{costText(record)}</span>
              </div>
            </div>
            <div className="gacha-badges">
              {badges.map((badge) => (
                <span key={badge.label} className={`row-badge badge-${badge.tone}`}>
                  {badge.label}
                </span>
              ))}
            </div>
          </div>
        </div>
        <ChevronDown size={16} className={`gacha-chevron ${expanded ? "is-open" : ""}`} aria-hidden />
      </button>
      {expanded && (
        <div className="gacha-detail">
          <dl className="detail-grid-inline">
            <div>
              <dt>卡池</dt>
              <dd>{record.bannerTitle ?? record.poolTypeName}</dd>
            </div>
            <div>
              <dt>抽取时间</dt>
              <dd>{formatDateTime(record.pulledAtRaw)}</dd>
            </div>
            <div>
              <dt>本金抽数</dt>
              <dd>{costText(record)}</dd>
            </div>
            <div>
              <dt>抽取前保底</dt>
              <dd>{record.guaranteeBefore ? guaranteeLabel(record.guaranteeBefore) : record.isLoss ? "未知（较早历史）" : "未知"}</dd>
            </div>
            <div>
              <dt>结果</dt>
              <dd>{record.isLoss ? "歪（常驻五星）" : record.outcomeLabel}</dd>
            </div>
            <div>
              <dt>卡池类型</dt>
              <dd>{record.poolTypeName}</dd>
            </div>
          </dl>
          {record.reasonsText.length > 0 && record.inferenceState !== "confirmed" && (
            <p className="gacha-detail-note">{record.reasonsText.join("；")}</p>
          )}
          {record.bannerId === null && record.outcome && record.outcome !== "unknown" && (
            <p className="gacha-detail-note">同期多池：结果按各卡池共同规则判定，不强行归入具体卡池。</p>
          )}
        </div>
      )}
    </li>
  );
}

export function OtherRecordRow({ record }: { record: GachaOtherRecord }) {
  const isWeapon = record.kind === "weapon";
  return (
    <li className="gacha-row gacha-row-other">
      <div className="gacha-row-main is-static">
        <CharacterAvatar
          subjectType={isWeapon ? "weapon" : "resonator"}
          subjectId={record.resourceId}
          role={isWeapon ? "weapon_icon" : "avatar"}
          name={record.name}
          size={40}
          className="gacha-avatar is-small"
          decorative
        />
        <div className="gacha-body">
          <div className="gacha-meta-line">
            <strong className="gacha-name">{record.name}</strong>
            <span className="gacha-banner">{record.bannerTitle ?? record.poolTypeName}</span>
            <time className="gacha-date">{formatDateTime(record.pulledAtRaw).slice(0, 10)}</time>
          </div>
        </div>
        <RarityMark quality={record.quality} />
      </div>
    </li>
  );
}

export function BannerDetailModal({
  banner,
  onClose,
}: {
  banner: Banner | null;
  onClose: () => void;
}) {
  if (!banner) return null;
  const isStandard = [3, 4].includes(banner.poolTypeId);
  const isWeapon = isWeaponPool(banner.poolTypeId);
  const fiveLabel = isStandard ? "五星名单" : "五星 UP";
  return (
    <Modal open onClose={onClose} title={banner.title} width={760}>
      <div className="banner-modal">
        <BannerCover banner={banner} eager className="banner-modal-cover" />
        <div className="banner-modal-tags">
          <span className="pill pill-teal">{banner.poolTypeName}</span>
          <span className={`pill ${banner.phase === "current" ? "pill-live" : ""}`}>{bannerPhaseLabel(banner.phase)}</span>
          {banner.phase === "current" && <span className="muted small">{bannerAvailability(banner)}</span>}
        </div>
        <p className="banner-modal-dates">
          {banner.version === "常驻" ? "常驻" : `${banner.version} 版本`} · {banner.runKindLabel} · {formatDateRange(banner.startsAt, banner.endsAt)}
        </p>

        <div className="modal-section">
          <h3>{fiveLabel}</h3>
          <div className="up-list">
            {banner.featuredFiveStars.map((item) => (
              <div key={item.id} className="up-person">
                <CharacterAvatar
                  subjectType={item.kind || (isWeapon ? "weapon" : "resonator")}
                  subjectId={item.id}
                  role={(item.kind || (isWeapon ? "weapon" : "resonator")) === "weapon" ? "weapon_icon" : "avatar"}
                  name={item.name}
                  size={60}
                  className="up-person-art"
                  decorative
                />
                <div className="up-person-copy">
                  <strong>{item.name}</strong>
                  <RarityMark quality={item.rarity || 5} />
                </div>
              </div>
            ))}
            {banner.featuredFiveStars.length === 0 && <p className="muted small">暂无五星名单</p>}
          </div>
        </div>

        {banner.featuredFourStars.length > 0 && (
          <div className="modal-section">
            <h3>四星 UP</h3>
            <div className="up-list up-list-four">
              {banner.featuredFourStars.map((item) => (
                <div key={item.id} className="up-person is-small">
                  <CharacterAvatar
                    subjectType={item.kind || (isWeapon ? "weapon" : "resonator")}
                    subjectId={item.id}
                    role={(item.kind || (isWeapon ? "weapon" : "resonator")) === "weapon" ? "weapon_icon" : "avatar"}
                    name={item.name}
                    size={44}
                    decorative
                  />
                  <div className="up-person-copy">
                    <strong>{item.name}</strong>
                    <RarityMark quality={item.rarity || 4} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="modal-section modal-rule">
          <div className="modal-rule-head">
            <h3>规则说明</h3>
            <span className="badge badge-neutral">
              {banner.verification === "confirmed" ? banner.ruleStatusLabel : "资料待确认"}
            </span>
          </div>
          <p>{ruleSummaryText(banner)}</p>
        </div>

        {banner.sources.length > 0 && (
          <details className="modal-sources">
            <summary>查看资料来源</summary>
            <SourceLinks sources={banner.sources} />
          </details>
        )}
      </div>
    </Modal>
  );
}

export function ResourceDetailModal({
  resource,
  banners,
  onClose,
}: {
  resource: CodexResource | null;
  banners: Banner[];
  onClose: () => void;
}) {
  if (!resource) return null;
  const isWeapon = resource.kind === "weapon";
  const related = banners.filter((b) => resource.bannerIds.includes(b.id)).slice(0, 12);
  const role = isWeapon ? "weapon_icon" : "portrait";
  const asset = useResolvedAsset(resource.kind, resource.id, role);
  const [failed, setFailed] = useState(false);
  return (
    <Modal open onClose={onClose} title={resource.name} width={720}>
      <div className="resource-modal">
        <div className={`resource-modal-art rarity-border-${resource.rarity}`}>
          {asset && !failed ? (
            <img src={asset.url} alt={resource.name} onError={() => setFailed(true)} />
          ) : (
            <CharacterAvatar
              subjectType={resource.kind}
              subjectId={resource.id}
              role={role}
              name={resource.name}
              size={220}
              decorative
            />
          )}
        </div>
        <div className="resource-modal-info">
          <div className="resource-modal-title">
            <span className="muted small">{resource.nameEn}</span>
          </div>
          <div className="resource-modal-tags">
            <span className="pill pill-teal">{isWeapon ? "武器" : "角色"}</span>
            <RarityMark quality={resource.rarity} />
          </div>
          <div className="modal-section">
            <h3>收录卡池</h3>
            {related.length > 0 ? (
              <ul className="resource-banner-list">
                {related.map((b) => (
                  <li key={b.id}>
                    <span>{b.title}</span>
                    <span className="muted small">{formatDateRange(b.startsAt, b.endsAt)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">暂无关联卡池。</p>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}

export function RarityStars({ quality }: { quality: number }) {
  return (
    <span className={`rarity-stars rarity-${quality}`} aria-label={`${quality} 星`}>
      {Array.from({ length: quality }).map((_, i) => (
        <Star key={i} size={11} fill="currentColor" aria-hidden />
      ))}
    </span>
  );
}
