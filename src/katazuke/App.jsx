import { useCallback, useLayoutEffect, useRef, useState } from "react";
import {
  addSlot,
  canPickAny,
  catById,
  createStage,
  H,
  isCleared,
  isFree,
  isStuck,
  pickItem,
  S,
  shakeOff,
  starsFor,
  swapBasket,
  MAX_TRAY,
  VISIBLE,
  W,
} from "./logic.js";
import { isMuted, setMuted, sfx } from "./sound.js";

const HINT =
  "散らかったものをタップすると、同じカテゴリのカゴに入ります。合うカゴがないものと、上に何か載っている（暗い）ものは選べません。カゴがいっぱいになると次のカゴが出てくるので、どのカゴから埋めて、どの山から崩すか順番を考えよう。こまったらお助け：「仮置き」で仮置き台を 1 枠ずつ増やす（合うカゴが出たら自動で入る）、「カゴ交換」で次のカゴと入れかえる、「荷くずし」で上に載っているものをどける。お助けなしで ★3、2 回までで ★2。";

const STORE = "katazuke-progress-v2"; // 難しさを見直したので、前の記録とは分ける
function loadProgress() {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) || "{}");
    return { unlocked: v.unlocked || 1, stars: v.stars || {} };
  } catch {
    return { unlocked: 1, stars: {} };
  }
}
function saveProgress(p) {
  try {
    localStorage.setItem(STORE, JSON.stringify(p));
  } catch {
    /* 保存できない環境では何もしない */
  }
}

// タップしたものがカゴや仮置き台へ飛んでいく見た目（DOM の複製を動かすだけ）
function fly(fromEl, toEl, emoji) {
  if (!fromEl || !toEl || !fromEl.animate) return;
  const a = fromEl.getBoundingClientRect();
  const b = toEl.getBoundingClientRect();
  const g = document.createElement("div");
  g.className = "flyer";
  g.textContent = emoji;
  const size = a.width;
  Object.assign(g.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${size}px`, height: `${size}px`, fontSize: `${size * 0.56}px` });
  document.body.appendChild(g);
  const dx = b.left + b.width / 2 - (a.left + size / 2);
  const dy = b.top + b.height / 2 - (a.top + size / 2);
  const anim = g.animate(
    [
      { transform: "translate(0,0) scale(1)", opacity: 1 },
      { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 40}px) scale(0.85)`, opacity: 1, offset: 0.5 },
      { transform: `translate(${dx}px, ${dy}px) scale(0.45)`, opacity: 0.6 },
    ],
    { duration: 380, easing: "cubic-bezier(.4,.1,.4,1)" }
  );
  anim.onfinish = () => g.remove();
}

