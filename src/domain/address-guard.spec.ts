import { describe, expect, it } from 'vitest';
import { isPrivateAddress } from './address-guard.js';

describe('isPrivateAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.20.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
    '::1',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
    'not-an-ip',
  ])('refuses %s', (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each(['8.8.8.8', '185.199.108.133', '2606:4700::1111'])(
    'allows the public address %s',
    (ip) => {
      expect(isPrivateAddress(ip)).toBe(false);
    },
  );
});
