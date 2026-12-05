import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createStage,
  greedySolve,
  isFree,
  isCleared,
  isStuck,
  pickItem,
  shakeOff,
  swapBasket,
  starsFor,
  TRAY_CAP,
  VISIBLE,
} from "../src/katazuke/logic.js";

test("ステージは毎回同じで、ものの数はカゴの必要数の合計と同じ", () => {
  for (let n = 1; n <= 30; n++) {
    const a = createStage(n);
    const b = createStage(n);
    assert.deepEqual(a, b);
    const need = [...a.visible, ...a.queue].reduce((s, x) => s + x.need, 0);
    assert.equal(a.items.length, need);
    assert.equal(a.visible.length, VISIBLE);
  }
});

test("どのステージもお助けなしで片付けられる", () => {
  for (let n = 1; n <= 40; n++) assert.ok(greedySolve(createStage(n)), `stage ${n}`);
});

test("上に載っているものは選べない", () => {
  const st = createStage(5);
  const covered = st.items.findIndex((_, i) => !isFree(st.items, i));
  assert.ok(covered >= 0);
  assert.equal(pickItem(st, covered).result, "blocked");
});

test("合うカゴがなければ仮置き台へ、いっぱいなら入らない", () => {
  let st = createStage(8);
  // カゴのカテゴリを、どのものとも合わないものにして試す
  st = { ...st, visible: st.visible.map((b) => ({ ...b, cat: "none" })) };
  const free = st.items.map((_, i) => i).filter((i) => isFree(st.items, i));
  for (let k = 0; k < TRAY_CAP; k++) {
    const r = pickItem(st, free[k]);
    assert.equal(r.result, "tray");
    st = r.state;
  }
  assert.equal(st.tray.length, TRAY_CAP);
  const more = st.items.map((_, i) => i).find((i) => isFree(st.items, i));
  assert.equal(pickItem(st, more).result, "full");
});

test("カゴがいっぱいになると次のカゴが出て、仮置き台のものが入る", () => {
  let st = createStage(3);
  const firstKey = st.visible[0].key;
  // カゴ0 に合うものを必要数入れる（仮置き経由も含めて greedy に進める）
  for (let step = 0; step < 200 && st.visible[0] && st.visible[0].key === firstKey; step++) {
    const free = st.items.map((_, i) => i).filter((i) => isFree(st.items, i));
    const fit = free.find((i) => st.items[i].cat === st.visible[0].cat);
    st = pickItem(st, fit !== undefined ? fit : free[0]).state;
    if (st.tray.length >= TRAY_CAP) break;
  }
  assert.notEqual(st.visible[0]?.key, firstKey);
});

test("カゴ交換で次のカゴと入れかわり、前のカゴは後ろへ回る", () => {
  const st = createStage(4);
  const r = swapBasket(st, 1);
  assert.equal(r.state.visible[1].key, st.queue[0].key);
  assert.equal(r.state.queue.at(-1).key, st.visible[1].key);
  assert.equal(r.state.swaps, st.swaps - 1);
  assert.equal(r.state.used, 1);
});

test("荷くずしで上に載っているものがどいて、選べるようになる", () => {
  for (let n = 3; n <= 20; n++) {
    const st = createStage(n);
    const covered = st.items.findIndex((_, i) => !isFree(st.items, i));
    const r = shakeOff(st, covered);
    assert.ok(r, `stage ${n}`);
    assert.ok(isFree(r.state.items, covered), `stage ${n}`);
    assert.equal(r.state.shakes, st.shakes - 1);
    // どけたものも、ほかのものと同じ高さで重ならない
    for (const a of r.state.items)
      for (const b of r.state.items)
        if (a.id !== b.id && Math.abs(a.x - b.x) < 2 && Math.abs(a.y - b.y) < 2) assert.notEqual(a.layer, b.layer);
  }
});

test("手詰まり判定と★", () => {
  const st = createStage(1);
  assert.equal(isCleared(st), false);
  assert.equal(isStuck(st), false);
  assert.equal(starsFor(0), 3);
  assert.equal(starsFor(2), 2);
  assert.equal(starsFor(3), 1);
});
