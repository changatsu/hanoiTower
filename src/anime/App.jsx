import { useEffect, useMemo, useRef, useState } from "react";
import {
  FIRST_YEAR,
  SEASONS,
  SEASON_LABEL,
  addEntry,
  currentSeason,
  emptyData,
  fetchMyWatched,
  groupByYearSeason,
  mergeWorks,
  moveRank,
  rankOf,
  removeEntry,
  sanitizeData,
  searchWorks,
  seasonText,
  setRank,
  stats,
  updateEntry,
  yearsFrom,
} from "./annict.js";

const DATA_KEY = "anime-log:data";
const TOKEN_KEY = "anime-log:token";

function load(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : v;
  } catch {
    return fallback;
  }
}
function save(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 保存できない環境（プライベートモードなど）では何もしない */
  }
}

function loadData() {
  try {
    return sanitizeData(JSON.parse(load(DATA_KEY, "null")));
  } catch {
    return emptyData();
  }
}

const TABS = [
  { id: "log", label: "きろく", icon: "📚" },
  { id: "search", label: "さがす", icon: "🔍" },
  { id: "rank", label: "ランキング", icon: "🏆" },
  { id: "settings", label: "せってい", icon: "⚙️" },
];

export default function App() {
  const [data, setData] = useState(loadData);
  const [token, setToken] = useState(() => load(TOKEN_KEY, ""));
  const [tab, setTab] = useState(() => (load(TOKEN_KEY, "") ? "log" : "settings"));
  const [openId, setOpenId] = useState(null);

  useEffect(() => save(DATA_KEY, JSON.stringify(data)), [data]);

  const saveToken = (t) => {
    setToken(t);
    save(TOKEN_KEY, t);
  };

  const opened = openId ? data.entries[openId] : null;

  return (
    <div className="al-app">
      <header className="al-header">
        <h1>アニメのきろく</h1>
        <span className="al-sub">{FIRST_YEAR}年〜いま</span>
      </header>

      <main className="al-main">
        {tab === "log" && <LogView data={data} onOpen={setOpenId} goSearch={() => setTab("search")} />}
        {tab === "search" && (
          <SearchView
            token={token}
            data={data}
            setData={setData}
            onOpen={setOpenId}
            goSettings={() => setTab("settings")}
          />
        )}
        {tab === "rank" && <RankView data={data} setData={setData} onOpen={setOpenId} />}
        {tab === "settings" && <SettingsView token={token} saveToken={saveToken} data={data} setData={setData} />}
      </main>

      <nav className="al-tabs">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? "on" : ""} onClick={() => setTab(t.id)}>
            <span className="al-tab-icon">{t.icon}</span>
            {t.label}
          </button>
        ))}
      </nav>

      {opened && <Detail entry={opened} data={data} setData={setData} onClose={() => setOpenId(null)} />}
    </div>
  );
}

// ---------- 共通部品 ----------

function Cover({ src, title, className = "" }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);
  if (!src || broken) {
    return (
      <div className={`al-cover al-cover-empty ${className}`} aria-hidden="true">
        {title.slice(0, 1)}
      </div>
    );
  }
  return (
    <img
      className={`al-cover ${className}`}
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
    />
  );
}

function Stars({ value, onChange, size = "md" }) {
  return (
    <span className={`al-stars al-stars-${size}`} role={onChange ? "radiogroup" : undefined} aria-label={`評価 ${value} / 5`}>
      {[1, 2, 3, 4, 5].map((n) =>
        onChange ? (
          <button
            key={n}
            type="button"
            className={n <= value ? "on" : ""}
            aria-label={`${n}`}
            onClick={() => onChange(n === value ? 0 : n)}
          >
            ★
          </button>
        ) : (
          <span key={n} className={n <= value ? "on" : ""}>
            ★
          </span>
        )
      )}
    </span>
  );
}

function YearSelect({ value, onChange, allLabel = "すべての年" }) {
  return (
    <select value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">{allLabel}</option>
      {yearsFrom().map((y) => (
        <option key={y} value={y}>
          {y}年
        </option>
      ))}
    </select>
  );
}

function Card({ entry, rank, onOpen }) {
  return (
    <button className="al-card" onClick={() => onOpen(entry.id)}>
      <Cover src={entry.image} title={entry.title} />
      {rank && <span className="al-rank-badge">{rank}位</span>}
      <span className="al-card-title">{entry.title}</span>
      {entry.rating > 0 && <Stars value={entry.rating} size="sm" />}
      {entry.memo && <span className="al-card-memo">📝</span>}
    </button>
  );
}

// ---------- きろく ----------

