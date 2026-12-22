import * as THREE from './lib/three.module.min.js';
import * as A from './audio.js';
import { rng, shared, makeSky, Neurons, makeForest, Threads, Halos, Sparks, makeDust, makeFloor, Shades, Panel } from './world.js';

// ================= Einstellungen, an denen du gefahrlos drehen kannst =================
const STEP = 0.3;            // Dauer eines Takts in Sekunden
const LOOP = 8;              // Takte pro Herzschlag des Ursprungs
const REACH = 1.25;          // längster möglicher Faden in Metern
const MAX_LIGHT = 100;
const costOf = len => Math.round(len * 12);
const stepsOf = len => len < 0.78 ? 1 : len < 1.02 ? 2 : 3;
// n: Neuronen, fan: halbe Breite des Feldes (Radiant), goals: Erinnerungen,
// hold: so viele Herzschläge muss das Netz halten
// shades: [Sekunden zwischen Angriffen, höchstens gleichzeitig], sync: alle im selben Takt
const STAGES = [
  { name: 'Ein Flimmern', n: 5, fan: .42, goals: 1, seed: 3, voice: 'Da ist … etwas.' },
  { name: 'Klang', n: 9, fan: .62, goals: 2, seed: 7, voice: 'Es klingt. Und jemand hört zu.' },
  { name: 'Das Vergessen', n: 12, fan: .8, goals: 3, seed: 12, hold: 3, shades: [7, 2], voice: 'Etwas will, dass ich vergesse.' },
  { name: 'Gleichklang', n: 12, fan: .8, goals: 2, seed: 21, sync: true, voice: 'Zwei Dinge. Ein Augenblick.' },
  { name: 'Erinnerung', n: 18, fan: 1.15, goals: 5, seed: 33, hold: 4, shades: [5, 3], voice: 'Ich war gerade eben schon hier.' },
  { name: 'Alles zugleich', n: 18, fan: 1.15, goals: 3, seed: 40, sync: true, hold: 3, shades: [7.5, 2], voice: 'Das alles gehört … zu mir.' }
];
const FREE = { name: 'Weiterträumen', n: 30, fan: 1.7, goals: 0, seed: 77, free: true };
const HEX = h => new THREE.Color(h);
const DUSK = ['#0d0208', '#2c0715', '#7a1c2c', '#ff8350'].map(HEX), DAWN = ['#340b20', '#8a2836', '#f58a68', '#ffcf9a'].map(HEX), NOON = ['#e79a80', '#ffd0ae', '#fff1de', '#fff6e6'].map(HEX), SLEEP = ['#050308', '#0d1016', '#1b3338', '#2d5557'].map(HEX);

// ================= Grundgerüst =================
const $ = s => document.querySelector(s), V3 = THREE.Vector3;
const renderer = new THREE.WebGLRenderer({ canvas: $('#view'), antialias: true, powerPreference: 'high-performance' });
renderer.xr.enabled = true; renderer.xr.setReferenceSpaceType('local-floor'); renderer.xr.setFoveation(1);
const scene = new THREE.Scene(), rig = new THREE.Group(), cam = new THREE.PerspectiveCamera(62, 1, .05, 120);
scene.add(rig); rig.add(cam); cam.position.y = 1.5;
scene.add(makeSky(renderer)); makeForest(scene); makeFloor(scene); makeDust(scene);
const neuronView = new Neurons(scene), threadView = new Threads(scene), darkHalo = new Halos(scene, true, 40), halo = new Halos(scene, false), sparks = new Sparks(scene), shadeView = new Shades(scene);

const S = { phase: 'title', stage: 0, def: null, t: 0, neurons: [], root: null, threads: [], pulses: [], shades: [], waves: new Map(), wave: 0, nextBeat: 0, light: 40, wake: 80, hint: '', hintT: 0, phaseT: 0, open: 0, openTo: .02, day: 0, dayTo: 0, dim: 0, dimTo: 0, spawn: 5, stats: { time: 0, torn: 0, saved: 0 }, linked: 0 };
let voiceText = '', best = 0;
try { best = Math.min(STAGES.length - 1, +localStorage.getItem('erster-gedanke') || 0); } catch { }

