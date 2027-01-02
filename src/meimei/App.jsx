import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { compact, drawOne, drawStrokes, fromLocal, layoutName, PENS, penWidth, SIZES, toLocal, usedBoxes } from "./ink.js";

const STORE_KEY = "meimei:v1";

function loadStore() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s && Array.isArray(s.items)) return s;
  } catch {
    /* 読めなければ最初から */
  }
  return { surname: null, items: [], vertical: true, withSurname: true, pen: "brush", size: "mid", guide: "cross" };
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

/** 手書きで書く画面。 */
function Writer({ title, initial, vertical, settings, onSettings, onSave, onCancel, onDelete }) {
  const [boxes, setBoxes] = useState(() => Math.max(2, initial ? usedBoxes(initial.strokes) : 2));
  const [strokes, setStrokes] = useState(() => (initial ? fromLocal(initial.strokes, vertical) : []));
  const [kana, setKana] = useState(initial?.kana || "");
  const [memo, setMemo] = useState(initial?.memo || "");
  const [confirmDel, setConfirmDel] = useState(false);
  const area = useRef(null);
  const canvas = useRef(null);
  const drawing = useRef(null); // 書いている途中の線
  const penSeen = useRef(false); // ペンを使ったら指の入力は無視する（手のひらを置いても書けないように）
  const { w: aw, h: ah } = useSize(area);
  const { pen, size, guide } = settings;

  // 1 マスの大きさ：画面に収まる範囲で大きく
  const cell = Math.floor(
    vertical ? Math.min((ah - 8) / boxes, aw * 0.62, 240) : Math.min((aw - 8) / boxes, ah * 0.9, 240)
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
    onSave({ strokes: local, kana: kana.trim(), memo: memo.trim() });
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
    <div className="writer">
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
      </div>

      <div className="pad-area" ref={area}>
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
            />
          </div>
        )}
      </div>

      <div className="tools">
        <button onClick={() => setStrokes((s) => s.slice(0, -1))} disabled={!strokes.length}>1画もどす</button>
        <button onClick={() => setStrokes([])} disabled={!strokes.length}>全部消す</button>
        {onDelete && (
          <button className="danger" onClick={() => (confirmDel ? onDelete() : setConfirmDel(true))}>
            {confirmDel ? "本当に削除する" : "この候補を削除"}
          </button>
        )}
      </div>
      <div className="fields">
        <input value={kana} onChange={(e) => setKana(e.target.value)} placeholder="よみがな（なくてもOK）" />
        {onDelete !== undefined && (
          <input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="メモ（由来など）" />
        )}
      </div>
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

