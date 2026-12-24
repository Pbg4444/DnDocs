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

export function create({ parent, doc = '', placeholder: hint = '', onChange = () => {} }) {
  let silent = false;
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
          if (u.docChanged && !silent) onChange();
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
    get scroller() {
      return view.scrollDOM;
    },
    // locked documents: still selectable and copyable, but not editable
    setReadOnly(v) {
      view.dispatch({ effects: readOnly.reconfigure(EditorState.readOnly.of(!!v)) });
    },
    // scroll sync works on text positions, not pixels: the (fractional) 0-based source line at the top of the pane...
    lineAtScroll() {
      const y = Math.max(0, view.scrollDOM.scrollTop - view.documentPadding.top);
      const b = view.lineBlockAtHeight(y);
      return view.state.doc.lineAt(b.from).number - 1 + Math.min(1, Math.max(0, (y - b.top) / (b.height || 1)));
    },
    // ...and scrolling so that a (fractional) source line is at the top
    scrollToLine(line) {
      const doc = view.state.doc,
        i = Math.min(doc.lines - 1, Math.max(0, Math.floor(line)));
      const b = view.lineBlockAt(doc.line(i + 1).from),
        f = i === Math.floor(line) ? line - i : 0;
      view.scrollDOM.scrollTo({ top: view.documentPadding.top + b.top + f * b.height, behavior: 'instant' });
    },
    focus: () => view.focus(),
  };
}
