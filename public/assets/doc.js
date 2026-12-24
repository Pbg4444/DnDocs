const embed = new URLSearchParams(location.search).has('embed'); // the only query param there is
document.documentElement.classList.toggle('embed', embed);
let id = location.pathname.replace(/^\/+|\/+$/g, '');
const pageUrl = (frag = '') => `/${id}${embed ? '?embed' : ''}${frag ? `#${frag}` : ''}`;
const nameEl = $('#name'),
  slugEl = $('#slug'),
  out = $('#out'),
  notice = $('#notice'),
  noticeText = $('#noticeText'),
  noticeActions = $('#noticeActions');
const toc = $('#toc'),
  preview = $('#preview');
const editor = DnDEditor.create({
  parent: $('#editor'),
  placeholder: 'Write markdown here',
  onChange: () => {
    renderSoon();
    schedule();
  },
  onImages: (images, pos) => addImages(images, pos),
});
editor.setReadOnly(true); // until the document has loaded
const eScroll = editor.scroller;

// CommonMark + GFM tables/strikethrough via markdown-it. Raw HTML stays off (anyone can edit).
// breaks: a single newline is a line break (like HackMD), so notes render the way they are typed.
const md = window.markdownit({ linkify: true, breaks: true }).use(window.markdownitTaskLists, { enabled: false });
md.core.ruler.push('linemap', (state) => {
  // every block remembers its source lines: the key to text-based scroll sync
  for (const t of state.tokens)
    if (t.map && t.type !== 'inline' && t.nesting >= 0) {
      t.attrSet('data-line', String(t.map[0]));
      t.attrSet('data-end', String(t.map[1]));
    }
});
if (embed) {
  // links leave the iframe, except in-page #anchors
  const base = md.renderer.rules.link_open || ((t, i, o, e, s) => s.renderToken(t, i, o));
  md.renderer.rules.link_open = (t, i, o, e, s) => {
    if (!(t[i].attrGet('href') || '').startsWith('#')) {
      t[i].attrSet('target', '_blank');
      t[i].attrSet('rel', 'noopener');
    }
    return base(t, i, o, e, s);
  };
}

let doc,
  dirty = false,
  saving = false,
  timer,
  cfg = { documentSecurity: false, hasMaster: false };
let anchors = []; // the preview's blocks that know their source lines, in document order

// ---- one notice bar under the toolbar; the most important message wins, in this order: ----
const banners = {};
function setBanner(kind, text, actions = []) {
  banners[kind] = text ? { text, actions } : null;
  const k = ['unsaved', 'locked', 'upload', 'toast'].find((x) => banners[x]);
  notice.hidden = !k || embed;
  if (!k) return;
  noticeText.textContent = banners[k].text;
  noticeActions.replaceChildren(
    ...banners[k].actions.map((a) => el('button', { textContent: a.label, onclick: a.fn })),
  );
}
let toastT;
function toast(text, action) {
  setBanner('toast', text, [...(action ? [action] : []), { label: 'Dismiss', fn: () => setBanner('toast', null) }]);
  clearTimeout(toastT);
  toastT = setTimeout(() => setBanner('toast', null), action ? 15000 : 6000);
}

// a random name for this tab: the server groups the edit history by it
const session = (() => {
  const fresh = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    return (sessionStorage['dndocs:session'] ||= fresh);
  } catch {
    return fresh;
  }
})();

// requests carry the saved passwords' tokens; a 401 pops up the password dialog (prompt = false: stay quiet)
const api = (path, init = {}, prompt = true) =>
  DnAuth.api(path, { ...init, headers: { ...init.headers, 'x-session': session } }, { docId: id, prompt });

