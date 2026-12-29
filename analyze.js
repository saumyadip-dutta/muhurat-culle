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
  let gradSum = 0, crispEdges = 0, sampled = 0;

  for (let y = 2; y < h - 2; y++) {
    const row = y * w;
    for (let x = 2; x < w - 2; x++) {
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

      // Compare 1px gradient against wider 2px/4px edge falloff for off-focus blur
      const gxWide = Math.abs(lum[idx + 2] - lum[idx - 2]) * 0.25;
      const gyWide = Math.abs(lum[idx + w * 2] - lum[idx - w * 2]) * 0.25;
      const gWide = Math.hypot(gxWide, gyWide);

      if (gWide > 5) {
        sampled++;
        if (g >= gWide * 0.92) crispEdges++;
      }
    }
  }

  const meanLap = lapCount ? lapSum / lapCount : 0;
  const sharp = lapCount ? Math.max(0, lapSq / lapCount - meanLap * meanLap) : 0;
  const meanGrad = lapCount ? gradSum / lapCount : 0;
  const crispRatio = sampled ? crispEdges / sampled : 1;
  const focusScore = +(crispRatio * 100).toFixed(1);

  // Catch low-contrast night/soft frames, out-of-focus edges, and shallow focus-score drops
  const offFocus =
    (sharp < 240 && meanGrad < 14) ||
    (sampled >= 15 && crispRatio < 0.68 && sharp < 550) ||
    (focusScore < 62 && sharp < 450);

  return { bright, sharp, offFocus, focusScore };
}
