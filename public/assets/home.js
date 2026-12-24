// Homepage: the Create form, and the document list below it. The list is open to everyone unless a
// master password is set: then a lock icon stands in for it until the master password is entered.
let cfg = { hasMaster: false, askHomepage: false };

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
    ),
  );
}

async function render() {
  let docs = null;
  if (cfg.askHomepage || !cfg.hasMaster || DnAuth.hasMaster()) {
    // otherwise it is known to be locked
    const r = await DnAuth.api('/api/docs', {}, { prompt: cfg.askHomepage });
    if (r.ok) docs = await r.json();
    else DnAuth.forgetMaster(); // stale token
  }
  const locked = cfg.askHomepage && !docs; // the whole page, not just the list
  $('#locked').hidden = !locked;
  $('#home').hidden = locked;
  $('#relock').hidden = !docs || !cfg.hasMaster;
  $('#lockbox').hidden = !!docs || !cfg.hasMaster;
  $('#docs').hidden = !docs;
  $('#docs').replaceChildren(
    ...(docs?.length ? docs.map(row) : [el('li', { className: 'empty', textContent: 'No documents yet.' })]),
  );
}

document.querySelectorAll('[data-unlock]').forEach((b) =>
  b.addEventListener('click', async () => {
    if (await DnAuth.unlock()) render();
  }),
);
$('#relock').addEventListener('click', () => {
  DnAuth.forgetMaster();
  render();
});

(async () => {
  try {
    cfg = await (await fetch('/api/config')).json();
  } catch {}
  render();
})();
