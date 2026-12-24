// Markdown source editor: CodeMirror 6 with syntax "hints" (bold looks bold, headings colored,
// markers dimmed). Still plain markdown text, no WYSIWYG. Built into public/assets/editor.bundle.js.
import { EditorState, Transaction, Compartment } from '@codemirror/state';
import { EditorView, keymap, drawSelection, highlightActiveLine, placeholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { HighlightStyle, syntaxHighlighting, indentUnit } from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { tags as t } from '@lezer/highlight';
import { changes } from './diff.js';

export { diffLines, merge } from './diff.js';

// Colors come from CSS variables (--hl-*), so light/dark themes just work.
// Order matters: later rules win, so headings recolor their own # marks.
const style = HighlightStyle.define([
  { tag: t.processingInstruction, color: 'var(--hl-mark)' },
  {
    tag: [t.heading1, t.heading2, t.heading3, t.heading4, t.heading5, t.heading6],
    color: 'var(--hl-head)',
    fontWeight: '700',
  },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: t.link, color: 'var(--hl-link)' },
  { tag: t.url, color: 'var(--hl-mark)' },
  { tag: t.monospace, color: 'var(--hl-code)' },
  { tag: t.quote, color: 'var(--muted)', fontStyle: 'italic' },
  { tag: t.atom, color: 'var(--hl-link)' },
]);

const readOnly = new Compartment();

// Pasted or dropped pictures. A copy from an office program is both text and picture: then it is the text.
export const imagesIn = (data) =>
  data?.getData('text/plain') ? [] : [...(data?.files || [])].filter((f) => f.type.startsWith('image/'));

export function create({
  parent,
  doc = '',
  placeholder: hint = '',
  onChange = () => {},
  onImages = () => {},
  onLayout = () => {},
}) {
  let silent = false;
  const marks = new Set(); // places that move along with the text
  const take = (data, pos) => {
    const images = imagesIn(data);
    if (images.length) onImages(images, pos);
    return images.length > 0;
  };
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        readOnly.of(EditorState.readOnly.of(false)),
        history(),
        drawSelection(),
        highlightActiveLine(),
        EditorView.lineWrapping,
        indentUnit.of('  '),
        keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
        markdown({ base: markdownLanguage }), // CommonMark + GFM (tables, strikethrough, task lists)
        syntaxHighlighting(style),
        placeholder(hint),
        EditorView.contentAttributes.of({
          spellcheck: 'false',
          autocapitalize: 'off',
          autocorrect: 'off',
          'aria-label': 'Markdown source',
        }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) for (const m of marks) m.pos = u.changes.mapPos(m.pos, 1);
          if (u.docChanged && !silent) onChange();
          if (u.geometryChanged && !u.docChanged) onLayout(); // line heights are estimates until they are seen
        }),
        EditorView.domEventHandlers({
          paste: (e) => take(e.clipboardData),
          drop: (e, v) => take(e.dataTransfer, v.posAtCoords({ x: e.clientX, y: e.clientY }, false)),
        }),
      ],
    }),
  });
  return {
    view,
    get value() {
      return view.state.doc.toString();
    },
    // Put another text in: no onChange, not undoable. Only what differs is replaced, so the cursor stays on
    // its text. Returns a function that tells where a (0-based) line went.
    update(text) {
      const before = view.state.doc,
        changed = view.state.changes(changes(before.toString(), text));
      const tr = view.state.update({
        changes: changed,
        effects: view.scrollSnapshot().map(changed),
        annotations: Transaction.addToHistory.of(false),
      });
      silent = true;
      try {
        view.dispatch(tr);
      } finally {
        silent = false;
      }
      return (line) => tr.newDoc.lineAt(changed.mapPos(before.line(line + 1).from, 1)).number - 1;
    },
    mark(pos = view.state.selection.main.to) {
      const mark = { pos };
      marks.add(mark);
      return mark;
    },
    insert(mark, text) {
      const { empty, from } = view.state.selection.main;
      view.dispatch({
        changes: { from: mark.pos, insert: text },
        selection: empty && from === mark.pos ? { anchor: from + text.length } : undefined, // go on typing after it
        userEvent: 'input',
      });
    },
    unmark: (mark) => marks.delete(mark),
    get scroller() {
      return view.scrollDOM;
    },
    // locked documents: still selectable and copyable, but not editable
    setReadOnly(v) {
      view.dispatch({ effects: readOnly.reconfigure(EditorState.readOnly.of(!!v)) });
    },
    // for scroll sync: lines are 0-based, heights are measured from the top of the scrolled content
    get lines() {
      return view.state.doc.lines;
    },
    topOf: (line) => view.documentPadding.top + view.lineBlockAt(view.state.doc.line(line + 1).from).top,
    lineAt(y) {
      const inText = Math.max(0, y - view.documentPadding.top),
        block = view.lineBlockAtHeight(inText);
      const part = Math.min(1, Math.max(0, (inText - block.top) / (block.height || 1)));
      return view.state.doc.lineAt(block.from).number - 1 + part;
    },
    scrollToLine(line) {
      const at = view.state.doc.line(Math.min(view.state.doc.lines, Math.floor(line) + 1)).from;
      view.dispatch({ effects: EditorView.scrollIntoView(at, { y: 'start', yMargin: 0 }) });
    },
    focus: () => view.focus(),
  };
}
