const $ = id => document.getElementById(id);
const FILTERS = {
  all: 'All',
  good: 'Good',
  eyes: 'Eyes Problem',
  blurry: 'Blurry',
  dark: 'Dark',
  failed: 'Unreadable',
  removed: 'Removed'
};

const ADMIN_PASS_HASH_KEY = 'muhurat_admin_hash';
const ADMIN_AUTH_KEY = 'muhurat_admin_auth';
const DEF_BLUR_KEY = 'muhurat_def_blur';
const DEF_DARK_KEY = 'muhurat_def_dark';
const DEFAULT_ADMIN_PASS = 'muhurat2026';

const CONCURRENCY = 4;

let photos = [], filter = 'all', current = null, list = [], bigUrl = '', generation = 0, zipping = false;
let pending = 0, activeWorkers = 0, uploadQueue = [], isAuthed = false;
let faceDetector = null;

if ('FaceDetector' in window) {
  try {
    faceDetector = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 8 });
  } catch {
    faceDetector = null;
  }
}

const stateOf = p => {
  if (p.removed || p.override === 'removed') return 'removed';
  if (p.override === 'good') return 'good';
  if (p.override === 'eyes') return 'eyes';
  if (p.override === 'blur') return 'blurry';
  if (p.override === 'dark') return 'dark';
  if (p.failed) return 'failed';
  if (p.eyesClosed) return 'eyes';
  const dark = p.bright < +$('dark').value;
  const blur = p.sharp < +$('blur').value || Boolean(p.offFocus);
  if (dark && blur) return 'blurry';
  if (blur) return 'blurry';
  if (dark) return 'dark';
  return 'good';
};

const isGood = p => stateOf(p) === 'good';
const match = {
  all: p => stateOf(p) !== 'removed',
  good: p => stateOf(p) === 'good',
  eyes: p => stateOf(p) === 'eyes',
  blurry: p => stateOf(p) === 'blurry',
  dark: p => stateOf(p) === 'dark',
  failed: p => stateOf(p) === 'failed',
  removed: p => stateOf(p) === 'removed'
};

const label = p => {
  const s = stateOf(p);
  if (s === 'removed') return 'Removed';
  if (s === 'failed') return 'Unreadable';
  if (s === 'eyes') return p.override === 'eyes' ? 'Eyes Problem (Manual)' : 'Eyes Problem';
  if (s === 'blurry') {
    if (p.override === 'blur') return 'Blurry (Manual)';
    return p.offFocus ? 'Off-focus Blur' : 'Blurry';
  }
  if (s === 'dark') return p.override === 'dark' ? 'Dark (Manual)' : 'Dark';
  return p.override === 'good' ? 'Good (Manual)' : 'Good';
};

const status = text => { const el = $('status'); if (el) el.textContent = text; };

