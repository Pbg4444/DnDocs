// Starts the real server on a free port with a temporary data folder, and talks to its API.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { parse } from 'yaml';
import { loadConfig } from '../lib/config.js';

const root = path.resolve(import.meta.dirname, '..');

function launch(t, security, limits, env, documents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dndocs-test-'));
  fs.writeFileSync(path.join(dir, 'config.yaml'), JSON.stringify({ security, limits, documents }));
  const data = path.join(dir, 'data');
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, PORT: '0', DATA_DIR: data, CONFIG: path.join(dir, 'config.yaml'), ...env },
  });
  const exited = new Promise((resolve) => child.on('exit', resolve));
  t.after(async () => {
    child.kill();
    await exited;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  let stderr = '';
  child.stderr.on('data', (d) => {
    stderr += d;
  });
  return { child, data, exited, stderr: () => stderr };
}

// Most tests give documents a password without the master password, which is not the default.
const RELAXED = { master_password: 'master', ask_password_for_editing_document_security: false };

async function serve(t, security, limits, env) {
  const { child, data, exited, stderr } = launch(t, { ...RELAXED, ...security }, limits, env);
  const base = await Promise.race([
    new Promise((resolve) =>
      child.stdout.on('data', (d) => {
        const m = String(d).match(/http:\S+/);
        if (m) resolve(m[0]);
      }),
    ),
    exited.then(() => {
      throw new Error(`server stopped: ${stderr()}`);
    }),
  ]);
  // call('PUT', '/x', body, { token, session }) -> { status, body, text }
  const call = async (method, url, body, { token = '', session = 'me' } = {}) => {
    const r = await fetch(base + url, {
      method,
      redirect: 'manual',
      headers: { 'content-type': 'application/json', 'x-auth': token, 'x-session': session },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {}
    return { status: r.status, body: parsed, text, location: r.headers.get('location') };
  };
  const status = async (...args) => (await call(...args)).status;
  const token = async (password, id) => (await call('POST', '/api/auth', { password, id })).body.token;
  return { call, status, token, data, base };
}

test('create, read, save, rename', async (t) => {
  const { call, status } = await serve(t);
  const made = await call('POST', '/api/docs', { id: ' My-Doc ', name: ' Name ' });
  assert.equal(made.status, 201);
  assert.deepEqual([made.body.id, made.body.name, made.body.content, made.body.canEdit], ['my-doc', 'Name', '', true]);
  assert.match((await call('POST', '/api/docs', {})).body.id, /^[a-z0-9]{8}$/);
  assert.equal(await status('POST', '/api/docs', { id: 'my-doc' }), 409);
  assert.match((await call('POST', '/api/docs', { id: 'trash' })).body.error, /reserved/);
  for (const id of ['api', 'trash', '-x', 'a', 'a_b', 'x'.repeat(65)])
    assert.equal(await status('POST', '/api/docs', { id }), 400, id);

  const saved = await call('PUT', '/api/docs/my-doc', { content: '---\nname: x\n---\nbody', rev: made.body.rev });
  assert.equal(saved.body.content, '---\nname: x\n---\nbody');
  assert.equal(await status('POST', '/api/docs/my-doc/rename', { id: 'other' }), 200);
  assert.equal(await status('GET', '/api/docs/my-doc'), 404);
  assert.equal((await call('GET', '/api/docs/other')).body.name, 'Name');
});

test('pages', async (t) => {
  const { call } = await serve(t);
  for (const url of ['/', '/trash', '/any-doc', '/assets/doc.js', '/vendor/markdown-it/markdown-it.min.js'])
    assert.equal((await call('GET', url)).status, 200, url);
  assert.equal((await call('GET', '/Any-Doc?embed')).location, '/any-doc?embed');
  assert.equal((await call('GET', '/bad_id')).status, 404);
});

test('a save on top of a newer one is refused, without leaking the password hash', async (t) => {
  const { call } = await serve(t);
  await call('POST', '/api/docs', { id: 'doc' });
  const { token } = (await call('PUT', '/api/docs/doc/security', { password: 'secret', lock: 'edit' })).body;
  const stale = await call('PUT', '/api/docs/doc', { content: 'x', rev: '0' }, { token });
  assert.equal(stale.status, 409);
  assert.doesNotMatch(stale.text, /scrypt/);
  assert.equal((await call('PUT', '/api/docs/doc', { content: 'x', force: true }, { token })).status, 200);
  for (const url of ['/api/docs', '/api/docs/doc', '/api/docs/doc/history'])
    assert.doesNotMatch((await call('GET', url, undefined, { token })).text, /scrypt/);
});

test('documents up to 1 MB can be saved, whatever is in them', async (t) => {
  const { call } = await serve(t);
  await call('POST', '/api/docs', { id: 'big' });
  const line = '"quoted"\n',
    full = line.repeat(Math.floor((1024 * 1024) / line.length));
  assert.equal((await call('PUT', '/api/docs/big', { content: full, force: true })).status, 200);
  const over = await call('PUT', '/api/docs/big', { content: `${full}${line}`, force: true });
  assert.deepEqual([over.status, over.body.error], [413, 'Document too large (1 MB max).']);
  assert.equal((await call('PUT', '/api/docs/big', { content: 'x'.repeat(4e6), force: true })).status, 413);
});

test('document passwords', async (t) => {
  const { call, status, token } = await serve(t);
  for (const lock of ['edit', 'view']) {
    const url = `/api/docs/${lock}-doc`;
    await call('POST', '/api/docs', { id: `${lock}-doc` });
    assert.equal(await status('PUT', `${url}/security`, { password: 'abc' }), 400);
    await call('PUT', `${url}/security`, { password: 'secret', lock });
    assert.equal(await status('GET', url), lock === 'view' ? 401 : 200);
    assert.equal(await status('PUT', url, { content: 'x', force: true }), 401);
    assert.equal(await status('PUT', `${url}/security`, { remove: true }), 401);
    const old = await token('secret', `${lock}-doc`);
    assert.equal(await status('PUT', url, { content: 'x', force: true }, { token: old }), 200);
    const fresh = (await call('PUT', `${url}/security`, { password: 'changed' }, { token: old })).body.token;
    assert.equal(
      await status('PUT', url, { content: 'y', force: true }, { token: old }),
      401,
      'a new password voids old tokens',
    );
    const moved = (await call('POST', `${url}/rename`, { id: `${lock}-moved` }, { token: fresh })).body;
    assert.equal(
      await status('PUT', `/api/docs/${lock}-moved`, { content: 'z', force: true }, { token: moved.token }),
      200,
    );
  }
  assert.deepEqual(
    (await call('GET', '/api/docs')).body.map((d) => d.id),
    ['edit-moved'],
    'view-locked documents are not listed',
  );
});

test('master password options', async (t) => {
  const { status, token } = await serve(t, {
    ask_password_for_creating_docs: true,
    ask_password_for_editing_docs: true,
  });
  const master = { token: await token('master') };
  assert.equal(await status('POST', '/api/docs', { id: 'doc' }), 401);
  assert.equal(await status('POST', '/api/docs', { id: 'doc' }, master), 201);
  assert.equal(await status('GET', '/api/docs/doc'), 200);
  assert.equal(await status('PUT', '/api/docs/doc', { content: 'x', force: true }), 401);
  assert.equal(await status('PUT', '/api/docs/doc', { content: 'x', force: true }, master), 200);
  assert.equal(await status('GET', '/api/docs/doc', undefined, { token: 'forged.token' }), 200);
  assert.equal(await status('PUT', '/api/docs/doc', { content: 'x', force: true }, { token: `${master.token}x` }), 401);
});

test('creating documents and listing them are locked separately', async (t) => {
  for (const [creating, listing] of [
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ]) {
    const { call, status, token } = await serve(t, {
      ask_password_for_creating_docs: creating,
      ask_password_for_viewing_homepage: listing,
    });
    const label = `creating: ${creating}, listing: ${listing}`;
    const master = { token: await token('master') };
    assert.equal(await status('POST', '/api/docs', { id: 'doc' }), creating ? 401 : 201, label);
    assert.equal(await status('GET', '/api/docs'), listing ? 401 : 200, label);
    assert.equal(await status('POST', '/api/docs', { id: 'other' }, master), 201, label);
    assert.equal(await status('GET', '/api/docs', undefined, master), 200, label);
    const may = async (as) => {
      const { canCreate, canList, isMaster } = (await call('GET', '/api/config', undefined, as)).body;
      return [canCreate, canList, isMaster];
    };
    assert.deepEqual(await may(), [!creating, !listing, false], label);
    assert.deepEqual(await may(master), [true, true, true], label);
  }
});

test('an open list leaves out view-locked documents, except for the master password', async (t) => {
  const { call, token } = await serve(t);
  const master = { token: await token('master') };
  await call('POST', '/api/docs', { id: 'hidden' });
  await call('PUT', '/api/docs/hidden/security', { password: 'secret', lock: 'view' }, master);
  assert.deepEqual((await call('GET', '/api/docs')).body, []);
  assert.equal((await call('GET', '/api/docs', undefined, master)).body.length, 1);
});

test('wrong passwords are limited, also when sent all at once', async (t) => {
  const { call, status } = await serve(t);
  await call('POST', '/api/docs', { id: 'doc' });
  await call('PUT', '/api/docs/doc/security', { password: 'secret' });
  for (let i = 0; i < 12; i++)
    assert.equal(
      await status('POST', '/api/auth', { password: 'secret', id: 'doc' }),
      200,
      'right passwords do not count',
    );
  const guesses = await Promise.all(
    Array.from({ length: 40 }, (_, i) => status('POST', '/api/auth', { password: `guess${i}`, id: 'doc' })),
  );
  assert.equal(guesses.filter((s) => s === 403).length, 8);
  assert.equal(guesses.filter((s) => s === 429).length, 32);
  assert.equal(await status('POST', '/api/auth', { password: 'secret', id: 'doc' }), 429);
});

test('deleting needs a password by default', async (t) => {
  const { call, status, data } = await serve(t);
  await call('POST', '/api/docs', { id: 'doc' });
  await call('PUT', '/api/docs/doc', { content: 'text', force: true });
  assert.equal(await status('DELETE', '/api/docs/doc'), 401);
  const { token } = (await call('PUT', '/api/docs/doc/security', { password: 'secret' })).body;
  assert.equal(await status('DELETE', '/api/docs/doc'), 401);
  assert.equal(await status('DELETE', '/api/docs/doc', undefined, { token }), 204);
  assert.equal(await status('GET', '/api/docs/doc'), 404);
  assert.equal(await status('DELETE', '/api/docs/doc', undefined, { token }), 404);
  assert.equal(fs.existsSync(path.join(data, '.history/doc')), false, 'the history goes too');
});

test('deleting with a master password, and with the option off', async (t) => {
  const locked = await serve(t);
  await locked.call('POST', '/api/docs', { id: 'doc' });
  assert.equal(await locked.status('DELETE', '/api/docs/doc'), 401);
  assert.equal(await locked.status('DELETE', '/api/docs/doc', undefined, { token: await locked.token('master') }), 204);

  const open = await serve(t, { ask_password_for_deleting_docs: false });
  await open.call('POST', '/api/docs', { id: 'doc' });
  assert.equal(await open.status('DELETE', '/api/docs/doc'), 204);
  await open.call('POST', '/api/docs', { id: 'own' });
  await open.call('PUT', '/api/docs/own/security', { password: 'secret' });
  assert.equal(await open.status('DELETE', '/api/docs/own'), 401, 'whoever cannot edit cannot delete');
});

test('the first password of a document needs the master password by default', async (t) => {
  const { call, status, token } = await serve(t, { ask_password_for_editing_document_security: true });
  await call('POST', '/api/docs', { id: 'doc' });
  assert.equal(await status('PUT', '/api/docs/doc/security', { password: 'secret' }), 401);
  const master = await token('master');
  assert.equal(await status('PUT', '/api/docs/doc/security', { password: 'secret' }, { token: master }), 200);
  const own = await token('secret', 'doc');
  assert.equal(await status('PUT', '/api/docs/doc/security', { password: 'changed' }, { token: own }), 200);
});

test('trash: list, restore, delete for good', async (t) => {
  const { call, token, data } = await serve(t);
  const master = { token: await token('master') };
  const as = (method, url, body) => call(method, url, body, master);
  const make = async (id, content) => {
    await as('POST', '/api/docs', { id, name: `Name of ${id}` });
    await as('PUT', `/api/docs/${id}`, { content, force: true });
  };
  await make('doc', 'first');
  await as('DELETE', '/api/docs/doc');
  const [entry, ...rest] = (await as('GET', '/api/trash')).body;
  assert.deepEqual([entry.id, entry.name, rest.length], ['doc', 'Name of doc', 0]);

  assert.deepEqual((await as('POST', `/api/trash/${entry.key}/restore`)).body, { id: 'doc' });
  assert.equal((await as('GET', '/api/docs/doc')).body.content, 'first');
  assert.equal((await as('GET', '/api/docs/doc/history')).body.length, 1, 'with its history');
  assert.deepEqual((await as('GET', '/api/trash')).body, []);

  await as('DELETE', '/api/docs/doc');
  await make('doc', 'second');
  const [{ key }] = (await as('GET', '/api/trash')).body;
  assert.equal((await as('POST', `/api/trash/${key}/restore`)).body.id, 'doc-2', 'the id was taken');
  assert.equal((await as('GET', '/api/docs/doc')).body.content, 'second');
  assert.equal((await as('GET', '/api/docs/doc-2')).body.content, 'first');

  await as('DELETE', '/api/docs/doc');
  const [last] = (await as('GET', '/api/trash')).body;
  assert.equal((await as('DELETE', `/api/trash/${last.key}`)).status, 204);
  assert.equal((await as('POST', `/api/trash/${last.key}/restore`)).status, 404);
  assert.deepEqual(fs.readdirSync(path.join(data, '.trash')), []);
  for (const bad of ['x', '1-', '..%2f..', `1-..%2fdoc`])
    assert.equal((await as('DELETE', `/api/trash/${bad}`)).status, 404, bad);
});

test('trash: only for the master password, whoever deleted the document', async (t) => {
  const { call, status, token } = await serve(t, { ask_password_for_deleting_docs: false });
  await call('POST', '/api/docs', { id: 'open' });
  assert.equal(await status('DELETE', '/api/docs/open'), 204);
  await call('POST', '/api/docs', { id: 'own' });
  const own = (await call('PUT', '/api/docs/own/security', { password: 'secret', lock: 'view' })).body.token;
  assert.equal(await status('DELETE', '/api/docs/own', undefined, { token: own }), 204);
  assert.equal(await status('POST', '/api/auth', { password: 'secret', id: 'own' }), 403, 'its password is gone too');

  const master = await token('master');
  const list = await call('GET', '/api/trash', undefined, { token: master });
  assert.deepEqual(list.body.map((d) => d.id).sort(), ['open', 'own']);
  assert.doesNotMatch(list.text, /scrypt/);
  for (const as of [undefined, { token: own }]) {
    const refused = await call('GET', '/api/trash', undefined, as);
    assert.deepEqual([refused.status, refused.body.needs], [401, 'master']);
    for (const { key } of list.body) {
      assert.equal(await status('POST', `/api/trash/${key}/restore`, undefined, as), 401);
      assert.equal(await status('DELETE', `/api/trash/${key}`, undefined, as), 401);
    }
  }
  const { key } = list.body.find((d) => d.id === 'own');
  assert.equal(await status('POST', `/api/trash/${key}/restore`, undefined, { token: master }), 200);
  assert.equal(await status('GET', '/api/docs/own'), 401, 'comes back as locked as it was');
  assert.equal(await status('GET', '/api/docs/own', undefined, { token: own }), 200);
});

test('asking for a newer version only', async (t) => {
  const { call, status } = await serve(t);
  const { rev } = (await call('POST', '/api/docs', { id: 'doc' })).body;
  assert.equal(await status('GET', `/api/docs/doc?rev=${rev}`), 204);
  await call('PUT', '/api/docs/doc', { content: 'new', rev });
  assert.equal((await call('GET', `/api/docs/doc?rev=${rev}`)).body.content, 'new');
  const { rev: latest } = (await call('PUT', '/api/docs/doc/security', { password: 'secret', lock: 'view' })).body;
  assert.equal(await status('GET', `/api/docs/doc?rev=${latest}`), 401, 'locked stays locked');
});

test('old addresses lead to a renamed document', async (t) => {
  const { call, status } = await serve(t);
  await call('POST', '/api/docs', { id: 'aa' });
  await call('POST', '/api/docs/aa/rename', { id: 'bb' });
  await call('POST', '/api/docs/bb/rename', { id: 'cc' });
  assert.equal((await call('GET', '/aa?embed')).location, '/cc?embed');
  assert.equal((await call('GET', '/bb')).location, '/cc');
  assert.equal((await call('GET', '/api/docs/aa')).body.movedTo, 'cc');
  assert.equal(await status('GET', '/cc'), 200);

  await call('POST', '/api/docs/cc/rename', { id: 'aa' });
  assert.equal(await status('GET', '/aa'), 200, 'renamed back');
  assert.equal((await call('GET', '/cc')).location, '/aa');

  await call('POST', '/api/docs', { id: 'cc' });
  assert.equal(await status('GET', '/cc'), 200, 'a new document takes the address over');
  assert.equal(await status('DELETE', '/api/docs/aa/forwards'), 204);
  assert.equal(await status('GET', '/bb'), 200, 'no longer forwarded');
  assert.equal((await call('GET', '/api/docs/bb')).body.movedTo, undefined);
});

test('values that are not text are refused, and do no harm', async (t) => {
  const { call, status } = await serve(t);
  await call('POST', '/api/docs', { id: 'doc' });
  const saved = await call('PUT', '/api/docs/doc', { content: 'text', force: true });
  for (const odd of [{}, [], { toString: 1 }]) {
    assert.equal(await status('PUT', '/api/docs/doc', { content: odd, force: true }), 400);
    assert.equal(await status('PUT', '/api/docs/doc', { name: odd, force: true }), 400);
    assert.equal(await status('POST', '/api/docs', { id: odd }), 400);
    assert.equal(await status('POST', '/api/docs/doc/rename', { id: odd }), 400);
  }
  assert.equal(await status('GET', '/api/docs?q[toString]=1'), 200);
  assert.deepEqual((await call('GET', '/api/docs/doc')).body, saved.body);
});

test('a document that cannot be read does not hide the others', async (t) => {
  const { call, data } = await serve(t);
  await call('POST', '/api/docs', { id: 'doc' });
  fs.symlinkSync('loop.md', path.join(data, 'loop.md'));
  assert.deepEqual(
    (await call('GET', '/api/docs')).body.map((d) => d.id),
    ['doc'],
  );
});

test('search engines are asked to stay away', async (t) => {
  const { base } = await serve(t);
  for (const url of ['/', '/doc', '/api/docs'])
    assert.match((await fetch(base + url)).headers.get('x-robots-tag'), /noindex/);
});

test('search', async (t) => {
  const { call, token } = await serve(t);
  const master = await token('master');
  const make = async (id, name, content, lock) => {
    await call('POST', '/api/docs', { id, name });
    await call('PUT', `/api/docs/${id}`, { content, force: true });
    if (lock) await call('PUT', `/api/docs/${id}/security`, { password: 'secret', lock }, { token: master });
  };
  await make('soup', 'Tomato soup', 'Boil the water.');
  await make('notes', 'Notes', `${'word '.repeat(50)}\nbuy TOMATO seeds (a.*b)\n${'word '.repeat(50)}`);
  await make('hidden', 'Tomato secrets', 'tomato', 'view');
  const find = async (q, options) =>
    (await call('GET', `/api/docs?q=${encodeURIComponent(q)}`, undefined, options)).body.map((d) => d.id);
  assert.deepEqual(await find('tomato'), ['soup', 'notes'], 'names first; locked for viewing is left out');
  assert.deepEqual(await find('  tomato   WATER '), ['soup'], 'every word, in the name or the text');
  assert.deepEqual(await find('a.*b'), ['notes'], 'not a pattern');
  assert.deepEqual(await find('nowhere'), []);
  assert.deepEqual(await find('tomato secrets', { token: master }), ['hidden']);
  const [, { snippet, content }] = (await call('GET', '/api/docs?q=tomato')).body;
  assert.match(snippet, /^….*buy TOMATO seeds.*…$/);
  assert.equal(content, undefined);
});

test('links between documents', async (t) => {
  const { call, status, base } = await serve(t);
  const make = async (id, content, lock) => {
    await call('POST', '/api/docs', { id, name: `Name of ${id}` });
    await call('PUT', `/api/docs/${id}`, { content, force: true });
    if (lock) await call('PUT', `/api/docs/${id}/security`, { password: 'secret', lock });
  };
  await make('target', 'myself: [[target]]');
  await make('wiki', 'see [[Target#Chapter|this]]');
  await make('markdown', 'see [this](/target)');
  await make('address', `see ${base}/target?embed`);
  await make('others', 'see [[target-2]], [x](/targets), https://elsewhere.org/target, target');
  await make('hidden', '[[target]]', 'view');
  const from = async (id) => (await call('GET', `/api/docs/${id}/links`)).body.map((d) => d.id).sort();
  assert.deepEqual(await from('target'), ['address', 'markdown', 'wiki']);
  await call('POST', '/api/docs/target/rename', { id: 'moved' });
  assert.deepEqual(await from('moved'), ['address', 'markdown', 'wiki'], 'links to the old id lead here too');
  assert.deepEqual(await from('others'), []);
  assert.equal(await status('GET', '/api/docs/hidden/links'), 401);

  const closed = await serve(t, { ask_password_for_viewing_homepage: true });
  for (const id of ['aa', 'bb']) await closed.call('POST', '/api/docs', { id });
  await closed.call('PUT', '/api/docs/bb', { content: '[[aa]]', force: true });
  assert.deepEqual((await closed.call('GET', '/api/docs/aa/links')).body, [], 'no names when the list is locked');
  const token = await closed.token('master');
  assert.equal((await closed.call('GET', '/api/docs/aa/links', undefined, { token })).body.length, 1);
});

test('download everything', async (t) => {
  const { call, status, base } = await serve(t, { document_specific_security: true });
  const png = await fetch(`${base}/api/docs/none/images`, { method: 'POST' });
  assert.equal(png.status, 404);
  await call('POST', '/api/docs', { id: 'doc', name: 'Name é' });
  const upload = await fetch(`${base}/api/docs/doc/images`, {
    method: 'POST',
    body: Buffer.from('89504e470d0a1a0a', 'hex'),
  });
  const { url } = await upload.json();
  await call('PUT', '/api/docs/doc', { content: `text ![x](${url})`, force: true });
  await call('PUT', '/api/docs/doc/security', { password: 'secret', lock: 'edit' });
  await call('POST', '/api/docs', { id: 'hidden' });
  await call('PUT', '/api/docs/hidden/security', { password: 'secret', lock: 'view' });
  const r = await fetch(`${base}/api/export`);
  assert.match(r.headers.get('content-disposition'), /dndocs-\d{4}-\d\d-\d\d\.zip/);
  const files = unzip(Buffer.from(await r.arrayBuffer()));
  assert.deepEqual(Object.keys(files).sort(), ['doc.md', url.slice(1)]);
  assert.equal(String(files['doc.md']), `---\nname: "Name é"\n---\ntext ![x](${url.slice(1)})`);

  const closed = await serve(t, { ask_password_for_viewing_homepage: true });
  assert.equal(await closed.status('GET', '/api/export'), 401);
  assert.equal(await status('GET', '/api/export'), 200);
});

// { name: contents } of a zip, read through its directory at the end
function unzip(zip) {
  const files = {};
  let at = zip.readUInt32LE(zip.lastIndexOf('PK\x05\x06') + 16);
  while (zip.readUInt32LE(at) === 0x02014b50) {
    const [method, size, nameLength, extra, comment, start] = [
      zip.readUInt16LE(at + 10),
      zip.readUInt32LE(at + 20),
      zip.readUInt16LE(at + 28),
      zip.readUInt16LE(at + 30),
      zip.readUInt16LE(at + 32),
      zip.readUInt32LE(at + 42),
    ];
    const data = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28);
    const bytes = zip.subarray(data, data + size);
    files[zip.toString('utf8', at + 46, at + 46 + nameLength)] = method ? zlib.inflateRawSync(bytes) : bytes;
    at += 46 + nameLength + extra + comment;
  }
  return files;
}

test('images: upload, types, limits, cleaning up', async (t) => {
  const { call, status, data, base } = await serve(
    t,
    { ask_password_for_deleting_docs: false },
    { image_size_mb: 0.001, images_per_hour: 4, images_total_mb: 0.002 },
  );
  const PNG = Buffer.from('89504e470d0a1a0a00000000', 'hex');
  const upload = async (id, body, headers = {}) => {
    const r = await fetch(`${base}/api/docs/${id}/images`, { method: 'POST', body, headers });
    return { status: r.status, ...(await r.json()) };
  };
  await call('POST', '/api/docs', { id: 'doc' });
  await call('POST', '/api/docs', { id: 'other' });
  assert.equal((await upload('nope', PNG)).status, 404);
  assert.equal((await upload('doc', '<html><svg/></html>', { 'content-type': 'image/svg+xml' })).status, 400);
  assert.equal((await upload('doc', '{}', { 'content-type': 'application/json' })).status, 400);
  assert.equal((await upload('doc', Buffer.concat([PNG, Buffer.alloc(2000)]))).status, 413);

  const { url } = await upload('doc', PNG, { 'content-type': 'text/html' });
  assert.match(url, /^\/i\/[0-9a-f]{32}\.png$/);
  const got = await fetch(base + url);
  assert.deepEqual(Buffer.from(await got.arrayBuffer()), PNG);
  assert.equal(got.headers.get('content-type'), 'image/png');
  assert.match(got.headers.get('content-security-policy'), /sandbox/);
  assert.match(got.headers.get('cache-control'), /immutable/);
  for (const path of ['/i/', '/i/x.png', '/i/..%2fdoc.md', '/i/%2e%2e/doc.md'])
    assert.equal(await status('GET', path), 404, path);

  const second = (await upload('doc', PNG)).url;
  const third = (await upload('doc', Buffer.concat([PNG, Buffer.alloc(900)]))).url;
  assert.ok(second && third);
  const token = (await call('POST', '/api/auth', { password: 'master' })).body.token;
  assert.equal((await upload('doc', Buffer.concat([PNG, Buffer.alloc(1000)]), { 'x-auth': token })).status, 201);
  assert.equal((await upload('doc', Buffer.concat([PNG, Buffer.alloc(1000)]), { 'x-auth': token })).status, 507);
  assert.equal((await upload('doc', PNG)).status, 201);
  assert.equal((await upload('doc', PNG)).status, 429);

  // deleting a document for good takes the pictures that only it uses
  await call('PUT', '/api/docs/doc', { content: `![](${url})`, force: true });
  await call('PUT', '/api/docs/doc', { content: `![](${second}) ![](${third})`, force: true }, { session: 'other' });
  await call('PUT', '/api/docs/other', { content: `![](${base}${third})`, force: true });
  await call('DELETE', '/api/docs/doc');
  assert.equal(await status('GET', url), 200, 'still there while it can be restored');
  const [{ key }] = (await call('GET', '/api/trash', undefined, { token })).body;
  await call('DELETE', `/api/trash/${key}`, undefined, { token });
  assert.deepEqual(
    [await status('GET', url), await status('GET', second), await status('GET', third)],
    [404, 404, 200],
  );
  assert.ok(fs.readdirSync(path.join(data, '.images')).includes(third.slice(3)));
});

test('images: those sent at the same time share the space that is left', async (t) => {
  const { call, base } = await serve(t, {}, { images_total_mb: 0.001 });
  await call('POST', '/api/docs', { id: 'doc' });
  const body = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(400)]);
  const sent = Array.from({ length: 6 }, () => fetch(`${base}/api/docs/doc/images`, { method: 'POST', body }));
  const kept = (await Promise.all(sent)).filter((r) => r.status === 201);
  assert.equal(kept.length, 2);
});

