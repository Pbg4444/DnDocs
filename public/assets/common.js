// Small helpers shared by both pages (classic scripts, so these are page-wide names).
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};
const json = (method, body) => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
}); // fetch options
// Tells the page of a document that it was just created here (once, and only in this tab).
const justCreated = {
  note(id) {
    try {
      sessionStorage['dndocs:created'] = id;
    } catch {}
  },
  check(id) {
    try {
      const was = sessionStorage['dndocs:created'] === id;
      delete sessionStorage['dndocs:created'];
      return was;
    } catch {
      return false;
    }
  },
};
