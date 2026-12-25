// Search over the documents as they are on disk: every word has to occur somewhere in the name, id or text.
const AROUND = 60; // characters of context on both sides of a hit

const words = (query) =>
  String(query || '')
    .slice(0, 200)
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

// A function that tells whether a document matches: null, {} when its name or id already does, and
// { snippet } when it takes the text.
export function matcher(query) {
  const wanted = words(query);
  return ({ id, name, content }) => {
    const title = `${name}\n${id}`.toLowerCase();
    const missing = wanted.filter((w) => !title.includes(w));
    if (!missing.length) return {};
    const text = content.toLowerCase();
    if (!missing.every((w) => text.includes(w))) return null;
    return { snippet: around(content, text.indexOf(missing[0]), missing[0].length) };
  };
}

function around(text, at, length) {
  const from = Math.max(0, at - AROUND),
    to = at + length + AROUND;
  const piece = text.slice(from, to).replace(/\s+/g, ' ').trim();
  return `${from ? '…' : ''}${piece}${to < text.length ? '…' : ''}`;
}
