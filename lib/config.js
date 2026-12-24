import fs from 'node:fs';
import { parse } from 'yaml';

const DEFAULTS = {
  documents: {
    default_mode: 'view',
  },
  security: {
    master_password: '',
    ask_password_for_creating_docs: false,
    ask_password_for_editing_docs: false,
    ask_password_for_viewing_homepage: false,
    ask_password_for_deleting_docs: true,
    document_specific_security: true,
    ask_password_for_editing_document_security: true,
  },
  limits: {
    new_docs_per_hour: 30,
    image_size_mb: 5,
    images_per_hour: 60,
    images_total_mb: 1000,
  },
};
const PLACEHOLDER = 'admin'; // what config.default.yaml comes with
const CHOICES = { default_mode: ['view', 'split', 'edit'] };
const KINDS = { string: 'text', boolean: 'true or false', number: 'a number, 0 or more' };

// Missing file or keys fall back to the defaults. Mistakes stop the server with a clear message:
// a security option silently ignored would be worse than not starting.
export function loadConfig(file = process.env.CONFIG || 'config.yaml') {
  let raw = {};
  let missing = false;
  try {
    raw = parse(fs.readFileSync(file, 'utf8')) || {};
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(`config: cannot read ${file}: ${e.message}`, { cause: e });
    missing = true;
  }

  const config = structuredClone(DEFAULTS);
  for (const [section, options] of Object.entries(raw)) {
    if (!Object.hasOwn(config, section)) console.warn(`config: unknown section ${section} (ignored)`);
    else for (const [key, value] of Object.entries(options || {})) set(config[section], section, key, value);
  }
  const { security } = config;
  if (process.env.MASTER_PASSWORD) security.master_password = process.env.MASTER_PASSWORD;
  if (missing && !security.master_password)
    throw new Error(
      `config: there is no ${file}. Copy config.default.yaml to ${file} and change the master password in it.`,
    );
  if (missing) console.warn(`config: there is no ${file}, so every option has its default.`);
  if (!security.master_password.trim())
    throw new Error('config: no master password. Set security.master_password, or the variable MASTER_PASSWORD.');
  if (security.master_password === PLACEHOLDER)
    console.warn(`config: the master password is still "${PLACEHOLDER}", which anyone can guess. Please change it.`);
  return config;
}

function set(options, section, key, given) {
  if (!Object.hasOwn(options, key)) {
    console.warn(`config: unknown option ${section}.${key} (ignored)`);
    return;
  }
  let value = given ?? options[key];
  if (key === 'master_password' && typeof value === 'number') value = String(value); // unquoted digits in YAML
  const kind = typeof options[key];
  if (typeof value !== kind || (kind === 'number' && !(value >= 0)))
    throw new Error(`config: ${section}.${key} must be ${KINDS[kind]}`);
  if (CHOICES[key] && !CHOICES[key].includes(value))
    throw new Error(`config: ${section}.${key} must be one of: ${CHOICES[key].join(', ')}`);
  options[key] = value;
}
