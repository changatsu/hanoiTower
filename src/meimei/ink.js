// 手書きの線（ストローク）のデータと描画。
//
// 座標の単位は「マス」：1 文字ぶんの正方形の一辺を 1 とする。
// 保存するときは、各ストロークを「何文字目のマスに書いたか（k）」と、そのマスの中での位置
// （0〜1）に分けておく。こうすると、縦書き・横書きを切り替えたり、姓と名をつなげたりしても、
// 文字ごとに並べ直して描ける。
// 点は [x, y, w]（w は線の太さ。これもマス単位）。

/** 書いている最中の座標（マス単位、全体の左上が原点）を、文字ごとのマスの中の座標に直す。 */
export function toLocal(strokes, vertical, boxes) {
  return strokes.map((s) => {
    let sum = 0;
    for (const p of s.pts) sum += vertical ? p[1] : p[0];
    const mean = s.pts.length ? sum / s.pts.length : 0;
    const k = Math.max(0, Math.min(boxes - 1, Math.floor(mean)));
    return {
      k,
      pts: s.pts.map(([x, y, w]) => (vertical ? [x, y - k, w] : [x - k, y, w])),
    };
  });
}

/** toLocal の逆：文字ごとのマスの座標を、縦書き／横書きに並べたときの座標に直す。 */
export function fromLocal(strokes, vertical, offset = 0) {
  return strokes.map((s) => {
    const o = s.k + offset;
    return { pts: s.pts.map(([x, y, w]) => (vertical ? [x, y + o, w] : [x + o, y, w])) };
  });
}

/** 実際に文字が書かれているマスの数（1 文字も書いていなければ 0）。 */
export function usedBoxes(strokes) {
  let n = 0;
  for (const s of strokes) n = Math.max(n, s.k + 1);
  return n;
}

/**
 * ストロークを描く。strokes は並べたあとの座標（マス単位）。
 * scale は 1 マスのピクセル数、ox / oy は左上の位置。
 */
export function drawStrokes(ctx, strokes, scale, ox = 0, oy = 0, color = "#1b1b1b") {
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const s of strokes) drawOne(ctx, s.pts, scale, ox, oy);
  ctx.restore();
}

/** 1 本の線を、点ごとに太さを変えながら描く。 */
export function drawOne(ctx, pts, scale, ox = 0, oy = 0, from = 0) {
  if (!pts.length) return;
  const X = (p) => ox + p[0] * scale;
  const Y = (p) => oy + p[1] * scale;
  if (pts.length === 1) {
    const p = pts[0];
    ctx.beginPath();
    ctx.arc(X(p), Y(p), Math.max(0.5, (p[2] * scale) / 2), 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  for (let i = Math.max(1, from); i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    ctx.beginPath();
    ctx.lineWidth = Math.max(0.5, ((a[2] + b[2]) / 2) * scale);
    ctx.moveTo(X(a), Y(a));
    ctx.lineTo(X(b), Y(b));
    ctx.stroke();
  }
}

// ペンの種類。base は線の太さ（マス単位）。
export const PENS = {
  pencil: { label: "えんぴつ", base: 0.028, brush: false },
  brush: { label: "筆ペン", base: 0.07, brush: true },
  marker: { label: "サインペン", base: 0.05, brush: false },
};

export const SIZES = { thin: 0.7, mid: 1, thick: 1.4 };

/**
 * ペンの太さを決める。筆圧が取れるペン（Apple Pencil など）は筆圧で、指やマウスは速さで変える。
 * speed はマス単位 / ミリ秒。prev は直前の太さ（なめらかにするため）。
 */
export function penWidth(pen, size, pressure, pointerType, speed, prev) {
  const p = PENS[pen] || PENS.pencil;
  const base = p.base * (SIZES[size] || 1);
  let f = 1;
  if (pointerType === "pen" && pressure > 0) {
    f = p.brush ? 0.25 + pressure * 1.5 : 0.6 + pressure * 0.7;
  } else if (p.brush) {
    // 速く書くほど細く（はらいが細くなる）
    f = Math.max(0.3, Math.min(1.35, 1.35 - speed * 90));
  }
  const w = base * f;
  if (prev == null) return p.brush ? w * 0.7 : w;
  const k = p.brush ? 0.25 : 0.5;
  return prev + (w - prev) * k;
}

/**
 * 姓と名をつなげて描くときの並べ方を決める。
 * 戻り値の along は書く方向の長さ（マス）、parts は [{strokes（並べたあと）}]。
 */
export function layoutName(given, surname, vertical, gap = 0.25) {
  const parts = [];
  let offset = 0;
  if (surname && surname.length) {
    parts.push(...fromLocal(surname, vertical, 0));
    offset = usedBoxes(surname) + gap;
  }
  parts.push(...fromLocal(given || [], vertical, offset));
  const along = offset + Math.max(1, usedBoxes(given || []));
  return { strokes: parts, along };
}

/** ストロークを保存用に小さくする（小数 3 桁に丸める）。 */
export function compact(strokes) {
  const r = (v) => Math.round(v * 1000) / 1000;
  return strokes.map((s) => ({ k: s.k, pts: s.pts.map(([x, y, w]) => [r(x), r(y), r(w)]) }));
}
