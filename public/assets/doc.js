// The page of a document: showing it, the view modes, saving, live updates, and who may do what. Its other
// parts have files of their own: markdown.js, sync.js (split view) and toc.js (chapters) are used from here;
// menu.js, security.js, history.js and images.js use what is defined here.
const embed = new URLSearchParams(location.search).has('embed'); // the only query param there is
document.documentElement.classList.toggle('embed', embed);
let id = location.pathname.replace(/^\/+|\/+$/g, '');
const pageUrl = (frag = '') => `/${id}${embed ? '?embed' : ''}${frag ? `#${frag}` : ''}`;
const nameEl = $('#docName'),
  slugEl = $('#docId'),
  out = $('#docText'),
  notice = $('#noticeBar'),
  noticeText = $('#noticeText'),
  noticeActions = $('#noticeActions'),
  preview = $('#docPane');
const editor = DnDEditor.create({
  parent: $('#editorPane'),
  placeholder: 'Write markdown here',
  onChange: () => {
    renderSoon();
    schedule();
  },
  onImages: (images, pos) => addImages(images, pos),
  onLayout: () => requestAnimationFrame(() => sync.follow()),
});
editor.setReadOnly(true); // until the document has loaded

const md = createMarkdown({ embed });

let doc,
  dirty = false,
  saving = false,
  timer,
  cfg = { documentSecurity: false, defaultMode: 'view' };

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

// ---- storage (reading positions, pinned chapters); never throws ----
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
  remove(k) {
    try {
      localStorage.removeItem(k);
    } catch {}
  },
};
const posKey = () => `dndocs:pos:${id}`;

// ---- the parts of the preview: the text, what links here, and the chapters ----
const linked = el('p', { className: 'linked', hidden: true }); // the documents that link to this one
const pad = el('div');
preview.append(linked, pad);
let renderTimer,
  renderCost = 0;
const sync = createSync({ editor, preview, out, pad, busy: () => !!renderTimer }); // keeps the panes of the split view level
const toc = createToc({ out, preview, pad, store, jump });

function jump(hid) {
  const h = document.getElementById(hid);
  if (!h) return;
  sync.lead('preview');
  h.scrollIntoView({ block: 'start' });
  history.replaceState(history.state, '', pageUrl(hid));
}

// ---- reading position: a #hash wins, otherwise resume where you left off ----
let posTimer,
  moved = false,
  settling = false;
function savePos() {
  if (!doc || !preview.clientHeight) return;
  const cur = toc.current(),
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

function settle() {
  // images load late and shift the layout; re-apply until the reader moves
  settling = true;
  setTimeout(() => {
    settling = false;
  }, 4000);
  out.querySelectorAll('img').forEach((img) => {
    if (!img.complete)
      img.addEventListener(
        'load',
        () => {
          if (settling && !moved) {
            toc.fit();
            restore();
            sync.lead('preview');
          }
        },
        { once: true },
      );
  });
}
['wheel', 'touchstart', 'mousedown', 'keydown'].forEach((ev) =>
  [preview, editor.scroller].forEach((el) =>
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
  toc.spy();
  clearTimeout(posTimer);
  posTimer = setTimeout(savePos, 250);
});
addEventListener('pagehide', savePos);

// ---- rendering, modes, loading ----
function render() {
  clearTimeout(renderTimer);
  renderTimer = null;
  const start = performance.now();
  out.innerHTML = md.render(editor.value);
  colorCode(out);
  toc.update();
  sync.changed();
  renderCost = performance.now() - start;
}
// While typing: at once in a short document. The longer a redraw takes, the longer it waits for a pause.
function renderSoon() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(render, Math.min(600, renderCost * 4));
}

// The mode belongs to this visit: a reload keeps it (history.state), another document or tab starts anew.
function setMode(mode) {
  const line = doc ? sync.line() : 0;
  document.body.className = `mode-${mode}`;
  document
    .querySelectorAll('[data-mode]')
    .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  toc.fit();
  sync.goTo(line);
}
function chooseMode(mode) {
  setMode(mode);
  history.replaceState({ mode }, '');
}
function firstMode() {
  if (embed) return setMode('view');
  if (justCreated.check(id) && cfg.defaultMode === 'view') return chooseMode('split');
  setMode(history.state?.mode || cfg.defaultMode);
}

function show(d) {
  if (renderTimer) render(); // the blocks have to match the text for finding the place again
  const spot = sync.spot();
  doc = d;
  dirty = lost = false;
  refused = null;
  const lineNow = editor.update(d.content);
  nameEl.value = d.name;
  if (document.activeElement !== slugEl) slugEl.value = d.id;
  document.title = d.name || d.id;
  setBanner('unsaved', null);
  render();
  if (spot) sync.backTo({ line: lineNow(spot.line), past: spot.past }); // on the text that was being read, wherever it went
  applyAccess();
}

async function load(first = false) {
  const r = await api(`/api/docs/${id}`),
    d = await r.json().catch(() => null); // the connection can still break halfway
  if (r.status === 404) return missing();
  if (r.status === 401) return lockedScreen();
  if (!r.ok || !d) {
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
    toc.fit();
    restore();
    sync.lead('preview');
    settle();
    if (!embed) showLinked();
  }
}

