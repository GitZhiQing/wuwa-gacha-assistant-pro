export type InferenceState = "confirmed" | "uncertain" | "facts_only";
export type RuleStatus = "confirmed" | "provisional" | "unknown";

export interface Inference {
  state: InferenceState;
  reasons: string[];
  reasonsText: string[];
}

export interface Account {
  id: string;
  label: string;
  playerIdMasked: string;
  serverIdMasked: string;
  region: string;
  regionLabel: string;
  timezone: string;
  createdAt: string;
  lastFullSyncAt: string | null;
  hasActiveLink: boolean;
  hasRememberedLink: boolean;
  recordCount: number;
}

export interface CatalogStatus {
  sequence: number;
  catalogVersion: string;
  schemaVersion: number;
  gameVersion: string;
  publishedAt: string;
  installedAt: string;
  source: "installed" | "local" | "baseline";
  degraded: boolean;
  updateConfigured: boolean;
  poolTypesCount: number;
  bannersCount: number;
  resourcesCount: number;
  resonatorsCount: number;
  weaponsCount: number;
}

export interface InstalledAsset {
  packId: string;
  scope: string;
  sequence: number;
  installedAt: string;
  bytes: number;
}

export interface AssetStatus {
  configured: boolean;
  installed: InstalledAsset | null;
  assetsCount: number;
  resonatorsCount: number;
  weaponsCount: number;
  bannersCount: number;
  cacheBytes: number;
  cacheLimitBytes: number;
  lastError: string | null;
  downloading: boolean;
  localArtDir: string;
  localArtFiles: number;
  builtinAssets: number;
  builtinResonators: number;
  builtinWeapons: number;
  builtinBanners: number;
}

export interface CreditSource {
  id: string;
  name: string;
  kind: string;
  url: string;
  usage: string;
  note?: string;
}

export interface Credits {
  copyright: string;
  updatedAt: string;
  sources: CreditSource[];
  removal: string;
}

export interface PendingLink {
  pendingId: string;
  playerIdMasked: string;
  serverIdMasked: string;
  origin: string;
  sourceLabel: string | null;
  capturedAt: string;
  serverKnown: boolean;
  region: string | null;
  timezone: string | null;
  existingAccountId: string | null;
  needsSync: boolean;
}

export interface LogCandidate {
  path: string;
  exists: boolean;
  userAdded: boolean;
  watched: boolean;
}

export interface CloudState {
  open: boolean;
  label: string | null;
  host: string | null;
  captured: boolean;
  openedAt: string | null;
}

export interface Settings {
  theme: "system" | "dark" | "light";
  language: string;
  autoSyncOnCapture: boolean;
  cloudAutoAssist: boolean;
  assetAutoDownload: boolean;
  logCandidates: string[];
  rememberLinkAccounts: string[];
}

export interface Bootstrap {
  appVersion: string;
  dataDir: string;
  accounts: Account[];
  settings: Settings;
  catalog: CatalogStatus;
  assets: AssetStatus;
  pendingLinks: PendingLink[];
  logCandidates: LogCandidate[];
  watchedPaths: string[];
  cloud: CloudState;
  isFirstRun: boolean;
  credits: Credits;
  hasBuiltinAssets: boolean;
}

export interface Source {
  id: string;
  kind: string;
  url: string;
  retrievedAt: string | null;
}

export interface RuleInfo {
  packId: string | null;
  status: RuleStatus;
  statusLabel: string;
  hardPity: number | null;
  featuredPolicy: string;
  featuredPolicyLabel: string;
  carryMode: string;
  carryGroup: string | null;
  standardRosterId: string | null;
  description: string;
  sources: Source[];
}

export interface Pity {
  current: number | null;
  minimum: number | null;
  hardPity: number | null;
  distance: number | null;
  guarantee: "small" | "large" | "featured_guaranteed" | null;
  ruleStatus: RuleStatus;
  ruleStatusLabel: string;
  inference: Inference;
}

export interface ResourceRef {
  id: number;
  name: string;
  kind: string;
  rarity: number;
}

export interface Banner {
  id: string;
  poolTypeId: number;
  poolTypeName: string;
  region: string;
  version: string;
  title: string;
  runKind: "debut" | "rerun" | "special";
  runKindLabel: string;
  rerunOrdinal: number | null;
  rerunLabel: string;
  startsAt: string;
  endsAt: string;
  verification: string;
  rulePackId: string;
  ruleStatus: RuleStatus;
  ruleStatusLabel: string;
  featuredFiveStarIds: number[];
  featuredFourStarIds: number[];
  featuredFiveStars: ResourceRef[];
  featuredFourStars: ResourceRef[];
  sources: Source[];
  hasAttribution: boolean;
  phase: "current" | "upcoming" | "ended";
}

