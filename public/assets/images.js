// Adding pictures: paste, drop, or "Insert image" in the gear menu (which is how phones do it).
// Uses the page's state and helpers from doc.js.
const imgInput = el('input', { type: 'file', accept: 'image/*', multiple: true });
const MAX_SIDE = 2560;
let uploading = 0;

// Photos are drawn anew: smaller, and without what cameras add, such as the place where they were taken.
async function prepare(file) {
  const tooBig = file.size > cfg.imageMb * 1024 * 1024;
  if (file.type !== 'image/jpeg' && (!tooBig || file.type === 'image/gif')) return file;
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture || !canvasWorks()) return file;
  const scale = Math.min(1, MAX_SIDE / Math.max(picture.width, picture.height));
  const canvas = el('canvas', { width: picture.width * scale, height: picture.height * scale });
  const c = canvas.getContext('2d');
  c.fillStyle = '#fff'; // where it was transparent
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return new Promise((done) => canvas.toBlob((blob) => done(blob || file), 'image/jpeg', 0.88));
}
// Browsers that hide from fingerprinting hand out noise instead of what was drawn.
function canvasWorks() {
  const c = el('canvas', { width: 1, height: 1 }).getContext('2d');
  c.fillStyle = '#4080c0';
  c.fillRect(0, 0, 1, 1);
  const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
  return Math.abs(r - 0x40) + Math.abs(g - 0x80) + Math.abs(b - 0xc0) < 12;
}

async function upload(file) {
  const blob = await prepare(file);
  const r = await api(`/api/docs/${id}/images`, {
    method: 'POST',
    headers: { 'content-type': blob.type || 'application/octet-stream' },
    body: blob,
  }).catch(() => null);
  const b = await r?.json().catch(() => null);
  if (!r?.ok || !b) throw new Error(b?.error || "Couldn't upload it. Please try again.");
  return b.url;
}

async function addImages(images, pos) {
  if (!images.length || !doc?.canEdit) return;
  if (!cfg.imageMb) {
    toast('Adding images is turned off on this server.');
    return;
  }
  const place = editor.mark(pos); // moves along when the text around it changes meanwhile
  uploading++;
  try {
    for (const [i, file] of images.entries()) {
      setBanner('upload', images.length > 1 ? `Uploading image ${i + 1} of ${images.length}…` : 'Uploading the image…');
      const alt = file.name
        .replace(/\.\w+$/, '')
        .replace(/[[\]\\\s]+/g, ' ')
        .trim();
      const url = await upload(file);
      editor.insert(place, `${i ? '\n' : ''}![${alt}](${url})`);
    }
  } catch (e) {
    toast(e.message);
  }
  editor.unmark(place);
  if (!--uploading) setBanner('upload', null);
}

$('#imgBtn').addEventListener('click', () => {
  closeMenu();
  imgInput.click();
});
imgInput.addEventListener('change', () => {
  // at the cursor, or at the end while only the preview is showing
  addImages([...imgInput.files], editor.scroller.clientHeight ? undefined : editor.value.length);
  imgInput.value = '';
});

// Dropped next to the editor: the browser would leave the page to show the file.
const withFiles = (e) => doc && e.dataTransfer?.types.includes('Files');
document.addEventListener('dragover', (e) => {
  if (withFiles(e)) e.preventDefault();
});
document.addEventListener('drop', (e) => {
  if (!withFiles(e) || e.defaultPrevented) return;
  e.preventDefault();
  addImages(DnDEditor.imagesIn(e.dataTransfer));
});
addEventListener('beforeunload', (e) => {
  if (uploading) e.preventDefault();
});
