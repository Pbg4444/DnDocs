import fs from 'node:fs';
import { parse } from 'yaml';

export const DEFAULTS = {
  security: {
    master_password: '',
    ask_password_for_creating_docs: false,
    ask_password_for_editing_docs: false,
    ask_password_for_viewing_homepage: false,
    document_specific_security: true,
    ask_password_for_editing_document_security: true,
  },
};

// Missing file or keys fall back to DEFAULTS. Mistakes stop the server with a clear message:
// a security option silently ignored would be worse than not starting.
export function loadConfig(file = process.env.CONFIG || 'config.yaml') {
  let raw = {};
  try { raw = parse(fs.readFileSync(file, 'utf8')) || {}; }
  catch (e) { if (e.code !== 'ENOENT') throw new Error(`config: cannot read ${file}: ${e.message}`); }

  const security = { ...DEFAULTS.security };
  const given = raw.security || {};
  for (const [key, value] of Object.entries(given)) {
    if (!(key in security)) { console.warn(`config: unknown option security.${key} (ignored)`); continue; }
    const want = typeof security[key];
    const v = key === 'master_password' && (typeof value === 'number') ? String(value) : (value ?? security[key]);
    if (typeof v !== want) throw new Error(`config: security.${key} must be ${want === 'string' ? 'text' : 'true or false'}`);
    security[key] = v;
  }
  if (!security.master_password) {
    for (const key of ['ask_password_for_creating_docs', 'ask_password_for_editing_docs', 'ask_password_for_viewing_homepage']) {
      if (security[key]) throw new Error(`config: security.${key} is on, but security.master_password is empty`);
    }
  }
  return Object.freeze({ security: Object.freeze(security) });
}