export interface BannerHero {
  banner: Banner;
  rule: RuleInfo;
  pity: Pity;
}

export interface FiveStar {
  recordId: number;
  resourceId: number;
  name: string;
  quality: number;
  pulledAtRaw: string;
  poolTypeId: number;
  poolTypeName: string;
  bannerId: string | null;
  bannerTitle: string | null;
  outcome: string | null;
  outcomeLabel: string | null;
  fiveStarCost: number | null;
  fiveStarCostMin: number | null;
  reasons: string[];
  reasonsText: string[];
  source: string;
}

export interface Metrics {
  totalPulls: number;
  fiveStarCount: number;
  averageFiveStarPulls: number | null;
  featuredCount: number;
  standardCount: number;
  classifiedFiveStars: number;
  upRate: number | null;
  upInference: Inference;
  latestFiveStars: FiveStar[];
}

export interface RecordRow {
  id: number;
  poolTypeId: number;
  poolTypeName: string;
  resourceId: number;
  name: string;
  quality: number;
  resourceKind: string;
  units: number;
  pulledAtRaw: string;
  pulledAtUtc: string | null;
  snapshotIndex: number;
  occurrence: number;
  source: string;
  isImported: boolean;
  assignmentStatus: "exact" | "derived" | "ambiguous" | "unassigned";
  assignmentStatusLabel: string;
  assignmentReason: string;
  assignmentReasonLabel: string;
  bannerId: string | null;
  bannerTitle: string | null;
  fiveStarCost: number | null;
  fiveStarCostMin: number | null;
  outcome: string | null;
  outcomeLabel: string | null;
  guaranteeBefore: "small" | "large" | "featured_guaranteed" | null;
  inference: Inference;
  reasons: string[];
  reasonsText: string[];
  isFiveStar: boolean;
}

export interface RecordsDto {
  records: RecordRow[];
  total: number;
  fiveStarCount: number;
  importedCount: number;
}

export interface AttributionCounts {
  exact: number;
  derived: number;
  ambiguous: number;
  unassigned: number;
}

export interface BannerDetail {
  banner: Banner;
  rule: RuleInfo;
  pity: Pity;
  metrics: Metrics;
  records: RecordRow[];
  attributionCounts: AttributionCounts;
}

export interface UnarchivedGroup {
  poolTypeId: number;
  poolTypeName: string;
  ruleStatus: RuleStatus;
  ruleStatusLabel: string;
  totalPulls: number;
  fiveStars: number;
  recordCount: number;
  ambiguousCount: number;
  unassignedCount: number;
  latestPulledAt: string | null;
  pity: Pity;
}

export interface BannerList {
  current: BannerHero[];
  upcoming: Banner[];
  history: Banner[];
  unarchived: UnarchivedGroup[];
}

export interface Alert {
  kind: string;
  severity: "neutral" | "info" | "amber";
  title: string;
  detail: string;
  action: string;
}

export interface PoolTypeStat {
  poolTypeId: number;
  poolTypeName: string;
  totalPulls: number;
  fiveStars: number;
  ruleStatus: RuleStatus;
  ruleStatusLabel: string;
  inference: Inference;
  currentPity: number | null;
  currentPityMin: number | null;
  guarantee: string | null;
  hasRecords: boolean;
}

export interface PoolSyncResult {
  poolTypeId: number;
  poolTypeKey: string;
  poolTypeName: string;
  status: "ok" | "failed" | "skipped";
  recordsInSnapshot: number;
  inserted: number;
  errorClass: string | null;
  errorDetailRedacted: string | null;
}

export interface SyncSummary {
  accountId: string;
  provider: string;
  result: "full" | "partial" | "failed" | "expired";
  errorClass: string | null;
  errorDetailRedacted: string | null;
  pools: PoolSyncResult[];
  insertedTotal: number;
  totalPools: number;
  completedPools: number;
  catalogSequence: number;
  startedAt: string;
  finishedAt: string;
  lastFullSyncAt: string | null;
  expired: boolean;
  message: string;
}

export interface SyncRun {
  id: number;
  provider: string;
  result: string;
  startedAt: string | null;
}

export interface SyncState {
  accountId: string | null;
  lastSync: SyncSummary | null;
  pendingLink: PendingLink | null;
  hasActiveLink: boolean;
  hasRememberedLink: boolean;
  linkReady: boolean;
  logCandidates: LogCandidate[];
  watchedPaths: string[];
  cloud: CloudState;
  syncBusy: boolean;
  recentRuns: SyncRun[];
}

export interface Overview {
  account: Account;
  heroBanners: BannerHero[];
  metrics: Metrics;
  alerts: Alert[];
  poolStats: PoolTypeStat[];
  recordCount: number;
  importedCount: number;
  lastSync: SyncSummary | null;
}

