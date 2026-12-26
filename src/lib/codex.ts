import type { Banner, CodexResource } from "./types";

const RARITY_ORDER: Record<number, number> = { 5: 0, 4: 1, 3: 2 };
const KIND_ORDER: Record<string, number> = { resonator: 0, weapon: 1 };

export function sortCodexResources(
  resources: CodexResource[],
  banners: Array<Pick<Banner, "id" | "startsAt" | "runKind">>,
): CodexResource[] {
  const byId = new Map<string, { at: number; runKind: string }>();
  for (const banner of banners) {
    const at = Date.parse(banner.startsAt);
    if (Number.isFinite(at)) byId.set(banner.id, { at, runKind: banner.runKind });
  }

  const appearanceOf = (resource: CodexResource): { known: boolean; at: number } => {
    let debut = Number.POSITIVE_INFINITY;
    let earliest = Number.POSITIVE_INFINITY;
    for (const id of resource.bannerIds) {
      const banner = byId.get(id);
      if (!banner) continue;
      if (banner.at < earliest) earliest = banner.at;
      if (banner.runKind === "debut" && banner.at < debut) debut = banner.at;
    }
    if (Number.isFinite(debut)) return { known: true, at: debut };
    return {
      known: false,
      at: Number.isFinite(earliest) ? earliest : Number.NEGATIVE_INFINITY,
    };
  };

  return [...resources].sort((a, b) => {
    const kind = (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9);
    if (kind !== 0) return kind;

    const rarity = (RARITY_ORDER[a.rarity] ?? 9) - (RARITY_ORDER[b.rarity] ?? 9);
    if (rarity !== 0) return rarity;

    if (a.rarity >= 5) {
      const ownership = Number(a.standard) - Number(b.standard);
      if (ownership !== 0) return ownership;
    }

    const aAppearance = appearanceOf(a);
    const bAppearance = appearanceOf(b);
    if (aAppearance.known !== bAppearance.known) return aAppearance.known ? -1 : 1;
    if (aAppearance.at !== bAppearance.at) return bAppearance.at > aAppearance.at ? 1 : -1;

    return a.name.localeCompare(b.name, "zh-Hans");
  });
}
