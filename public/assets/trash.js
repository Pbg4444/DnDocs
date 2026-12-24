// The trash (/trash): deleted documents, to restore or delete for good. Only for the master password.
async function render() {
  const r = await DnAuth.api('/api/trash', {}, { prompt: false }).catch(() => null);
  if (r?.status === 401) DnAuth.forgetMaster(); // stale token
  const docs = r?.ok ? await r.json() : null;
  $('#lockbox').hidden = r?.status !== 401;
  $('#trash').hidden = r?.status === 401;
  $('#error').textContent = !r || (!r.ok && r.status !== 401) ? "Couldn't load the trash. Please try again." : '';
  $('#deleted').replaceChildren(
    ...(docs?.length
      ? docs.map(row)
      : [el('li', { className: 'empty', textContent: docs ? 'The trash is empty.' : '' })]),
  );
}

function row(d) {
  const call = async (path, method) => {
    $('#info').replaceChildren();
    const r = await DnAuth.api(`/api/trash/${d.key}${path}`, { method }).catch(() => null);
    const b = r && r.status !== 204 ? await r.json().catch(() => null) : null;
    await render();
    if (!r?.ok) $('#error').textContent = b?.error || "That didn't work. Please try again.";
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
