const embed = new URLSearchParams(location.search).has('embed'); // the only query param there is
let id = location.pathname.replace(/^\/+|\/+$/g, '');
const pageUrl = (frag = '') => `/${id}${embed ? '?embed' : ''}${frag ? `#${frag}` : ''}`;
const $ = (s) => document.querySelector(s);
const nameEl = $('#name'), slugEl = $('#slug'), out = $('#out'), notice = $('#notice'), noticeText = $('#noticeText'), noticeActions = $('#noticeActions');
const toc = $('#toc'), preview = $('#preview');
const editor = DnDEditor.create({ parent: $('#editor'), placeholder: 'Write markdown here', onChange: () => { render(); schedule(); } });
const eScroll = editor.scroller;

// CommonMark + GFM tables/strikethrough via markdown-it. Raw HTML stays off (anyone can edit).
// breaks: a single newline is a line break (like HackMD), so notes render the way they are typed.
const md = window.markdownit({ linkify: true, breaks: true }).use(window.markdownitTaskLists, { enabled: false });
md.core.ruler.push('linemap', (state) => { // every block remembers its source lines: the key to text-based scroll sync
  for (const t of state.tokens) if (t.map && t.type !== 'inline' && t.nesting >= 0) { t.attrSet('data-line', String(t.map[0])); t.attrSet('data-end', String(t.map[1])); }
});
if (embed) { // links leave the iframe, except in-page #anchors
  const base = md.renderer.rules.link_open || ((t, i, o, e, s) => s.renderToken(t, i, o));
  md.renderer.rules.link_open = (t, i, o, e, s) => {
    if (!(t[i].attrGet('href') || '').startsWith('#')) { t[i].attrSet('target', '_blank'); t[i].attrSet('rel', 'noopener'); }
    return base(t, i, o, e, s);
  };
}

let doc, dirty = false, saving = false, timer, cfg = { documentSecurity: false };

// ---- one notice bar under the toolbar; the most important message wins: conflict > locked > toast ----
const banners = {};
function setBanner(kind, text, actions = []) {
  banners[kind] = text ? { text, actions } : null;
  const k = ['conflict', 'locked', 'toast'].find((x) => banners[x]);
  notice.hidden = !k || embed;
  if (!k) return;
  noticeText.textContent = banners[k].text;
  noticeActions.replaceChildren(...banners[k].actions.map((a) => Object.assign(document.createElement('button'), { textContent: a.label, onclick: a.fn })));
}
let toastT;
function toast(text) {
  setBanner('toast', text, [{ label: 'Dismiss', fn: () => setBanner('toast', null) }]);
  clearTimeout(toastT); toastT = setTimeout(() => setBanner('toast', null), 6000);
}

// requests carry the saved passwords' tokens; a 401 pops up the password dialog (prompt = false: stay quiet)
const api = (path, init, prompt = true) => DnAuth.api(path, init, { docId: id, prompt });
const json = (method, body) => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

// ---- storage (reading positions); never throws ----
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const posKey = () => `dndocs:pos:${id}`;

// ---- chapters: heading ids, a rail of pills, and a pop-out Table of Contents panel (like HackMD) ----
const canHover = matchMedia('(hover: hover)'), wide = matchMedia('(min-width: 761px)');
const rail = $('.rail'), panel = $('.panel'), list = $('.list'), pinBtn = $('.pin'), pane = preview.parentElement;
const pad = document.createElement('div'); // spacer so even the last chapter can scroll to the top
preview.append(pad);
let heads = [], tocSig = '', lastCur = null;
let isOpen = false, overPanel = false, openT, closeT, pinned = !!store.get('dndocs:toc-pin');

