import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "./ui";
import { ImportPanel } from "./channels";
import type { Account, ApplyImportResult, ImportPreview } from "../lib/types";

const mocks = vi.hoisted(() => ({
  pickJsonFile: vi.fn(),
  pickLogDirectory: vi.fn(),
  pickLogFile: vi.fn(),
  previewImport: vi.fn(),
  applyImport: vi.fn(),
  discardImport: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  api: {
    previewImport: mocks.previewImport,
    applyImport: mocks.applyImport,
    discardImport: mocks.discardImport,
  },
  errorText: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  pickJsonFile: mocks.pickJsonFile,
  pickLogDirectory: mocks.pickLogDirectory,
  pickLogFile: mocks.pickLogFile,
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
    rememberLinkEnabled: false,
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
    rememberLinkEnabled: false,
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

function renderPanel(onSwitchAccount = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <ImportPanel accounts={ACCOUNTS} onSwitchAccount={onSwitchAccount} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { onSwitchAccount };
}

async function openPreview() {
  fireEvent.click(screen.getByRole("button", { name: /选择文件并预检/ }));
  expect(await screen.findByRole("dialog")).toBeInTheDocument();
}

describe("ImportPanel multi-identity selection", () => {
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
    const onSwitchAccount = vi.fn();
    renderPanel(onSwitchAccount);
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
    renderPanel();
    await openPreview();

    fireEvent.click(screen.getByRole("checkbox", { name: /玩家 ••••4444/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /未识别身份/ }));
    fireEvent.click(screen.getByRole("button", { name: "导入所选的 3 个分组" }));
    expect(await screen.findByText("请为玩家 ••••4444 选择所属区域。")).toBeInTheDocument();
    expect(mocks.applyImport).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("玩家 ••••4444 所属区域"), {
      target: { value: "global" },
    });
    fireEvent.click(screen.getByRole("button", { name: "导入所选的 3 个分组" }));
    expect(
      await screen.findByText("请为未识别身份的分组选择目标账号，或取消勾选该分组。"),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("未识别身份记录的目标账号"), {
      target: { value: "acc-2" },
    });
    expect(
      screen.getByText(/该文件无法验证账号身份，继续将把记录并入所选现有账号/),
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
    renderPanel();
    await openPreview();

    fireEvent.click(screen.getByRole("checkbox", { name: /未识别身份/ }));
    fireEvent.change(screen.getByLabelText("未识别身份记录的目标账号"), {
      target: { value: "new:global" },
    });
    fireEvent.change(screen.getByPlaceholderText("新账号名称（可选，默认“导入账号”）"), {
      target: { value: "朋友的数据" },
    });
    // Uncheck the existing match so only the unidentified group is imported.
    fireEvent.click(screen.getByRole("checkbox", { name: /玩家 ••••1111/ }));
    fireEvent.click(screen.getByRole("button", { name: "导入所选的 1 个分组" }));

    await waitFor(() =>
      expect(mocks.applyImport).toHaveBeenCalledWith("import-1", [
        { groupIndex: 3, newAccountRegion: "global", newAccountLabel: "朋友的数据" },
      ]),
    );
  });
});
