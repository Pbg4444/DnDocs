import express from 'express';
import compression from 'compression';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as store from './lib/store.js';
import * as history from './lib/history.js';
import * as trash from './lib/trash.js';
import * as images from './lib/images.js';
import { DIR } from './lib/files.js';
import { loadConfig } from './lib/config.js';
import { createAuth } from './lib/auth.js';
import { limiter } from './lib/limits.js';
import { search } from './lib/search.js';
import { linksTo } from './lib/links.js';
import { zip } from './lib/export.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
// e.g. FRAME_ANCESTORS="https://mysite.com https://other.com"; unset = any site may embed.
const FRAME_ANCESTORS = process.env.FRAME_ANCESTORS;

let S, limits;
try {
  ({ security: S, limits } = loadConfig());
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
const auth = createAuth({ dataDir: DIR, master: S.master_password });

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY || 'loopback'); // nginx on the same machine
app.use(compression());

// Documents are written by strangers. The renderer already drops raw HTML; if that ever failed, these stop
// foreign scripts from running. Images may come from anywhere.
const CSP = ["default-src 'self'", "style-src 'self' 'unsafe-inline'", 'img-src * data: blob:', "object-src 'none'"];
CSP.push("base-uri 'none'", "form-action 'self'");
if (FRAME_ANCESTORS) CSP.push(`frame-ancestors ${FRAME_ANCESTORS}`);
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': CSP.join('; '),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin', // the address of a document is all it takes to open it: do not tell other sites
  });
  next();
});
app.use(express.json({ limit: '3mb' })); // a 1 MB document (the store's limit) grows when its quotes and newlines are escaped

// Markdown libraries are served straight from node_modules (no bundler, no copies).
app.use('/vendor/markdown-it', express.static(path.join(root, 'node_modules/markdown-it/dist')));
app.use('/vendor/task-lists', express.static(path.join(root, 'node_modules/markdown-it-task-lists/dist')));
app.use('/assets', express.static(path.join(root, 'public/assets')));
app.use(
  '/i',
  express.static(images.FOLDER, {
    index: false,
    redirect: false,
    immutable: true,
    maxAge: '365d',
    setHeaders: (res, file) =>
      res.set({
        'Content-Type': images.TYPES[path.extname(file).slice(1)] || 'application/octet-stream',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      }),
  }),
);

// ---- who may do what ----
// The master password opens everything. A document's own password (when document security is on)
// replaces the global "editing needs a password" rule for that document.
const hasMaster = !!S.master_password;
app.use('/api', (req, res, next) => {
  req.grants = auth.grants(req.get('x-auth'));
  res.set('Cache-Control', 'no-store');
  next();
});
const isMaster = (req) => req.grants.master;
const hasDocPw = (rec) => S.document_specific_security && !!rec.pw;
const docGrant = (req, rec) => hasDocPw(rec) && req.grants.docs[rec.id] === auth.pwVersion(rec.pw);
const can = {
  create: (req) => isMaster(req) || !S.ask_password_for_creating_docs,
  list: (req) => isMaster(req) || !S.ask_password_for_viewing_homepage,
  view: (req, rec) => !(hasDocPw(rec) && rec.lock === 'view') || isMaster(req) || docGrant(req, rec),
  edit: (req, rec) => isMaster(req) || (hasDocPw(rec) ? docGrant(req, rec) : !S.ask_password_for_editing_docs),
  // whoever may edit, except that a document's first password can be reserved for the master password
  security: (req, rec) =>
    can.edit(req, rec) &&
    (isMaster(req) || hasDocPw(rec) || !hasMaster || !S.ask_password_for_editing_document_security),
  delete: (req, rec) =>
    isMaster(req) || docGrant(req, rec) || (!S.ask_password_for_deleting_docs && can.edit(req, rec)),
};
const DENIED = {
  list: 'The document list needs the master password.',
  create: 'A password is needed to create documents.',
  view: 'This document is locked.',
  edit: 'A password is needed to edit.',
  security: 'A password is needed to change security settings.',
  delete: 'A password is needed to delete documents.',
};
// 401 tells the page which password to ask for: the document's own, or the master password
function deny(res, rec, what) {
  const needs = rec && hasDocPw(rec) ? 'doc' : 'master';
  return res.status(401).json({ error: DENIED[what], needs, id: rec?.id, what });
}

