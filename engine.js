/*
 * Кубопад — игровой движок.
 * Никакого DOM: тот же файл работает в браузере и в Node (для тестов).
 *
 * Механика: 7 фигур, 7-bag генератор, повороты с wall kick (таблицы SRS),
 * lock delay с ограничением сбросов, hold, T-спины, B2B, combo, perfect clear.
 */
'use strict';

const COLS = 10;          // ширина поля
const ROWS = 18;          // видимая высота поля
const HIDDEN = 2;         // буферные строки сверху: фигура «въезжает» из-за края
const HEIGHT = ROWS + HIDDEN;

const LOCK_DELAY = 500;   // мс, пока фигура стоит на опоре
const MAX_RESETS = 15;    // сколько раз можно сбросить lock delay движением/поворотом
const CLEAR_MS = 260;     // длительность анимации уничтожения линий
const SOFT_DROP_MS = 30;  // интервал мягкого сброса

// ---- кривая скорости: пила по очкам ----
const SPEED_MS_START    = 1000;     // пауза между клетками в начале цикла
const SPEED_MS_FLOOR    = 80;       // потолок скорости: быстрее не будет никогда
const SPEED_CYCLE_PEAK  = 500000;   // очки, на которых скорость на пике
const SPEED_CYCLE_RESET = 100000;   // до каких очков сбрасывается скорость

const TYPES = ['I', 'J', 'L', 'O', 'S', 'T', 'Z'];
const COLOR_ID = { I: 1, J: 2, L: 3, O: 4, S: 5, T: 6, Z: 7 };

const BASE_SHAPE = {
  I: '....\nIIII\n....\n....',
  J: 'J..\nJJJ\n...',
  L: '..L\nLLL\n...',
  O: 'OO\nOO',
  S: '.SS\nSS.\n...',
  T: '.T.\nTTT\n...',
  Z: 'ZZ.\n.ZZ\n...',
};

/** 'X.X\n...' -> [[1,0,1,0],...] */
function toMatrix(text) {
  return text.split('\n').map((row) => Array.from(row, (ch) => (ch === '.' ? 0 : 1)));
}

/** Честный поворот квадратной матрицы на 90° по часовой. */
function rotateCW(m) {
  const n = m.length;
  const out = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) out[i][j] = m[n - 1 - j][i];
  }
  return out;
}

// SHAPES[type][rot] — rot 0 = спавн, 1 = поворот по часовой и т.д.
const SHAPES = {};
for (const t of TYPES) {
  let m = toMatrix(BASE_SHAPE[t]);
  SHAPES[t] = [m];
  for (let r = 1; r < 4; r++) {
    m = rotateCW(m);
    SHAPES[t][r] = m;
  }
}

/*
 * Таблицы смещений (wall kick). В SRS ось Y смотрит вверх, здесь — вниз,
 * поэтому вертикальные смещения перевёрнуты относительно оригинала.
 */
const KICKS_JLSTZ = {
  '01': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '10': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  '12': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  '21': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '23': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '32': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '30': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '03': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
};

