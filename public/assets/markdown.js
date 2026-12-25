// How documents are rendered: markdown-it, plus source lines, links between documents and code colors.

// CommonMark + GFM tables/strikethrough. Raw HTML stays off (anyone can edit).
// breaks: a single newline is a line break (like HackMD), so notes render the way they are typed.
function createMarkdown({ embed }) {
  const md = window.markdownit({ linkify: true, breaks: true }).use(taskLists);
  md.core.ruler.push('linemap', (state) => {
    // every block remembers its source lines: the key to text-based scroll sync
    for (const t of state.tokens)
      if (t.map && t.type !== 'inline' && t.nesting >= 0) {
        t.attrSet('data-line', String(t.map[0]));
        t.attrSet('data-end', String(t.map[1]));
      }
  });
  md.inline.ruler.before('link', 'doclink', docLink);
  if (embed) {
    // links leave the iframe, except in-page #anchors
    const base = md.renderer.rules.link_open || ((t, i, o, e, s) => s.renderToken(t, i, o));
    md.renderer.rules.link_open = (t, i, o, e, s) => {
      if (!(t[i].attrGet('href') || '').startsWith('#')) {
        t[i].attrSet('target', '_blank');
        t[i].attrSet('rel', 'noopener');
      }
      return base(t, i, o, e, s);
    };
  }
  return md;
}

// "- [ ] to do" and "- [x] done": list items with a checkbox, only to look at
function taskLists(md) {
  md.core.ruler.after('inline', 'tasklists', ({ tokens, Token }) => {
    for (const [i, { type, content, children }] of tokens.entries()) {
      const inItem = tokens[i - 1]?.type === 'paragraph_open' && tokens[i - 2]?.type === 'list_item_open';
      const [, mark] = (type === 'inline' && inItem && content.match(/^\[([ xX])\] /)) || [];
      if (!mark) continue;
      const box = new Token('html_inline', '', 0);
      box.content = `<input type="checkbox" disabled${mark === ' ' ? '' : ' checked'}>`;
      children[0].content = children[0].content.slice(3);
      children.unshift(box);
      tokens[i - 2].attrSet('class', 'task-list-item');
    }
  });
}

// The id a heading gets, for the chapters and for links to it
const headingId = (text) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '') || 'section';

// [[id]], [[id#Heading]], [[id|other text]]: a link to another document
const DOC_LINK = /\[\[([a-z0-9][a-z0-9-]{1,63})(?:#([^[\]|\n]+))?(?:\|([^[\]\n]+))?\]\](?!\()/iy;
function docLink(state, silent) {
  DOC_LINK.lastIndex = state.pos;
  const m = DOC_LINK.exec(state.src);
  if (!m || DOC_LINK.lastIndex > state.posMax) return false;
  if (!silent) {
    const [, id, heading, label] = m;
    const open = state.push('link_open', 'a', 1);
    open.attrSet('href', `/${id.toLowerCase()}${heading ? `#${encodeURIComponent(headingId(heading))}` : ''}`);
    state.push('text', '', 0).content = (label || (heading ? `${id}: ${heading}` : id)).trim();
    state.push('link_close', 'a', -1);
  }
  state.pos += m[0].length;
  return true;
}

// ---- code colors ----
const colored = new Map(); // what was colored before: typing draws the whole preview again
let highlighter = null; // the script that knows the languages, loaded when first needed

function colorCode(out) {
  const blocks = [...out.querySelectorAll('pre > code[class^="language-"]')];
  if (!blocks.length) return;
  if (!window.DnDHighlight) {
    highlighter ||= document.head.appendChild(
      el('script', { src: '/assets/highlight.bundle.js', onload: () => colorCode(out), onerror: retry }),
    );
    return;
  }
  if (colored.size > 300) colored.clear();
  for (const code of blocks) {
    const language = code.className.slice('language-'.length).toLowerCase(),
      text = code.textContent,
      key = `${language}\n${text}`;
    if (text.length > 50_000) continue;
    if (!colored.has(key)) colored.set(key, window.DnDHighlight.highlight(text, language));
    if (colored.get(key) !== null) code.innerHTML = colored.get(key);
  }
}
function retry() {
  highlighter.remove();
  highlighter = null; // with the next change to the preview
}