function denyDelete(res, rec) {
  if (hasMaster || hasDocPw(rec)) return deny(res, rec, 'delete');
  return res.status(403).json({ error: 'Deleting needs a password, and this document has none.' });
}

const hide = ({ pw, ...rest }) => rest; // never send password hashes out
const pub = (rec, req) => ({
  ...hide(rec),
  lock: hasDocPw(rec) ? rec.lock : null,
  canEdit: can.edit(req, rec),
  canSecurity: can.security(req, rec),
  canDelete: can.delete(req, rec),
});
const newDocs = limiter(limits.new_docs_per_hour);
const newImages = limiter(limits.images_per_hour);
const MB = 1024 * 1024;
const who = (req) => auth.sessionTag(req.get('x-session') || req.ip);

const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (e) {
    if (!(e instanceof store.StoreError)) {
      console.error(e);
      res.status(500).json({ error: 'Server error' });
      return;
    }
    const movedTo = e.status === 404 && req.params.id ? await store.movedTo(req.params.id).catch(() => null) : null;
    res.status(e.status).json({ error: e.message, ...(movedTo && { movedTo }) });
  }
};

app.get('/health', (req, res) => res.send('ok'));

// what the page needs to know up front
app.get('/api/config', (req, res) =>
  res.json({
    documentSecurity: S.document_specific_security,
    imageMb: limits.image_size_mb,
    hasMaster,
    canCreate: can.create(req),
    canList: can.list(req),
    isMaster: isMaster(req),
  }),
);

// trade a password for a signed token (master password, or the password of document `id`)
app.post(
  '/api/auth',
  wrap(async (req, res) => {
    const { password, id } = req.body || {};
    if (typeof password !== 'string' || !password || password.length > 500)
      return res.status(400).json({ error: 'Enter a password.' });
    if (!auth.attempt(req.ip))
      return res.status(429).json({ error: 'Too many wrong passwords. Try again in a few minutes.' });
    const right = (answer) => {
      auth.wasRight(req.ip);
      res.json(answer);
    };
    if (auth.isMasterPassword(password)) return right({ kind: 'master', token: auth.masterToken() });
    if (id && S.document_specific_security) {
      // also the password of a deleted document, to restore it
      const live = await store.get(String(id)).catch(() => null);
      const gone = (await trash.list()).filter((d) => d.id === id).slice(0, 3);
      for (const rec of [live, ...gone])
        if (rec?.pw && (await auth.check(password, rec.pw)))
          return right({ kind: 'doc', id: rec.id, token: auth.docToken(rec.id, rec.pw) });
    }
    res.status(403).json({ error: 'Wrong password.' });
  }),
);

// Documents locked for viewing are left out, unless it is the master password that asks.
const listed = async (req) => {
  const docs = (await store.all()).map((d) => (S.document_specific_security ? d : { ...d, lock: null }));
  return docs.filter((d) => d.lock !== 'view' || isMaster(req));
};
app.get(
  '/api/docs', // ?q=words to search for
  wrap(async (req, res) => {
    if (!can.list(req)) return deny(res, null, 'list');
    const docs = await listed(req);
    const found = req.query.q ? search(docs, req.query.q) : docs;
    res.json(found.map(({ id, name, updated, lock, snippet }) => ({ id, name, updated, lock, snippet })));
  }),
);

// everything the list shows, without passwords and histories
const exports = limiter(20);
app.get(
  '/api/export',
  wrap(async (req, res) => {
    if (!can.list(req)) return deny(res, null, 'list');
    if (!isMaster(req) && !exports.take(req.ip))
      return res.status(429).json({ error: 'Too many downloads from here. Try again in an hour.' });
    const file = await zip(await listed(req));
    file.on('error', (e) => res.destroy(e));
    res.attachment(`dndocs-${new Date().toISOString().slice(0, 10)}.zip`);
    file.outputStream.pipe(res);
  }),
);

app.post(
  '/api/docs',
  wrap(async (req, res) => {
    if (!can.create(req)) return deny(res, null, 'create');
    const counts = !isMaster(req);
    if (counts && !newDocs.take(req.ip))
      return res.status(429).json({ error: 'Too many new documents from here. Try again in an hour.' });
    const doc = await store.create(req.body || {}).catch((e) => {
      if (counts) newDocs.giveBack(req.ip); // only the ones that were made count
      throw e;
    });
    res.status(201).json(pub(doc, req));
  }),
);

