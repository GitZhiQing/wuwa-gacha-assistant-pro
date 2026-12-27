import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import { demoInvoke, isDemoMode } from "./demo";
import type {
  Account,
  ApplyImportResult,
  AssetStatus,
  BannerDetail,
  BannerList,
  Bootstrap,
  CatalogStatus,
  Codex,
  GachaSummary,
  ImportGroupSelection,
  ImportPreview,
  LegacySyncSummary,
  LogCandidate,
  Overview,
  PendingLink,
  RecordsDto,
  ResolvedAsset,
  Settings,
  SyncState,
  SyncSummary,
} from "./types";

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (isDemoMode()) {
    return demoInvoke<T>(command, args ?? {});
  }
  return invoke<T>(command, args);
}

function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return "操作失败，请稍后重试";
}

export const api = {
  getBootstrap: () => call<Bootstrap>("get_bootstrap"),
  getOverview: (accountId: string) => call<Overview>("get_overview", { accountId }),
  getGachaSummary: (accountId: string) => call<GachaSummary>("get_gacha_summary", { accountId }),
  getCodex: (accountId: string) => call<Codex>("get_codex", { accountId }),
  getBannerList: (accountId: string) => call<BannerList>("get_banner_list", { accountId }),
  getBannerDetail: (accountId: string, bannerId: string) =>
    call<BannerDetail>("get_banner_detail", { accountId, bannerId }),
  getRecords: (accountId: string) => call<RecordsDto>("get_records", { accountId }),
  getSyncState: (accountId: string | null) =>
    call<SyncState>("get_sync_state", { accountId }),
  startSync: (accountId: string, provider?: string) =>
    call<SyncSummary>("start_sync", { accountId, provider: provider ?? null }),
  submitManualLink: (text: string) => call<PendingLink>("submit_manual_link", { text }),
  confirmPendingRegion: (pendingId: string, region: string) =>
    call<Account>("confirm_pending_region", { pendingId, region }),
  discardPendingLink: (pendingId: string) =>
    call<void>("discard_pending_link", { pendingId }),
  updateAccountLabel: (accountId: string, label: string) =>
    call<Account>("update_account_label", { accountId, label }),
  setAccountTimezone: (accountId: string, timezone: string) =>
    call<Account>("set_account_timezone", { accountId, timezone }),
  deleteAccount: (accountId: string) => call<void>("delete_account", { accountId }),
  addLogCandidate: (path: string) => call<LogCandidate[]>("add_log_candidate", { path }),
  removeLogCandidate: (path: string) => call<LogCandidate[]>("remove_log_candidate", { path }),
  refreshLogCandidates: () => call<LogCandidate[]>("refresh_log_candidates"),
  openCloudPage: () => call<void>("open_cloud_page"),
  openCloudBookmarkletHelper: () => call<void>("open_cloud_bookmarklet_helper"),
  startCloudClipboardWatch: () => call<void>("start_cloud_clipboard_watch"),
  stopCloudClipboardWatch: () => call<void>("stop_cloud_clipboard_watch"),
  getCatalogStatus: () => call<CatalogStatus>("get_catalog_status"),
  checkCatalogUpdate: () => call<CatalogStatus>("check_catalog_update"),
  importLocalCatalog: (path: string) => call<CatalogStatus>("import_local_catalog", { path }),
  resetLocalCatalog: () => call<CatalogStatus>("reset_local_catalog"),
  exportCurrentCatalog: (path: string) => call<void>("export_current_catalog", { path }),
  openLocalArtDir: () => call<string>("open_local_art_dir"),
  getAssetStatus: () => call<AssetStatus>("get_asset_status"),
  startAssetUpdate: (scope: "featured" | "full") =>
    call<void>("start_asset_update", { scope }),
  pauseAssetDownload: () => call<void>("pause_asset_download"),
  clearAssetCache: () => call<AssetStatus>("clear_asset_cache"),
  resolveAsset: (subjectType: string, subjectId: string, role: string) =>
    call<ResolvedAsset | null>("resolve_asset", { subjectType, subjectId, role }),
  getSettings: () => call<Settings>("get_settings"),
  updateSettings: (settings: Settings) => call<Settings>("update_settings", { settings }),
  exportBackup: (path: string) => call<void>("export_backup", { path }),
  exportShare: (accountId: string, path: string) =>
    call<void>("export_share", { accountId, path }),
  changeDataDir: (newDir: string, mode: "migrate" | "fresh") =>
    call<string>("change_data_dir", { newDir, mode }),
  restartApp: () => call<void>("restart_app"),
  syncLegacyAssistant: (
    accountId: string,
    sourcePath: string | null = null,
    confirmUnverifiedJson = false,
  ) =>
    call<LegacySyncSummary>("sync_legacy_assistant", {
      accountId,
      sourcePath,
      confirmUnverifiedJson,
    }),
  previewImport: (path: string) => call<ImportPreview>("preview_import", { path }),
  previewAppDataImport: (path: string) =>
    call<ImportPreview>("preview_app_data_import", { path }),
  discardImport: (importId: string) => call<void>("discard_import", { importId }),
  applyImport: (importId: string, selections: ImportGroupSelection[]) =>
    call<ApplyImportResult>("apply_import", { importId, selections }),
  openExternal: (url: string) => call<void>("open_external", { url }),
};