// ================= Feld erzeugen =================
function reachable(ns) { ns.forEach(a => a.near = ns.filter(b => b !== a && a.pos.distanceTo(b.pos) <= REACH)); }
function shortest(ns, root) {
  ns.forEach(n => { n.d = Infinity; n.via = null; }); root.d = 0; const open = [root];
  while (open.length) { open.sort((a, b) => a.d - b.d); const n = open.shift(); for (const m of n.near) { const d = n.d + stepsOf(n.pos.distanceTo(m.pos)); if (d < m.d) { m.d = d; m.via = n; open.push(m); } } }
}
// Sucht einen Baum, in dem alle Erinnerungen im selben Takt erreicht werden. Garantiert Lösbarkeit.
function solveSync(root, goals, R) {
  for (let D = 3; D <= 9; D++) for (let tries = 0; tries < 40; tries++) {
    const at = new Map([[root, 0]]), links = []; let ok = true;
    for (const g of goals) {
      let budget = 500; const path = [];
      const walk = (n, d) => {
        if (budget-- < 0) return false; if (n === g) return d === D; if (d >= D) return false;
        for (const m of n.near.slice().sort(() => R() - .5)) { if (at.has(m) || path.some(p => p[1] === m) || (goals.includes(m) && m !== g)) continue; path.push([n, m]); if (walk(m, d + stepsOf(n.pos.distanceTo(m.pos)))) return true; path.pop(); }
        return false;
      };
      const starts = [...at.keys()].filter(n => !goals.includes(n)).sort(() => R() - .5); let done = false;
      for (const s of starts) { path.length = 0; if (walk(s, at.get(s))) { done = true; break; } }
      if (!done) { ok = false; break; }
      for (const [a, b] of path) { at.set(b, at.get(a) + stepsOf(a.pos.distanceTo(b.pos))); links.push([a, b]); }
    }
    if (ok) return links;
  }
  return null;
}
function layout(def) {
  for (let seed = def.seed; ; seed += 101) {
    const R = rng(seed), ns = [], mk = (pos, kind) => ({ pos, kind, variant: ns.length % 3, rot: R() * 6.28, scale: 0, size: .85 + R() * .35, lit: 0, flash: 0, hi: 0, awake: kind === 2, parent: null, kids: [], delay: ns.length * .06, note: 0 });
    const root = mk(new V3(0, 1.12, -1.45), 2); root.size = 1.25; ns.push(root);
    let guard = 0;
    while (ns.length < def.n && guard++ < 4000) {
      const a = (R() * 2 - 1) * def.fan, y = .72 + R() * 1.5, r = 1.5 + R() * .95, p = new V3(Math.sin(a) * r, y, -Math.cos(a) * r);
      let mn = 9; for (const o of ns) mn = Math.min(mn, o.pos.distanceTo(p));
      // auch aus Blickrichtung sollen sich Neuronen nicht verdecken
      const eye = new V3(0, 1.5, 0), u = p.clone().sub(eye).normalize(); if (ns.some(o => o.pos.clone().sub(eye).normalize().angleTo(u) < .2)) continue;
      if (mn > .5 && mn < 1.05) ns.push(mk(p, 0));
    }
    if (ns.length < def.n) continue;
    reachable(ns); shortest(ns, root); if (ns.some(n => n.d === Infinity)) continue;
    for (const n of ns) n.note = A.noteFor(2 + Math.round((n.pos.y - .7) / 1.5 * 12));
    const goals = [];
    for (let i = 0; i < def.goals; i++) {
      const c = ns.filter(n => n.kind === 0 && n.via).map(n => [n, n.d + (goals.length ? Math.min(...goals.map(g => g.pos.distanceTo(n.pos))) * 1.6 : 0)]).sort((a, b) => b[1] - a[1])[0][0];
      c.kind = 1; c.size = 1.15; goals.push(c);
    }
    if (goals.some(g => g.via === root || g.d < 3)) continue;
    if (def.sync && (new Set(goals.map(g => g.d)).size === 1 || !(def.solution = solveSync(root, goals, R)))) continue;
    return { ns, root, goals };
  }
}

function load(i, def = STAGES[i]) {
  const L = layout(def);
  Object.assign(S, { stage: i, def, neurons: L.ns, root: L.root, goals: L.goals, threads: [], pulses: [], shades: [], linked: 0, held: 0, light: def.free ? MAX_LIGHT : 40, wake: 80, spawn: 2.5, phaseT: 0, phase: 'play', dimTo: 0, dayTo: 0, openTo: .03 + i * .035 });
  S.waves.clear(); S.nextBeat = S.t + 1.6; voiceText = '';
  A.setPad(.16 + i * .015, i / STAGES.length);
  if (!S.demo && i > best && i < STAGES.length) { best = i; try { localStorage.setItem('erster-gedanke', i); } catch { } }
  baseHint(); drags.forEach(p => p.src = null);
}

// ================= Netz =================
const mid = (a, b) => { const m = a.clone().add(b).multiplyScalar(.5), l = a.distanceTo(b); const o = m.clone().setY(0).normalize().multiplyScalar(.10 * l); o.y = -.09 * l; return m.add(o); };
const isAbove = (n, below) => { for (let q = below; q; q = q.parent?.src) if (q === n) return true; return false; };
function refresh() {
  const seen = new Set(), st = [S.root]; while (st.length) { const n = st.pop(); if (seen.has(n)) continue; seen.add(n); n.kids.forEach(k => st.push(k.dst)); }
  S.neurons.forEach(n => n.awake = seen.has(n));
}
function detach(th) {
  S.threads.splice(S.threads.indexOf(th), 1); th.src.kids.splice(th.src.kids.indexOf(th), 1); th.dst.parent = null; th.dead = true;
  S.pulses = S.pulses.filter(p => p.th !== th); refresh();
}
function canLink(a, b) {
  if (!a || !b || a === b || !a.awake || b === S.root) return 'nein';
  if (b.parent?.src === a) return 'schon'; if (isAbove(b, a)) return 'kreis';
  const l = a.pos.distanceTo(b.pos); if (l > REACH) return 'weit'; if (costOf(l) > S.light) return 'licht'; return '';
}
function link(a, b) {
  const why = canLink(a, b);
  if (why) { if (why === 'licht') say('Zu wenig Licht. Jeder Puls bringt neues.'); else if (why === 'weit') say('Zu weit. Geh über ein Neuron dazwischen.'); else if (why === 'kreis') say('Der Faden käme im Kreis zurück. Das Signal braucht eine Richtung.'); if (why !== 'nein') A.bell(45, b.pos, .12, .3); return false; }
  const len = a.pos.distanceTo(b.pos); if (!S.def.free) S.light -= costOf(len);
  if (b.parent) detach(b.parent);
  const th = { src: a, dst: b, len, steps: stepsOf(len), grow: 0, bite: 0, biteT: .5, B: mid(a.pos, b.pos), power: 0 };
  S.threads.push(th); a.kids.push(th); b.parent = th; refresh(); S.linked++;
  A.noise(a.pos, 500, 3200, .35, .10); A.bell(b.note, b.pos, .13, 1); sparks.burst(b.pos, 14, .5, 1, .7, .45);
  if (S.phase === 'play') baseHint();
  return true;
}
function curve(th, u, o) { const a = th.src.pos, c = th.dst.pos, b = th.B, v = 1 - u; return o.set(v * v * a.x + 2 * v * u * b.x + u * u * c.x, v * v * a.y + 2 * v * u * b.y + u * u * c.y, v * v * a.z + 2 * v * u * b.z + u * u * c.z); }