async function sha256(text) {
  if (window.crypto && crypto.subtle) {
    const buf = new TextEncoder().encode(text);
    const hash = await crypto.subtle.digest('SHA-256', buf);
    return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 'fnv1a_' + (h >>> 0).toString(16);
}

function applyGate() {
  if ($('gate')) $('gate').hidden = isAuthed;
  if ($('app')) $('app').hidden = !isAuthed;
}

async function initAuthAndDefaults() {
  const params = new URLSearchParams(location.search);
  if (params.get('reset') === '1') {
    localStorage.removeItem(ADMIN_PASS_HASH_KEY);
    localStorage.removeItem(ADMIN_AUTH_KEY);
  }

  if (!localStorage.getItem(ADMIN_PASS_HASH_KEY)) {
    localStorage.setItem(ADMIN_PASS_HASH_KEY, await sha256(DEFAULT_ADMIN_PASS));
  }
  const savedHash = localStorage.getItem(ADMIN_PASS_HASH_KEY);
  const authedHash = localStorage.getItem(ADMIN_AUTH_KEY);
  isAuthed = Boolean(savedHash && authedHash && savedHash === authedHash);

  const savedBlur = localStorage.getItem(DEF_BLUR_KEY);
  const savedDark = localStorage.getItem(DEF_DARK_KEY);
  if (savedBlur !== null && $('blur')) $('blur').value = savedBlur;
  if (savedDark !== null && $('dark')) $('dark').value = savedDark;

  applyGate();
  if (isAuthed) render();
}

async function handleGateSubmit(e) {
  e.preventDefault();
  const pass = $('gatePass').value;
  const hash = await sha256(pass);
  const savedHash = localStorage.getItem(ADMIN_PASS_HASH_KEY);
  if (hash === savedHash) {
    localStorage.setItem(ADMIN_AUTH_KEY, hash);
    isAuthed = true;
    $('gatePass').value = '';
    if ($('gateError')) $('gateError').textContent = '';
    applyGate();
    render();
  } else if ($('gateError')) {
    $('gateError').textContent = 'Incorrect password. Use ?reset=1 in URL to reset.';
  }
}

function lockSession() {
  if ($('viewer')?.open) $('viewer').close();
  if ($('adminModal')?.open) $('adminModal').close();
  isAuthed = false;
  applyGate();
}

function forgetLogin() {
  localStorage.removeItem(ADMIN_AUTH_KEY);
  lockSession();
}

function openAdminModal() {
  if (!isAuthed) return;
  $('defBlur').value = localStorage.getItem(DEF_BLUR_KEY) ?? $('blur').value;
  $('defDark').value = localStorage.getItem(DEF_DARK_KEY) ?? $('dark').value;
  $('adminModal').showModal();
}

function saveAdminDefaults() {
  const b = Math.max(0, Math.min(600, +$('defBlur').value || 0));
  const d = Math.max(0, Math.min(120, +$('defDark').value || 0));
  localStorage.setItem(DEF_BLUR_KEY, String(b));
  localStorage.setItem(DEF_DARK_KEY, String(d));
  $('blur').value = String(b);
  $('dark').value = String(d);
  render();
  status(`Saved default limits: Blur ${b}, Dark ${d}.`);
}

async function changeAdminPass() {
  const nextPass = $('newAdminPass').value.trim();
  if (nextPass.length < 4) {
    status('New password must be at least 4 characters.');
    return;
  }
  const newHash = await sha256(nextPass);
  localStorage.setItem(ADMIN_PASS_HASH_KEY, newHash);
  localStorage.setItem(ADMIN_AUTH_KEY, newHash);
  $('newAdminPass').value = '';
  status('Admin password updated & remembered.');
}

function setOverride(photo, mode) {
  if (!photo) return;
  photo.override = mode;
  photo.removed = mode === 'removed';
}

function regionContrast(ctx, x, y, w, h) {
  const sx = Math.max(0, Math.floor(x));
  const sy = Math.max(0, Math.floor(y));
  const sw = Math.min(ctx.canvas.width - sx, Math.max(1, Math.floor(w)));
  const sh = Math.min(ctx.canvas.height - sy, Math.max(1, Math.floor(h)));
  if (sw < 4 || sh < 4) return 0;
  const data = ctx.getImageData(sx, sy, sw, sh).data;
  let sum = 0, sumSq = 0, count = 0;
  for (let i = 0; i < data.length; i += 16) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    sum += lum;
    sumSq += lum * lum;
    count++;
  }
  if (!count) return 0;
  const mean = sum / count;
  return Math.sqrt(Math.max(0, sumSq / count - mean * mean));
}

