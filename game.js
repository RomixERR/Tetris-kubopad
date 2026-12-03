/*
 * Кубопад — отрисовка, ввод и звук.
 * Игровая логика целиком в engine.js; здесь только холст, клавиши и эффекты.
 */
(() => {
'use strict';

const api = window.Kubopad;
if (!api) {
  console.error('Не подключён engine.js — игра не стартует.');
  return;
}
const { Engine, COLS, ROWS, HIDDEN, TYPES, SHAPES } = api;

/* ---------------- размеры и вид ---------------- */

const CELL = 26;
const BOARD_W = COLS * CELL;
const BOARD_H = ROWS * CELL;
const MINI_CELL = 16;
const HOLD_W = 5 * MINI_CELL;
const HOLD_H = 3 * MINI_CELL;
const NEXT_COUNT = 3;
const NEXT_W = 5 * MINI_CELL;
const NEXT_H = NEXT_COUNT * 3 * MINI_CELL;

const DAS = 140;  // задержка автоповтора горизонтального движения
const ARR = 34;   // интервал автоповтора
const SOFT = 32;  // интервал мягкого сброса при удержании клавиши

const STYLE = {
  I: { fill: '#48c9e8', light: '#b6effb', dark: '#2b7f9e' },
  J: { fill: '#5d7ff0', light: '#b3c4ff', dark: '#33509f' },
  L: { fill: '#f0a04a', light: '#ffd3a1', dark: '#a2642a' },
  O: { fill: '#e8c840', light: '#fff3ab', dark: '#9a8426' },
  S: { fill: '#5ec87a', light: '#b4efc4', dark: '#33874a' },
  T: { fill: '#b07ff0', light: '#dfc4ff', dark: '#7046a8' },
  Z: { fill: '#ef6b6b', light: '#ffc1c1', dark: '#a13f3f' },
};

/* ---------------- холсты ---------------- */

function fit(canvas, w, h) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

const boardCanvas = document.getElementById('board');
const holdCanvas = document.getElementById('hold');
const nextCanvas = document.getElementById('next');

let gctx = fit(boardCanvas, BOARD_W, BOARD_H);
let hctx = fit(holdCanvas, HOLD_W, HOLD_H);
let nctx = fit(nextCanvas, NEXT_W, NEXT_H);

function refit() {
  gctx = fit(boardCanvas, BOARD_W, BOARD_H);
  hctx = fit(holdCanvas, HOLD_W, HOLD_H);
  nctx = fit(nextCanvas, NEXT_W, NEXT_H);
  buildTiles();
}

/* ---------------- спрайты ---------------- */

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const tiles = new Map();

function makeTile(style) {
  const c = document.createElement('canvas');
  c.width = CELL;
  c.height = CELL;
  const ctx = c.getContext('2d');

  const grad = ctx.createLinearGradient(0, 0, CELL * 0.45, CELL);
  grad.addColorStop(0, style.light);
  grad.addColorStop(0.45, style.fill);
  grad.addColorStop(1, style.dark);

  roundRect(ctx, 1, 1, CELL - 2, CELL - 2, 5);
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.strokeStyle = style.dark;
  ctx.lineWidth = 1;
  ctx.stroke();

  // верхний блик
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  roundRect(ctx, 3, 3, CELL - 6, 5, 3);
  ctx.fill();

  // нижняя тень
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  roundRect(ctx, 3, CELL - 8, CELL - 6, 5, 3);
  ctx.fill();

  return c;
}

function buildTiles() {
  tiles.clear();
  for (const t of TYPES) tiles.set(t, makeTile(STYLE[t]));
}
buildTiles();

/** Прозрачный контур призрака. */
function drawGhostCell(ctx, x, y, style) {
  roundRect(ctx, x * CELL + 3, y * CELL + 3, CELL - 6, CELL - 6, 4);
  ctx.strokeStyle = style.fill;
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function drawBlockCell(ctx, x, y, type, alpha) {
  const tile = tiles.get(type);
  if (!tile) return;
  ctx.globalAlpha = alpha === undefined ? 1 : alpha;
  ctx.drawImage(tile, x * CELL, y * CELL);
  ctx.globalAlpha = 1;
}

/* ---------------- отрисовка поля ---------------- */

function drawBackground(ctx) {
  const bg = ctx.createLinearGradient(0, 0, 0, BOARD_H);
  bg.addColorStop(0, '#141b2b');
  bg.addColorStop(1, '#0b101c');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, BOARD_W, BOARD_H);

  ctx.strokeStyle = 'rgba(255,255,255,0.045)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let c = 1; c < COLS; c++) {
    ctx.moveTo(c * CELL + 0.5, 0);
    ctx.lineTo(c * CELL + 0.5, BOARD_H);
  }
  for (let r = 1; r < ROWS; r++) {
    ctx.moveTo(0, r * CELL + 0.5);
    ctx.lineTo(BOARD_W, r * CELL + 0.5);
  }
  ctx.stroke();

}

/**
 * Верхние две видимые строки — «красная зона»: как только стопка добирается до неё,
 * партия близка к концу. Зона подсвечивается сама.
 */
const DANGER_ROWS = 2;

function highestFilledRow(grid) {
  for (let r = HIDDEN; r < HIDDEN + ROWS; r++) {
    if (grid[r].some((v) => v !== 0)) return r - HIDDEN;
  }
  return ROWS;
}

function drawDangerZone(ctx, grid) {
  const top = DANGER_ROWS * CELL;
  // считаем только стопку: падающая фигура бывает наверху всегда и не сигнал
  const near = highestFilledRow(grid) <= DANGER_ROWS + 1;

  ctx.save();
  if (near) {
    const band = ctx.createLinearGradient(0, 0, 0, top);
    band.addColorStop(0, 'rgba(255,96,96,0.20)');
    band.addColorStop(1, 'rgba(255,96,96,0.02)');
    ctx.fillStyle = band;
    ctx.fillRect(0, 0, BOARD_W, top);
  }
  ctx.strokeStyle = near ? 'rgba(255,130,130,0.55)' : 'rgba(255,255,255,0.09)';
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.moveTo(0, top + 0.5);
  ctx.lineTo(BOARD_W, top + 0.5);
  ctx.stroke();
  ctx.restore();
}

function drawView(view) {
  const ctx = gctx;
  ctx.save();
  if (fx.shake > 0.2) {
    ctx.translate((Math.random() - 0.5) * fx.shake, (Math.random() - 0.5) * fx.shake);
  }

  drawBackground(ctx);
  drawDangerZone(ctx, view.grid);

  const progress = view.clearProgress;
  const clearing = new Set(view.clearing);

  // зафиксированные блоки
  for (let r = HIDDEN; r < HIDDEN + ROWS; r++) {
    const flash = clearing.has(r);
    for (let c = 0; c < COLS; c++) {
      const id = view.grid[r][c];
      if (!id) continue;
      const type = TYPES[id - 1];
      if (flash) {
        // схлопывание: строка сжимается к центру и белеет
        const t = progress;
        const h = CELL * (1 - t);
        const cy = (r - HIDDEN) * CELL + CELL / 2;
        ctx.save();
        ctx.globalAlpha = 1 - t * 0.85;
        ctx.translate(c * CELL, cy);
        ctx.scale(1 - t * 0.6, 1 - t);
        ctx.drawImage(tiles.get(type), -CELL / 2, -CELL / 2);
        ctx.restore();
        ctx.globalAlpha = 1;
        ctx.fillStyle = 'rgba(255,255,255,' + (0.55 * (1 - t)).toFixed(3) + ')';
        ctx.fillRect(c * CELL, cy - h / 2, CELL, h);
      } else {
        drawBlockCell(ctx, c, r - HIDDEN, type);
      }
    }
  }

  // призрак и активная фигура
  const p = view.piece;
  if (p) {
    const style = STYLE[p.type];
    const gy = view.ghostY;
    if (gy > p.y) {
      for (let r = 0; r < p.mat.length; r++) {
        for (let c = 0; c < p.mat.length; c++) {
          if (!p.mat[r][c]) continue;
          const y = gy + r;
          if (y < HIDDEN) continue;
          drawGhostCell(ctx, p.x + c, y - HIDDEN, style);
        }
      }
    }
    for (let r = 0; r < p.mat.length; r++) {
      for (let c = 0; c < p.mat.length; c++) {
        if (!p.mat[r][c]) continue;
        const y = p.y + r;
        if (y < HIDDEN) continue;
        drawBlockCell(ctx, p.x + c, y - HIDDEN, p.type);
      }
    }
  }

  drawParticles(ctx);

  if (fx.flash > 0.01) {
    ctx.fillStyle = 'rgba(255,255,255,' + (fx.flash * 0.5).toFixed(3) + ')';
    ctx.fillRect(0, 0, BOARD_W, BOARD_H);
  }

  drawBanner(ctx);
  ctx.restore();
}

/* ---------------- эффекты ---------------- */

const fx = { shake: 0, flash: 0 };
const particles = [];

function burst(row, color, power) {
  const y = (row - HIDDEN) * CELL + CELL / 2;
  for (let c = 0; c < COLS; c++) {
    const count = Math.random() < 0.6 ? 2 : 1;
    for (let i = 0; i < count; i++) {
      particles.push({
        x: c * CELL + CELL / 2,
        y: y + (Math.random() - 0.5) * CELL,
        vx: (Math.random() - 0.5) * 260,
        vy: -Math.random() * 220 - 40 * power,
        life: 520 + Math.random() * 320,
        max: 840,
        size: 3 + Math.random() * 4,
        color,
      });
    }
  }
  if (particles.length > 420) particles.splice(0, particles.length - 420);
}

function updateFx(dt) {
  fx.shake = Math.max(0, fx.shake - dt * 0.035);
  fx.flash = Math.max(0, fx.flash - dt * 0.004);
  for (let i = particles.length - 1; i >= 0; i--) {
    const q = particles[i];
    q.life -= dt;
    if (q.life <= 0) { particles.splice(i, 1); continue; }
    const s = dt / 1000;
    q.x += q.vx * s;
    q.y += q.vy * s;
    q.vy += 1500 * s;
  }
}

function drawParticles(ctx) {
  for (const q of particles) {
    ctx.globalAlpha = Math.max(0, Math.min(1, q.life / q.max));
    ctx.fillStyle = q.color;
    ctx.fillRect(q.x - q.size / 2, q.y - q.size / 2, q.size, q.size);
  }
  ctx.globalAlpha = 1;
}

let banner = null;

function showBanner(text, sub, ms, color) {
  banner = { text, sub: sub || '', until: performance.now() + (ms || 900), color: color || '#ffffff' };
}

function drawBanner(ctx) {
  if (!banner) return;
  const left = banner.until - performance.now();
  if (left <= 0) { banner = null; return; }
  const t = 1 - left / 900;
  const alpha = left > 250 ? 1 : left / 250;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textAlign = 'center';
  ctx.font = '700 22px system-ui, sans-serif';
  ctx.fillStyle = banner.color;
  ctx.shadowColor = banner.color;
  ctx.shadowBlur = 14;
  ctx.fillText(banner.text, BOARD_W / 2, BOARD_H * 0.42 + t * 8);
  if (banner.sub) {
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillText(banner.sub, BOARD_W / 2, BOARD_H * 0.42 + 22 + t * 8);
  }
  ctx.restore();
}

/* ---------------- превью hold и очереди ---------------- */

function drawMini(ctx, type, cx, cy, cell) {
  if (!type) return;
  const mat = SHAPES[type][0];
  const rows = [];
  const cols = [];
  for (let r = 0; r < mat.length; r++) {
    for (let c = 0; c < mat.length; c++) {
      if (mat[r][c]) { rows.push(r); cols.push(c); }
    }
  }
  if (!rows.length) return;
  const r0 = Math.min(...rows);
  const r1 = Math.max(...rows);
  const c0 = Math.min(...cols);
  const c1 = Math.max(...cols);
  const w = c1 - c0 + 1;
  const h = r1 - r0 + 1;
  const tile = tiles.get(type);
  const ox = cx - (w * cell) / 2;
  const oy = cy - (h * cell) / 2;
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      if (!mat[r][c]) continue;
      const x = ox + (c - c0) * cell;
      const y = oy + (r - r0) * cell;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(cell / CELL, cell / CELL);
      ctx.drawImage(tile, 0, 0);
      ctx.restore();
    }
  }
}

