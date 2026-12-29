function analyze(data, w, h) {
  const n = w * h;
  if (!n || !data || data.length < n * 4) {
    return { bright: 0, sharp: 0, offFocus: false, focusScore: 0 };
  }

  const lum = new Float32Array(n);
  let sumLum = 0;

  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const y = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    lum[i] = y;
    sumLum += y;
  }

  const bright = sumLum / n;

  // 1) Laplacian-style sharpness (existing metric)
  let lapSum = 0, lapSq = 0, lapCount = 0;
  // 2) Local gradient & off-focus edge-acutance check
  let gradSum = 0, microEdges = 0, softEdges = 0, sampled = 0;

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const c = lum[idx];
      const lap = 4 * c - lum[idx - 1] - lum[idx + 1] - lum[idx - w] - lum[idx + w];
      lapSum += lap;
      lapSq += lap * lap;
      lapCount++;

      const gx = Math.abs(lum[idx + 1] - lum[idx - 1]) * 0.5;
      const gy = Math.abs(lum[idx + w] - lum[idx - w]) * 0.5;
      const g = Math.hypot(gx, gy);
      gradSum += g;

      // Compare 1px step vs 3px step to catch out-of-focus / bokeh softness
      const xFar = x > 3 && x < w - 4 ? Math.abs(lum[idx + 3] - lum[idx - 3]) / 6 : g;
      const yFar = y > 3 && y < h - 4 ? Math.abs(lum[idx + w * 3] - lum[idx - w * 3]) / 6 : g;
      const gFar = Math.hypot(xFar, yFar);

      if (gFar > 10) {
        sampled++;
        if (g >= gFar * 0.78) microEdges++;
        else softEdges++;
      }
    }
  }

  const meanLap = lapCount ? lapSum / lapCount : 0;
  const sharp = lapCount ? Math.max(0, lapSq / lapCount - meanLap * meanLap) : 0;
  const meanGrad = lapCount ? gradSum / lapCount : 0;
  const acutance = sampled ? microEdges / sampled : 1;

  // Off-focus if overall gradient is soft OR edge acutance drops while background/subject has structure
  const offFocus =
    (meanGrad < 8.5 && sharp < 140) ||
    (sampled >= 40 && acutance < 0.42 && sharp < 260);

  const focusScore = +(acutance * 100).toFixed(1);
  return { bright, sharp, offFocus, focusScore };
}