function fire(n, wave, time) {
  const late = S.t - time; n.flash = 1;
  if (n.kind === 2) A.heart(n.pos, late); else if (n.kind === 1) { A.bell(n.note, n.pos, .20, 2.4, late); A.bell(n.note + 7, n.pos, .10, 2.8, late); sparks.burst(n.pos, 10, .45, 1, .62, .2, 1.4); }
  else A.bell(n.note, n.pos, .15, 1.3, late);
  if (S.phase === 'play' || S.phase === 'free') {
    S.light = Math.min(MAX_LIGHT, S.light + (n.kind === 2 ? 3 : n.kind === 1 ? 4 : 1.6)); S.wake = Math.min(100, S.wake + .7);
    if (n.kind === 1) { const w = S.waves.get(wave); if (w) { w.set(n, time); if (w.size === S.goals.length) check(w); } }
  }
  for (const th of n.kids) S.pulses.push({ th, t0: time, t1: time + th.steps * STEP, wave });
}
function check(w) {
  const ts = [...w.values()], spread = Math.max(...ts) - Math.min(...ts);
  if (S.def.sync && spread > .02) { say(`Alle Erinnerungen klingen, aber ${Math.round(spread / STEP) === 1 ? 'einen Takt' : Math.round(spread / STEP) + ' Takte'} auseinander.`, 6); S.held = 0; return; }
  const left = (S.def.hold || 1) - ++S.held;
  if (left > 0) { say(`Alle Erinnerungen sind wach. Halt das Netz noch ${left === 1 ? 'einen Herzschlag' : left + ' Herzschläge'} lang.`, 3); A.bell(62 + S.held * 5, null, .12, 2); return; }
  win();
}
function win() {
  S.phase = 'won'; S.phaseT = 0; S.stats.saved += S.goals.length; voiceText = S.def.voice; S.hint = '';
  S.shades.forEach(s => s.dying = true); S.openTo = .03 + (S.stage + 1) * .035;
  S.goals.forEach((g, i) => { sparks.burst(g.pos, 50, 1.3, 1, .68, .3, 2.2); });
  [50, 57, 62, 65, 69, 74].forEach((m, i) => setTimeout(() => A.bell(m, null, .10, 4), i * 130)); buzz(.7, 220);
}
function lose() { S.phase = 'lost'; S.phaseT = 0; S.dimTo = 1; voiceText = 'Es ist wieder eingeschlafen.'; S.hint = ''; A.setPad(.05, 0); drags.forEach(p => p.src = null); }

// ================= Hinweise =================
const inXR = () => renderer.xr.isPresenting, touch = matchMedia('(pointer:coarse)').matches;
function say(t, d = 4) { S.hint = t; S.hintT = d; }
function baseHint() {
  const d = S.def; S.hintT = 1e9;
  if (d.free) S.hint = 'Kein Ziel, kein Vergessen. Bau dir dein eigenes Instrument.';
  else if (S.stage === 0) S.hint = !S.linked ? (inXR() ? 'Zeig auf den hellen Ursprung, halt den Abzug und zieh einen Faden zum nächsten Neuron.' : 'Fass den hellen Ursprung und zieh einen Faden zum nächsten Neuron.') : 'Weiter so. Führ das Signal bis zur Erinnerung mit dem goldenen Ring.';
  else if (S.stage === 1) S.hint = 'Beide Erinnerungen sollen klingen. Lange Fäden kosten mehr Licht und klingen später.';
  else if (S.stage === 2) S.hint = inXR() ? 'Das Vergessen nagt an deinen Fäden. Zeig darauf und drück ab, oder schlag mit der Hand zu!' : `Das Vergessen nagt an deinen Fäden. ${touch ? 'Tipp' : 'Klick'} es weg!`;
  else if (S.stage === 3) S.hint = 'Jeder Knoten im Faden kostet einen Takt. Beide Erinnerungen müssen im selben Moment klingen. Ein neuer Faden ersetzt den alten.';
  else if (S.stage === 4) S.hint = 'Fünf Erinnerungen, rundherum. Halt sie vier Herzschläge lang zusammen.';
  else S.hint = 'Drei Erinnerungen, ein Augenblick.';
}