test('images: SVG', async (t) => {
  const { call, base } = await serve(t);
  await call('POST', '/api/docs', { id: 'doc' });
  const upload = (body) => fetch(`${base}/api/docs/doc/images`, { method: 'POST', body });
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
  const { url } = await (await upload(svg)).json();
  assert.match(url, /^\/i\/[0-9a-f]{32}\.svg$/);
  const got = await fetch(base + url);
  assert.equal(await got.text(), svg);
  assert.equal(got.headers.get('content-type'), 'image/svg+xml');
  const policy = got.headers.get('content-security-policy').split('; ');
  assert.ok(policy.includes('sandbox') && policy.includes("default-src 'none'"));
  assert.ok(!policy.some((p) => /script/.test(p)), 'nothing allows scripts');

  await call('PUT', '/api/docs/doc', { content: `![](${url})`, force: true });
  const zipped = unzip(Buffer.from(await (await fetch(`${base}/api/export`)).arrayBuffer()));
  assert.equal(String(zipped[url.slice(1)]), svg);
});

test('images: need the right to edit, and can be off', async (t) => {
  const locked = await serve(t, { ask_password_for_editing_docs: true });
  await locked.call('POST', '/api/docs', { id: 'doc' });
  assert.equal(await locked.status('POST', '/api/docs/doc/images'), 401);
  const off = await serve(t, {}, { image_size_mb: 0 });
  await off.call('POST', '/api/docs', { id: 'doc' });
  assert.equal(await off.status('POST', '/api/docs/doc/images'), 403);
  assert.equal((await off.call('GET', '/api/config')).body.imageMb, 0);
});