export type ImportGroupMatchStatus = "existing" | "new" | "needs_region" | "unidentified";

export interface ImportGroupPreview {
  groupIndex: number;
  label: string;
  playerIdMasked: string | null;
  serverIdMasked: string | null;
  region: string | null;
  recordCount: number;
  duplicateEstimate: number | null;
  matchStatus: ImportGroupMatchStatus;
  existingAccountId: string | null;
  existingAccountLabel: string | null;
}

export interface ImportPreview {
  importId: string;
  format: string;
  formatLabel: string;
  groups: ImportGroupPreview[];
  recordsTotal: number;
  invalidRecords: number;
  duplicateEstimate: number;
  notes: string[];
}

export interface ImportGroupSelection {
  groupIndex: number;
  region?: string | null;
  targetAccountId?: string | null;
  newAccountRegion?: string | null;
  newAccountLabel?: string | null;
}

export interface ImportAccountResult {
  accountId: string;
  label: string;
  region: string;
  playerIdMasked: string;
  created: boolean;
}

export interface ApplyImportResult {
  added: number;
  skipped: number;
  invalidSkipped: number;
  accountsCreated: number;
  accountIds: string[];
  accountResults: ImportAccountResult[];
}

export interface LegacyPoolSummary {
  poolTypeId: number;
  poolName: string;
  recordsTotal: number;
  inserted: number;
  skipped: number;
}

export interface LegacySyncSummary {
  sourceKind: "database" | "json" | string;
  sourcePath: string;
  recordsTotal: number;
  inserted: number;
  skipped: number;
  dateFrom: string | null;
  dateTo: string | null;
  pools: LegacyPoolSummary[];
}

export interface ResolvedAsset {
  assetId: string;
  url: string;
  width: number;
  height: number;
  dominantColor: string | null;
  lqip: string | null;
}

export interface GachaStats {
  totalPulls: number;
  fiveStarCount: number;
  upCount: number;
  lossCount: number;
  guaranteedFeaturedCount: number;
  unknownCount: number;
  unclassifiedCount: number;
  standardFiveStarCount: number;
  averageFiveStarPulls: number | null;
  averageFiveStarPullsMin: number | null;
  knownCostCount: number;
  averageUpPulls: number | null;
  averageUpPullsMin: number | null;
  featuredCharacterCount: number;
  averageFeaturedCharacterPulls: number | null;
  averageFeaturedCharacterPullsMin: number | null;
  lossRate: number | null;
  upRate: number | null;
  inference: Inference | null;
}

export interface GachaFiveStar {
  recordId: number;
  resourceId: number;
  name: string;
  kind: string;
  rarity: number;
  poolTypeId: number;
  poolTypeName: string;
  bannerId: string | null;
  bannerTitle: string | null;
  pulledAtRaw: string;
  pulledAtUtc: string | null;
  cost: number | null;
  costMin: number | null;
  outcome: "featured" | "standard" | "unknown" | "not_applicable" | null;
  outcomeLabel: string;
  isLoss: boolean;
  guaranteeBefore: "small" | "large" | "featured_guaranteed" | null;
  inferenceState: InferenceState;
  reasons: string[];
  reasonsText: string[];
  units: number;
}

export interface GachaOtherRecord {
  recordId: number;
  resourceId: number;
  name: string;
  kind: string;
  quality: number;
  units: number;
  poolTypeId: number;
  poolTypeName: string;
  bannerTitle: string | null;
  pulledAtRaw: string;
  pulledAtUtc: string | null;
}

export interface GachaGroup {
  key: string;
  label: string;
  poolTypeIds: number[];
  stats: GachaStats;
  currentPity: number | null;
  currentPityMin: number | null;
  hardPity: number | null;
  guarantee: "small" | "large" | "featured_guaranteed" | null;
  ruleStatus: RuleStatus;
  ruleStatusLabel: string;
  fiveStars: GachaFiveStar[];
  otherRecords: GachaOtherRecord[];
}

export interface GachaSummary {
  account: Account;
  totals: GachaStats;
  groups: GachaGroup[];
  currentBanners: Banner[];
  catalogVersion: string;
  gameVersion: string;
  recordCount: number;
  firstRecordAt: string | null;
  lastRecordAt: string | null;
  spanDays: number | null;
}

export interface CodexResource {
  id: number;
  kind: string;
  rarity: number;
  name: string;
  nameEn: string;
  aliases: string[];
  bannerIds: string[];
  standard: boolean;
}

export interface Codex {
  region: string;
  catalogVersion: string;
  gameVersion: string;
  banners: Banner[];
  resources: CodexResource[];
}
