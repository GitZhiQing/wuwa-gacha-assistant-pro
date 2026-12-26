import { useState } from "react";
import { ChevronDown, Sparkles } from "lucide-react";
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
import { Modal, RarityLabel, ResourceBadge } from "./ui";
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
  if (!record.isLoss) {
    if (record.outcome === "featured") {
      if (record.guaranteeBefore === "large") badges.push({ label: "大保底", tone: "large" });
      else if (record.guaranteeBefore === "featured_guaranteed") badges.push({ label: "必出", tone: "guaranteed" });
    } else if (record.outcome === "not_applicable") {
      badges.push({ label: "常驻", tone: "standard" });
    } else {
      badges.push({ label: "待确认", tone: "pending" });
    }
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
  const rarity = record.rarity ?? 5;
  const ownership = isUp ? "限定" : record.isLoss || isStandard ? "常驻" : null;
  return (
    <li
      className={`gacha-row ${record.isLoss ? "is-loss" : ""} ${isStandard ? "is-standard" : ""} ${isUp ? "is-up" : ""} ${expanded ? "is-open" : ""}`}
      data-rarity={rarity}
    >
      <button type="button" className="gacha-row-main" onClick={onToggle} aria-expanded={expanded}>
        <span className="gacha-avatar-wrap">
          <CharacterAvatar
            subjectType={isWeapon ? "weapon" : "resonator"}
            subjectId={record.resourceId}
            role={isWeapon ? "weapon_icon" : "avatar"}
            name={record.name}
            size={54}
            className="gacha-avatar"
            rounded={isWeapon ? "card" : "circle"}
            rarity={rarity}
            decorative
          />
          {isUp && <span className="gacha-mark is-up">UP</span>}
          {record.isLoss && <span className="gacha-mark is-loss">歪</span>}
        </span>
        <div className="gacha-body">
          <div className="gacha-meta-line">
            <strong className="gacha-name">{record.name}</strong>
            {ownership ? (
              <ResourceBadge quality={rarity} standard={ownership === "常驻"} />
            ) : (
              <RarityLabel quality={rarity} />
            )}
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
            {badges.length > 0 && (
              <div className="gacha-badges">
                {badges.map((badge) => (
                  <span key={badge.label} className={`row-badge badge-${badge.tone}`}>
                    {badge.label}
                  </span>
                ))}
              </div>
            )}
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
    <li className="gacha-row gacha-row-other" data-rarity={record.quality}>
      <div className="gacha-row-main is-static">
        <CharacterAvatar
          subjectType={isWeapon ? "weapon" : "resonator"}
          subjectId={record.resourceId}
          role={isWeapon ? "weapon_icon" : "avatar"}
          name={record.name}
          size={40}
          className="gacha-avatar"
          rounded={isWeapon ? "card" : "circle"}
          rarity={record.quality}
          decorative
        />
        <div className="gacha-body">
          <div className="gacha-meta-line">
            <strong className="gacha-name">{record.name}</strong>
            <ResourceBadge quality={record.quality} />
            <span className="gacha-banner">{record.bannerTitle ?? record.poolTypeName}</span>
            <time className="gacha-date">{formatDateTime(record.pulledAtRaw).slice(0, 10)}</time>
          </div>
        </div>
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
          <span className="tag-neutral">{banner.poolTypeName}</span>
          <span className={`tag-neutral ${banner.phase === "current" ? "is-live" : ""}`}>{bannerPhaseLabel(banner.phase)}</span>
          {banner.phase === "current" && <span className="muted small">{bannerAvailability(banner)}</span>}
        </div>
        <p className="banner-modal-dates">
          {banner.version === "常驻" ? "常驻" : `${banner.version} 版本`} · {banner.runKindLabel} · {formatDateRange(banner.startsAt, banner.endsAt)}
        </p>

        <div className="modal-section up-group" data-rarity="5">
          <div className="up-group-head">
            <h3>{fiveLabel}</h3>
            {banner.featuredFiveStars.length > 0 && <span>{banner.featuredFiveStars.length} 名</span>}
          </div>
          <div className="up-list">
            {banner.featuredFiveStars.map((item) => {
              const kind = item.kind || (isWeapon ? "weapon" : "resonator");
              return (
                <div key={item.id} className="up-person">
                  <CharacterAvatar
                    subjectType={kind}
                    subjectId={item.id}
                    role={kind === "weapon" ? "weapon_icon" : "avatar"}
                    name={item.name}
                    size={60}
                    rounded={kind === "weapon" ? "card" : "circle"}
                    rarity={5}
                    decorative
                  />
                  <div className="up-person-copy">
                    <strong>{item.name}</strong>
                  </div>
                </div>
              );
            })}
            {banner.featuredFiveStars.length === 0 && <p className="muted small up-empty">暂无五星名单</p>}
          </div>
        </div>

        {banner.featuredFourStars.length > 0 && (
          <div className="modal-section up-group" data-rarity="4">
            <div className="up-group-head">
              <h3>四星 UP</h3>
              <span>{banner.featuredFourStars.length} 名</span>
            </div>
            <div className="up-list up-list-four">
              {banner.featuredFourStars.map((item) => {
                const kind = item.kind || (isWeapon ? "weapon" : "resonator");
                return (
                  <div key={item.id} className="up-person is-small">
                    <CharacterAvatar
                      subjectType={kind}
                      subjectId={item.id}
                      role={kind === "weapon" ? "weapon_icon" : "avatar"}
                      name={item.name}
                      size={44}
                      rounded={kind === "weapon" ? "card" : "circle"}
                      rarity={4}
                      decorative
                    />
                    <div className="up-person-copy">
                      <strong>{item.name}</strong>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="modal-rule">
          <div className="modal-rule-head">
            <h3>规则说明</h3>
            <span className={`rule-status ${banner.verification === "confirmed" ? "is-confirmed" : "is-pending"}`}>
              {banner.verification === "confirmed" ? banner.ruleStatusLabel : "资料待确认"}
            </span>
          </div>
          <p>{ruleSummaryText(banner)}</p>
        </div>

        {banner.sources.length > 0 && (
          <details className="modal-sources">
            <summary>
              <span className="modal-sources-title">
                资料来源
                <span className="modal-sources-count">{banner.sources.length}</span>
              </span>
              <ChevronDown size={15} className="modal-sources-chevron" aria-hidden />
            </summary>
            <div className="modal-sources-body">
              <SourceLinks sources={banner.sources} variant="rows" />
            </div>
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
        <div className="resource-modal-art" data-rarity={resource.rarity}>
          {asset && !failed ? (
            <img src={asset.url} alt={resource.name} onError={() => setFailed(true)} />
          ) : (
            <CharacterAvatar
              subjectType={resource.kind}
              subjectId={resource.id}
              role={role}
              name={resource.name}
              size={220}
              rarity={resource.rarity}
              decorative
            />
          )}
        </div>
        <div className="resource-modal-info">
          <div className="resource-modal-title">
            <span className="muted small">{resource.nameEn}</span>
          </div>
          <div className="resource-modal-tags">
            <ResourceBadge quality={resource.rarity} standard={resource.standard} />
            <RarityLabel quality={resource.rarity} />
            <span className="tag-neutral">{isWeapon ? "武器" : "角色"}</span>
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