const KICKS_I = {
  '01': [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
  '10': [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
  '12': [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
  '21': [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  '23': [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
  '32': [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
  '30': [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  '03': [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
};

const KICKS_180 = [
  [0, 0], [0, -1], [1, 0], [-1, 0], [1, -1], [-1, -1], [0, 1],
];

const LINE_SCORES = [0, 100, 300, 500, 800];
const T_SPIN_SCORES = [400, 800, 1200, 1600];
const MINI_SPIN_SCORES = [100, 200, 400, 400];
const PERFECT_SCORES = [0, 1000, 1800, 2500, 3000];

// Угол T (центр 3x3) — какие два «передних» угла соответствуют носу фигуры.
const T_FRONT = {
  0: [[-1, -1], [1, -1]],
  1: [[1, -1], [1, 1]],
  2: [[-1, 1], [1, 1]],
  3: [[-1, -1], [-1, 1]],
};

function makeRandom(seed) {
  if (seed === undefined || seed === null) return Math.random;
  let s = (seed >>> 0) || 1;
  return function lcg() {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

class Engine {
  constructor(options = {}) {
    this.rand = makeRandom(options.seed);
    this.onEvent = options.onEvent || function () {};
    this.reset();
  }

  reset() {
    this.grid = Array.from({ length: HEIGHT }, () => new Array(COLS).fill(0));
    this.bag = [];
    this.queue = [];
    this.holdType = null;
    this.canHold = true;
    this.piece = null;
    this.score = 0;
    this.lines = 0;
    this.level = 1;
    this.pieceCount = 0;
    this.combo = -1;
    this.b2b = false;
    this.spinStreak = 0;
    this.time = 0;
    this.dropTimer = 0;
    this.lockTimer = 0;
    this.resets = 0;
    this.clearTimer = 0;
    this.clearing = [];
    this.pendingClear = null;
    this.lastAction = null;
    this.state = 'ready';
    this.overReason = null;

    for (let i = 0; i < 5; i++) this.queue.push(this.takeFromBag());
  }

  /* ---------- поток событий ---------- */

  emit(type, payload) {
    this.onEvent(type, payload || {});
  }

  /* ---------- вспомогательное ---------- */

  takeFromBag() {
    if (this.bag.length === 0) {
      this.bag = TYPES.slice();
      for (let i = this.bag.length - 1; i > 0; i--) {
        const j = Math.floor(this.rand() * (i + 1));
        [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]];
      }
    }
    return this.bag.pop();
  }

  playable() {
    return this.state === 'playing' && this.piece !== null && this.clearTimer <= 0;
  }

  collides(mat, x, y) {
    const n = mat.length;
    for (let r = 0; r < n; r++) {
      const row = mat[r];
      for (let c = 0; c < n; c++) {
        if (!row[c]) continue;
        const gx = x + c;
        const gy = y + r;
        if (gx < 0 || gx >= COLS || gy >= HEIGHT) return true;
        if (gy >= 0 && this.grid[gy][gx]) return true;
      }
    }
    return false;
  }

  grounded() {
    const p = this.piece;
    return p ? this.collides(p.mat, p.x, p.y + 1) : false;
  }

  /** Позиция «призрака» — куда упадёт фигура при жёстком сбросе. */
  ghostY() {
    const p = this.piece;
    if (!p) return 0;
    let y = p.y;
    while (!this.collides(p.mat, p.x, y + 1)) y++;
    return y;
  }

  /** Позиция в пилообразном цикле скорости (в очках): 0…SPEED_CYCLE_PEAK. */
  speedCycleScore() {
    let s = this.score;
    if (s > SPEED_CYCLE_PEAK) {
      const cycle = SPEED_CYCLE_PEAK - SPEED_CYCLE_RESET; // 400 000
      s = SPEED_CYCLE_RESET + ((s - SPEED_CYCLE_RESET) % cycle);
    }
    return s;
  }

  dropInterval() {
    const t = this.speedCycleScore() / SPEED_CYCLE_PEAK;  // 0…1
    const ms = SPEED_MS_START + (SPEED_MS_FLOOR - SPEED_MS_START) * t;
    return Math.max(SPEED_MS_FLOOR, Math.round(ms));
  }

  fillFieldRows() {
    const rows = [];
    for (let r = 0; r < HEIGHT; r++) {
      if (this.grid[r].every((v) => v !== 0)) rows.push(r);
    }
    return rows;
  }

  cellsOf(mat, x, y) {
    const out = [];
    for (let r = 0; r < mat.length; r++) {
      for (let c = 0; c < mat.length; c++) {
        if (mat[r][c]) out.push([x + c, y + r]);
      }
    }
    return out;
  }

  /* ---------- действия игрока ---------- */

  start() {
    if (this.state === 'playing') return;
    const fresh = this.state === 'ready' || this.state === 'over';
    if (fresh) this.reset();
    this.state = 'playing';
    this.emit('start', { fresh });
    if (!this.piece) this.nextPiece();
  }

  pause() {
    if (this.state !== 'playing') return false;
    this.state = 'paused';
    this.emit('pause');
    return true;
  }

  resume() {
    if (this.state !== 'paused') return false;
    this.state = 'playing';
    this.emit('resume');
    return true;
  }

  togglePause() {
    if (this.state === 'playing') return this.pause();
    return this.resume();
  }

  /** Новая партия в любой момент: чистое поле, чистый счёт. */
  restart() {
    this.reset();
    this.state = 'playing';
    this.emit('start', { fresh: true, restart: true });
    if (!this.piece) this.nextPiece();
  }

  move(dir) {
    if (!this.playable()) return false;
    const p = this.piece;
    if (this.collides(p.mat, p.x + dir, p.y)) {
      this.emit('blocked', { what: 'move', dir });
      return false;
    }
    p.x += dir;
    this.lastAction = 'move';
    this.resetLock();
    this.emit('move', { dir });
    return true;
  }

  rotate(dir) {
    if (!this.playable()) return false;
    const p = this.piece;
    const from = p.rot;
    const to = (from + (dir === 2 ? 2 : dir) + 4) % 4;
    if (p.type === 'O') {
      this.emit('rotate', { from, to, noop: true });
      return true;
    }
    const mat = SHAPES[p.type][to];
    const table = dir === 2 ? KICKS_180 : (p.type === 'I' ? KICKS_I : KICKS_JLSTZ)[`${from}${to}`] || [[0, 0]];

    for (const [kx, ky] of table) {
      if (this.collides(mat, p.x + kx, p.y + ky)) continue;
      p.mat = mat;
      p.rot = to;
      p.x += kx;
      p.y += ky;
      this.lastAction = 'rotate';

      // IRI: кик поднял фигуру — опускаем её до опоры, чтобы не «зависать».
      if (ky < 0) {
        let shifted = 0;
        while (!this.collides(p.mat, p.x, p.y + 1)) {
          p.y++;
          shifted++;
        }
        if (shifted) this.emit('shiftDown', { cells: shifted });
      }

      this.resetLock();
      this.emit('rotate', { from, to, kick: [kx, ky] });
      return true;
    }

    this.emit('blocked', { what: 'rotate', from, to });
    return false;
  }

  softDrop() {
    if (!this.playable()) return false;
    const p = this.piece;
    if (this.collides(p.mat, p.x, p.y + 1)) return false;
    p.y++;
    this.score += 1;
    this.dropTimer = 0;
    this.lastAction = 'drop';
    this.emit('softDrop');
    return true;
  }

  hardDrop() {
    if (!this.playable()) return false;
    const p = this.piece;
    let distance = 0;
    while (!this.collides(p.mat, p.x, p.y + 1)) {
      p.y++;
      distance++;
    }
    this.score += distance * 2;
    this.lastAction = 'drop';
    this.emit('hardDrop', { distance });
    this.lock();
    return true;
  }

  hold() {
    if (this.state !== 'playing' || this.clearTimer > 0 || !this.piece) return false;
    if (!this.canHold) {
      this.emit('blocked', { what: 'hold' });
      return false;
    }
    const current = this.piece.type;
    const incoming = this.holdType;
    this.holdType = current;
    if (incoming) {
      this.spawn(incoming);
    } else {
      this.nextPiece();
    }
    this.canHold = false;
    this.emit('hold', { stored: current, outgoing: incoming });
    return true;
  }

  /* ---------- внутреннее ---------- */

  resetLock() {
    if (!this.piece) return;
    if (!this.grounded()) {
      this.lockTimer = 0;
      return;
    }
    if (this.resets < MAX_RESETS) {
      this.resets++;
      this.lockTimer = 0;
    }
  }

  spawn(type) {
    const mat = SHAPES[type][0];
    const filled = this.cellsOf(mat, 0, 0);
    const minR = Math.min(...filled.map((c) => c[1]));
    const x = Math.floor((COLS - mat.length) / 2);
    const y = HIDDEN - minR;

    this.piece = { type, mat, rot: 0, x, y };
    this.pieceCount++;
    this.dropTimer = 0;
    this.lockTimer = 0;
    this.resets = 0;
    this.lastAction = null;
    this.emit('spawn', { type });

    if (this.collides(mat, x, y)) {
      this.gameOver('Верх поля занят');
      return false;
    }
    return true;
  }

  nextPiece() {
    const type = this.queue.shift();
    this.queue.push(this.takeFromBag());
    this.canHold = true;
    return this.spawn(type);
  }

  detectSpin() {
    const p = this.piece;
    if (!p || p.type !== 'T' || this.lastAction !== 'rotate') return null;
    const cx = p.x + 1;
    const cy = p.y + 1;
    const solid = (dx, dy) => {
      const gx = cx + dx;
      const gy = cy + dy;
      if (gx < 0 || gx >= COLS || gy >= HEIGHT) return true; // стена считается опорой
      return gy >= 0 && this.grid[gy][gx] !== 0;
    };
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    const filled = corners.filter(([dx, dy]) => solid(dx, dy)).length;
    if (filled < 3) return null;
    const front = T_FRONT[p.rot];
    const frontFull = front.every(([dx, dy]) => solid(dx, dy));
    return frontFull ? 'full' : 'mini';
  }

  lock() {
    const p = this.piece;
    if (!p) return;

    const spin = this.detectSpin();
    const cells = this.cellsOf(p.mat, p.x, p.y);
    let visible = false;
    for (const [gx, gy] of cells) {
      if (gy >= 0 && gy < HEIGHT && gx >= 0 && gx < COLS) this.grid[gy][gx] = COLOR_ID[p.type];
      if (gy >= HIDDEN) visible = true;
    }

    this.emit('lock', { type: p.type, spin });
    this.piece = null;

    if (!visible) {
      this.gameOver('Фигура зафиксировалась в буфере над полем');
      return;
    }

    const rows = this.fillFieldRows();
    const count = rows.length;

    if (count === 0) {
      this.combo = -1;
      this.nextPiece();
      return;
    }

    /* --- очки --- */
    const difficult = spin !== null || count === 4;
    let base = spin === 'full' ? T_SPIN_SCORES[count]
      : spin === 'mini' ? MINI_SPIN_SCORES[count]
      : LINE_SCORES[count];

    if (spin !== null) this.spinStreak++;
    else if (count === 4) this.spinStreak = 0; // тетрадо не ломает цепочку спинов, но и не продлевает её
    else this.spinStreak = 0;

    const chained = this.b2b && difficult;
    if (chained) base = Math.floor(base * 1.5);
    this.b2b = difficult;

    this.combo += 1;
    const comboBonus = 50 * Math.max(0, this.combo) * this.level;

    const gained = base * this.level + comboBonus;
    this.score += gained;
    this.lines += count;
    this.clearing = rows;
    this.clearTimer = CLEAR_MS;
    this.pendingClear = { count, chained };

    this.emit('clear', {
      rows,
      count,
      spin,
      b2b: chained,
      combo: this.combo,
      gained,
    });

    const nextLevel = Math.floor(this.lines / 10) + 1;
    if (nextLevel > this.level) {
      this.level = nextLevel;
      this.emit('levelUp', { level: this.level });
    }
  }

  collapse() {
    const remove = new Set(this.clearing);
    const kept = [];
    for (let r = 0; r < HEIGHT; r++) {
      if (!remove.has(r)) kept.push(this.grid[r]);
    }
    while (kept.length < HEIGHT) kept.unshift(new Array(COLS).fill(0));
    this.grid = kept;
    this.clearing = [];
    this.clearTimer = 0;

    const empty = this.grid.every((row) => row.every((v) => v === 0));
    if (empty) {
      const count = remove.size;
      const chained = this.pendingClear ? this.pendingClear.chained : false;
      // Идеальная очистка; тетрадо в цепочке B2B ценится выше.
      const bonus = (PERFECT_SCORES[count] + (chained && count === 4 ? 2000 : 0)) * this.level;
      this.score += bonus;
      this.pendingClear = null;
      this.emit('perfect', { count, bonus, chained });
    }

    this.emit('collapse', { rows: Array.from(remove) });
    this.nextPiece();
  }

  gameOver(reason) {
    if (this.state === 'over') return;
    this.state = 'over';
    this.overReason = reason;
    this.piece = null;
    this.emit('gameOver', { reason, score: this.score, lines: this.lines });
  }

  /** Один шаг времени. Вызывать каждый кадр с dt в миллисекундах. */
  tick(dt) {
    if (this.state !== 'playing') return;
    this.time += dt;

    if (this.clearTimer > 0) {
      this.clearTimer -= dt;
      if (this.clearTimer <= 0) this.collapse();
      return;
    }

    const p = this.piece;
    if (!p) return;

    this.dropTimer += dt;
    const interval = this.dropInterval();
    let guard = 0;
    while (this.dropTimer >= interval && guard++ < 40) {
      this.dropTimer -= interval;
      if (this.collides(p.mat, p.x, p.y + 1)) break;
      p.y++;
      this.emit('gravity');
    }

    if (this.grounded()) {
      this.lockTimer += dt;
      if (this.lockTimer >= LOCK_DELAY) this.lock();
    } else {
      this.lockTimer = 0;
    }
  }

  clearProgress() {
    return this.clearTimer > 0 ? 1 - this.clearTimer / CLEAR_MS : 1;
  }

  /** Снимок для отрисовки (можно вызывать каждый кадр). */
  view() {
    return {
      grid: this.grid,
      piece: this.piece,
      ghostY: this.ghostY(),
      queue: this.queue,
      holdType: this.holdType,
      canHold: this.canHold,
      clearing: this.clearing,
      clearProgress: this.clearProgress(),
      state: this.state,
      score: this.score,
      lines: this.lines,
      level: this.level,
      speedLevel: 1 + Math.floor(this.speedCycleScore() * 9 / SPEED_CYCLE_PEAK),
      combo: this.combo,
      b2b: this.b2b,
      time: this.time,
    };
  }
}

const KUBOPAD_ENGINE_API = {
  Engine,
  COLS, ROWS, HIDDEN, HEIGHT, TYPES, COLOR_ID,
  SHAPES, LOCK_DELAY, CLEAR_MS, SOFT_DROP_MS,
  SPEED_MS_START, SPEED_MS_FLOOR, SPEED_CYCLE_PEAK, SPEED_CYCLE_RESET,
};

if (typeof window !== 'undefined') window.Kubopad = KUBOPAD_ENGINE_API;
if (typeof module !== 'undefined' && module.exports) module.exports = KUBOPAD_ENGINE_API;
