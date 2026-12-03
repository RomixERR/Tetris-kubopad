'use strict';

const assert = require('assert');
const {
  Engine,
  SPEED_MS_START,
  SPEED_MS_FLOOR,
  SPEED_CYCLE_PEAK,
  SPEED_CYCLE_RESET,
} = require('../engine.js');

const CYCLE = SPEED_CYCLE_PEAK - SPEED_CYCLE_RESET; // 400 000

function makeEngine() {
  return new Engine({ seed: 42, onEvent: () => {} });
}

// ---------- speedCycleScore: линейный рост до пика ----------

{
  const e = makeEngine();
  const checks = [
    [0, 0],
    [50000, 50000],
    [100000, 100000],
    [250000, 250000],
    [SPEED_CYCLE_PEAK, SPEED_CYCLE_PEAK],
  ];
  for (const [score, expected] of checks) {
    e.score = score;
    assert.strictEqual(e.speedCycleScore(), expected,
      `speedCycleScore(${score}) should be ${expected}`);
  }
  console.log('  ✓ speedCycleScore: linear in [0, PEAK]');
}

// ---------- speedCycleScore: пила после пика ----------

{
  const e = makeEngine();
  // сразу после пика → сброс к RESET
  e.score = SPEED_CYCLE_PEAK + 1;
  assert.strictEqual(e.speedCycleScore(), SPEED_CYCLE_RESET + 1);

  // ровно на границе второго цикла (PEAK + CYCLE = 900 000) → снова RESET
  e.score = SPEED_CYCLE_PEAK + CYCLE; // 900 000
  assert.strictEqual(e.speedCycleScore(), SPEED_CYCLE_RESET);

  // середина второго цикла
  e.score = SPEED_CYCLE_PEAK + CYCLE / 2; // 700 000
  assert.strictEqual(e.speedCycleScore(), SPEED_CYCLE_RESET + CYCLE / 2);

  // третий цикл
  e.score = SPEED_CYCLE_PEAK + 2 * CYCLE + 50000; // 1 350 000
  assert.strictEqual(e.speedCycleScore(), SPEED_CYCLE_RESET + 50000);

  console.log('  ✓ speedCycleScore: sawtooth after PEAK');
}

// ---------- dropInterval: границы ----------

{
  const e = makeEngine();

  e.score = 0;
  assert.strictEqual(e.dropInterval(), SPEED_MS_START,
    'score 0 → interval = START');

  e.score = SPEED_CYCLE_PEAK;
  assert.strictEqual(e.dropInterval(), SPEED_MS_FLOOR,
    'score at PEAK → interval = FLOOR');

  // сброс: на очке после пика → интервал соответствует cycleScore=100001
  e.score = SPEED_CYCLE_PEAK + 1;
  const t = (SPEED_CYCLE_RESET + 1) / SPEED_CYCLE_PEAK;
  const expected = Math.max(SPEED_MS_FLOOR,
    Math.round(SPEED_MS_START + (SPEED_MS_FLOOR - SPEED_MS_START) * t));
  assert.strictEqual(e.dropInterval(), expected);
  assert.ok(expected > SPEED_MS_FLOOR,
    'just after reset → strictly slower than FLOOR');

  console.log('  ✓ dropInterval: boundaries');
}

// ---------- dropInterval: никогда не ниже FLOOR и не выше START ----------

{
  const e = makeEngine();
  for (let s = 0; s <= 2 * SPEED_CYCLE_PEAK; s += 1000) {
    e.score = s;
    const ms = e.dropInterval();
    assert.ok(ms >= SPEED_MS_FLOOR, `score=${s}: ${ms} < FLOOR`);
    assert.ok(ms <= SPEED_MS_START, `score=${s}: ${ms} > START`);
  }
  console.log('  ✓ dropInterval: always in [FLOOR, START]');
}

// ---------- dropInterval: монотонное убывание внутри цикла ----------

{
  const e = makeEngine();
  let prev = SPEED_MS_START;
  for (let s = 0; s <= SPEED_CYCLE_PEAK; s += 5000) {
    e.score = s;
    const ms = e.dropInterval();
    assert.ok(ms <= prev, `score=${s}: interval ${ms} > prev ${prev}`);
    prev = ms;
  }
  console.log('  ✓ dropInterval: monotonically decreasing within cycle');
}

// ---------- резкий скачок (сброс) после пика ----------

{
  const e = makeEngine();
  e.score = SPEED_CYCLE_PEAK - 1;
  const peakMs = e.dropInterval();
  e.score = SPEED_CYCLE_PEAK + 1;
  const afterMs = e.dropInterval();
  assert.ok(afterMs > peakMs * 5,
    `reset jump: ${peakMs} → ${afterMs} must be ≥5× slower`);
  console.log('  ✓ dropInterval: sharp sawtooth reset at peak');
}

// ---------- view().speedLevel ----------

{
  const e = makeEngine();

  e.score = 0;
  let v = e.view();
  assert.strictEqual(v.speedLevel, 1, 'speedLevel at 0 = 1');

  e.score = SPEED_CYCLE_PEAK;
  v = e.view();
  assert.strictEqual(v.speedLevel, 10, 'speedLevel at PEAK = 10');

  e.score = SPEED_CYCLE_PEAK + 1;
  v = e.view();
  assert.strictEqual(v.speedLevel, 2, 'speedLevel just after reset = 2');

  for (let s = 0; s <= 3 * SPEED_CYCLE_PEAK; s += 7000) {
    e.score = s;
    const sl = e.view().speedLevel;
    assert.ok(sl >= 1 && sl <= 10, `score=${s}: speedLevel=${sl} out of [1,10]`);
  }
  console.log('  ✓ view().speedLevel in [1, 10], cycles correctly');
}

// ---------- период пилы = CYCLE ----------

{
  const e = makeEngine();
  for (const offset of [0, 1, CYCLE / 2, CYCLE - 1]) {
    e.score = SPEED_CYCLE_PEAK + CYCLE + offset;
    const cycleS1 = e.speedCycleScore();
    e.score = SPEED_CYCLE_PEAK + 2 * CYCLE + offset;
    const cycleS2 = e.speedCycleScore();
    assert.strictEqual(cycleS1, cycleS2,
      `period=CYCLE: offset=${offset}`);
  }
  console.log('  ✓ sawtooth period = CYCLE (400k)');
}

console.log('\nAll engine speed-curve tests passed.\n');