async function showLinked() {
  const r = await api(`/api/docs/${id}/links`, {}, false);
  const docs = r.ok ? await r.json() : [];
  if (!docs.length) return;
  const links = docs.flatMap((d) => [', ', el('a', { href: `/${d.id}`, textContent: d.name || d.id })]);
  linked.replaceChildren('Linked from ', ...links.slice(1));
  linked.hidden = false;
  toc.fit();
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
    if (r.ok) {
      justCreated.note(id);
      location.reload();
    } else $('.page').append(el('p', { className: 'error', textContent: (await r.json()).error }));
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
  if ((!dirty && !opts.force) || !doc?.canEdit) return;
  saving = true;
  const body = { name: nameEl.value, content: editor.value, rev: doc.rev, ...opts };
  const request = json('PUT', body);
  request.keepalive = !visible() && request.body.length < 20_000; // finish it even if the page goes away; only for small ones
  const r = await api(`/api/docs/${id}`, request, false),
    d = await r.json().catch(() => null);
  saving = unsent = false;
  if (r.status === 409 || r.status === 404) return catchUp(); // changed, moved or deleted elsewhere
  if (r.status === 413) {
    setBanner(
      'unsaved',
      'Not saved: this document is too large (1 MB max). Shorten it, or download a copy from the settings menu.',
    );
    return;
  }
  if (r.status === 401) {
    doc.canEdit = false; // the password changed under us
    applyAccess();
    return;
  }
  if (!r.ok || !d) {
    unsent = true;
    if (!refused) setBanner('unsaved', "Couldn't save yet. Your text is still here, and this page keeps trying.");
    return;
  }
  doc = d;
  refused = null;
  setBanner('unsaved', null);
  setBanner('toast', null);
  document.title = doc.name || doc.id;
  dirty = editor.value !== body.content || nameEl.value !== body.name;
  if (dirty) schedule();
}

const conflict = (text) =>
  setBanner('unsaved', text, [
    { label: 'Load latest', fn: () => load() },
    { label: 'Overwrite with mine', fn: () => save({ force: true }) },
  ]);
const gone = (text) => setBanner('unsaved', text, [{ label: 'Create it again', fn: recreate }]);
async function recreate() {
  // someone deleted the document while it was open here
  const r = await api('/api/docs', json('POST', { id, name: nameEl.value })),
    d = await r.json();
  if (!r.ok) return gone(`${d.error} Your text is still here.`);
  doc = d;
  lost = false;
  applyAccess();
  save({ force: true });
}

// It was deleted here: nothing left to save, or to remember.
function forget() {
  clearTimeout(timer);
  dirty = false;
  doc = null;
  store.remove(posKey());
}

// ---- live updates: while the page is visible it asks every few seconds whether the document changed ----
let unsent = false, // the last save did not get through
  lost = false, // deleted elsewhere
  refused = null, // the revision that could not be merged with what was typed here
  asking = false;

async function catchUp() {
  if (!doc || saving || asking) return;
  if (unsent && dirty && doc.canEdit) return save();
  const before = doc;
  asking = true;
  const r = await api(`/api/docs/${id}?rev=${refused || doc.rev}`, {}, false);
  const d = r.status !== 204 ? await r.json().catch(() => null) : null;
  asking = false;
  if (doc !== before || saving || editor.view.composing) return; // things moved on: next time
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
  history.replaceState(history.state, '', pageUrl(location.hash.slice(1)));
  toast(`This document is now at /${id}.`);
  if (dirty) schedule();
}

const visible = () => document.visibilityState === 'visible';
setInterval(() => visible() && catchUp(), 4000);
// Leaving the page or switching to another app: phones may never let it continue, so save right away.
document.addEventListener('visibilitychange', () => (visible() ? catchUp() : save()));

nameEl.addEventListener('input', schedule);

document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => chooseMode(b.dataset.mode)));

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
  const b = await r.json();
  if (!r.ok) {
    slugEl.value = id;
    toast(b.error);
    return;
  }
  const pos = store.get(posKey()),
    old = id;
  if (b.token) DnAuth.setDoc(b.id, b.token); // the doc password follows the doc to its new address
  id = b.id;
  doc = b;
  slugEl.value = id;
  if (pos) store.set(posKey(), pos);
  history.replaceState(history.state, '', pageUrl(location.hash.slice(1)));
  toast(`Links to /${old} now lead here.`, { label: 'Stop that', fn: stopForwarding });
});
async function stopForwarding() {
  const r = await api(`/api/docs/${id}/forwards`, { method: 'DELETE' });
  toast(r.ok ? 'Old links to this document no longer work.' : (await r.json()).error);
}
window.addEventListener('beforeunload', (e) => {
  if (dirty) e.preventDefault();
});

// ---- access: a locked document is read-only until its password is entered ----
const secBtn = $('#secBtn'),
  lockBtn = $('#lockBtn');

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

// once the other scripts are there
addEventListener('DOMContentLoaded', async () => {
  const r = await api('/api/config', {}, false);
  if (r.ok) cfg = { ...cfg, ...(await r.json()) };
  firstMode();
  await load(true);
});
