import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addEntry,
  buildWorksUrl,
  currentSeason,
  emptyData,
  groupByYearSeason,
  mergeWorks,
  moveRank,
  normalizeWork,
  parseSeason,
  rankOf,
  removeEntry,
  sanitizeData,
  seasonText,
  setRank,
  stats,
  updateEntry,
} from "../src/anime/annict.js";

const w = (id, season, title = `作品${id}`) => ({ id: String(id), title, season, image: "", media: "TV", episodes: 12 });

test("parseSeason / seasonText", () => {
  assert.deepEqual(parseSeason("2016-spring"), { year: 2016, season: "spring" });
  assert.equal(parseSeason("2016-all"), null);
  assert.equal(parseSeason(null), null);
  assert.equal(seasonText("2005-autumn"), "2005年秋");
  assert.equal(seasonText(null), "時期不明");
});

test("currentSeason", () => {
  assert.deepEqual(currentSeason(new Date(2026, 11, 2)), { year: 2026, season: "autumn" });
  assert.deepEqual(currentSeason(new Date(2026, 0, 5)), { year: 2026, season: "winter" });
  assert.deepEqual(currentSeason(new Date(2026, 3, 1)), { year: 2026, season: "spring" });
});

test("normalizeWork picks an https image and valid season", () => {
  const n = normalizeWork({
    id: 42,
    title: "テスト",
    season_name: "2010-summer",
    media_text: "TV",
    episodes_count: 13,
    images: { recommended_url: "", facebook: { og_image_url: "http://example.com/a.png" } },
  });
  assert.equal(n.id, "42");
  assert.equal(n.season, "2010-summer");
  assert.equal(n.image, "https://example.com/a.png");
  assert.equal(normalizeWork({ id: 1, title: "x", season_name: "bad" }).season, null);
});

test("buildWorksUrl", () => {
  const u = new URL(buildWorksUrl({ token: "t", title: " ハルヒ ", year: 2006, season: "spring" }));
  assert.equal(u.searchParams.get("access_token"), "t");
  assert.equal(u.searchParams.get("filter_title"), "ハルヒ");
  assert.equal(u.searchParams.get("filter_season"), "2006-spring");
  const all = new URL(buildWorksUrl({ token: "t", year: 2006 }));
  assert.equal(all.searchParams.get("filter_season"), "2006-all");
  assert.equal(all.searchParams.has("filter_title"), false);
});

test("add / update / remove / merge", () => {
  let d = addEntry(emptyData(), w(1, "2006-spring"), 100);
  assert.equal(d.entries["1"].rating, 0);
  assert.equal(addEntry(d, w(1, "2006-spring")), d);
  d = updateEntry(d, "1", { rating: 9, memo: "よかった" });
  assert.equal(d.entries["1"].rating, 5);
  const m = mergeWorks(d, [w(1, "2006-spring"), w(2, "2007-winter")]);
  assert.equal(m.added, 1);
  assert.equal(m.data.entries["1"].memo, "よかった");
  d = setRank(m.data, "1", 1);
  d = removeEntry(d, "1");
  assert.equal(d.entries["1"], undefined);
  assert.deepEqual(d.ranking, []);
});

test("ranking set / move / clamp", () => {
  let d = emptyData();
  for (const i of [1, 2, 3]) d = addEntry(d, w(i, "2010-spring"));
  d = setRank(d, "1", 1);
  d = setRank(d, "2", 99);
  d = setRank(d, "3", 1);
  assert.deepEqual(d.ranking, ["3", "1", "2"]);
  d = moveRank(d, "2", -1);
  assert.deepEqual(d.ranking, ["3", "2", "1"]);
  d = moveRank(d, "3", -1);
  assert.equal(rankOf(d, "3"), 1);
  d = setRank(d, "2", null);
  assert.deepEqual(d.ranking, ["3", "1"]);
  assert.equal(rankOf(d, "2"), null);
});

test("groupByYearSeason orders years desc, seasons winter→autumn, rank then rating", () => {
  let d = emptyData();
  d = addEntry(d, w(1, "2006-autumn", "あ"));
  d = addEntry(d, w(2, "2006-winter", "い"));
  d = addEntry(d, w(3, "2020-spring", "う"));
  d = addEntry(d, w(4, "2006-autumn", "え"));
  d = addEntry(d, w(5, null, "お"));
  d = updateEntry(d, "1", { rating: 2 });
  d = updateEntry(d, "4", { rating: 5 });
  let g = groupByYearSeason(d);
  assert.deepEqual(g.map((x) => x.year), [2020, 2006, null]);
  assert.deepEqual(g[1].seasons.map((s) => s.season), ["winter", "autumn"]);
  assert.deepEqual(g[1].seasons[1].items.map((e) => e.id), ["4", "1"]);
  d = setRank(d, "1", 1);
  g = groupByYearSeason(d, { year: 2006 });
  assert.equal(g.length, 1);
  assert.deepEqual(g[0].seasons[1].items.map((e) => e.id), ["1", "4"]);
});

test("sanitizeData drops junk and dangling ranks", () => {
  const d = sanitizeData({
    entries: { a: { title: "A", season: "2008-summer", rating: 3 }, b: { nope: 1 }, c: null },
    ranking: ["a", "a", "b", "zz"],
  });
  assert.deepEqual(Object.keys(d.entries), ["a"]);
  assert.deepEqual(d.ranking, ["a"]);
  assert.deepEqual(sanitizeData("x"), emptyData());
  const s = stats(d);
  assert.equal(s.total, 1);
  assert.equal(s.avg, 3);
  assert.equal(s.perYear[2008], 1);
});
