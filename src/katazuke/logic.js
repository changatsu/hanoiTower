// おへやかたづけ のロジック（UI に依存しない純粋関数）
//
// 盤面は W × H の「ます目（半マス）」でできていて、ものは S × S（= 2 × 2）の大きさ。
// 位置を 1 ますずらして置けるので、ものは半分ずつ重なる。
// 重なっているものは layer（高さ）が違い、上に重なっているものが残っているあいだは下のものを選べない。

export const W = 12;
export const H = 14;
export const S = 2;
export const VISIBLE = 3; // 同時に並ぶカゴの数
export const TRAY_CAP = 5; // 仮置き台の枠
export const SWAPS = 2; // カゴ交換の回数
export const SHAKES = 3; // 荷くずしの回数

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

// ステージ番号ごとの難しさ
export function stageParams(n) {
  return {
    cats: n <= 2 ? 3 : n <= 5 ? 4 : n <= 9 ? 5 : 6,
    baskets: Math.min(5 + Math.floor(n * 0.6), 14),
    needMax: 3 + Math.min(2, Math.floor(n / 4)),
    maxLayer: Math.min(1 + Math.ceil(n / 3), 5),
    jitter: Math.min(1 + Math.floor(n / 2), 8),
  };
}

// ものを散らかす：上に重なるほど layer が上がる
function scatter(r, count, maxLayer) {
  const items = [];
  for (let i = 0; i < count; i++) {
    let placed = null;
    for (let t = 0; t < 400 && !placed; t++) {
      const x = Math.floor(r() * (W - S + 1));
      const y = Math.floor(r() * (H - S + 1));
      if (items.some((o) => o.x === x && o.y === y)) continue; // 真上に重ねてまるごと隠さない
      let layer = 0;
      for (const o of items) if (overlaps(o, { x, y })) layer = Math.max(layer, o.layer + 1);
      if (layer > maxLayer) continue;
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

// カゴを 3 つ並べて順に埋めていったときの「入れる順番」を作る
function fillOrder(r, baskets) {
  const vis = baskets.slice(0, VISIBLE).map((b) => ({ ...b, have: 0 }));
  let next = VISIBLE;
  const seq = [];
  while (vis.some(Boolean)) {
    const open = vis.map((b, k) => (b ? k : -1)).filter((k) => k >= 0);
    const k = pick(r, open);
    seq.push(vis[k].cat);
    vis[k].have++;
    if (vis[k].have >= vis[k].need) {
      vis[k] = next < baskets.length ? { ...baskets[next++], have: 0 } : null;
    }
  }
  return seq;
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
  const pos = scatter(r, total, p.maxLayer);
  if (!pos) return null;
  const items = pos.map((q, i) => ({ id: i, ...q, rot: Math.round((r() - 0.5) * 24), cat: null, emoji: "", gone: false }));

  // 上から順にとっていく順番に、カゴを埋める順番のカテゴリを割り当てる（少しだけ順番を崩す）
  const seq = fillOrder(r, baskets);
  for (let k = 0; k < seq.length; k++) {
    const j = Math.min(seq.length - 1, k + Math.floor(r() * (p.jitter + 1)));
    [seq[k], seq[j]] = [seq[j], seq[k]];
  }
  const work = items.map((it) => ({ ...it }));
  for (let k = 0; k < seq.length; k++) {
    const free = work.map((_, i) => i).filter((i) => isFree(work, i));
    const i = pick(r, free);
    work[i].gone = true;
    items[i].cat = seq[k];
    items[i].emoji = pick(r, catById[seq[k]].items);
  }
  return {
    items,
    visible: baskets.slice(0, VISIBLE).map((b) => ({ ...b, have: 0 })),
    queue: baskets.slice(VISIBLE).map((b) => ({ ...b, have: 0 })),
    tray: [],
    swaps: SWAPS,
    shakes: SHAKES,
    used: 0,
  };
}

// ステージを作る。お助けなしでも解けることを確かめ、だめなら種を変えて作り直す
export function createStage(n) {
  for (let t = 0; t < 50; t++) {
    const st = buildStage(n, n * 7919 + 13 + t * 104729);
    if (st && greedySolve(st)) return st;
  }
  return buildStage(n, n * 7919 + 13);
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
  let best = -1;
  st.visible.forEach((b, k) => {
    if (b && b.cat === cat && b.have < b.need && (best < 0 || b.have > st.visible[best].have)) best = k;
  });
  return best;
}

// ものをタップしたとき。result: basket / tray / full / blocked
export function pickItem(st, id) {
  if (!isFree(st.items, id)) return { state: st, result: "blocked", events: [] };
  const it = st.items[id];
  const k = basketFor(st, it.cat);
  if (k < 0 && st.tray.length >= TRAY_CAP) return { state: st, result: "full", events: [] };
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
    ns.items[c.id] = { ...c, x: best.x, y: best.y, layer, rot: c.rot };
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

// 打つ手がない：仮置きがいっぱいで、カゴに入れられるものがなく、お助けも使えない
export function isStuck(st) {
  if (isCleared(st) || st.tray.length < TRAY_CAP) return false;
  if (freeIds(st).some((i) => basketFor(st, st.items[i].cat) >= 0)) return false;
  if (st.shakes > 0 && st.items.some((it, i) => !it.gone && !isFree(st.items, i))) return false;
  if (st.swaps > 0 && st.queue.length) return false;
  return true;
}

export function starsFor(used) {
  return used === 0 ? 3 : used <= 2 ? 2 : 1;
}

// お助けを使わずに素直に片付けて、最後まで行けるか（ステージ作りの確認用）
export function greedySolve(start) {
  let st = start;
  for (let step = 0; step < 1000; step++) {
    if (isCleared(st)) return true;
    const free = freeIds(st);
    const fit = free.find((i) => basketFor(st, st.items[i].cat) >= 0);
    if (fit !== undefined) {
      st = pickItem(st, fit).state;
      continue;
    }
    if (st.tray.length >= TRAY_CAP || !free.length) return false;
    // 次に出てくるカゴのカテゴリを優先して仮置きする
    const rank = (cat) => {
      const q = st.queue.findIndex((b) => b.cat === cat);
      return q < 0 ? 99 : q;
    };
    free.sort((a, b) => rank(st.items[a].cat) - rank(st.items[b].cat));
    st = pickItem(st, free[0]).state;
  }
  return false;
}
