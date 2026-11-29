import { describe, expect, it } from 'vitest';
import { parseSafeHttpUrl } from '@stripe-to-epay/shared';
import {
  isPrivateOrReservedIp,
  matchesAllowedDomains,
  resolveAndValidateOutboundUrl,
  validateMerchantCallbackUrl,
} from './url-security.js';

describe('url-security', () => {
  it('parseSafeHttpUrl allows only http/https without embedded credentials', () => {
    expect(parseSafeHttpUrl('https://shop.example.com/return?a=1')).toBe('https://shop.example.com/return?a=1');
    expect(parseSafeHttpUrl('http://shop.example.com/cb')).toBe('http://shop.example.com/cb');
    expect(parseSafeHttpUrl("javascript:document.title='pwned'//")).toBeNull();
    expect(parseSafeHttpUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(parseSafeHttpUrl('https://user:pass@shop.example.com/cb')).toBeNull();
    expect(parseSafeHttpUrl('')).toBeNull();
  });

  it('detects private, loopback, link-local, metadata, and IPv4-mapped IPv6 addresses', () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('10.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('172.16.5.4')).toBe(true);
    expect(isPrivateOrReservedIp('192.168.1.1')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('100.64.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('fc00::1')).toBe(true);
    expect(isPrivateOrReservedIp('fe80::1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:7f00:1')).toBe(true);

    expect(isPrivateOrReservedIp('93.184.216.34')).toBe(false);
    expect(isPrivateOrReservedIp('2606:4700:4700::1111')).toBe(false);
  });

  it('matches exact and wildcard allowedDomains accurately', () => {
    expect(matchesAllowedDomains('shop.example.com', null)).toBe(true);
    expect(matchesAllowedDomains('shop.example.com', 'shop.example.com')).toBe(true);
    expect(matchesAllowedDomains('sub.example.com', '*.example.com')).toBe(true);
    expect(matchesAllowedDomains('a.b.example.com', '*.example.com')).toBe(true);
    expect(matchesAllowedDomains('example.com', '*.example.com')).toBe(false);
    expect(matchesAllowedDomains('evil-example.com', '*.example.com')).toBe(false);
    expect(matchesAllowedDomains('evil.com', 'shop.example.com, *.example.com')).toBe(false);
  });

  it('validates merchant callback URLs against scheme, private IPs, ports, and allowedDomains', () => {
    expect(
      validateMerchantCallbackUrl('https://shop.example.com/notify', 'notify_url', {
        allowedDomains: 'shop.example.com',
      }),
    ).toBe('https://shop.example.com/notify');

    expect(() =>
      validateMerchantCallbackUrl('javascript:alert(1)', 'return_url', { allowEmpty: true }),
    ).toThrow(/http\/https/);

    expect(() =>
      validateMerchantCallbackUrl('http://127.0.0.1/admin', 'notify_url'),
    ).toThrow(/私有或本地|本地或私有/);

    expect(() =>
      validateMerchantCallbackUrl('https://shop.example.com:8443/notify', 'notify_url'),
    ).toThrow(/80 或 443/);

    expect(() =>
      validateMerchantCallbackUrl('https://other.example.net/notify', 'notify_url', {
        allowedDomains: '*.example.com',
      }),
    ).toThrow(/白名单/);
  });

  it('rejects DNS answers resolving to private IPs in resolveAndValidateOutboundUrl', async () => {
    await expect(
      resolveAndValidateOutboundUrl('https://rebind.example.com/notify', {
        lookup: async () => [{ address: '10.0.0.8', family: 4 }],
      }),
    ).rejects.toThrow(/私有或保留 IP/);

    const resolved = await resolveAndValidateOutboundUrl('https://shop.example.com/notify', {
      allowedDomains: '*.example.com',
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    expect(resolved.resolvedAddress).toBe('93.184.216.34');
    expect(resolved.family).toBe(4);
  });
});
