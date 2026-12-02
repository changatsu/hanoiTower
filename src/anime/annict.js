// Annict API（REST v1）とのやりとり、および画面に依存しない純粋なロジック。
// トークンはクエリ文字列 access_token で渡す（GET だけで済み、CORS のプリフライトが起きない）。

export const API_BASE = "https://api.annict.com/v1";
export const FIRST_YEAR = 2005;

export const SEASONS = ["winter", "spring", "summer", "autumn"];
export const SEASON_LABEL = { winter: "冬", spring: "春", summer: "夏", autumn: "秋" };

// "2016-spring" → { year: 2016, season: "spring" }。形式が違えば null。
export function parseSeason(name) {
  if (!name || typeof name !== "string") return null;
  const m = /^(\d{4})-(winter|spring|summer|autumn)$/.exec(name);
  if (!m) return null;
  return { year: Number(m[1]), season: m[2] };
}

export function seasonText(name) {
  const s = parseSeason(name);
  return s ? `${s.year}年${SEASON_LABEL[s.season]}` : "時期不明";
}

// 並べ替え用の数値（新しいほど大きい）。時期不明は -1。
export function seasonKey(name) {
  const s = parseSeason(name);
  return s ? s.year * 10 + SEASONS.indexOf(s.season) : -1;
}

// 今日の日付が属するクール。1〜3月=冬, 4〜6月=春, 7〜9月=夏, 10〜12月=秋
export function currentSeason(date = new Date()) {
  return { year: date.getFullYear(), season: SEASONS[Math.floor(date.getMonth() / 3)] };
}

export function yearsFrom(first = FIRST_YEAR, date = new Date()) {
  const ys = [];
  for (let y = date.getFullYear(); y >= first; y--) ys.push(y);
  return ys;
}

