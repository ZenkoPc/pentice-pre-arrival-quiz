import { BlockList, isIPv4, isIPv6 } from 'node:net';

// Addresses a rules fetch must never reach: loopback, private networks,
// link-local (cloud metadata at 169.254.169.254), and other reserved ranges.
// Keeps a registered rules URL from turning the server into a proxy for
// internal services (SSRF). No IPv4-mapped (::ffff:0:0/96) rule: BlockList
// already checks a mapped address against the IPv4 rules, and such a rule
// would also match every plain IPv4 address.

const reserved = new BlockList();

const IPV4_RANGES: [string, number][] = [
  ['0.0.0.0', 8], // "this network", including 0.0.0.0
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, broadcast
];

const IPV6_RANGES: [string, number][] = [
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  ['64:ff9b::', 96], // NAT64: same
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
];

for (const [network, prefix] of IPV4_RANGES)
  reserved.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of IPV6_RANGES)
  reserved.addSubnet(network, prefix, 'ipv6');

/** True for a private or reserved address, and for anything that is not an IP. */
export function isPrivateAddress(ip: string): boolean {
  if (isIPv4(ip)) return reserved.check(ip, 'ipv4');
  if (isIPv6(ip)) return reserved.check(ip, 'ipv6');
  return true;
}