// ?rev=<the revision I have>: nothing is sent when that is still the latest (open pages ask every few seconds)
app.get(
  '/api/docs/:id',
  wrap(async (req, res) => {
    const rec = await store.get(req.params.id);
    if (!can.view(req, rec)) return deny(res, rec, 'view');
    if (req.query.rev === rec.rev) return res.status(204).end();
    res.json(pub(rec, req));
  }),
);

app.put(
  '/api/docs/:id',
  wrap(async (req, res) => {
    const rec = await store.get(req.params.id);
    if (!can.edit(req, rec)) return deny(res, rec, 'edit');
    res.json(pub(await store.save(rec.id, req.body || {}, who(req)), req));
  }),
);

app.delete(
  '/api/docs/:id',
  wrap(async (req, res) => {
    const rec = await store.get(req.params.id);
    if (!can.delete(req, rec)) return denyDelete(res, rec);
    await store.remove(rec.id);
    res.status(204).end();
  }),
);

// ---- trash: whoever sees the list sees what was deleted from it, whoever may delete may restore ----
app.get(
  '/api/trash',
  wrap(async (req, res) => {
    if (!can.list(req)) return deny(res, null, 'list');
    const docs = (await trash.list()).filter((d) => can.view(req, d));
    res.json(docs.map(({ key, id, name, deleted }) => ({ key, id, name, deleted })));
  }),
);

app.post(
  '/api/trash/:key/restore',
  wrap(async (req, res) => {
    const rec = await store.deleted(req.params.key);
    if (!can.delete(req, rec)) return denyDelete(res, rec);
    const back = await store.undelete(rec.key);
    res.json({ id: back.id, ...(docGrant(req, rec) && { token: auth.docToken(back.id, rec.pw) }) });
  }),
);

app.delete(
  '/api/trash/:key',
  wrap(async (req, res) => {
    const rec = await store.deleted(req.params.key);
    if (!can.delete(req, rec)) return denyDelete(res, rec);
    await store.purge(rec.key);
    res.status(204).end();
  }),
);

// The documents that link to this one, also by an id it had before: only those the list would show.
app.get(
  '/api/docs/:id/links',
  wrap(async (req, res) => {
    const rec = await store.get(req.params.id);
    if (!can.view(req, rec)) return deny(res, rec, 'view');
    if (!can.list(req)) return res.json([]);
    const from = linksTo(await listed(req), [rec.id, ...(await store.oldIds(rec.id))], req.get('host'));
    res.json(from.map(({ id, name }) => ({ id, name })));
  }),
);

// The history also holds text that was removed since, so it is for those who may edit.
app.get(
  '/api/docs/:id/history',
  wrap(async (req, res) => {
    const rec = await store.get(req.params.id);
    if (!can.edit(req, rec)) return deny(res, rec, 'edit');
    const me = who(req);
    res.json(
      (await history.list(rec.id))
        .reverse()
        .map((v) => ({ start: v.start, end: v.end, who: v.who, mine: v.who === me })),
    );
  }),
);

app.get(
  '/api/docs/:id/history/:start',
  wrap(async (req, res) => {
    const rec = await store.get(req.params.id);
    if (!can.edit(req, rec)) return deny(res, rec, 'edit');
    res.json(await store.version(rec.id, req.params.start));
  }),
);

app.post(
  '/api/docs/:id/history/:start/restore',
  wrap(async (req, res) => {
    const rec = await store.get(req.params.id);
    if (!can.edit(req, rec)) return deny(res, rec, 'edit');
    res.json(pub(await store.restore(rec.id, req.params.start, who(req)), req));
  }),
);

