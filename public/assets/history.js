// Edit history (gear menu): versions grouped by session and time, what each one changed, and Restore.
// Uses the page's state and helpers from doc.js.
const histDlg = $('#histDlg'),
  histList = $('#histList'),
  histDiff = $('#histDiff'),
  histInfo = $('#histInfo'),
  histRestore = $('#histRestore');
let versions = [],
  picked = null;

const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const day = (ms) =>
  new Date(ms).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
function span({ start, end }) {
  if (day(start) !== day(end)) return `${time(start)} – ${day(end)}, ${time(end)}`;
  return time(start) === time(end) ? time(start) : `${time(start)} – ${time(end)}`;
}
const author = (v) => (v.mine ? 'This session' : v.who ? `Session ${v.who.slice(0, 4)}` : 'Outside the editor');

// Lines of `a` and `b` as [kind, text] with kind ' ', '-' or '+' (longest common subsequence).
function diffLines(a, b) {
  a = a.split('\n');
  b = b.split('\n');
  let head = 0,
    tail = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail),
    y = b.slice(head, b.length - tail),
    w = y.length + 1;
  let mid = [];
  if (x.length * y.length > 4e6)
    mid = [...x.map((t) => ['-', t]), ...y.map((t) => ['+', t])]; // too big to align: old, then new
  else {
    const len = new Uint32Array((x.length + 1) * w); // len[i * w + j]: common lines from x[i] and y[j] on
    for (let i = x.length - 1; i >= 0; i--)
      for (let j = y.length - 1; j >= 0; j--)
        len[i * w + j] =
          x[i] === y[j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
    let i = 0,
      j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) {
        mid.push([' ', x[i]]);
        i++;
        j++;
      } else if (i < x.length && (j === y.length || len[(i + 1) * w + j] >= len[i * w + j + 1]))
        mid.push(['-', x[i++]]);
      else mid.push(['+', y[j++]]);
    }
  }
  const keep = (t) => [' ', t];
  return [...a.slice(0, head).map(keep), ...mid, ...a.slice(a.length - tail).map(keep)];
}

function renderDiff(before, after) {
  const lines =
    before.content === after.content
      ? []
      : before.content
        ? diffLines(before.content, after.content)
        : after.content.split('\n').map((t) => ['+', t]);
  const near = new Set(); // changed lines, and three around them
  lines.forEach(([kind], i) => {
    if (kind !== ' ') for (let k = i - 3; k <= i + 3; k++) near.add(k);
  });
  const rows = [],
    row = (cls, text) => rows.push(el('div', { className: cls, textContent: text }));
  if (before.name !== after.name)
    row('skip', before.name ? `Name: ${before.name} → ${after.name}` : `Name: ${after.name}`);
  let skipped = 0;
  const flush = () => {
    if (skipped) row('skip', `${skipped} unchanged line${skipped > 1 ? 's' : ''}`);
    skipped = 0;
  };
  for (const [i, [kind, text]] of lines.entries()) {
    if (!near.has(i)) {
      skipped++;
      continue;
    }
    flush();
    if (rows.length >= 3000) {
      row('skip', 'Too many changes to show them all.');
      skipped = 0;
      break;
    }
    row(kind === '+' ? 'add' : kind === '-' ? 'del' : '', `${kind} ${text}`);
  }
  flush();
  if (!rows.length) row('skip', 'No changes to the text.');
  histDiff.replaceChildren(...rows);
  histDiff.scrollTop = 0;
}

const fetched = new Map(); // versions already loaded while the dialog is open
async function version(v) {
  if (!v) return { name: '', content: '' }; // before the first version
  if (!fetched.has(v.start)) {
    const r = await api(`/api/docs/${id}/history/${v.start}`);
    if (!r.ok) throw new Error((await r.json()).error);
    fetched.set(v.start, await r.json());
  }
  return fetched.get(v.start);
}

async function pick(i) {
  const v = (picked = versions[i]);
  histList.querySelectorAll('button').forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
  histRestore.disabled = true;
  histInfo.textContent = '';
  try {
    const [after, before] = await Promise.all([version(v), version(versions[i + 1])]);
    if (picked !== v) return; // another one was picked meanwhile
    renderDiff(before, after);
    histRestore.disabled = i === 0 && after.content === editor.value && after.name === nameEl.value; // already what the page shows
  } catch (e) {
    if (picked === v) {
      histDiff.replaceChildren();
      histInfo.textContent = e.message;
    }
  }
}

async function openHistory() {
  closeMenu();
  if (!doc.canEdit) {
    await unlockEdit();
    if (!doc.canEdit) return;
  }
  await save(); // so the list includes what was just typed
  const r = await api(`/api/docs/${id}/history`).catch(() => null);
  if (!r?.ok) {
    toast("Couldn't load the history.");
    return;
  }
  versions = await r.json();
  fetched.clear();
  picked = null;
  histDiff.replaceChildren();
  histInfo.textContent = '';
  histRestore.disabled = true;
  let last = null;
  histList.replaceChildren(
    ...versions.flatMap((v, i) => {
      const b = el(
        'button',
        { type: 'button', onclick: () => pick(i) },
        el('span', { textContent: span(v) }),
        el('small', { textContent: author(v) }),
      );
      const heading = day(v.start) === last ? [] : [el('h3', { textContent: (last = day(v.start)) })];
      return [...heading, b];
    }),
  );
  if (!versions.length)
    histDiff.append(
      el('div', { className: 'skip', textContent: 'No edits recorded yet: the history starts with the next one.' }),
    );
  histDlg.showModal();
  if (versions.length) pick(0);
}

histRestore.addEventListener('click', async () => {
  if (dirty) {
    histInfo.textContent = 'Your latest text is not saved yet, and restoring would lose it.';
    return;
  }
  histRestore.disabled = true;
  const r = await api(`/api/docs/${id}/history/${picked.start}/restore`, { method: 'POST' }).catch(() => null);
  const d = await r?.json().catch(() => null);
  if (!r?.ok || !d) {
    histInfo.textContent = d?.error || "Couldn't restore it.";
    histRestore.disabled = false;
    return;
  }
  histDlg.close();
  show(d);
  toast('Restored. The text it replaced is still in the history.');
});
$('#histClose').addEventListener('click', () => histDlg.close());
$('#histBtn').addEventListener('click', openHistory);
