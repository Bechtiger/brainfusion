// Klang: alles wird live erzeugt, es gibt keine Audiodateien.
let ctx, master, wet, padGain, padFilter, pads = [], noiseBuf, muted = false;
const PENTA = [0, 3, 5, 7, 10];                       // D-Moll-Pentatonik
const CHORDS = [[50, 57, 65], [46, 53, 62], [53, 60, 69], [48, 55, 64]];
const hz = m => 440 * 2 ** ((m - 69) / 12);

export const noteFor = k => 50 + 12 * Math.floor(k / 5) + PENTA[k % 5];

export function startAudio() {
  if (ctx) { ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16; comp.ratio.value = 5;
  master = ctx.createGain(); master.gain.value = muted ? 0 : 0.85;
  master.connect(comp).connect(ctx.destination);
  const len = ctx.sampleRate * 3.6 | 0, ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c); let lp = 0;
    for (let i = 0; i < len; i++) { const e = (1 - i / len) ** 3.2; lp += ((Math.random() * 2 - 1) - lp) * (0.15 + 0.5 * e); d[i] = lp * e; }
  }
  const conv = ctx.createConvolver(); conv.buffer = ir;
  wet = ctx.createGain(); wet.gain.value = 0.55; wet.connect(conv).connect(master);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const nd = noiseBuf.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  padFilter = ctx.createBiquadFilter(); padFilter.type = 'lowpass'; padFilter.frequency.value = 260; padFilter.Q.value = 0.6;
  padGain = ctx.createGain(); padGain.gain.value = 0;
  padFilter.connect(padGain); padGain.connect(master); padGain.connect(wet);
  for (let i = 0; i < 3; i++) for (const det of [-6, 6]) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sawtooth'; o.detune.value = det; o.frequency.value = hz(CHORDS[0][i]); g.gain.value = 0.05;
    o.connect(g).connect(padFilter); o.start(); pads.push([o, i]);
  }
}
export function setMuted(m) { muted = m; if (ctx) master.gain.setTargetAtTime(m ? 0 : 0.85, ctx.currentTime, 0.05); }
export function suspend(s) { if (ctx) s ? ctx.suspend() : ctx.resume(); }

export function setPad(level, bright) {
  if (!ctx) return;
  padGain.gain.setTargetAtTime(level, ctx.currentTime, 1.5);
  padFilter.frequency.setTargetAtTime(220 + bright * 1500, ctx.currentTime, 2);
}
export function chord(i) {
  if (!ctx) return;
  for (const [o, k] of pads) o.frequency.setTargetAtTime(hz(CHORDS[i % 4][k]), ctx.currentTime, 0.5);
}
export function listener(p, f, u) {
  if (!ctx) return; const l = ctx.listener;
  if (l.positionX) {
    l.positionX.value = p.x; l.positionY.value = p.y; l.positionZ.value = p.z;
    l.forwardX.value = f.x; l.forwardY.value = f.y; l.forwardZ.value = f.z;
    l.upX.value = u.x; l.upY.value = u.y; l.upZ.value = u.z;
  } else { l.setPosition(p.x, p.y, p.z); l.setOrientation(f.x, f.y, f.z, u.x, u.y, u.z); }
}
let live = 0;
function out(pos, src, wetAmt = 0.6) {
  const g = ctx.createGain(); let end = g;
  if (pos) {
    const p = ctx.createPanner(); p.panningModel = live < 14 ? 'HRTF' : 'equalpower';
    p.refDistance = 1.2; p.rolloffFactor = 0.8;
    if (p.positionX) { p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; } else p.setPosition(pos.x, pos.y, pos.z);
    g.connect(p); end = p;
  }
  const w = ctx.createGain(); w.gain.value = wetAmt; end.connect(master); end.connect(w).connect(wet);
  live++; src.onended = () => { live--; end.disconnect(); w.disconnect(); };
  return g;
}
// late: wie viele Sekunden das Bild dem Takt hinterherhinkt. So bleibt der Ton exakt.
const at = late => ctx.currentTime + Math.max(0, 0.05 - late);

export function bell(midi, pos, vel = 0.2, long = 1.4, late = 0) {
  if (!ctx) return; const t = at(late), f = hz(midi);
  const c = ctx.createOscillator(), m = ctx.createOscillator(), mg = ctx.createGain(), g = out(pos, c);
  c.frequency.value = f; m.frequency.value = f * 2.001;
  mg.gain.setValueAtTime(f * 1.3, t); mg.gain.exponentialRampToValueAtTime(f * 0.04, t + long * 0.5);
  m.connect(mg).connect(c.frequency); c.connect(g);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0004, t + long);
  c.start(t); m.start(t); c.stop(t + long); m.stop(t + long);
}
export function heart(pos, late = 0) {
  if (!ctx) return;
  for (const [d, v] of [[0, 0.5], [0.17, 0.28]]) {
    const t = at(late) + d, o = ctx.createOscillator(), g = out(pos, o, 0.15);
    o.frequency.setValueAtTime(105, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0006, t + 0.32);
    o.connect(g); o.start(t); o.stop(t + 0.34);
  }
}
export function noise(pos, f0, f1, dur, vel, q = 3) {
  if (!ctx) return; const t = ctx.currentTime;
  const s = ctx.createBufferSource(), b = ctx.createBiquadFilter(), g = out(pos, s, 0.5);
  s.buffer = noiseBuf; b.type = 'bandpass'; b.Q.value = q;
  b.frequency.setValueAtTime(f0, t); b.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(vel, t); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
  s.connect(b).connect(g); s.start(t, Math.random() * 0.5, dur);
}
