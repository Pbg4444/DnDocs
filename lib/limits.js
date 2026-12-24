// Counts what each visitor does within a time window. In memory: a restart forgets it.
export function limiter(max, windowMs = 60 * 60e3) {
  const seen = new Map(); // visitor -> { n, reset }
  return {
    // Take before doing the work, so that requests sent all at once cannot all slip through.
    take(ip) {
      const key = visitor(ip),
        now = Date.now();
      if (seen.size > 1000) for (const [k, v] of seen) if (v.reset <= now) seen.delete(k);
      let v = seen.get(key);
      if (!v || v.reset <= now) seen.set(key, (v = { n: 0, reset: now + windowMs }));
      if (max && v.n >= max) return false; // 0 = no limit
      v.n++;
      return true;
    },
    giveBack(ip) {
      const v = seen.get(visitor(ip));
      if (v?.n) v.n--;
    },
  };
}

// One IPv6 connection usually has a whole /64 of addresses to choose from: that is one visitor.
export function visitor(ip = '') {
  if (!ip.includes(':') || ip.includes('.')) return ip; // IPv4, also when written as ::ffff:1.2.3.4
  const [head, tail] = ip.split('::').map((part) => part.split(':').filter(Boolean));
  const groups = tail ? [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail] : head;
  return groups.slice(0, 4).join(':');
}
