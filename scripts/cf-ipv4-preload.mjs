import dns from "node:dns";

const origLookup = dns.lookup.bind(dns);
dns.lookup = function patchedLookup(hostname, options, callback) {
  if (typeof options === "function") {
    return origLookup(hostname, { family: 4 }, options);
  }
  if (options && options.all) {
    return origLookup(hostname, { ...options, family: 0, verbatim: false }, (err, addresses) => {
      if (err) return callback(err, addresses);
      const v4 = (addresses || []).filter(a => a.family === 4);
      callback(null, v4.length ? v4 : addresses);
    });
  }
  const opts = typeof options === "number" ? { family: 4 } : { ...(options || {}), family: 4 };
  return origLookup(hostname, opts, callback);
};

const origFetch = globalThis.fetch;
globalThis.fetch = async function resilientFetch(input, init = {}) {
  const headers = new Headers(input instanceof Request ? input.headers : undefined);
  if (init.headers) {
    new Headers(init.headers).forEach((value, key) => headers.set(key, value));
  }
  headers.set("connection", "close");
  let lastError;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const res = await origFetch(input, { ...init, headers });
      if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < 5) {
        await new Promise(r => setTimeout(r, 600 * (attempt + 1)));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < 5) await new Promise(r => setTimeout(r, 600 * (attempt + 1)));
    }
  }
  throw lastError;
};
