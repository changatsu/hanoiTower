// おへやかたづけ のロジック（UI に依存しない純粋関数）
//
// 盤面は W × H の「ます目（半マス）」でできていて、ものは S × S（= 2 × 2）の大きさ。
// 位置を 1 ますずらして置けるので、ものは半分ずつ重なる。
// 重なっているものは layer（高さ）が違い、上に重なっているものが残っているあいだは下のものを選べない。
//
// 合うカゴがないものは選べない（仮置き台は最初 0 枠で、お助けで 1 枠ずつ増やす）。
// なので、どのカゴを先に埋めるか・どの山から崩すかの順番を考えないと詰む。

export const W = 12;
export const H = 14;
export const S = 2;
export const VISIBLE = 3; // 同時に並ぶカゴの数
export const MAX_TRAY = 3; // 仮置き台の枠の上限（お助けで 1 枠ずつ増える）
export const SWAPS = 1; // カゴ交換の回数
export const SHAKES = 1; // 荷くずしの回数

export const CATEGORIES = [
  { id: "tool", name: "工具", color: "#f2a65a", light: "#ffe6cc", items: ["🔨", "🔧", "🪛", "🪚", "📏", "🔩"] },
  { id: "dish", name: "食器", color: "#5fb3e8", light: "#d9f0ff", items: ["🍽️", "🥄", "🍴", "🥢", "☕", "🍵"] },
  { id: "cloth", name: "衣類", color: "#ef7fa6", light: "#ffe0ea", items: ["👕", "👖", "🧦", "🧣", "👗", "🧢"] },
  { id: "book", name: "文具", color: "#8cc56a", light: "#e5f6d8", items: ["📚", "✏️", "📒", "🖍️", "✂️", "📎"] },
  { id: "toy", name: "おもちゃ", color: "#b08ae8", light: "#eee3ff", items: ["🧸", "🪀", "🎲", "🚗", "🪁", "⚽"] },
  { id: "misc", name: "雑貨", color: "#e8c547", light: "#fff4c7", items: ["⏰", "🕯️", "🪞", "💡", "🧴", "🖼️"] },
];
export const catById = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

// 決まった種から同じ乱数列を出す（ステージを毎回同じにする）
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];

export function overlaps(a, b) {
  return Math.abs(a.x - b.x) < S && Math.abs(a.y - b.y) < S;
}

// ステージ番号ごとの難しさ。ステージ 1 から、はじめの版のステージ 6 くらいの量にする
export function stageParams(n) {
  const k = n + 5;
  return {
    cats: k <= 9 ? 5 : 6,
    baskets: Math.min(5 + Math.floor(k * 0.6), 14),
    needMax: 3 + Math.min(2, Math.floor(k / 4)),
    maxLayer: Math.min(3 + Math.floor(n / 3), 7),
    piles: Math.max(3, 6 - Math.floor(n / 4)), // 山の数（少ないほど高く積もる）
    // ランダムに取っていったときに最後まで片付く割合の目安（低いほど順番を考える必要がある）
    target: Math.max(0.03, 0.2 - n * 0.02),
    dig: Math.min(0.5 + n * 0.03, 0.85),
  };
}

// ものを散らかす：いくつかの山のまわりに積み上げる。上に重なるほど layer が上がる
function scatter(r, count, p) {
  const centers = Array.from({ length: p.piles }, () => ({
    x: 1 + Math.floor(r() * (W - S - 1)),
    y: 1 + Math.floor(r() * (H - S - 1)),
  }));
  const items = [];
  for (let i = 0; i < count; i++) {
    let placed = null;
    for (let t = 0; t < 400 && !placed; t++) {
      const c = centers[(i + t) % centers.length];
      const spread = 2 + Math.floor(t / 60);
      const x = Math.max(0, Math.min(W - S, c.x + Math.round((r() - 0.5) * 2 * spread)));
      const y = Math.max(0, Math.min(H - S, c.y + Math.round((r() - 0.5) * 2 * spread)));
      if (items.some((o) => o.x === x && o.y === y)) continue; // 真上に重ねてまるごと隠さない
      let layer = 0;
      for (const o of items) if (overlaps(o, { x, y })) layer = Math.max(layer, o.layer + 1);
      if (layer > p.maxLayer) continue;
      placed = { x, y, layer };
    }
    if (!placed) return null;
    items.push(placed);
  }
  return items;
}

