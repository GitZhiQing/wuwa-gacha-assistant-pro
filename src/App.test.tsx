import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";

function renderAt(path: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("App (demo bridge, light-only three-page IA)", () => {
  it("renders the single-page gacha analysis with summary, loss badges and year separators", async () => {
    renderAt("/");
    expect(await screen.findByRole("heading", { name: "抽卡数据", level: 1 })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "主导航" });
    const navLinks = within(nav).getAllByRole("link");
    expect(navLinks.map((el) => el.textContent?.trim())).toEqual(["数据", "图鉴", "设置"]);

    expect(await screen.findByText("总抽数")).toBeInTheDocument();
    expect(screen.getByLabelText("抽卡数据时间跨度")).toBeInTheDocument();
    expect(screen.getByText(/381 天/)).toBeInTheDocument();
    expect(screen.getByText(/494 条记录/)).toBeInTheDocument();
    expect(screen.getByText("每个限定角色平均")).toBeInTheDocument();
    expect(screen.getByText("每个五星平均")).toBeInTheDocument();
    expect(screen.getByText("歪卡")).toBeInTheDocument();

    // Summary tiles and current banner sidebar.
    expect(screen.getAllByText("限定角色池").length).toBeGreaterThan(0);
    expect(screen.getAllByText("专武池").length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: "沉溺猩红夜色" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "当前保底" })).toBeInTheDocument();

    // 5★ history: real names, loss marks, tier badges and year separator.
    expect(screen.getAllByText("安娜").length).toBeGreaterThan(0);
    expect(screen.getAllByText("歪").length).toBeGreaterThanOrEqual(2);
    const history = screen.getByRole("tabpanel", { name: /限定角色池/ });
    expect(within(history).getAllByText("小非").length).toBeGreaterThanOrEqual(1);
    expect(within(history).getAllByText("很欧").length).toBeGreaterThanOrEqual(1);
    expect(within(history).queryByText("大保底")).not.toBeInTheDocument();
    expect(within(history).getAllByText("限定").length).toBeGreaterThan(0);
    expect(within(history).getAllByText("常驻").length).toBeGreaterThan(0);
    const lastYear = new Date(Date.now() - 380 * 86_400_000).getFullYear();
    expect(screen.getByText(`${lastYear}年`)).toBeInTheDocument();
    expect(screen.getByLabelText("显示四星")).toBeInTheDocument();

    // Light-only: no dark theme attribute or class.
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(document.body.textContent).not.toContain("record_id");
    expect(document.body.textContent).not.toContain("aki-gm-resources");
  });

  it("switches pool groups and grades guaranteed-featured weapon pulls", async () => {
    renderAt("/");
    expect(await screen.findByRole("heading", { name: "抽卡数据", level: 1 })).toBeInTheDocument();
    const poolTabs = await screen.findByRole("tablist", { name: "卡池分组" });
    fireEvent.click(within(poolTabs).getByRole("tab", { name: /专武池/ }));
    const weaponPanel = await screen.findByRole("tabpanel", { name: /专武池/ });
    expect(await within(weaponPanel).findByText("欧皇")).toBeInTheDocument();
    expect(within(weaponPanel).getByText("很欧")).toBeInTheDocument();
    expect(within(weaponPanel).queryByText("必出")).not.toBeInTheDocument();
    expect(screen.getAllByText("永远的启明星").length).toBeGreaterThan(0);
  });

  it("opens the sync dialog from the top bar with three channels and password disclaimer", async () => {
    renderAt("/");
    expect(await screen.findByRole("heading", { name: "抽卡数据", level: 1 })).toBeInTheDocument();
    const syncButtons = screen.getAllByRole("button", { name: "获取抽卡记录" });
    fireEvent.click(syncButtons[0]);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("获取抽卡记录 · 主账号")).toBeInTheDocument();
    expect(within(dialog).getByRole("tab", { name: /本地日志/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("tab", { name: /云鸣潮/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("tab", { name: /粘贴唤取记录链接/ })).toBeInTheDocument();
    expect(within(dialog).queryByRole("tab", { name: /导入文件/ })).not.toBeInTheDocument();
    expect(within(dialog).queryByText("打开唤取记录")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /查看步骤/ })).toBeInTheDocument();
    expect(within(dialog).getByText(/不读取账号密码/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /查看步骤/ }));
    expect(within(dialog).getByText("打开唤取记录")).toBeInTheDocument();
    expect(within(dialog).getByText("回到本窗口")).toBeInTheDocument();
    expect(within(dialog).getByText("确认并同步")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /收起步骤/ }));
    expect(within(dialog).queryByText("回到本窗口")).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("tab", { name: /云鸣潮/ }));
    expect(within(dialog).getByRole("button", { name: /打开安装页/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /我已添加好/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /打开官方云鸣潮/ })).toBeInTheDocument();
    expect(within(dialog).getByText("添加「鸣潮取链」按钮")).toBeInTheDocument();
    expect(within(dialog).getByText("工具 → 唤取记录")).toBeInTheDocument();
    expect(within(dialog).getByText(/会自动等待链接/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /我已添加好/ }));
    expect(await within(dialog).findByText(/已添加到浏览器收藏栏/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /重新打开安装页/ })).toBeInTheDocument();
  });

  it("renders the codex page with banner gallery and character/weapon gallery", async () => {
    renderAt("/codex");
    expect(await screen.findByRole("heading", { name: "游戏图鉴", level: 1 })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "沉溺猩红夜色" })).toBeInTheDocument();
    expect(screen.getAllByText(/收录 .* 个卡池/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("tab", { name: "角色与武器" }));
    expect(await screen.findByText("维里奈")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "五星" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "四星" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "三星" })).not.toBeInTheDocument();
    expect(screen.getByText("安娜")).toBeInTheDocument();
    const verinaCard = screen.getByRole("button", { name: /维里奈/ });
    expect(within(verinaCard).getByText("常驻")).toBeInTheDocument();
    const card = screen.getByRole("button", { name: /安娜/ });
    expect(within(card).getByText("限定")).toBeInTheDocument();
    expect(within(card).getByText("Anna")).toBeInTheDocument();
    const fourStarCard = screen.getByRole("button", { name: /炽霞/ });
    expect(within(fourStarCard).getByText("常驻")).toBeInTheDocument();
    expect(within(fourStarCard).queryByText("四星")).not.toBeInTheDocument();
    fireEvent.click(card);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("收录卡池")).toBeInTheDocument();
    expect(within(dialog).getByText("限定")).toBeInTheDocument();
    expect(within(dialog).getByText("五星")).toBeInTheDocument();
    expect(within(dialog).getByText("角色")).toBeInTheDocument();
    expect(within(dialog).getAllByText("沉溺猩红夜色").length).toBeGreaterThan(0);
  });

  it("filters codex banners by game version", async () => {
    renderAt("/codex");
    expect(await screen.findByRole("heading", { name: "游戏图鉴", level: 1 })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "沉溺猩红夜色" })).toBeInTheDocument();
    const versionSelect = await screen.findByRole("combobox", { name: "按版本筛选" });
    fireEvent.click(versionSelect);
    fireEvent.click(screen.getByRole("option", { name: "3.8 版本" }));
    expect(await screen.findByRole("heading", { name: "雪色所映千般未来" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "沉溺猩红夜色" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("combobox", { name: "按版本筛选" }));
    fireEvent.click(screen.getByRole("option", { name: "4.0 版本" }));
    expect(await screen.findByRole("heading", { name: "沉溺猩红夜色" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "雪色所映千般未来" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("combobox", { name: "按版本筛选" }));
    fireEvent.click(screen.getByRole("option", { name: "全部版本" }));
    expect((await screen.findAllByRole("heading", { name: "雪色所映千般未来" })).length).toBeGreaterThan(0);
  });

  it("opens the data dialog from the settings page and migrates legacy data", async () => {
    renderAt("/settings");
    expect(await screen.findByRole("heading", { name: "应用设置", level: 1 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "管理数据" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("tab", { name: "导入" })).toBeInTheDocument();
    expect(within(dialog).getByRole("tab", { name: "导出" })).toBeInTheDocument();
    expect(within(dialog).getByRole("tab", { name: "高级" })).toBeInTheDocument();
    expect(within(dialog).getByRole("tab", { name: /备份文件/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("tab", { name: /本应用旧数据/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("tab", { name: /旧版助手/ })).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("tab", { name: /旧版助手/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "选择旧版助手目录并迁移" }));
    expect(await within(dialog).findByText("旧版助手数据已导入")).toBeInTheDocument();
    expect(dialog.textContent).toContain("982");
  });

  it("keeps backup choices on demand and stores links without account controls", async () => {
    renderAt("/settings");
    await screen.findByRole("heading", { name: "应用设置", level: 1 });

    expect(screen.queryByText("记住唤取记录链接")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /清除.*链接/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "管理数据" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("tab", { name: "导出" }));
    expect(within(dialog).getByRole("button", { name: "导出完整备份" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "导出分享副本" })).toBeInTheDocument();
    expect(within(dialog).getByRole("combobox", { name: "分享副本账号" })).toBeInTheDocument();
    expect(within(dialog).getByText("脱敏，不含账号标识，不能作为备份导入。")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
  });

  it("shows the data directory and defaults to migrating when changing it", async () => {
    renderAt("/settings");
    await screen.findByRole("heading", { name: "应用设置", level: 1 });
    expect(screen.getByText("数据目录")).toBeInTheDocument();
    expect(
      screen.getByText("C:\\Users\\Demo\\AppData\\Roaming\\com.wuwa.gacha-assistant"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "更改目录" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("D:\\WuwaGachaAssistantData")).toBeInTheDocument();
    const migrate = within(dialog).getByRole("radio", { name: /迁移现有数据/ });
    const fresh = within(dialog).getByRole("radio", { name: /从头开始/ });
    expect(migrate).toBeChecked();
    expect(fresh).not.toBeChecked();

    fireEvent.click(fresh);
    expect(fresh).toBeChecked();
    expect(migrate).not.toBeChecked();
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("renders a compact player-facing settings page without dark mode controls", async () => {
    const { container } = renderAt("/settings");
    expect(await screen.findByRole("heading", { name: "应用设置", level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "账号", level: 2 })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "数据", level: 2 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "管理数据" })).toBeInTheDocument();
    expect(screen.queryByText("高级排查")).not.toBeInTheDocument();
    expect(screen.queryByText("日志与自动同步")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "关于", level: 2 })).toBeInTheDocument();
    expect(screen.getByText("卡池数据")).toBeInTheDocument();
    expect(screen.getByText("2026.12.26.1")).toBeInTheDocument();
    expect(screen.getByText("角色 / 武器")).toBeInTheDocument();
    expect(screen.getByLabelText("记录时区")).toBeInTheDocument();
    expect(screen.getByText("版权与素材来源")).toBeInTheDocument();
    expect(screen.queryByText("深色")).not.toBeInTheDocument();
    expect(screen.queryByText("外观")).not.toBeInTheDocument();

    const details = Array.from(container.querySelectorAll("details"));
    expect(details.length).toBeGreaterThanOrEqual(1);
    expect(details.every((el) => !el.hasAttribute("open"))).toBe(true);

    const primaryText = Array.from(container.querySelectorAll(".settings-layout .card"))
      .map((section) => {
        const clone = section.cloneNode(true) as HTMLElement;
        clone.querySelectorAll("details").forEach((node) => node.remove());
        return clone.textContent ?? "";
      })
      .join(" ");
    expect(primaryText).not.toContain("未配置更新源");
    expect(primaryText).not.toContain("内置基线");
    expect(primaryText).not.toContain("降级");
    expect(primaryText).not.toContain("签名");
    expect(primaryText).not.toContain("JSON");
  });
});