function pickImage(images) {
  if (!images) return "";
  const cands = [
    images.recommended_url,
    images.facebook && images.facebook.og_image_url,
    images.twitter && images.twitter.image_url,
    images.twitter && images.twitter.original_avatar_url,
  ];
  const url = cands.find((u) => typeof u === "string" && u.trim());
  return url ? url.replace(/^http:\/\//, "https://") : "";
}

// API の作品オブジェクト → このサイトで保存する作品情報
export function normalizeWork(w) {
  return {
    id: String(w.id),
    annictId: w.id,
    title: w.title || "（タイトル不明）",
    season: parseSeason(w.season_name) ? w.season_name : null,
    media: w.media_text || "",
    episodes: w.episodes_count || 0,
    watchers: w.watchers_count || 0,
    image: pickImage(w.images),
  };
}

export function buildWorksUrl({ token, title = "", year = "", season = "", page = 1, perPage = 30 }) {
  const p = new URLSearchParams();
  p.set("access_token", token);
  const t = title.trim();
  if (t) p.set("filter_title", t);
  if (year && season) p.set("filter_season", `${year}-${season}`);
  else if (year) p.set("filter_season", `${year}-all`);
  p.set("sort_watchers_count", "desc");
  p.set("per_page", String(perPage));
  p.set("page", String(page));
  p.set(
    "fields",
    "id,title,media_text,season_name,episodes_count,watchers_count,images"
  );
  return `${API_BASE}/works?${p}`;
}

export function buildMyWorksUrl({ token, status = "watched", page = 1, perPage = 50 }) {
  const p = new URLSearchParams();
  p.set("access_token", token);
  p.set("filter_status", status);
  p.set("per_page", String(perPage));
  p.set("page", String(page));
  p.set("sort_season", "desc");
  p.set(
    "fields",
    "id,title,media_text,season_name,episodes_count,watchers_count,images"
  );
  return `${API_BASE}/me/works?${p}`;
}

async function getJson(url) {
  let res;
  try {
    res = await fetch(url);
  } catch {
    throw new Error("Annict につながりませんでした。通信環境を確認してください。");
  }
  if (res.status === 401) throw new Error("アクセストークンが正しくないようです。「せってい」で確認してください。");
  if (!res.ok) throw new Error(`Annict からエラーが返りました（${res.status}）。`);
  return res.json();
}

export async function searchWorks(params) {
  const data = await getJson(buildWorksUrl(params));
  return {
    works: (data.works || []).map(normalizeWork),
    total: data.total_count || 0,
    nextPage: data.next_page || null,
  };
}

// Annict で「見た」にしている作品をすべて取得する
export async function fetchMyWatched(token, onProgress) {
  const all = [];
  let page = 1;
  for (let i = 0; i < 100 && page; i++) {
    const data = await getJson(buildMyWorksUrl({ token, page }));
    all.push(...(data.works || []).map(normalizeWork));
    if (onProgress) onProgress(all.length, data.total_count || all.length);
    page = data.next_page || null;
  }
  return all;
}

// ---- 記録データ ----
// data = { entries: { [id]: entry }, ranking: [id, ...] }
// entry = 作品情報 + { rating: 0〜5, memo, addedAt }

export function emptyData() {
  return { version: 1, entries: {}, ranking: [] };
}

export function sanitizeData(raw) {
  const d = emptyData();
  if (!raw || typeof raw !== "object" || !raw.entries || typeof raw.entries !== "object") return d;
  for (const [id, e] of Object.entries(raw.entries)) {
    if (!e || typeof e !== "object" || typeof e.title !== "string") continue;
    d.entries[id] = {
      id,
      annictId: e.annictId ?? null,
      title: e.title,
      season: parseSeason(e.season) ? e.season : null,
      media: typeof e.media === "string" ? e.media : "",
      episodes: Number(e.episodes) || 0,
      watchers: Number(e.watchers) || 0,
      image: typeof e.image === "string" ? e.image : "",
      rating: clampRating(e.rating),
      memo: typeof e.memo === "string" ? e.memo : "",
      addedAt: Number(e.addedAt) || 0,
    };
  }
  const seen = new Set();
  for (const id of Array.isArray(raw.ranking) ? raw.ranking : []) {
    const k = String(id);
    if (d.entries[k] && !seen.has(k)) {
      seen.add(k);
      d.ranking.push(k);
    }
  }
  return d;
}

function clampRating(r) {
  const n = Math.round(Number(r) || 0);
  return Math.max(0, Math.min(5, n));
}

export function addEntry(data, work, now = Date.now()) {
  if (data.entries[work.id]) return data;
  return {
    ...data,
    entries: { ...data.entries, [work.id]: { ...work, rating: 0, memo: "", addedAt: now } },
  };
}

// 取り込み：まだ無い作品だけ追加。既存の評価・メモは触らない。
export function mergeWorks(data, works, now = Date.now()) {
  let next = data;
  let added = 0;
  for (const w of works) {
    if (!next.entries[w.id]) {
      next = addEntry(next, w, now);
      added++;
    }
  }
  return { data: next, added };
}

export function updateEntry(data, id, patch) {
  const e = data.entries[id];
  if (!e) return data;
  const p = { ...patch };
  if ("rating" in p) p.rating = clampRating(p.rating);
  return { ...data, entries: { ...data.entries, [id]: { ...e, ...p } } };
}

export function removeEntry(data, id) {
  const entries = { ...data.entries };
  delete entries[id];
  return { ...data, entries, ranking: data.ranking.filter((x) => x !== id) };
}

// 順位：1 始まり。null なら順位なし
export function rankOf(data, id) {
  const i = data.ranking.indexOf(id);
  return i < 0 ? null : i + 1;
}

// 作品を pos 位（1 始まり）に置く。pos が null なら順位から外す。範囲外は端に寄せる。
export function setRank(data, id, pos) {
  const rest = data.ranking.filter((x) => x !== id);
  if (pos == null || !data.entries[id]) return { ...data, ranking: rest };
  const i = Math.max(0, Math.min(rest.length, Math.round(pos) - 1));
  rest.splice(i, 0, id);
  return { ...data, ranking: rest };
}

export function moveRank(data, id, delta) {
  const r = rankOf(data, id);
  if (r == null) return data;
  return setRank(data, id, r + delta);
}

// 同じ時期の中の並び順：順位あり（高い順）→ 評価 → タイトル
export function compareEntries(data) {
  const pos = new Map(data.ranking.map((id, i) => [id, i]));
  return (a, b) => {
    const pa = pos.has(a.id) ? pos.get(a.id) : Infinity;
    const pb = pos.has(b.id) ? pos.get(b.id) : Infinity;
    if (pa !== pb) return pa - pb;
    if (a.rating !== b.rating) return b.rating - a.rating;
    return a.title.localeCompare(b.title, "ja");
  };
}

// 年 → クール の順にまとめる。新しい年が先、年の中は冬→秋。時期不明は最後。
export function groupByYearSeason(data, { year = null } = {}) {
  const cmp = compareEntries(data);
  const years = new Map();
  const unknown = [];
  for (const e of Object.values(data.entries)) {
    const s = parseSeason(e.season);
    if (!s) {
      if (year == null) unknown.push(e);
      continue;
    }
    if (year != null && s.year !== year) continue;
    if (!years.has(s.year)) years.set(s.year, { winter: [], spring: [], summer: [], autumn: [] });
    years.get(s.year)[s.season].push(e);
  }
  const groups = [...years.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([y, bySeason]) => ({
      year: y,
      count: SEASONS.reduce((n, k) => n + bySeason[k].length, 0),
      seasons: SEASONS.filter((k) => bySeason[k].length).map((k) => ({
        season: k,
        items: bySeason[k].sort(cmp),
      })),
    }));
  if (unknown.length) groups.push({ year: null, count: unknown.length, seasons: [{ season: null, items: unknown.sort(cmp) }] });
  return groups;
}

export function stats(data) {
  const list = Object.values(data.entries);
  const rated = list.filter((e) => e.rating > 0);
  const avg = rated.length ? rated.reduce((n, e) => n + e.rating, 0) / rated.length : 0;
  const perYear = {};
  for (const e of list) {
    const s = parseSeason(e.season);
    if (s) perYear[s.year] = (perYear[s.year] || 0) + 1;
  }
  return { total: list.length, rated: rated.length, avg, perYear };
}