// ---- storage (reading positions); never throws ----
const store = {
  get(k) {
    try {
      return JSON.parse(localStorage.getItem(k));
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {}
  },
};
const posKey = () => `dndocs:pos:${id}`;

// ---- chapters: heading ids, a rail of pills, and a pop-out Table of Contents panel (like HackMD) ----
const canHover = matchMedia('(hover: hover)'),
  wide = matchMedia('(min-width: 761px)');
const rail = $('.rail'),
  panel = $('.panel'),
  list = $('.list'),
  pinBtn = $('.pin'),
  pane = preview.parentElement;
const pad = el('div'); // spacer so even the last chapter can scroll to the top
preview.append(pad);
let heads = [],
  tocSig = '',
  lastCur = null;
let isOpen = false,
  overPanel = false,
  openT,
  closeT,
  pinned = !!store.get('dndocs:toc-pin');

function indexHeadings() {
  const seen = {};
  heads = [...out.querySelectorAll('h1, h2, h3, h4')];
  heads.forEach((h) => {
    const base =
      h.textContent
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '-')
        .replace(/^-+|-+$/g, '') || 'section';
    seen[base] = (seen[base] || 0) + 1;
    h.id = seen[base] > 1 ? `${base}-${seen[base]}` : base;
  });
  const sig = heads.map((h) => `${h.tagName}${h.id}\n${h.textContent}`).join('\n');
  if (sig !== tocSig) {
    // only rebuild when the chapters actually changed
    tocSig = sig;
    lastCur = null;
    const stack = []; // outline nesting: an ### directly under a # is one step in, whatever the levels skipped
    rail.replaceChildren();
    list.replaceChildren();
    for (const h of heads) {
      const lvl = +h.tagName[1];
      while (stack.length && stack[stack.length - 1] >= lvl) stack.pop();
      const hid = h.id,
        d = Math.min(3, stack.length);
      stack.push(lvl);
      const go = (e) => {
        e.preventDefault();
        jump(hid);
        if (!canHover.matches) setOpen(false);
      };
      const pill = el(
        'a',
        { href: `#${hid}`, className: `d${d}`, tabIndex: -1, ariaHidden: 'true', onclick: go },
        el('i'),
      );
      const row = el('a', {
        href: `#${hid}`,
        className: 'row',
        title: h.textContent,
        textContent: h.textContent,
        onclick: go,
      });
      pill.dataset.h = row.dataset.h = hid;
      row.style.setProperty('--d', d);
      rail.append(pill);
      list.append(row);
    }
    toc.hidden = !heads.length;
  }
  fitPad();
  spy();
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
  if (el)
    list.scrollTo({
      top: Math.max(0, el.offsetTop - (list.clientHeight - el.offsetHeight) / 2),
      behavior: smooth ? 'smooth' : 'instant',
    });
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
const enter = () => {
  clearTimeout(closeT);
  if (canHover.matches && !isOpen) {
    clearTimeout(openT);
    openT = setTimeout(() => setOpen(true), 70);
  }
};
const leave = () => {
  clearTimeout(openT);
  clearTimeout(closeT);
  if (canHover.matches) closeT = setTimeout(() => setOpen(false), 280);
};
for (const el of [rail, panel]) {
  el.addEventListener('mouseenter', enter);
  el.addEventListener('mouseleave', leave);
}
panel.addEventListener('mouseenter', () => {
  overPanel = true;
});
panel.addEventListener('mouseleave', () => {
  overPanel = false;
});
rail.addEventListener(
  'click',
  (e) => {
    // on touch the first tap only opens the panel
    if (!canHover.matches && !isOpen) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(true);
    }
  },
  true,
);
rail.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    setOpen(!isOpen);
  }
});
toc.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') setOpen(false);
});
toc.addEventListener('focusin', (e) => {
  if (e.target.matches(':focus-visible')) {
    clearTimeout(closeT);
    setOpen(true);
  }
});
toc.addEventListener('focusout', (e) => {
  if (!toc.contains(e.relatedTarget)) setOpen(false);
});
document.addEventListener('pointerdown', (e) => {
  if (!toc.contains(e.target)) setOpen(false);
});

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
function applyPin() {
  pinBtn.setAttribute('aria-pressed', String(pinned));
  pane.classList.toggle('pinned', pinned);
  if (pinned) centerActive(false);
}
pinBtn.addEventListener('click', () => {
  pinned = !pinned;
  store.set('dndocs:toc-pin', pinned);
  applyPin();
});
applyPin();

