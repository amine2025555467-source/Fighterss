/* NEO CLASH '98 : prototype de combat 2D en ligne, en un seul fichier.
   Installation : npm install express ws
   Lancement    : node server.js   puis ouvrir http://localhost:3000
   En ligne     : node server.js --online   (adresse publique temporaire, via ssh et localhost.run)
   Hébergement  : serveur Node avec WebSockets (GitHub Pages ne peut pas l'exécuter).
   Render, sans package.json :  runtime Node
                                Build Command : npm install express@4 ws@8
                                Start Command : node server.js */
const express = require('express');
const { spawn } = require('child_process');
let publicUrl = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '';
const http = require('http');
const { WebSocketServer } = require('ws');

const NAMES = ['KYO', 'IORI', 'TERRY', 'MAI', 'CLARK', 'ATHENA'];
const L = 1, R = 2, U = 4, D = 8, P = 16, K = 32, S = 64, M = 128;
const WORLD = 900, FREE = ['idle', 'walk', 'crouch', 'block'];

/* ---------- Simulation (autorité serveur, 60 Hz) ---------- */
const fighter = (c, side) => ({ c, x: side ? 570 : 330, y: 0, vx: 0, vy: 0, d: side ? -1 : 1,
  hp: 100, pw: 0, st: 'idle', t: 0, stun: 0, done: false, low: false, air: false });

function newGame(teams) {
  const g = { teams, idx: [0, 0], wins: [0, 0], round: 1, f: [], shots: [], ev: [], prev: [0, 0], freeze: 0 };
  g.f = [fighter(teams[0][0], 0), fighter(teams[1][0], 1)];
  startRound(g);
  return g;
}
function startRound(g) { g.phase = 'intro'; g.pt = 0; g.time = 60 * 60; g.shots = []; g.freeze = 0; }
function set(f, st) { f.st = st; f.t = 0; f.done = false; }
function addPower(f, n) { f.pw = Math.min(100, f.pw + n); }

function hit(g, a, b, dmg, kb, level, raw) {
  if (g.phase === 'ko' || ['roll', 'down', 'thrown'].includes(b.st)) return false;
  const inp = g.prev[g.f.indexOf(b)];
  const back = inp & (a.x < b.x ? R : L);
  const guard = !raw && back && b.y === 0 && FREE.includes(b.st) &&
    !(level === 'low' && !(inp & D)) && !(level === 'high' && (inp & D));
  b.hp = Math.max(0, b.hp - (guard ? dmg * 0.12 : dmg));
  set(b, guard ? 'block' : 'hurt');
  b.stun = guard ? 12 : 20;
  b.low = !!(guard && (inp & D));
  b.vx = a.d * (guard ? kb * 0.6 : kb);
  addPower(a, dmg * 0.9); addPower(b, dmg * 0.6);
  g.freeze = Math.max(g.freeze, guard ? 4 : 7);
  g.ev.push([guard ? 'guard' : 'hit', (a.x + b.x) / 2, 250 + b.y]);
  if (b.hp <= 0) { set(b, 'down'); b.vy = -9; b.vx = a.d * 5; g.freeze = 30; }
  return true;
}
// boîte d'attaque : distance devant l'attaquant [x0,x1], hauteur au-dessus du sol [h0,h1]
function box(a, b, x0, x1, h0, h1) {
  const dx = (b.x - a.x) * a.d, base = -b.y, top = base + (b.st === 'crouch' || b.low ? 58 : 96);
  const h = -a.y;
  return dx + 18 >= x0 && dx - 18 <= x1 && top >= h + h0 && base <= h + h1;
}
function shoot(g, i, o) {
  const f = g.f[i];
  g.shots.push({ o: i, c: f.c, x: f.x + f.d * 30, y: 265 + f.y, vx: f.d * 6, t: 0, a: 0, amp: 0, dmg: 10, ...o });
}

function superMove(g, i) {
  const f = g.f[i], o = g.f[1 - i], t = f.t, dist = (o.x - f.x) * f.d;
  const boom = () => g.ev.push(['boom', o.x, 260 + o.y]);
  if (f.c === 0) {                       // Kyo : mur de flammes
    if (t >= 12 && t <= 60 && t % 10 === 2) { if (box(f, o, 0, 240, 0, 150)) hit(g, f, o, 8, 4, 'mid'); }
    if (t > 75) set(f, 'idle');
  } else if (f.c === 1) {                // Iori : ruée de griffes puis explosion
    f.vx = t < 40 && dist > 45 ? f.d * 11 : 0;
    if (t % 6 === 0 && t < 42 && box(f, o, 0, 65, 0, 100)) hit(g, f, o, 4, 1, 'mid');
    if (t === 46 && box(f, o, -20, 110, 0, 130) && hit(g, f, o, 20, 10, 'mid')) boom();
    if (t > 70) set(f, 'idle');
  } else if (f.c === 2) {                // Terry : geysers au sol
    if (t >= 14 && t <= 50 && t % 12 === 2) {
      const n = (t - 14) / 12, gx = 60 + n * 70;
      g.ev.push(['geyser', f.x + f.d * gx, 320]);
      if (box(f, o, gx - 35, gx + 35, 0, 210)) hit(g, f, o, 17, 3, 'low');
    }
    if (t > 70) set(f, 'idle');
  } else if (f.c === 3) {                // Mai : plongeon enflammé
    if (t === 1) { f.vy = -15; f.vx = 0; }
    if (t === 20) { f.vy = 5; f.vx = f.d * 14; }
    if (t > 20 && !f.done && box(f, o, -20, 60, -20, 90)) f.done = hit(g, f, o, 38, 11, 'high');
    if (t > 22 && f.y === 0) { f.vx = 0; set(f, 'idle'); }
  } else if (f.c === 4) {                // Clark : chope imparable
    f.vx = t < 30 ? f.d * 10 : 0;
    if (t < 30 && Math.abs(o.x - f.x) < 50 && o.y === 0 && !['roll', 'down'].includes(o.st)) {
      f.vx = 0; set(f, 'grab'); set(o, 'thrown'); g.freeze = 10;
    } else if (t > 45) set(f, 'idle');
  } else {                               // Athena : sphères psychiques
    if (t >= 10 && t <= 50 && t % 8 === 2) shoot(g, i, { dmg: 8, amp: 55, a: t, vx: f.d * 5 });
    if (t > 65) set(f, 'idle');
  }
}

function control(g, i, inp, press) {
  const f = g.f[i], o = g.f[1 - i];
  f.d = o.x >= f.x ? 1 : -1;
  f.low = false; f.vx = 0;
  if ((press & M) && f.pw >= 100) {
    f.pw = 0; set(f, 'super'); g.freeze = 30; g.ev.push(['flash', f.c]);
  } else if (press & S) {
    if (inp & (L | R)) { set(f, 'roll'); f.vx = (inp & R ? 1 : -1) * 7; }
    else set(f, 'special');
  } else if (press & (P | K)) {
    f.low = !!(inp & D); f.air = false; set(f, press & P ? 'punch' : 'kick');
  } else if (inp & U) {
    set(f, 'jump'); f.vy = -13; f.vx = inp & L ? -4 : inp & R ? 4 : 0;
  } else {
    const st = inp & D ? 'crouch' : inp & (L | R) ? 'walk' : 'idle';
    if (st !== f.st) set(f, st);
    f.low = st === 'crouch';
    if (st === 'walk') f.vx = inp & L ? -3 : 3;
  }
}