function LogView({ data, onOpen, goSearch }) {
  const [year, setYear] = useState(null);
  const groups = useMemo(() => groupByYearSeason(data, { year }), [data, year]);
  const st = useMemo(() => stats(data), [data]);

  if (st.total === 0) {
    return (
      <div className="al-empty">
        <p>まだ記録がありません。</p>
        <p>「さがす」で作品を探して「見た」を押すか、「せってい」から Annict の視聴記録を取り込めます。</p>
        <button className="al-btn" onClick={goSearch}>
          作品をさがす
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="al-summary">
        <div>
          <b>{st.total}</b>本
        </div>
        <div>
          平均 <b>{st.avg ? st.avg.toFixed(1) : "–"}</b>
          <span className="al-star-inline">★</span>
        </div>
        <YearSelect value={year} onChange={setYear} />
      </div>

      {year == null && <YearBars perYear={st.perYear} onPick={setYear} />}

      {groups.length === 0 && <p className="al-note">この年の記録はまだありません。</p>}

      {groups.map((g) => (
        <section key={g.year ?? "unknown"} className="al-year">
          <h2>
            {g.year ? `${g.year}年` : "時期不明"}
            <span className="al-count">{g.count}本</span>
          </h2>
          {g.seasons.map((s) => (
            <div key={s.season ?? "x"} className="al-season">
              {s.season && <h3 className={`al-season-${s.season}`}>{SEASON_LABEL[s.season]}</h3>}
              <div className="al-grid">
                {s.items.map((e) => (
                  <Card key={e.id} entry={e} rank={rankOf(data, e.id)} onOpen={onOpen} />
                ))}
              </div>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

function YearBars({ perYear, onPick }) {
  const years = yearsFrom();
  const max = Math.max(1, ...years.map((y) => perYear[y] || 0));
  return (
    <div className="al-bars" aria-label="年ごとの本数">
      {[...years].reverse().map((y) => {
        const n = perYear[y] || 0;
        return (
          <button key={y} className="al-bar" onClick={() => n && onPick(y)} title={`${y}年 ${n}本`} disabled={!n}>
            <span className="al-bar-fill" style={{ height: `${(n / max) * 100}%` }} />
            <span className="al-bar-label">{String(y).slice(2)}</span>
          </button>
        );
      })}
    </div>
  );
}

// ---------- さがす ----------

function SearchView({ token, data, setData, onOpen, goSettings }) {
  const cur = currentSeason();
  const [title, setTitle] = useState("");
  const [year, setYear] = useState(cur.year);
  const [season, setSeason] = useState(cur.season);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const query = useRef(null);

  if (!token) {
    return (
      <div className="al-empty">
        <p>作品をさがすには Annict のアクセストークンが必要です。</p>
        <button className="al-btn" onClick={goSettings}>
          トークンを設定する
        </button>
      </div>
    );
  }

  const run = async (page = 1) => {
    const q = page === 1 ? { token, title, year, season } : query.current;
    if (!q.title.trim() && !q.year) {
      setError("タイトルか年を指定してください。");
      return;
    }
    query.current = q;
    setLoading(true);
    setError("");
    try {
      const r = await searchWorks({ ...q, season: q.year ? q.season : "", page });
      setResult((prev) =>
        page === 1 ? { ...r, page } : { ...r, page, works: [...prev.works, ...r.works] }
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <form
        className="al-search"
        onSubmit={(e) => {
          e.preventDefault();
          run(1);
        }}
      >
        <input
          type="search"
          placeholder="タイトル（空なら時期で一覧）"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <div className="al-row">
          <YearSelect value={year} onChange={setYear} allLabel="年を問わない" />
          <select value={season} onChange={(e) => setSeason(e.target.value)} disabled={!year}>
            <option value="">通年</option>
            {SEASONS.map((s) => (
              <option key={s} value={s}>
                {SEASON_LABEL[s]}
              </option>
            ))}
          </select>
          <button className="al-btn" type="submit" disabled={loading}>
            検索
          </button>
        </div>
      </form>

      {error && <p className="al-error">{error}</p>}

      {result && (
        <>
          <p className="al-note">{result.total}件（見た人の多い順）</p>
          <ul className="al-results">
            {result.works.map((w) => {
              const have = !!data.entries[w.id];
              return (
                <li key={w.id}>
                  <Cover src={w.image} title={w.title} className="al-cover-sm" />
                  <div className="al-result-body">
                    <span className="al-result-title">{w.title}</span>
                    <span className="al-result-meta">
                      {seasonText(w.season)}
                      {w.media && ` ・ ${w.media}`}
                      {w.episodes > 0 && ` ・ ${w.episodes}話`}
                    </span>
                  </div>
                  {have ? (
                    <button className="al-btn al-btn-done" onClick={() => onOpen(w.id)}>
                      見た ✓
                    </button>
                  ) : (
                    <button className="al-btn al-btn-ghost" onClick={() => setData((d) => addEntry(d, w))}>
                      ＋見た
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {result.nextPage && (
            <button className="al-btn al-btn-wide" disabled={loading} onClick={() => run(result.page + 1)}>
              もっと見る
            </button>
          )}
        </>
      )}
      {loading && <p className="al-note">読み込み中…</p>}
    </div>
  );
}

// ---------- ランキング ----------

function RankView({ data, setData, onOpen }) {
  const [year, setYear] = useState(null);
  const inYear = (e) => year == null || (e.season && e.season.startsWith(`${year}-`));
  const ranked = data.ranking.map((id) => data.entries[id]).filter(inYear);
  const unranked = Object.values(data.entries)
    .filter((e) => !data.ranking.includes(e.id) && inYear(e))
    .sort((a, b) => b.rating - a.rating || a.title.localeCompare(b.title, "ja"));

  return (
    <div>
      <div className="al-summary">
        <div>
          マイ順位 <b>{data.ranking.length}</b>本
        </div>
        <YearSelect value={year} onChange={setYear} allLabel="全期間" />
      </div>
      {year != null && <p className="al-note">全期間の順位のうち、{year}年の作品だけを並べています。</p>}

      {ranked.length === 0 && <p className="al-note">まだ順位がありません。下の作品の「＋順位」で追加できます。</p>}
      <ol className="al-ranklist">
        {ranked.map((e, i) => {
          const r = rankOf(data, e.id);
          return (
            <li key={e.id}>
              <span className="al-rank-no">{year == null ? r : i + 1}</span>
              <button className="al-rank-main" onClick={() => onOpen(e.id)}>
                <Cover src={e.image} title={e.title} className="al-cover-xs" />
                <span className="al-rank-text">
                  <span className="al-result-title">{e.title}</span>
                  <span className="al-result-meta">
                    {seasonText(e.season)}
                    {year != null && ` ・ 全期間${r}位`}
                  </span>
                </span>
              </button>
              <span className="al-rank-ctrl">
                <button aria-label="上へ" disabled={r === 1} onClick={() => setData((d) => moveRank(d, e.id, -1))}>
                  ▲
                </button>
                <button
                  aria-label="下へ"
                  disabled={r === data.ranking.length}
                  onClick={() => setData((d) => moveRank(d, e.id, 1))}
                >
                  ▼
                </button>
              </span>
            </li>
          );
        })}
      </ol>

      {unranked.length > 0 && (
        <>
          <h2 className="al-h2">順位なし（評価の高い順）</h2>
          <ul className="al-results">
            {unranked.map((e) => (
              <li key={e.id}>
                <Cover src={e.image} title={e.title} className="al-cover-xs" />
                <button className="al-result-body al-linklike" onClick={() => onOpen(e.id)}>
                  <span className="al-result-title">{e.title}</span>
                  <span className="al-result-meta">
                    {seasonText(e.season)} {e.rating > 0 && "★".repeat(e.rating)}
                  </span>
                </button>
                <button
                  className="al-btn al-btn-ghost"
                  onClick={() => setData((d) => setRank(d, e.id, d.ranking.length + 1))}
                >
                  ＋順位
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

// ---------- 作品の詳細 ----------

function Detail({ entry, data, setData, onClose }) {
  const [memo, setMemo] = useState(entry.memo);
  const r = rankOf(data, entry.id);
  const [rankInput, setRankInput] = useState(r ?? "");
  useEffect(() => setRankInput(r ?? ""), [r]);

  const commitMemo = () => {
    if (memo !== entry.memo) setData((d) => updateEntry(d, entry.id, { memo }));
  };
  const close = () => {
    commitMemo();
    onClose();
  };

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="al-modal-bg" onClick={close}>
      <div className="al-modal" role="dialog" aria-label={entry.title} onClick={(e) => e.stopPropagation()}>
        <button className="al-close" aria-label="閉じる" onClick={close}>
          ×
        </button>
        <div className="al-detail-head">
          <Cover src={entry.image} title={entry.title} className="al-cover-lg" />
          <div>
            <h2>{entry.title}</h2>
            <p className="al-result-meta">
              {seasonText(entry.season)}
              {entry.media && ` ・ ${entry.media}`}
              {entry.episodes > 0 && ` ・ ${entry.episodes}話`}
            </p>
            {entry.annictId && (
              <a className="al-link" href={`https://annict.com/works/${entry.annictId}`} target="_blank" rel="noreferrer">
                Annict で見る ↗
              </a>
            )}
          </div>
        </div>

        <label className="al-field">
          <span>評価</span>
          <Stars value={entry.rating} onChange={(v) => setData((d) => updateEntry(d, entry.id, { rating: v }))} size="lg" />
        </label>

        <div className="al-field">
          <span>マイ順位</span>
          <div className="al-row">
            <input
              type="number"
              min="1"
              inputMode="numeric"
              placeholder="なし"
              value={rankInput}
              onChange={(e) => setRankInput(e.target.value)}
              onBlur={() => {
                const n = parseInt(rankInput, 10);
                setData((d) => setRank(d, entry.id, n > 0 ? n : null));
              }}
            />
            <span className="al-note">位 / {data.ranking.length + (r ? 0 : 1)}本中</span>
            {r && (
              <button className="al-btn al-btn-ghost" onClick={() => setData((d) => setRank(d, entry.id, null))}>
                順位から外す
              </button>
            )}
          </div>
        </div>

        <label className="al-field">
          <span>メモ</span>
          <textarea
            rows={5}
            value={memo}
            placeholder="感想、好きな話数、だれと見たか など"
            onChange={(e) => setMemo(e.target.value)}
            onBlur={commitMemo}
          />
        </label>

        <button
          className="al-btn al-btn-danger"
          onClick={() => {
            if (window.confirm(`「${entry.title}」の記録を消しますか？`)) {
              setData((d) => removeEntry(d, entry.id));
              onClose();
            }
          }}
        >
          記録を消す
        </button>
      </div>
    </div>
  );
}

// ---------- せってい ----------

function SettingsView({ token, saveToken, data, setData }) {
  const [input, setInput] = useState(token);
  const [show, setShow] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  const importAnnict = async (fromYear) => {
    setBusy(true);
    setMsg("Annict から取得中…");
    try {
      const works = await fetchMyWatched(token, (n, total) => setMsg(`Annict から取得中… ${n} / ${total}`));
      const target = works.filter((w) => {
        const y = w.season ? Number(w.season.slice(0, 4)) : null;
        return fromYear == null || y == null || y >= fromYear;
      });
      const added = target.filter((w) => !data.entries[w.id]).length;
      setData((d) => mergeWorks(d, target).data);
      setMsg(`取り込み完了：Annict の「見た」${target.length}本のうち、新しく ${added}本を追加しました。`);
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  };

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `anime-log-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const importJson = async (file) => {
    try {
      const d = sanitizeData(JSON.parse(await file.text()));
      const n = Object.keys(d.entries).length;
      if (!n) throw new Error();
      if (window.confirm(`${n}本の記録で、いまの記録を置き換えますか？`)) {
        setData(d);
        setMsg(`${n}本の記録を読み込みました。`);
      }
    } catch {
      setMsg("ファイルを読み込めませんでした。このサイトで書き出した JSON を選んでください。");
    }
  };

  return (
    <div className="al-settings">
      <section>
        <h2 className="al-h2">Annict アクセストークン</h2>
        <p className="al-note">
          <a className="al-link" href="https://annict.com/settings/apps" target="_blank" rel="noreferrer">
            Annict の「アプリ」設定 ↗
          </a>
          の「個人用アクセストークン」で、スコープ「読み込み専用」のトークンを作って貼り付けてください。トークンはこの端末のブラウザにだけ保存されます。
        </p>
        <div className="al-row">
          <input
            type={show ? "text" : "password"}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="トークンを貼り付け"
            autoComplete="off"
            spellCheck="false"
          />
          <button className="al-btn al-btn-ghost" onClick={() => setShow(!show)}>
            {show ? "隠す" : "表示"}
          </button>
        </div>
        <div className="al-row">
          <button
            className="al-btn"
            onClick={() => {
              saveToken(input.trim());
              setMsg(input.trim() ? "トークンを保存しました。" : "トークンを消しました。");
            }}
          >
            保存
          </button>
        </div>
      </section>

      <section>
        <h2 className="al-h2">Annict の視聴記録を取り込む</h2>
        <p className="al-note">Annict で「見た」にしている作品を追加します。すでにある作品の評価やメモはそのままです。</p>
        <div className="al-row">
          <button className="al-btn" disabled={!token || busy} onClick={() => importAnnict(FIRST_YEAR)}>
            {FIRST_YEAR}年以降を取り込む
          </button>
          <button className="al-btn al-btn-ghost" disabled={!token || busy} onClick={() => importAnnict(null)}>
            すべて取り込む
          </button>
        </div>
      </section>

      {msg && <p className="al-msg">{msg}</p>}

      <section>
        <h2 className="al-h2">バックアップ</h2>
        <p className="al-note">
          記録はこのブラウザに保存されています。機種変更や別の端末で使うときは、書き出したファイルを読み込んでください。
        </p>
        <div className="al-row">
          <button className="al-btn" onClick={exportJson}>
            書き出す（JSON）
          </button>
          <button className="al-btn al-btn-ghost" onClick={() => fileRef.current.click()}>
            読み込む
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              if (e.target.files[0]) importJson(e.target.files[0]);
              e.target.value = "";
            }}
          />
        </div>
      </section>
    </div>
  );
}
