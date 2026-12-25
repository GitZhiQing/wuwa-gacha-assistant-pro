import test from "node:test";
import assert from "node:assert/strict";
import { comparePostsToCatalog, parseBannerPost } from "../lib/bilibili-audit.mjs";

test("parseBannerPost parses individual character banner posts with explicit dates", () => {
  const post = parseBannerPost({
    id: "1",
    pub: 1717632000,
    pics: ["https://example.invalid/a.jpg"],
    text:
      "#鸣潮# [惊霆雨时节]角色活动唤取——「吟霖」概率UP 活动期间，5星角色「吟霖」、4星角色「桃祈」「秋水」「渊武」唤取概率限时提升！ " +
      "✦活动时间✦ 2024年6月6日10:00 ~ 2024年6月26日11:59 ✦开放条件✦",
  });
  assert.ok(post);
  assert.equal(post.pool, 1);
  assert.equal(post.title, "惊霆雨时节");
  assert.deepEqual(post.five, ["吟霖"]);
  assert.deepEqual(post.four, ["桃祈", "秋水", "渊武"]);
  assert.deepEqual(post.start, { y: 2024, mo: 6, da: 6, h: 10, mi: 0 });
  assert.deepEqual(post.end, { y: 2024, mo: 6, da: 26, h: 11, mi: 59 });
  assert.equal(post.kind, "explicit");
});

test("parseBannerPost handles weapon collab posts with version-relative start", () => {
  const post = parseBannerPost({
    id: "2",
    pub: 1780848000,
    pics: ["https://example.invalid/b.jpg"],
    text:
      "#鸣潮# #鸣潮3.4版本# #鸣潮边缘行者联动# 「蜃影」武器联动唤取 活动期间，5星武器「蜃影」，4星武器「悖论喷流」、「华彩乐段」、「核熔星盘」唤取概率限时提升！ " +
      "✦活动时间✦ 3.4版本更新后 ~ 2026年7月9日11:59（服务器时间） ✦开放条件✦",
  });
  assert.ok(post);
  assert.equal(post.pool, 11);
  assert.equal(post.title, "蜃影");
  assert.deepEqual(post.five, ["蜃影"]);
  assert.equal(post.kind, "version");
  assert.equal(post.version, "3.4");
  assert.equal(post.start, null);
  assert.deepEqual(post.end, { y: 2026, mo: 7, da: 9, h: 11, mi: 59 });
});

test("parseBannerPost ignores summaries, archive posts and non-banner images", () => {
  const summary = parseBannerPost({
    id: "3",
    pub: 1790640000,
    pics: ["a", "b", "c", "d"],
    text:
      "#鸣潮# 【3.7版本】[角色/武器活动唤取・第一期] 「但愿长圆如此夜」角色活动唤取，「玉阙玄华」武器活动唤取限时开启！ " +
      "✦活动时间：3.7版本更新后 ~ 2026年10月22日09:59",
  });
  assert.equal(summary, null);
  const archive = parseBannerPost({
    id: "4",
    pub: 1790640000,
    pics: ["a"],
    text:
      "#鸣潮# 档案回顾 | 但愿长圆如此夜 [但愿长圆如此夜]角色活动唤取即将开启 活动期间，5星角色「心」 活动时间 2026年9月30日10:00 ~ 2026年10月22日09:59",
  });
  assert.equal(archive, null);
});

test("comparePostsToCatalog reports missing banners and title / 4-star divergences", () => {
  const catalog = {
    resources: [
      { id: 1, name: { "zh-Hans": "甲" }, aliases: [] },
      { id: 2, name: { "zh-Hans": "乙" }, aliases: [] },
      { id: 3, name: { "zh-Hans": "丙" }, aliases: [] },
    ],
    banners: [
      {
        id: "cn-b1",
        region: "cn",
        pool_type: 1,
        title: { "zh-Hans": "旧名" },
        featured_five_star_ids: [1],
        featured_four_star_ids: [2],
        starts_at: "2026-03-26T10:00:00+08:00",
        ends_at: "2026-04-09T10:00:00+08:00",
      },
    ],
  };
  const basePost = {
    pool: 1,
    title: "旧名",
    five: ["甲"],
    four: ["乙"],
    end: { y: 2026, mo: 4, da: 9, h: 9, mi: 59 },
  };
  const ok = comparePostsToCatalog([basePost], catalog);
  assert.equal(ok.matched, 1);
  assert.equal(ok.missingPosts.length, 0);
  assert.equal(ok.titleDiffs.length, 0);
  assert.equal(ok.fourDiffs.length, 0);

  const mismatch = comparePostsToCatalog(
    [
      { ...basePost, title: "新名", four: ["丙"] },
      { ...basePost, five: ["甲"], end: { y: 2026, mo: 5, da: 1, h: 10, mi: 0 } },
    ],
    catalog,
  );
  assert.equal(mismatch.matched, 1);
  assert.equal(mismatch.titleDiffs.length, 1);
  assert.equal(mismatch.titleDiffs[0].bilibili, "新名");
  assert.equal(mismatch.fourDiffs.length, 1);
  assert.equal(mismatch.missingPosts.length, 1);
});
