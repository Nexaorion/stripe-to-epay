import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { getEnv } from '../env.js';
import { hmacSha256Hex, timingSafeStringEqual } from './crypto.js';
import { PublicError } from './errors.js';

const PRIVATE_IP_BLOCKLIST = new net.BlockList();
// IPv4 private, loopback, link-local, CGNAT, documentation, multicast, and reserved ranges
PRIVATE_IP_BLOCKLIST.addSubnet('0.0.0.0', 8, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('10.0.0.0', 8, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('100.64.0.0', 10, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('127.0.0.0', 8, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('169.254.0.0', 16, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('172.16.0.0', 12, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('192.0.0.0', 24, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('192.0.2.0', 24, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('192.168.0.0', 16, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('198.18.0.0', 15, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('198.51.100.0', 24, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('203.0.113.0', 24, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('224.0.0.0', 4, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('240.0.0.0', 4, 'ipv4');
PRIVATE_IP_BLOCKLIST.addAddress('255.255.255.255', 'ipv4');

// IPv6 unspecified, loopback, NAT64, discard, documentation, ULA, link-local, multicast
PRIVATE_IP_BLOCKLIST.addAddress('::', 'ipv6');
PRIVATE_IP_BLOCKLIST.addAddress('::1', 'ipv6');
PRIVATE_IP_BLOCKLIST.addSubnet('64:ff9b::', 96, 'ipv6');
PRIVATE_IP_BLOCKLIST.addSubnet('100::', 64, 'ipv6');
PRIVATE_IP_BLOCKLIST.addSubnet('2001:db8::', 32, 'ipv6');
PRIVATE_IP_BLOCKLIST.addSubnet('fc00::', 7, 'ipv6');
PRIVATE_IP_BLOCKLIST.addSubnet('fe80::', 10, 'ipv6');
PRIVATE_IP_BLOCKLIST.addSubnet('ff00::', 8, 'ipv6');

function stripIpBrackets(host: string): string {
  const lower = host.trim().toLowerCase();
  return lower.startsWith('[') && lower.endsWith(']') ? lower.slice(1, -1) : lower;
}

function extractIpv4FromMappedIpv6(ip: string): string | null {
  const lower = ip.toLowerCase();
  if (lower.startsWith('::ffff:')) {
    const tail = lower.slice('::ffff:'.length);
    if (net.isIPv4(tail)) {
      return tail;
    }
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
    if (hexMatch) {
      const hi = Number.parseInt(hexMatch[1]!, 16);
      const lo = Number.parseInt(hexMatch[2]!, 16);
      return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    }
  }
  return null;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const cleaned = stripIpBrackets(rawIp).split('%')[0] ?? '';
  const kind = net.isIP(cleaned);
  if (kind === 0) return false;
  if (kind === 4) {
    return PRIVATE_IP_BLOCKLIST.check(cleaned, 'ipv4');
  }
  const mappedIpv4 = extractIpv4FromMappedIpv6(cleaned);
  if (mappedIpv4 && PRIVATE_IP_BLOCKLIST.check(mappedIpv4, 'ipv4')) {
    return true;
  }
  return PRIVATE_IP_BLOCKLIST.check(cleaned, 'ipv6');
}

function normalizeHostname(hostname: string): string {
  return stripIpBrackets(hostname).replace(/\.+$/, '');
}

export function matchesAllowedDomains(hostname: string, allowedDomains?: string | null): boolean {
  if (!allowedDomains || !allowedDomains.trim()) return true;
  const rules = allowedDomains
    .split(/[\s,;]+/)
    .map((entry) => entry.trim().toLowerCase().replace(/\.+$/, ''))
    .filter(Boolean);
  if (rules.length === 0) return true;

  const target = normalizeHostname(hostname);
  if (!target) return false;

  return rules.some((rule) => {
    if (rule.startsWith('*.')) {
      const suffix = rule.slice(2);
      if (!suffix) return false;
      return target.endsWith(`.${suffix}`) && target.length > suffix.length + 1;
    }
    return target === rule;
  });
}

function isDisallowedHostnameLiteral(hostname: string): boolean {
  const normalized = normalizeHostname(hostname);
  if (!normalized) return true;
  if (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized.endsWith('.local') ||
    normalized.endsWith('.internal')
  ) {
    return true;
  }
  return net.isIP(normalized) !== 0 && isPrivateOrReservedIp(normalized);
}

function assertAllowedPort(url: URL): void {
  if (url.port && url.port !== '80' && url.port !== '443') {
    throw new PublicError('notify_url 仅允许使用 80 或 443 端口');
  }
}

export function buildTestNotifySinkToken(outTradeNo: string): string {
  return hmacSha256Hex(getEnv().appEncryptionKey, `test-notify-sink:${outTradeNo}`);
}

export function verifyTestNotifySinkToken(outTradeNo: string, token: string | undefined | null): boolean {
  if (!outTradeNo || !token) return false;
  const expected = buildTestNotifySinkToken(outTradeNo);
  return timingSafeStringEqual(token.trim(), expected);
}

export function isSignedTestNotifySinkUrl(
  rawUrl: string,
  publicUrl: string,
  outTradeNo?: string,
): boolean {
  try {
    const target = new URL(rawUrl);
    const pub = new URL(publicUrl);
    if (target.origin !== pub.origin || target.pathname !== '/api/test-notify-sink') {
      return false;
    }
    if (outTradeNo !== undefined) {
      return verifyTestNotifySinkToken(outTradeNo, target.searchParams.get('sink_token'));
    }
    return Boolean(target.searchParams.get('sink_token'));
  } catch {
    return false;
  }
}

export function validateMerchantCallbackUrl(
  raw: string,
  field: 'notify_url' | 'return_url',
  options?: {
    allowEmpty?: boolean;
    allowedDomains?: string | null;
    isInternalTestSink?: boolean;
  },
): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    if (options?.allowEmpty) return '';
    throw new PublicError(`${field} 不能为空`);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new PublicError(`${field} 格式无效`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new PublicError(`${field} 仅支持 http/https 协议`);
  }
  if (parsed.username || parsed.password) {
    throw new PublicError(`${field} 不允许包含认证凭据`);
  }

  if (!options?.isInternalTestSink) {
    if (!matchesAllowedDomains(parsed.hostname, options?.allowedDomains)) {
      throw new PublicError(`${field} 域名不在商户允许的白名单内`);
    }
    if (field === 'notify_url') {
      assertAllowedPort(parsed);
      if (isDisallowedHostnameLiteral(parsed.hostname)) {
        throw new PublicError('notify_url 不允许指向本地或私有网络地址');
      }
    }
  }

  return parsed.toString();
}

export interface ValidatedOutboundTarget {
  url: URL;
  resolvedAddress: string;
  family: 4 | 6;
  isInternalTestSink: boolean;
}

export async function resolveAndValidateOutboundUrl(
  rawUrl: string,
  options?: {
    allowedDomains?: string | null;
    allowInternalTestSink?: { publicUrl: string; outTradeNo: string };
    lookup?: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
  },
): Promise<ValidatedOutboundTarget> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new PublicError('回调地址格式无效');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new PublicError('回调地址仅支持 http/https 协议');
  }
  if (parsed.username || parsed.password) {
    throw new PublicError('回调地址不允许包含认证凭据');
  }

  const isInternalTestSink = Boolean(
    options?.allowInternalTestSink &&
      isSignedTestNotifySinkUrl(
        parsed.toString(),
        options.allowInternalTestSink.publicUrl,
        options.allowInternalTestSink.outTradeNo,
      ),
  );

  const cleanHost = normalizeHostname(parsed.hostname);
  if (!isInternalTestSink) {
    assertAllowedPort(parsed);
    if (!matchesAllowedDomains(cleanHost, options?.allowedDomains)) {
      throw new PublicError('回调域名不在商户允许的白名单内');
    }
    if (
      cleanHost === 'localhost' ||
      cleanHost.endsWith('.localhost') ||
      cleanHost.endsWith('.local') ||
      cleanHost.endsWith('.internal')
    ) {
      throw new PublicError('禁止向本地或内网域名发起回调请求');
    }
  }

  const ipKind = net.isIP(cleanHost);
  if (ipKind === 4 || ipKind === 6) {
    if (!isInternalTestSink && isPrivateOrReservedIp(cleanHost)) {
      throw new PublicError('禁止向私有或保留 IP 地址发起回调请求');
    }
    return {
      url: parsed,
      resolvedAddress: cleanHost,
      family: ipKind,
      isInternalTestSink,
    };
  }

  const lookupFn =
    options?.lookup ??
    ((hostname: string) => dns.promises.lookup(hostname, { all: true, verbatim: true }));
  const records = await lookupFn(cleanHost);
  if (!records || records.length === 0) {
    throw new Error(`DNS resolution returned no addresses for ${cleanHost}`);
  }

  if (!isInternalTestSink) {
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        throw new PublicError('禁止向解析为私有或保留 IP 的地址发起回调请求');
      }
    }
  }

  const first = records[0]!;
  const family: 4 | 6 = first.family === 6 || net.isIP(first.address) === 6 ? 6 : 4;
  return {
    url: parsed,
    resolvedAddress: first.address,
    family,
    isInternalTestSink,
  };
}

function sendPinnedRequest(
  target: ValidatedOutboundTarget,
  method: 'GET' | 'POST',
  headers: Record<string, string>,
  body: string | undefined,
  timeoutMs: number,
  maxResponseBytes: number,
): Promise<{ status: number; location?: string; bodyText: string }> {
  return new Promise((resolve, reject) => {
    const client = target.url.protocol === 'https:' ? https : http;
    const req = client.request(
      target.url,
      {
        method,
        headers,
        timeout: timeoutMs,
        servername: target.url.protocol === 'https:' ? normalizeHostname(target.url.hostname) : undefined,
        lookup: ((
          _hostname: string,
          opts: dns.LookupOptions | ((err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void),
          cb?: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void,
        ) => {
          const callback = typeof opts === 'function' ? opts : cb!;
          const all = typeof opts === 'object' && opts !== null && Boolean(opts.all);
          if (all) {
            callback(null, [{ address: target.resolvedAddress, family: target.family }]);
          } else {
            callback(null, target.resolvedAddress, target.family);
          }
        }) as unknown as typeof dns.lookup,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let received = 0;
        let truncated = false;

        res.on('data', (chunk: Buffer) => {
          if (truncated) return;
          const remaining = maxResponseBytes - received;
          if (chunk.length > remaining) {
            if (remaining > 0) {
              chunks.push(chunk.subarray(0, remaining));
              received += remaining;
            }
            truncated = true;
            res.destroy();
            return;
          }
          chunks.push(chunk);
          received += chunk.length;
        });

        const finish = () => {
          const rawLocation = res.headers.location;
          const location = Array.isArray(rawLocation) ? rawLocation[0] : rawLocation;
          resolve({
            status: res.statusCode ?? 0,
            location,
            bodyText: Buffer.concat(chunks).toString('utf8'),
          });
        };

        res.on('end', finish);
        res.on('close', () => {
          if (truncated) finish();
        });
        res.on('error', reject);
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
    });
    req.on('error', reject);

    if (body && method === 'POST') {
      req.write(body);
    }
    req.end();
  });
}

export async function safeOutboundRequest(
  rawUrl: string,
  init: {
    method: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
    maxRedirects?: number;
    maxResponseBytes?: number;
  },
  options?: {
    allowedDomains?: string | null;
    allowInternalTestSink?: { publicUrl: string; outTradeNo: string };
    lookup?: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
  },
): Promise<{ status: number; bodyText: string }> {
  const timeoutMs = init.timeoutMs ?? 10_000;
  const maxRedirects = init.maxRedirects ?? 3;
  const maxResponseBytes = init.maxResponseBytes ?? 64 * 1024;
  const deadline = Date.now() + timeoutMs;

  let currentUrl = rawUrl;
  let currentMethod: 'GET' | 'POST' = init.method;
  let currentBody = init.body;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const remainingMs = Math.max(500, deadline - Date.now());
    const target = await resolveAndValidateOutboundUrl(currentUrl, options);

    const headers: Record<string, string> = { ...(init.headers ?? {}) };
    if (currentMethod === 'GET') {
      delete headers['Content-Type'];
      delete headers['content-type'];
      delete headers['Content-Length'];
      delete headers['content-length'];
    } else if (currentBody !== undefined) {
      headers['Content-Length'] = String(Buffer.byteLength(currentBody));
    }

    const res = await sendPinnedRequest(
      target,
      currentMethod,
      headers,
      currentBody,
      remainingMs,
      maxResponseBytes,
    );

    if (res.status >= 300 && res.status < 400 && res.location) {
      if (hop === maxRedirects) {
        throw new Error('Too many redirects during outbound callback');
      }
      currentUrl = new URL(res.location, target.url).toString();
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && currentMethod === 'POST')) {
        currentMethod = 'GET';
        currentBody = undefined;
      }
      continue;
    }

    return { status: res.status, bodyText: res.bodyText };
  }

  throw new Error('Outbound request failed');
}