async function detectEyesProblem(canvas) {
  if (typeof window.detectEyesWithMediaPipe === 'function') {
    const mp = await window.detectEyesWithMediaPipe(canvas);
    if (mp) return mp;
  }

  if (!faceDetector) return { faceCount: 0, eyesClosed: false };
  try {
    const faces = await faceDetector.detect(canvas);
    if (!faces.length) return { faceCount: 0, eyesClosed: false };

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let closedFaces = 0;

    for (const face of faces) {
      const box = face.boundingBox;
      const landmarks = Array.isArray(face.landmarks) ? face.landmarks : [];
      const eyeLandmarks = landmarks.filter(l => l.type === 'eye');

      if (eyeLandmarks.length >= 2) {
        let lowEyeContrast = 0;
        for (const lm of eyeLandmarks) {
          const pt = Array.isArray(lm.locations) ? lm.locations[0] : lm.locations;
          if (!pt) continue;
          const rw = box.width * 0.18;
          const rh = box.height * 0.08;
          const c = regionContrast(ctx, pt.x - rw / 2, pt.y - rh / 2, rw, rh);
          if (c < 14) lowEyeContrast++;
        }
        if (lowEyeContrast >= eyeLandmarks.length) closedFaces++;
      } else {
        const leftEye = regionContrast(ctx, box.x + box.width * 0.18, box.y + box.height * 0.28, box.width * 0.24, box.height * 0.14);
        const rightEye = regionContrast(ctx, box.x + box.width * 0.58, box.y + box.height * 0.28, box.width * 0.24, box.height * 0.14);
        if (leftEye < 13 && rightEye < 13) closedFaces++;
      }
    }

    return { faceCount: faces.length, eyesClosed: closedFaces > 0 };
  } catch {
    return { faceCount: 0, eyesClosed: false };
  }
}

async function load(file) {
  const p = {
    file,
    name: file.name,
    removed: false,
    override: null,
    failed: false,
    eyesClosed: false,
    offFocus: false,
    focusScore: 0,
    faceCount: 0,
    bright: 0,
    sharp: 0,
    thumb: ''
  };
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const draw = max => {
      const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bmp.width * s));
      c.height = Math.max(1, Math.round(bmp.height * s));
      c.getContext('2d', { willReadFrequently: true }).drawImage(bmp, 0, 0, c.width, c.height);
      return c;
    };
    const a = draw(1024);
    Object.assign(p, analyze(a.getContext('2d').getImageData(0, 0, a.width, a.height).data, a.width, a.height));

    const eyeCheck = await detectEyesProblem(a);
    p.faceCount = eyeCheck.faceCount;
    p.eyesClosed = eyeCheck.eyesClosed;

    const blob = await new Promise(r => draw(320).toBlob(r, 'image/jpeg', 0.8));
    p.thumb = URL.createObjectURL(blob);
    bmp.close();
  } catch (e) {
    console.warn('Could not read', file.name, e);
    p.failed = true;
  }
  return p;
}

function pumpQueue() {
  const gen = generation;
  while (activeWorkers < CONCURRENCY && uploadQueue.length > 0) {
    const f = uploadQueue.shift();
    activeWorkers++;
    (async () => {
      try {
        if (gen !== generation) return;
        const p = await load(f);
        if (gen !== generation) {
          if (p.thumb) URL.revokeObjectURL(p.thumb);
          return;
        }
        photos.push(p);
      } finally {
        pending = Math.max(0, pending - 1);
        activeWorkers--;
        if (pending === 0 || photos.length % 12 === 0) render();
        else status(`Checking photos (${f.name}), ${pending} left...`);
        pumpQueue();
      }
    })();
  }
}

function add(fileList) {
  if (!isAuthed) return;
  const files = [...fileList].filter(f => !f.name.startsWith('.') &&
    (f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)));
  if (!files.length) {
    status('No image files found in that selection.');
    return;
  }
  uploadQueue.push(...files);
  pending += files.length;
  status(`Checking ${files[0].name}, ${pending} left...`);
  pumpQueue();
}

function makeMiniBtn(text, cls, onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `btn mini ${cls}`;
  btn.textContent = text;
  btn.onclick = e => { e.stopPropagation(); onClick(); };
  return btn;
}