export function isFree(items, i) {
  const it = items[i];
  if (it.gone) return false;
  return !items.some((o, j) => j !== i && !o.gone && o.layer > it.layer && overlaps(o, it));
}

// 同じカテゴリのカゴが 2 つ並んだら、たくさん入っているほう（同じなら左）に入れる
function basketIndex(vis, cat) {
  let best = -1;
  vis.forEach((b, k) => {
    if (b && b.cat === cat && b.have < b.need && (best < 0 || b.have > vis[best].have)) best = k;
  });
  return best;
}

// カゴを 3 つ並べて順に埋めていったときの「入れる順番」を作る
function fillOrder(r, baskets) {
  const vis = baskets.slice(0, VISIBLE).map((b) => ({ ...b, have: 0 }));
  let next = VISIBLE;
  const seq = [];
  while (vis.some(Boolean)) {
    const cats = [...new Set(vis.filter(Boolean).map((b) => b.cat))];
    const cat = pick(r, cats);
    const k = basketIndex(vis, cat);
    seq.push(cat);
    vis[k] = { ...vis[k], have: vis[k].have + 1 };
    if (vis[k].have >= vis[k].need) vis[k] = next < baskets.length ? { ...baskets[next++], have: 0 } : null;
  }
  return seq;
}

// 上に載っているものの一覧（位置が変わらないあいだの計算を速くする）
function coverLists(items) {
  return items.map((it) => items.filter((o) => o.id !== it.id && o.layer > it.layer && overlaps(o, it)).map((o) => o.id));
}

// 合うものの中からランダムに選び続けて、最後まで片付くか（お助け・仮置きなし）
function randomPlay(items, baskets, covers, r) {
  const gone = new Array(items.length).fill(false);
  let vis = baskets.slice(0, VISIBLE).map((b) => ({ ...b, have: 0 }));
  let next = VISIBLE;
  for (let left = items.length; left > 0; left--) {
    const cand = [];
    for (let i = 0; i < items.length; i++) {
      if (gone[i] || covers[i].some((j) => !gone[j])) continue;
      if (basketIndex(vis, items[i].cat) >= 0) cand.push(i);
    }
    if (!cand.length) return false;
    const i = pick(r, cand);
    gone[i] = true;
    const k = basketIndex(vis, items[i].cat);
    vis = vis.slice();
    vis[k] = { ...vis[k], have: vis[k].have + 1 };
    if (vis[k].have >= vis[k].need) vis[k] = next < baskets.length ? { ...baskets[next++], have: 0 } : null;
  }
  return true;
}

