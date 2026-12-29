(() => {
  const STORAGE = {
    auth: 'muhurat_culler_auth_v1',
    pass: 'muhurat_culler_pass_v1',
    defaults: 'muhurat_culler_defaults_v1',
    limits: 'muhurat_culler_limits_v1'
  };

  const DEFAULT_PASS = 'muhurat123';
  const DEFAULT_LIMITS = { blur: 60, dark: 40 };

  const gate = document.getElementById('gate');
  const gateForm = document.getElementById('gateForm');
  const gatePass = document.getElementById('gatePass');
  const gateError = document.getElementById('gateError');
  const appEl = document.getElementById('app');

  const filesInput = document.getElementById('files');
  const folderInput = document.getElementById('folder');
  const zipBtn = document.getElementById('zip');
  const clearBtn = document.getElementById('clear');
  const lockBtn = document.getElementById('lockBtn');
  const adminBtn = document.getElementById('adminBtn');

  const blurInput = document.getElementById('blur');
  const darkInput = document.getElementById('dark');
  const blurOut = document.getElementById('blurOut');
  const darkOut = document.getElementById('darkOut');
  const filtersNav = document.getElementById('filters');
  const statusEl = document.getElementById('status');
  const gridEl = document.getElementById('grid');

  const viewer = document.getElementById('viewer');
  const bigImg = document.getElementById('big');
  const infoEl = document.getElementById('info');

  const adminModal = document.getElementById('adminModal');
  const defBlurInput = document.getElementById('defBlur');
  const defDarkInput = document.getElementById('defDark');
  const saveAdminDefaultsBtn = document.getElementById('saveAdminDefaults');
  const newAdminPassInput = document.getElementById('newAdminPass');
  const changeAdminPassBtn = document.getElementById('changeAdminPass');
  const adminLogoutBtn = document.getElementById('adminLogout');
  const closeAdminBtn = document.getElementById('closeAdmin');

  let items = [];
  let activeFilter = 'all';
  let viewerIndex = -1;
  let busyCount = 0;
  let totalBatch = 0;
  let doneBatch = 0;

  let renderRafId = 0;
  let lastRenderTime = 0;
  const filterButtons = new Map();

  function clamp(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  }

  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return { ...fallback, ...JSON.parse(raw) };
    } catch {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  }

  function getAdminDefaults() {
    const saved = readJSON(STORAGE.defaults, DEFAULT_LIMITS);
    return {
      blur: clamp(saved.blur, 0, 600, DEFAULT_LIMITS.blur),
      dark: clamp(saved.dark, 0, 120, DEFAULT_LIMITS.dark)
    };
  }

  function getMachineLimits() {
    const base = getAdminDefaults();
    const saved = readJSON(STORAGE.limits, null);
    if (!saved) return { ...base };
    return {
      blur: clamp(saved.blur, 0, 600, base.blur),
      dark: clamp(saved.dark, 0, 120, base.dark)
    };
  }

  function saveMachineLimits(blur, dark) {
    const next = {
      blur: clamp(blur, 0, 600, DEFAULT_LIMITS.blur),
      dark: clamp(dark, 0, 120, DEFAULT_LIMITS.dark)
    };
    writeJSON(STORAGE.limits, next);
    return next;
  }

  function getStoredPassword() {
    return localStorage.getItem(STORAGE.pass) || DEFAULT_PASS;
  }

  function syncSliderOutputs() {
    blurOut.textContent = blurInput.value;
    darkOut.textContent = darkInput.value;
  }

  function applyMachineLimitsToUI() {
    const limits = getMachineLimits();
    blurInput.value = String(limits.blur);
    darkInput.value = String(limits.dark);
    syncSliderOutputs();
  }

  function classifyItem(item) {
    if (item.removed) return 'removed';
    if (item.manual === 'good') return 'good';
    if (item.manual === 'eyes') return 'eyes';
    if (item.manual === 'blur') return 'blur';
    if (item.manual === 'dark') return 'dark';

    const blurLimit = clamp(blurInput.value, 0, 600, DEFAULT_LIMITS.blur);
    const darkLimit = clamp(darkInput.value, 0, 120, DEFAULT_LIMITS.dark);

    if (item.eyesClosed) return 'eyes';
    if (item.bright < darkLimit) return 'dark';

    const hasSubject = (item.faceCount || 0) > 0 && typeof item.subjectSharp === 'number';
    const sharpnessToCheck = hasSubject
      ? Math.max(item.sharp, item.subjectSharp * 1.25, item.effectiveSharp || 0)
      : Math.max(item.sharp, item.effectiveSharp || 0);

    if (sharpnessToCheck < blurLimit) return 'blur';
    if (item.offFocus && !hasSubject && item.sharp < blurLimit * 1.2) return 'blur';
    return 'good';
  }

  function ensureFilterButtons() {
    if (filterButtons.size) return;
    const defs = [
      ['all', 'All'],
      ['good', 'Good'],
      ['eyes', 'Eyes'],
      ['blur', 'Blur'],
      ['dark', 'Dark'],
      ['removed', 'Removed']
    ];
    filtersNav.innerHTML = '';
    for (const [key, label] of defs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn';
      btn.dataset.label = label;
      btn.addEventListener('click', () => {
        activeFilter = key;
        renderNow();
      });
      filtersNav.appendChild(btn);
      filterButtons.set(key, btn);
    }
  }

  function renderFilters(counts) {
    ensureFilterButtons();
    for (const [key, btn] of filterButtons.entries()) {
      btn.textContent = `${btn.dataset.label} (${counts[key] || 0})`;
      btn.classList.toggle('active', activeFilter === key);
    }
    zipBtn.disabled = counts.good === 0 || busyCount > 0;
  }

  function updateStatus(counts) {
    const limits = getMachineLimits();
    if (busyCount > 0) {
      const done = Math.min(totalBatch, doneBatch);
      statusEl.textContent = `Analyzing ${done}/${totalBatch} photo(s) (${busyCount} active) · Saved limits: Blur ${limits.blur}, Dark ${limits.dark}.`;
    } else if (!items.length) {
      statusEl.textContent = `Drop photos here, or use the buttons above. Nothing is uploaded. Saved limits: Blur ${limits.blur}, Dark ${limits.dark}.`;
    } else {
      statusEl.textContent = `${items.length} photo(s) loaded (Good: ${counts.good}, Eyes: ${counts.eyes}, Blur: ${counts.blur}, Dark: ${counts.dark}) · Saved limits: Blur ${limits.blur}, Dark ${limits.dark}.`;
    }
  }

  function buildCard(item) {
    const cat = classifyItem(item);
    const card = document.createElement('article');
    card.className = `card tag-${cat}`;
    item.el = card;

    const img = document.createElement('img');
    img.src = item.url;
    img.alt = item.name;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('click', () => {
      const idx = items.indexOf(item);
      if (idx !== -1) openViewer(idx);
    });

    const meta = document.createElement('div');
    meta.className = 'meta';
    const titleEl = document.createElement('strong');
    titleEl.title = item.name;
    titleEl.textContent = item.name;

    const statsEl = document.createElement('span');
    item.statsEl = statsEl;
    meta.append(titleEl, statsEl);

    const actions = document.createElement('div');
    actions.className = 'actions';

    const makeBtn = (label, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn sm';
      b.textContent = label;
      b.addEventListener('click', fn);
      return b;
    };

    actions.append(
      makeBtn('Good', () => { item.manual = 'good'; item.removed = false; updateCard(item); renderCountsOnly(); }),
      makeBtn('Eyes', () => { item.manual = 'eyes'; item.removed = false; updateCard(item); renderCountsOnly(); }),
      makeBtn('Remove', () => { item.removed = !item.removed; updateCard(item); renderCountsOnly(); })
    );

    card.append(img, meta, actions);
    updateCard(item);
    return card;
  }

  function updateCard(item) {
    const cat = classifyItem(item);
    if (item.el) {
      item.el.className = `card tag-${cat}`;
    }
    if (item.statsEl) {
      const subjPart = typeof item.subjectSharp === 'number' ? ` · subj ${Math.round(item.subjectSharp)}` : '';
      item.statsEl.textContent = `${cat.toUpperCase()} · sharp ${Math.round(item.sharp)}${subjPart} · focus ${item.focusScore}% · bright ${Math.round(item.bright)}`;
    }
  }

  function computeCounts() {
    const counts = { all: items.length, good: 0, eyes: 0, blur: 0, dark: 0, removed: 0 };
    for (const item of items) {
      const cat = classifyItem(item);
      counts[cat] = (counts[cat] || 0) + 1;
    }
    return counts;
  }

  function renderCountsOnly() {
    const counts = computeCounts();
    renderFilters(counts);
    updateStatus(counts);
  }

  function renderNow() {
    renderRafId = 0;
    lastRenderTime = performance.now();

    const counts = computeCounts();
    renderFilters(counts);
    updateStatus(counts);

    const frag = document.createDocumentFragment();
    for (const item of items) {
      const cat = classifyItem(item);
      const visible = activeFilter === 'all' || cat === activeFilter;
      if (!visible) continue;

      const card = item.el || buildCard(item);
      updateCard(item);
      frag.appendChild(card);
    }

    gridEl.replaceChildren(frag);
  }

  function scheduleRender(force = false) {
    if (force) {
      if (renderRafId) {
        cancelAnimationFrame(renderRafId);
        renderRafId = 0;
      }
      renderNow();
      return;
    }
    if (renderRafId) return;
    renderRafId = requestAnimationFrame(() => {
      const now = performance.now();
      if (busyCount > 0 && now - lastRenderTime < 140) {
        renderRafId = requestAnimationFrame(renderNow);
        return;
      }
      renderNow();
    });
  }

  async function detectEyesProblem(canvas) {
    if (typeof window.detectEyesWithMediaPipe === 'function') {
      const mp = await window.detectEyesWithMediaPipe(canvas);
      if (mp) {
        return {
          faceCount: mp.faceCount || 0,
          eyesClosed: Boolean(mp.eyesClosed),
          subjectBoxes: Array.isArray(mp.subjectBoxes) ? mp.subjectBoxes : [],
          eyeEngine: mp.engine || 'mediapipe'
        };
      }
    }
    return { faceCount: 0, eyesClosed: false, subjectBoxes: [], eyeEngine: 'none' };
  }

  function makeScaledCanvas(source, maxDim) {
    const w = source.width;
    const h = source.height;
    const scale = Math.min(1, maxDim / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return { canvas, ctx };
  }

  async function analyzeFile(file) {
    busyCount++;
    scheduleRender(false);

    let bitmap = null;
    try {
      bitmap = await createImageBitmap(file);
      const { canvas: analysisCanvas, ctx } = makeScaledCanvas(bitmap, 1024);
      const imgData = ctx.getImageData(0, 0, analysisCanvas.width, analysisCanvas.height);

      const eyeInfo = await detectEyesProblem(analysisCanvas);
      const metrics = typeof analyze === 'function'
        ? analyze(imgData.data, analysisCanvas.width, analysisCanvas.height, eyeInfo.subjectBoxes)
        : { bright: 128, sharp: 300, subjectSharp: null, effectiveSharp: 300, offFocus: false, focusScore: 100 };

      const url = URL.createObjectURL(file);

      items.push({
        name: file.name,
        file,
        url,
        bright: metrics.bright,
        sharp: metrics.sharp,
        subjectSharp: metrics.subjectSharp ?? null,
        effectiveSharp: metrics.effectiveSharp ?? metrics.sharp,
        offFocus: Boolean(metrics.offFocus),
        focusScore: metrics.focusScore ?? 100,
        faceCount: eyeInfo.faceCount,
        eyesClosed: eyeInfo.eyesClosed,
        eyeEngine: eyeInfo.eyeEngine,
        manual: null,
        removed: false,
        el: null,
        statsEl: null
      });
    } catch (err) {
      console.warn('Failed to analyze file:', file.name, err);
    } finally {
      if (bitmap && typeof bitmap.close === 'function') bitmap.close();
      busyCount = Math.max(0, busyCount - 1);
      doneBatch++;
      scheduleRender(busyCount === 0);
    }
  }

  async function handleFiles(fileList) {
    const list = Array.from(fileList || []).filter(
      f => f.type.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(f.name)
    );
    if (!list.length) return;

    totalBatch += list.length;
    scheduleRender(true);

    const concurrency = 2;
    let cursor = 0;

    async function worker() {
      while (cursor < list.length) {
        const file = list[cursor++];
        await analyzeFile(file);
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(concurrency, list.length) }, () => worker())
    );

    if (busyCount === 0) {
      totalBatch = 0;
      doneBatch = 0;
      scheduleRender(true);
    }
  }

  function openViewer(idx) {
    if (idx < 0 || idx >= items.length) return;
    viewerIndex = idx;
    const item = items[idx];
    const cat = classifyItem(item);
    bigImg.src = item.url;
    bigImg.alt = item.name;
    const subjPart = typeof item.subjectSharp === 'number' ? ` · subj ${Math.round(item.subjectSharp)}` : '';
    infoEl.textContent = `${item.name} · ${cat.toUpperCase()} · sharp ${Math.round(item.sharp)}${subjPart} · focus ${item.focusScore}% · bright ${Math.round(item.bright)} · faces ${item.faceCount} (${item.eyeEngine})`;
    if (!viewer.open) viewer.showModal();
  }

  function setManualInViewer(mode) {
    if (viewerIndex < 0 || viewerIndex >= items.length) return;
    const item = items[viewerIndex];
    if (mode === 'remove') item.removed = !item.removed;
    else { item.manual = mode; item.removed = false; }
    updateCard(item);
    renderCountsOnly();
    openViewer(viewerIndex);
  }

  viewer.addEventListener('click', e => {
    const act = e.target?.dataset?.act;
    if (!act) return;
    if (act === 'prev') openViewer((viewerIndex - 1 + items.length) % items.length);
    else if (act === 'next') openViewer((viewerIndex + 1) % items.length);
    else if (act === 'good') setManualInViewer('good');
    else if (act === 'eyes') setManualInViewer('eyes');
    else if (act === 'blur') setManualInViewer('blur');
    else if (act === 'dark') setManualInViewer('dark');
    else if (act === 'remove') setManualInViewer('remove');
    else if (act === 'close') viewer.close();
  });

  document.addEventListener('keydown', e => {
    if (!viewer.open) return;
    if (e.key === 'ArrowLeft') openViewer((viewerIndex - 1 + items.length) % items.length);
    else if (e.key === 'ArrowRight') openViewer((viewerIndex + 1) % items.length);
    else if (e.key.toLowerCase() === 'k') setManualInViewer('good');
    else if (e.key.toLowerCase() === 'e') setManualInViewer('eyes');
    else if (e.key.toLowerCase() === 'b') setManualInViewer('blur');
    else if (e.key.toLowerCase() === 'd') setManualInViewer('dark');
    else if (e.key.toLowerCase() === 'x') setManualInViewer('remove');
    else if (e.key === 'Escape') viewer.close();
  });

  blurInput.addEventListener('input', () => {
    syncSliderOutputs();
    saveMachineLimits(blurInput.value, darkInput.value);
    for (const it of items) updateCard(it);
    renderCountsOnly();
  });

  darkInput.addEventListener('input', () => {
    syncSliderOutputs();
    saveMachineLimits(blurInput.value, darkInput.value);
    for (const it of items) updateCard(it);
    renderCountsOnly();
  });

  filesInput.addEventListener('change', () => { handleFiles(filesInput.files); filesInput.value = ''; });
  folderInput.addEventListener('change', () => { handleFiles(folderInput.files); folderInput.value = ''; });

  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => {
    if (appEl.hidden) return;
    e.preventDefault();
    handleFiles(e.dataTransfer?.files);
  });

  clearBtn.addEventListener('click', () => {
    for (const it of items) URL.revokeObjectURL(it.url);
    items = [];
    viewerIndex = -1;
    scheduleRender(true);
  });

  zipBtn.addEventListener('click', async () => {
    if (typeof JSZip === 'undefined') return;
    const goodItems = items.filter(it => classifyItem(it) === 'good');
    if (!goodItems.length) return;
    zipBtn.disabled = true;
    const zip = new JSZip();
    for (const it of goodItems) zip.file(it.name, it.file);
    const blob = await zip.generateAsync({ type: 'blob' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'muhurat-good-photos.zip';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    zipBtn.disabled = false;
  });

  function showApp() {
    gate.hidden = true;
    appEl.hidden = false;
    applyMachineLimitsToUI();
    scheduleRender(true);
  }

  function showGate(clearAuth = false) {
    if (clearAuth) localStorage.removeItem(STORAGE.auth);
    appEl.hidden = true;
    gate.hidden = false;
    gatePass.value = '';
    gateError.textContent = '';
  }

  gateForm.addEventListener('submit', e => {
    e.preventDefault();
    if (gatePass.value === getStoredPassword()) {
      localStorage.setItem(STORAGE.auth, '1');
      showApp();
    } else {
      gateError.textContent = 'Incorrect password.';
    }
  });

  lockBtn.addEventListener('click', () => showGate(false));
  adminLogoutBtn.addEventListener('click', () => {
    adminModal.close();
    showGate(true);
  });

  adminBtn.addEventListener('click', () => {
    const defs = getAdminDefaults();
    defBlurInput.value = String(defs.blur);
    defDarkInput.value = String(defs.dark);
    newAdminPassInput.value = '';
    adminModal.showModal();
  });

  saveAdminDefaultsBtn.addEventListener('click', () => {
    const nextDefaults = {
      blur: clamp(defBlurInput.value, 0, 600, DEFAULT_LIMITS.blur),
      dark: clamp(defDarkInput.value, 0, 120, DEFAULT_LIMITS.dark)
    };
    writeJSON(STORAGE.defaults, nextDefaults);
    saveMachineLimits(nextDefaults.blur, nextDefaults.dark);
    applyMachineLimitsToUI();
    for (const it of items) updateCard(it);
    renderCountsOnly();
    adminModal.close();
  });

  changeAdminPassBtn.addEventListener('click', () => {
    const nextPass = (newAdminPassInput.value || '').trim();
    if (nextPass.length < 4) {
      alert('Password must be at least 4 characters.');
      return;
    }
    localStorage.setItem(STORAGE.pass, nextPass);
    newAdminPassInput.value = '';
    alert('Admin password updated.');
  });

  closeAdminBtn.addEventListener('click', () => adminModal.close());

  if (localStorage.getItem(STORAGE.auth) === '1') {
    showApp();
  } else {
    showGate(false);
  }
})();