function step(g, inputs, live) {
  g.f.forEach((f, i) => {
    const inp = live ? inputs[i] : 0, press = inp & ~g.prev[i], o = g.f[1 - i];
    g.prev[i] = inp; f.t++;
    if (f.st === 'thrown' && o.st !== 'grab') { set(f, 'idle'); f.y = 0; }
    if (FREE.includes(f.st) && !f.stun && f.y === 0) { if (live) control(g, i, inp, press); else { f.vx = 0; if (f.st !== 'idle') set(f, 'idle'); } }
    else if (f.st === 'hurt' || f.st === 'block') {
      f.vx *= 0.85; if (--f.stun <= 0) { f.stun = 0; set(f, 'idle'); }
    } else if (f.st === 'jump' && (press & (P | K))) { f.air = true; set(f, press & P ? 'punch' : 'kick'); }
    else if (f.st === 'punch' || f.st === 'kick') {
      const k = f.st === 'kick', start = k ? 9 : 4, end = start + (f.air ? 16 : 5);
      if (!f.air) f.vx = 0;
      if (!f.done && f.t >= start && f.t < end) {
        const h = f.air ? [-10, 60] : f.low ? (k ? [0, 20] : [28, 52]) : (k ? [30, 75] : [55, 82]);
        if (box(f, o, 8, k ? 72 : 56, ...h))
          f.done = hit(g, f, o, k ? 11 : 6, k ? 7 : 4, f.air ? 'high' : f.low && k ? 'low' : 'mid');
      }
      if (!f.air && f.t > (k ? 27 : 16)) set(f, 'idle');
    } else if (f.st === 'special') {
      const ranged = [1, 2, 5].includes(f.c);
      if (ranged) { f.vx = 0; if (f.t === 12) shoot(g, i, f.c === 2 ? { y: 305 } : {}); }
      else {
        f.vx = f.t > 8 && f.t < 24 ? f.d * 7 : 0;
        if (!f.done && f.t > 8 && f.t < 26 && box(f, o, 0, 62, 15, 90)) f.done = hit(g, f, o, 13, 9, 'mid');
      }
      if (f.t > 40) set(f, 'idle');
    } else if (f.st === 'roll') { if (f.t > 24) set(f, 'idle'); }
    else if (f.st === 'super') superMove(g, i);
    else if (f.st === 'grab') {
      o.x = f.x + f.d * 30;
      o.y = f.t < 30 ? -f.t * 6 : Math.min(0, -180 + (f.t - 30) * 15);
      if (f.t === 42) {
        set(o, 'idle'); o.y = 0; hit(g, f, o, 38, 8, 'mid', true);
        g.ev.push(['boom', o.x, 310]); set(f, 'idle');
      }
    }
    const diving = f.st === 'super' && f.c === 3 && f.t >= 20;
    if (f.st !== 'thrown' && (f.y < 0 || f.vy < 0)) {
      if (!diving) f.vy += 0.7;
      f.y += f.vy;
      if (f.y >= 0) {
        f.y = 0; f.vy = 0; f.vx = 0;
        if (f.st === 'jump' || f.air) { f.air = false; if (f.st !== 'down' && f.st !== 'hurt') set(f, 'idle'); }
      }
    }
    if (f.st === 'down' && f.y === 0) f.vx *= 0.9;
    f.x = Math.max(30, Math.min(WORLD - 30, f.x + f.vx));
    f.x = Math.max(o.x - 560, Math.min(o.x + 560, f.x));
  });
  const [a, b] = g.f, gap = b.x - a.x;
  if (Math.abs(gap) < 34 && a.y === 0 && b.y === 0 && !g.f.some(f => ['roll', 'grab', 'thrown'].includes(f.st))) {
    const push = (34 - Math.abs(gap)) / 2 * (gap >= 0 ? 1 : -1);
    a.x -= push; b.x += push;
  }
  g.shots = g.shots.filter(s => {
    s.x += s.vx; s.t++;
    const o = g.f[1 - s.o], y = s.y + Math.sin((s.t + s.a) / 5) * s.amp * Math.min(1, s.t / 20);
    s.py = y;
    const top = 320 + o.y - (o.low ? 58 : 96);
    if (Math.abs(o.x - s.x) < 28 && y > top - 10 && y < 330 + o.y &&
        hit(g, g.f[s.o], o, s.dmg, 4, s.y > 290 ? 'low' : 'mid')) return false;
    return s.x > 0 && s.x < WORLD && s.t < 180;
  });
}

function tick(g, inputs) {
  g.pt++;
  if (g.phase === 'intro') { if (g.pt > 110) { g.phase = 'fight'; g.pt = 0; } return; }
  if (g.phase === 'over') return;
  if (g.freeze > 0) { g.freeze--; return; }
  if (g.phase === 'fight') {
    step(g, inputs, true);
    if (--g.time <= 0 || g.f.some(f => f.hp <= 0)) { g.phase = 'ko'; g.pt = 0; g.ev.push(['ko']); }
  } else {
    if (g.pt % 3 === 0) step(g, inputs, false);   // ralenti K.O.
    if (g.pt > 200) endRound(g);
  }
}
function endRound(g) {
  const [a, b] = g.f;
  const lost = [a.hp <= b.hp, b.hp <= a.hp];
  const team = g.teams[0].length > 1;
  lost.forEach((l, i) => { if (l) { g.wins[1 - i]++; if (team) g.idx[i]++; } });
  const out = [0, 1].map(i => team ? g.idx[i] >= 3 : g.wins[1 - i] >= 2);
  if (out[0] || out[1]) {
    g.phase = 'over';
    g.winner = out[0] && out[1] ? -1 : out[0] ? 1 : 0;
    return;
  }
  g.f = g.f.map((f, i) => {
    const n = fighter(g.teams[i][team ? g.idx[i] : 0], i);
    n.pw = f.pw;
    if (team && !lost[i]) n.hp = Math.min(100, f.hp + 20);
    return n;
  });
  g.round++; startRound(g);
}

function cpu(g, room) {
  const me = g.f[1], o = g.f[0], dist = Math.abs(o.x - me.x);
  const toward = o.x < me.x ? L : R, away = toward === L ? R : L, r = Math.random();
  if (++room.think % 9) return room.ai & ~(P | K | S | M);
  if (me.pw >= 100 && dist < 220) return M;
  if (['punch', 'kick', 'super'].includes(o.st) && dist < 110 && r < 0.55) return away | (r < 0.25 ? D : 0);
  if (dist > 180) return r < 0.12 ? S : r < 0.2 ? toward | U : toward;
  if (dist > 70) return r < 0.1 ? S | toward : toward;
  return r < 0.3 ? P : r < 0.5 ? K : r < 0.6 ? K | D : r < 0.75 ? away : r < 0.8 ? S : 0;
}

