// Search over the documents as they are on disk: every word has to occur somewhere in the name, id or text.
const AROUND = 60; // characters of context on both sides of a hit

export const words = (query) =>
  String(query || '')
    .slice(0, 200)
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

// The documents that match, those whose name or id already does first; otherwise in the order given.
export function search(docs, query) {
  const wanted = words(query);
  const inTitle = [],
    inText = [];
  for (const doc of docs) {
    const title = `${doc.name}\n${doc.id}`.toLowerCase();
    const missing = wanted.filter((w) => !title.includes(w));
    if (!missing.length) inTitle.push(doc);
    else {
      const text = doc.content.toLowerCase();
      if (missing.every((w) => text.includes(w)))
        inText.push({ ...doc, snippet: around(doc.content, text.indexOf(missing[0]), missing[0].length) });
    }
  }
  return [...inTitle, ...inText];
}

function around(text, at, length) {
  const from = Math.max(0, at - AROUND),
    to = at + length + AROUND;
  const piece = text.slice(from, to).replace(/\s+/g, ' ').trim();
  return `${from ? '…' : ''}${piece}${to < text.length ? '…' : ''}`;
}