function drawPreviews(view) {
  hctx.clearRect(0, 0, HOLD_W, HOLD_H);
  hctx.globalAlpha = view.canHold ? 1 : 0.4;
  drawMini(hctx, view.holdType, HOLD_W / 2, HOLD_H / 2, MINI_CELL);
  hctx.globalAlpha = 1;

  nctx.clearRect(0, 0, NEXT_W, NEXT_H);
  for (let i = 0; i < NEXT_COUNT; i++) {
    const type = view.queue[i];
    if (!type) continue;
    const scale = i === 0 ? MINI_CELL : MINI_CELL * 0.8;
    drawMini(nctx, type, NEXT_W / 2, 3 * MINI_CELL * (i + 0.5), scale);
  }
}

/* ---------------- панель статистики ---------------- */

const dom = {
  score: document.getElementById('score'),
  level: document.getElementById('level'),
  lines: document.getElementById('lines'),
  time: document.getElementById('time'),
  best: document.getElementById('best'),
  speed: document.getElementById('speed'),
  combo: document.getElementById('chipCombo'),
  b2b: document.getElementById('chipB2B'),
  overlay: document.getElementById('overlay'),
  overlayTitle: document.getElementById('overlayTitle'),
  overlayText: document.getElementById('overlayText'),
  overlayButton: document.getElementById('overlayButton'),
  pad: document.getElementById('pad'),
  muteBtn: document.getElementById('muteBtn'),
  pauseBtn: document.getElementById('pauseBtn'),
  holdCard: document.getElementById('holdCard'),
};

