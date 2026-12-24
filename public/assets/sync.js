// Split view: both panes stay on the same text, although their fonts, widths and line breaks differ.
// Every rendered block knows its source line, so where it starts is known in both panes. Between two such
// places both move evenly: neither pane stops or jumps while the other one is scrolled.
function createSync({ editor, preview, out, pad, busy }) {
  const source = editor.scroller;
  const between = (x, a, b) => (b > a ? Math.min(1, Math.max(0, (x - a) / (b - a))) : 0);
  const mix = (a, b, part) => a + (b - a) * part;
  const scroll = (pane, top) => {
    if (Math.abs(pane.scrollTop - top) >= 0.5) pane.scrollTo({ top, behavior: 'instant' });
  };

  let starts = null; // where the blocks start in the preview, [{ line, y }]; measured when needed
  function blocks() {
    if (starts) return starts;
    const zero = preview.getBoundingClientRect().top - preview.scrollTop;
    starts = [{ line: 0, y: 0 }];
    for (const block of out.querySelectorAll('[data-line]')) {
      const line = +block.dataset.line,
        y = block.getBoundingClientRect().top - zero,
        last = starts.at(-1);
      if (line > last.line && y > last.y) starts.push({ line, y });
    }
    return starts;
  }
  const previewHeight = () => preview.scrollHeight - pad.offsetHeight; // the pad is not text
  const sourceY = (line) => (line <= 0 ? 0 : line >= editor.lines ? source.scrollHeight : editor.topOf(line));

  // the block that `key` (a line or a y) falls into, and the one after it
  function around(key, value) {
    const all = blocks();
    let lo = 1,
      hi = all.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (all[m][key] <= value) lo = m + 1;
      else hi = m;
    }
    return [all[lo - 1], all[lo] || { line: editor.lines, y: previewHeight() }];
  }

  // What is kept level is the top edge of each pane. Over the last screenful it glides down to the bottom
  // edge, so that both panes reach their end together.
  function level(pane, height) {
    const view = pane.clientHeight,
      max = Math.max(0, height - view),
      glide = Math.min(view, max),
      start = max - glide;
    return {
      y: (top) => top + between(top, start, max) * view,
      top: (y) => (y <= start ? y : start + ((y - start) * glide) / (glide + view)),
    };
  }

  // The pane that is being scrolled leads; what the other one does meanwhile is only following.
  let lead = 'preview',
    until = 0;
  const take = (who) => {
    lead = who;
    until = performance.now() + 400;
  };

  function follow() {
    if (!preview.clientHeight || !source.clientHeight || busy()) return;
    until = performance.now() + 400;
    const left = level(source, source.scrollHeight),
      right = level(preview, previewHeight());
    if (lead === 'editor') {
      const y = left.y(source.scrollTop),
        [a, b] = around('line', editor.lineAt(y));
      scroll(preview, right.top(mix(a.y, b.y, between(y, sourceY(a.line), sourceY(b.line)))));
    } else {
      const y = right.y(preview.scrollTop),
        [a, b] = around('y', y);
      scroll(source, left.top(mix(sourceY(a.line), sourceY(b.line), between(y, a.y, b.y))));
    }
  }

  for (const [who, pane] of [
    ['editor', source],
    ['preview', preview],
  ]) {
    for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown'])
      pane.addEventListener(type, () => take(who), { passive: true });
    const scrolled = () => {
      if (lead !== who && performance.now() < until) return;
      take(who);
      follow();
    };
    pane.addEventListener('scroll', scrolled, { passive: true });
  }

  // the text or its layout changed
  function changed() {
    starts = null;
    follow();
  }
  const watch = new ResizeObserver(changed); // pictures that load, a window or panel that changes size
  watch.observe(out);
  watch.observe(preview);

  return {
    changed,
    follow,
    lead(who) {
      take(who);
      follow();
    },
    // what is at the top of the preview: a block, and how far it is scrolled past
    spot() {
      if (!preview.clientHeight || preview.scrollTop <= 1) return null;
      const [{ line, y }] = around('y', preview.scrollTop);
      return { line, past: preview.scrollTop - y };
    },
    backTo({ line, past }) {
      if (lead === 'editor' && source.clientHeight) return; // the editor kept its place, and the preview follows it
      scroll(preview, around('line', line)[0].y + past);
      follow();
    },
    // the source line at the top of what is being read, to find the place again in another view mode
    line() {
      if (!preview.clientHeight || (lead === 'editor' && source.clientHeight)) return editor.lineAt(source.scrollTop);
      const y = preview.scrollTop,
        [a, b] = around('y', y);
      return mix(a.line, b.line, between(y, a.y, b.y));
    },
    goTo(line) {
      starts = null;
      if (!preview.clientHeight) {
        take('editor');
        editor.scrollToLine(line);
        return;
      }
      const [a, b] = around('line', line);
      scroll(preview, mix(a.y, b.y, between(line, a.line, b.line)));
      take('preview');
      follow();
    },
  };
}
