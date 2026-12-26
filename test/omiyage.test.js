import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyBoard, moveItem, zoneOf, sanitizeBoard, TIERS } from "../src/omiyage/tier.js";
import { PREFS, SWEETS_PREFS, ITEMS } from "../src/omiyage/data.js";

test("47 都道府県 × 4 品の候補がある", () => {
  assert.equal(PREFS.length, 47);
  for (const p of PREFS) assert.equal(p.items.length, 4, p.name);
  assert.equal(Object.keys(ITEMS).length, 188 * 2);
});

test("お菓子限定版も 47 都道府県 × 4 品で、県の中で名前が重ならない", () => {
  assert.equal(SWEETS_PREFS.length, 47);
  for (const p of SWEETS_PREFS) {
    assert.equal(p.items.length, 4, p.name);
    assert.equal(new Set(p.items.map((i) => i.name)).size, 4, p.name);
    assert.ok(p.items.every((i) => i.id.startsWith("s")));
  }
});

test("枠は S1・A2・B3・C4", () => {
  assert.deepEqual(TIERS.map((t) => [t.id, t.cap]), [["S", 1], ["A", 2], ["B", 3], ["C", 4]]);
});

test("候補からティアへ置き、候補へ戻せる", () => {
  let b = moveItem(emptyBoard(), "1-1", "A");
  assert.equal(zoneOf(b, "1-1"), "A");
  b = moveItem(b, "1-1", "pool");
  assert.equal(zoneOf(b, "1-1"), "pool");
  assert.deepEqual(b.A, []);
});

test("いっぱいの S へ候補から入れると、前の品物は仮置きへ", () => {
  let b = moveItem(emptyBoard(), "1-1", "S");
  b = moveItem(b, "2-1", "S");
  assert.deepEqual(b.S, ["2-1"]);
  assert.deepEqual(b.hold, ["1-1"]);
});

test("ティアどうしの入れかえ：はじき出された品物は元の場所へ", () => {
  let b = moveItem(emptyBoard(), "1-1", "S");
  b = moveItem(b, "2-1", "A");
  b = moveItem(b, "3-1", "A");
  b = moveItem(b, "3-1", "S"); // S の 1-1 と入れかわる
  assert.deepEqual(b.S, ["3-1"]);
  assert.deepEqual(b.A, ["2-1", "1-1"]);
});

test("いっぱいの行では指の下の品物と入れかわる", () => {
  let b = emptyBoard();
  b = moveItem(b, "1-1", "A");
  b = moveItem(b, "1-2", "A");
  b = moveItem(b, "1-3", "hold");
  b = moveItem(b, "1-3", "A", "1-1");
  assert.deepEqual(b.A, ["1-3", "1-2"]);
  assert.deepEqual(b.hold, ["1-1"]);
});

test("同じ行の中で並べかえられる", () => {
  let b = emptyBoard();
  for (const id of ["1-1", "1-2", "1-3"]) b = moveItem(b, id, "C");
  b = moveItem(b, "1-1", "C", "1-3", true);
  assert.deepEqual(b.C, ["1-2", "1-3", "1-1"]);
  b = moveItem(b, "1-1", "C", "1-2");
  assert.deepEqual(b.C, ["1-1", "1-2", "1-3"]);
});

test("仮置きはいくつでも置ける", () => {
  let b = emptyBoard();
  for (let i = 1; i <= 20; i++) b = moveItem(b, `${i}-1`, "hold");
  assert.equal(b.hold.length, 20);
});

test("保存データの読みこみで壊れた値を落とす", () => {
  const known = new Set(Object.keys(ITEMS));
  const b = sanitizeBoard({ S: ["1-1", "1-2", "x"], A: ["1-1"], hold: "bad" }, known);
  assert.deepEqual(b.S, ["1-1"]);
  assert.deepEqual(b.A, []);
  assert.deepEqual(b.hold, ["1-2"]);
});

test("集めた画像は知っている品物のもので、https の URL を持つ", async () => {
  const { default: images } = await import("../src/omiyage/images.json", { with: { type: "json" } });
  for (const [id, v] of Object.entries(images)) {
    assert.ok(ITEMS[id], id);
    assert.match(v.url, /^https:\/\//, id);
    assert.ok(["wikipedia", "rakuten"].includes(v.source), id);
  }
});