// ---- reading position: a #hash wins, otherwise resume where you left off ----
let posTimer,
  moved = false,
  settling = false;
function savePos() {
  if (!doc || !preview.clientHeight) return;
  const cur = current(),
    top = preview.getBoundingClientRect().top;
  store.set(posKey(), {
    h: cur?.id || null,
    o: cur ? Math.round(top - cur.getBoundingClientRect().top) : 0,
    y: Math.round(preview.scrollTop),
  });
}

function restore() {
  if (!preview.clientHeight) return;
  let hash = '';
  try {
    hash = decodeURIComponent(location.hash.slice(1));
  } catch {}
  const target = hash && document.getElementById(hash);
  if (target) target.scrollIntoView({ block: 'start', behavior: 'instant' });
  else {
    const s = store.get(posKey());
    if (!s) return;
    const h = s.h && document.getElementById(s.h);
    const top = h
      ? preview.scrollTop + h.getBoundingClientRect().top - preview.getBoundingClientRect().top + (s.o || 0)
      : s.y;
    preview.scrollTo({ top, behavior: 'instant' });
  }
}

// CodeMirror re-measures its line heights shortly after load, which shifts its scroll range;
// put the source pane back level with the preview once it has settled.
function alignEditor() {
  if (!preview.clientHeight || !eScroll.clientHeight || !anchors.length) return;
  claim('preview');
  syncPreviewToEditor();
}

function settle() {
  // images load late and shift the layout; re-apply until the reader moves
  settling = true;
  setTimeout(() => {
    settling = false;
  }, 4000);
  [120, 500].forEach((ms) =>
    setTimeout(() => {
      if (!moved) alignEditor();
    }, ms),
  );
  out.querySelectorAll('img').forEach((img) => {
    if (!img.complete)
      img.addEventListener(
        'load',
        () => {
          if (settling && !moved) {
            fitPad();
            restore();
          }
        },
        { once: true },
      );
  });
}
['wheel', 'touchstart', 'mousedown', 'keydown'].forEach((ev) =>
  [preview, eScroll].forEach((el) =>
    el.addEventListener(
      ev,
      () => {
        moved = true;
      },
      { passive: true },
    ),
  ),
);
preview.addEventListener('scroll', () => {
  spy();
  clearTimeout(posTimer);
  posTimer = setTimeout(savePos, 250);
});
addEventListener('pagehide', savePos);

// ---- rendering, modes, loading ----
let renderTimer,
  renderCost = 0;
function render() {
  clearTimeout(renderTimer);
  renderTimer = null;
  const start = performance.now();
  out.innerHTML = md.render(editor.value);
  anchors = [...out.querySelectorAll('[data-line]')];
  indexHeadings();
  renderCost = performance.now() - start;
}
// While typing: at once in a short document. The longer a redraw takes, the longer it waits for a pause.
function renderSoon() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(render, Math.min(600, renderCost * 4));
}

function setMode(mode) {
  document.body.className = `mode-${mode}`;
  document
    .querySelectorAll('[data-mode]')
    .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  fitPad();
}

function show(d) {
  if (renderTimer) render(); // the blocks have to match the text for finding the place again
  const top = preview.scrollTop;
  const block = top > 1 && lastAnchor((a) => aTop(a) <= top + 1),
    offset = block && top - aTop(block);
  doc = d;
  dirty = lost = false;
  refused = null;
  const lineNow = editor.update(d.content);
  nameEl.value = d.name;
  if (document.activeElement !== slugEl) slugEl.value = d.id;
  document.title = d.name || d.id;
  setBanner('unsaved', null);
  render();
  if (block) {
    // stay on the text that was being read, wherever it went
    const line = lineNow(+block.dataset.line),
      same = lastAnchor((a) => +a.dataset.line <= line);
    claim('both');
    if (same) preview.scrollTo({ top: aTop(same) + offset, behavior: 'instant' });
  }
  applyAccess();
}