// the body is the picture itself
const readImage = express.raw({ type: () => true, limit: limits.image_size_mb * MB });
app.post(
  '/api/docs/:id/images',
  wrap(async (req, res) => {
    const rec = await store.get(req.params.id);
    const refuse = (status, error) => res.status(status).json({ error });
    if (!limits.image_size_mb) return refuse(403, 'Adding images is turned off on this server.');
    if (!can.edit(req, rec)) return deny(res, rec, 'edit');
    const counts = !isMaster(req);
    if (counts && !newImages.take(req.ip)) return refuse(429, 'Too many images from here. Try again in an hour.');
    const failed = (status, error) => {
      if (counts) newImages.giveBack(req.ip); // only the ones that were kept count
      refuse(status, error);
    };
    const err = await new Promise((done) => readImage(req, res, done));
    if (err?.type === 'entity.too.large') return failed(413, `Image too large (${limits.image_size_mb} MB max).`);
    const type = !err && Buffer.isBuffer(req.body) && images.typeOf(req.body);
    if (!type) return failed(400, 'Only PNG, JPEG, GIF, WebP and AVIF images can be added.');
    if (limits.images_total_mb && (await images.space()) + req.body.length > limits.images_total_mb * MB)
      return failed(507, 'There is no space left for images on this server.');
    res.status(201).json({ url: `/i/${await images.add(req.body, type)}` });
  }),
);

app.post(
  '/api/docs/:id/rename',
  wrap(async (req, res) => {
    const rec = await store.get(req.params.id);
    if (!can.edit(req, rec)) return deny(res, rec, 'edit');
    const next = await store.rename(rec.id, (req.body || {}).id);
    // tokens are bound to the id: judge the caller by the old one, then hand out a token for the new one
    const out = { ...pub({ ...next, id: rec.id }, req), id: next.id };
    if (docGrant(req, rec)) out.token = auth.docToken(next.id, rec.pw);
    res.json(out);
  }),
);

// stop sending visitors of its old addresses to this document
app.delete(
  '/api/docs/:id/forwards',
  wrap(async (req, res) => {
    const rec = await store.get(req.params.id);
    if (!can.edit(req, rec)) return deny(res, rec, 'edit');
    await store.stopForwards(rec.id);
    res.status(204).end();
  }),
);

// body: { password?, lock?: 'edit' | 'view', remove?: true }
app.put(
  '/api/docs/:id/security',
  wrap(async (req, res) => {
    if (!S.document_specific_security)
      return res.status(403).json({ error: 'Document security is turned off on this server.' });
    const rec = await store.get(req.params.id);
    if (!can.security(req, rec)) return deny(res, rec, 'security');
    const { password, lock, remove } = req.body || {};
    let pw = rec.pw,
      mode = rec.lock || 'edit';
    if (remove) pw = null;
    else {
      if (lock !== undefined) {
        if (lock !== 'edit' && lock !== 'view')
          return res.status(400).json({ error: 'Protect must be "edit" or "view".' });
        mode = lock;
      }
      if (password !== undefined && password !== '') {
        if (typeof password !== 'string' || password.length < 4 || password.length > 200)
          return res.status(400).json({ error: 'The password must be 4 to 200 characters.' });
        pw = await auth.hash(password);
      }
      if (!pw) return res.status(400).json({ error: 'Enter a password (at least 4 characters).' });
    }
    const next = await store.setSecurity(rec.id, { pw, lock: mode });
    // whoever just changed it has proven they may, and stays signed in with the new password
    if (next.pw) req.grants.docs[next.id] = auth.pwVersion(next.pw);
    const out = pub(next, req);
    if (next.pw) out.token = auth.docToken(next.id, next.pw);
    res.json(out);
  }),
);

app.get('/', (req, res) => res.sendFile(path.join(root, 'public/home.html')));
// /<id> is always the editor shell; it asks the API whether the doc exists and what you may do
app.get(
  '/:id',
  wrap(async (req, res) => {
    const id = req.params.id.toLowerCase();
    if (!store.validId(id)) return res.status(404).send('Not found');
    const now = (await store.movedTo(id)) || id;
    if (now !== req.params.id) return res.redirect(`/${now}${req.url.slice(req.path.length)}`);
    res.sendFile(path.join(root, 'public/doc.html'));
  }),
);

app.use((err, req, res, _next) => {
  // express recognises error handlers by their four arguments
  const tooBig = err.type === 'entity.too.large';
  res.status(tooBig ? 413 : err.status || 500).json({ error: tooBig ? store.TOO_LARGE : 'Bad request.' });
});

const server = app.listen(PORT, () => console.log(`DnDocs on http://localhost:${server.address().port}`));

const tidy = () => store.tidy().catch(console.error);
tidy();
setInterval(tidy, 12 * 60 * 60e3).unref();

// Finish the requests that are under way (a save, for example) before stopping.
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => {
    server.close(() => process.exit());
    server.closeIdleConnections?.();
    setTimeout(() => process.exit(), 5000).unref();
  });