function buildStage(n, seed) {
  const p = stageParams(n);
  const r = rng(seed);
  const cats = CATEGORIES.slice(0, p.cats).map((c) => c.id);
  // 最初の 3 つのカゴは別々のカテゴリにする
  const first = [...cats].sort(() => r() - 0.5).slice(0, VISIBLE);
  const baskets = [];
  for (let i = 0; i < p.baskets; i++) {
    const cat = i < VISIBLE ? first[i] : pick(r, cats);
    baskets.push({ key: i, cat, need: 3 + Math.floor(r() * (p.needMax - 2)) });
  }
  const total = baskets.reduce((s, b) => s + b.need, 0);
  const pos = scatter(r, total, p);
  if (!pos) return null;
  const items = pos.map((q, i) => ({ id: i, ...q, rot: Math.round((r() - 0.5) * 24), cat: null, emoji: "", gone: false }));

  // 上から順にとっていく順番に、カゴを埋める順番のカテゴリを割り当てる → この順番なら必ず片付く
  const seq = fillOrder(r, baskets);
  const work = items.map((it) => ({ ...it }));
  const solution = [];
  let prevFree = new Set();
  for (let k = 0; k < seq.length; k++) {
    const free = work.map((_, i) => i).filter((i) => isFree(work, i));
    // 直前に取ったもので出てきた下のものを続けて取りやすくする → 山を掘る順番に意味ができる
    const fresh = free.filter((i) => !prevFree.has(i));
    const i = fresh.length && r() < p.dig ? pick(r, fresh) : pick(r, free);
    prevFree = new Set(free);
    work[i].gone = true;
    items[i].cat = seq[k];
    items[i].emoji = pick(r, catById[seq[k]].items);
    solution.push(i);
  }
  return {
    st: {
      items,
      visible: baskets.slice(0, VISIBLE).map((b) => ({ ...b, have: 0 })),
      queue: baskets.slice(VISIBLE).map((b) => ({ ...b, have: 0 })),
      tray: [],
      trayCap: 0,
      slots: MAX_TRAY,
      swaps: SWAPS,
      shakes: SHAKES,
      used: 0,
    },
    baskets,
    solution,
  };
}

const TRIALS = 40;
export function randomSuccessRate(built, seed = 1) {
  const covers = coverLists(built.st.items);
  const r = rng(seed);
  let ok = 0;
  for (let t = 0; t < TRIALS; t++) if (randomPlay(built.st.items, built.baskets, covers, r)) ok++;
  return ok / TRIALS;
}

// ステージを作る。候補をいくつか作り、ランダムに取ると片付く割合が目安に近いものを選ぶ
export function createStage(n, withInfo = false) {
  const p = stageParams(n);
  let best = null;
  for (let t = 0; t < 40; t++) {
    const b = buildStage(n, n * 7919 + 13 + t * 104729);
    if (!b) continue;
    const rate = randomSuccessRate(b);
    if (rate >= 0.95) continue; // どう取っても片付く面は使わない
    const score = Math.abs(rate - p.target);
    if (!best || score < best.score) best = { ...b, rate, score };
    if (score < 0.03) break;
  }
  if (!best) best = { ...buildStage(n, n * 7919 + 13), rate: 1 };
  return withInfo ? best : best.st;
}

// 仮置き台のものを、合うカゴへ移す。カゴがいっぱいになったら次のカゴを出す
function settle(st, events) {
  let changed = true;
  while (changed) {
    changed = false;
    for (let k = 0; k < VISIBLE; k++) {
      const b = st.visible[k];
      if (!b) continue;
      if (b.have >= b.need) {
        events.push({ type: "done", slot: k, cat: b.cat });
        st.visible[k] = st.queue.length ? { ...st.queue[0] } : null;
        st.queue = st.queue.slice(1);
        changed = true;
        continue;
      }
      const ti = st.tray.findIndex((id) => st.items[id].cat === b.cat);
      if (ti >= 0) {
        const id = st.tray[ti];
        st.tray = st.tray.filter((_, x) => x !== ti);
        st.visible[k] = { ...b, have: b.have + 1 };
        events.push({ type: "fromTray", id, slot: k, trayIndex: ti });
        changed = true;
      }
    }
  }
}

function clone(st) {
  return { ...st, items: st.items.slice(), visible: st.visible.slice(), queue: st.queue.slice(), tray: st.tray.slice() };
}

export function basketFor(st, cat) {
  return basketIndex(st.visible, cat);
}