/* ---------- Client (envoyé tel quel au navigateur) ---------- */
function client(NAMES) {
  const $ = id => document.getElementById(id);
  const cv = $('c'), x = cv.getContext('2d');
  x.imageSmoothingEnabled = false;
  // peau, cheveux, haut, bas, accent
  const PAL = [['#f0b888', '#3a2418', '#e8e8e8', '#26305c', '#e03020'], ['#e8c0a0', '#d01838', '#33244a', '#b01830', '#eee'],
    ['#f0b080', '#f8d048', '#d82828', '#2858b0', '#fff'], ['#f8c8a0', '#6a2c18', '#e82838', '#e82838', '#fff'],
    ['#d89868', '#c8a860', '#48683a', '#38502c', '#222'], ['#f8c8a8', '#8838b8', '#f05080', '#fff', '#40c0e0']];
  let ws, S0 = null, me = 0, team = [], size = 1, fx = [], flash = 0, flashColor = '#fff', shake = 0, clock = 0;

  const SUPERS = ['MUR DE FLAMMES', 'GRIFFES VIOLETTES', 'GEYSER D’ÉNERGIE', 'PLONGEON ARDENT', 'CHOPE TITAN', 'SPHÈRES PSY'];
  let ac, out, noiseBuf, muted = false, beat = 0, nextNote = 0, banner = null, last = null;
  let trail = [[], []], ghost = [100, 100], combo = [{ n: 0, t: 0 }, { n: 0, t: 0 }];
  const CHAT = ['GG !', 'Bien joué !', 'Encore !', 'Prêt pour la revanche !'];
  let pseudos = ['', ''], bubble = null, choosing = false, link = '';
  function audio() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!ac) {
      ac = new AC(); out = ac.createGain(); out.gain.value = muted ? 0 : 0.6; out.connect(ac.destination);
      noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ac.state !== 'running') ac.resume();
  }
  function env(node, at, dur, vol) {
    const g = ac.createGain();
    g.gain.setValueAtTime(vol, at); g.gain.exponentialRampToValueAtTime(0.001, at + dur);
    node.connect(g); g.connect(out); node.start(at); node.stop(at + dur);
  }
  function tone(freq, dur, vol, type = 'square', to = freq, delay = 0) {
    if (!ac) return;
    const o = ac.createOscillator(), at = ac.currentTime + delay;
    o.type = type; o.frequency.setValueAtTime(freq, at); o.frequency.exponentialRampToValueAtTime(to, at + dur);
    env(o, at, dur, vol);
  }
  function noise(dur, vol, freq, delay = 0) {
    if (!ac) return;
    const n = ac.createBufferSource(), f = ac.createBiquadFilter();
    n.buffer = noiseBuf; f.type = 'bandpass'; f.frequency.value = freq; n.connect(f);
    const g = ac.createGain(), at = ac.currentTime + delay;
    g.gain.setValueAtTime(vol, at); g.gain.exponentialRampToValueAtTime(0.001, at + dur);
    f.connect(g); g.connect(out); n.start(at); n.stop(at + dur);
  }
  const SFX = {
    punch: () => noise(0.09, 0.35, 1800), kick: () => noise(0.14, 0.45, 900),
    jump: () => tone(220, 0.14, 0.12, 'square', 520), roll: () => noise(0.3, 0.25, 500),
    land: () => noise(0.08, 0.3, 200), special: () => tone(600, 0.3, 0.18, 'sawtooth', 120),
    hit: () => { noise(0.14, 0.9, 700); tone(160, 0.14, 0.45, 'square', 50); },
    guard: () => { tone(900, 0.07, 0.2, 'square', 700); noise(0.05, 0.3, 3000); },
    flash: () => [0, 1, 2, 3, 4].forEach(i => tone(220 * 1.33 ** i, 0.18, 0.2, 'sawtooth', 440 * 1.33 ** i, i * 0.06)),
    boom: () => { noise(0.8, 1, 150); tone(110, 0.8, 0.6, 'sawtooth', 30); },
    geyser: () => { noise(0.4, 0.6, 1200); tone(100, 0.4, 0.3, 'sawtooth', 600); },
    ko: () => { noise(1.2, 0.8, 300); tone(440, 1.4, 0.4, 'sawtooth', 55); },
    round: () => [392, 392, 523].forEach((f, i) => tone(f, 0.18, 0.25, 'square', f, i * 0.16)),
    fight: () => { tone(784, 0.4, 0.3); tone(523, 0.4, 0.25); },
    win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.3, 0.25, 'square', f, i * 0.15))
  };
  // musique originale en boucle : basse, mélodie et batterie
  setInterval(() => {
    if (!ac || !S0 || muted || S0.ph === 'over') return;
    if (nextNote < ac.currentTime) nextNote = ac.currentTime;
    while (nextNote < ac.currentTime + 0.15) {
      const d = nextNote - ac.currentTime, i = beat % 64, root = [110, 87.3, 98, 82.4][i >> 4];
      if (i % 2 === 0) tone(root * (i % 8 === 6 ? 2 : 1), 0.11, 0.14, 'sawtooth', root, d);
      const note = [4, 0, 4.76, 0, 6, 0, 4.76, 4, 0, 3, 0, 4, 0, 0, 0, 0][i % 16];
      if (note && i > 15) tone(root * note, 0.16, 0.05, 'square', root * note, d);
      if (i % 8 === 0) tone(150, 0.12, 0.35, 'sine', 40, d);
      if (i % 8 === 4) noise(0.1, 0.22, 1500, d);
      if (i % 2) noise(0.03, 0.08, 8000, d);
      beat++; nextNote += 0.105;
    }
  }, 40);
  function dust(px, n) {
    while (n--) fx.push({ x: px + Math.random() * 30 - 15, y: 316, vx: Math.random() * 4 - 2, vy: -Math.random() * 1.5, life: 16, col: '#d8b890' });
  }
  // sons et poussière déduits des changements d'état entre deux images du serveur
  function react(m) {
    if (!last || last.round !== m.round) { ghost = [100, 100]; combo.forEach(c => c.n = c.t = 0); SFX.round(); }
    if (last) {
      m.f.forEach((f, i) => {
        const p = last.f[i];
        if (f.st !== p.st && SFX[f.st] && f.st !== 'guard') SFX[f.st]();
        if (f.y === 0 && p.y < 0) { SFX.land(); dust(f.x, 10); }
        if (f.st === 'roll' && f.t % 4 === 0) dust(f.x, 2);
        if (f.hp < p.hp && f.st !== 'block') { const c = combo[1 - i]; c.n = c.t > 0 ? c.n + 1 : 1; c.t = 60; }
        if (f.st === 'super' && p.st !== 'super') banner = { s: SUPERS[f.c], t: 70 };
      });
      if (last.ph === 'intro' && m.ph === 'fight') SFX.fight();
      if (last.ph !== 'over' && m.ph === 'over') SFX.win();
    }
    last = m;
  }

  function rect(c, px, py, w, h, col) { c.fillStyle = col; c.fillRect(Math.round(px), Math.round(py), w, h); }
  // membre en « pixels » avec contour noir
  function limb(c, x1, y1, x2, y2, w, col) {
    for (const [pad, color] of [[1, '#140c18'], [0, col]])
      for (let i = 0; i <= 10; i++)
        rect(c, x1 + (x2 - x1) * i / 10 - w / 2 - pad, y1 + (y2 - y1) * i / 10 - w / 2 - pad, w + pad * 2, w + pad * 2, color);
  }
  // sprite procédural dessiné en demi-résolution, pieds en (0,0)
  function sprite(c, f, px, py, scale) {
    const [skin, hair, top, pants, acc] = PAL[f.c], t = f.t, st = f.st;
    c.save(); c.translate(Math.round(px), Math.round(py)); c.scale(f.d * scale, scale);
    if (st === 'roll') { c.translate(0, -14); c.rotate(t * 0.55); c.translate(0, 20); }
    if (st === 'down' || st === 'thrown') { c.translate(0, -5); c.rotate(st === 'down' ? -1.45 : 2.6); }
    const crouch = st === 'crouch' || f.low || st === 'roll';
    const b = st === 'idle' ? Math.round(Math.sin(t / 9)) : 0;
    const hip = (crouch ? -12 : -22) + b, sh = hip - 15, lean = st === 'hurt' ? -5 : st === 'super' || st === 'special' ? 3 : 0;
    let lf = [-8, 0], rf = [8, 0], lh = [3, sh + 9], rh = [10, sh + 4];
    if (st === 'walk') { const s = Math.sin(t / 5) * 7; lf = [-s, -Math.max(0, s / 3)]; rf = [s, -Math.max(0, -s / 3)]; }
    if (st === 'jump' || f.y < 0) { lf = [-7, -8]; rf = [6, -12]; }
    if (st === 'idle') { lh = [3, sh + 9 - b]; rh = [10, sh + 4 + b * 2]; }
    if (st === 'walk') { const a = Math.sin(t / 5) * 4; lh = [3 + a, sh + 9]; rh = [10 - a, sh + 5]; }
    if (st === 'punch') {
      const e = f.y < 0 ? 1 : t < 4 ? -0.35 : t < 10 ? 1 : Math.max(0, 1 - (t - 10) / 6);
      rh = [6 + 20 * e, sh + 4 - e]; lh = [3 - e * 6, sh + 8]; rf = [8 + Math.max(0, e) * 4, rf[1]];
    }
    if (st === 'kick') {
      const e = f.y < 0 ? 1 : t < 9 ? t / 30 : t < 15 ? 1 : Math.max(0, 1 - (t - 15) / 12);
      rf = [8 + 20 * e, rf[1] + ((f.low ? -2 : hip + 1) - rf[1]) * e]; rh = [10 - 17 * e, sh + 5]; lh = [3 + 8 * e, sh + 7];
    }
    if (st === 'win') { const j = Math.abs(Math.sin(clock / 12)) * 4; rh = [9, sh - 16 - j]; lh = [-9, sh + 8]; }
    if (st === 'block') { lh = [8, sh - 2]; rh = [10, sh + 5]; }
    if (st === 'special' || st === 'super' || st === 'grab') { rh = [21, sh + (st === 'grab' ? -9 : 5)]; lh = [17, sh + (st === 'grab' ? -9 : 9)]; }
    const big = f.c === 4 ? 2 : 0, girl = f.c === 3 || f.c === 5;
    limb(c, lean, sh + 2, lh[0] - 4, lh[1], 3 + big, skin);
    for (const [ox, ft] of [[-3, lf], [3, rf]]) {
      const reach = Math.abs(ft[0] - ox) > 18, kx = (ox + ft[0]) / 2 + (reach ? 0 : crouch ? 8 : 2), ky = (hip + ft[1] - 3) / 2;
      limb(c, ox, hip, kx, ky, 5 + big, f.c === 3 ? skin : pants);
      limb(c, kx, ky, ft[0], ft[1] - 3, 4 + big, f.c === 3 ? skin : pants);
    }
    for (const ft of [lf, rf]) limb(c, ft[0], ft[1] - 2, ft[0] + 3, ft[1] - 2, 4, f.c === 5 || f.c === 3 ? acc : '#382830');
    limb(c, 0, hip - 1, lean, sh + 3, (girl ? 9 : 11) + big * 2, top);
    rect(c, -5, hip - 2, 11, 2, acc);
    if (f.c === 0) rect(c, lean - 1, sh + 2, 4, 10, '#222');
    if (f.c === 1) { limb(c, -4, hip + 3, 4, hip + 3, 1, '#d83040'); rect(c, lean - 2, sh, 5, 5, '#eee'); }
    if (f.c === 2) rect(c, lean - 2, sh + 1, 5, 11, '#fff');
    if (f.c === 3) limb(c, 0, hip, -4, hip + 9, 4, '#fff');
    if (f.c === 5) limb(c, -5, hip + 2, 5, hip + 2, 5, '#fff');
    const hx = lean + 1, hy = sh - 7;
    if (f.c === 5) limb(c, hx - 4, hy, hx - 9, hy + 18, 6, hair);
    if (f.c === 3 || f.c === 2) limb(c, hx - 5, hy - 3, hx - 13, hy + 8 + Math.sin(clock / 8) * 2, 4, hair);
    limb(c, hx, hy, hx, hy + 2, 8, skin);
    rect(c, hx - 5, hy - 6, 11, 4, f.c === 2 ? '#d82828' : f.c === 4 ? top : hair);
    rect(c, hx - 6, hy - 4, 4, 9, hair);
    rect(c, hx + 2, hy, 2, 2, '#201010');
    if (f.c === 0) rect(c, hx - 5, hy - 3, 11, 2, '#fff');
    if (f.c === 1) rect(c, hx + 1, hy - 3, 5, 7, hair);
    if (f.c === 2 || f.c === 4) rect(c, hx + 4, hy - 3, 5, 2, f.c === 2 ? '#d82828' : top);
    if (f.c === 4) rect(c, hx, hy - 1, 6, 3, '#111');
    limb(c, lean, sh + 2, rh[0], rh[1], 3 + big, f.c < 2 ? top : skin);
    limb(c, rh[0], rh[1], rh[0] + 1, rh[1], 4 + big, f.c === 4 || f.c === 2 ? '#382830' : skin);
    if (f.c === 3 && (st === 'punch' || st === 'special')) for (let i = -2; i <= 2; i++) limb(c, rh[0], rh[1], rh[0] + 8, rh[1] + i * 4, 1, '#fff');
    c.restore();
  }
  function flames(px, py, w, h, cols) {
    for (let i = 0; i < w / 4; i++) {
      const fh = h * (0.45 + Math.random() * 0.55);
      cols.forEach((col, k) => rect(x, px + i * 4 + k, py - fh * (1 - k * 0.3), 6 - k, fh * (1 - k * 0.3), col));
    }
  }
  function stage(cam) {
    const sky = x.createLinearGradient(0, 0, 0, 280);
    sky.addColorStop(0, '#1c1650'); sky.addColorStop(0.6, '#a03868'); sky.addColorStop(1, '#f89848');
    x.fillStyle = sky; x.fillRect(0, 0, 640, 360);
    for (let i = 0; i < 16; i++) {
      const bx = i * 62 - cam * 0.2, h = 90 + (i * 53) % 90;
      rect(x, bx, 270 - h, 54, h, '#2c1c48');
      for (let k = 0; k < 12; k++) if ((i + k) % 3) rect(x, bx + 8 + (k % 3) * 15, 280 - h + (k / 3 | 0) * 18, 6, 8, '#f8d070');
    }
    for (let i = 0; i < 6; i++) {
      const bx = i * 180 - cam * 0.55;
      rect(x, bx + 10, 180, 150, 110, i % 2 ? '#6c3028' : '#4a3850');
      rect(x, bx, 168, 170, 16, '#1c1420'); rect(x, bx + 18, 158, 134, 10, '#a82828');
      for (let k = 0; k < 3; k++) { rect(x, bx + 24 + k * 44, 220, 34, 70, '#f0e0b8'); rect(x, bx + 40 + k * 44, 220, 2, 70, '#583020'); }
      const ly = 188 + Math.sin(clock / 30 + i) * 2;
      rect(x, bx + 4, ly, 14, 22, '#f04020'); rect(x, bx + 7, ly + 4, 8, 14, '#ffc040');
    }
    for (let i = 0; i < 30; i++) {
      const px = i * 34 - cam * 0.7, jump = Math.max(0, Math.sin(clock / (S0.ph === 'ko' ? 5 : 18) + i * 2)) * (S0.ph === 'ko' ? 10 : 3);
      rect(x, px, 262 - jump + (i % 3) * 3, 14, 14, '#201430'); rect(x, px - 4, 274 - jump + (i % 3) * 3, 22, 22, '#201430');
    }
    rect(x, 0, 286, 640, 74, '#8a5a38');
    for (let i = 0; i < 24; i++) rect(x, ((i * 48 - cam) % 1152 + 1152) % 1152 - 100, 286, 3, 74, '#5c3820');
    for (let y = 298; y < 360; y += 18) rect(x, 0, y, 640, 2, '#6c4428');
    for (let i = 0; i < 18; i++) rect(x, (i * 97 + clock * (0.6 + i % 3 * 0.3) - cam) % 660 + 660 * ((i * 97 + clock * (0.6 + i % 3 * 0.3) - cam) < 0), (i * 53 + clock * 0.7) % 320, 4, 3, '#f8a8c8');
  }
  function text(s, px, py, size, col, align) {
    x.font = 'italic 900 ' + size + 'px Impact,Arial Black,sans-serif'; x.textAlign = align || 'center';
    x.lineWidth = 4; x.strokeStyle = '#100818'; x.strokeText(s, px, py); x.fillStyle = col; x.fillText(s, px, py);
  }
  function hud(s) {
    s.f.forEach((f, i) => {
      const m = v => i ? 640 - v : v, bar = (a, y, w, h, col) => rect(x, i ? 640 - a - w : a, y, w, h, col);
      bar(6, 6, 44, 44, '#f8d048'); bar(8, 8, 40, 40, '#283058');
      x.save(); x.beginPath(); x.rect(i ? 592 : 8, 8, 40, 40); x.clip();
      sprite(x, { c: f.c, st: 'idle', t: 0, d: i ? -1 : 1, y: 0 }, m(26), 116, 2); x.restore();
      bar(54, 12, 232, 18, '#f8f0d0'); bar(56, 14, 228, 14, '#901020');
      ghost[i] = f.hp > ghost[i] ? f.hp : Math.max(f.hp, ghost[i] - 0.4);
      bar(56, 14, Math.ceil(ghost[i] * 2.28), 14, '#fff');
      if (combo[i].t > 0) { combo[i].t--; if (combo[i].n > 1) text(combo[i].n + ' COUPS !', m(80), 90, 24 + (combo[i].t > 52 ? 8 : 0), '#f8d048', i ? 'right' : 'left'); }
      bar(56, 14, Math.ceil(f.hp * 2.28), 14, f.hp > 30 ? '#f8d820' : '#f85020');
      text(pseudos[i] + ' : ' + NAMES[f.c], m(56), 46, 15, '#fff', i ? 'right' : 'left');
      for (let k = 0; k < (s.team ? f.left : s.w[i]); k++) bar(200 + k * 18, 36, 12, 8, s.team ? '#60e0f8' : '#f8d048');
      bar(10, 338, 154, 14, '#fff'); bar(12, 340, 150, 10, '#181828');
      bar(12, 340, Math.round(f.pw * 1.5), 10, f.pw >= 100 ? (clock % 10 < 5 ? '#fff' : '#f83088') : '#30c8f8');
      if (f.pw >= 100) text('MAX', m(190), 351, 18, '#f8d048');
    });
    text(Math.ceil(s.time / 60), 320, 36, 30, '#fff');
  }
  function draw() {
    requestAnimationFrame(draw); clock++;
    const s = S0; if (!s) return;
    const cam = Math.max(0, Math.min(260, (s.f[0].x + s.f[1].x) / 2 - 320));
    x.save();
    if (shake > 0) { shake--; x.translate(Math.random() * 8 - 4, Math.random() * 6 - 3); }
    stage(cam);
    for (const f of s.f) {
      const sx = f.x - cam, sy = 320 + f.y;
      x.fillStyle = '#0006'; x.fillRect(sx - 22, 318, 44, 6);
      if (f.st === 'super' && f.c === 0) flames(sx + (f.d > 0 ? 20 : -240), 320, 220, 160, ['#d82810', '#f89018', '#f8e860']);
      if (f.st === 'super' && f.c === 3) flames(sx - 30, sy, 60, 100, ['#e83018', '#f8a020']);
      const i = s.f.indexOf(f), tr = trail[i];
      if (f.st === 'roll' || f.st === 'super') { tr.push({ ...f }); if (tr.length > 12) tr.shift(); } else tr.length = 0;
      x.globalAlpha = 0.22;
      for (let k = 0; k < tr.length - 2; k += 3) sprite(x, tr[k], tr[k].x - cam, 320 + tr[k].y, 2);
      x.globalAlpha = 1;
      const wins = (s.ph === 'ko' && s.pt > 90 || s.ph === 'over') && f.hp > s.f[1 - i].hp && f.y === 0;
      sprite(x, wins ? { ...f, st: 'win', low: false } : f, sx + (f.st === 'hurt' ? (clock % 4 < 2 ? 3 : -3) : 0), sy, 2);
      if (f.st === 'super' && f.c === 1) for (let i = 0; i < 4; i++) limb(x, sx + f.d * (15 + i * 9), sy - 100 + Math.random() * 30, sx + f.d * (45 + i * 9), sy - 30, 2, '#c048f8');
      if (f.st === 'special' && (f.c === 0 || f.c === 4) && f.t > 8 && f.t < 26) flames(sx + (f.d > 0 ? 12 : -48), sy - 35, 36, 36, f.c ? ['#58a838', '#d8f8a0'] : ['#e83810', '#f8c020']);
    }
    for (const [px, py, c] of s.p) {
      const col = c === 1 ? '#b038f8' : c === 2 ? '#40d8f8' : '#f860c0', r = 10 + clock % 4;
      for (const [k, color] of [[1, col], [0.5, '#fff']]) { x.fillStyle = color; x.beginPath(); x.arc(px - cam, py, r * k, 0, 7); x.fill(); }
    }
    fx = fx.filter(p => {
      p.life--; p.x += p.vx; p.y += p.vy;
      if (p.star) {
        for (let k = 0; k < 8; k++) {
          const a = k * 0.785, d = (10 - p.life) * 5 + 8;
          limb(x, p.x - cam + Math.cos(a) * d, p.y + Math.sin(a) * d, p.x - cam + Math.cos(a) * (d + p.life * 2), p.y + Math.sin(a) * (d + p.life * 2), 2, p.col);
        }
      } else if (p.geyser) flames(p.x - cam - 28, 320, 56, 200 * Math.min(1, p.life / 12), ['#2870e8', '#60e0f8', '#fff']);
      else rect(x, p.x - cam, p.y, 5, 5, p.col);
      return p.life > 0;
    });
    x.restore();
    hud(s);
    if (banner && banner.t-- > 0) text(banner.s, 320 + Math.max(0, banner.t - 55) * 30, 105, 34, '#60e0f8');
    if (flash > 0) { x.globalAlpha = flash / 24; rect(x, 0, 0, 640, 360, flashColor); x.globalAlpha = 1; flash--; }
    if (s.ph === 'intro') text(s.time && s.pt < 65 ? 'ROUND ' + s.round : 'FIGHT!', 320, 160, 56, '#f8d048');
    if (s.ph === 'ko') text(s.time <= 0 ? 'TIME UP' : 'K.O.', 320, 170, 90, '#f83028');
    if (s.ph === 'over') { text(s.winner < 0 ? 'MATCH NUL' : s.winner === me ? 'VICTOIRE !' : 'DÉFAITE', 320, 160, 60, '#f8d048'); if (!choosing) $('end').hidden = false; }
    if (bubble && bubble.t-- > 0) text(pseudos[bubble.i] + ' : ' + CHAT[bubble.k], 320, 90, 24, '#fff');
  }
  function burst(px, py, n, col) {
    while (n--) fx.push({ x: px, y: py, vx: Math.random() * 10 - 5, vy: Math.random() * 10 - 5, life: 14, col });
  }
  function connect(mode) {
    audio(); last = null; banner = null; fx = []; trail = [[], []];
    if (team.length !== size) return $('info').textContent = 'Choisissez ' + size + ' combattant(s).';
    const code = $('code').value.trim();
    if (mode === 'code' && code.length !== 4) return $('info').textContent = 'Saisissez le code à 4 chiffres.';
    document.documentElement.requestFullscreen?.().then(() => screen.orientation.lock?.('landscape')).catch(() => {});
    if (ws) { ws.onclose = null; ws.close(); }
    setModes(true); choosing = false; S0 = null; $('share').hidden = $('ready').hidden = true;
    ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
    ws.onopen = () => ws.send(JSON.stringify({ t: 'join', mode, code, team, n: size, pseudo: $('pseudo').value }));
    ws.onclose = () => { setModes(true); $('end').hidden = $('ready').hidden = true; $('info').textContent = 'Connexion perdue.'; $('menu').hidden = false; S0 = null; };
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.t === 'info') $('info').textContent = m.msg;
      if (m.t === 'gone') { setModes(true); choosing = false; $('end').hidden = $('ready').hidden = true; $('info').textContent = 'Adversaire déconnecté.'; $('menu').hidden = false; S0 = null; }
      if (m.t === 'start') {
        me = m.you; S0 = null; setModes(true); $('again').textContent = 'Revanche'; pseudos = m.names; sent = -1; last = null; choosing = false; fx = []; trail = [[], []];
        $('menu').hidden = true; $('end').hidden = $('share').hidden = $('ready').hidden = true; $('info').textContent = '';
      }
      if (m.t === 'code') {
        link = (m.url || location.origin) + '/?salle=' + m.code;
        $('info').textContent = 'Salle privée ' + m.code + ' : envoyez ' + link + ' à votre ami.';
        $('share').hidden = false;
      }
      if (m.t === 'format') { setSize(m.n); $('info').textContent = 'Salle en ' + m.n + 'v' + m.n + ' : choisissez vos combattants puis Rejoindre.'; }
      if (m.t === 'chat') { bubble = { i: m.i, k: m.k, t: 150 }; if (!$('menu').hidden) $('info').textContent = pseudos[m.i] + ' : ' + CHAT[m.k]; }
      if (m.t !== 's') return;
      S0 = m;
      react(m);
      for (const [type, a, b] of m.e) {
        SFX[type]?.();
        if (type === 'hit' || type === 'guard') { burst(a, b, 14, type === 'hit' ? '#ffe040' : '#60c8ff'); fx.push({ star: true, x: a, y: b, vx: 0, vy: 0, life: 9, col: type === 'hit' ? '#fff0a0' : '#a0e0ff' }); shake = 6; }
        if (type === 'boom') { burst(a, b, 70, '#c858f8'); shake = 24; flash = 14; flashColor = '#f8a0ff'; }
        if (type === 'geyser') fx.push({ geyser: true, x: a, y: b, vx: 0, vy: 0, life: 22 });
        if (type === 'flash') { flash = 22; flashColor = '#fff'; }
        if (type === 'ko') { flash = 18; flashColor = '#f83028'; shake = 30; }
      }
    };
  }

  // Sélection
  function select() {
    $('roster').querySelectorAll('button').forEach((b, i) => {
      b.className = team.includes(i) ? 'on' : '';
      b.lastChild.textContent = NAMES[i] + (team.includes(i) && size > 1 ? ' ' + (team.indexOf(i) + 1) : '');
    });
  }
  NAMES.forEach((n, i) => {
    const b = document.createElement('button'), c = document.createElement('canvas');
    c.width = 80; c.height = 110;
    sprite(c.getContext('2d'), { c: i, st: 'idle', t: 0, d: 1, y: 0 }, 38, 106, 2);
    b.append(c, document.createElement('span'));
    b.onclick = () => {
      if (size === 1) team = [i];
      else if (team.includes(i)) team = team.filter(v => v !== i);
      else if (team.length < 3) team.push(i);
      select();
    };
    $('roster').append(b);
  });
  function setSize(n) { size = n; team = team.slice(0, n); $('fmt').textContent = 'Format : ' + n + 'v' + n; select(); }
  $('fmt').onclick = () => setSize(size === 1 ? 3 : 1);
  const say = o => { if (ws?.readyState === 1) ws.send(JSON.stringify(o)); };
  const setModes = show => ['fmt', 'cpu', 'quick', 'create', 'code', 'join'].forEach(id => $(id).hidden = !show);
  $('again').onclick = () => { $('again').textContent = 'En attente…'; say({ t: 'rematch', team }); };
  $('change').onclick = () => { choosing = true; S0 = null; $('end').hidden = true; $('menu').hidden = false; $('ready').hidden = false; setModes(false); };
  $('ready').onclick = () => {
    if (team.length !== size) return $('info').textContent = 'Choisissez ' + size + ' combattant(s).';
    say({ t: 'rematch', team });
  };
  document.querySelectorAll('[data-k]').forEach(el => el.onclick = () => say({ t: 'chat', k: +el.dataset.k }));
  $('share').onclick = () => {
    if (navigator.share) navigator.share({ title: 'Neo Clash ’98', url: link }).catch(() => {});
    else navigator.clipboard?.writeText(link).then(() => $('share').textContent = 'Lien copié');
  };
  const invited = new URLSearchParams(location.search).get('salle');
  if (invited) { $('code').value = invited.slice(0, 4); $('info').textContent = 'Invitation reçue : choisissez votre combattant puis Rejoindre.'; }
  try { $('pseudo').value = localStorage.getItem('pseudo') || ''; } catch {}
  $('pseudo').onchange = () => { try { localStorage.setItem('pseudo', $('pseudo').value); } catch {} };
  for (const m of ['cpu', 'quick', 'create', 'join']) $(m).onclick = () => connect(m === 'join' ? 'code' : m);
  $('back').onclick = () => location.reload();
  addEventListener('pointerdown', audio); addEventListener('keydown', audio);
  $('mute').onclick = () => { muted = !muted; audio(); if (out) out.gain.value = muted ? 0 : 0.6; $('mute').textContent = muted ? 'Son coupé' : 'Son activé'; };
  team = [0]; select();

  // Commandes : clavier + tactile multi-touch
  let keys = 0, joy = 0, btn = {}, sent = -1;
  function send() {
    let v = keys | joy;
    for (const k in btn) v |= btn[k];
    if (v !== sent && ws?.readyState === 1) { sent = v; ws.send(JSON.stringify({ t: 'i', v })); }
  }
  const MAP = { ArrowLeft: 1, KeyA: 1, ArrowRight: 2, KeyD: 2, ArrowUp: 4, KeyW: 4, ArrowDown: 8, KeyS: 8, KeyJ: 16, KeyK: 32, KeyL: 64, KeyI: 128 };
  addEventListener('keydown', e => { if (MAP[e.code] && e.target.tagName !== 'INPUT') { e.preventDefault(); keys |= MAP[e.code]; send(); } });
  addEventListener('keyup', e => { keys &= ~(MAP[e.code] || 0); send(); });
  addEventListener('blur', () => { keys = joy = 0; btn = {}; send(); });
  const pad = $('joy'), knob = $('knob');
  let pid = null;
  function move(e) {
    if (e.pointerId !== pid) return;
    const r = pad.getBoundingClientRect(), dx = e.clientX - r.left - r.width / 2, dy = e.clientY - r.top - r.height / 2;
    const dead = r.width * 0.13, k = Math.min(1, r.width * 0.35 / (Math.hypot(dx, dy) || 1));
    knob.style.transform = `translate(${dx * k}px,${dy * k}px)`;
    joy = (dx < -dead ? 1 : dx > dead ? 2 : 0) | (dy < -dead * 1.6 ? 4 : dy > dead * 1.4 ? 8 : 0);
    send();
  }
  function release(e) { if (e.pointerId === pid) { pid = null; joy = 0; knob.style.transform = ''; send(); } }
  pad.onpointerdown = e => { pid = e.pointerId; pad.setPointerCapture(pid); move(e); };
  pad.onpointermove = move; pad.onpointerup = pad.onpointercancel = release;
  document.querySelectorAll('[data-b]').forEach(el => {
    el.onpointerdown = e => { el.setPointerCapture(e.pointerId); btn[e.pointerId] = +el.dataset.b; send(); };
    el.onpointerup = el.onpointercancel = e => { delete btn[e.pointerId]; send(); };
  });
  setInterval(() => $('max').classList.toggle('ready', !!S0 && S0.f[me].pw >= 100), 100);
  for (const ev of ['contextmenu', 'gesturestart', 'dblclick', 'touchmove']) document.addEventListener(ev, e => e.preventDefault(), { passive: false });
  draw();
}

