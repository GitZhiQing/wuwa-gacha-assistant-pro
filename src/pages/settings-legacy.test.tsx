import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SettingsPage } from "./SettingsPage";
import { ActiveAccountContext } from "../lib/app-context";
import { ToastProvider } from "../components/ui";
import { demoInvoke } from "../lib/demo";
import type { Bootstrap, LegacySyncSummary } from "../lib/types";

const mocks = vi.hoisted(() => ({
  syncLegacyAssistant: vi.fn(),
  pickLegacyAssistantSource: vi.fn(),
}));

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    pickLegacyAssistantSource: mocks.pickLegacyAssistantSource,
    api: {
      ...actual.api,
      syncLegacyAssistant: mocks.syncLegacyAssistant,
    },
  };
});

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

async function renderSettings() {
  const bootstrap = await demoInvoke<Bootstrap>("get_bootstrap");
  const account = bootstrap.accounts[0];
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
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
            <SettingsPage />
          </ActiveAccountContext.Provider>
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { account };
}

describe("legacy JSON snapshot confirmation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.pickLegacyAssistantSource.mockResolvedValue("C:\\OldAssistant\\data");
    mocks.syncLegacyAssistant
      .mockRejectedValueOnce(new Error("legacy_json_unverified::42"))
      .mockResolvedValueOnce(SUMMARY);
  });

  async function openLegacySync() {
    fireEvent.click(await screen.findByRole("button", { name: /更多导入/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /同步旧版助手数据/ }));
  }

  it("requires an explicit confirmation before merging unverified JSON snapshots", async () => {
    const { account } = await renderSettings();
    await openLegacySync();

    expect(await screen.findByText("旧版 JSON 快照不包含玩家 ID")).toBeInTheDocument();
    expect(screen.getByText(/42/)).toBeInTheDocument();
    expect(screen.getAllByText(new RegExp(account.label)).length).toBeGreaterThan(0);
    expect(mocks.syncLegacyAssistant).toHaveBeenCalledWith(account.id, null, false);

    fireEvent.click(screen.getByRole("button", { name: "确认属于当前账号并继续" }));
    await waitFor(() => {
      expect(mocks.syncLegacyAssistant).toHaveBeenLastCalledWith(account.id, null, true);
    });
    expect(await screen.findByText(/旧版抽卡助手数据已同步/)).toBeInTheDocument();
  });

  it("does not import when the confirmation is cancelled", async () => {
    const { account } = await renderSettings();
    await openLegacySync();
    expect(await screen.findByText("旧版 JSON 快照不包含玩家 ID")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() => {
      expect(screen.queryByText("旧版 JSON 快照不包含玩家 ID")).not.toBeInTheDocument();
    });
    expect(mocks.syncLegacyAssistant).toHaveBeenCalledTimes(1);
    expect(mocks.syncLegacyAssistant).not.toHaveBeenCalledWith(account.id, null, true);
  });
});
