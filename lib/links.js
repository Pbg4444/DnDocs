// Whether a document links to one of `ids`: [[id]], [text](/id), or the full address.
export function linksTo(ids, host = '') {
  const site = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const link = new RegExp(`(?:\\[\\[|\\]\\(/${site && `|://${site}/`})(?:${ids.join('|')})(?![a-z0-9-])`, 'i');
  return ({ id, content }) => !ids.includes(id) && link.test(content);
}
