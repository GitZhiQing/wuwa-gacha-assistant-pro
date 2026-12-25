import test from "node:test";
import assert from "node:assert/strict";
import {
  buildVersionDates,
  parseArticleBanners,
  parseDuration,
} from "../lib/parse-banners.mjs";

test("parseDuration supports explicit date ranges", () => {
  const parsed = parseDuration(
    "2026-12-22 10:00 (server time) - 2027-02-01 11:59 (server time)",
    new Map(),
  );
  assert.deepEqual(parsed, {
    start: "2026-12-22T10:00:00+08:00",
    end: "2027-02-01T12:00:00+08:00",
  });
});

test("parseDuration supports version-relative end dates using patch dates", () => {
  const versionDates = buildVersionDates([
    { articleTitle: "Patch Notes for Version 4.0", startTime: "2026-12-21 11:00:00" },
    { articleTitle: "Version 4.0 Update Maintenance Notice", startTime: "2026-12-20 11:00:00" },
    { articleTitle: "Patch Notes for Version 3.8", startTime: "2026-10-29 11:00:00" },
  ]);
  assert.equal(versionDates.get("4.0"), "2026-12-21");
  assert.equal(versionDates.get("3.8"), "2026-10-29");
  const parsed = parseDuration("Version 4.0 update - 2027-02-01 11:59", versionDates);
  assert.deepEqual(parsed, {
    start: "2026-12-21T10:00:00+08:00",
    end: "2027-02-01T12:00:00+08:00",
  });
  assert.equal(parseDuration("Version 9.9 update - 2027-02-01 11:59", versionDates), null);
});

test("parseArticleBanners extracts featured banners and truncated Conven headings", () => {
  const article = {
    articleId: 9001,
    articleTitle: "Version 4.0 Phase I Convene Notice",
    url: "https://wutheringwaves.kurogames.com/en/main/news/detail/9001",
    articleContent: `
      <h2>[Drowned in Crimson Night] Featured Resonator Convene</h2>
      <p>Duration: 2026-12-22 10:00 (server time) - 2027-02-01 11:59 (server time)</p>
      <p>5-Star Resonator: Anna</p>
      <p>4-Star Resonator: Chixia!, Mortefi</p>
      <h2>[Everbright Polestar] Featured Weapon Conven</h2>
      <p>Duration: Version 4.0 update - 2027-02-01 11:59</p>
      <p>5-Star Weapon: Everbright Polestar</p>
      <p>4-Star Weapon: Somnoire Anchor, Luminous Hymn and Stellar Symphony</p>
    `,
  };
  const versionDates = new Map([["4.0", "2026-12-21"]]);
  const banners = parseArticleBanners(article, versionDates);
  assert.equal(banners.length, 2);
  assert.deepEqual(
    banners.map((b) => ({
      title: b.titleEn,
      poolType: b.poolType,
      upFive: b.upFive,
      upFour: b.upFour,
      start: b.start,
      end: b.end,
    })),
    [
      {
        title: "Drowned in Crimson Night",
        poolType: 1,
        upFive: ["Anna"],
        upFour: ["Chixia", "Mortefi"],
        start: "2026-12-22T10:00:00+08:00",
        end: "2027-02-01T12:00:00+08:00",
      },
      {
        title: "Everbright Polestar",
        poolType: 2,
        upFive: ["Everbright Polestar"],
        upFour: ["Somnoire Anchor", "Luminous Hymn", "Stellar Symphony"],
        start: "2026-12-21T10:00:00+08:00",
        end: "2027-02-01T12:00:00+08:00",
      },
    ],
  );
});

test("parseArticleBanners falls back to the article title for single-banner posts", () => {
  const article = {
    articleId: 9002,
    articleTitle: "[Dreaming Upon the Moon] Collab Resonator Convene",
    url: "https://wutheringwaves.kurogames.com/en/main/news/detail/9002",
    articleContent: `
      <p>Duration: 2026-11-12 10:00 (server time) - 2026-12-01 11:59 (server time)</p>
      <p>5-Star Resonator: Lucy</p>
    `,
  };
  const banners = parseArticleBanners(article, new Map());
  assert.equal(banners.length, 1);
  assert.equal(banners[0].poolType, 10);
  assert.equal(banners[0].kind, "resonator");
  assert.deepEqual(banners[0].upFive, ["Lucy"]);
});

test("parseArticleBanners ignores sections without a resolvable duration or UP", () => {
  const article = {
    articleId: 9003,
    articleTitle: "Featured Resonator Convene",
    articleContent: `
      <h2>[No Duration] Featured Resonator Convene</h2>
      <p>5-Star Resonator: Anna</p>
      <h2>[No UP] Featured Resonator Convene</h2>
      <p>Duration: 2026-12-22 10:00 - 2027-01-01 11:59</p>
    `,
  };
  assert.deepEqual(parseArticleBanners(article, new Map()), []);
});

test("parseDuration supports legacy short version strings like 1.1 update / 1.2 update", () => {
  const versionDates = new Map([["1.1", "2024-06-28"], ["1.2", "2024-08-15"]]);
  const parsed = parseDuration("1.1 update - 2024-07-22 09:59 (server time)", versionDates);
  assert.deepEqual(parsed, {
    start: "2024-06-28T10:00:00+08:00",
    end: "2024-07-22T10:00:00+08:00",
  });
  const parsed12 = parseDuration("1.2 Update - 2024-09-06 11:59", versionDates);
  assert.deepEqual(parsed12, {
    start: "2024-08-15T10:00:00+08:00",
    end: "2024-09-06T12:00:00+08:00",
  });
});

test("parseArticleBanners parses anniversary convene articles with all selectable five stars", () => {
  const article = {
    articleId: 2533,
    articleTitle: "[Anniversary Resonator Convene: Phase I]",
    url: "https://wutheringwaves.kurogames.com/en/main/news/detail/2533",
    articleContent: `
      <div>During the event, 5-Star Resonators: Jiyan, Yinlin, Zhezhi, Xiangli Yao, Phoebe, and 4-Star Resonators: Lumi, Taoqi, Yuanwu receive boosted drop rates!</div>
      <div>✦Duration✦</div>
      <div>Version 2.3 update - 2025-05-22 09:59 (server time)</div>
      <div>✦Convene Rules✦</div>
      <div>Every time a 5-Star Resonator is obtained, there is a 50% chance it will be the Featured Resonator.</div>
    `,
  };
  const banners = parseArticleBanners(article, new Map([["2.3", "2025-04-29"]]));
  assert.equal(banners.length, 1);
  assert.equal(banners[0].poolType, 14);
  assert.equal(banners[0].kind, "resonator");
  assert.equal(banners[0].titleEn, "Anniversary Resonator Convene: Phase I");
  assert.deepEqual(banners[0].upFive, ["Jiyan", "Yinlin", "Zhezhi", "Xiangli Yao", "Phoebe"]);
  assert.deepEqual(banners[0].upFour, ["Lumi", "Taoqi", "Yuanwu"]);
  assert.equal(banners[0].start, "2025-04-29T10:00:00+08:00");
  assert.equal(banners[0].end, "2025-05-22T10:00:00+08:00");
});
