// Process-local fixture DNS only. Preserve product host/port allowlists and real HTTP responses.
const dns = require('node:dns');
const allowed = new Set(['api-gateway-core', 'api-gateway-alerts','runtime-config-controller']);
const original = dns.lookup;
dns.lookup = function (hostname, options, callback) {
  if (!allowed.has(hostname)) return original.apply(this, arguments);
  if (typeof options === 'function') { callback = options; options = {}; }
  const all = typeof options === 'object' && options?.all;
  queueMicrotask(() => all ? callback(null, [{ address: '127.0.0.1', family: 4 }]) : callback(null, '127.0.0.1', 4));
};
const originalPromise = dns.promises.lookup.bind(dns.promises);
dns.promises.lookup = async (hostname, options) => allowed.has(hostname)
  ? options?.all ? [{ address: '127.0.0.1', family: 4 }] : { address: '127.0.0.1', family: 4 }
  : originalPromise(hostname, options);
