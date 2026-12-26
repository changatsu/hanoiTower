// おみやげの画像 URL を集めて src/omiyage/images.json に書く（GitHub Actions で動かす）
// 1. Wikipedia（日本語版）の記事のメイン画像。作者とライセンスも記録する
// 2. 見つからなければ楽天市場の商品検索 API（環境変数 RAKUTEN_APP_ID があるときだけ）
// 使い方: node scripts/fetch-omiyage-images.mjs [--refresh]
//   すでに images.json にある品は飛ばす。--refresh で全部取り直す。
import { mkdir, readFile, writeFile, readdir, unlink, access } from "node:fs/promises";
import { ITEMS } from "../src/omiyage/data.js";

const ALL = Object.values(ITEMS);

const OUT = new URL("../src/omiyage/images.json", import.meta.url);
// Wikipedia の画像はサイトの中に保存する（自由なライセンスなので出典つきで再配布できる）。
// 楽天の画像はお店のものなので保存せず、楽天の URL をそのまま表示する。
const IMG_DIR = new URL("../public/omiyage/img/", import.meta.url);
const UA = "omiyage-tier-image-fetch/1.0 (GitHub Actions; batch of under 20 requests)";
const RAKUTEN_APP_ID = process.env.RAKUTEN_APP_ID || "";
const RAKUTEN_ACCESS_KEY = process.env.RAKUTEN_ACCESS_KEY || "";
const refresh = process.argv.includes("--refresh");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJSON(url, headers = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { "User-Agent": UA, ...headers } });
    if (res.status === 429 && attempt < 5) {
      await sleep(5000 * 2 ** attempt); // 混んでいたら待って取り直す
      continue;
    }
    if (!res.ok) throw new Error(`${res.status} ${url.replace(/applicationId=[^&]+|accessKey=[^&]+/g, "***").slice(0, 120)}`);
    return res.json();
  }
}