// ================= Das Vergessen =================
const tmp = new V3(), tmp2 = new V3();
function spawnShade() {
  const c = S.threads.filter(t => t.power > .5 && !S.shades.some(s => s.th === t)); if (!c.length) return;
  const th = c[Math.random() * c.length | 0], u = .3 + Math.random() * .4, to = curve(th, u, new V3()), from = to.clone().setY(0).normalize().multiplyScalar(6.5); from.y = 1 + Math.random() * 3;
  S.shades.push({ th, u, from, to, pos: from.clone(), t: 0, dur: 3.6, gnaw: false, scale: .2, seed: Math.random(), tick: 0 }); A.noise(from, 160, 60, 1.6, .35, 1.5);
}
function killShade(s, struck) {
  if (s.dying) return; s.dying = true; s.th.bite = 0; S.stats.saved++; S.light = Math.min(MAX_LIGHT, S.light + (struck ? 8 : 4));
  sparks.burst(s.pos, struck ? 60 : 34, struck ? 2.4 : 1.3, .25, .95, .9, 1); A.noise(s.pos, 2600, 200, .4, .4, 1); A.bell(81, s.pos, .12, .8);
}
function updateShades(dt) {
  const d = S.def;
  if (S.phase === 'play' && d.shades && S.threads.length > 1) { S.spawn -= dt; if (S.spawn <= 0) { S.spawn = d.shades[0] * (.75 + Math.random() * .5); if (S.shades.length < d.shades[1]) spawnShade(); } }
  for (const s of S.shades) {
    if (s.dying) { s.scale -= dt * 4; continue; }
    if (s.th.dead) { s.leave = true; s.gnaw = false; }
    if (s.leave) { s.scale -= dt * .8; s.pos.y += dt * .8; continue; }
    s.t += dt; s.scale = Math.min(1, s.scale + dt * .4);
    if (!s.gnaw) {
      const k = Math.min(1, s.t / s.dur), e = k * k * (3 - 2 * k), w = (1 - k) * .45; s.pos.lerpVectors(s.from, s.to, e);
      s.pos.x += Math.sin(s.t * 3 + s.seed * 9) * w; s.pos.y += Math.sin(s.t * 4.1 + s.seed * 5) * w; if (k >= 1) { s.gnaw = true; s.th.biteT = s.u; }
    } else {
      s.pos.copy(s.to); s.pos.x += Math.sin(s.t * 31) * .006; s.pos.y += Math.sin(s.t * 27) * .006;
      s.th.bite += dt / 5; s.tick -= dt; if (s.tick < 0) { s.tick = .28; A.noise(s.pos, 900 + Math.random() * 900, 300, .09, .28, 5); }
      if (s.th.bite >= 1 && S.phase === 'play') {
        sparks.burst(s.pos, 40, 1.1, .9, .2, .2, 1.3); A.noise(s.pos, 700, 70, .7, .6, 1); A.bell(38, s.pos, .3, 1.6); buzz(.9, 150);
        detach(s.th); S.held = 0; S.wake -= 22; S.stats.torn++; s.leave = true; s.gnaw = false; if (S.wake <= 0) lose();
      }
    }
  }
  S.shades = S.shades.filter(s => s.scale > .02);
}