function fmtTime(ms) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  return String(m).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}

function updateStats(view) {
  dom.score.textContent = view.score.toLocaleString('ru-RU');
  dom.level.textContent = String(view.level);
  dom.lines.textContent = String(view.lines);
  dom.time.textContent = fmtTime(view.time);
  dom.speed.textContent = view.speedLevel;
  dom.combo.classList.toggle('on', view.combo > 0);
  dom.combo.textContent = 'x' + (view.combo + 1) + ' комбо';
  dom.b2b.classList.toggle('on', view.b2b);
}

/* ---------------- звук (WebAudio, без файлов) ---------------- */

const sfx = {
  ctx: null,
  master: null,
  enabled: true,
  last: {},

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.35;
    this.master.connect(this.ctx.destination);
  },

  gate(name, ms) {
    const now = performance.now();
    if (this.last[name] && now - this.last[name] < ms) return false;
    this.last[name] = now;
    return true;
  },

  tone(freq, dur, opts) {
    if (!this.enabled || !this.ctx) return;
    const o = opts || {};
    const t0 = this.ctx.currentTime + (o.at || 0);
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = o.type || 'triangle';
    osc.frequency.setValueAtTime(freq, t0);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(30, o.to), t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(o.gain || 0.12, t0 + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  },

  noise(dur, cutoff, level) {
    if (!this.enabled || !this.ctx) return;
    const rate = this.ctx.sampleRate;
    const len = Math.max(1, Math.floor(rate * dur));
    const buf = this.ctx.createBuffer(1, len, rate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    const gain = this.ctx.createGain();
    gain.gain.value = level;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start();
  },

  play(name, data) {
    if (!this.enabled) return;
    this.ensure();
    if (!this.ctx) return;

    switch (name) {
      case 'move':
        if (this.gate('move', 40)) this.tone(320, 0.035, { gain: 0.05, type: 'square' });
        break;
      case 'rotate':
        if (!data.noop) this.tone(520, 0.05, { gain: 0.07, to: 660 });
        break;
      case 'blocked':
        if (this.gate('blocked', 90)) this.tone(150, 0.05, { gain: 0.05, type: 'square' });
        break;
      case 'softDrop':
        if (this.gate('soft', 45)) this.tone(240, 0.03, { gain: 0.04, type: 'sine' });
        break;
      case 'hardDrop':
        this.tone(180, 0.12, { gain: 0.14, to: 70, type: 'sawtooth' });
        this.noise(0.12, 700, 0.18);
        break;
      case 'lock':
        this.tone(200, 0.07, { gain: 0.09, to: 150, type: 'square' });
        break;
      case 'clear': {
        const notes = data.count >= 4 ? [523, 659, 784, 1047] : [440, 554, 659];
        notes.forEach((f, i) => this.tone(f, 0.16, { gain: 0.1, at: i * 0.045, type: 'triangle' }));
        if (data.b2b) this.tone(1319, 0.22, { gain: 0.08, at: 0.14 });
        break;
      }
      case 'perfect':
        [659, 880, 1175, 1568].forEach((f, i) => this.tone(f, 0.3, { gain: 0.11, at: i * 0.06 }));
        break;
      case 'levelUp':
        [392, 523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.18, { gain: 0.09, at: i * 0.05 }));
        break;
      case 'hold':
        this.tone(700, 0.06, { gain: 0.07, to: 420 });
        break;
      case 'gameOver':
        [440, 349, 262, 196].forEach((f, i) => this.tone(f, 0.4, { gain: 0.12, at: i * 0.14, type: 'sawtooth' }));
        break;
      case 'start':
        [523, 784].forEach((f, i) => this.tone(f, 0.14, { gain: 0.08, at: i * 0.07 }));
        break;
      default:
        break;
    }
  },

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this.ensure();
    return this.enabled;
  },
};