function indexHeadings() {
  const seen = {};
  heads = [...out.querySelectorAll('h1, h2, h3, h4')];
  heads.forEach((h) => {
    const base = h.textContent.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'section';
    seen[base] = (seen[base] || 0) + 1;
    h.id = seen[base] > 1 ? `${base}-${seen[base]}` : base;
  });
  const sig = heads.map((h) => `${h.tagName}${h.id}\n${h.textContent}`).join('\n');
  if (sig !== tocSig) { // only rebuild when the chapters actually changed
    tocSig = sig; lastCur = null;
    const stack = []; // outline nesting: an ### directly under a # is one step in, whatever the levels skipped
    rail.replaceChildren(); list.replaceChildren();
    for (const h of heads) {
      const lvl = +h.tagName[1];
      while (stack.length && stack[stack.length - 1] >= lvl) stack.pop();
      const hid = h.id, d = Math.min(3, stack.length); stack.push(lvl);
      const go = (e) => { e.preventDefault(); jump(hid); if (!canHover.matches) setOpen(false); };
      const pill = Object.assign(document.createElement('a'), { href: `#${hid}`, className: `d${d}`, tabIndex: -1, onclick: go });
      pill.dataset.h = hid; pill.setAttribute('aria-hidden', 'true'); pill.append(document.createElement('i'));
      const row = Object.assign(document.createElement('a'), { href: `#${hid}`, className: 'row', title: h.textContent, textContent: h.textContent, onclick: go });
      row.dataset.h = hid; row.style.setProperty('--d', d);
      rail.append(pill); list.append(row);
    }
    toc.hidden = !heads.length;
  }
  fitPad(); spy();
}

function fitPad() {
  if (!heads.length || !preview.clientHeight) return;
  const tail = out.getBoundingClientRect().bottom - heads[heads.length - 1].getBoundingClientRect().top;
  pad.style.height = `${Math.max(0, preview.clientHeight - tail - 24)}px`;
}
window.addEventListener('resize', fitPad);
preview.addEventListener('transitionend', fitPad); // pinning the panel re-wraps the text

// the heading currently at (or just above) the top of the preview
function current() {
  const top = preview.getBoundingClientRect().top + 24;
  let cur = null;
  for (const h of heads) if (h.getBoundingClientRect().top <= top) cur = h;
  return cur;
}

// scroll the panel list so the active chapter sits in the middle (instant when opening)
function centerActive(smooth) {
  const el = list.querySelector('[aria-current]');
  if (el) list.scrollTo({ top: Math.max(0, el.offsetTop - (list.clientHeight - el.offsetHeight) / 2), behavior: smooth ? 'smooth' : 'instant' });
}

function spy() {
  if (!heads.length) return;
  const cur = current() || heads[0];
  if (cur.id === lastCur) return;
  lastCur = cur.id;
  toc.querySelectorAll('a').forEach((a) => a.toggleAttribute('aria-current', a.dataset.h === cur.id));
  const pill = rail.querySelector('[aria-current]');
  if (pill) rail.scrollTop = Math.max(0, pill.offsetTop - rail.clientHeight / 2);
  // follow along while the panel is showing, but never move rows under a hovering pointer
  if ((isOpen || (pinned && wide.matches)) && !overPanel) centerActive(true);
}

function jump(hid) {
  const h = document.getElementById(hid);
  if (!h) return;
  h.scrollIntoView({ block: 'start' });
  history.replaceState(null, '', pageUrl(hid));
}

// open/close: hover with a little intent delay (mouse), tap (touch), focus or Enter (keyboard)
function setOpen(v) {
  if (v === isOpen) return;
  isOpen = v;
  if (v) centerActive(false); // appears already centered on the active chapter
  toc.classList.toggle('open', v);
  rail.setAttribute('aria-expanded', String(v));
}
const enter = () => { clearTimeout(closeT); if (canHover.matches && !isOpen) { clearTimeout(openT); openT = setTimeout(() => setOpen(true), 70); } };
const leave = () => { clearTimeout(openT); clearTimeout(closeT); if (canHover.matches) closeT = setTimeout(() => setOpen(false), 280); };
for (const el of [rail, panel]) { el.addEventListener('mouseenter', enter); el.addEventListener('mouseleave', leave); }
panel.addEventListener('mouseenter', () => { overPanel = true; });
panel.addEventListener('mouseleave', () => { overPanel = false; });
rail.addEventListener('click', (e) => { // on touch the first tap only opens the panel
  if (!canHover.matches && !isOpen) { e.preventDefault(); e.stopPropagation(); setOpen(true); }
}, true);
rail.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(!isOpen); } });
toc.addEventListener('keydown', (e) => { if (e.key === 'Escape') setOpen(false); });
toc.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible')) { clearTimeout(closeT); setOpen(true); } });
toc.addEventListener('focusout', (e) => { if (!toc.contains(e.relatedTarget)) setOpen(false); });
document.addEventListener('pointerdown', (e) => { if (!toc.contains(e.target)) setOpen(false); });