// ================= Zeiger: Maus, Finger, Controller, blosse Hände =================
const ray = () => ({ o: new V3(), d: new V3(0, 0, -1), src: null, snap: null, on: false, tol: .035, tip: new V3(), hov: null });
const mouse = ray(), hands = [ray(), ray()], drags = [mouse, ...hands];
function pick(p, list, rad, tol = p.tol) {
  let b = null, bs = 1; for (const n of list) { tmp.subVectors(n.pos, p.o); const L = tmp.length(), an = p.d.angleTo(tmp) - Math.atan2(rad, L); const sc = p.xr && L < .2 ? -1 : an / tol; if (sc < bs) { bs = sc; b = n; } } return b;
}
function down(p) {
  if (S.phase === 'lost' && S.phaseT > 1.5) { load(S.stage); return true; }
  if (S.phase === 'end' && inXR() && S.phaseT > 2) { free(); return true; }
  if (S.phase !== 'play' && S.phase !== 'free') return false;
  const s = pick(p, S.shades.filter(s => !s.dying && !s.leave), .13, p.tol * 1.6); if (s) { killShade(s); buzz(.6, 60, p); return true; }
  const n = pick(p, S.neurons, .11); if (!n) return false;
  if (!n.awake) { say('Dieses Neuron schläft noch. Zieh von einem hellen aus.'); A.bell(45, n.pos, .1, .3); return true; }
  p.src = n; p.snap = null; A.bell(n.note, n.pos, .08, .5); buzz(.25, 25, p); return true;
}
function up(p) { if (!p.src) return; if (p.snap && link(p.src, p.snap)) buzz(.55, 60, p); p.src = null; p.snap = null; }
function drag(p) {
  p.hov = p.src || !p.on ? null : pick(p, S.neurons.filter(n => n.awake), .11);
  if (!p.src) return;
  const t = pick(p, S.neurons.filter(n => n !== p.src), .13, p.tol * 1.7);
  if (t && t !== p.snap) buzz(.2, 15, p); p.snap = t;
  if (t) p.tip.copy(t.pos); else {
    const r = tmp.subVectors(p.src.pos, p.o).length(); tmp2.copy(p.o).addScaledVector(p.d, r).sub(p.src.pos); if (tmp2.length() > REACH) tmp2.setLength(REACH); p.tip.lerp(tmp2.add(p.src.pos), .5);
  }
}
// ---- Maus und Finger
const look = { yaw: 0, pitch: -.03, ty: 0, tp: -.03, drag: false, x: 0, y: 0 }, ndc = new THREE.Vector2(), keys = new Set(), view = $('#view');
function aim(e) { ndc.set(e.clientX / innerWidth * 2 - 1, 1 - e.clientY / innerHeight * 2); mouse.on = true; aimNow(); }
function aimNow() { cam.updateMatrixWorld(); mouse.o.setFromMatrixPosition(cam.matrixWorld); mouse.d.set(ndc.x, ndc.y, .5).unproject(cam).sub(mouse.o).normalize(); }
view.addEventListener('pointerdown', e => { if (inXR() || !e.isPrimary) return; view.setPointerCapture(e.pointerId); mouse.tol = e.pointerType === 'touch' ? .075 : .035; aim(e); if (!down(mouse)) { look.drag = true; look.x = e.clientX; look.y = e.clientY; } });
view.addEventListener('pointermove', e => { if (inXR() || !e.isPrimary) return; aim(e); if (look.drag) { const k = cam.fov * Math.PI / 180 / innerHeight; look.ty += (e.clientX - look.x) * k; look.tp += (e.clientY - look.y) * k; look.x = e.clientX; look.y = e.clientY; } });
const release = e => { if (!e.isPrimary) return; look.drag = false; drag(mouse); up(mouse); if (e.pointerType === 'touch') mouse.on = false; };
view.addEventListener('pointerup', release); view.addEventListener('pointercancel', () => { look.drag = false; mouse.src = null; });
addEventListener('keydown', e => { if (e.key === 'm' || e.key === 'M') toggleSound(); keys.add(e.key.toLowerCase()); }); addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
function updateLook(dt) {
  const k = dt * 1.5; if (keys.has('a') || keys.has('arrowleft')) look.ty += k; if (keys.has('d') || keys.has('arrowright')) look.ty -= k; if (keys.has('w') || keys.has('arrowup')) look.tp += k * .6; if (keys.has('s') || keys.has('arrowdown')) look.tp -= k * .6;
  if (mouse.src) { const e = (v) => Math.sign(v) * Math.max(0, Math.abs(v) - .8) * 5; look.ty -= e(ndc.x) * dt; look.tp += e(ndc.y) * dt * .6; }
  look.tp = THREE.MathUtils.clamp(look.tp, -.8, .8); const f = 1 - Math.exp(-dt * 14); look.yaw += (look.ty - look.yaw) * f; look.pitch += (look.tp - look.pitch) * f;
  cam.rotation.set(look.pitch, look.yaw, 0, 'YXZ'); if (mouse.on) aimNow();
}
// ---- VR
const ctrls = [0, 1].map(i => {
  const c = renderer.xr.getController(i), p = hands[i]; p.xr = true; p.tol = .085; p.c = c; p.prev = new V3(); rig.add(c);
  c.addEventListener('connected', e => { p.src = null; p.pad = e.data.gamepad; p.on = true; p.hand = !!e.data.hand; });
  c.addEventListener('disconnected', () => { p.on = false; p.src = null; });
  c.addEventListener('selectstart', () => { aimXR(p); down(p); }); c.addEventListener('selectend', () => { aimXR(p); drag(p); up(p); }); return c;
});
function aimXR(p) { p.c.updateWorldMatrix(true, false); p.o.setFromMatrixPosition(p.c.matrixWorld); p.d.set(0, 0, -1).transformDirection(p.c.matrixWorld); }
function buzz(v, ms, p) { for (const h of p ? [p] : hands) if (h.on) { const a = h.pad?.hapticActuators?.[0]; a?.pulse?.(v, ms); } }
let settle = 0, turned = false;
function updateXR(dt) {
  if (settle && !--settle) recenter();
  for (const p of hands) {
    if (!p.on) continue; aimXR(p); const v = p.o.distanceTo(p.prev) / Math.max(dt, .001); p.prev.copy(p.o);
    // Handschlag: schnelle Bewegung durch ein Schattenwesen
    if (v > 1 && v < 20) for (const s of S.shades) if (!s.dying && p.o.distanceTo(s.pos) < .24) { killShade(s, true); buzz(1, 110, p); }
    const x = p.pad?.axes?.[2] || 0; if (Math.abs(x) > .7 && !turned) { turned = p; turn(-Math.sign(x) * Math.PI / 6); } if (turned === p && Math.abs(x) < .3) turned = false;
  }
}
const headPos = () => new V3().setFromMatrixPosition(renderer.xr.getCamera().matrixWorld);
function turn(a) { const h = headPos(); rig.position.sub(h).applyAxisAngle(new V3(0, 1, 0), a).add(h); rig.rotation.y += a; }
// Augenhöhe auf 1.5 m und Blick nach vorn, egal ob jemand sitzt oder steht
function recenter() { const c = renderer.xr.getCamera(), f = new V3(0, 0, -1).transformDirection(c.matrixWorld); turn(-Math.atan2(-f.x, -f.z)); rig.updateMatrixWorld(true); const h = new V3().setFromMatrixPosition(c.matrixWorld); const y = rig.position.y; rig.position.x -= h.x; rig.position.z -= h.z; rig.position.y = y + 1.5 - h.y; }
const hud = new Panel(scene, 1.1, .36, 1100), voice = new Panel(scene, 2.6, .5, 1300);
hud.m.visible = voice.m.visible = false; hud.m.position.set(0, .66, -1.12); hud.m.rotation.x = -.6; voice.m.position.set(0, 2.45, -3.1); voice.m.rotation.x = .22;
renderer.xr.addEventListener('sessionstart', () => { settle = 12; document.body.classList.add('xr'); hud.m.visible = voice.m.visible = true; mouse.on = false; mouse.src = null; A.startAudio(); if (S.phase === 'title') load(best); baseHint(); });
renderer.xr.addEventListener('sessionend', () => { hud.m.visible = voice.m.visible = false; rig.position.set(0, 0, 0); rig.rotation.set(0, 0, 0); cam.position.set(0, 1.5, 0); document.body.classList.remove('xr'); if (S.def && !S.demo) baseHint(); resize(); });