const PAGE = `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes"><title>Neo Clash '98</title><style>
*{box-sizing:border-box;margin:0;padding:0;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}
html,body{width:100%;height:100%;overflow:hidden;background:#000;color:#fff;font-family:Impact,'Arial Black',sans-serif}
canvas#c{position:fixed;inset:0;margin:auto;width:min(100vw,177.78vh);height:min(100vh,56.25vw);image-rendering:pixelated}
[hidden]{display:none!important}
#menu{position:fixed;inset:0;z-index:3;background:#181040;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2.5vh;padding:0 env(safe-area-inset-left)}
h1{font-style:italic;font-size:9vh;color:#f8d048;text-shadow:.6vh .6vh #c82838}
#roster,#modes{display:flex;gap:1.5vw;justify-content:center;flex-wrap:wrap}
button,input{font:inherit;color:#fff;background:#383078;border:3px solid #7870c0;padding:1.5vh 2vw;font-size:max(13px,4vh)}
#roster button{width:14vw;display:flex;flex-direction:column;align-items:center;padding:1vh 0}
#roster canvas{height:28vh;max-width:100%;object-fit:contain;image-rendering:pixelated}
button.on{background:#c82838;border-color:#f8d048}
input{width:6.5em;text-align:center;user-select:text;-webkit-user-select:text;touch-action:auto}
#info{font-size:4vh;color:#60e0f8;min-height:5vh}
#joy,[data-b]{position:fixed;z-index:2;border-radius:50%;border:3px solid #fff8;background:#fff2}
#joy{left:calc(3vw + env(safe-area-inset-left));bottom:8vh;width:38vh;height:38vh}
#knob{position:absolute;inset:30%;border-radius:50%;background:#fff7;pointer-events:none}
[data-b]{width:17vh;height:17vh;padding:0;opacity:.7;font-size:4vh}
.ready{animation:p .4s infinite alternate;background:#f83088!important;opacity:1!important}
@keyframes p{to{transform:scale(1.18);box-shadow:0 0 4vh #f8d048}}
#info{user-select:text;-webkit-user-select:text;text-align:center}
#rot{display:none;position:fixed;inset:0;z-index:9;background:#000;align-items:center;justify-content:center;text-align:center;font-size:8vw;padding:8vw}
@media(orientation:portrait) and (pointer:coarse){#rot{display:flex}}
</style></head><body><canvas id="c" width="640" height="360"></canvas>
<div id="joy"><div id="knob"></div></div>
<button data-b="16" style="right:36vh;bottom:8vh;background:#2868e8">Poing</button>
<button data-b="32" style="right:19vh;bottom:18vh;background:#d83030">Pied</button>
<button data-b="64" style="right:2vh;bottom:28vh;background:#28a048">Spé</button>
<button data-b="128" id="max" style="right:2vh;bottom:8vh;background:#806020">MAX</button>
<button id="mute" style="position:fixed;z-index:4;left:50%;bottom:1vh;transform:translateX(-50%);font-size:3.5vh;padding:.5vh 2vw">Son activé</button>
<div id="end" hidden style="position:fixed;z-index:2;left:0;right:0;top:55%;display:flex;flex-wrap:wrap;gap:1.5vh;justify-content:center">
<button id="again">Revanche</button><button id="change">Changer de combattants</button><button id="back">Quitter</button>
<span style="flex-basis:100%"></span><button data-k="0">GG !</button><button data-k="1">Bien joué !</button><button data-k="2">Encore !</button></div>
<div id="menu"><h1>NEO CLASH '98</h1><div id="roster"></div>
<div id="modes"><input id="pseudo" maxlength="10" placeholder="Pseudo"><button id="fmt">Format : 1v1</button><button id="cpu">Vs CPU</button><button id="quick">Partie rapide</button>
<button id="create">Créer une salle privée</button><input id="code" inputmode="numeric" maxlength="4" placeholder="Code"><button id="join">Rejoindre</button><button id="share" hidden>Partager le lien</button><button id="ready" hidden>Prêt pour la revanche</button></div>
<div id="info">Clavier : flèches ou ZQSD, J poing, K pied, L spécial (+ direction : roulade), I super</div></div>
<div id="rot">Tournez votre téléphone en mode paysage</div>
<script>(${client.toString()})(${JSON.stringify(NAMES)})</script></body></html>`;

