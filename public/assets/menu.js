// The settings menu (gear), and its downloads.
// Uses the page's state and helpers from doc.js.
const gear = $('#gearBtn'),
  menu = $('#gearMenu'),
  dl = $('#dlItem'),
  dlBtn = dl.querySelector(':scope > button');

const subOpen = (open) => {
  dl.classList.toggle('open', open);
  dlBtn.setAttribute('aria-expanded', String(open));
};
const menuItems = () => [...menu.querySelectorAll('[role=menuitem]')].filter((x) => x.offsetParent); // those showing
function openMenu(withDownload = false) {
  menu.hidden = false;
  gear.setAttribute('aria-expanded', 'true');
  subOpen(withDownload);
  (withDownload ? dl.querySelector('.sub button') : menuItems()[0])?.focus();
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
  const items = menuItems(),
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

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 's') {
    e.preventDefault();
    if (doc) openMenu(true);
  } // autosave has it covered: offer a download instead
});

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

// An uploaded picture as a data: URL, or its full address if it cannot be loaded now.
async function inlined(url) {
  const r = await fetch(url).catch(() => null);
  const blob = r?.ok && (await r.blob().catch(() => null));
  if (!blob) return url;
  return new Promise((done) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result);
    reader.onerror = () => done(url);
    reader.readAsDataURL(blob);
  });
}

async function exportHtml() {
  if (renderTimer) render(); // include the last few keystrokes
  const clone = out.cloneNode(true);
  clone.querySelectorAll('[data-line], [data-end]').forEach((e) => {
    e.removeAttribute('data-line');
    e.removeAttribute('data-end');
  });
  clone
    .querySelectorAll('a[href^="/"]:not([href^="//"])')
    .forEach((a) => a.setAttribute('href', location.origin + a.getAttribute('href'))); // they lead back to this server
  // the pictures go into the file; those from other sites cannot be read, and stay links
  const own = [...clone.querySelectorAll('img')].filter((img) => img.src.startsWith(`${location.origin}/`));
  await Promise.all(own.map(async (img) => img.setAttribute('src', await inlined(img.src))));
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(nameEl.value || id)}</title><style>${exportCss()}</style></head><body><main class="prose">${clone.innerHTML}</main></body></html>\n`;
}

async function download(kind) {
  const base = (nameEl.value.trim() || id).replace(/[\\/:*?"<>|\r\n]+/g, '-').slice(0, 80);
  const [text, type] =
    kind === 'md' ? [editor.value, 'text/markdown;charset=utf-8'] : [await exportHtml(), 'text/html;charset=utf-8'];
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