test('history: list, read, restore, rename', async (t) => {
  const { call, status } = await serve(t);
  await call('POST', '/api/docs', { id: 'doc' });
  const save = (content, session) => call('PUT', '/api/docs/doc', { content, force: true }, { session });
  await save('one', 'ann');
  await save('one two', 'ann');
  await save('three', 'bob');
  const seen = (await call('GET', '/api/docs/doc/history', undefined, { session: 'ann' })).body;
  assert.deepEqual(
    seen.map((v) => v.mine),
    [false, true],
    'newest first, one version per session',
  );
  assert.doesNotMatch(JSON.stringify(seen), /ann|bob/);
  assert.equal((await call('GET', `/api/docs/doc/history/${seen[1].start}`)).body.content, 'one two');

  const back = await call('POST', `/api/docs/doc/history/${seen[1].start}/restore`, undefined, { session: 'bob' });
  assert.equal(back.body.content, 'one two');
  const after = (await call('GET', '/api/docs/doc/history')).body;
  assert.equal(after.length, 3);
  assert.equal(
    (await call('GET', `/api/docs/doc/history/${after[1].start}`)).body.content,
    'three',
    'the replaced text is kept',
  );

  await call('POST', '/api/docs/doc/rename', { id: 'moved' });
  assert.equal((await call('GET', '/api/docs/moved/history')).body.length, 3);
  assert.equal(await status('GET', '/api/docs/doc/history'), 404);
  for (const bad of ['1', 'x', '..%2f..%2f.secret'])
    assert.equal(await status('GET', `/api/docs/moved/history/${bad}`), 404, bad);
});