async function load(first = false) {
  let r, d;
  try {
    r = await api(`/api/docs/${id}`);
    d = await r.json();
  } catch {}
  if (r?.status === 404) return missing();
  if (r?.status === 401) return lockedScreen();
  if (!r?.ok || !d) {
    if (first)
      showScreen(
        "Couldn't load this document.",
        el('button', { textContent: 'Try again', onclick: () => location.reload() }),
      );
    else conflict("Couldn't load the latest version. Your text is still here.");
    return;
  }
  show(d);
  if (first) {
    fitPad();
    restore();
    alignEditor();
    settle();
  }
}

function showScreen(message, ...actions) {
  // replaces the whole editor
  doc = null;
  document.body.className = '';
  document.body.replaceChildren(el('div', { className: 'page' }, el('p', { textContent: message }), ...actions));
}

function lockedScreen() {
  // no permission to even read it
  const unlock = async () => {
    if (await DnAuth.unlock({ needs: 'doc', id })) location.reload();
  };
  showScreen('This document is locked.', el('button', { textContent: 'Enter password', onclick: unlock }));
}

function missing() {
  const create = async () => {
    const r = await api('/api/docs', json('POST', { id, name: id }));
    if (r.ok) location.reload();
    else $('.page').append(el('p', { className: 'error', textContent: (await r.json()).error }));
  };
  showScreen(
    `There is no doc at /${id}.`,
    ...(embed ? [] : [el('button', { textContent: `Create /${id}`, onclick: create })]),
  );
}

// ---- saving: autosave shortly after you stop typing ----
function schedule() {
  dirty = true;
  clearTimeout(timer);
  timer = setTimeout(() => save(), 800);
}

async function save(opts = {}) {
  clearTimeout(timer);
  if (saving) {
    timer = setTimeout(() => save(opts), 300);
    return;
  }
  if ((!dirty && !opts.force) || !doc.canEdit) return;
  saving = true;
  const body = { name: nameEl.value, content: editor.value, rev: doc.rev, ...opts };
  try {
    const r = await api(`/api/docs/${id}`, json('PUT', body), false);
    if (r.status === 409 || r.status === 404) {
      setTimeout(catchUp); // changed, moved or deleted elsewhere
      return;
    }
    if (r.status === 413) {
      setBanner(
        'unsaved',
        'Not saved: this document is too large (1 MB max). Shorten it, or download a copy from the settings menu.',
      );
      return;
    }
    if (r.status === 401) {
      doc.canEdit = false;
      applyAccess();
      return;
    } // the password changed under us
    if (!r.ok) {
      toast("Couldn't save. Your text is still here; it will retry on your next edit.");
      return;
    }
    doc = await r.json();
    refused = null;
    setBanner('unsaved', null);
    setBanner('toast', null);
    document.title = doc.name || doc.id;
    dirty = editor.value !== body.content || nameEl.value !== body.name;
    if (dirty) schedule();
  } catch {
    toast('Offline? Your text is kept and will be saved when you edit again.');
  } finally {
    saving = false;
  }
}

const conflict = (text) =>
  setBanner('unsaved', text, [
    { label: 'Load latest', fn: () => load() },
    { label: 'Overwrite with mine', fn: () => save({ force: true }) },
  ]);
const gone = (text) => setBanner('unsaved', text, [{ label: 'Create it again', fn: recreate }]);
async function recreate() {
  // someone deleted the document while it was open here
  const r = await api('/api/docs', json('POST', { id, name: nameEl.value })).catch(() => null);
  const d = await r?.json().catch(() => null);
  if (!r?.ok || !d) {
    gone(d?.error || "Couldn't create it. Your text is still here.");
    return;
  }
  doc = d;
  lost = false;
  applyAccess();
  save({ force: true });
}

// ---- live updates: while the page is visible it asks every few seconds whether the document changed ----
let lost = false, // deleted elsewhere
  refused = null, // the revision that could not be merged with what was typed here
  asking = false;

