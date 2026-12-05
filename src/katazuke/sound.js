// 効果音（Web Audio API でその場で合成する。音源ファイルなし）
let ctx = null;
let muted = (() => {
  try {
    return localStorage.getItem("katazuke-muted") === "1";
  } catch {
    return false;
  }
})();

export const isMuted = () => muted;
export function setMuted(v) {
  muted = v;
  try {
    localStorage.setItem("katazuke-muted", v ? "1" : "0");
  } catch {
    /* 保存できない環境では何もしない */
  }
}

function tone(freq, start, dur, type = "sine", vol = 0.18) {
  if (muted) return;
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume();
    const t = ctx.currentTime + start;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
  } catch {
    /* 音が出せない環境では何もしない */
  }
}

export const sfx = {
  put: () => tone(660, 0, 0.09, "triangle"),
  tray: () => tone(392, 0, 0.1, "triangle", 0.14),
  done: () => [784, 988, 1175].forEach((f, i) => tone(f, i * 0.07, 0.16, "triangle")),
  blocked: () => tone(160, 0, 0.12, "square", 0.06),
  shake: () => [220, 196, 247].forEach((f, i) => tone(f, i * 0.05, 0.08, "sawtooth", 0.05)),
  swap: () => [523, 659].forEach((f, i) => tone(f, i * 0.06, 0.1, "triangle")),
  clear: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.11, 0.26, "triangle", 0.2)),
};
