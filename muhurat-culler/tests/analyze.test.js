const test = require('node:test');
const assert = require('node:assert');
const analyze = require('../analyze.js');

const image = fn => {
  const d = new Uint8ClampedArray(64 * 64 * 4);
  for (let i = 0; i < 4096; i++) d.fill(fn(i % 64, Math.floor(i / 64)), i * 4, i * 4 + 4);
  return analyze(d, 64, 64);
};

test('black image is dark and not sharp', () => {
  const r = image(() => 0);
  assert.ok(r.bright < 1 && r.sharp < 1);
});

test('hard edges score as sharp', () => {
  assert.ok(image((x, y) => ((x >> 2) + (y >> 2)) % 2 ? 255 : 0).sharp > 1000);
});

test('smooth gradient scores as blurry', () => {
  assert.ok(image(x => x * 4).sharp < 10);
});