/* ---------------- движок и реакция на события ---------------- */

const BEST_KEY = 'kubopad.best';
const MUTE_KEY = 'kubopad.muted';

let best = 0;
try {
  best = parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0;
  if (localStorage.getItem(MUTE_KEY) === '1') sfx.enabled = false;
} catch (e) { /* приватный режим — без сохранений */ }

const engine = new Engine({ onEvent: onEvent });

function onEvent(type, data) {
  sfx.play(type, data);

  if (type === 'hardDrop') {
    fx.shake = Math.min(11, 2.5 + (data.distance || 0) * 0.5);
  } else if (type === 'clear') {
    fx.flash = 0.45 + data.count * 0.12;
    fx.shake = Math.min(12, 3 + data.count * 2);
    for (const row of data.rows) {
      for (let c = 0; c < COLS; c++) {
        const id = engine.grid[row][c];
        if (id) burst(row, STYLE[TYPES[id - 1]].light, data.count);
      }
    }
    const head = (data.b2b ? 'B2B ' : '') +
      (data.spin === 'full' ? 'Т-СПИН' : data.spin === 'mini' ? 'МИНИ-СПИН' :
        data.count === 4 ? 'ТЕТРАДО' : data.combo > 0 ? 'КОМБО x' + (data.combo + 1) : '');
    if (head) {
      const color = data.spin ? '#d3b0ff' : data.count === 4 ? '#96e9ff' : '#ffd98a';
      showBanner(head, data.count + ' лин.  +' + data.gained.toLocaleString('ru-RU'), 1000, color);
    }
  } else if (type === 'perfect') {
    showBanner('ИДЕАЛЬНО!', '+' + data.bonus.toLocaleString('ru-RU'), 1500, '#ffe27a');
    fx.flash = 1;
  } else if (type === 'levelUp') {
    showBanner('УРОВЕНЬ ' + data.level, 'очкам теперь больше вес', 1100, '#9dffb0');
  } else if (type === 'gameOver') {
    if (data.score > best) {
      best = data.score;
      try { localStorage.setItem(BEST_KEY, String(best)); } catch (e) { /* ignore */ }
    }
    showBanner('КОНЕЦ', '', 1600, '#ff8f8f');
  }
}

