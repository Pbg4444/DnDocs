// Chapters: heading ids, a rail of pills beside the text, and a Table of Contents panel that pops out of it.
// `pad` is a spacer below the text, so that even the last chapter can scroll to the top.
function createToc({ out, preview, pad, store, jump }) {
  const wide = matchMedia('(min-width: 761px)');
  const toc = $('#tocNav'),
    rail = $('.rail'),
    panel = $('.panel'),
    list = $('.list'),
    pinBtn = $('.pin'),
    pane = preview.parentElement;
  let heads = [],
    tocSig = '',
    lastCur = null;
  let isOpen = false,
    overPanel = false,
    openT,
    closeT,
    pinned = !!store.get('dndocs:toc-pin');

  // the preview was drawn again
  function update() {
    const seen = new Map(); // id -> how many headings wanted it
    heads = [...out.querySelectorAll('h1, h2, h3, h4')];
    for (const h of heads) {
      const base = headingId(h.textContent);
      let n = (seen.get(base) || 0) + 1,
        hid = n > 1 ? `${base}-${n}` : base;
      while (n > 1 && seen.has(hid)) hid = `${base}-${++n}`; // "Part", "Part 2", "Part"
      seen.set(base, n);
      if (hid !== base) seen.set(hid, 1);
      h.id = hid;
    }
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
    fit();
    spy();
  }

  function fit() {
    if (!heads.length || !preview.clientHeight) return;
    const tail = pad.getBoundingClientRect().top - heads[heads.length - 1].getBoundingClientRect().top;
    pad.style.height = `${Math.max(0, preview.clientHeight - tail - 24)}px`;
  }
  window.addEventListener('resize', fit);
  preview.addEventListener('transitionend', fit); // pinning the panel re-wraps the text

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

  return { update, fit, spy, current };
}
