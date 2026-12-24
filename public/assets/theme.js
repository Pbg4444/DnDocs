// Theme: starts from the OS setting (and follows it live) until you press the button,
// which flips light <-> dark and remembers the choice in localStorage.
(() => {
  const KEY = 'dndocs-theme',
    root = document.documentElement;
  const mq = matchMedia('(prefers-color-scheme: dark)');
  const read = () => {
    try {
      const v = localStorage.getItem(KEY);
      return v === 'light' || v === 'dark' ? v : null;
    } catch {
      return null;
    }
  };
  let pref = read(); // null = follow the system
  const theme = () => pref || (mq.matches ? 'dark' : 'light');

  function apply() {
    const cur = theme();
    root.dataset.theme = cur;
    document.querySelectorAll('[data-theme-toggle]').forEach((b) => {
      if (b.querySelector('[data-theme-label]')) return; // a menu item: its text says it
      const t = `Theme: ${cur === 'dark' ? 'Dark' : 'Light'} (click for ${cur === 'dark' ? 'Light' : 'Dark'})`;
      b.title = t;
      b.setAttribute('aria-label', t);
    });
    document.querySelectorAll('[data-theme-label]').forEach((e) => {
      e.textContent = cur === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
    });
  }
  apply();
  mq.addEventListener('change', apply);
  addEventListener('storage', (e) => {
    if (e.key === KEY) {
      pref = read();
      apply();
    }
  });
  addEventListener('DOMContentLoaded', () => {
    apply();
    document.querySelectorAll('[data-theme-toggle]').forEach((b) =>
      b.addEventListener('click', () => {
        pref = theme() === 'dark' ? 'light' : 'dark';
        try {
          localStorage.setItem(KEY, pref);
        } catch {}
        apply();
      }),
    );
  });
})();
