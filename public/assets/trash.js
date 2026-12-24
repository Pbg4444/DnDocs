// The trash (/trash): deleted documents, to restore or delete for good. Only for the master password.
async function render() {
  const r = await DnAuth.api('/api/trash', {}, { prompt: false });
  const locked = r.status === 401,
    b = await r.json();
  if (locked) DnAuth.forgetMaster(); // stale token
  $('#lockbox').hidden = !locked;
  $('#trash').hidden = !r.ok;
  $('#error').textContent = r.ok || locked ? '' : b.error;
  if (r.ok)
    $('#deleted').replaceChildren(
      ...(b.length ? b.map(row) : [el('li', { className: 'empty', textContent: 'The trash is empty.' })]),
    );
}

function row(d) {
  const call = async (path, method) => {
    $('#info').replaceChildren();
    const r = await DnAuth.api(`/api/trash/${d.key}${path}`, { method });
    const b = r.status !== 204 && (await r.json());
    await render();
    if (!r.ok) $('#error').textContent = b.error;
    else if (b) $('#info').replaceChildren('Restored: ', el('a', { href: `/${b.id}`, textContent: `/${b.id}` }));
  };
  const restore = el('button', { textContent: 'Restore', onclick: () => call('/restore', 'POST') });
  const forget = el('button', { textContent: 'Delete for good' });
  forget.onclick = () => {
    forget.textContent = 'Really? This cannot be undone';
    forget.className = 'danger';
    forget.onclick = () => call('', 'DELETE');
    forget.onblur = render; // changed their mind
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
render();