/* ---------- Réseau et salles ---------- */
const app = express();
app.get('/', (req, res) => res.type('html').send(PAGE));
app.get('/health', (req, res) => res.send('ok'));
const server = http.createServer(app);
const wss = new WebSocketServer({ server, maxPayload: 512 });
const rooms = new Set(), codes = new Map(), queue = { 1: null, 3: null };
const send = (ws, o) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); };

function begin(a, b) {
  const teamB = b ? b.team : a.team.map(() => Math.floor(Math.random() * 6));
  const room = { players: [a, b], game: newGame([a.team, teamB]), think: 0, ai: 0 };
  start(room);
}
function start(room) {
  rooms.add(room);
  const names = room.players.map(p => p ? p.pseudo : 'CPU');
  room.players.forEach((p, i) => { if (p) { p.room = room; p.input = p.latch = 0; send(p, { t: 'start', you: i, names }); } });
}
const clean = v => String(v || '').replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 10) || 'JOUEUR';
const validTeam = (t, n) => Array.isArray(t) && t.length === n && t.every(c => Number.isInteger(c) && c >= 0 && c < 6);
// après un match, la salle reste ouverte : revanche quand les deux joueurs sont prêts
function rematch(ws, team) {
  const room = ws.room;
  if (room.game.phase !== 'over' || !validTeam(team, ws.n)) return;
  ws.team = team; room.ready[room.players.indexOf(ws)] = true;
  const [a, b] = room.players;
  if (b && !(room.ready[0] && room.ready[1])) {
    send(ws, { t: 'info', msg: 'En attente de votre ami…' });
    return send(a === ws ? b : a, { t: 'chat', i: room.players.indexOf(ws), k: 3 });
  }
  room.game = newGame([a.team, b ? b.team : a.team.map(() => Math.floor(Math.random() * 6))]);
  start(room);
}
function leave(ws) {
  if (queue[ws.n] === ws) queue[ws.n] = null;
  if (ws.code) { codes.delete(ws.code); ws.code = null; }
  const room = ws.room;
  if (!room) return;
  rooms.delete(room);
  room.players.forEach(p => {
    if (!p) return;
    p.room = null;
    if (p !== ws) send(p, { t: 'gone' });
  });
}