/* ---------------- оверлей ---------------- */

let shownState = null;

function syncOverlay(force) {
  const state = engine.state;
  if (state === shownState && !force) return;
  shownState = state;
  document.body.dataset.state = state;

  if (state === 'playing') {
    dom.overlay.hidden = true;
    return;
  }
  dom.overlay.hidden = false;
  if (state === 'ready') {
    dom.overlayTitle.textContent = 'Кубопад';
    dom.overlayText.innerHTML =
      'Собирай ряды, держи фигуру в воздухе, крути в стену.<br>' +
      'Стрелки — движение и сброс, <b>Z</b>/<b>X</b> — поворот, <b>Space</b> — жёсткий сброс, <b>C</b> — отложка.';
    dom.overlayButton.textContent = 'Играть';
  } else if (state === 'paused') {
    dom.overlayTitle.textContent = 'Пауза';
    dom.overlayText.textContent = 'P или Esc — продолжить игру.';
    dom.overlayButton.textContent = 'Продолжить';
  } else {
    dom.overlayTitle.textContent = 'Игра окончена';
    const reason = engine.overReason || 'поле переполнено';
    dom.overlayText.innerHTML =
      reason + '.<br>Очки: <b>' + engine.score.toLocaleString('ru-RU') + '</b>' +
      ' · линий: ' + engine.lines + ' · уровень ' + engine.level +
      '<br>Рекорд: <b>' + best.toLocaleString('ru-RU') + '</b>';
    dom.overlayButton.textContent = 'Заново';
  }
}

