import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DataDialog } from "../components/DataDialog";
import { ActiveAccountContext } from "../lib/app-context";
import { ToastProvider } from "../components/ui";
import { demoInvoke } from "../lib/demo";
import type { Bootstrap, LegacySyncSummary } from "../lib/types";

const mocks = vi.hoisted(() => ({
  syncLegacyAssistant: vi.fn(),
  pickLegacyAssistantSource: vi.fn(),
  previewImport: vi.fn(),
  previewAppDataImport: vi.fn(),
  applyImport: vi.fn(),
  discardImport: vi.fn(),
  pickJsonFile: vi.fn(),
  pickAppDataDirectory: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  api: {
    syncLegacyAssistant: mocks.syncLegacyAssistant,
    previewImport: mocks.previewImport,
    previewAppDataImport: mocks.previewAppDataImport,
    applyImport: mocks.applyImport,
    discardImport: mocks.discardImport,
  },
  errorText: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  pickLegacyAssistantSource: mocks.pickLegacyAssistantSource,
  pickJsonFile: mocks.pickJsonFile,
  pickAppDataDirectory: mocks.pickAppDataDirectory,
  pickLogDirectory: vi.fn(),
  pickLogFile: vi.fn(),
}));

const SUMMARY: LegacySyncSummary = {
  sourceKind: "json",
  sourcePath: "C:\\OldAssistant\\data",
  recordsTotal: 42,
  inserted: 42,
  skipped: 0,
  dateFrom: "2025-01-01 10:00:00",
  dateTo: "2025-12-31 10:00:00",
  pools: [],
};

async function renderDialog() {
  const bootstrap = await demoInvoke<Bootstrap>("get_bootstrap");
  const account = bootstrap.accounts[0];
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <ActiveAccountContext.Provider
          value={{
            bootstrap,
            accounts: bootstrap.accounts,
            accountId: account.id,
            account,
            setAccountId: vi.fn(),
          }}
        >
          <DataDialog onClose={vi.fn()} />
        </ActiveAccountContext.Provider>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { account };
}

async function openLegacyTab() {
  fireEvent.click(screen.getByRole("tab", { name: /旧版助手/ }));
  fireEvent.click(screen.getByRole("button", { name: "选择旧版助手目录并迁移" }));
}

describe("legacy JSON snapshot confirmation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.pickLegacyAssistantSource.mockResolvedValue("C:\\OldAssistant\\data");
    mocks.syncLegacyAssistant
      .mockRejectedValueOnce(new Error("legacy_json_unverified::42"))
      .mockResolvedValueOnce(SUMMARY);
  });

  it("requires an explicit confirmation before merging unverified JSON snapshots", async () => {
    const { account } = await renderDialog();
    await openLegacyTab();

    expect(await screen.findByText("旧版 JSON 快照不包含玩家 ID")).toBeInTheDocument();
    expect(screen.getByText(/42/)).toBeInTheDocument();
    expect(screen.getAllByText(new RegExp(account.label)).length).toBeGreaterThan(0);
    expect(mocks.syncLegacyAssistant).toHaveBeenCalledWith(
      account.id,
      "C:\\OldAssistant\\data",
      false,
    );

    fireEvent.click(screen.getByRole("button", { name: "确认属于该账号并继续" }));
    await waitFor(() => {
      expect(mocks.syncLegacyAssistant).toHaveBeenLastCalledWith(
        account.id,
        "C:\\OldAssistant\\data",
        true,
      );
    });
    expect(await screen.findByText("旧版助手数据已导入")).toBeInTheDocument();
  });

  it("does not import when the confirmation is cancelled", async () => {
    const { account } = await renderDialog();
    await openLegacyTab();
    expect(await screen.findByText("旧版 JSON 快照不包含玩家 ID")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() => {
      expect(screen.queryByText("旧版 JSON 快照不包含玩家 ID")).not.toBeInTheDocument();
    });
    expect(mocks.syncLegacyAssistant).toHaveBeenCalledTimes(1);
    expect(mocks.syncLegacyAssistant).not.toHaveBeenCalledWith(
      account.id,
      "C:\\OldAssistant\\data",
      true,
    );
  });
});