wss.on('connection', ws => {
  ws.on('error', () => {});
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('close', () => leave(ws));
  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m) return;
    if (m.t === 'i') {
      ws.input = m.v & 255; ws.latch |= ws.input;   // ne perd pas un tap très bref
    } else if (m.t === 'rematch' && ws.room) {
      rematch(ws, m.team);
    } else if (m.t === 'chat' && ws.room && [0, 1, 2].includes(m.k) && Date.now() - (ws.said || 0) > 800) {
      ws.said = Date.now();
      const i = ws.room.players.indexOf(ws);
      ws.room.players.forEach(p => send(p, { t: 'chat', i, k: m.k }));
    } else if (m.t === 'join' && !ws.room) {
      leave(ws);
      const n = m.n === 3 ? 3 : 1;
      if (!validTeam(m.team, n)) return;
      ws.pseudo = clean(m.pseudo);
      ws.team = m.team; ws.n = n; ws.input = ws.latch = 0;
      if (m.mode === 'cpu') begin(ws, null);
      else if (m.mode === 'quick') {
        if (queue[n]) { const other = queue[n]; queue[n] = null; begin(other, ws); }
        else { queue[n] = ws; send(ws, { t: 'info', msg: 'Recherche d’un adversaire…' }); }
      } else if (m.mode === 'create') {
        let code;
        do code = String(1000 + Math.floor(Math.random() * 9000)); while (codes.has(code));
        codes.set(code, ws); ws.code = code;
        send(ws, { t: 'code', code, url: publicUrl });
      } else {
        const host = codes.get(String(m.code));
        if (!host) return send(ws, { t: 'info', msg: 'Salle introuvable. Vérifiez le code.' });
        if (host.n !== n) return send(ws, { t: 'format', n: host.n });
        codes.delete(host.code); host.code = null;
        begin(host, ws);
      }
    }
  });
});