async function catchUp() {
  if (!doc || saving || asking) return;
  const before = doc;
  asking = true;
  const r = await api(`/api/docs/${id}?rev=${refused || doc.rev}`, {}, false).catch(() => null);
  const d = r && r.status !== 204 ? await r.json().catch(() => null) : null;
  asking = false;
  if (!r || doc !== before || saving || editor.view.composing) return; // things moved on: next time
  if (r.status === 204 && lost) {
    lost = false; // restored
    setBanner('unsaved', null);
    if (dirty) schedule();
  } else if (r.status === 200 && d && d.rev !== doc.rev) takeIn(d);
  else if (r.status === 404 && d?.movedTo) follow(d.movedTo);
  else if (r.status === 404 && !lost) {
    lost = true;
    gone(`This document was deleted.${dirty || doc.canEdit ? ' Your text is still here.' : ''}`);
  } else if (r.status === 401) {
    if (!dirty) return lockedScreen(); // locked for viewing in the meantime
    doc.canEdit = false;
    applyAccess();
  }
}

function takeIn(d) {
  if (!dirty) return show(d);
  // typed here and changed there: keep both if they are different lines
  const text = (s) => s.replace(/\r\n?/g, '\n');
  const content = DnDEditor.merge(text(doc.content), editor.value, text(d.content));
  const name = DnDEditor.merge(doc.name, nameEl.value, d.name);
  if (content === null || name === null) {
    refused = d.rev;
    conflict('This doc changed elsewhere.');
    return;
  }
  show({ ...d, name, content });
  doc = d;
  if (content !== text(d.content) || name !== d.name) schedule();
}

function follow(newId) {
  id = newId;
  slugEl.value = id;
  history.replaceState(null, '', pageUrl(location.hash.slice(1)));
  toast(`This document is now at /${id}.`);
  if (dirty) schedule();
}

const visible = () => document.visibilityState === 'visible';
setInterval(() => visible() && catchUp(), 4000);
document.addEventListener('visibilitychange', () => visible() && catchUp());

nameEl.addEventListener('input', schedule);
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 's') {
    e.preventDefault();
    if (doc) openMenu(true);
  } // autosave has it covered: offer a download instead
});

// ---- split view: scroll sync by TEXT position, not pixels ----
// Every rendered block knows its source lines, so both panes stay on the same text even though
// the fonts, widths and line wrapping differ. `driver` stops the two panes echoing each other.
const aTop = (el) => el.getBoundingClientRect().top - preview.getBoundingClientRect().top + preview.scrollTop;

const clamp01 = (x) => Math.min(1, Math.max(0, x));

function lastAnchor(test) {
  // binary search: the last block for which test() holds
  let lo = 0,
    hi = anchors.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (test(anchors[m])) lo = m + 1;
    else hi = m;
  }
  return anchors[lo - 1];
}
const linesOf = (el) => {
  const start = +el.dataset.line;
  return { start, count: Math.max(1, el.dataset.end - start) };
};

function previewTopForLine(line) {
  // source line (fractional) -> where that text sits in the preview
  const el = lastAnchor((a) => +a.dataset.line <= line);
  if (!el) return 0;
  const { start, count } = linesOf(el);
  return aTop(el) + clamp01((line - start) / count) * el.getBoundingClientRect().height;
}

function lineForPreviewTop(top) {
  // preview scroll position -> the source line (fractional) shown there
  const el = lastAnchor((a) => aTop(a) <= top + 1);
  if (!el) return 0;
  const { start, count } = linesOf(el);
  return start + clamp01((top - aTop(el)) / (el.getBoundingClientRect().height || 1)) * count;
}

let driver = null,
  driverTimer;
function claim(who) {
  driver = who;
  clearTimeout(driverTimer);
  driverTimer = setTimeout(() => {
    driver = null;
  }, 150);
}
function syncPreviewToEditor() {
  // put the editor on the text the preview shows
  if (preview.scrollTop <= 1) eScroll.scrollTo({ top: 0, behavior: 'instant' });
  else editor.scrollToLine(lineForPreviewTop(preview.scrollTop));
}
function sync(from) {
  if (!preview.clientHeight || !eScroll.clientHeight || !anchors.length) return; // single-pane modes, empty docs
  if (driver && driver !== from) return; // this event was caused by the other pane
  claim(from);
  if (from === 'editor')
    preview.scrollTo({
      top: eScroll.scrollTop <= 1 ? 0 : Math.max(0, previewTopForLine(editor.lineAtScroll())),
      behavior: 'instant',
    });
  else syncPreviewToEditor();
}
eScroll.addEventListener('scroll', () => sync('editor'), { passive: true });
preview.addEventListener('scroll', () => sync('preview'), { passive: true });
document.querySelectorAll('[data-mode]').forEach((b) =>
  b.addEventListener('click', () => {
    setMode(b.dataset.mode);
    store.set('dndocs:mode', b.dataset.mode); // remembered per browser, not in the URL
  }),
);