test('history is only for those who may edit, and is not inherited', async (t) => {
  const { call, status, data } = await serve(t);
  await call('POST', '/api/docs', { id: 'doc' });
  await call('PUT', '/api/docs/doc', { content: 'private', force: true });
  const [{ start }] = (await call('GET', '/api/docs/doc/history')).body;
  await call('PUT', '/api/docs/doc/security', { password: 'secret', lock: 'edit' });
  assert.equal(await status('GET', '/api/docs/doc'), 200);
  assert.equal(await status('GET', '/api/docs/doc/history'), 401);
  assert.equal(await status('GET', `/api/docs/doc/history/${start}`), 401);
  assert.equal(await status('POST', `/api/docs/doc/history/${start}/restore`), 401);
  fs.unlinkSync(path.join(data, 'doc.md')); // removed by hand, history left behind
  await call('POST', '/api/docs', { id: 'doc' });
  assert.deepEqual((await call('GET', '/api/docs/doc/history')).body, []);
});

test('new documents are limited per visitor', async (t) => {
  const { call, status, token } = await serve(t, { master_password: 'master' }, { new_docs_per_hour: 3 });
  assert.equal(await status('POST', '/api/docs', { id: 'a_b' }), 400);
  const made = await Promise.all(Array.from({ length: 5 }, () => status('POST', '/api/docs', {})));
  assert.deepEqual(made.sort(), [201, 201, 201, 429, 429], 'failed ones do not count');
  assert.equal(await status('POST', '/api/docs', {}, { token: await token('master') }), 201);
  assert.match((await call('POST', '/api/docs', {})).body.error, /Too many/);
});

