const $ = id => document.getElementById(id);
const FILTERS = { all: 'All', good: 'Good', blurry: 'Blurry', dark: 'Dark', failed: 'Unreadable', removed: 'Removed' };
let photos = [], filter = 'all', current = null, list = [], bigUrl = '', queue = Promise.resolve(), pending = 0, generation = 0, zipping = false;

const isDark = p => !p.failed && !p.keep && p.bright < +$('dark').value;
const isBlurry = p => !p.failed && !p.keep && p.sharp < +$('blur').value;
const isGood = p => !p.removed && !p.failed && !isDark(p) && !isBlurry(p);
const match = {
  all: p => !p.removed, good: isGood,
  blurry: p => !p.removed && isBlurry(p), dark: p => !p.removed && isDark(p),
  failed: p => !p.removed && p.failed, removed: p => p.removed
};
const label = p => p.removed ? 'Removed' : p.failed ? 'Unreadable'
  : [isDark(p) && 'Too dark', isBlurry(p) && 'Blurry'].filter(Boolean).join(', ') || 'Good';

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

function add(fileList) {
  const files = [...fileList].filter(f => !f.name.startsWith('.') &&
    (f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)));
  const gen = generation;
  pending += files.length;
  for (const f of files) {
    queue = queue.then(async () => {
      if (gen !== generation) return;
      const p = await load(f);
      if (gen !== generation) { URL.revokeObjectURL(p.thumb); return; }
      photos.push(p);
      pending--;
      if (pending === 0 || photos.length % 12 === 0) render();
      else status(`Checking photos, ${pending} left`);
    });
  }
  if (!files.length) status('No image files found in that selection.');
}

const status = text => { $('status').textContent = text; };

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
  $('grid').replaceChildren(...photos.filter(match[filter]).map(p => {
    const card = document.createElement('button');
    card.className = 'card' + (p.removed ? ' removed' : isGood(p) ? '' : ' flag');
    card.title = p.name;
    const img = document.createElement('img');
    img.src = p.thumb; img.alt = p.name; img.loading = 'lazy';
    const tag = document.createElement('span');
    tag.textContent = label(p);
    card.append(img, tag);
    card.onclick = () => { list = photos.filter(match[filter]); show(p); $('viewer').showModal(); };
    return card;
  }));
  const good = photos.filter(isGood).length;
  $('zip').disabled = zipping || pending > 0 || !good;
  if (pending) status(`Checking photos, ${pending} left`);
  else if (photos.length) status(`${photos.length} photos checked, ${good} good. Your original files are never changed.`);
  else status('Drop photos here, or use the buttons above. Nothing is uploaded.');
}

function show(p) {
  current = p;
  URL.revokeObjectURL(bigUrl);
  bigUrl = URL.createObjectURL(p.file);
  $('big').src = bigUrl;
  $('big').alt = p.name;
  $('info').textContent = `${list.indexOf(p) + 1}/${list.length}  ${p.name}: ${label(p)} (sharpness ${p.sharp.toFixed(0)}, brightness ${p.bright.toFixed(0)})`;
}

function act(name) {
  if (name === 'close') return $('viewer').close();
  const i = list.indexOf(current);
  if (name === 'prev') return show(list[Math.max(0, i - 1)]);
  if (name === 'keep') { current.keep = true; current.removed = false; }
  if (name === 'remove') current.removed = !current.removed;
  render();
  show(list[Math.min(list.length - 1, i + 1)]);
}

async function downloadZip() {
  const good = photos.filter(isGood);
  const LIMIT = 500 * 1024 * 1024, parts = [[]], used = new Set();
  let size = 0;
  for (const p of good) {
    if (size + p.file.size > LIMIT && parts.at(-1).length) { parts.push([]); size = 0; }
    parts.at(-1).push(p); size += p.file.size;
  }
  zipping = true; render();
  try {
    for (let n = 0; n < parts.length; n++) {
      const zip = new JSZip();
      for (const p of parts[n]) {
        const dot = p.name.lastIndexOf('.');
        const base = dot > 0 ? p.name.slice(0, dot) : p.name;
        const ext = dot > 0 ? p.name.slice(dot) : '';
        let name = p.name;
        for (let k = 2; used.has(name.toLowerCase()); k++) name = `${base}_${k}${ext}`;
        used.add(name.toLowerCase());
        zip.file(name, p.file);
      }
      const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' },
        m => status(`Making ZIP ${n + 1} of ${parts.length}: ${m.percent.toFixed(0)}%`));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = parts.length > 1 ? `good-photos-part${n + 1}.zip` : 'good-photos.zip';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }
    zipping = false; render();
  } catch (e) {
    console.error(e);
    zipping = false; render();
    status('ZIP failed. Check your internet connection (for JSZip) or try fewer photos.');
  }
}

for (const id of ['files', 'folder']) $(id).onchange = e => { add(e.target.files); e.target.value = ''; };
$('blur').oninput = $('dark').oninput = render;
$('zip').onclick = downloadZip;
$('clear').onclick = () => {
  generation++; pending = 0;
  photos.forEach(p => URL.revokeObjectURL(p.thumb));
  photos = []; render();
};
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => { e.preventDefault(); add(e.dataTransfer.files); });
$('viewer').onclick = e => { if (e.target.dataset.act) act(e.target.dataset.act); };
document.addEventListener('keydown', e => {
  if (!$('viewer').open || e.ctrlKey || e.metaKey || e.altKey) return;
  const name = { ArrowLeft: 'prev', ArrowRight: 'next', k: 'keep', x: 'remove', delete: 'remove' }[e.key.length === 1 ? e.key.toLowerCase() : e.key === 'Delete' ? 'delete' : e.key];
  if (name) { e.preventDefault(); act(name); }
});
render();