// ---- id (url) changes ----
slugEl.addEventListener('input', () => {
  slugEl.value = slugEl.value.toLowerCase().replace(/[^a-z0-9-]/g, '-');
});
slugEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') slugEl.blur();
  if (e.key === 'Escape') {
    slugEl.value = id;
    slugEl.blur();
  }
});
slugEl.addEventListener('change', async () => {
  if (slugEl.value === id) return;
  await save();
  if (dirty || banners.unsaved) {
    slugEl.value = id;
    return;
  }
  const r = await api(`/api/docs/${id}/rename`, json('POST', { id: slugEl.value }));
  const b = await r.json().catch(() => ({}));
  if (!r.ok) {
    slugEl.value = id;
    toast(b.error || "Couldn't change the id.");
    return;
  }
  const pos = store.get(posKey()),
    old = id;
  if (b.token) DnAuth.setDoc(b.id, b.token); // the doc password follows the doc to its new address
  id = b.id;
  doc = b;
  slugEl.value = id;
  if (pos) store.set(posKey(), pos);
  history.replaceState(null, '', pageUrl(location.hash.slice(1)));
  toast(`Links to /${old} now lead here.`, { label: 'Stop that', fn: stopForwarding });
});
async function stopForwarding() {
  const r = await api(`/api/docs/${id}/forwards`, { method: 'DELETE' }).catch(() => null);
  toast(r?.ok ? 'Old links to this document no longer work.' : "Couldn't change that. Please try again.");
}
window.addEventListener('beforeunload', (e) => {
  if (dirty) e.preventDefault();
});

// ---- access: a locked document is read-only until its password is entered ----
const gear = $('#gear'),
  menu = $('#menu'),
  dl = $('#dl'),
  dlBtn = dl.querySelector(':scope > button');
const secBtn = $('#secBtn'),
  lockBtn = $('#lock');

function applyAccess() {
  const locked = !doc.canEdit;
  editor.setReadOnly(locked);
  nameEl.readOnly = slugEl.readOnly = locked;
  lockBtn.hidden = embed || !(doc.lock || locked);
  lockBtn.classList.toggle('locked', locked);
  lockBtn.title = locked ? 'Locked: click to enter the password' : 'Password protected: click for security settings';
  secBtn.hidden = !cfg.documentSecurity;
  $('#histBtn').hidden = $('#delBtn').hidden = false;
  $('#imgBtn').hidden = locked || !cfg.imageMb;
  setBanner(
    'locked',
    locked
      ? doc.lock
        ? "Locked: enter this document's password to edit."
        : 'Locked: enter the master password to edit.'
      : null,
    [{ label: 'Unlock', fn: unlockEdit }],
  );
}

async function refreshAccess() {
  // after (un)locking: pick up what I may do now, without touching unsaved text
  const r = await api(`/api/docs/${id}`, {}, false);
  if (!r.ok) return;
  const d = await r.json();
  if (dirty) {
    Object.assign(doc, { canEdit: d.canEdit, canSecurity: d.canSecurity, canDelete: d.canDelete, lock: d.lock });
    applyAccess();
  } else show(d);
}

const askPassword = () => DnAuth.unlock({ needs: doc.lock ? 'doc' : 'master', id });
async function unlockEdit() {
  if (!(await askPassword())) return;
  await refreshAccess();
  if (dirty && doc.canEdit) schedule();
}

