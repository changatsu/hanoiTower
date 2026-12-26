// ティア表の並べかえのルール（画面から切り離した純粋な関数）

// 枠の数はここで変えられる
export const TIERS = [
  { id: "S", cap: 1, color: "#ff6b6b" },
  { id: "A", cap: 2, color: "#ffa94d" },
  { id: "B", cap: 3, color: "#ffd43b" },
  { id: "C", cap: 4, color: "#8ce99a" },
];
export const HOLD = "hold";
export const POOL = "pool";

const CAP = Object.fromEntries(TIERS.map((t) => [t.id, t.cap]));
export const ZONES = [...TIERS.map((t) => t.id), HOLD];

export function emptyBoard() {
  return Object.fromEntries(ZONES.map((z) => [z, []]));
}

/** 品物が今どこにあるか（ティアか仮置き。どこにもなければ候補 = "pool"） */
export function zoneOf(board, id) {
  for (const z of ZONES) if (board[z].includes(id)) return z;
  return POOL;
}

export function isFull(board, zone) {
  return zone in CAP && board[zone].length >= CAP[zone];
}

/**
 * 品物 id を zone へ動かす。
 * targetId があればその品物の前（after なら後ろ）に入れる。
 * いっぱいのティアへ入れるときは、targetId の品物（なければ末尾の品物）と入れかえる。
 * はじき出された品物は、動かした品物が元いた場所へ戻る（元が候補なら仮置きへ）。
 */
export function moveItem(board, id, zone, targetId = null, after = false) {
  const from = zoneOf(board, id);
  const next = Object.fromEntries(ZONES.map((z) => [z, board[z].slice()]));
  const fromIndex = from === POOL ? -1 : next[from].indexOf(id);
  if (from !== POOL) next[from].splice(fromIndex, 1);
  if (zone === POOL) return next;

  const list = next[zone];
  let idx = targetId != null ? list.indexOf(targetId) : -1;
  const cap = CAP[zone] ?? Infinity;

  if (list.length >= cap) {
    if (idx < 0) idx = list.length - 1;
    const [out] = list.splice(idx, 1, id);
    if (from !== POOL && from !== zone) {
      next[from].splice(Math.min(fromIndex, next[from].length), 0, out);
    } else {
      next[HOLD].push(out);
    }
    return next;
  }

  if (idx < 0) list.push(id);
  else list.splice(after ? idx + 1 : idx, 0, id);
  return next;
}

/** 保存データを読みこむ（知らない品物や重複、枠をこえた分は落とす） */
export function sanitizeBoard(raw, knownIds) {
  const board = emptyBoard();
  const seen = new Set();
  if (!raw || typeof raw !== "object") return board;
  for (const z of ZONES) {
    if (!Array.isArray(raw[z])) continue;
    for (const id of raw[z]) {
      if (!knownIds.has(id) || seen.has(id)) continue;
      if (isFull(board, z)) {
        board[HOLD].push(id);
      } else {
        board[z].push(id);
      }
      seen.add(id);
    }
  }
  return board;
}
