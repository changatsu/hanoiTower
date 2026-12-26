import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SETS, REGIONS, ITEMS } from "./data.js";
import FETCHED from "./images.json";
import { TIERS, HOLD, POOL, emptyBoard, moveItem, zoneOf, isFull, sanitizeBoard } from "./tier.js";

// 並びは候補の組（ぜんぶ・お菓子）ごとに別々に保存する
const BOARD_KEYS = { all: "omiyage-tier-board-v1", sweets: "omiyage-tier-board-sweets-v1" };
const MODE_KEY = "omiyage-tier-mode-v1";
const IMAGES_KEY = "omiyage-tier-images-v1";
const KNOWN = Object.fromEntries(
  SETS.map((set) => [set.id, new Set(set.prefs.flatMap((p) => p.items.map((it) => it.id)))])
);
const TOTAL_SLOTS = TIERS.reduce((s, t) => s + t.cap, 0);
const LONG_PRESS_MS = 220;

function loadJSON(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

/** 写真を正方形に切りぬいて小さくする（保存の容量を抑える） */
function shrinkImage(file, size = 160) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(img.naturalWidth, img.naturalHeight);
      const c = document.createElement("canvas");
      c.width = c.height = size;
      c.getContext("2d").drawImage(
        img,
        (img.naturalWidth - s) / 2,
        (img.naturalHeight - s) / 2,
        s,
        s,
        0,
        0,
        size,
        size
      );
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("画像を読みこめませんでした"));
    };
    img.src = url;
  });
}

const HAS_RAKUTEN = Object.values(FETCHED).some((x) => x.source === "rakuten");

/** 自分の写真 → 集めた画像（Wikipedia・楽天） → 絵文字 の順に使う */
function Pic({ item, image }) {
  const [broken, setBroken] = useState(false);
  const f = FETCHED[item.id];
  const src = image || (!broken && (f?.file || f?.url));
  return src ? (
    <img
      className="pic photo"
      src={src}
      alt=""
      draggable={false}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
    />
  ) : (
    <span className="pic emoji" aria-hidden="true">
      {item.emoji}
    </span>
  );
}

function Tile({ item, image, badge, dimmed, ghost, swapTarget, onPointerDown, onClick }) {
  return (
    <div
      className={`tile${dimmed ? " dimmed" : ""}${ghost ? " lifted" : ""}${swapTarget ? " swap" : ""}`}
      style={{ "--tint": item.tint }}
      data-tile={item.id}
      onPointerDown={onPointerDown}
      onClick={onClick}
      onContextMenu={(e) => e.preventDefault()}
    >
      <Pic item={item} image={image} />
      <span className="tile-name">
        <span>{item.name}</span>
      </span>
      {badge && <span className={`badge badge-${badge.kind}`}>{badge.text}</span>}
    </div>
  );
}

