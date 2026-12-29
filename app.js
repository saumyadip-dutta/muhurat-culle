const $ = id => document.getElementById(id);
const FILTERS = { all: 'All', good: 'Good', blurry: 'Blurry', dark: 'Dark', failed: 'Unreadable', removed: 'Removed' };

const ADMIN_PASS_HASH_KEY = 'muhurat_admin_hash';
const ADMIN_AUTH_KEY = 'muhurat_admin_auth';
const DEF_BLUR_KEY = 'muhurat_def_blur';
const DEF_DARK_KEY = 'muhurat_def_dark';
const DEFAULT_ADMIN_PASS = 'muhurat2026';

const CONCURRENCY = 4;

let photos = [], filter = 'all', current = null, list = [], bigUrl = '', generation = 0, zipping = false;
let pending = 0, activeWorkers = 0, uploadQueue = [], isAdminUnlocked = false;

const isDark = p => !p.failed && !p.keep && p.bright < +$('dark').value;
const isBlurry = p => !p.failed && !p.keep && p.sharp < +$('blur').value;
const isGood = p => !p.removed && !p.failed && !isDark(p) && !isBlurry(p);

const match = {
  all: p => !p.removed,
  good: isGood,
  blurry: p => !p.removed && isBlurry(p),
  dark: p => !p.removed && isDark(p),
  failed: p => !p.removed && p.failed,
  removed: p => p.removed
};

const label = p => p.removed ? 'Removed'
  : p.failed ? 'Unreadable'
  : [isDark(p) && 'Too dark', isBlurry(p) && 'Blurry'].filter(Boolean).join(', ') || (p.keep ? 'Good (Kept)' : 'Good');

const status = text => { const el = $('status'); if (el) el.textContent = text; };

async function sha256(text) {
  const buf = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function initAdmin() {
  if (!localStorage.getItem(ADMIN_PASS_HASH_KEY)) {
    localStorage.setItem(ADMIN_PASS_HASH_KEY, await sha256(DEFAULT_ADMIN_PASS));
  }
  const savedHash = localStorage.getItem(ADMIN_PASS_HASH_KEY);
  const authedHash = localStorage.getItem(ADMIN_AUTH_KEY);
  isAdminUnlocked = Boolean(savedHash && authedHash && savedHash === authedHash);

  const savedBlur = localStorage.getItem(DEF_BLUR_KEY);
  const savedDark = localStorage.getItem(DEF_DARK_KEY);
  if (savedBlur !== null && $('blur')) $('blur').value = savedBlur;
  if (savedDark !== null && $('dark')) $('dark').value = savedDark;

  syncAdminUI();
}

function syncAdminUI() {
  const btn = $('adminBtn');
  if (btn) btn.textContent = isAdminUnlocked ? 'Admin (Unlocked)' : 'Admin';

  const loginBox = $('adminLoginBox');
  const panelBox = $('adminPanelBox');
  if (loginBox) loginBox.hidden = isAdminUnlocked;
  if (panelBox) panelBox.hidden = !isAdminUnlocked;

  if ($('defBlur')) $('defBlur').value = localStorage.getItem(DEF_BLUR_KEY) ?? $('blur').value;
  if ($('defDark')) $('defDark').value = localStorage.getItem(DEF_DARK_KEY) ?? $('dark').value;
}

function openAdminModal() {
  syncAdminUI();
  const dlg = $('adminModal');
  if (dlg && typeof dlg.showModal === 'function') dlg.showModal();
}

async function handleAdminLogin(e) {
  e.preventDefault();
  const input = $('adminPass');
  const pass = input ? input.value : '';
  const hash = await sha256(pass);
  const savedHash = localStorage.getItem(ADMIN_PASS_HASH_KEY);
  if (hash === savedHash) {
    localStorage.setItem(ADMIN_AUTH_KEY, hash);
    isAdminUnlocked = true;
    if (input) input.value = '';
    syncAdminUI();
    status('Admin unlocked & remembered in this browser.');
  } else {
    status('Wrong admin password.');
  }
}

function handleAdminSaveDefaults() {
  if (!isAdminUnlocked) return;
  const b = Math.max(0, Math.min(600, +($('defBlur')?.value ?? $('blur').value) || 0));
  const d = Math.max(0, Math.min(120, +($('defDark')?.value ?? $('dark').value) || 0));
  localStorage.setItem(DEF_BLUR_KEY, String(b));
  localStorage.setItem(DEF_DARK_KEY, String(d));
  $('blur').value = String(b);
  $('dark').value = String(d);
  render();
  status(`Saved default limits: Blur ${b}, Dark ${d}.`);
}

async function handleAdminChangePass() {
  if (!isAdminUnlocked) return;
  const nextPass = $('newAdminPass')?.value?.trim();
  if (!nextPass || nextPass.length < 4) {
    status('New password must be at least 4 characters.');
    return;
  }
  const newHash = await sha256(nextPass);
  localStorage.setItem(ADMIN_PASS_HASH_KEY, newHash);
  localStorage.setItem(ADMIN_AUTH_KEY, newHash);
  $('newAdminPass').value = '';
  status('Admin password updated & remembered.');
}

function handleAdminLogout() {
  localStorage.removeItem(ADMIN_AUTH_KEY);
  isAdminUnlocked = false;
  syncAdminUI();
  status('Admin locked.');
}

function markGood(photo) {
  if (!photo) return;
  photo.keep = true;
  photo.removed = false;
  photo.failed = false;
}

async function load(file) {
  const p = { file, name: file.name, removed: false, keep: false, failed: false, bright: 0, sharp: 0, thumb: '' };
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
        else status(`Checking photos, ${pending} left...`);
        pumpQueue();
      }
    })();
  }
}