test('responses are compressed and carry security headers', async (t) => {
  const { base } = await serve(t);
  const r = await fetch(`${base}/assets/editor.bundle.js`, { headers: { 'accept-encoding': 'gzip' } });
  assert.equal(r.headers.get('content-encoding'), 'gzip');
  const page = await fetch(`${base}/`);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
});

test('the master password can come from the environment', async (t) => {
  const { status, token } = await serve(
    t,
    { ask_password_for_creating_docs: true },
    {},
    { MASTER_PASSWORD: 'from-env' },
  );
  assert.equal(await status('POST', '/api/docs', {}), 401);
  assert.equal(await status('POST', '/api/docs', {}, { token: await token('from-env') }), 201);
});

test('a copy of config.default.yaml starts, and warns about the placeholder password', async (t) => {
  const { child, stderr } = launch(t, {}, {}, { CONFIG: path.join(root, 'config.default.yaml') });
  await new Promise((resolve) => child.stdout.once('data', resolve));
  assert.match(stderr(), /still "admin"/);
});

test('config.default.yaml shows every option with its default', (t) => {
  t.mock.method(console, 'warn', () => {});
  const before = process.env.MASTER_PASSWORD;
  t.after(() => {
    if (before === undefined) delete process.env.MASTER_PASSWORD;
    else process.env.MASTER_PASSWORD = before;
  });
  process.env.MASTER_PASSWORD = 'x';
  const file = path.join(root, 'config.default.yaml');
  assert.deepEqual(loadConfig(file), loadConfig('missing.yaml'));
  const shown = parse(fs.readFileSync(file, 'utf8'));
  for (const [section, options] of Object.entries(loadConfig('missing.yaml')))
    assert.deepEqual(Object.keys(shown[section]).sort(), Object.keys(options).sort());
});