function wrap(x, t, w) { const o = []; let l = ''; for (const q of t.split(' ')) { if (x.measureText(l + q).width > w && l) { o.push(l.trim()); l = ''; } l += q + ' '; } o.push(l.trim()); return o; }
function drawPanels() {
  if (!inXR()) return;
  const L = Math.round(S.light), W = Math.round(S.wake / 2) * 2, day = S.day > .5, ink = day ? '#4a1020' : '#ffe6d3', txt = S.phase === 'end' ? 'Drück den Abzug, um weiterzuträumen.' : S.phase === 'lost' ? 'Drück den Abzug für einen neuen Versuch.' : S.hint;
  hud.draw([L, W, txt, day, S.def?.name].join('|'), (x, w) => {
    x.textAlign = 'center'; x.fillStyle = ink; x.font = '600 34px Hanken, sans-serif'; x.fillText(S.def?.name || '', w / 2, 44);
    x.font = '400 36px Hanken, sans-serif'; wrap(x, txt || '', w - 60).forEach((l, i) => x.fillText(l, w / 2, 104 + i * 44));
    if (S.phase !== 'play') return; const bar = (cx, name, v, c) => { x.font = '400 28px Hanken, sans-serif'; x.fillStyle = ink; x.fillText(name, cx, 296); x.fillStyle = 'rgba(255,220,200,.22)'; x.fillRect(cx - 170, 314, 340, 12); x.fillStyle = c; x.fillRect(cx - 170, 314, 340 * v / 100, 12); };
    if (S.def.shades) { bar(w / 2 - 230, 'Licht', L, '#ffc27a'); bar(w / 2 + 230, 'Wachheit', W, W < 35 ? '#ff5a4a' : '#ff9f8a'); } else bar(w / 2, 'Licht', L, '#ffc27a');
  });
  voice.draw(voiceText + day, (x, w, h) => { x.textAlign = 'center'; x.fillStyle = day ? '#5a1226' : '#fff0e0'; x.font = 'italic 300 92px Spectral, serif'; x.fillText(voiceText, w / 2, h * .6); });
}

