import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "./ui";
import { DataDialog } from "./DataDialog";
import { demoInvoke } from "../lib/demo";
import { ActiveAccountContext } from "../lib/app-context";
import type { Account, ApplyImportResult, Bootstrap, ImportPreview } from "../lib/types";

const mocks = vi.hoisted(() => ({
  pickJsonFile: vi.fn(),
  pickAppDataDirectory: vi.fn(),
  pickLegacyAssistantSource: vi.fn(),
  previewImport: vi.fn(),
  previewAppDataImport: vi.fn(),
  applyImport: vi.fn(),
  discardImport: vi.fn(),
  syncLegacyAssistant: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  api: {
    previewImport: mocks.previewImport,
    previewAppDataImport: mocks.previewAppDataImport,
    applyImport: mocks.applyImport,
    discardImport: mocks.discardImport,
    syncLegacyAssistant: mocks.syncLegacyAssistant,
  },
  errorText: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  pickJsonFile: mocks.pickJsonFile,
  pickAppDataDirectory: mocks.pickAppDataDirectory,
  pickLegacyAssistantSource: mocks.pickLegacyAssistantSource,
  pickLogDirectory: vi.fn(),
  pickLogFile: vi.fn(),
}));

const ACCOUNTS: Account[] = [
  {
    id: "acc-1",
    label: "主账号",
    playerIdMasked: "••••1111",
    serverIdMasked: "••••aaaa",
    region: "cn",
    regionLabel: "国服",
    timezone: "Asia/Shanghai",
    createdAt: "2026-01-01T00:00:00Z",
    lastFullSyncAt: null,
    hasActiveLink: false,
    hasRememberedLink: false,
    recordCount: 100,
  },
  {
    id: "acc-2",
    label: "小号",
    playerIdMasked: "••••3333",
    serverIdMasked: "••••cccc",
    region: "global",
    regionLabel: "国际服",
    timezone: "UTC",
    createdAt: "2026-02-01T00:00:00Z",
    lastFullSyncAt: null,
    hasActiveLink: false,
    hasRememberedLink: false,
    recordCount: 20,
  },
];

const PREVIEW: ImportPreview = {
  importId: "import-1",
  format: "wuwa_tracker",
  formatLabel: "WuWa Tracker 导出",
  groups: [
    {
      groupIndex: 0,
      label: "导入账号",
      playerIdMasked: "••••1111",
      serverIdMasked: "••••aaaa",
      region: "cn",
      recordCount: 8,
      duplicateEstimate: 2,
      matchStatus: "existing",
      existingAccountId: "acc-1",
      existingAccountLabel: "主账号",
    },
    {
      groupIndex: 1,
      label: "导入账号",
      playerIdMasked: "••••2222",
      serverIdMasked: "••••bbbb",
      region: "cn",
      recordCount: 4,
      duplicateEstimate: 0,
      matchStatus: "new",
      existingAccountId: null,
      existingAccountLabel: null,
    },
    {
      groupIndex: 2,
      label: "导入账号",
      playerIdMasked: "••••4444",
      serverIdMasked: "••••dddd",
      region: null,
      recordCount: 3,
      duplicateEstimate: 0,
      matchStatus: "needs_region",
      existingAccountId: null,
      existingAccountLabel: null,
    },
    {
      groupIndex: 3,
      label: "未识别身份",
      playerIdMasked: null,
      serverIdMasked: null,
      region: null,
      recordCount: 2,
      duplicateEstimate: null,
      matchStatus: "unidentified",
      existingAccountId: null,
      existingAccountLabel: null,
    },
  ],
  recordsTotal: 17,
  invalidRecords: 1,
  duplicateEstimate: 2,
  notes: ["文件包含 3 个账号身份；请逐组选择要导入的账号。"],
};

async function renderDialog(onSwitchAccount = vi.fn(), onClose = vi.fn()) {
  const bootstrap = await demoInvoke<Bootstrap>("get_bootstrap");
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <ActiveAccountContext.Provider
          value={{
            bootstrap,
            accounts: ACCOUNTS,
            accountId: "acc-1",
            account: ACCOUNTS[0],
            setAccountId: onSwitchAccount,
          }}
        >
          <DataDialog onClose={onClose} />
        </ActiveAccountContext.Provider>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { onSwitchAccount, onClose };
}

async function openPreview() {
  fireEvent.click(screen.getByRole("button", { name: /选择备份文件并预检/ }));
  await screen.findByText("导入预检");
}