test('without a config file it says to copy the default one, unless MASTER_PASSWORD is set', async (t) => {
  const { exited, stderr } = launch(t, {}, {}, { CONFIG: 'missing.yaml', MASTER_PASSWORD: '' });
  assert.equal(await exited, 1);
  assert.match(stderr(), /there is no missing\.yaml\. Copy config\.default\.yaml to missing\.yaml/);
  const { call } = await serve(t, {}, {}, { CONFIG: 'missing.yaml', MASTER_PASSWORD: 'from-env' });
  assert.equal((await call('GET', '/api/config')).body.canCreate, true);
});

test('a port that is taken is said plainly', async (t) => {
  const { base } = await serve(t);
  const { exited, stderr } = launch(t, RELAXED, {}, { PORT: new URL(base).port });
  assert.equal(await exited, 1);
  assert.match(stderr(), /^Cannot use port \d+: something is running there already/);
  assert.doesNotMatch(stderr(), /at .*\.js/);
});

test('the default view mode', async (t) => {
  assert.equal((await (await serve(t)).call('GET', '/api/config')).body.defaultMode, 'view');
  const { exited, stderr } = launch(t, { master_password: 'x' }, {}, {}, { default_mode: 'preview' });
  assert.equal(await exited, 1);
  assert.match(stderr(), /default_mode must be one of: view, split, edit/);
});

test('config mistakes stop the server', async (t) => {
  for (const [security, message] of [
    [{}, /no master password/],
    [{ master_password: '  ' }, /no master password/],
    [{ ask_password_for_deleting_docs: 'yes' }, /must be true or false/],
    [{ master_password: true }, /must be text/],
  ]) {
    const { child, exited, stderr } = launch(t, security);
    const started = new Promise((resolve) => child.stdout.once('data', () => resolve('started')));
    assert.equal(await Promise.race([exited, started]), 1);
    assert.match(stderr(), message);
  }
});