/** 見比べ画面：選んだ候補を大きく並べる。 */
function Compare({ items, surname, vertical, onBack, onFav }) {
  const [saving, setSaving] = useState(false);
  const [image, setImage] = useState(null); // { blob, url }
  const exportImage = async () => {
    setSaving(true);
    try {
      const blob = await renderImage(items, surname, vertical);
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
        <div className="bar-title">見比べ（{items.length}）</div>
        <button className="primary" onClick={exportImage} disabled={saving}>画像に</button>
      </div>
      <div className={`sheet ${vertical ? "v" : "h"}`}>
        {items.map((it) => (
          <div className="sheet-item" key={it.id}>
            <NameCanvas strokes={it.strokes} surname={surname} vertical={vertical} pad={0.08} />
            <div className="sheet-foot">
              <button className={`fav ${it.fav ? "on" : ""}`} onClick={() => onFav(it.id)} aria-label="お気に入り">★</button>
              <span className="kana">{it.kana}</span>
            </div>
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

/** 見比べを 1 枚の画像にする。 */
function renderImage(items, surname, vertical) {
  const cellPx = 160;
  const laid = items.map((it) => layoutName(it.strokes, surname, vertical));
  const maxAlong = Math.max(...laid.map((l) => l.along));
  const itemW = vertical ? cellPx * 1.5 : cellPx * (maxAlong + 0.6);
  const itemH = vertical ? cellPx * (maxAlong + 0.6) + 60 : cellPx * 1.3 + 60;
  const cols = vertical ? Math.min(items.length, 5) : 1;
  const rows = Math.ceil(items.length / cols);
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
    ctx.font = "28px 'Zen Kaku Gothic New', sans-serif";
    ctx.textAlign = "center";
    const label = (items[i].fav ? "★ " : "") + (items[i].kana || "");
    ctx.fillText(label, cx + itemW / 2, cy + itemH - 24);
  });
  return new Promise((res) => c.toBlob(res, "image/png"));
}

export default function App() {
  const [store, setStore] = useState(loadStore);
  const [view, setView] = useState({ name: "list" }); // list | write | surname | compare
  const [selected, setSelected] = useState([]);
  const [favOnly, setFavOnly] = useState(false);

  useEffect(() => {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  }, [store]);

  const update = (patch) => setStore((s) => ({ ...s, ...patch }));
  const { vertical } = store;
  const surnameStrokes = store.withSurname && store.surname ? store.surname.strokes : null;
  const settings = { pen: store.pen, size: store.size, guide: store.guide };

  // 書く向きを変えたら、書きかけの画面は閉じる（保存済みの字は文字ごとに並べ直して描ける）
  const toggleFav = (id) =>
    setStore((s) => ({ ...s, items: s.items.map((it) => (it.id === id ? { ...it, fav: !it.fav } : it)) }));
  const toggleSel = (id) => setSelected((sel) => (sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]));

  if (view.name === "surname") {
    return (
      <Writer
        title="姓を書く"
        initial={store.surname}
        vertical={vertical}
        settings={settings}
        onSettings={update}
        onCancel={() => setView({ name: "list" })}
        onSave={(v) => {
          update({ surname: { strokes: v.strokes, kana: v.kana }, withSurname: true });
          setView({ name: "list" });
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
        vertical={vertical}
        settings={settings}
        onSettings={update}
        onCancel={() => setView({ name: "list" })}
        onDelete={
          editing
            ? () => {
                setStore((s) => ({ ...s, items: s.items.filter((it) => it.id !== editing.id) }));
                setSelected((sel) => sel.filter((x) => x !== editing.id));
                setView({ name: "list" });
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
          setView({ name: "list" });
        }}
      />
    );
  }

  const visible = favOnly ? store.items.filter((it) => it.fav) : store.items;

  if (view.name === "compare") {
    const chosen = selected.length
      ? store.items.filter((it) => selected.includes(it.id))
      : visible;
    return (
      <Compare
        items={chosen}
        surname={surnameStrokes}
        vertical={vertical}
        onBack={() => setView({ name: "list" })}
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
        <button className="surname-card" onClick={() => setView({ name: "surname" })}>
          {store.surname ? (
            <NameCanvas strokes={store.surname.strokes} vertical={false} pad={0.1} />
          ) : (
            <span className="placeholder">姓を書く</span>
          )}
        </button>
        <label className={`check ${store.surname ? "" : "disabled"}`}>
          <input
            type="checkbox"
            checked={!!store.withSurname}
            disabled={!store.surname}
            onChange={(e) => update({ withSurname: e.target.checked })}
          />
          姓をつけて並べる
        </label>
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
          <p className="sub">指でもペンでも書けます。書いた字はこの端末のブラウザに保存されます。</p>
        </div>
      ) : (
        <div className={`grid ${vertical ? "v" : "h"}`}>
          {visible.map((it) => (
            <div key={it.id} className={`card ${selected.includes(it.id) ? "sel" : ""}`}>
              <button className="card-body" onClick={() => toggleSel(it.id)} aria-pressed={selected.includes(it.id)}>
                <NameCanvas strokes={it.strokes} surname={surnameStrokes} vertical={vertical} />
                {selected.includes(it.id) && <span className="sel-mark">{selected.indexOf(it.id) + 1}</span>}
              </button>
              <div className="card-foot">
                <button className={`fav ${it.fav ? "on" : ""}`} onClick={() => toggleFav(it.id)} aria-label="お気に入り">★</button>
                <span className="kana" title={it.memo}>{it.kana}</span>
                <button className="edit" onClick={() => setView({ name: "write", id: it.id })} aria-label="書き直す">✎</button>
              </div>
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
          onClick={() => setView({ name: "compare" })}
        >
          {selected.length ? `選んだ${selected.length}つを見比べ` : "全部を見比べ"}
        </button>
      </footer>
    </div>
  );
}