describe("DataDialog backup import", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.pickJsonFile.mockResolvedValue("C:\\Downloads\\wuwa-tracker.json");
    mocks.previewImport.mockResolvedValue(PREVIEW);
    mocks.discardImport.mockResolvedValue(undefined);
    mocks.applyImport.mockResolvedValue({
      added: 10,
      skipped: 2,
      invalidSkipped: 1,
      accountsCreated: 1,
      accountIds: ["acc-1", "acc-3"],
      accountResults: [
        {
          accountId: "acc-1",
          label: "主账号",
          region: "cn",
          playerIdMasked: "••••1111",
          created: false,
        },
        {
          accountId: "acc-3",
          label: "新导入账号",
          region: "cn",
          playerIdMasked: "••••5555",
          created: true,
        },
      ],
    } satisfies ApplyImportResult);
  });

  it("checks only existing matches by default and imports only the checked groups", async () => {
    const { onSwitchAccount } = await renderDialog();
    await openPreview();

    expect(screen.getByRole("checkbox", { name: /玩家 ••••1111/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /玩家 ••••2222/ })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: /玩家 ••••4444/ })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: /未识别身份/ })).not.toBeChecked();
    expect(screen.getByText(/将并入已有账号「主账号」/)).toBeInTheDocument();
    expect(screen.getByText(/无法验证账号身份；默认不导入/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "导入所选的 1 个分组" }));
    await waitFor(() =>
      expect(mocks.applyImport).toHaveBeenCalledWith("import-1", [{ groupIndex: 0 }]),
    );

    expect(await screen.findByText("导入完成")).toBeInTheDocument();
    expect(screen.getAllByText(/匹配 1 个账号，新建 1 个账号/).length).toBeGreaterThan(0);
    expect(screen.getByText(/导入到的账号/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "切换到该账号" })[1]);
    expect(onSwitchAccount).toHaveBeenCalledWith("acc-3");
  });

  it("requires a region for regionless identity and an explicit target for unidentified data", async () => {
    await renderDialog();
    await openPreview();

    fireEvent.click(screen.getByRole("checkbox", { name: /玩家 ••••4444/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /未识别身份/ }));
    fireEvent.click(screen.getByRole("button", { name: "导入所选的 3 个分组" }));
    expect(await screen.findByText("请为玩家 ••••4444 选择所属区域。")).toBeInTheDocument();
    expect(mocks.applyImport).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("combobox", { name: "玩家 ••••4444 所属区域" }));
    fireEvent.click(screen.getByRole("option", { name: "国际服（UTC）" }));
    fireEvent.click(screen.getByRole("button", { name: "导入所选的 3 个分组" }));
    expect(
      await screen.findByText("请为未识别身份的分组选择目标账号，或取消勾选该分组。"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("combobox", { name: "未识别身份记录的目标账号" }));
    fireEvent.click(screen.getByRole("option", { name: /并入「小号」/ }));
    expect(
      screen.getByText(/该文件无法验证账号身份，继续会把记录并入所选现有账号/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "导入所选的 3 个分组" }));

    await waitFor(() =>
      expect(mocks.applyImport).toHaveBeenCalledWith("import-1", [
        { groupIndex: 0 },
        { groupIndex: 2, region: "global" },
        { groupIndex: 3, targetAccountId: "acc-2" },
      ]),
    );
  });

  it("can create a named import account for unidentified data", async () => {
    await renderDialog();
    await openPreview();

    fireEvent.click(screen.getByRole("checkbox", { name: /未识别身份/ }));
    fireEvent.click(screen.getByRole("combobox", { name: "未识别身份记录的目标账号" }));
    fireEvent.click(screen.getByRole("option", { name: "新建导入账号（国际服 · UTC）" }));
    fireEvent.change(screen.getByPlaceholderText("新账号名称（可选，默认“导入账号”）"), {
      target: { value: "朋友的数据" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /玩家 ••••1111/ }));
    fireEvent.click(screen.getByRole("button", { name: "导入所选的 1 个分组" }));

    await waitFor(() =>
      expect(mocks.applyImport).toHaveBeenCalledWith("import-1", [
        { groupIndex: 3, newAccountRegion: "global", newAccountLabel: "朋友的数据" },
      ]),
    );
  });

  it("shows a readable error and a retry action when the file cannot be read", async () => {
    mocks.previewImport.mockRejectedValueOnce(new Error("文件不是有效 JSON"));
    await renderDialog();
    fireEvent.click(screen.getByRole("button", { name: /选择备份文件并预检/ }));
    expect(await screen.findByText("文件不是有效 JSON")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "重新选择备份文件" })).toBeInTheDocument();
  });
});

describe("DataDialog app-data directory import", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.pickAppDataDirectory.mockResolvedValue("C:\\Exported\\com.wuwa.gacha-assistant");
    mocks.previewAppDataImport.mockResolvedValue({
      ...PREVIEW,
      importId: "import-app-data",
      format: "wuwa-gacha-assistant-app-data",
      formatLabel: "本应用旧数据目录",
    });
    mocks.applyImport.mockResolvedValue({
      added: 10,
      skipped: 2,
      invalidSkipped: 1,
      accountsCreated: 0,
      accountIds: ["acc-1"],
      accountResults: [
        {
          accountId: "acc-1",
          label: "主账号",
          region: "cn",
          playerIdMasked: "••••1111",
          created: false,
        },
      ],
    } satisfies ApplyImportResult);
  });

  it("previews an app-data directory through the shared pipeline", async () => {
    await renderDialog();
    fireEvent.click(screen.getByRole("tab", { name: /本应用旧数据/ }));
    fireEvent.click(screen.getByRole("button", { name: "选择数据目录并预检" }));

    expect(await screen.findByText("本应用旧数据目录")).toBeInTheDocument();
    expect(mocks.previewAppDataImport).toHaveBeenCalledWith("C:\\Exported\\com.wuwa.gacha-assistant");
    expect(screen.getByRole("button", { name: "导入所选的 1 个分组" })).toBeInTheDocument();
  });
});

describe("DataDialog export and advanced tabs", () => {
  it("exposes backup export and advanced catalog/image tools", async () => {
    await renderDialog();
    expect(screen.getByRole("tab", { name: "导入" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "导出" }));
    expect(screen.getByRole("button", { name: "导出完整备份" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "导出分享副本" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "分享副本账号" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "高级" }));
    expect(screen.getByRole("button", { name: "导入卡池数据文件" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "导出当前卡池数据" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "打开本地图片目录" })).toBeInTheDocument();
  });
});
