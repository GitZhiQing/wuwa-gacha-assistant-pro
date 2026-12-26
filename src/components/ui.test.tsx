import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ImageLightbox, ImageZoomTrigger, PityGauge, RarityLabel, ResourceBadge } from "./ui";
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
    const gauge = screen.getByRole("img", { name: /保底暂未统计/ });
    expect(gauge).toBeInTheDocument();
    expect(screen.getByText("暂未统计")).toBeInTheDocument();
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
    expect(screen.queryByText("较早历史缺失，仅能给出至少值")).not.toBeInTheDocument();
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

describe("rarity badges", () => {
  it("renders rarity as text at all three tiers, with a cover variant", () => {
    const { container } = render(
      <>
        <RarityLabel quality={5} />
        <RarityLabel quality={4} />
        <RarityLabel quality={3} />
        <RarityLabel quality={5} variant="cover" />
      </>,
    );
    expect(screen.getAllByText("五星")).toHaveLength(2);
    expect(screen.getByText("四星")).toBeInTheDocument();
    expect(screen.getByText("三星")).toBeInTheDocument();
    const labels = container.querySelectorAll(".rarity-label");
    expect(labels).toHaveLength(4);
    expect(labels[0].getAttribute("data-rarity")).toBe("5");
    expect(labels[1].getAttribute("data-rarity")).toBe("4");
    expect(labels[2].getAttribute("data-rarity")).toBe("3");
    expect(labels[3]).toHaveClass("rarity-label-cover");
  });

  it("maps the primary resource badge by rarity and ownership", () => {
    const { container } = render(
      <>
        <ResourceBadge quality={5} standard={false} />
        <ResourceBadge quality={5} standard />
        <ResourceBadge quality={4} />
        <ResourceBadge quality={3} />
        <ResourceBadge quality={4} variant="cover" />
      </>,
    );
    expect(screen.getByText("限定")).toBeInTheDocument();
    expect(screen.getAllByText("常驻")).toHaveLength(4);
    expect(screen.queryByText("四星")).not.toBeInTheDocument();
    expect(screen.queryByText("三星")).not.toBeInTheDocument();
    const labels = container.querySelectorAll(".resource-badge");
    expect(labels).toHaveLength(5);
    expect(labels[0]).toHaveClass("tone-limited");
    expect(labels[1]).toHaveClass("tone-standard");
    expect(labels[2]).toHaveClass("tone-4");
    expect(labels[3]).toHaveClass("tone-3");
    expect(labels[4]).toHaveClass("resource-badge-cover");
  });
});

describe("image preview", () => {
  it("exposes a zoom trigger with an explicit accessible label", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <ImageZoomTrigger label="查看 安可 大图" onClick={onClick}>
        <img src="/demo.webp" alt="安可" />
      </ImageZoomTrigger>,
    );
    const trigger = screen.getByRole("button", { name: "查看 安可 大图" });
    await user.click(trigger);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("closes the lightbox on Escape without closing an underlying modal listener", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const underlying = vi.fn();
    document.addEventListener("keydown", underlying);
    const { rerender } = render(
      <ImageLightbox
        image={{
          src: "/demo.webp",
          alt: "安可",
          caption: "安可",
          variant: "resource",
          kind: "resonator",
          rarity: 5,
        }}
        onClose={onClose}
      />,
    );
    expect(screen.getByRole("dialog", { name: "安可 大图预览" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "安可" })).toHaveAttribute("src", "/demo.webp");
    expect(screen.getByRole("button", { name: "关闭大图" })).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(underlying).not.toHaveBeenCalled();

    rerender(<ImageLightbox image={null} onClose={onClose} />);
    expect(screen.queryByRole("dialog", { name: "安可 大图预览" })).not.toBeInTheDocument();
    document.removeEventListener("keydown", underlying);
  });
});
