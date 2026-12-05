import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addSlot,
  createStage,
  MAX_TRAY,
  isFree,
  isCleared,
  isStuck,
  pickItem,
  shakeOff,
  swapBasket,
  starsFor,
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

test("どのステージも、お助けなしで片付く順番がある", () => {
  for (let n = 1; n <= 30; n++) {
    const b = createStage(n, true);
    let st = b.st;
    for (const id of b.solution) {
      const r = pickItem(st, id);
      assert.equal(r.result, "basket", `stage ${n}`);
      st = r.state;
    }
    assert.ok(isCleared(st), `stage ${n}`);
  }
});

test("適当に取っていくと詰むことが多い（順番を考える必要がある）", () => {
  let sum = 0;
  for (let n = 1; n <= 20; n++) sum += createStage(n, true).rate;
  assert.ok(sum / 20 < 0.3, `平均 ${sum / 20}`);
});

test("上に載っているものは選べない", () => {
  const st = createStage(5);
  const covered = st.items.findIndex((_, i) => !isFree(st.items, i));
  assert.ok(covered >= 0);
  assert.equal(pickItem(st, covered).result, "blocked");
});

test("仮置き台は 0 枠から。お助けで 1 枠ずつ増え、合うカゴがないものはそこへ", () => {
  let st = createStage(8);
  st = { ...st, visible: st.visible.map((b) => ({ ...b, cat: "none" })) };
  const free = () => st.items.map((_, i) => i).filter((i) => isFree(st.items, i));
  assert.equal(pickItem(st, free()[0]).result, "full");
  for (let k = 0; k < MAX_TRAY; k++) {
    st = addSlot(st);
    const r = pickItem(st, free()[0]);
    assert.equal(r.result, "tray");
    st = r.state;
  }
  assert.equal(addSlot(st), null);
  assert.equal(st.used, MAX_TRAY);
  assert.equal(pickItem(st, free()[0]).result, "full");
});

test("カゴがいっぱいになると次のカゴが出る", () => {
  const b = createStage(3, true);
  let st = b.st;
  const firstKeys = st.visible.map((x) => x.key);
  for (const id of b.solution) {
    st = pickItem(st, id).state;
    if (st.visible.some((x, k) => x && x.key !== firstKeys[k])) break;
  }
  assert.ok(st.visible.some((x) => x && !firstKeys.includes(x.key)));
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
