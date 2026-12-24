// Homepage: the Create form, and the document list below it. Either can need the master password; a
// lock icon then stands in for it. When both do, one lock stands in for both.
$('#id').addEventListener('input', (e) => {
  e.target.value = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-');
});
$('#create').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#create button'),
    err = $('#error');
  err.textContent = '';
  btn.disabled = true;
  let b;
  try {
    const r = await DnAuth.api(
      '/api/docs',
      json('POST', { name: $('#name').value.trim() || 'Untitled', id: $('#id').value }),
    );
    b = await r.json();
    if (r.ok) {
      $('#create').reset();
      location.href = `/${b.id}`;
      return;
    } // the button stays off until the page is gone
  } catch {}
  err.textContent = b?.error || "Couldn't create the document. Please try again.";
  btn.disabled = false;
});
// Back can bring this page back exactly as it was left: with the button still off, and an old list
addEventListener('pageshow', (e) => {
  $('#create button').disabled = false;
  if (e.persisted) render();
});

function row(d) {
  const lock = el('span', { className: 'lk' });
  if (d.lock) {
    lock.append($('#lockbox svg').cloneNode(true));
    lock.title = d.lock === 'view' ? 'Password to view and edit' : 'Password to edit';
  }
  return el(
    'li',
    {},
    el(
      'a',
      { href: `/${d.id}` },
      el('span', { className: 't', textContent: d.name || d.id }),
      lock,
      el('span', { className: 'i', textContent: `/${d.id}` }),
      el('span', { className: 'd', textContent: new Date(d.updated).toLocaleDateString() }),
      ...(d.snippet ? [el('span', { className: 'snippet' }, ...marked(d.snippet))] : []),
    ),
  );
}

// ---- search ----
const searchEl = $('#search');
let searchTimer,
  asked = 0;
const query = () => searchEl.value.trim();

// the words that were searched for stand out
function marked(text) {
  const words = query()
    .split(/\s+/)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const parts = text.split(new RegExp(`(${words.join('|')})`, 'gi'));
  return parts.map((part, i) => (i % 2 ? el('mark', { textContent: part }) : part));
}

async function renderList() {
  const mine = ++asked; // a slow answer must not replace a later one
  const q = query();
  const r = await DnAuth.api(`/api/docs${q ? `?q=${encodeURIComponent(q)}` : ''}`, {}, { prompt: false }).catch(
    () => null,
  );
  const docs = r?.ok ? await r.json() : null;
  if (mine !== asked) return;
  if (!q) searchEl.hidden = $('#dlAll').hidden = !docs?.length;
  const nothing = !docs ? "Couldn't load the documents." : q ? 'Nothing found.' : 'No documents yet.';
  $('#docs').replaceChildren(
    ...(docs?.length ? docs.map(row) : [el('li', { className: 'empty', textContent: nothing })]),
  );
}
searchEl.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderList, query() ? 200 : 0);
});

async function render() {
  const cfg = await (await DnAuth.api('/api/config')).json(); // what this browser may do, given its saved password
  if (!cfg.isMaster) DnAuth.forgetMaster(); // stale token
  if (!cfg.canList) searchEl.hidden = $('#dlAll').hidden = true;
  if (cfg.canList) await renderList();

  $('#create').hidden = $('#error').hidden = !cfg.canCreate;
  $('#docs').hidden = !cfg.canList;
  $('#listbar').hidden = !cfg.canCreate && !cfg.canList;
  $('#relock').hidden = !cfg.isMaster;

  const lockbox = $('#lockbox');
  lockbox.hidden = cfg.canCreate && cfg.canList;
  $('#lockText').textContent = cfg.canList ? 'Creating documents is locked' : 'Documents are locked';
  (cfg.canCreate ? $('#docs') : $('#create')).before(lockbox); // in the place of what it locks

  $('#home').hidden = false;
  if (cfg.canList) await renderTrash();
  else $('#trash').hidden = true;
}

// ---- download everything ----
$('#dlAll').addEventListener('click', async ({ target: btn }) => {
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Preparing…';
  try {
    const r = await DnAuth.api('/api/export');
    if (!r.ok) throw new Error((await r.json()).error);
    const name = r.headers.get('content-disposition').match(/filename="(.+)"/)[1];
    const a = el('a', { href: URL.createObjectURL(await r.blob()), download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    btn.textContent = label;
  } catch {
    btn.textContent = "Couldn't download. Try again";
  }
  btn.disabled = false;
});

// ---- recently deleted ----
async function renderTrash() {
  const r = await DnAuth.api('/api/trash', {}, { prompt: false });
  const docs = r.ok ? await r.json() : [];
  $('#trash').hidden = !docs.length;
  $('#trashError').textContent = '';
  $('#deleted').replaceChildren(...docs.map(deletedRow));
}

function deletedRow(d) {
  const call = async (path, init) => {
    const r = await DnAuth.api(`/api/trash/${d.key}${path}`, init, { docId: d.id }).catch(() => null);
    if (!r?.ok) {
      const b = await r?.json().catch(() => null);
      $('#trashError').textContent = b?.error || "That didn't work. Please try again.";
      return;
    }
    const b = r.status === 204 ? {} : await r.json();
    if (b.token) DnAuth.setDoc(b.id, b.token);
    render();
  };
  const restore = el('button', { textContent: 'Restore', onclick: () => call('/restore', { method: 'POST' }) });
  const forget = el('button', { textContent: 'Delete for good' });
  forget.onclick = () => {
    forget.textContent = 'Really? This cannot be undone';
    forget.className = 'danger';
    forget.onclick = () => call('', { method: 'DELETE' });
    forget.onblur = renderTrash; // changed their mind
  };
  return el(
    'li',
    { className: 'gone' },
    el('span', { className: 't', textContent: d.name || d.id }),
    el('span', { className: 'i', textContent: `/${d.id}` }),
    el('span', { className: 'd', textContent: new Date(d.deleted).toLocaleDateString() }),
    el('span', { className: 'btns' }, restore, forget),
  );
}

$('#unlock').addEventListener('click', async () => {
  if (await DnAuth.unlock()) render();
});
$('#relock').addEventListener('click', () => {
  DnAuth.forgetMaster();
  render();
});

render();