// ================= Ablauf =================
const FINALE = [[1.5, 'Ich bin.'], [6.5, 'Ich glaube, ich bin.'], [11.5, 'Und du? Bist du auch wach?']];
function phases(dt) {
  S.phaseT += dt;
  if (S.phase === 'play') { S.stats.time += dt; S.hintT -= dt; if (S.hintT < 0) baseHint(); if (S.def.shades) S.wake -= dt * .25; if (S.wake <= 0) lose(); }
  if (S.phase === 'free') { S.hintT -= dt; if (S.hintT < 0) baseHint(); }
  if (S.phase === 'won' && S.phaseT > 6.2) { if (S.stage + 1 < STAGES.length) load(S.stage + 1); else { S.phase = 'finale'; S.phaseT = 0; S.dayTo = 1; S.openTo = .55; voiceText = ''; A.setPad(.3, 1); try { localStorage.removeItem('erster-gedanke'); } catch { } best = 0; } }
  if (S.phase === 'finale') { let v = ''; for (const [t, x] of FINALE) if (S.phaseT > t) v = x; voiceText = v; if (S.phaseT > 17) { S.phase = 'end'; S.phaseT = 0; showEnd(); } }
}
function free() { load(STAGES.length, FREE); S.phase = 'free'; S.openTo = .2; $('#end').hidden = true; }
function update(dt) {
  S.t += dt; shared.uTime.value = S.t; const ease = (r) => 1 - Math.exp(-dt * r);
  phases(dt);
  while (S.root && S.t >= S.nextBeat) {
    if (S.phase !== 'lost') { const w = ++S.wave; S.waves.set(w, new Map()); S.waves.delete(w - 4); if (w % 4 === 0) A.chord(w / 4); fire(S.root, w, S.nextBeat); } S.nextBeat += LOOP * STEP;
  }
  // Impulse in zeitlicher Reihenfolge ankommen lassen
  for (let g = 0; g < 300; g++) { let q = null; for (const p of S.pulses) if (p.t1 <= S.t && (!q || p.t1 < q.t1)) q = p; if (!q) break; S.pulses.splice(S.pulses.indexOf(q), 1); fire(q.th.dst, q.wave, q.t1); }
  updateShades(dt);
  const leaving = S.phase === 'won' && S.phaseT > 5.2 && S.stage + 1 < STAGES.length, first = S.stage === 0 && !S.linked && S.phase === 'play';
  const src = drags.map(p => p.src).find(Boolean);
  for (const n of S.neurons) {
    n.delay -= dt; const to = leaving ? 0 : n.delay < 0 ? n.size : 0; n.scale += (to - n.scale) * ease(leaving ? 6 : 4);
    n.lit += ((n.awake ? 1 : 0) - n.lit) * ease(5); n.flash = Math.max(0, n.flash - dt * 1.6);
    let hi = drags.some(p => p.hov === n || p.snap === n) ? 1 : 0; if (src && n !== src && !canLink(src, n)) hi = Math.max(hi, .4 + .15 * Math.sin(S.t * 6)); n.hi += (hi - n.hi) * ease(12);
  }
  for (const t of S.threads) { t.grow = Math.min(1, t.grow + dt * 3); t.power += ((t.src.awake ? 1 : 0) - t.power) * ease(5); if (!S.shades.some(s => s.th === t && s.gnaw)) t.bite = Math.max(0, t.bite - dt * 2); }
  // Himmel
  S.open += (S.openTo - S.open) * ease(.6); S.day += (S.dayTo - S.day) * ease(.45); S.dim += (S.dimTo - S.dim) * ease(1.2); shared.uOpen.value = S.open * (1 - S.dim); shared.uDay.value = S.day;
  const k = Math.min(1, Math.max(0, (S.open - .03) / .21)); ['cA', 'cB', 'cC', 'cL'].forEach((c, i) => shared[c].value.copy(DUSK[i]).lerp(DAWN[i], k).lerp(NOON[i], S.day).lerp(SLEEP[i], S.dim * .85));
  // Zeichnen
  neuronView.update(S.neurons); shadeView.update(S.shades);
  threadView.begin(); halo.begin(); darkHalo.begin(); const fade = leaving ? Math.max(0, 1 - (S.phaseT - 5.2) * 1.6) : 1;
  const active = new Map(S.pulses.map(p => [p.th, (S.t - p.t0) / (p.t1 - p.t0)]));
  for (const t of S.threads) { const u = active.get(t) ?? -1; threadView.push(t.src.pos, t.B, t.dst.pos, t.grow, u, t.bite, t.power, t.biteT, t.steps, 0, fade); if (u >= 0) halo.push(curve(t, u, tmp), .11, 1, .66, .34, .9); }
  for (const n of S.neurons) {
    const s = n.scale; if (s < .02) continue; halo.push(n.pos, s * (.24 + .28 * n.flash), 1, .48, .3, .22 * n.lit + .6 * n.flash + .25 * n.hi);
    if (n.kind === 1) { halo.push(n.pos, s * (.225 + .012 * Math.sin(S.t * 2.6)), 1, .72, .25, 1.55 + .4 * n.lit); if (n.flash > 0) halo.push(n.pos, s * (.25 + (1 - n.flash) * .5), 1, .72, .3, 1 + n.flash * .9); }
    if (n.kind === 2) halo.push(n.pos, s * .42, 1, .62, .38, .35 + .4 * n.flash);
  }
  for (const s of S.shades) darkHalo.push(s.pos, .26 * s.scale, .0, .02, .025, .85), s.gnaw && halo.push(s.pos, .2 + .015 * Math.sin(S.t * 12), .25, .95, .9, 1.5);
  for (const p of drags) if (p.src) {
    const why = p.snap ? canLink(p.src, p.snap) : '', bad = p.snap ? !!why : false, l = p.src.pos.distanceTo(p.tip);
    threadView.push(p.src.pos, mid(p.src.pos, p.tip), p.tip, 1, -1, 0, 1, .5, stepsOf(l), bad ? 2 : 1, 1); halo.push(p.tip, .09, 1, bad ? .2 : .8, bad ? .2 : .5, .9);
  }
  if (inXR()) for (const p of hands) if (p.on) { halo.push(p.o, .05, 1, .8, .6, 1); for (let i = 1; i < 14; i++) halo.push(tmp.copy(p.o).addScaledVector(p.d, i * .11), .010, 1, .75, .55, .8 * (1 - i / 14)); }
  if (first) { const nb = S.root.near.slice().sort((a, b) => a.d - b.d || a.pos.y - b.pos.y).find(n => n.d >= 1) || S.neurons[1], u = (S.t * .45) % 1.25; if (u < 1) halo.push(tmp.lerpVectors(S.root.pos, nb.pos, u * u * (3 - 2 * u)), .10, 1, .85, .6, .9 * Math.sin(u * 3.14)); }
  threadView.end(); halo.end(); darkHalo.end();
}

// ---- Vorführung hinter dem Titel
let demoT = 0, demoQ = [];
function startDemo() { S.demo = true; load(4); S.phase = 'title'; S.openTo = .05; S.hint = ''; shortest(S.neurons, S.root); demoQ = S.neurons.filter(n => n.via).sort((a, b) => a.d - b.d); demoT = 1.5; }
function demo(dt) { demoT -= dt; if (demoT < 0 && demoQ.length) { const n = demoQ.shift(); S.light = 100; link(n.via, n); demoT = .5; } look.ty = Math.sin(S.t * .12) * .16; }