// hovering a row lights up its pill in the rail
let hotEl = null;
function hot(hid) {
  hotEl?.classList.remove('hot');
  hotEl = hid ? rail.querySelector(`[data-h="${CSS.escape(hid)}"]`) : null;
  hotEl?.classList.add('hot');
}
list.addEventListener('mouseover', (e) => hot(e.target.closest('a')?.dataset.h));
list.addEventListener('mouseleave', () => hot(null));

// pin: keep the panel docked open next to the text (wide screens)
function applyPin() { pinBtn.setAttribute('aria-pressed', String(pinned)); pane.classList.toggle('pinned', pinned); if (pinned) centerActive(false); }
pinBtn.addEventListener('click', () => { pinned = !pinned; store.set('dndocs:toc-pin', pinned); applyPin(); });
applyPin();

// ---- reading position: a #hash wins, otherwise resume where you left off ----
let posTimer, moved = false, settling = false;
function savePos() {
  if (!doc || !preview.clientHeight) return;
  const cur = current(), top = preview.getBoundingClientRect().top;
  store.set(posKey(), { h: cur?.id || null, o: cur ? Math.round(top - cur.getBoundingClientRect().top) : 0, y: Math.round(preview.scrollTop) });
}

function restore() {
  if (!preview.clientHeight) return;
  let hash = '';
  try { hash = decodeURIComponent(location.hash.slice(1)); } catch {}
  const target = hash && document.getElementById(hash);
  if (target) target.scrollIntoView({ block: 'start', behavior: 'instant' });
  else {
    const s = store.get(posKey());
    if (!s) return;
    const h = s.h && document.getElementById(s.h);
    const top = h ? preview.scrollTop + h.getBoundingClientRect().top - preview.getBoundingClientRect().top + (s.o || 0) : s.y;
    preview.scrollTo({ top, behavior: 'instant' });
  }
}

// CodeMirror re-measures its line heights shortly after load, which shifts its scroll range;
// put the source pane back level with the preview once it has settled.
function alignEditor() {
  if (!preview.clientHeight || !eScroll.clientHeight || !anchors.length) return;
  claim('preview'); syncPreviewToEditor();
}

function settle() { // images load late and shift the layout; re-apply until the reader moves
  settling = true; setTimeout(() => { settling = false; }, 4000);
  [120, 500].forEach((ms) => setTimeout(() => { if (!moved) alignEditor(); }, ms));
  out.querySelectorAll('img').forEach((img) => { if (!img.complete) img.addEventListener('load', () => { if (settling && !moved) { fitPad(); restore(); } }, { once: true }); });
}
['wheel', 'touchstart', 'mousedown', 'keydown'].forEach((ev) => [preview, eScroll].forEach((el) => el.addEventListener(ev, () => { moved = true; }, { passive: true })));
preview.addEventListener('scroll', () => { spy(); clearTimeout(posTimer); posTimer = setTimeout(savePos, 250); });
addEventListener('pagehide', savePos);

// ---- rendering, modes, loading ----
const render = () => { out.innerHTML = md.render(editor.value); anchors = [...out.querySelectorAll('[data-line]')]; indexHeadings(); };

function setMode(mode, persist = false) {
  document.body.className = `mode-${mode}${embed ? ' embed' : ''}`;
  document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  if (persist) store.set('dndocs:mode', mode); // remembered per browser, not in the URL
  fitPad();
}

