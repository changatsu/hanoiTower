import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { compact, drawOne, drawStrokes, fromLocal, layoutName, PENS, penWidth, SIZES, toLocal, usedBoxes } from "./ink.js";

const STORE_KEY = "meimei:v1";

function loadStore() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s && Array.isArray(s.items)) return migrate(s);
  } catch {
    /* 読めなければ最初から */
  }
  return { surnames: [], activeSurname: null, items: [], vertical: true, pen: "brush", size: "mid", guide: "cross" };
}

// 姓が 1 つだけだったころの保存データを、姓を複数持てる形に直す
function migrate(s) {
  if (Array.isArray(s.surnames)) return s;
  const { surname, withSurname, ...rest } = s;
  const surnames = surname ? [{ id: "s1", ...surname }] : [];
  return { ...rest, surnames, activeSurname: surname && withSurname !== false ? "s1" : null };
}

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** 要素の大きさを追いかける。 */
function useSize(ref) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** 名前を枠いっぱいに描くキャンバス（一覧・見比べ用）。 */
function NameCanvas({ strokes, surname, vertical, pad = 0.12 }) {
  const wrap = useRef(null);
  const canvas = useRef(null);
  const { w, h } = useSize(wrap);
  useEffect(() => {
    const c = canvas.current;
    if (!c || !w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const ctx = c.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const { strokes: laid, along } = layoutName(strokes, surname, vertical);
    const boxW = vertical ? 1 : along;
    const boxH = vertical ? along : 1;
    const scale = Math.min(w / (boxW + pad * 2), h / (boxH + pad * 2));
    const ox = (w - boxW * scale) / 2;
    const oy = (h - boxH * scale) / 2;
    drawStrokes(ctx, laid, scale, ox, oy);
  }, [strokes, surname, vertical, w, h, pad]);
  return (
    <div className="name-canvas" ref={wrap}>
      <canvas ref={canvas} />
    </div>
  );
}

// 書くエリアの大きさ。cap は 1 マスの最大ピクセル数
const PAD_SIZES = {
  s: { label: "小", cap: 240 },
  m: { label: "中", cap: 420 },
  l: { label: "大", cap: 640, scroll: true },
};

/** PC やタブレットなど、横幅の広い画面かどうか。 */
function useWide() {
  const q = "(min-width: 700px)";
  const [wide, setWide] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

/** 手書きで書く画面。 */
function Writer({ title, initial, vertical, settings, onSettings, onSave, onCancel, onDelete, deleteLabel = "この候補を削除", memoPlaceholder = "メモ（由来など）", surnames }) {
  const [boxes, setBoxes] = useState(() => Math.max(2, initial ? usedBoxes(initial.strokes) : 2));
  const [strokes, setStrokes] = useState(() => (initial ? fromLocal(initial.strokes, vertical) : []));
  const [kana, setKana] = useState(initial?.kana || "");
  const [memo, setMemo] = useState(initial?.memo || "");
  const [confirmDel, setConfirmDel] = useState(false);
  // この候補につける姓："default" は一覧の「ふだんの姓」に合わせる、null は姓なし
  const [surnameId, setSurnameId] = useState(initial?.surnameId === undefined ? "default" : initial.surnameId);
  const area = useRef(null);
  const canvas = useRef(null);
  const drawing = useRef(null); // 書いている途中の線
  const penSeen = useRef(false); // ペンを使ったら指の入力は無視する（手のひらを置いても書けないように）
  const { w: aw, h: ah } = useSize(area);
  const { pen, size, guide } = settings;
  const wide = useWide();
  // 書くエリアの大きさ（PC など広い画面だけ選べる）。小は画面に収まる大きさ、大は画面からはみ出たらスクロール
  const padSize = wide ? settings.padSize || "s" : "s";

  // 1 マスの大きさ：画面に収まる範囲で大きく
  const cap = PAD_SIZES[padSize].cap;
  const fitH = PAD_SIZES[padSize].scroll ? Infinity : 1;
  const cell = Math.floor(
    vertical
      ? Math.min(((ah - 8) * fitH) / boxes, aw * 0.62, cap)
      : Math.min((aw - 8) / boxes, ah * 0.9 * fitH, cap)
  );
  const cw = vertical ? cell : cell * boxes;
  const ch = vertical ? cell * boxes : cell;

  const redraw = useCallback(() => {
    const c = canvas.current;
    if (!c || cell <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(cw * dpr);
    c.height = Math.round(ch * dpr);
    const ctx = c.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    drawStrokes(ctx, strokes, cell);
  }, [strokes, cell, cw, ch]);
  useEffect(redraw, [redraw]);

  const pos = (e) => {
    const r = canvas.current.getBoundingClientRect();
    return [(e.clientX - r.left) / cell, (e.clientY - r.top) / cell];
  };

  const addPoint = (e) => {
    const d = drawing.current;
    const [x, y] = pos(e);
    const last = d.pts[d.pts.length - 1];
    const t = e.timeStamp;
    let speed = 0;
    if (last) {
      const dist = Math.hypot(x - last[0], y - last[1]);
      if (dist < 0.004) return;
      speed = dist / Math.max(1, t - d.t);
    }
    d.speed = d.speed == null ? speed : d.speed * 0.6 + speed * 0.4;
    const wdt = penWidth(pen, size, e.pressure, e.pointerType, d.speed, last ? last[2] : null);
    d.pts.push([x, y, wdt]);
    d.t = t;
    const ctx = canvas.current.getContext("2d");
    ctx.fillStyle = ctx.strokeStyle = "#1b1b1b";
    ctx.lineCap = ctx.lineJoin = "round";
    drawOne(ctx, d.pts, cell, 0, 0, d.pts.length - 1);
  };

  const onDown = (e) => {
    if (e.pointerType === "pen") penSeen.current = true;
    else if (e.pointerType === "touch" && penSeen.current) return;
    if (drawing.current) return;
    e.preventDefault();
    canvas.current.setPointerCapture(e.pointerId);
    drawing.current = { id: e.pointerId, pts: [], t: e.timeStamp, speed: null };
    addPoint(e);
  };
  const onMove = (e) => {
    const d = drawing.current;
    if (!d || d.id !== e.pointerId) return;
    const list = e.nativeEvent.getCoalescedEvents ? e.nativeEvent.getCoalescedEvents() : [];
    if (list.length) for (const ev of list) addPoint(ev);
    else addPoint(e);
  };
  const onUp = (e) => {
    const d = drawing.current;
    if (!d || d.id !== e.pointerId) return;
    drawing.current = null;
    const pts = d.pts;
    // 筆ペンは書き終わりを少し細くして、とめ・はらいらしく
    if (PENS[pen].brush && pts.length > 3) {
      const n = Math.min(4, pts.length - 1);
      for (let i = 0; i < n; i++) pts[pts.length - 1 - i][2] *= 0.55 + (i / n) * 0.45;
    }
    setStrokes((s) => [...s, { pts }]);
  };

  const save = () => {
    const local = compact(toLocal(strokes, vertical, boxes));
    const v = { strokes: local, kana: kana.trim(), memo: memo.trim() };
    if (surnames) v.surnameId = surnameId;
    onSave(v);
  };

  const guides = [];
  for (let i = 0; i < boxes; i++) {
    const x = vertical ? 0 : i * cell;
    const y = vertical ? i * cell : 0;
    guides.push(<rect key={`b${i}`} x={x + 0.5} y={y + 0.5} width={cell - 1} height={cell - 1} className="g-box" />);
    if (guide === "cross") {
      guides.push(
        <line key={`h${i}`} x1={x} y1={y + cell / 2} x2={x + cell} y2={y + cell / 2} className="g-cross" />,
        <line key={`v${i}`} x1={x + cell / 2} y1={y} x2={x + cell / 2} y2={y + cell} className="g-cross" />
      );
    }
  }

  return (
    <div className={`writer ${padSize !== "s" ? "wide" : ""}`}>
      <div className="bar">
        <button className="ghost" onClick={onCancel}>もどる</button>
        <div className="bar-title">{title}</div>
        <button className="primary" onClick={save} disabled={!strokes.length}>保存</button>
      </div>

      <div className="tools">
        <div className="seg">
          {Object.entries(PENS).map(([k, p]) => (
            <button key={k} className={pen === k ? "on" : ""} onClick={() => onSettings({ pen: k })}>{p.label}</button>
          ))}
        </div>
        <div className="seg">
          {Object.keys(SIZES).map((k) => (
            <button key={k} className={size === k ? "on" : ""} onClick={() => onSettings({ size: k })} aria-label={k}>
              <span className="dot" style={{ width: 4 + SIZES[k] * 6, height: 4 + SIZES[k] * 6 }} />
            </button>
          ))}
        </div>
      </div>
      <div className="tools">
        <div className="seg">
          <span className="seg-label">文字数</span>
          <button onClick={() => setBoxes((b) => Math.max(1, b - 1))} disabled={boxes <= 1 || usedBoxesNow(strokes, vertical) >= boxes}>−</button>
          <span className="count">{boxes}</span>
          <button onClick={() => setBoxes((b) => Math.min(5, b + 1))} disabled={boxes >= 5}>＋</button>
        </div>
        <div className="seg">
          <button className={guide === "cross" ? "on" : ""} onClick={() => onSettings({ guide: "cross" })}>十字</button>
          <button className={guide === "box" ? "on" : ""} onClick={() => onSettings({ guide: "box" })}>枠だけ</button>
        </div>
        {wide && (
          <div className="seg">
            <span className="seg-label">書く大きさ</span>
            {Object.entries(PAD_SIZES).map(([k, v]) => (
              <button key={k} className={padSize === k ? "on" : ""} onClick={() => onSettings({ padSize: k })}>{v.label}</button>
            ))}
          </div>
        )}
      </div>

      <div className={`pad-area ${padSize === "l" ? "scroll" : ""}`} ref={area}>
        {cell > 0 && (
          <div className="pad" style={{ width: cw, height: ch }}>
            <svg className="guides" width={cw} height={ch}>{guides}</svg>
            <canvas
              ref={canvas}
              style={{ width: cw, height: ch }}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
              onContextMenu={(e) => e.preventDefault()}
            />
          </div>
        )}
      </div>

      <div className="tools">
        <button onClick={() => setStrokes((s) => s.slice(0, -1))} disabled={!strokes.length}>1画もどす</button>
        <button onClick={() => setStrokes([])} disabled={!strokes.length}>全部消す</button>
        {onDelete && (
          <button className="danger" onClick={() => (confirmDel ? onDelete() : setConfirmDel(true))}>
            {confirmDel ? "本当に削除する" : deleteLabel}
          </button>
        )}
      </div>
      <div className="fields">
        <input value={kana} onChange={(e) => setKana(e.target.value)} placeholder="よみがな（なくてもOK）" />
        <input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder={memoPlaceholder} />
      </div>
      {surnames && surnames.length > 0 && (
        <div className="writer-sn">
          <div className="row-label">この候補の姓</div>
          <SurnamePicker
            surnames={surnames}
            value={surnameId}
            onChange={setSurnameId}
            lead={[{ value: "default", label: "ふだんの姓" }]}
          />
        </div>
      )}
    </div>
  );
}

// 書いている途中のストロークが何文字目まで使っているか（マスを減らしすぎないように）
function usedBoxesNow(strokes, vertical) {
  let n = 0;
  for (const s of strokes) {
    let sum = 0;
    for (const p of s.pts) sum += vertical ? p[1] : p[0];
    n = Math.max(n, Math.floor(sum / Math.max(1, s.pts.length)) + 1);
  }
  return n;
}

/** 姓を選ぶボタンの列。"all" を許すと「全部の姓」も選べる。 */
function SurnamePicker({ surnames, value, onChange, allowAll, onEdit, onAdd, lead = [] }) {
  return (
    <div className="surname-pick">
      {lead.map((o) => (
        <button key={o.value} className={`sp-chip ${value === o.value ? "on" : ""}`} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
      <button className={`sp-chip ${value == null ? "on" : ""}`} onClick={() => onChange(null)}>姓なし</button>
      {surnames.map((sn) => (
        <div key={sn.id} className={`sp-item ${value === sn.id ? "on" : ""}`}>
          <button className="sp-card" onClick={() => onChange(sn.id)} aria-pressed={value === sn.id}>
            <NameCanvas strokes={sn.strokes} vertical={false} pad={0.1} />
          </button>
          {(sn.memo || onEdit) && (
            <div className="sp-foot">
              <span>{sn.memo}</span>
              {onEdit && <button className="edit" onClick={() => onEdit(sn.id)} aria-label="姓を書き直す">✎</button>}
            </div>
          )}
        </div>
      ))}
      {allowAll && surnames.length > 1 && (
        <button className={`sp-chip ${value === "all" ? "on" : ""}`} onClick={() => onChange("all")}>全部の姓</button>
      )}
      {onAdd && <button className="sp-add" onClick={onAdd}>＋ 姓</button>}
    </div>
  );
}

/** 見比べ画面：選んだ候補を大きく並べる。entries は [{ key, item, surname }]。 */
function Compare({ entries, vertical, surnames, surnameSel, onSurname, onBack, onFav }) {
  const [saving, setSaving] = useState(false);
  const [image, setImage] = useState(null); // { blob, url }
  const exportImage = async () => {
    setSaving(true);
    try {
      const blob = await renderImage(entries, vertical);
      setImage({ blob, url: URL.createObjectURL(blob) });
    } finally {
      setSaving(false);
    }
  };
  const closeImage = () => {
    if (image) URL.revokeObjectURL(image.url);
    setImage(null);
  };
  const file = image ? new File([image.blob], "namae-kurabe.png", { type: "image/png" }) : null;
  const canShare = !!(file && navigator.canShare && navigator.canShare({ files: [file] }));
  const share = () => navigator.share({ files: [file], title: "なまえくらべ" }).catch(() => {});
  return (
    <div className="compare">
      <div className="bar">
        <button className="ghost" onClick={onBack}>もどる</button>
        <div className="bar-title">見比べ（{entries.length}）</div>
        <button className="primary" onClick={exportImage} disabled={saving || !entries.length}>画像に</button>
      </div>
      {surnames.length > 0 && (
        <div className="compare-pick">
          <SurnamePicker
            surnames={surnames}
            value={surnameSel}
            onChange={onSurname}
            allowAll
            lead={[{ value: "each", label: "候補ごと" }]}
          />
        </div>
      )}
      <div className={`sheet ${vertical ? "v" : "h"}`}>
        {entries.map(({ key, item, surname }) => (
          <div className="sheet-item" key={key}>
            <NameCanvas strokes={item.strokes} surname={surname?.strokes} vertical={vertical} pad={0.08} />
            <div className="sheet-foot">
              <button className={`fav ${item.fav ? "on" : ""}`} onClick={() => onFav(item.id)} aria-label="お気に入り">★</button>
              <span className="kana">{item.kana}</span>
            </div>
            {surname?.memo && <div className="sn-memo">姓：{surname.memo}</div>}
          </div>
        ))}
      </div>
      {image && (
        <div className="overlay" onClick={closeImage}>
          <div className="overlay-box" onClick={(e) => e.stopPropagation()}>
            <img src={image.url} alt="見比べの画像" />
            <p className="sub">画像を長押しでも保存できます</p>
            <div className="tools">
              {canShare && <button className="primary" onClick={share}>共有・保存</button>}
              <a className="btn" href={image.url} download="namae-kurabe.png">ダウンロード</a>
              <button onClick={closeImage}>閉じる</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// 見比べの下に出す文字：候補のよみと、姓のメモ（太め・ひらがな など）
function entryLabel(item, surname) {
  const parts = [];
  if (item.kana) parts.push(item.kana);
  if (surname?.memo) parts.push(`（${surname.memo}）`);
  return parts.join(" ");
}

/** 見比べを 1 枚の画像にする。 */
function renderImage(entries, vertical) {
  const cellPx = 160;
  const laid = entries.map((e) => layoutName(e.item.strokes, e.surname?.strokes, vertical));
  const maxAlong = Math.max(...laid.map((l) => l.along));
  const itemW = vertical ? cellPx * 1.5 : cellPx * (maxAlong + 0.6);
  const itemH = vertical ? cellPx * (maxAlong + 0.6) + 60 : cellPx * 1.3 + 60;
  const cols = vertical ? Math.min(entries.length, 6) : 1;
  const rows = Math.ceil(entries.length / cols);
  const W = Math.round(itemW * cols + 80);
  const H = Math.round(itemH * rows + 80);
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fbf8f1";
  ctx.fillRect(0, 0, W, H);
  // 縦書きは右から左へ並べる
  laid.forEach((l, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const cx = vertical ? 40 + (cols - 1 - col) * itemW : 40;
    const cy = 40 + row * itemH;
    const boxW = vertical ? 1 : l.along;
    const ox = cx + (itemW - boxW * cellPx) / 2;
    const oy = cy + cellPx * 0.3;
    drawStrokes(ctx, l.strokes, cellPx, ox, oy);
    ctx.fillStyle = "#6b6357";
    ctx.font = "26px 'Zen Kaku Gothic New', sans-serif";
    ctx.textAlign = "center";
    const { item, surname } = entries[i];
    const label = (item.fav ? "★ " : "") + entryLabel(item, surname);
    ctx.fillText(label, cx + itemW / 2, cy + itemH - 24, itemW - 8);
  });
  return new Promise((res) => c.toBlob(res, "image/png"));
}

export default function App() {
  const [store, setStore] = useState(loadStore);
  const [view, setView] = useState({ name: "list" }); // list | write | surname | compare
  const [selected, setSelected] = useState([]);
  const [favOnly, setFavOnly] = useState(false);
  const [compareSurname, setCompareSurname] = useState("each"); // 見比べで使う姓（"each" / id / null / "all"）

  useEffect(() => {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(store));
    } catch {
      /* 保存できない環境ではそのまま */
    }
  }, [store]);

  const update = (patch) => setStore((s) => ({ ...s, ...patch }));
  const { vertical, surnames } = store;
  const activeSurname = surnames.find((sn) => sn.id === store.activeSurname) || null;
  // 候補ごとに決めた姓（決めていなければ、ふだんの姓）
  const fixedSurname = (item) => item.surnameId !== undefined && item.surnameId !== "default";
  const surnameOf = (item) =>
    fixedSurname(item) ? surnames.find((sn) => sn.id === item.surnameId) || null : activeSurname;
  const settings = { pen: store.pen, size: store.size, guide: store.guide, padSize: store.padSize };

  const toggleFav = (id) =>
    setStore((s) => ({ ...s, items: s.items.map((it) => (it.id === id ? { ...it, fav: !it.fav } : it)) }));
  const toggleSel = (id) => setSelected((sel) => (sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]));
  const toList = () => setView({ name: "list" });

  if (view.name === "surname") {
    const editing = surnames.find((sn) => sn.id === view.id);
    return (
      <Writer
        title={editing ? "姓を書き直す" : "姓を書く"}
        initial={editing}
        vertical={vertical}
        settings={settings}
        onSettings={update}
        onCancel={toList}
        deleteLabel="この姓を削除"
        memoPlaceholder="メモ（例：太め・ひらがな）"
        onDelete={
          editing
            ? () => {
                setStore((s) => ({
                  ...s,
                  surnames: s.surnames.filter((sn) => sn.id !== editing.id),
                  items: s.items.map((it) => (it.surnameId === editing.id ? { ...it, surnameId: "default" } : it)),
                  activeSurname: s.activeSurname === editing.id ? null : s.activeSurname,
                }));
                toList();
              }
            : null
        }
        onSave={(v) => {
          const id = editing ? editing.id : newId();
          setStore((s) => ({
            ...s,
            surnames: editing
              ? s.surnames.map((sn) => (sn.id === id ? { ...sn, ...v } : sn))
              : [...s.surnames, { id, ...v }],
            activeSurname: id,
          }));
          toList();
        }}
      />
    );
  }

  if (view.name === "write") {
    const editing = store.items.find((it) => it.id === view.id);
    return (
      <Writer
        title={editing ? "候補を書き直す" : "名前の候補を書く"}
        initial={editing}
        surnames={surnames}
        vertical={vertical}
        settings={settings}
        onSettings={update}
        onCancel={toList}
        onDelete={
          editing
            ? () => {
                setStore((s) => ({ ...s, items: s.items.filter((it) => it.id !== editing.id) }));
                setSelected((sel) => sel.filter((x) => x !== editing.id));
                toList();
              }
            : null
        }
        onSave={(v) => {
          setStore((s) => ({
            ...s,
            items: editing
              ? s.items.map((it) => (it.id === editing.id ? { ...it, ...v } : it))
              : [...s.items, { id: newId(), fav: false, ...v }],
          }));
          toList();
        }}
      />
    );
  }

  const visible = favOnly ? store.items.filter((it) => it.fav) : store.items;

  if (view.name === "compare") {
    const chosen = selected.length ? store.items.filter((it) => selected.includes(it.id)) : visible;
    const sel =
      compareSurname === "all" || compareSurname === "each" || surnames.some((sn) => sn.id === compareSurname)
        ? compareSurname
        : null;
    // 「全部の姓」では、候補ごとに姓を変えて並べる
    const entries =
      sel === "all"
        ? chosen.flatMap((item) => surnames.map((sn) => ({ key: `${item.id}-${sn.id}`, item, surname: sn })))
        : chosen.map((item) => ({
            key: item.id,
            item,
            surname: sel === "each" ? surnameOf(item) : surnames.find((sn) => sn.id === sel) || null,
          }));
    return (
      <Compare
        entries={entries}
        vertical={vertical}
        surnames={surnames}
        surnameSel={sel}
        onSurname={setCompareSurname}
        onBack={toList}
        onFav={toggleFav}
      />
    );
  }

  return (
    <div className="list">
      <header className="head">
        <h1>なまえくらべ</h1>
        <div className="seg">
          <button className={vertical ? "on" : ""} onClick={() => update({ vertical: true })}>縦書き</button>
          <button className={!vertical ? "on" : ""} onClick={() => update({ vertical: false })}>横書き</button>
        </div>
      </header>

      <section className="surname-row">
        <div className="row-label">ふだんの姓（候補ごとに決めた姓が優先）</div>
        <SurnamePicker
          surnames={surnames}
          value={store.activeSurname && activeSurname ? store.activeSurname : null}
          onChange={(id) => update({ activeSurname: id })}
          onEdit={(id) => setView({ name: "surname", id })}
          onAdd={() => setView({ name: "surname" })}
        />
      </section>

      <div className="filter">
        <button className={`chip ${favOnly ? "on" : ""}`} onClick={() => setFavOnly((f) => !f)}>★ お気に入りだけ</button>
        {selected.length > 0 && (
          <button className="chip" onClick={() => setSelected([])}>選択を解除（{selected.length}）</button>
        )}
      </div>

      {store.items.length === 0 ? (
        <div className="empty">
          <p>名前の候補を手書きで書いて、<br />並べて見比べられます。</p>
          <p className="sub">姓は太さやひらがななど、いくつでも書いておけます。書いた字はこの端末のブラウザに保存されます。</p>
        </div>
      ) : (
        <div className={`grid ${vertical ? "v" : "h"}`}>
          {visible.map((it) => (
            <div key={it.id} className={`card ${selected.includes(it.id) ? "sel" : ""}`}>
              <button className="card-body" onClick={() => toggleSel(it.id)} aria-pressed={selected.includes(it.id)}>
                <NameCanvas strokes={it.strokes} surname={surnameOf(it)?.strokes} vertical={vertical} />
                {selected.includes(it.id) && <span className="sel-mark">{selected.indexOf(it.id) + 1}</span>}
              </button>
              <div className="card-foot">
                <button className={`fav ${it.fav ? "on" : ""}`} onClick={() => toggleFav(it.id)} aria-label="お気に入り">★</button>
                <span className="kana" title={it.memo}>{it.kana}</span>
                <button className="edit" onClick={() => setView({ name: "write", id: it.id })} aria-label="書き直す">✎</button>
              </div>
              {fixedSurname(it) && (
                <div className="memo sn-fixed">姓：{surnameOf(it) ? surnameOf(it).memo || "指定" : "なし"}</div>
              )}
              {it.memo && <div className="memo">{it.memo}</div>}
            </div>
          ))}
        </div>
      )}

      <footer className="dock">
        <button className="primary big" onClick={() => setView({ name: "write" })}>＋ 候補を書く</button>
        <button
          className="big"
          disabled={(selected.length || visible.length) < 1}
          onClick={() => {
            setCompareSurname("each");
            setView({ name: "compare" });
          }}
        >
          {selected.length ? `選んだ${selected.length}つを見比べ` : "全部を見比べ"}
        </button>
      </footer>
    </div>
  );
}
