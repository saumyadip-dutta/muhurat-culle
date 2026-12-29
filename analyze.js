function analyze(data, w, h, subjectBoxes) {
  const n = w * h;
  if (!n || !data || data.length < n * 4) {
    return {
      bright: 0,
      sharp: 0,
      subjectSharp: null,
      effectiveSharp: 0,
      offFocus: false,
      focusScore: 0
    };
  }

  const lum = new Float32Array(n);
  let sumLum = 0;

  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const y = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    lum[i] = y;
    sumLum += y;
  }

  const bright = sumLum / n;

  function measureRegion(x0, y0, x1, y1) {
    const sx = Math.max(2, Math.floor(x0));
    const sy = Math.max(2, Math.floor(y0));
    const ex = Math.min(w - 3, Math.ceil(x1));
    const ey = Math.min(h - 3, Math.ceil(y1));

    if (ex <= sx || ey <= sy) {
      return { sharp: 0, meanGrad: 0, crispRatio: 1, focusScore: 0, sampled: 0 };
    }

    // 1) Laplacian-style sharpness
    let lapSum = 0, lapSq = 0, lapCount = 0;
    // 2) Local gradient & off-focus edge-acutance check
    let gradSum = 0, crispEdges = 0, sampled = 0;

    for (let y = sy; y <= ey; y++) {
      const row = y * w;
      for (let x = sx; x <= ex; x++) {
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

        // Compare 1px gradient against wider 2px edge falloff for off-focus blur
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

    return { sharp, meanGrad, crispRatio, focusScore, sampled };
  }

  // Full-frame metrics
  const full = measureRegion(2, 2, w - 3, h - 3);
  const sharp = full.sharp;

  // Subject / human ROI metrics (if MediaPipe face/subject boxes are provided)
  let subjectSharp = null;
  let bestSubject = null;

  if (Array.isArray(subjectBoxes) && subjectBoxes.length > 0) {
    for (const box of subjectBoxes) {
      if (!box) continue;
      const x0 = box.x * w;
      const y0 = box.y * h;
      const x1 = (box.x + box.w) * w;
      const y1 = (box.y + box.h) * h;
      const metrics = measureRegion(x0, y0, x1, y1);
      if (!bestSubject || metrics.sharp > bestSubject.sharp) {
        bestSubject = metrics;
      }
    }
    if (bestSubject) {
      subjectSharp = bestSubject.sharp;
    }
  }

  const hasSubject = bestSubject !== null && bestSubject.sampled >= 8;
  const active = hasSubject ? bestSubject : full;

  // In bokeh portraits, subjectSharp can be higher than full-frame sharp
  const effectiveSharp = hasSubject ? Math.max(sharp, subjectSharp * 1.15) : sharp;
  const focusScore = active.focusScore;

  // Catch low-contrast night/soft frames, out-of-focus edges, and shallow focus-score drops
  const offFocus =
    (active.sharp < 240 && active.meanGrad < 14) ||
    (active.sampled >= 15 && active.crispRatio < 0.68 && active.sharp < 550) ||
    (focusScore < 62 && active.sharp < 450);

  return {
    bright,
    sharp,
    subjectSharp,
    effectiveSharp,
    offFocus,
    focusScore
  };
}