export { errorText };

export async function onAppEvent(
  name: string,
  handler: (payload: unknown) => void,
): Promise<() => void> {
  if (isDemoMode()) return () => {};
  try {
    return await listen(name, (event) => handler(event.payload));
  } catch {
    return () => {};
  }
}

export async function pickLogFile(): Promise<string | null> {
  if (isDemoMode()) return "C:\\Games\\Wuthering Waves\\Client\\Saved\\Logs\\Client.log";
  const selected = await open({
    multiple: false,
    directory: false,
    title: "选择 Client.log",
    filters: [{ name: "日志文件", extensions: ["log"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickLogDirectory(): Promise<string | null> {
  if (isDemoMode()) return "C:\\Games\\Wuthering Waves";
  const selected = await open({
    multiple: false,
    directory: true,
    title: "选择游戏目录",
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickCatalogFile(): Promise<string | null> {
  if (isDemoMode()) return "C:\\Users\\Demo\\Documents\\wuwa-catalog.json";
  const selected = await open({
    multiple: false,
    directory: false,
    title: "选择卡池数据文件",
    filters: [{ name: "卡池数据文件", extensions: ["json"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickJsonFile(): Promise<string | null> {
  if (isDemoMode()) return "C:\\Users\\Demo\\Downloads\\wuwa-backup.json";
  const selected = await open({
    multiple: false,
    directory: false,
    title: "选择导入文件",
    filters: [{ name: "记录文件", extensions: ["json"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickAppDataDirectory(): Promise<string | null> {
  if (isDemoMode()) return "C:\\Users\\Demo\\AppData\\Roaming\\com.wuwa.gacha-assistant";
  const selected = await open({
    multiple: false,
    directory: true,
    title: "选择旧版本应用数据目录（包含 wuwa-gacha-assistant.sqlite3）",
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickDataDirectory(): Promise<string | null> {
  if (isDemoMode()) return "D:\\WuwaGachaAssistantData";
  const selected = await open({
    multiple: false,
    directory: true,
    title: "选择新的应用数据目录",
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickLegacyAssistantSource(): Promise<string | null> {
  if (isDemoMode()) return "C:\\Users\\Demo\\AppData\\Roaming\\com.wuwa.gacha-assistant";
  const selected = await open({
    multiple: false,
    directory: true,
    title: "选择旧版抽卡助手数据目录（包含 gacha.db 或 data 文件夹）",
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickSavePath(
  defaultName: string,
  filterName = "记录文件",
): Promise<string | null> {
  if (isDemoMode()) return `C:\\Users\\Demo\\Documents\\${defaultName}`;
  const selected = await save({
    title: "选择保存位置",
    defaultPath: defaultName,
    filters: [{ name: filterName, extensions: ["json"] }],
  });
  return typeof selected === "string" ? selected : null;
}