function render() {
  if (!isAuthed) return;
  $('blurOut').value = $('blur').value;
  $('darkOut').value = $('dark').value;

  $('filters').replaceChildren(...Object.entries(FILTERS).map(([key, name]) => {
    const b = document.createElement('button');
    b.textContent = `${name} ${photos.filter(match[key]).length}`;
    b.setAttribute('aria-pressed', key === filter);
    b.onclick = () => { filter = key; render(); };
    return b;
  }));

  const filtered = photos.filter(match[filter]);
  $('grid').replaceChildren(...filtered.map(p => {
    const st = stateOf(p);
    const card = document.createElement('div');
    card.className = 'card' + (st === 'removed' ? ' removed' : st === 'good' ? '' : ' flag');
    card.title = p.name;

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'card-open';

    const img = document.createElement('img');
    img.src = p.thumb;
    img.alt = p.name;
    img.loading = 'lazy';

    const tag = document.createElement('span');
    tag.textContent = label(p);

    const fileLabel = document.createElement('small');
    fileLabel.className = 'card-filename';
    fileLabel.textContent = p.name;
    fileLabel.title = p.name;

    openBtn.append(img, tag);
    openBtn.onclick = () => {
      list = photos.filter(match[filter]);
      show(p);
      $('viewer').showModal();
    };

    const actions = document.createElement('div');
    actions.className = 'card-actions';
    if (st !== 'good') actions.append(makeMiniBtn('Good', 'ok-btn', () => { setOverride(p, 'good'); render(); }));
    if (st !== 'eyes') actions.append(makeMiniBtn('Eyes', 'warn-btn', () => { setOverride(p, 'eyes'); render(); }));
    if (st !== 'blurry') actions.append(makeMiniBtn('Blur', 'warn-btn', () => { setOverride(p, 'blur'); render(); }));
    if (st !== 'dark') actions.append(makeMiniBtn('Dark', 'warn-btn', () => { setOverride(p, 'dark'); render(); }));
    if (p.override) actions.append(makeMiniBtn('Auto', 'auto-btn', () => { setOverride(p, null); render(); }));

    card.append(openBtn, actions, fileLabel);
    return card;
  }));

  const good = photos.filter(isGood).length;
  const eyesCount = photos.filter(p => stateOf(p) === 'eyes').length;
  $('zip').disabled = zipping || pending > 0 || !good;

  if (pending) status(`Checking photos, ${pending} left...`);
  else if (photos.length) {
    const lastName = photos.at(-1)?.name || '';
    status(`${photos.length} photos checked (${lastName}), ${good} good, ${eyesCount} eyes problem. Your original files are never changed.`);
  } else status('Drop photos here, or use the buttons above. Nothing is uploaded.');
}

function show(p) {
  if (!p) return;
  current = p;
  if (bigUrl) URL.revokeObjectURL(bigUrl);
  bigUrl = URL.createObjectURL(p.file);
  $('big').src = bigUrl;
  $('big').alt = p.name;
  $('info').textContent = `${list.indexOf(p) + 1}/${list.length}  File: ${p.name} — ${label(p)} (sharpness ${p.sharp.toFixed(0)}, focus ${p.focusScore}, brightness ${p.bright.toFixed(0)}, faces ${p.faceCount})`;
}

function act(name) {
  if (name === 'close') return $('viewer').close();
  if (!current) return;
  const i = list.indexOf(current);
  if (name === 'prev') return show(list[Math.max(0, i - 1)]);
  if (name === 'next') return show(list[Math.min(list.length - 1, i + 1)]);

  if (name === 'good') setOverride(current, 'good');
  if (name === 'eyes') setOverride(current, 'eyes');
  if (name === 'blur') setOverride(current, 'blur');
  if (name === 'dark') setOverride(current, 'dark');
  if (name === 'remove') setOverride(current, current.removed ? null : 'removed');

  render();
  const nextList = photos.filter(match[filter]);
  list = nextList;
  if (!nextList.length) return $('viewer').close();
  const sameIdx = nextList.indexOf(current);
  const nextIdx = sameIdx >= 0 ? sameIdx : Math.min(nextList.length - 1, Math.max(0, i));
  show(nextList[nextIdx]);
}