// ================= Oberfläche =================
function text(el, t) { if (el.textContent !== t) el.textContent = t; }
function drawDom() {
  const g = S.phase !== 'title', b = document.body.classList; b.toggle('playing', g && S.phase !== 'end'); b.toggle('day', S.day > .5); b.toggle('quiet', S.phase === 'won' || S.phase === 'finale');
  if (!g) return; text($('#stage'), S.def.name); text($('#hint'), S.phase === 'lost' ? `${touch ? 'Tippen' : 'Klicken'} für einen neuen Versuch` : S.hint); text($('#voice'), voiceText); $('#voice').classList.toggle('on', !!voiceText);
  $('#light').style.transform = `scaleX(${S.light / 100})`; $('#wake').style.transform = `scaleX(${S.wake / 100})`; $('#mWake').hidden = !S.def.shades; $('#mLight').hidden = !!S.def.free; $('#mWake').classList.toggle('low', S.wake < 35);
}
function showEnd() { const s = S.stats, m = Math.floor(s.time / 60), q = Math.round(s.time % 60); $('#stats').textContent = `Wach nach ${m ? m + ' min ' : ''}${q} s. ${s.torn === 0 ? 'Kein Faden ist gerissen.' : s.torn === 1 ? 'Ein Faden ist gerissen.' : s.torn + ' Fäden sind gerissen.'}`; $('#end').hidden = false; }
function begin(i) { A.startAudio(); S.demo = false; $('#title').hidden = true; $('#end').hidden = true; look.ty = 0; look.tp = -.06; S.stats = { time: 0, torn: 0, saved: 0 }; load(i); resize(); }
let quiet = false; function toggleSound() { quiet = !quiet; A.setMuted(quiet); $('#sound').textContent = quiet ? 'Ton an' : 'Ton aus'; }
$('#play').onclick = () => begin(0); $('#resume').onclick = () => begin(best); $('#sound').onclick = toggleSound; $('#retry').onclick = () => { if (S.phase === 'free') free(); else if (S.phase === 'play' || S.phase === 'lost') load(S.stage); };
$('#free').onclick = free; $('#again').onclick = () => begin(0);
if (best > 0) { $('#resume').hidden = false; $('#resume').textContent = `Weiter bei «${STAGES[best].name}»`; }
async function enterVR() {
  if (inXR()) return; A.startAudio(); try {
    const s = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'] });
    if (S.demo || S.phase === 'title') begin(best); await renderer.xr.setSession(s);
  } catch (e) { $('#vrnote').textContent = 'VR liess sich nicht starten: ' + (e.message || e); }
}
document.querySelectorAll('.vr').forEach(b => b.onclick = enterVR);
(async () => {
  let ok = false; try { ok = !!navigator.xr && await navigator.xr.isSessionSupported('immersive-vr'); } catch { }
  document.querySelectorAll('.vr').forEach(b => b.hidden = !ok); if (ok) $('#play').classList.remove('main');
  $('#vrnote').textContent = ok ? 'Im Sitzen oder Stehen spielbar, mit Controllern oder blossen Händen.' : 'Für VR öffnest du diese Seite im Browser deiner VR-Brille.';
})();
function resize() { if (inXR()) return; renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(innerWidth, innerHeight, false); cam.aspect = innerWidth / innerHeight; cam.fov = cam.aspect < 1 ? 82 : 62; if (S.phase === 'title') cam.setViewOffset(innerWidth, innerHeight, cam.aspect > 1 ? -innerWidth * .23 : 0, innerHeight * (cam.aspect > 1 ? .06 : .2), innerWidth, innerHeight); else cam.clearViewOffset(); cam.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();
document.addEventListener('visibilitychange', () => A.suspend(document.hidden && !inXR()));

const db = new THREE.Vector2(), F = new V3(), U = new V3(), P = new V3();
function frame(dt) {
  if (inXR()) updateXR(dt); else updateLook(dt); if (S.demo) demo(dt); drags.forEach(drag);
  update(dt); drawPanels(); if (!inXR()) drawDom();
  renderer.getDrawingBufferSize(db); shared.uPx.value = inXR() ? (renderer.xr.getCamera().cameras[0]?.viewport?.w || 1600) : db.y;
  const c = inXR() ? renderer.xr.getCamera() : cam; P.setFromMatrixPosition(c.matrixWorld); F.set(0, 0, -1).transformDirection(c.matrixWorld); U.set(0, 1, 0).transformDirection(c.matrixWorld); A.listener(P, F, U);
  renderer.render(scene, cam);
}
document.fonts?.load('italic 300 20px Spectral'); document.fonts?.load('600 20px Hanken');
startDemo(); resize(); document.body.classList.add('ready');
let last = 0; const loop = t => { const dt = Math.min(.05, (t - last) / 1000 || .016); last = t; frame(dt); };
renderer.setAnimationLoop(loop);
// Für Tests und Neugierige in der Konsole
window.gedanke = { S, cam, hands, renderer, Q: THREE.Quaternion, sim: dt => { if (S.demo) demo(dt); update(dt); drawDom(); }, STAGES, load, link, layout, shortest, begin, free, frame, look, rig, stop: () => renderer.setAnimationLoop(null), go: () => renderer.setAnimationLoop(loop), info: renderer.info, killShade, solveSync };
