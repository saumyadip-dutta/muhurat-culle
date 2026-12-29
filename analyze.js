// Pure image maths, shared by the app and the tests.
(function (root) {
  // data: RGBA pixels. Returns { bright: mean luminance, sharp: Laplacian variance }.
  // Sharpness uses the sharpest 10% of an 8x8 tile grid, so a blurred
  // background (bokeh) does not mark a sharp subject as blurry.
  function analyze(data, w, h) {
    const g = new Float32Array(w * h);
    let sum = 0;
    for (let i = 0; i < g.length; i++) {
      g[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
      sum += g[i];
    }
    const tiles = Array.from({ length: 64 }, () => ({ n: 0, s: 0, q: 0 }));
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const l = g[i - 1] + g[i + 1] + g[i - w] + g[i + w] - 4 * g[i];
        const t = tiles[Math.floor(y * 8 / h) * 8 + Math.floor(x * 8 / w)];
        t.n++; t.s += l; t.q += l * l;
      }
    }
    const v = tiles.filter(t => t.n).map(t => t.q / t.n - (t.s / t.n) ** 2).sort((a, b) => b - a);
    const top = v.slice(0, Math.max(1, Math.ceil(v.length * 0.1)));
    return { bright: sum / g.length, sharp: top.reduce((a, b) => a + b, 0) / (top.length || 1) };
  }
  root.analyze = analyze;
  if (typeof module !== 'undefined') module.exports = analyze;
})(typeof window !== 'undefined' ? window : globalThis);
