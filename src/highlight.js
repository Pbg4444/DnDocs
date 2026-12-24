// Code highlighting for about 40 common languages. Built into public/assets/highlight.bundle.js, which the
// page only loads when a document has a code block that names its language.
import hljs from 'highlight.js/lib/common';

// HTML for `code`, or null for an unknown language
export const highlight = (code, language) =>
  hljs.getLanguage(language) ? hljs.highlight(code, { language, ignoreIllegals: true }).value : null;