// ものをタップしたとき。result: basket / tray / full（入る所がない） / blocked（上に載っている）
export function pickItem(st, id) {
  if (!isFree(st.items, id)) return { state: st, result: "blocked", events: [] };
  const it = st.items[id];
  const k = basketFor(st, it.cat);
  if (k < 0 && st.tray.length >= st.trayCap) return { state: st, result: "full", events: [] };
  const ns = clone(st);
  ns.items[id] = { ...it, gone: true };
  const events = [];
  if (k >= 0) {
    ns.visible[k] = { ...ns.visible[k], have: ns.visible[k].have + 1 };
    events.push({ type: "toBasket", id, slot: k });
  } else {
    ns.tray.push(id);
    events.push({ type: "toTray", id, trayIndex: ns.tray.length - 1 });
  }
  settle(ns, events);
  return { state: ns, result: k >= 0 ? "basket" : "tray", events };
}

// 仮置き台を 1 枠ふやす
export function addSlot(st) {
  if (st.slots <= 0 || st.trayCap >= MAX_TRAY) return null;
  return { ...clone(st), trayCap: st.trayCap + 1, slots: st.slots - 1, used: st.used + 1 };
}

// カゴ交換：選んだカゴを次に控えているカゴと入れかえる（入れたものはそのまま後ろへ回る）
export function swapBasket(st, slot) {
  if (st.swaps <= 0 || !st.queue.length || !st.visible[slot]) return null;
  const ns = clone(st);
  const old = ns.visible[slot];
  ns.visible[slot] = { ...ns.queue[0] };
  ns.queue = [...ns.queue.slice(1), old];
  ns.swaps--;
  ns.used++;
  const events = [{ type: "swap", slot }];
  settle(ns, events);
  return { state: ns, events };
}

// 荷くずし：選んだものの上に載っているものを、近くのあいている所へどける
export function shakeOff(st, id) {
  const target = st.items[id];
  if (st.shakes <= 0 || target.gone || isFree(st.items, id)) return null;
  const ns = clone(st);
  const covers = ns.items
    .filter((o) => !o.gone && o.id !== id && o.layer > target.layer && overlaps(o, target))
    .sort((a, b) => b.layer - a.layer);
  for (const c of covers) {
    const others = ns.items.filter((o) => !o.gone && o.id !== c.id);
    let best = null;
    for (let y = 0; y <= H - S; y++) {
      for (let x = 0; x <= W - S; x++) {
        const q = { x, y };
        if (overlaps(q, target)) continue;
        if (others.some((o) => o.x === x && o.y === y)) continue;
        const hits = others.filter((o) => overlaps(o, q)).length;
        const d = Math.abs(x - c.x) + Math.abs(y - c.y);
        const score = hits * 100 + d;
        if (!best || score < best.score) best = { x, y, score };
      }
    }
    if (!best) continue;
    let layer = 0;
    for (const o of others) if (overlaps(o, best)) layer = Math.max(layer, o.layer + 1);
    ns.items[c.id] = { ...c, x: best.x, y: best.y, layer };
  }
  ns.shakes--;
  ns.used++;
  return { state: ns, moved: covers.map((c) => c.id) };
}

export function isCleared(st) {
  return st.items.every((it) => it.gone);
}

export function freeIds(st) {
  return st.items.map((_, i) => i).filter((i) => isFree(st.items, i));
}

// 選べるもの（上に何もなく、合うカゴか仮置きの空きがある）があるか
export function canPickAny(st) {
  return freeIds(st).some((i) => basketFor(st, st.items[i].cat) >= 0 || st.tray.length < st.trayCap);
}

// 打つ手がない：選べるものがなく、お助けも使えない
export function isStuck(st) {
  if (isCleared(st) || canPickAny(st)) return false;
  if (st.slots > 0 && st.trayCap < MAX_TRAY) return false;
  if (st.shakes > 0 && st.items.some((it, i) => !it.gone && !isFree(st.items, i))) return false;
  if (st.swaps > 0 && st.queue.length) return false;
  return true;
}

export function starsFor(used) {
  return used === 0 ? 3 : used <= 2 ? 2 : 1;
}