function update(room) {
  const g = room.game;
  if (!room.players[1]) room.ai = cpu(g, room);
  const inputs = room.players.map(p => p ? p.input | p.latch : room.ai);
  if (g.freeze === 0 && g.phase === 'fight') room.players.forEach(p => { if (p) p.latch = 0; });
  tick(g, inputs);
  const snap = {
    t: 's', ph: g.phase, pt: g.pt, time: g.time, round: g.round, w: g.wins, winner: g.winner,
    team: g.teams[0].length > 1, e: g.ev,
    f: g.f.map((f, i) => ({ c: f.c, x: Math.round(f.x), y: Math.round(f.y), d: f.d, st: f.st, t: f.t, low: f.low, hp: f.hp, pw: f.pw, left: g.teams[i].length - g.idx[i] })),
    p: g.shots.map(s => [Math.round(s.x), Math.round(s.py ?? s.y), s.c])
  };
  room.players.forEach(p => send(p, snap));
  g.ev = [];
  if (g.phase === 'over') { rooms.delete(room); room.ready = [false, false]; }
}

let last = performance.now(), acc = 0;
setInterval(() => {
  const now = performance.now();
  acc = Math.min(100, acc + now - last); last = now;
  while (acc >= 1000 / 60) { rooms.forEach(update); acc -= 1000 / 60; }
}, 4);