function add(fileList) {
  const files = [...fileList].filter(f => !f.name.startsWith('.') &&
    (f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)));
  if (!files.length) {
    status('No image files found in that selection.');
    return;
  }
  uploadQueue.push(...files);
  pending += files.length;
  status(`Checking photos, ${pending} left...`);
  pumpQueue();
}

function render() {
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
    const card = document.createElement('div');
    card.className = 'card' + (p.removed ? ' removed' : isGood(p) ? '' : ' flag');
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

    openBtn.append(img, tag);
    openBtn.onclick = () => {
      list = photos.filter(match[filter]);
      show(p);
      $('viewer').showModal();
    };

    card.append(openBtn);

    if (!isGood(p)) {
      const goodBtn = document.createElement('button');
      goodBtn.type = 'button';
      goodBtn.className = 'btn mini keep-btn';
      goodBtn.textContent = 'Good';
      goodBtn.onclick = e => {
        e.stopPropagation();
        markGood(p);
        render();
      };
      card.append(goodBtn);
    }

    return card;
  }));

  const good = photos.filter(isGood).length;
  $('zip').disabled = zipping || pending > 0 || !good;

  if (pending) status(`Checking photos, ${pending} left...`);
  else if (photos.length) status(`${photos.length} photos checked, ${good} good. Your original files are never changed.`);
  else status('Drop photos here, or use the buttons above. Nothing is uploaded.');
}

function show(p) {
  if (!p) return;
  current = p;
  if (bigUrl) URL.revokeObjectURL(bigUrl);
  bigUrl = URL.createObjectURL(p.file);
  $('big').src = bigUrl;
  $('big').alt = p.name;
  $('info').textContent = `${list.indexOf(p) + 1}/${list.length}  ${p.name}: ${label(p)} (sharpness ${p.sharp.toFixed(0)}, brightness ${p.bright.toFixed(0)})`;
}

function act(name) {
  if (name === 'close') return $('viewer').close();
  if (!current) return;
  const i = list.indexOf(current);
  if (name === 'prev') return show(list[Math.max(0, i - 1)]);
  if (name === 'keep') { markGood(current); }
  if (name === 'remove') current.removed = !current.removed;
  render();
  const nextList = photos.filter(match[filter]);
  list = nextList;
  if (nextList.length) show(nextList[Math.min(nextList.length - 1, Math.max(0, i))]);
  else $('viewer').close();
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
        m => status(`Making ZIP ${n + 1} of ${parts.length}: ${m.percent.toFixed(0)}%`)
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

for (const id of ['files', 'folder']) $(id).onchange = e => { add(e.target.files); e.target.value = ''; };
$('blur').oninput = $('dark').oninput = render;
$('zip').onclick = downloadZip;
$('clear').onclick = () => {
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
$('viewer').onclick = e => { if (e.target.dataset.act) act(e.target.dataset.act); };

document.addEventListener('keydown', e => {
  if (!$('viewer').open || e.ctrlKey || e.metaKey || e.altKey) return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const name = { ArrowLeft: 'prev', ArrowRight: 'next', k: 'keep', x: 'remove', Delete: 'remove' }[key];
  if (name) { e.preventDefault(); act(name); }
});

if ($('adminBtn')) $('adminBtn').onclick = openAdminModal;
if ($('adminLoginForm')) $('adminLoginForm').onsubmit = handleAdminLogin;
if ($('saveAdminDefaults')) $('saveAdminDefaults').onclick = handleAdminSaveDefaults;
if ($('changeAdminPass')) $('changeAdminPass').onclick = handleAdminChangePass;
if ($('adminLogout')) $('adminLogout').onclick = handleAdminLogout;
if ($('closeAdmin')) $('closeAdmin').onclick = () => $('adminModal')?.close();

initAdmin().then(render);