function show(d) {
  doc = d; dirty = false;
  editor.value = d.content; nameEl.value = d.name; slugEl.value = d.id;
  document.title = d.name || d.id;
  setBanner('conflict', null); render(); applyAccess();
}

async function load(first = false) {
  const r = await api(`/api/docs/${id}`);
  if (r.status === 404) return missing();
  if (r.status === 401) return lockedScreen();
  show(await r.json());
  if (first) { fitPad(); restore(); alignEditor(); settle(); }
}

function lockedScreen() { // no permission to even read it
  document.body.className = embed ? 'embed' : '';
  document.body.replaceChildren();
  const box = Object.assign(document.createElement('div'), { className: 'page' });
  box.append(Object.assign(document.createElement('p'), { textContent: 'This document is locked.' }));
  const b = Object.assign(document.createElement('button'), { textContent: 'Enter password' });
  b.onclick = async () => { if (await DnAuth.unlock({ needs: 'doc', id })) location.reload(); };
  box.append(b);
  document.body.append(box);
}

function missing() {
  document.body.className = embed ? 'embed' : '';
  document.body.replaceChildren();
  const box = Object.assign(document.createElement('div'), { className: 'page' });
  box.append(Object.assign(document.createElement('p'), { textContent: `There is no doc at /${id}.` }));
  if (!embed) {
    const b = Object.assign(document.createElement('button'), { textContent: `Create /${id}` });
    b.onclick = async () => {
      const r = await api('/api/docs', json('POST', { id, name: id }));
      r.ok ? location.reload() : (box.append(Object.assign(document.createElement('p'), { className: 'error', textContent: (await r.json()).error })));
    };
    box.append(b);
  }
  document.body.append(box);
}

// ---- saving: autosave shortly after you stop typing ----
function schedule() { dirty = true; clearTimeout(timer); timer = setTimeout(() => save(), 800); }

async function save(opts = {}) {
  clearTimeout(timer);
  if (saving) { timer = setTimeout(() => save(opts), 300); return; }
  if ((!dirty && !opts.force) || !doc.canEdit) return;
  saving = true;
  const body = { name: nameEl.value, content: editor.value, rev: doc.rev, ...opts };
  try {
    const r = await api(`/api/docs/${id}`, json('PUT', body), false);
    if (r.status === 409) { setBanner('conflict', 'This doc changed elsewhere.', [{ label: 'Load latest', fn: () => load() }, { label: 'Overwrite with mine', fn: () => save({ force: true }) }]); return; }
    if (r.status === 401) { doc.canEdit = false; applyAccess(); return; } // the password changed under us
    if (!r.ok) { toast("Couldn't save. Your text is still here; it will retry on your next edit."); return; }
    doc = await r.json(); setBanner('conflict', null); setBanner('toast', null);
    document.title = doc.name || doc.id;
    dirty = editor.value !== body.content || nameEl.value !== body.name;
    if (dirty) schedule();
  } catch { toast('Offline? Your text is kept and will be saved when you edit again.'); } finally { saving = false; }
}

nameEl.addEventListener('input', schedule);
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); if (doc) openMenu(true); } // autosave has it covered: offer a download instead
});
// ---- split view: scroll sync by TEXT position, not pixels ----
// Every rendered block knows its source lines, so both panes stay on the same text even though
// the fonts, widths and line wrapping differ. `driver` stops the two panes echoing each other.
let anchors = [];
const aTop = (el) => el.getBoundingClientRect().top - preview.getBoundingClientRect().top + preview.scrollTop;

function previewTopForLine(line) { // source line (fractional) -> where that text sits in the preview
  let lo = 0, hi = anchors.length - 1, at = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (+anchors[m].dataset.line <= line) { at = m; lo = m + 1; } else hi = m - 1; }
  if (at < 0) return 0;
  const el = anchors[at], s = +el.dataset.line, e = +el.dataset.end;
  return aTop(el) + Math.min(1, Math.max(0, (line - s) / Math.max(1, e - s))) * el.getBoundingClientRect().height;
}

