// おみやげの画像 URL を集めて src/omiyage/images.json に書く（GitHub Actions で動かす）
// 1. Wikipedia（日本語版）の記事のメイン画像。作者とライセンスも記録する
// 2. 見つからなければ楽天市場の商品検索 API（環境変数 RAKUTEN_APP_ID があるときだけ）
// 使い方: node scripts/fetch-omiyage-images.mjs [--refresh]
//   すでに images.json にある品は飛ばす。--refresh で全部取り直す。
import { readFile, writeFile } from "node:fs/promises";
import { PREFS } from "../src/omiyage/data.js";

const OUT = new URL("../src/omiyage/images.json", import.meta.url);
const UA = "omiyage-tier-image-fetch/1.0";
const RAKUTEN_APP_ID = process.env.RAKUTEN_APP_ID || "";
const RAKUTEN_ACCESS_KEY = process.env.RAKUTEN_ACCESS_KEY || "";
const refresh = process.argv.includes("--refresh");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJSON(url, headers = {}) {
  const res = await fetch(url, { headers: { "User-Agent": UA, ...headers } });
  if (!res.ok) throw new Error(`${res.status} ${url.replace(/applicationId=[^&]+|accessKey=[^&]+/g, "***")}`);
  return res.json();
}

const stripTags = (s) => (s || "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

/** Wikipedia の記事名の候補：そのまま、かっこを外したもの、空白を外したもの */
function wikiTitles(item) {
  const t = [item.wiki, item.name, item.name.replace(/（.*?）/g, ""), item.name.replace(/\s+/g, "")];
  return [...new Set(t.filter(Boolean))];
}

async function fromWikipedia(item) {
  for (const title of wikiTitles(item)) {
    const q = new URLSearchParams({
      action: "query",
      format: "json",
      formatversion: "2",
      redirects: "1",
      prop: "pageimages|pageprops",
      piprop: "thumbnail|name",
      pithumbsize: "320",
      ppprop: "disambiguation",
      titles: title,
    });
    const data = await getJSON(`https://ja.wikipedia.org/w/api.php?${q}`);
    const page = data.query?.pages?.[0];
    await sleep(200);
    if (!page || page.missing || page.pageprops?.disambiguation !== undefined) continue;
    if (!page.thumbnail?.source || !page.pageimage) continue;
    // 画像の作者とライセンス
    const iq = new URLSearchParams({
      action: "query",
      format: "json",
      formatversion: "2",
      prop: "imageinfo",
      iiprop: "extmetadata|url",
      titles: `File:${page.pageimage}`,
    });
    const info = (await getJSON(`https://ja.wikipedia.org/w/api.php?${iq}`)).query?.pages?.[0]?.imageinfo?.[0];
    await sleep(200);
    const meta = info?.extmetadata || {};
    const license = stripTags(meta.LicenseShortName?.value);
    // 自由なライセンスと分かる画像だけ使う（日本語版だけにある非自由画像は使わない）
    if (!license || /fair use|non-free/i.test(license)) continue;
    return {
      url: page.thumbnail.source,
      source: "wikipedia",
      link: info.descriptionurl || `https://ja.wikipedia.org/wiki/${encodeURIComponent(page.title)}`,
      credit: [stripTags(meta.Artist?.value), license].filter(Boolean).join(" / "),
      title: page.title,
    };
  }
  return null;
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

const current = refresh ? {} : JSON.parse(await readFile(OUT, "utf8").catch(() => "{}"));
const out = { ...current };
let wiki = 0;
let rakuten = 0;
let none = 0;
let rakutenError = null;
for (const pref of PREFS) {
  for (const item of pref.items) {
    if (out[item.id]) continue;
    let hit = null;
    try {
      hit = await fromWikipedia(item);
    } catch (e) {
      console.warn(`wikipedia ${item.name}: ${e.message}`);
    }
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
const sorted = Object.fromEntries(
  Object.entries(out).sort(([a], [b]) => {
    const [ap, ar] = a.split("-").map(Number);
    const [bp, br] = b.split("-").map(Number);
    return ap - bp || ar - br;
  })
);
await writeFile(OUT, JSON.stringify(sorted, null, 2) + "\n");
console.log(`新しく wikipedia ${wiki} / 楽天 ${rakuten} / なし ${none}（合計 ${Object.keys(sorted).length} 品に画像）`);
if (!RAKUTEN_APP_ID) console.log("RAKUTEN_APP_ID がないので楽天は使っていません");
