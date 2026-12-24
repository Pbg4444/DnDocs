import fs from 'node:fs';
import { parse } from 'yaml';

const SECURITY_DEFAULTS = {
  master_password: '',
  ask_password_for_creating_docs: false,
  ask_password_for_editing_docs: false,
  ask_password_for_viewing_homepage: false,
  ask_password_for_deleting_docs: true,
  document_specific_security: true,
  ask_password_for_editing_document_security: true,
};
const NEEDS_MASTER = [
  'ask_password_for_creating_docs',
  'ask_password_for_editing_docs',
  'ask_password_for_viewing_homepage',
];

// Missing file or keys fall back to the defaults. Mistakes stop the server with a clear message:
// a security option silently ignored would be worse than not starting.
export function loadConfig(file = process.env.CONFIG || 'config.yaml') {
  let raw = {};
  try {
    raw = parse(fs.readFileSync(file, 'utf8')) || {};
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(`config: cannot read ${file}: ${e.message}`, { cause: e });
  }

  const security = { ...SECURITY_DEFAULTS };
  for (const [key, given] of Object.entries(raw.security || {})) {
    if (!(key in security)) {
      console.warn(`config: unknown option security.${key} (ignored)`);
      continue;
    }
    let value = given ?? security[key];
    if (key === 'master_password' && typeof value === 'number') value = String(value); // unquoted digits in YAML
    const want = typeof security[key];
    if (typeof value !== want)
      throw new Error(`config: security.${key} must be ${want === 'string' ? 'text' : 'true or false'}`);
    security[key] = value;
  }
  const orphan = !security.master_password && NEEDS_MASTER.find((key) => security[key]);
  if (orphan) throw new Error(`config: security.${orphan} is on, but security.master_password is empty`);
  return { security };
}