function lineForPreviewTop(top) { // preview scroll position -> the source line (fractional) shown there
  let lo = 0, hi = anchors.length - 1, at = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (aTop(anchors[m]) <= top + 1) { at = m; lo = m + 1; } else hi = m - 1; }
  if (at < 0) return 0;
  const el = anchors[at], s = +el.dataset.line, e = +el.dataset.end;
  return s + Math.min(1, Math.max(0, (top - aTop(el)) / (el.getBoundingClientRect().height || 1))) * Math.max(1, e - s);
}

let driver = null, driverTimer;
function claim(who) { driver = who; clearTimeout(driverTimer); driverTimer = setTimeout(() => { driver = null; }, 150); }
function syncPreviewToEditor() { // put the editor on the text the preview shows
  if (preview.scrollTop <= 1) eScroll.scrollTo({ top: 0, behavior: 'instant' });
  else editor.scrollToLine(lineForPreviewTop(preview.scrollTop));
}
function sync(from) {
  if (!preview.clientHeight || !eScroll.clientHeight || !anchors.length) return; // single-pane modes, empty docs
  if (driver && driver !== from) return; // this event was caused by the other pane
  claim(from);
  if (from === 'editor') preview.scrollTo({ top: eScroll.scrollTop <= 1 ? 0 : Math.max(0, previewTopForLine(editor.lineAtScroll())), behavior: 'instant' });
  else syncPreviewToEditor();
}
eScroll.addEventListener('scroll', () => sync('editor'), { passive: true });
preview.addEventListener('scroll', () => sync('preview'), { passive: true });
document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode, true)));

// ---- id (url) changes ----
slugEl.addEventListener('input', () => { slugEl.value = slugEl.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'); });
slugEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') slugEl.blur(); if (e.key === 'Escape') { slugEl.value = id; slugEl.blur(); } });
slugEl.addEventListener('change', async () => {
  if (slugEl.value === id) return;
  await save();
  if (dirty || banners.conflict) { slugEl.value = id; return; }
  const r = await api(`/api/docs/${id}/rename`, json('POST', { id: slugEl.value }));
  const b = await r.json().catch(() => ({}));
  if (!r.ok) { slugEl.value = id; toast(b.error || "Couldn't change the id."); return; }
  const pos = store.get(posKey());
  if (b.token) DnAuth.setDoc(b.id, b.token); // the doc password follows the doc to its new address
  id = b.id; doc = b; slugEl.value = id;
  if (pos) store.set(posKey(), pos);
  history.replaceState(null, '', pageUrl(location.hash.slice(1)));
});
window.addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });

// ---- access: a locked document is read-only until its password is entered ----
const gear = $('#gear'), menu = $('#menu'), dl = $('#dl'), dlBtn = dl.querySelector(':scope > button');
const secBtn = $('#secBtn'), lockBtn = $('#lock');

function applyAccess() {
  const locked = !doc.canEdit;
  editor.setReadOnly(locked);
  nameEl.readOnly = slugEl.readOnly = locked;
  lockBtn.hidden = embed || !(doc.lock || locked);
  lockBtn.classList.toggle('locked', locked);
  lockBtn.title = locked ? 'Locked: click to enter the password' : 'Password protected: click for security settings';
  secBtn.hidden = !cfg.documentSecurity;
  setBanner('locked', locked ? (doc.lock ? "Locked: enter this document's password to edit." : 'Locked: enter the master password to edit.') : null, [{ label: 'Unlock', fn: unlockEdit }]);
}

async function refreshAccess() { // after (un)locking: pick up what I may do now, without touching unsaved text
  const r = await api(`/api/docs/${id}`, {}, false);
  if (!r.ok) return;
  const d = await r.json();
  if (dirty) { Object.assign(doc, { canEdit: d.canEdit, canSecurity: d.canSecurity, lock: d.lock }); applyAccess(); } else show(d);
}

