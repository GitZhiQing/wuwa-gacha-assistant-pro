import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ActiveAccountContext, SyncDialogContext } from "../lib/app-context";
import { ToastProvider } from "../components/ui";
import { AnalysisPage } from "./AnalysisPage";
import { api } from "../lib/api";
import { demoInvoke } from "../lib/demo";
import type { Bootstrap, GachaStats, GachaSummary } from "../lib/types";

const ZERO: GachaStats = {
  totalPulls: 0,
  fiveStarCount: 0,
  upCount: 0,
  lossCount: 0,
  guaranteedFeaturedCount: 0,
  unknownCount: 0,
  unclassifiedCount: 0,
  standardFiveStarCount: 0,
  averageFiveStarPulls: null,
  averageFiveStarPullsMin: null,
  knownCostCount: 0,
  averageUpPulls: null,
  averageUpPullsMin: null,
  featuredCharacterCount: 0,
  averageFeaturedCharacterPulls: null,
  averageFeaturedCharacterPullsMin: null,
  lossRate: null,
  upRate: null,
  inference: null,
};

describe("AnalysisPage empty state", () => {
  it("shows one acquisition call-to-action and points imports to settings", async () => {
    const bootstrap = await demoInvoke<Bootstrap>("get_bootstrap");
    const summary = await demoInvoke<GachaSummary>("get_gacha_summary");
    const empty: GachaSummary = {
      ...summary,
      totals: ZERO,
      groups: summary.groups.map((group) => ({
        ...group,
        stats: ZERO,
        fiveStars: [],
        otherRecords: [],
        currentPity: null,
        guarantee: null,
      })),
    };
    vi.spyOn(api, "getGachaSummary").mockResolvedValue(empty);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
    const account = bootstrap.accounts[0];
    render(
      <QueryClientProvider client={client}>
        <ActiveAccountContext.Provider
          value={{
            bootstrap,
            accounts: bootstrap.accounts,
            accountId: account.id,
            account,
            setAccountId: () => undefined,
          }}
        >
          <SyncDialogContext.Provider value={{ openSync: () => undefined }}>
            <MemoryRouter>
              <ToastProvider>
                <AnalysisPage />
              </ToastProvider>
            </MemoryRouter>
          </SyncDialogContext.Provider>
        </ActiveAccountContext.Provider>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("heading", { name: "还没有抽卡记录" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /获取抽卡记录/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /导入已有记录/ })).not.toBeInTheDocument();
    expect(screen.getByText(/设置 → 数据 → 管理数据/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "当期卡池" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "沉溺猩红夜色" })).toBeInTheDocument();
    expect(screen.queryByText("总抽数")).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/#\d+/);
  });
});