function primaryAction() {
  sfx.ensure();
  if (engine.state === 'ready') engine.start();
  else if (engine.state === 'paused') engine.resume();
  else if (engine.state === 'over') engine.restart();
  syncOverlay(true);
}

dom.overlayButton.addEventListener('click', primaryAction);

/* ---------------- клавиатура: DAS/ARR ---------------- */

let dasDir = 0;
let dasTimer = 0;
let arrTimer = 0;
let softHeld = false;
let softTimer = 0;
const held = { '-1': false, '1': false };

function pressDir(dir) {
  held[String(dir)] = true;
  dasDir = dir;
  dasTimer = 0;
  arrTimer = 0;
  engine.move(dir);
}

function releaseDir(dir) {
  held[String(dir)] = false;
  const other = held[String(-dir)] ? -dir : 0;
  dasDir = other;
  dasTimer = 0;
  arrTimer = 0;
}

function updateInput(dt) {
  if (dasDir) {
    dasTimer += dt;
    if (dasTimer >= DAS) {
      arrTimer += dt;
      let steps = 0;
      while (arrTimer >= ARR && steps++ < 5) {
        arrTimer -= ARR;
        if (!engine.move(dasDir)) { arrTimer = 0; break; }
      }
    }
  }
  if (softHeld) {
    softTimer += dt;
    let steps = 0;
    while (softTimer >= SOFT && steps++ < 5) {
      softTimer -= SOFT;
      if (!engine.softDrop()) { softTimer = 0; break; }
    }
  }
}

const ROT_CW = ['ArrowUp', 'KeyW', 'KeyX', 'KeyE'];
const ROT_CCW = ['KeyZ', 'KeyQ'];
const ROT_180 = ['ControlLeft', 'ControlRight', 'KeyF'];

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
  if (e.repeat) return;
  const code = e.code;

  // Space/Enter всегда «в игру»: старт, продолжение после паузы, новая партия.
  if ((code === 'Space' || code === 'Enter') && engine.state !== 'playing') {
    primaryAction();
    return;
  }

  if (code === 'ArrowLeft') { pressDir(-1); return; }
  if (code === 'ArrowRight') { pressDir(1); return; }
  if (code === 'ArrowDown' || code === 'KeyS') {
    softHeld = true; softTimer = SOFT; return;   // первый шаг сразу
  }
  if (ROT_CW.indexOf(code) >= 0) { engine.rotate(1); return; }
  if (ROT_CCW.indexOf(code) >= 0) { engine.rotate(-1); return; }
  if (ROT_180.indexOf(code) >= 0) { engine.rotate(2); return; }
  if (code === 'Space') { engine.hardDrop(); return; }
  if (code === 'KeyC' || code === 'ShiftLeft' || code === 'ShiftRight') { engine.hold(); return; }
  if (code === 'KeyP' || code === 'Escape') { engine.togglePause(); syncOverlay(true); return; }
  if (code === 'KeyR') { sfx.ensure(); engine.restart(); syncOverlay(true); return; }
  if (code === 'KeyM') { toggleMute(); return; }
});

window.addEventListener('keyup', (e) => {
  const code = e.code;
  if (code === 'ArrowLeft') releaseDir(-1);
  else if (code === 'ArrowRight') releaseDir(1);
  else if (code === 'ArrowDown' || code === 'KeyS') softHeld = false;
});

function toggleMute() {
  const on = sfx.toggle();
  dom.muteBtn.textContent = on ? '🔊 звук' : '🔇 тихо';
  dom.muteBtn.setAttribute('aria-pressed', String(!on));
  try { localStorage.setItem(MUTE_KEY, on ? '0' : '1'); } catch (e) { /* ignore */ }
}
dom.muteBtn.textContent = sfx.enabled ? '🔊 звук' : '🔇 тихо';
dom.muteBtn.addEventListener('click', toggleMute);
dom.pauseBtn.addEventListener('click', () => {
  sfx.ensure();
  if (engine.state === 'playing') engine.pause();
  else primaryAction();
  syncOverlay(true);
});

/* ---------------- тап по карточке «Отложка» ---------------- */

dom.holdCard.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  sfx.ensure();
  if (engine.state !== 'playing') return;
  engine.hold();
});
dom.holdCard.addEventListener('contextmenu', (e) => e.preventDefault());