export default function App() {
  const [mode, setMode] = useState(() => {
    const m = loadJSON(MODE_KEY, "all");
    return SETS.some((set) => set.id === m) ? m : "all";
  });
  const [boards, setBoards] = useState(() =>
    Object.fromEntries(SETS.map((set) => [set.id, sanitizeBoard(loadJSON(BOARD_KEYS[set.id], null), KNOWN[set.id])]))
  );
  const board = boards[mode];
  const setBoard = useCallback((next) => setBoards((b) => ({ ...b, [mode]: next })), [mode]);
  const currentSet = SETS.find((set) => set.id === mode);
  const [images, setImages] = useState(() => loadJSON(IMAGES_KEY, {}));
  const [region, setRegion] = useState(-1);
  const [sheetId, setSheetId] = useState(null);
  const [dragId, setDragId] = useState(null);
  const [over, setOver] = useState(null); // { zone, targetId }
  const [toast, setToast] = useState(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const boardRef = useRef(board);
  boardRef.current = board;
  const drag = useRef(null);
  const ghostRef = useRef(null);
  const toastTimer = useRef(null);
  const backdropDown = useRef(false);
  const pendingTap = useRef(null);
  const pendingTapTimer = useRef(null);

  const onTileClick = (id) => () => {
    if (pendingTap.current !== id) return;
    pendingTap.current = null;
    clearTimeout(pendingTapTimer.current);
    setSheetId(id);
  };

  useEffect(() => {
    try {
      for (const set of SETS) localStorage.setItem(BOARD_KEYS[set.id], JSON.stringify(boards[set.id]));
      localStorage.setItem(MODE_KEY, JSON.stringify(mode));
    } catch {
      // 保存できない環境（プライベートブラウズなど）でもそのまま遊べる
    }
  }, [boards, mode]);
  useEffect(() => {
    try {
      localStorage.setItem(IMAGES_KEY, JSON.stringify(images));
    } catch {
      showToast("写真が多すぎて保存できませんでした");
    }
  }, [images]);

  const showToast = useCallback((text) => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 1800);
  }, []);

  const place = useCallback(
    (id, zone, targetId = null, after = false) => {
      const b = boardRef.current;
      const from = zoneOf(b, id);
      const willBump = zone !== POOL && zone !== from && isFull(b, zone);
      const next = moveItem(b, id, zone, targetId, after);
      if (willBump) {
        const bumped = b[zone].find((x) => !next[zone].includes(x));
        const where = zoneOf(next, bumped);
        if (bumped) showToast(`「${ITEMS[bumped].name}」を${where === HOLD ? "仮置き" : where}へ移しました`);
      }
      setBoard(next);
    },
    [showToast, setBoard]
  );

  // ドラッグ：マウスはすぐ、指は候補の中だけ長押しでつかむ（候補はスクロールするため）
  const findDrop = (x, y) => {
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    const zoneEl = el.closest("[data-zone]");
    if (!zoneEl) return null;
    const zone = zoneEl.dataset.zone;
    let targetId = null;
    let after = false;
    if (zone !== POOL) {
      const tileEl = el.closest("[data-tile]");
      if (tileEl && tileEl.dataset.tile !== drag.current?.id) {
        targetId = tileEl.dataset.tile;
        const r = tileEl.getBoundingClientRect();
        after = x > r.left + r.width / 2;
      }
    }
    return { zone, targetId, after };
  };

  const moveGhost = (x, y) => {
    const d = drag.current;
    if (ghostRef.current && d) {
      ghostRef.current.style.transform = `translate(${x - d.offX}px, ${y - d.offY}px)`;
    }
  };

  const activate = () => {
    const d = drag.current;
    if (!d || d.active) return;
    d.active = true;
    setDragId(d.id);
    requestAnimationFrame(() => moveGhost(d.x, d.y));
    if (navigator.vibrate) navigator.vibrate(10);
  };

  const onTileDown = (id, inPool) => (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const r = e.currentTarget.getBoundingClientRect();
    const d = {
      id,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      offX: e.clientX - r.left,
      offY: e.clientY - r.top,
      w: r.width,
      active: false,
      longPress: e.pointerType !== "mouse" && inPool,
      timer: null,
    };
    if (d.longPress) d.timer = setTimeout(activate, LONG_PRESS_MS);
    drag.current = d;
  };

  useEffect(() => {
    const end = () => {
      const d = drag.current;
      if (d) clearTimeout(d.timer);
      drag.current = null;
      setDragId(null);
      setOver(null);
    };
    const onMove = (e) => {
      const d = drag.current;
      if (!d) return;
      d.x = e.clientX;
      d.y = e.clientY;
      const dist = Math.hypot(e.clientX - d.startX, e.clientY - d.startY);
      if (!d.active) {
        if (d.longPress) {
          if (dist > 8) {
            clearTimeout(d.timer);
            drag.current = null; // スクロールとみなす
          }
        } else if (dist > 5) {
          activate();
        }
        return;
      }
      moveGhost(e.clientX, e.clientY);
      const t = findDrop(e.clientX, e.clientY);
      setOver((prev) =>
        prev?.zone === t?.zone && prev?.targetId === t?.targetId ? prev : t
      );
    };
    const onUp = (e) => {
      const d = drag.current;
      if (!d) return;
      if (d.active) {
        const t = findDrop(e.clientX, e.clientY);
        if (t) place(d.id, t.zone, t.targetId, t.after);
      } else {
        // タップ：くわしい画面はこのあとに届く click で開く。
        // ここで開くと、その click が開いたばかりの画面のボタンを押してしまう（小さい iPhone で起きる）
        pendingTap.current = d.id;
        clearTimeout(pendingTapTimer.current);
        pendingTapTimer.current = setTimeout(() => {
          if (pendingTap.current === d.id) setSheetId(d.id); // click が来なかったとき
          pendingTap.current = null;
        }, 600);
      }
      end();
    };
    const onCancel = () => {
      if (drag.current?.active) {
        end();
      } else if (drag.current) {
        clearTimeout(drag.current.timer);
        drag.current = null;
      }
    };
    // つかんでいる間は画面がスクロールしないようにする（iOS Safari）
    const onTouchMove = (e) => {
      if (drag.current?.active || (drag.current && !drag.current.longPress)) e.preventDefault();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    document.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      document.removeEventListener("touchmove", onTouchMove);
    };
  }, [place]);

  const placedCount = TIERS.reduce((s, t) => s + board[t.id].length, 0);
  const prefs = useMemo(
    () => (region < 0 ? currentSet.prefs : currentSet.prefs.filter((p) => p.region === region)),
    [region, currentSet]
  );

  const zoneClass = (zone) =>
    over?.zone === zone && dragId
      ? isFull(board, zone) && zoneOf(board, dragId) !== zone
        ? " over full"
        : " over"
      : "";

  const renderZoneTiles = (zone) =>
    board[zone].map((id) => (
      <Tile
        key={id}
        item={ITEMS[id]}
        image={images[id]}
        ghost={dragId === id}
        swapTarget={
          dragId &&
          over?.zone === zone &&
          isFull(board, zone) &&
          zoneOf(board, dragId) !== zone &&
          (over.targetId ? over.targetId === id : board[zone][board[zone].length - 1] === id)
        }
        badge={{ kind: "pref", text: ITEMS[id].pref }}
        onPointerDown={onTileDown(id, false)}
        onClick={onTileClick(id)}
      />
    ));

  const sheetItem = sheetId ? ITEMS[sheetId] : null;
  const sheetZone = sheetId ? zoneOf(board, sheetId) : null;
  const dragItem = dragId ? ITEMS[dragId] : null;

  const onPickPhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !sheetId) return;
    try {
      const url = await shrinkImage(file);
      setImages((m) => ({ ...m, [sheetId]: url }));
    } catch (err) {
      showToast(err.message);
    }
  };

  const reset = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      setTimeout(() => setConfirmReset(false), 2500);
      return;
    }
    setConfirmReset(false);
    setBoard(emptyBoard());
    showToast("ティア表を空にしました");
  };

  return (
    <div className={`app${dragId ? " dragging" : ""}`}>
      <header className="top">
        <h1>
          おみやげ<span>ティア表</span>
        </h1>
        <div className="modes" role="tablist">
          {SETS.map((set) => (
            <button
              key={set.id}
              role="tab"
              aria-selected={mode === set.id}
              className={mode === set.id ? "on" : ""}
              onClick={() => setMode(set.id)}
            >
              {set.label}
            </button>
          ))}
        </div>
        <span className="count">
          {placedCount}/{TOTAL_SLOTS}
        </span>
        <button className={`reset${confirmReset ? " confirm" : ""}`} onClick={reset}>
          {confirmReset ? "もう一度で空に" : "リセット"}
        </button>
      </header>

      <section className="board">
        {TIERS.map((t) => (
          <div key={t.id} className={`tier${zoneClass(t.id)}`} data-zone={t.id}>
            <div className="tier-label" style={{ background: t.color }}>
              <b>{t.id}</b>
              <small>
                {board[t.id].length}/{t.cap}
              </small>
            </div>
            <div className="tier-slots">
              {renderZoneTiles(t.id)}
              {Array.from({ length: Math.max(0, t.cap - board[t.id].length) }, (_, i) => (
                <div key={`e${i}`} className="slot" />
              ))}
            </div>
          </div>
        ))}

        <div className={`hold${zoneClass(HOLD)}`} data-zone={HOLD}>
          <div className="hold-label">仮置き</div>
          <div className="hold-tiles">
            {renderZoneTiles(HOLD)}
            {board[HOLD].length === 0 && <span className="hold-empty">迷ったらここへ</span>}
          </div>
        </div>
      </section>

      <section className={`pool${zoneClass(POOL)}`} data-zone={POOL}>
        <nav className="regions">
          <button className={region < 0 ? "on" : ""} onClick={() => setRegion(-1)}>
            すべて
          </button>
          {REGIONS.map((r, i) => (
            <button key={r} className={region === i ? "on" : ""} onClick={() => setRegion(i)}>
              {r}
            </button>
          ))}
        </nav>
        <div className="pool-scroll" key={mode}>
          <p className="hint">長押しでつかんで上の表へ。タップでくわしく。</p>
          {prefs.map((p) => (
            <div key={p.code} className="pref">
              <h2>{p.name}</h2>
              <div className="pref-items">
                {p.items.map((it) => {
                  const z = zoneOf(board, it.id);
                  return (
                    <Tile
                      key={it.id}
                      item={it}
                      image={images[it.id]}
                      dimmed={z !== POOL}
                      ghost={dragId === it.id}
                      badge={
                        z === POOL
                          ? { kind: "rank", text: `${it.rank}位` }
                          : { kind: "placed", text: z === HOLD ? "仮" : z }
                      }
                      onPointerDown={onTileDown(it.id, true)}
                      onClick={onTileClick(it.id)}
                    />
                  );
                })}
              </div>
            </div>
          ))}
          <p className="note">順位は定番人気の目安です（公式のランキングではありません）。画像は Wikipedia と楽天市場から集めたもので、タップすると出典が見られます。自分の写真にも変えられます。</p>
          {HAS_RAKUTEN && (
            <p className="note">
              <a href="https://developers.rakuten.com/" target="_blank" rel="noreferrer">
                Supported by Rakuten Developers
              </a>
            </p>
          )}
        </div>
      </section>

      {dragItem && (
        <div className="drag-ghost" ref={ghostRef} style={{ width: drag.current?.w }}>
          <Tile item={dragItem} image={images[dragId]} />
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}

      {sheetItem && (
        <div
          className="sheet-back"
          // タップで開いた直後に届く click で閉じないよう、背景で押しはじめたときだけ閉じる
          onPointerDown={(e) => {
            backdropDown.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (backdropDown.current && e.target === e.currentTarget) setSheetId(null);
            backdropDown.current = false;
          }}
        >
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <div className="sheet-pic" style={{ "--tint": sheetItem.tint }}>
                <Pic item={sheetItem} image={images[sheetItem.id]} />
              </div>
              <div className="sheet-info">
                <div className="sheet-pref">
                  {sheetItem.pref}・{sheetItem.rank}位
                </div>
                <div className="sheet-name">{sheetItem.name}</div>
                <div className="sheet-where">
                  いま：{sheetZone === POOL ? "候補" : sheetZone === HOLD ? "仮置き" : `${sheetZone}ランク`}
                </div>
                {!images[sheetItem.id] && FETCHED[sheetItem.id] && (
                  <a className="sheet-credit" href={FETCHED[sheetItem.id].link} target="_blank" rel="noreferrer">
                    画像：{FETCHED[sheetItem.id].source === "rakuten" ? "楽天市場" : "Wikipedia"}
                    {FETCHED[sheetItem.id].credit && `（${FETCHED[sheetItem.id].credit}）`}
                  </a>
                )}
              </div>
            </div>
            <div className="sheet-places">
              {TIERS.map((t) => (
                <button
                  key={t.id}
                  style={{ background: t.color }}
                  className={sheetZone === t.id ? "here" : ""}
                  onClick={() => {
                    place(sheetItem.id, t.id);
                    setSheetId(null);
                  }}
                >
                  {t.id}
                </button>
              ))}
              <button
                className={`hold-btn${sheetZone === HOLD ? " here" : ""}`}
                onClick={() => {
                  place(sheetItem.id, HOLD);
                  setSheetId(null);
                }}
              >
                仮置き
              </button>
              {sheetZone !== POOL && (
                <button
                  className="back-btn"
                  onClick={() => {
                    place(sheetItem.id, POOL);
                    setSheetId(null);
                  }}
                >
                  候補へ戻す
                </button>
              )}
            </div>
            <div className="sheet-photo">
              <label className="photo-btn">
                📷 写真を選ぶ
                <input type="file" accept="image/*" onChange={onPickPhoto} hidden />
              </label>
              {images[sheetItem.id] && (
                <button
                  className="photo-clear"
                  onClick={() =>
                    setImages((m) => {
                      const n = { ...m };
                      delete n[sheetItem.id];
                      return n;
                    })
                  }
                >
                  絵にもどす
                </button>
              )}
              <button className="close" onClick={() => setSheetId(null)}>
                とじる
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
