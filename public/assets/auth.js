// Client side of the password feature: tokens kept in localStorage, one shared password dialog,
// and api() which sends the tokens and asks for a password when the server answers 401.
(() => {
  const KEY = 'dndocs:auth';
  let tokens = { master: null, docs: {} };
  try {
    const v = JSON.parse(localStorage.getItem(KEY));
    if (v && typeof v === 'object') tokens = { master: v.master || null, docs: v.docs || {} };
  } catch {}
  const persist = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(tokens));
    } catch {}
  };
  const header = (docId) => [tokens.master, docId && tokens.docs[docId]].filter(Boolean).join(',');
  const send = (path, init = {}, docId) => {
    const headers = new Headers(init.headers || {});
    const h = header(docId);
    if (h) headers.set('x-auth', h);
    return fetch(path, { ...init, headers });
  };

  let dlg,
    pending = null;
  function build() {
    dlg = el('dialog', { className: 'dlg' });
    dlg.innerHTML =
      '<form><h2>Password required</h2><p class="muted"></p><input type="password" autocomplete="current-password" aria-label="Password" required><p class="error" role="alert"></p><div class="actions"><span class="grow"></span><button type="button" class="cancel">Cancel</button><button type="submit" class="primary">Unlock</button></div></form>';
    document.body.append(dlg);
  }

  // needs: 'master' | 'doc' (which password to ask for); resolves true once a token is stored
  function unlock({ needs = 'master', id } = {}) {
    if (pending) return pending; // several requests failing at once share one dialog
    if (!dlg || !dlg.isConnected) build(); // a screen swap may have removed it from the page
    const form = dlg.querySelector('form'),
      input = form.querySelector('input'),
      err = form.querySelector('.error');
    dlg.querySelector('p.muted').textContent =
      needs === 'doc' ? "Enter this document's password (or the master password)." : 'Enter the master password.';
    input.value = '';
    err.textContent = '';
    pending = new Promise((resolve) => {
      let done = false;
      const finish = (v) => {
        if (done) return;
        done = true;
        form.onsubmit = null;
        dlg.oncancel = null;
        dlg.close();
        resolve(v);
      };
      dlg.querySelector('.cancel').onclick = () => finish(false);
      dlg.oncancel = (e) => {
        e.preventDefault();
        finish(false);
      };
      form.onsubmit = async (e) => {
        e.preventDefault();
        err.textContent = '';
        const r = await fetch('/api/auth', json('POST', { password: input.value, id }));
        const b = await r.json().catch(() => ({}));
        if (!r.ok) {
          err.textContent = b.error || 'Wrong password.';
          input.select();
          return;
        }
        if (b.kind === 'master') tokens.master = b.token;
        else tokens.docs[b.id] = b.token;
        persist();
        finish(true);
      };
      dlg.showModal();
      input.focus();
    }).finally(() => {
      pending = null;
    });
    return pending;
  }

  async function api(path, init = {}, { docId, prompt = true } = {}) {
    let r = await send(path, init, docId);
    if (r.status === 401 && prompt) {
      const info = await r
        .clone()
        .json()
        .catch(() => ({}));
      if (await unlock({ needs: info.needs, id: info.id || docId })) r = await send(path, init, docId);
    }
    return r;
  }

  window.DnAuth = {
    api,
    unlock,
    hasMaster: () => !!tokens.master,
    forgetMaster() {
      tokens.master = null;
      persist();
    },
    setDoc(docId, token) {
      tokens.docs[docId] = token;
      persist();
    },
  };
})();
