import test from "node:test";
import assert from "node:assert/strict";
import { fromLocal, layoutName, toLocal, usedBoxes } from "../src/meimei/ink.js";

test("toLocal は線を書いたマスに振り分け、fromLocal で元に戻る", () => {
  const strokes = [
    { pts: [[0.2, 0.3, 0.05], [0.8, 0.3, 0.05]] }, // 1 文字目
    { pts: [[0.5, 1.2, 0.05], [0.5, 1.9, 0.05]] }, // 2 文字目（縦書き）
  ];
  const local = toLocal(strokes, true, 2);
  assert.deepEqual(local.map((s) => s.k), [0, 1]);
  assert.ok(Math.abs(local[1].pts[0][1] - 0.2) < 1e-9);
  assert.equal(usedBoxes(local), 2);
  const back = fromLocal(local, true);
  assert.ok(Math.abs(back[1].pts[1][1] - 1.9) < 1e-9);
});

test("縦書きで書いた字を横書きに並べ直せる", () => {
  const local = toLocal([{ pts: [[0.5, 1.5, 0.05]] }], true, 2);
  const h = fromLocal(local, false);
  assert.deepEqual(h[0].pts[0].slice(0, 2), [1.5, 0.5]);
});

test("layoutName は姓のあとに少し間をあけて名を続ける", () => {
  const surname = [{ k: 0, pts: [[0.5, 0.5, 0.05]] }, { k: 1, pts: [[0.5, 0.5, 0.05]] }];
  const given = [{ k: 0, pts: [[0.5, 0.5, 0.05]] }];
  const { strokes, along } = layoutName(given, surname, true, 0.25);
  assert.equal(along, 3.25);
  assert.ok(Math.abs(strokes[2].pts[0][1] - 2.75) < 1e-9);
});