export default function App() {
  const [progress, setProgress] = useState(loadProgress);
  const [no, setNo] = useState(() => loadProgress().unlocked);
  const [st, setSt] = useState(() => createStage(loadProgress().unlocked));
  const [mode, setMode] = useState(null); // null / "swap" / "shake"
  const [showHint, setShowHint] = useState(false);
  const [toast, setToast] = useState("");
  const [shakeId, setShakeId] = useState(-1); // 選べないものを揺らす
  const [doneSlots, setDoneSlots] = useState({}); // いっぱいになったカゴの「できた！」表示
  const [muted, setMutedState] = useState(isMuted);
  const [unit, setUnit] = useState(24);
  const boardWrapRef = useRef(null);
  const rootRef = useRef(null);
  const toastTimer = useRef(0);

  const cleared = isCleared(st);
  const stuck = !cleared && isStuck(st);
  const noMove = !cleared && !stuck && !canPickAny(st);

  const say = useCallback((msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 1600);
  }, []);

  const startStage = useCallback((n) => {
    setNo(n);
    setSt(createStage(n));
    setMode(null);
    setDoneSlots({});
    setToast("");
  }, []);

  // 部屋（盤面）を画面に収まる大きさにする（ページはスクロールさせない）
  useLayoutEffect(() => {
    const el = boardWrapRef.current;
    if (!el) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const u = Math.floor(Math.min((r.width - 16) / W, (r.height - 16) / H, 40) * 10) / 10;
      setUnit(Math.max(u, 12));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const q = (sel) => rootRef.current?.querySelector(sel);

  const playEvents = (events, before) => {
    for (const e of events) {
      if (e.type === "toBasket") fly(q(`[data-item="${e.id}"]`), q(`[data-basket="${e.slot}"]`), before.items[e.id].emoji);
      if (e.type === "toTray") fly(q(`[data-item="${e.id}"]`), q(`[data-tray="${e.trayIndex}"]`), before.items[e.id].emoji);
      if (e.type === "fromTray") {
        const from = q(`[data-tray="${before.tray.indexOf(e.id)}"]`);
        setTimeout(() => fly(from, q(`[data-basket="${e.slot}"]`), before.items[e.id].emoji), 120);
      }
    }
    const dones = events.filter((e) => e.type === "done");
    if (dones.length) {
      setTimeout(sfx.done, 200);
      setDoneSlots((d) => {
        const n = { ...d };
        dones.forEach((e) => (n[e.slot] = Date.now()));
        return n;
      });
      setTimeout(() => setDoneSlots({}), 900);
    }
  };

  const finishIfCleared = (ns, n) => {
    if (!isCleared(ns)) return;
    setTimeout(sfx.clear, 350);
    setProgress((p) => {
      const stars = { ...p.stars };
      stars[n] = Math.max(stars[n] || 0, starsFor(ns.used));
      const np = { unlocked: Math.max(p.unlocked, n + 1), stars };
      saveProgress(np);
      return np;
    });
  };

  const onItem = (id) => {
    if (cleared) return;
    if (mode === "shake") {
      if (isFree(st.items, id)) {
        say("上に何も載っていないものです。暗いものを選んでね");
        return;
      }
      const r = shakeOff(st, id);
      if (!r) return;
      sfx.shake();
      setSt(r.state);
      setMode(null);
      return;
    }
    if (mode === "swap") setMode(null);
    const r = pickItem(st, id);
    if (r.result === "blocked") {
      sfx.blocked();
      setShakeId(id);
      setTimeout(() => setShakeId(-1), 300);
      return;
    }
    if (r.result === "full") {
      sfx.blocked();
      setShakeId(id);
      setTimeout(() => setShakeId(-1), 300);
      say(st.trayCap ? "入るカゴがなく、仮置き台もいっぱい" : "入るカゴがありません");
      return;
    }
    r.result === "basket" ? sfx.put() : sfx.tray();
    playEvents(r.events, st);
    setSt(r.state);
    finishIfCleared(r.state, no);
  };

  const onBasket = (slot) => {
    if (mode !== "swap") return;
    const r = swapBasket(st, slot);
    if (!r) return;
    sfx.swap();
    playEvents(r.events, st);
    setSt(r.state);
    setMode(null);
    finishIfCleared(r.state, no);
  };

  const onSlot = () => {
    const ns = addSlot(st);
    if (!ns) return;
    sfx.swap();
    setMode(null);
    setSt(ns);
  };

  const toggleMode = (m) => {
    if (m === "swap" && (st.swaps <= 0 || !st.queue.length)) return;
    if (m === "shake" && st.shakes <= 0) return;
    setMode((cur) => (cur === m ? null : m));
  };

  const remainingItems = st.items.filter((i) => !i.gone).length;
  const next = st.queue[0];
  const boardW = W * unit;
  const boardH = H * unit;

  return (
    <div className="katazuke-app" ref={rootRef}>
      <div className="title-row">
        <h1>おへやかたづけ</h1>
        <a className="back" href="../">ほかのゲーム</a>
      </div>

      <div className="bar">
        <div className="stage-nav">
          <button className="icon-btn" aria-label="前のステージ" disabled={no <= 1} onClick={() => startStage(no - 1)}>
            ◀
          </button>
          <span className="stage-no">
            ステージ {no}
            {progress.stars[no] ? <span className="got">{"★".repeat(progress.stars[no])}</span> : null}
          </span>
          <button
            className="icon-btn"
            aria-label="次のステージ"
            disabled={no >= progress.unlocked}
            onClick={() => startStage(no + 1)}
          >
            ▶
          </button>
        </div>
        <button className="icon-btn" aria-label="説明" aria-pressed={showHint} onClick={() => setShowHint((v) => !v)}>
          ？
        </button>
        <button
          className="icon-btn"
          aria-label={muted ? "音を出す" : "音を消す"}
          onClick={() => {
            setMuted(!muted);
            setMutedState(!muted);
          }}
        >
          {muted ? "🔇" : "🔊"}
        </button>
        <button className="icon-btn wide" onClick={() => startStage(no)}>
          やりなおし
        </button>
      </div>

      <div className="helpers">
        <button
          className="help-btn"
          disabled={st.slots <= 0 || st.trayCap >= MAX_TRAY || cleared}
          onClick={onSlot}
        >
          <span className="h-icon">📥</span>仮置き+1<span className="h-left">{st.slots}</span>
        </button>
        <button
          className={`help-btn${mode === "swap" ? " active" : ""}`}
          disabled={st.swaps <= 0 || !st.queue.length || cleared}
          onClick={() => toggleMode("swap")}
        >
          <span className="h-icon">🔄</span>カゴ交換<span className="h-left">{st.swaps}</span>
        </button>
        <button
          className={`help-btn${mode === "shake" ? " active" : ""}`}
          disabled={st.shakes <= 0 || cleared}
          onClick={() => toggleMode("shake")}
        >
          <span className="h-icon">🫳</span>荷くずし<span className="h-left">{st.shakes}</span>
        </button>
      </div>

      <div className="room-wrap" ref={boardWrapRef}>
        <div className={`room${mode ? ` mode-${mode}` : ""}`} style={{ width: boardW + 16, height: boardH + 16 }}>
          <div className="rug" />
          <div className="room-in" style={{ width: boardW, height: boardH }}>
            {st.items.map((it, i) => {
              if (it.gone) return null;
              const free = isFree(st.items, i);
              const c = catById[it.cat];
              return (
                <button
                  key={it.id}
                  data-item={it.id}
                  className={`item${free ? " free" : " covered"}${shakeId === it.id ? " nope" : ""}`}
                  style={{
                    left: it.x * unit,
                    top: it.y * unit,
                    width: S * unit,
                    height: S * unit,
                    zIndex: it.layer + 1,
                    "--rot": `${it.rot}deg`,
                    "--bg": c.light,
                    "--edge": c.color,
                    fontSize: S * unit * 0.56,
                  }}
                  aria-label={`${c.name}${free ? "" : "（下にある）"}`}
                  onClick={() => onItem(it.id)}
                >
                  <span className="emoji">{it.emoji}</span>
                </button>
              );
            })}
          </div>
          {showHint && <div className="hint">{HINT}</div>}
          {toast ? (
            <div className="toast">{toast}</div>
          ) : noMove && !mode ? (
            <div className="toast">入れられるものがない！ お助けを使おう</div>
          ) : null}
          {mode && (
            <div className="mode-tip">
              {mode === "swap" ? "入れかえるカゴをタップ" : "どけたい、下にあるものをタップ"}
              <button onClick={() => setMode(null)}>やめる</button>
            </div>
          )}
        </div>
      </div>

      <div className="tray-row">
        <span className="tray-label">仮置き</span>
        <div className="tray">
          {Array.from({ length: MAX_TRAY }, (_, k) => {
            const id = st.tray[k];
            const it = id !== undefined ? st.items[id] : null;
            const locked = k >= st.trayCap;
            return (
              <div
                key={k}
                className={`tray-slot${locked ? " locked" : ""}`}
                data-tray={k}
                style={it ? { "--bg": catById[it.cat].light } : undefined}
              >
                {it ? it.emoji : locked ? "🔒" : ""}
              </div>
            );
          })}
        </div>
        <div className="next">
          <span className="next-k">つぎのカゴ</span>
          {next ? (
            <span className="next-v">
              {catById[next.cat].items[0]} {catById[next.cat].name}
              <small>のこり{st.queue.length}</small>
            </span>
          ) : (
            <span className="next-v muted">なし</span>
          )}
        </div>
      </div>

      <div className="baskets">
        {Array.from({ length: VISIBLE }, (_, k) => {
          const b = st.visible[k];
          if (!b)
            return (
              <div key={`e${k}`} className="basket empty" data-basket={k}>
                {doneSlots[k] ? <span className="done-pop">できた！</span> : null}
              </div>
            );
          const c = catById[b.cat];
          return (
            <button
              key={`b${b.key}`}
              data-basket={k}
              className={`basket${mode === "swap" ? " pickable" : ""}`}
              style={{ "--edge": c.color, "--bg": c.light }}
              onClick={() => onBasket(k)}
            >
              <span className="b-label">
                <span className="b-icon">{c.items[0]}</span>
                {c.name}
              </span>
              <span className="b-dots">
                {Array.from({ length: b.need }, (_, d) => (
                  <i key={d} className={d < b.have ? "on" : ""} />
                ))}
              </span>
              <span className="b-count">
                {b.have}/{b.need}
              </span>
              {doneSlots[k] ? <span className="done-pop">できた！</span> : null}
            </button>
          );
        })}
      </div>

      {cleared && (
        <div className="overlay">
          <div className="card">
            <div className="card-title">おかたづけ完了！</div>
            <div className="stars">
              {[1, 2, 3].map((s) => (
                <span key={s} className={s <= starsFor(st.used) ? "on" : ""}>
                  ★
                </span>
              ))}
            </div>
            <p className="card-sub">{st.used ? `お助け ${st.used} 回` : "お助けなしでピカピカ！"}</p>
            <div className="card-btns">
              <button onClick={() => startStage(no)}>もう一度</button>
              <button className="primary" onClick={() => startStage(no + 1)}>
                次のステージ
              </button>
            </div>
          </div>
        </div>
      )}
      {stuck && (
        <div className="overlay">
          <div className="card">
            <div className="card-title">片付けきれない…</div>
            <p className="card-sub">入れられるものがなく、お助けも使い切りました（のこり {remainingItems} 個）</p>
            <div className="card-btns">
              <button className="primary" onClick={() => startStage(no)}>
                やりなおす
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