const stripTags = (s) => (s || "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

/** 作者名をみじかく整える */
function cleanArtist(s) {
  let a = stripTags(s);
  const guess = a.match(/提供されていませんが、(.+?)だと推定されます/);
  if (guess) a = guess[1];
  if (/\{\{|\}\}/.test(a)) return "";
  return a.length > 40 ? a.slice(0, 39) + "…" : a;
}

/** Wikipedia の記事名の候補：そのまま、かっこを外したもの、空白を外したもの */
function wikiTitles(item) {
  if (item.noWiki) return [];
  if (item.wiki) return [item.wiki];
  // かっこつきの名前（「かげろう（福菱）」など）はかっこを外すと別の記事に当たるので、そのままだけ試す
  if (/（/.test(item.name)) return [item.name];
  return [...new Set([item.name, item.name.replace(/\s+/g, "")])];
}

const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

/** Wikipedia：記事名をまとめて（50 件ずつ）問い合わせ、記事名 → 画像の対応を作る */
async function wikipediaLookup(items) {
  const wanted = [...new Set(items.flatMap(wikiTitles))];
  const pageOf = new Map(); // 問い合わせた名前 → ページ
  for (const titles of chunk(wanted, 50)) {
    const q = new URLSearchParams({
      action: "query",
      format: "json",
      formatversion: "2",
      redirects: "1",
      prop: "pageimages|pageprops",
      piprop: "thumbnail|name",
      pithumbsize: "250",
      pilimit: "50",
      ppprop: "disambiguation",
      titles: titles.join("|"),
    });
    const data = await getJSON(`https://ja.wikipedia.org/w/api.php?${q}`);
    const rename = new Map();
    for (const n of data.query?.normalized || []) rename.set(n.from, n.to);
    for (const r of data.query?.redirects || []) rename.set(r.from, r.to);
    const byTitle = new Map((data.query?.pages || []).map((pg) => [pg.title, pg]));
    for (const t of titles) {
      let x = t;
      for (let i = 0; i < 3 && rename.has(x); i++) x = rename.get(x);
      const pg = byTitle.get(x);
      if (pg && !pg.missing && pg.pageprops?.disambiguation === undefined && pg.thumbnail?.source && pg.pageimage) {
        pageOf.set(t, pg);
      }
    }
    await sleep(1000);
  }
  // 画像の作者とライセンスもまとめて
  const files = [...new Set([...pageOf.values()].map((pg) => `File:${pg.pageimage}`))];
  const infoOf = new Map();
  for (const titles of chunk(files, 50)) {
    const q = new URLSearchParams({
      action: "query",
      format: "json",
      formatversion: "2",
      prop: "imageinfo",
      iiprop: "extmetadata|url",
      titles: titles.join("|"),
    });
    const data = await getJSON(`https://ja.wikipedia.org/w/api.php?${q}`);
    const rename = new Map((data.query?.normalized || []).map((n) => [n.to, n.from]));
    for (const pg of data.query?.pages || []) {
      const info = pg.imageinfo?.[0];
      if (info) infoOf.set(rename.get(pg.title) || pg.title, info);
    }
    await sleep(1000);
  }
  return (item) => {
    for (const title of wikiTitles(item)) {
      const pg = pageOf.get(title);
      if (!pg) continue;
      const info = infoOf.get(`File:${pg.pageimage}`);
      const meta = info?.extmetadata || {};
      const license = stripTags(meta.LicenseShortName?.value);
      // 自由なライセンスと分かる画像だけ使う（日本語版だけにある非自由画像は使わない）
      if (!license || /fair use|non-free/i.test(license)) continue;
      return {
        url: pg.thumbnail.source,
        source: "wikipedia",
        link: info.descriptionurl || `https://ja.wikipedia.org/wiki/${encodeURIComponent(pg.title)}`,
        credit: [cleanArtist(meta.Artist?.value), license].filter(Boolean).join(" / "),
        title: pg.title,
      };
    }
    return null;
  };
}

async function fromRakuten(item) {
  if (!RAKUTEN_APP_ID) return null;
  const q = new URLSearchParams({
    applicationId: RAKUTEN_APP_ID,
    format: "json",
    formatVersion: "2",
    keyword: `${item.name.replace(/（.*?）/g, "")} ${item.pref}`,
    hits: "3",
    imageFlag: "1",
    availability: "1",
    sort: "standard",
  });
  if (RAKUTEN_ACCESS_KEY) q.set("accessKey", RAKUTEN_ACCESS_KEY);
  const base = RAKUTEN_ACCESS_KEY
    ? "https://openapi.rakuten.co.jp/ichibams/api/IchibaItem/Search/20220601"
    : "https://app.rakuten.co.jp/services/api/IchibaItem/Search/20220601";
  const data = await getJSON(`${base}?${q}`, { Referer: "https://changatsu.github.io/" });
  await sleep(1100); // 1 秒に 1 回まで
  const it = data.Items?.find((x) => (x.Item || x).mediumImageUrls?.length);
  if (!it) return null;
  const v = it.Item || it;
  const img = v.mediumImageUrls[0];
  const url = (typeof img === "string" ? img : img.imageUrl).replace(/\?_ex=\d+x\d+/, "?_ex=300x300");
  return { url, source: "rakuten", link: v.itemUrl, credit: v.shopName || "" };
}

const previous = JSON.parse(await readFile(OUT, "utf8").catch(() => "{}"));
const current = refresh ? {} : previous;
const out = { ...current };
// あとから NO_WIKI にした品の Wikipedia 画像は捨てる
for (const it of ALL) {
  if (it.noWiki && out[it.id]?.source === "wikipedia") delete out[it.id];
}
let wiki = 0;
let rakuten = 0;
let none = 0;
let rakutenError = null;
const todo = ALL.filter((it) => !out[it.id]);
let fromWikipedia = () => null;
try {
  fromWikipedia = await wikipediaLookup(todo);
} catch (e) {
  console.warn(`wikipedia: ${e.message}`);
}
{
  for (const item of ALL) {
    if (out[item.id]) continue;
    let hit = null;
    hit = fromWikipedia(item);
    if (!hit && !rakutenError) {
      try {
        hit = await fromRakuten(item);
      } catch (e) {
        rakutenError = e.message;
        console.warn(`rakuten: ${e.message}（以降の楽天検索を止めます）`);
      }
    }
    if (hit) {
      out[item.id] = { name: item.name, ...hit };
      hit.source === "wikipedia" ? wiki++ : rakuten++;
    } else {
      none++;
    }
    console.log(`${item.id} ${item.name}: ${hit ? hit.source : "-"}`);
  }
}
// Wikipedia の画像を保存する（すでにあれば飛ばす）、使わなくなった画像は消す
await mkdir(IMG_DIR, { recursive: true });
const keep = new Set();
const savedAs = new Map(); // 同じ画像（お菓子版と共通の品など）は 1 つのファイルを使う
for (const [id, v] of Object.entries(out)) {
  if (v.source !== "wikipedia") {
    delete v.file;
    continue;
  }
  if (savedAs.has(v.url)) {
    v.file = savedAs.get(v.url);
    continue;
  }
  const ext = (v.url.match(/\.(jpe?g|png|gif|webp)(?:$|\?)/i)?.[1] || "jpg").toLowerCase().replace("jpeg", "jpg");
  const name = `${id}.${ext}`;
  const dest = new URL(name, IMG_DIR);
  // 保存ずみで画像の URL も変わっていなければ取り直さない（Wikimedia に何度も取りに行かない）
  const exists = await access(dest).then(() => true, () => false);
  if (!exists || previous[id]?.url !== v.url) {
    try {
      let res;
      for (let attempt = 0; attempt < 5; attempt++) {
        res = await fetch(v.url, { headers: { "User-Agent": UA } });
        if (res.status !== 429) break;
        await sleep(5000 * 2 ** attempt); // 混んでいたら待って取り直す
      }
      if (!res.ok) throw new Error(String(res.status));
      await writeFile(dest, Buffer.from(await res.arrayBuffer()));
      await sleep(1000);
    } catch (e) {
      console.warn(`画像の保存に失敗 ${id}: ${e.message}`);
      delete v.file;
      continue;
    }
  }
  v.file = `img/${name}`;
  savedAs.set(v.url, v.file);
  keep.add(name);
}
for (const f of await readdir(IMG_DIR)) if (!keep.has(f)) await unlink(new URL(f, IMG_DIR));

const sortKey = (id) => {
  const [, prefix, pref, rank] = id.match(/^([a-z]*)(\d+)-(\d+)$/);
  return [prefix, Number(pref), Number(rank)];
};
const sorted = Object.fromEntries(
  Object.entries(out).sort(([a], [b]) => {
    const [ap, an, ar] = sortKey(a);
    const [bp, bn, br] = sortKey(b);
    return ap.localeCompare(bp) || an - bn || ar - br;
  })
);
await writeFile(OUT, JSON.stringify(sorted, null, 2) + "\n");
console.log(`新しく wikipedia ${wiki} / 楽天 ${rakuten} / なし ${none}（合計 ${Object.keys(sorted).length} 品に画像）`);
if (!RAKUTEN_APP_ID) console.log("RAKUTEN_APP_ID がないので楽天は使っていません");
