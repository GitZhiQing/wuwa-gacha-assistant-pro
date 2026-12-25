import { useEffect, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { Banner, BannerHero as BannerHeroData } from "../lib/types";
import { formatDateRange, initials, placeholderPalette } from "../lib/format";
import { ConfidenceBadge, PityGauge } from "./ui";

export function useResolvedAsset(subjectType: string, subjectId: string | number, role: string) {
  const query = useQuery({
    queryKey: ["asset", subjectType, String(subjectId), role],
    queryFn: () => api.resolveAsset(subjectType, String(subjectId), role),
    staleTime: 5 * 60_000,
    retry: false,
  });
  return query.data ?? null;
}

export function CharacterAvatar({
  subjectType,
  subjectId,
  role = "avatar",
  name,
  size = 40,
  className = "",
  rounded = "card",
  decorative = false,
}: {
  subjectType: string;
  subjectId: string | number;
  role?: string;
  name?: string;
  size?: number;
  className?: string;
  rounded?: "circle" | "card";
  decorative?: boolean;
}) {
  const asset = useResolvedAsset(subjectType, subjectId, role);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  useEffect(() => {
    setFailedUrl(null);
  }, [asset?.url]);
  const showImage = asset && failedUrl !== asset.url;
  const palette = placeholderPalette(`${subjectType}:${subjectId}`);
  const label = name?.trim() || `资源 ${subjectId}`;
  const style: CSSProperties = {
    width: size,
    height: size,
    background: `linear-gradient(145deg, ${palette.from}, ${palette.to})`,
    color: palette.text,
  };
  return (
    <span
      className={`avatar avatar-${rounded} ${className}`}
      style={style}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : `${label} 头像`}
      aria-hidden={decorative ? true : undefined}
    >
      {showImage && asset ? (
        <img
          src={asset.url}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrl(asset.url)}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      ) : (
        <span className="avatar-initial" style={{ fontSize: Math.max(11, Math.round(size * 0.36)) }} aria-hidden>
          {initials(name ?? "", subjectId)}
        </span>
      )}
    </span>
  );
}

export function BannerBackdrop({ banner, eager = false }: { banner: Banner; eager?: boolean }) {
  const asset = useResolvedAsset("banner", banner.id, "key_visual");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [asset?.url]);
  const palette = placeholderPalette(banner.id);
  const style = {
    "--art-from": palette.from,
    "--art-to": palette.to,
    "--art-accent": palette.accent,
  } as CSSProperties;
  if (asset && !failed) {
    return (
      <div className="hero-backdrop" style={style}>
        <img
          className="hero-image"
          src={asset.url}
          alt={`${banner.title} 主视觉`}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          onError={() => setFailed(true)}
        />
      </div>
    );
  }
  return (
    <div className="hero-backdrop hero-backdrop-art" style={style} aria-hidden>
      <div className="hero-art-grid" />
      <div className="hero-art-arc hero-art-arc-a" />
      <div className="hero-art-arc hero-art-arc-b" />
      <div className="hero-art-star" />
    </div>
  );
}

export function BannerHero({
  hero,
  children,
  actions,
  compact = false,
  eager = false,
  className = "",
}: {
  hero: BannerHeroData;
  children?: ReactNode;
  actions?: ReactNode;
  compact?: boolean;
  eager?: boolean;
  className?: string;
}) {
  const { banner, pity } = hero;
  return (
    <section className={`banner-hero ${compact ? "is-compact" : ""} ${className}`} aria-label={`${banner.title} 卡池主视觉`}>
      <BannerBackdrop banner={banner} eager={eager} />
      <div className="hero-content">
        <div className="hero-main">
          <div className="hero-badges">
            <span className="hero-chip">{banner.poolTypeName}</span>
            <span className="hero-chip">{banner.rerunLabel}</span>
            <ConfidenceBadge
              tone={banner.ruleStatus === "confirmed" ? "confirmed" : banner.ruleStatus === "provisional" ? "pending" : "uncertain"}
              label={banner.ruleStatusLabel}
              size="sm"
            />
            {banner.phase === "current" && <span className="hero-chip hero-chip-current">当期</span>}
          </div>
          <h1 className="hero-title">{banner.title}</h1>
          <p className="hero-meta">
            <time dateTime={banner.startsAt}>{formatDateRange(banner.startsAt, banner.endsAt)}</time>
            <span aria-hidden> · </span>
            <span>{banner.poolTypeName}</span>
          </p>
          {children && <div className="hero-children">{children}</div>}
          {actions && <div className="hero-actions">{actions}</div>}
        </div>
        <div className="hero-side">
          <PityGauge pity={pity} />
        </div>
      </div>
    </section>
  );
}

export function UpResourceCard({
  resourceId,
  name,
  kind,
  featured = true,
}: {
  resourceId: number;
  name?: string;
  kind: "resonator" | "weapon";
  featured?: boolean;
}) {
  const palette = placeholderPalette(`resonator:${resourceId}`);
  return (
    <div className={`up-card ${featured ? "" : "is-minor"}`}>
      <CharacterAvatar
        subjectType={kind}
        subjectId={resourceId}
        role={kind === "weapon" ? "weapon_icon" : "portrait"}
        name={name}
        size={featured ? 118 : 58}
        rounded="card"
        className="up-card-art"
      />
      <div className="up-card-info">
        <RarityLine featured={featured} />
        <strong>{name || "未命名"}</strong>
        <span style={{ color: palette.accent }} className="up-card-id">
          {kind === "weapon" ? "武器" : "角色"} · {featured ? "五星" : "四星"}
        </span>
      </div>
    </div>
  );
}

function RarityLine({ featured }: { featured: boolean }) {
  return (
    <span className="up-rarity" aria-label={featured ? "五星 UP" : "四星 UP"}>
      <svg viewBox="0 0 24 24" aria-hidden className="rarity-star">
        <path fill="currentColor" d="M12 2.6l2.8 6 6.5.9-4.7 4.5 1.2 6.4L12 17.3 6.2 20.4l1.2-6.4L2.7 9.5l6.5-.9z" />
      </svg>
      {featured ? "5★ UP" : "4★ UP"}
    </span>
  );
}
