'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const gameSrc = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');

try {
  new vm.Script(gameSrc, { filename: 'game.js' });
  console.log('  ✓ game.js parses without syntax errors');
} catch (err) {
  console.error('  ✗ game.js syntax error:', err.message);
  process.exit(1);
}

const engineSrc = fs.readFileSync(path.join(__dirname, '..', 'engine.js'), 'utf8');
try {
  new vm.Script(engineSrc, { filename: 'engine.js' });
  console.log('  ✓ engine.js parses without syntax errors');
} catch (err) {
  console.error('  ✗ engine.js syntax error:', err.message);
  process.exit(1);
}

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

const requiredIds = [
  'board', 'hold', 'next', 'score', 'level', 'lines', 'time', 'best',
  'speed', 'chipCombo', 'chipB2B', 'overlay', 'overlayTitle', 'overlayText',
  'overlayButton', 'pad', 'muteBtn', 'pauseBtn', 'holdCard',
];

let missing = requiredIds.filter(id => !html.includes(`id="${id}"`));
if (missing.length) {
  console.error('  ✗ index.html missing ids:', missing.join(', '));
  process.exit(1);
}
console.log('  ✓ index.html has all required element ids');

const dataActs = ['left', 'right', 'soft', 'hard', 'rotateCW', 'rotateCCW', 'rotate180', 'hold'];
let missingActs = dataActs.filter(a => !html.includes(`data-act="${a}"`));
if (missingActs.length) {
  console.error('  ✗ index.html missing data-act:', missingActs.join(', '));
  process.exit(1);
}
console.log('  ✓ index.html has all pad data-act buttons');

console.log('\nAll UI contract tests passed.\n');