// coupe les connexions mortes (téléphone verrouillé, réseau perdu)
setInterval(() => wss.clients.forEach(ws => {
  if (!ws.alive) return ws.terminate();
  ws.alive = false; ws.ping();
}), 15000);

const PORT = process.env.PORT || 3000;
// tunnel public : aucune inscription, l'adresse change à chaque connexion
function goOnline() {
  console.log('Création de l’adresse publique…');
  const ssh = spawn('ssh', ['-T', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ServerAliveInterval=30',
    '-o', 'ExitOnForwardFailure=yes', '-R', `80:localhost:${PORT}`, 'nokey@localhost.run'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const read = data => {
    const found = String(data).match(/https:\/\/[a-z0-9-]+\.(?:lhr\.life|localhost\.run)(?=\s|$)/g);
    const url = found?.find(u => !u.includes('//admin.'));
    if (url && url !== publicUrl) {
      publicUrl = url;
      console.log(`\n>>> JEU EN LIGNE : ${url}\n>>> Envoyez ce lien à vos amis et laissez cette fenêtre ouverte.\n`);
    }
  };
  ssh.stdout.on('data', read);
  ssh.stderr.on('data', read);
  ssh.on('error', () => console.log('Commande « ssh » introuvable : installez le client OpenSSH.'));
  ssh.on('exit', code => {
    publicUrl = '';
    if (code === null) return;
    console.log('Tunnel fermé, nouvelle tentative dans 10 secondes…');
    setTimeout(goOnline, 10000);
  });
  process.once('exit', () => ssh.kill());
}
server.listen(PORT, () => {
  console.log(`Neo Clash '98 : http://localhost:${PORT}`);
  if (process.argv.includes('--online')) goOnline();
});