// ---- settings menu (gear): Insert image, Download > Markdown / HTML, Edit history, Document security, theme, Delete ----
const subOpen = (open) => {
  dl.classList.toggle('open', open);
  dlBtn.setAttribute('aria-expanded', String(open));
};
function openMenu(withDownload = false) {
  menu.hidden = false;
  gear.setAttribute('aria-expanded', 'true');
  subOpen(withDownload);
  (withDownload ? dl.querySelector('.sub button') : menu.querySelector('[role=menuitem]:not([hidden])'))?.focus();
}
function closeMenu() {
  menu.hidden = true;
  subOpen(false);
  gear.setAttribute('aria-expanded', 'false');
}
gear.addEventListener('click', () => (menu.hidden ? openMenu() : closeMenu()));
dlBtn.addEventListener('click', () => subOpen(canHover.matches || !dl.classList.contains('open'))); // mouse: hovering already opened it, so a click keeps it open; touch: toggle
dl.addEventListener('mouseenter', () => {
  if (canHover.matches) subOpen(true);
});
dl.addEventListener('mouseleave', () => {
  if (canHover.matches) subOpen(false);
});
document.addEventListener('pointerdown', (e) => {
  if (!menu.hidden && !e.target.closest('.menuwrap')) closeMenu();
});
menu.addEventListener('keydown', (e) => {
  const items = [...menu.querySelectorAll('[role=menuitem]')].filter((x) => x.offsetParent),
    i = items.indexOf(document.activeElement);
  if (e.key === 'Escape') {
    closeMenu();
    gear.focus();
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    items[(i + 1) % items.length].focus();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    items[(i - 1 + items.length) % items.length].focus();
  } else if (e.key === 'ArrowRight' && document.activeElement === dlBtn) {
    subOpen(true);
    dl.querySelector('.sub button').focus();
  } else if (e.key === 'ArrowLeft' && dl.contains(document.activeElement) && document.activeElement !== dlBtn) {
    subOpen(false);
    dlBtn.focus();
  }
});

menu.addEventListener('click', (e) => {
  if (e.target.closest('[data-theme-toggle]')) closeMenu();
}); // theme flips, menu closes