async function unlockEdit() {
  if (!(await DnAuth.unlock({ needs: doc.lock ? 'doc' : 'master', id }))) return;
  await refreshAccess();
  if (dirty && doc.canEdit) schedule();
}

// ---- settings menu (gear): Download > Markdown / HTML, Document security, All documents ----
function openMenu(withDownload = false) {
  menu.hidden = false; gear.setAttribute('aria-expanded', 'true');
  dl.classList.toggle('open', withDownload); dlBtn.setAttribute('aria-expanded', String(withDownload));
  (withDownload ? dl.querySelector('.sub button') : menu.querySelector('[role=menuitem]:not([hidden])'))?.focus();
}
function closeMenu() { menu.hidden = true; dl.classList.remove('open'); gear.setAttribute('aria-expanded', 'false'); }
gear.addEventListener('click', () => (menu.hidden ? openMenu() : closeMenu()));
dlBtn.addEventListener('click', () => { // mouse: hovering already opened it, so a click keeps it open; touch: toggle
  const open = canHover.matches ? true : !dl.classList.contains('open');
  dl.classList.toggle('open', open); dlBtn.setAttribute('aria-expanded', String(open));
});
dl.addEventListener('mouseenter', () => { if (canHover.matches) dl.classList.add('open'); });
dl.addEventListener('mouseleave', () => { if (canHover.matches) dl.classList.remove('open'); });
document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !e.target.closest('.menuwrap')) closeMenu(); });
menu.addEventListener('keydown', (e) => {
  const items = [...menu.querySelectorAll('[role=menuitem]')].filter((x) => x.offsetParent), i = items.indexOf(document.activeElement);
  if (e.key === 'Escape') { closeMenu(); gear.focus(); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
  else if (e.key === 'ArrowRight' && document.activeElement === dlBtn) { dl.classList.add('open'); dl.querySelector('.sub button').focus(); }
  else if (e.key === 'ArrowLeft' && dl.contains(document.activeElement) && document.activeElement !== dlBtn) { dl.classList.remove('open'); dlBtn.focus(); }
});

menu.addEventListener('click', (e) => { if (e.target.closest('[data-theme-toggle]')) closeMenu(); }); // theme flips, menu closes

// ---- downloads: built in the browser from what is on screen ----
const EXPORT_CSS = `:root{color-scheme:light dark;--ink:#1b2230;--bg:#fff;--muted:#667085;--line:#dde1e8;--accent:#17696f;--code:#eceff4}
@media (prefers-color-scheme:dark){:root{--ink:#e5e6ea;--bg:#2d2e33;--muted:#9b9ca6;--line:#3c3d44;--accent:#66c2c8;--code:#35363c}}
body{margin:0;background:var(--bg);color:var(--ink)}
.prose{max-width:60rem;margin:0 auto;padding:2rem 1.25rem 4rem;font:17px/1.7 Charter,'Iowan Old Style','Palatino Linotype',Georgia,serif;overflow-wrap:break-word}
.prose>:first-child{margin-top:0}.prose :is(h1,h2,h3,h4){line-height:1.25;margin:1.8em 0 .5em}
.prose h1{font-size:1.9em}.prose h2{font-size:1.45em;border-bottom:1px solid var(--line);padding-bottom:.2em}.prose h3{font-size:1.2em}
.prose a{color:var(--accent)}.prose img{max-width:100%;height:auto}
.prose blockquote{margin:1em 0;padding:.1em 1em;border-left:3px solid var(--accent);color:var(--muted)}
.prose code{background:var(--code);border-radius:4px;padding:.1em .35em;font:.85em ui-monospace,Menlo,Consolas,monospace}
.prose pre{background:var(--code);border-radius:8px;padding:.9rem 1rem;overflow-x:auto}.prose pre code{background:none;padding:0}
.prose table{border-collapse:collapse;display:block;overflow-x:auto;max-width:100%}.prose th,.prose td{border:1px solid var(--line);padding:.35em .7em}.prose th{background:var(--code)}
.prose hr{border:0;border-top:1px solid var(--line);margin:2em 0}.prose .task-list-item{list-style:none}.prose .task-list-item input{margin:0 .5em 0 -1.4em}`;
const escapeHtml = (t) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function exportHtml() {
  const clone = out.cloneNode(true);
  clone.querySelectorAll('[data-line], [data-end]').forEach((e) => { e.removeAttribute('data-line'); e.removeAttribute('data-end'); });
  clone.querySelectorAll('a[href^="/"]:not([href^="//"])').forEach((a) => a.setAttribute('href', location.origin + a.getAttribute('href'))); // links keep working offline
  clone.querySelectorAll('img[src^="/"]:not([src^="//"])').forEach((i) => i.setAttribute('src', location.origin + i.getAttribute('src')));
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(nameEl.value || id)}</title><style>${EXPORT_CSS}</style></head><body><main class="prose">${clone.innerHTML}</main></body></html>\n`;
}

function download(kind) {
  const base = (nameEl.value.trim() || id).replace(/[\\/:*?"<>|\r\n]+/g, '-').slice(0, 80);
  const [text, type] = kind === 'md' ? [editor.value, 'text/markdown;charset=utf-8'] : [exportHtml(), 'text/html;charset=utf-8'];
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type })), download: `${base}.${kind}` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
menu.querySelectorAll('[data-dl]').forEach((b) => b.addEventListener('click', () => { closeMenu(); download(b.dataset.dl); }));

// ---- document security: a password for this document (gear menu > Document security) ----
const secDlg = $('#secDlg'), secForm = $('#secForm'), secPw = $('#secPw'), secErr = $('#secErr'), secState = $('#secState'), secRemove = $('#secRemove');

async function openSecurity() {
  closeMenu();
  if (!doc.canSecurity) { // asking first beats filling in a form that then gets refused
    if (!(await DnAuth.unlock({ needs: doc.lock ? 'doc' : 'master', id }))) return;
    await refreshAccess();
    if (!doc.canSecurity) { toast("That password doesn't allow changing security settings."); return; }
  }
  secPw.value = ''; secErr.textContent = '';
  secState.textContent = doc.lock ? `A password is set. It protects ${doc.lock === 'view' ? 'viewing and editing' : 'editing'}.` : 'No password is set: anyone with the link can edit.';
  secPw.placeholder = doc.lock ? 'New password (leave empty to keep)' : 'Password (4 or more characters)';
  secForm.elements.lock.value = doc.lock || 'edit';
  secRemove.hidden = !doc.lock;
  secDlg.showModal(); secPw.focus();
}

async function submitSecurity(body) {
  secErr.textContent = '';
  const r = await api(`/api/docs/${id}/security`, json('PUT', body));
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { secErr.textContent = d.error || "Couldn't save."; return; }
  if (d.token) DnAuth.setDoc(id, d.token); // whoever sets the password stays unlocked
  Object.assign(doc, { rev: d.rev, lock: d.lock, canEdit: d.canEdit, canSecurity: d.canSecurity });
  applyAccess(); secDlg.close();
  toast(d.lock ? 'Password saved.' : 'Password removed.');
}
secForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const body = { lock: secForm.elements.lock.value };
  if (secPw.value) body.password = secPw.value;
  submitSecurity(body);
});
secPw.addEventListener('input', () => { secErr.textContent = ''; });
secRemove.addEventListener('click', () => submitSecurity({ remove: true }));
$('#secCancel').addEventListener('click', () => secDlg.close());
secBtn.addEventListener('click', openSecurity);
lockBtn.addEventListener('click', () => (doc.canEdit ? openSecurity() : unlockEdit()));

const savedMode = store.get('dndocs:mode');
setMode(embed ? 'view' : ['edit', 'split', 'view'].includes(savedMode) ? savedMode : 'split');
(async () => {
  try { cfg = await (await fetch('/api/config')).json(); } catch {}
  await load(true);
})();
