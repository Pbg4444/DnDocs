// Which documents link to another one: [[id]], [text](/id), or the full address.
export function linksTo(docs, ids, host = '') {
  const site = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const link = new RegExp(`(?:\\[\\[|\\]\\(/${site && `|://${site}/`})(?:${ids.join('|')})(?![a-z0-9-])`, 'i');
  return docs.filter((d) => !ids.includes(d.id) && link.test(d.content));
}