// ---- downloads: built in the browser from what is on screen ----
function exportCss() {
  // the preview's own rules from app.css, so an export looks like the page
  const rules = [...$('link[rel=stylesheet]').sheet.cssRules];
  const vars = (selector) => rules.find((r) => r.selectorText === selector).style.cssText;
  return `:root{${vars(':root')}}
@media (prefers-color-scheme:dark){:root{${vars(':root[data-theme="dark"]')}}}
body{margin:0;background:var(--bg);color:var(--ink)}
a{color:var(--accent)}
${rules
  .filter((r) => r.selectorText?.startsWith('.prose'))
  .map((r) => r.cssText)
  .join('\n')}
.prose{max-width:60rem;padding:2rem 1.25rem 4rem}`;
}
const escapeHtml = (t) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function exportHtml() {
  if (renderTimer) render(); // include the last few keystrokes
  const clone = out.cloneNode(true);
  clone.querySelectorAll('[data-line], [data-end]').forEach((e) => {
    e.removeAttribute('data-line');
    e.removeAttribute('data-end');
  });
  clone
    .querySelectorAll('a[href^="/"]:not([href^="//"])')
    .forEach((a) => a.setAttribute('href', location.origin + a.getAttribute('href'))); // links keep working offline
  clone
    .querySelectorAll('img[src^="/"]:not([src^="//"])')
    .forEach((i) => i.setAttribute('src', location.origin + i.getAttribute('src')));
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(nameEl.value || id)}</title><style>${exportCss()}</style></head><body><main class="prose">${clone.innerHTML}</main></body></html>\n`;
}

function download(kind) {
  const base = (nameEl.value.trim() || id).replace(/[\\/:*?"<>|\r\n]+/g, '-').slice(0, 80);
  const [text, type] =
    kind === 'md' ? [editor.value, 'text/markdown;charset=utf-8'] : [exportHtml(), 'text/html;charset=utf-8'];
  const a = el('a', { href: URL.createObjectURL(new Blob([text], { type })), download: `${base}.${kind}` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
menu.querySelectorAll('[data-dl]').forEach((b) =>
  b.addEventListener('click', () => {
    closeMenu();
    download(b.dataset.dl);
  }),
);

// ---- document security: a password for this document (gear menu > Document security) ----
const secDlg = $('#secDlg'),
  secForm = $('#secForm'),
  secPw = $('#secPw'),
  secErr = $('#secErr'),
  secState = $('#secState'),
  secRemove = $('#secRemove');

async function openSecurity() {
  closeMenu();
  if (!doc.canSecurity) {
    // asking first beats filling in a form that then gets refused
    if (!(await askPassword())) return;
    await refreshAccess();
    if (!doc.canSecurity) {
      toast("That password doesn't allow changing security settings.");
      return;
    }
  }
  secPw.value = '';
  secErr.textContent = '';
  secState.textContent = doc.lock
    ? `A password is set. It protects ${doc.lock === 'view' ? 'viewing and editing' : 'editing'}.`
    : 'No password is set: anyone with the link can edit.';
  secPw.placeholder = doc.lock ? 'New password (leave empty to keep)' : 'Password (4 or more characters)';
  secForm.elements.lock.value = doc.lock || 'edit';
  secRemove.hidden = !doc.lock;
  secDlg.showModal();
  secPw.focus();
}

async function submitSecurity(body) {
  secErr.textContent = '';
  const r = await api(`/api/docs/${id}/security`, json('PUT', body));
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    secErr.textContent = d.error || "Couldn't save.";
    return;
  }
  if (d.token) DnAuth.setDoc(id, d.token); // whoever sets the password stays unlocked
  Object.assign(doc, {
    rev: d.rev,
    lock: d.lock,
    canEdit: d.canEdit,
    canSecurity: d.canSecurity,
    canDelete: d.canDelete,
  });
  applyAccess();
  secDlg.close();
  toast(d.lock ? 'Password saved.' : 'Password removed.');
}
secForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const body = { lock: secForm.elements.lock.value };
  if (secPw.value) body.password = secPw.value;
  submitSecurity(body);
});
secPw.addEventListener('input', () => {
  secErr.textContent = '';
});
secRemove.addEventListener('click', () => submitSecurity({ remove: true }));
$('#secCancel').addEventListener('click', () => secDlg.close());
secBtn.addEventListener('click', openSecurity);
lockBtn.addEventListener('click', () => (doc.canEdit ? openSecurity() : unlockEdit()));

// ---- delete (gear menu) ----
const delDlg = $('#delDlg'),
  delErr = $('#delErr');

async function openDelete() {
  closeMenu();
  if (!doc.canDelete) {
    if (!doc.lock && !cfg.hasMaster) {
      toast(
        `Deleting needs a password, and this document has none.${cfg.documentSecurity ? ' Set one under Document security first.' : ''}`,
      );
      return;
    }
    if (!(await askPassword())) return;
    await refreshAccess();
    if (!doc.canDelete) {
      toast("That password doesn't allow deleting this document.");
      return;
    }
  }
  delErr.textContent = '';
  $('#delText').textContent =
    `“${nameEl.value || id}” moves to the trash. It can be restored from the homepage for 30 days.`;
  delDlg.showModal();
}
$('#delForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  delErr.textContent = '';
  const r = await api(`/api/docs/${id}`, { method: 'DELETE' }).catch(() => null);
  if (!r?.ok) {
    delErr.textContent = (await r?.json().catch(() => null))?.error || "Couldn't delete it.";
    return;
  }
  clearTimeout(timer);
  dirty = false;
  doc = null; // nothing left to save, here or in the reading position
  try {
    localStorage.removeItem(posKey());
  } catch {}
  location.replace('/'); // so that Back does not return to a deleted document
});
$('#delCancel').addEventListener('click', () => delDlg.close());
$('#delBtn').addEventListener('click', openDelete);

const savedMode = store.get('dndocs:mode');
setMode(embed ? 'view' : ['edit', 'split', 'view'].includes(savedMode) ? savedMode : 'split');
(async () => {
  try {
    cfg = await (await fetch('/api/config')).json();
  } catch {}
  await load(true);
})();