async function downloadZip() {
  const good = photos.filter(isGood);
  const LIMIT = 500 * 1024 * 1024, parts = [[]];
  let size = 0;
  for (const p of good) {
    if (size + p.file.size > LIMIT && parts.at(-1).length) { parts.push([]); size = 0; }
    parts.at(-1).push(p);
    size += p.file.size;
  }

  zipping = true;
  render();
  try {
    for (let n = 0; n < parts.length; n++) {
      const zip = new JSZip();
      const used = new Set();
      for (const p of parts[n]) {
        const dot = p.name.lastIndexOf('.');
        const base = dot > 0 ? p.name.slice(0, dot) : p.name;
        const ext = dot > 0 ? p.name.slice(dot) : '';
        let name = p.name;
        for (let k = 2; used.has(name.toLowerCase()); k++) name = `${base}_${k}${ext}`;
        used.add(name.toLowerCase());
        zip.file(name, p.file);
      }
      const blob = await zip.generateAsync(
        { type: 'blob', compression: 'STORE' },
        m => status(`Making ZIP ${n + 1} of ${parts.length} (${parts[n].at(-1)?.name || ''}): ${m.percent.toFixed(0)}%`)
      );
      const a = document.createElement('a');
      const url = URL.createObjectURL(blob);
      a.href = url;
      a.download = parts.length > 1 ? `good-photos-part${n + 1}.zip` : 'good-photos.zip';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    zipping = false;
    render();
  } catch (e) {
    console.error(e);
    zipping = false;
    render();
    status('ZIP failed. Check your internet connection (for JSZip) or try fewer photos.');
  }
}

if ($('gateForm')) $('gateForm').onsubmit = handleGateSubmit;
if ($('lockBtn')) $('lockBtn').onclick = lockSession;
if ($('adminBtn')) $('adminBtn').onclick = openAdminModal;
if ($('saveAdminDefaults')) $('saveAdminDefaults').onclick = saveAdminDefaults;
if ($('changeAdminPass')) $('changeAdminPass').onclick = changeAdminPass;
if ($('adminLogout')) $('adminLogout').onclick = forgetLogin;
if ($('closeAdmin')) $('closeAdmin').onclick = () => $('adminModal')?.close();

for (const id of ['files', 'folder']) {
  if ($(id)) $(id).onchange = e => { add(e.target.files); e.target.value = ''; };
}
if ($('blur')) $('blur').oninput = render;
if ($('dark')) $('dark').oninput = render;
if ($('zip')) $('zip').onclick = downloadZip;
if ($('clear')) $('clear').onclick = () => {
  generation++;
  uploadQueue = [];
  pending = 0;
  activeWorkers = 0;
  photos.forEach(p => { if (p.thumb) URL.revokeObjectURL(p.thumb); });
  photos = [];
  if (bigUrl) { URL.revokeObjectURL(bigUrl); bigUrl = ''; }
  render();
};

document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => { e.preventDefault(); add(e.dataTransfer.files); });
if ($('viewer')) $('viewer').onclick = e => { if (e.target.dataset.act) act(e.target.dataset.act); };

document.addEventListener('keydown', e => {
  if (!$('viewer')?.open || e.ctrlKey || e.metaKey || e.altKey) return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const name = {
    ArrowLeft: 'prev',
    ArrowRight: 'next',
    k: 'good',
    e: 'eyes',
    b: 'blur',
    d: 'dark',
    x: 'remove',
    Delete: 'remove'
  }[key];
  if (name) { e.preventDefault(); act(name); }
});

initAuthAndDefaults();
