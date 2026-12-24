// Comparing two texts line by line: for the edit history, for taking in what somebody else changed,
// and for keeping both when two people edit at the same time.

// Lines of `a` and `b` as [kind, text] with kind ' ', '-' or '+' (longest common subsequence).
export function diffLines(a, b) {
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

// What changed, as places in `a`: `count` lines from line `at` on became `lines`.
function hunks(a, b) {
  const all = [];
  let at = 0,
    open = null;
  for (const [kind, text] of diffLines(a, b)) {
    if (kind === ' ') open = null;
    else if (!open) all.push((open = { at, count: 0, lines: [] }));
    if (kind === '-') open.count++;
    if (kind === '+') open.lines.push(text);
    if (kind !== '+') at++;
  }
  return all;
}

// The same as character positions in `a` (what CodeMirror takes), without the parts of a line that stayed.
export function changes(a, b) {
  const starts = [0];
  for (let i = a.indexOf('\n'); i >= 0; i = a.indexOf('\n', i + 1)) starts.push(i + 1);
  starts.push(a.length + 1); // as if one more line followed
  return hunks(a, b).map(({ at, count, lines }) => {
    const last = at + count === starts.length - 1; // no line break after it, so it takes the one before
    const from = starts[at] - (last && at ? 1 : 0);
    const to = last ? a.length : starts[at + count];
    const insert = !last ? lines.map((l) => `${l}\n`).join('') : (at && lines.length ? '\n' : '') + lines.join('\n');
    const old = a.slice(from, to),
      max = Math.min(old.length, insert.length);
    let head = 0,
      tail = 0;
    while (head < max && old[head] === insert[head]) head++;
    while (tail < max - head && old[old.length - 1 - tail] === insert[insert.length - 1 - tail]) tail++;
    return { from: from + head, to: to - tail, insert: insert.slice(head, insert.length - tail) };
  });
}

// Both changes together, or null when they touch the same lines and a person has to decide.
export function merge(base, mine, theirs) {
  const same = (x) => (y) => x.at === y.at && x.count === y.count && x.lines.join('\n') === y.lines.join('\n');
  const ours = hunks(base, mine);
  const all = [...ours, ...hunks(base, theirs).filter((h) => !ours.some(same(h)))];
  all.sort((x, y) => x.at - y.at || x.count - y.count);
  const old = base.split('\n'),
    merged = [];
  let next = 0; // the first line of `old` that is still to come
  for (const [i, { at, count, lines }] of all.entries()) {
    const twoAdded = i && !count && !all[i - 1].count && all[i - 1].at === at;
    if (at < next || twoAdded) return null;
    merged.push(...old.slice(next, at), ...lines);
    next = at + count;
  }
  return [...merged, ...old.slice(next)].join('\n');
}
