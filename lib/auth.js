// Passwords and sign-in tokens. No accounts and no sessions on the server: a correct password
// is exchanged for a signed token that the browser sends back with each request.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const b64 = (b) => Buffer.from(b).toString('base64url');
const unb64 = (s) => Buffer.from(s, 'base64url');
const DAY = 864e5;
const pwVersion = (stored) => crypto.createHash('sha256').update(stored).digest('hex').slice(0, 16);

export function createAuth({ dataDir, master }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const secretFile = path.join(dataDir, '.secret'); // signing key, survives restarts
  let secret = Buffer.alloc(0);
  try {
    secret = Buffer.from(fs.readFileSync(secretFile, 'utf8').trim(), 'hex');
  } catch {}
  if (secret.length !== 32) {
    secret = crypto.randomBytes(32);
    fs.writeFileSync(secretFile, secret.toString('hex'), { mode: 0o600 });
  }

  const hmac = (data) => crypto.createHmac('sha256', secret).update(data).digest();
  const masterVer = master ? hmac(`master:${master}`).toString('hex').slice(0, 16) : null; // changing the master password voids master tokens
  const sign = (payload) => {
    const body = b64(JSON.stringify(payload));
    return `${body}.${b64(hmac(`tok:${body}`))}`;
  };
  function verify(token) {
    const [body, sig] = String(token).split('.');
    if (!body || !sig) return null;
    const want = hmac(`tok:${body}`),
      got = unb64(sig);
    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
    try {
      const p = JSON.parse(unb64(body).toString());
      return p.e > Date.now() ? p : null;
    } catch {
      return null;
    }
  }

  const tries = new Map(); // ip -> { n, reset }: 8 wrong passwords per 10 minutes
  return {
    pwVersion,
    isMasterPassword: (pw) => !!master && crypto.timingSafeEqual(hmac(`pw:${pw}`), hmac(`pw:${master}`)),
    masterToken: () => sign({ t: 'm', v: masterVer, e: Date.now() + 30 * DAY }),
    docToken: (id, stored) => sign({ t: 'd', id, v: pwVersion(stored), e: Date.now() + 30 * DAY }), // a new password voids old tokens
    grants(header) {
      const g = { master: false, docs: {} };
      for (const tok of String(header || '')
        .split(',')
        .slice(0, 8)) {
        const p = verify(tok.trim());
        if (!p) continue;
        if (p.t === 'm' && masterVer && p.v === masterVer) g.master = true;
        else if (p.t === 'd' && typeof p.id === 'string') g.docs[p.id] = p.v;
      }
      return g;
    },
    async hash(pw) {
      const salt = crypto.randomBytes(16);
      return `scrypt$${b64(salt)}$${b64(await scrypt(pw, salt, 32))}`;
    },
    async check(pw, stored) {
      const [kind, s, k] = String(stored).split('$');
      if (kind !== 'scrypt' || !s || !k) return false;
      const want = unb64(k),
        got = await scrypt(pw, unb64(s), want.length);
      return crypto.timingSafeEqual(got, want);
    },
    // An attempt counts as wrong until it turns out right: guesses sent all at once must not all
    // pass the limit while the first ones are still being checked.
    attempt(ip) {
      const now = Date.now();
      if (tries.size > 1000) for (const [k, v] of tries) if (v.reset <= now) tries.delete(k);
      let t = tries.get(ip);
      if (!t || t.reset <= now) tries.set(ip, (t = { n: 0, reset: now + 10 * 60e3 }));
      if (t.n >= 8) return false;
      t.n++;
      return true;
    },
    wasRight(ip) {
      const t = tries.get(ip);
      if (t) t.n--;
    },
    // who edited, for the history: tells sessions apart without revealing anything about them
    sessionTag: (session) => hmac(`session:${session}`).toString('hex').slice(0, 12),
  };
}