/* ---------------- сенсор: жесты по полю и кнопки ---------------- */

let cellPx = CELL;

function measure() {
  const rect = boardCanvas.getBoundingClientRect();
  if (rect.width) cellPx = rect.width / COLS;
}

let stroke = null;   // { x, y, t, steps, mode: 'idle' | 'soft' }

boardCanvas.addEventListener('pointerdown', (e) => {
  sfx.ensure();
  if (engine.state !== 'playing') { primaryAction(); return; }
  stroke = { x: e.clientX, y: e.clientY, t: performance.now(), steps: 0, mode: 'idle' };
  if (boardCanvas.setPointerCapture) {
    try { boardCanvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  }
});

boardCanvas.addEventListener('pointermove', (e) => {
  if (!stroke) return;
  const dx = e.clientX - stroke.x;
  const dy = e.clientY - stroke.y;
  // вертикальный свайп вниз = удержание ↓: фигура падает с интервалом SOFT,
  // пока палец/ЛКМ не отпущен.
  if (stroke.mode === 'idle' && dy > 26 && dy > Math.abs(dx)) {
    stroke.mode = 'soft';
    softHeld = true;
    softTimer = SOFT;       // первый шаг сразу, как при нажатии ↓
    return;
  }
  if (stroke.mode === 'soft') return;
  const step = Math.max(14, cellPx * 0.85);   // один «шаг» свайпа в CSS-пикселях
  const target = Math.round(dx / step);
  let guard = 0;
  while (stroke.steps !== target && guard++ < 6) {
    const dir = target > stroke.steps ? 1 : -1;
    engine.move(dir);        // упёрся в стену — шаг всё равно считаем сделанным
    stroke.steps += dir;
  }
});

boardCanvas.addEventListener('pointerup', (e) => {
  if (!stroke) return;
  const dx = e.clientX - stroke.x;
  const dy = e.clientY - stroke.y;
  const dt = performance.now() - stroke.t;
  if (stroke.mode === 'soft') {
    softHeld = false;
  } else if (Math.abs(dx) < 14 && Math.abs(dy) < 14 && dt < 400) {
    engine.rotate(1);
  }
  stroke = null;
});

boardCanvas.addEventListener('pointercancel', () => {
  if (stroke && stroke.mode === 'soft') softHeld = false;
  stroke = null;
});

const padActions = {
  left: () => pressDir(-1),
  right: () => pressDir(1),
  soft: () => { softHeld = true; softTimer = SOFT; },
  hard: () => engine.hardDrop(),
  rotateCW: () => engine.rotate(1),
  rotateCCW: () => engine.rotate(-1),
  rotate180: () => engine.rotate(2),
  hold: () => engine.hold(),
};

dom.pad.querySelectorAll('button[data-act]').forEach((btn) => {
  const act = btn.dataset.act;
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    sfx.ensure();
    const run = padActions[act];
    if (run) run();
    btn.classList.add('pressed');
  });
  const release = () => {
    btn.classList.remove('pressed');
    if (act === 'left') releaseDir(-1);
    else if (act === 'right') releaseDir(1);
    else if (act === 'soft') softHeld = false;
  };
  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointercancel', release);
  btn.addEventListener('pointerleave', release);
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
});

/* ---------------- пауза при уходе из вкладки ---------------- */

document.addEventListener('visibilitychange', () => {
  if (document.hidden && engine.state === 'playing') {
    engine.pause();
    syncOverlay(true);
  }
});
// Пауза по факту скрытия страницы; удерживаемые клавиши при этом отпускаем.
window.addEventListener('blur', () => { dasDir = 0; softHeld = false; });

window.addEventListener('resize', () => { refit(); measure(); });

/* ---------------- главный цикл ---------------- */

measure();
syncOverlay(true);
dom.best.textContent = best.toLocaleString('ru-RU');

let last = performance.now();

function frame(now) {
  const dt = Math.min(50, Math.max(0, now - last));
  last = now;

  updateInput(dt);
  engine.tick(dt);
  updateFx(dt);

  const view = engine.view();
  drawView(view);
  drawPreviews(view);
  updateStats(view);
  if (view.state !== shownState) syncOverlay(true);
  if (view.state === 'over') dom.best.textContent = best.toLocaleString('ru-RU');

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
})();
