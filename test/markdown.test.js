// The renderer is a script for the browser: run here with the little of a page that it needs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import markdownit from 'markdown-it';

const root = path.resolve(import.meta.dirname, '..');
const page = vm.createContext({ window: { markdownit } });
vm.runInContext(fs.readFileSync(path.join(root, 'public/assets/markdown.js'), 'utf8'), page);
const md = page.createMarkdown({ embed: false });
const html = (text) => md.render(text).replace(/ data-(line|end)="\d+"/g, '');

test('task lists', () => {
  assert.equal(
    html('- [ ] to do\n- [x] **done**\n- [y] neither'),
    '<ul>\n<li class="task-list-item"><input type="checkbox" disabled> to do</li>\n' +
      '<li class="task-list-item"><input type="checkbox" disabled checked> <strong>done</strong></li>\n' +
      '<li>[y] neither</li>\n</ul>\n',
  );
  assert.doesNotMatch(html('[ ] not in a list'), /input/);
});

test('long lists do not take long', () => {
  const start = Date.now();
  md.render('- [ ] a\n'.repeat(30_000)); // took more than 10 seconds once
  assert.ok(Date.now() - start < 3000, `${Date.now() - start} ms`);
});

test('links between documents', () => {
  assert.equal(html('[[doc]]'), '<p><a href="/doc">doc</a></p>\n');
  assert.equal(html('[[Doc#Some Part|text]]'), '<p><a href="/doc#some-part">text</a></p>\n');
});

test('nothing in a document can run', () => {
  assert.doesNotMatch(html('<script>alert(1)</script> <img src=x onerror=alert(1)>'), /<script|<img/);
  for (const link of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'vbscript:x'])
    assert.doesNotMatch(html(`[a](${link}) ![b](${link})`), /href|src/, link);
});

// #gear is the chapter "Gear" of the document, so nothing of the page itself may be called that.
test('the page leaves lowercase ids to headings', () => {
  const ids = [...fs.readFileSync(path.join(root, 'public/doc.html'), 'utf8').matchAll(/ id="([^"]+)"/g)].map(
    (m) => m[1],
  );
  assert.ok(ids.length > 10);
  for (const id of ids) assert.notEqual(id, page.headingId?.(id) ?? id.toLowerCase(), id);
});
