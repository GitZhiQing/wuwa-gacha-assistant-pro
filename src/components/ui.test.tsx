import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ConfidenceBadge, Metric, PityGauge, RarityMark } from "./ui";
import type { Pity } from "../lib/types";

function pity(overrides: Partial<Pity> = {}): Pity {
  return {
    current: 37,
    minimum: null,
    hardPity: 80,
    distance: 43,
    guarantee: "large",
    ruleStatus: "confirmed",
    ruleStatusLabel: "规则已确认",
    inference: { state: "confirmed", reasons: [], reasonsText: [] },
    ...overrides,
  };
}

describe("PityGauge", () => {
  it("shows distance, current pulls and guarantee for a confirmed rule", () => {
    render(<PityGauge pity={pity()} />);
    const gauge = screen.getByRole("img", { name: /距五星保底还有 43 抽，当前已抽 37 抽，硬保底 80 抽，大保底/ });
    expect(gauge).toBeInTheDocument();
    expect(screen.getByText("43")).toBeInTheDocument();
    expect(screen.getByText("距保底")).toBeInTheDocument();
    expect(screen.getByText("已抽 37/80")).toBeInTheDocument();
    expect(screen.getByText("大保底")).toBeInTheDocument();
  });

  it("renders a neutral dashed state for provisional rules without fake progress numbers", () => {
    render(
      <PityGauge
        pity={pity({
          current: null,
          minimum: null,
          hardPity: null,
          distance: null,
          guarantee: null,
          ruleStatus: "provisional",
          ruleStatusLabel: "规则待确认",
          inference: { state: "facts_only", reasons: ["rule_unconfirmed"], reasonsText: ["规则待确认"] },
        })}
      />,
    );
    const gauge = screen.getByRole("img", { name: /规则待确认/ });
    expect(gauge).toBeInTheDocument();
    expect(screen.getAllByText("规则待确认").length).toBeGreaterThan(0);
    expect(screen.queryByText("43")).not.toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
  });

  it("shows a lower bound instead of an exact pity when history is missing", () => {
    render(
      <PityGauge
        pity={pity({
          current: null,
          minimum: 12,
          distance: null,
          inference: { state: "uncertain", reasons: ["history_before_records"], reasonsText: ["较早历史缺失，仅能给出至少值"] },
        })}
      />,
    );
    expect(screen.getByText("≥12")).toBeInTheDocument();
    expect(screen.getByText("保底至少")).toBeInTheDocument();
    expect(screen.getByText("较早历史缺失，仅能给出至少值")).toBeInTheDocument();
  });

  it("shows an em dash for a confirmed rule with no records yet", () => {
    render(
      <PityGauge
        pity={pity({
          current: null,
          minimum: null,
          distance: null,
          guarantee: null,
          inference: { state: "facts_only", reasons: ["no_records_yet"], reasonsText: ["尚无该保底组的记录"] },
        })}
      />,
    );
    expect(screen.getByText("尚无记录")).toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });
});

describe("badges and metrics", () => {
  it("renders confidence badges with shape plus text (not colour alone)", () => {
    const { container } = render(
      <>
        <ConfidenceBadge tone="confirmed" label="已确认" />
        <ConfidenceBadge tone="pending" label="待确认" />
        <ConfidenceBadge tone="uncertain" label="无法确定" />
      </>,
    );
    expect(screen.getByText("已确认")).toBeInTheDocument();
    expect(screen.getByText("待确认")).toBeInTheDocument();
    expect(screen.getByText("无法确定")).toBeInTheDocument();
    expect(container.querySelectorAll(".conf-mark")).toHaveLength(3);
  });

  it("renders rarity with star icon and text", () => {
    render(<RarityMark quality={5} />);
    expect(screen.getByLabelText("5 星")).toHaveTextContent("5★");
  });

  it("renders an em dash metric when there is no value", () => {
    render(<Metric label="UP 命中率" value="—" hint="暂无可推断数据" />);
    expect(screen.getByText("UP 命中率")).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
  });
});
