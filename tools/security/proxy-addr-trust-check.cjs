// GHSA-jqcg-44mw-7w3h: test the actual package's forwarded-address trust boundary.
// An optional module path lets the same check reproduce the old package before upgrading.
const assert = require('node:assert/strict');
const path = require('node:path');
const proxyPath = process.argv[2] ? path.resolve(process.argv[2]) : require.resolve('proxy-addr');
const proxyaddr = require(proxyPath);
const { version } = require(path.join(path.dirname(proxyPath), 'package.json'));
const forwarded = '203.0.113.99';
const cases = [
  ['trusted IPv4', '10.1.2.3', '10.0.0.0/8', forwarded],
  ['untrusted IPv4', '198.51.100.23', '10.0.0.0/8', '198.51.100.23'],
  ['trusted IPv6', '2001:db8:1::2', '2001:db8::/32', forwarded],
  ['untrusted IPv6', '2001:db9::2', '2001:db8::/32', '2001:db9::2'],
  ['trusted mapped IPv4 subnet', '10.1.2.3', '::ffff:10.0.0.0/104', forwarded],
  ['untrusted mapped IPv4 subnet', '198.51.100.23', '::ffff:10.0.0.0/104', '198.51.100.23'],
  ['short mapped subnet cannot trust attacker XFF', '198.51.100.23', '::ffff:10.0.0.0/8', '198.51.100.23'],
  ['IPv6 zero-leading subnet cannot trust IPv4 attacker XFF', '198.51.100.23', '::/1', '198.51.100.23'],
];
const observations = cases.map(([name, remoteAddress, subnet, expected]) => {
  const req = { socket: { remoteAddress }, headers: { 'x-forwarded-for': forwarded } };
  return { name, remoteAddress, subnet, expected, actual: proxyaddr(req, proxyaddr.compile(subnet)) };
});
console.log(JSON.stringify({ version, observations }));
for (const row of observations) assert.equal(row.actual, row.expected, row.name);
assert.equal(version, '2.0.8', 'the tested package must be the pinned security fix');
