#!/usr/bin/env node
/**
 * Enterprise Code Factory — SSRF & Workspace Path Guard (Zero Dependencies)
 *
 * Enforces http(s)-only URLs, credential stripping, DNS-resolved IPv4/IPv6/IPv4-mapped
 * blocklists (loopback, RFC1918, CGNAT, ULA, link-local / cloud metadata 169.254.169.254),
 * explicit --allow-local scoping for loopback dev servers, and workspace-confined output paths.
 */

import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export class GuardError extends Error {
  constructor(code, message, exitCode = 1) {
    super(message);
    this.name = 'GuardError';
    this.code = code;
    this.exitCode = exitCode;
  }
}

async function defaultLookup(hostname, options) {
  return dns.lookup(hostname, options);
}

/**
 * Validates URL syntax, enforces http/https scheme, and rejects embedded credentials.
 */
export function validateUrlSyntax(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new GuardError('CONFIG_ERROR', 'URL must be a non-empty string.', 2);
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new GuardError('CONFIG_ERROR', `Invalid URL syntax: "${rawUrl}"`, 2);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new GuardError(
      'SSRF_BLOCKED',
      `Refusing non-http(s) URL scheme "${parsed.protocol}" in "${rawUrl}".`,
      1
    );
  }
  if (parsed.username || parsed.password) {
    throw new GuardError(
      'SSRF_BLOCKED',
      'Refusing URL with embedded credentials (username/password).',
      1
    );
  }
  if (!parsed.hostname) {
    throw new GuardError('CONFIG_ERROR', `URL is missing a hostname: "${rawUrl}"`, 2);
  }
  return parsed;
}

function parseIpv4(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    value = (value * 256) + n;
  }
  return value >>> 0;
}

function inCidr4(ipNum, baseStr, prefixLen) {
  const base = parseIpv4(baseStr);
  if (base === null) return false;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipNum & mask) === (base & mask);
}

function classifyIpv4(ip) {
  const num = parseIpv4(ip);
  if (num === null) return 'invalid';
  if (inCidr4(num, '127.0.0.0', 8)) return 'loopback';
  if (inCidr4(num, '169.254.0.0', 16)) return 'metadata-or-link-local';
  if (inCidr4(num, '0.0.0.0', 8)) return 'unspecified';
  if (inCidr4(num, '10.0.0.0', 8)) return 'private-rfc1918';
  if (inCidr4(num, '172.16.0.0', 12)) return 'private-rfc1918';
  if (inCidr4(num, '192.168.0.0', 16)) return 'private-rfc1918';
  if (inCidr4(num, '100.64.0.0', 10)) return 'cgnat';
  if (inCidr4(num, '224.0.0.0', 4)) return 'multicast';
  if (inCidr4(num, '240.0.0.0', 4)) return 'reserved';
  return 'public';
}

function expandIpv6(rawIp) {
  let ip = rawIp.trim().toLowerCase();
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1);
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) ip = ip.slice(0, zoneIdx);

  // Handle embedded IPv4 suffix (e.g., ::ffff:169.254.169.254)
  const lastColon = ip.lastIndexOf(':');
  if (lastColon !== -1 && ip.slice(lastColon + 1).includes('.')) {
    const v4Part = ip.slice(lastColon + 1);
    const v4Num = parseIpv4(v4Part);
    if (v4Num === null) return null;
    const hi = ((v4Num >>> 16) & 0xffff).toString(16);
    const lo = (v4Num & 0xffff).toString(16);
    ip = `${ip.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && left.length !== 8) return null;
  if (halves.length === 2 && missing < 1) return null;

  const full = halves.length === 2
    ? [...left, ...Array(missing).fill('0'), ...right]
    : left;
  if (full.length !== 8) return null;

  const groups = [];
  for (const g of full) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    groups.push(Number.parseInt(g, 16));
  }
  return groups;
}

function classifyIpv6(rawIp) {
  const g = expandIpv6(rawIp);
  if (!g) return 'invalid';

  const allZeroPrefix = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0;
  // Unspecified ::
  if (allZeroPrefix && g[5] === 0 && g[6] === 0 && g[7] === 0) return 'unspecified';
  // Loopback ::1
  if (allZeroPrefix && g[5] === 0 && g[6] === 0 && g[7] === 1) return 'loopback';
  // IPv4-mapped ::ffff:0:0/96 -> unwrap to IPv4 classification
  if (allZeroPrefix && g[5] === 0xffff) {
    const a = (g[6] >>> 8) & 0xff;
    const b = g[6] & 0xff;
    const c = (g[7] >>> 8) & 0xff;
    const d = g[7] & 0xff;
    return classifyIpv4(`${a}.${b}.${c}.${d}`);
  }
  // IPv4-compatible ::/96 (deprecated, non-:: and non-::1)
  if (allZeroPrefix && g[5] === 0) return 'ipv4-compatible';
  // IPv4-translated ::ffff:0:0:0/96 (0:0:0:0:ffff:0:a.b.c.d)
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0xffff && g[5] === 0) {
    return 'ipv4-translated';
  }
  // NAT64 well-known (64:ff9b::/96) and local-use (64:ff9b:1::/48)
  if (g[0] === 0x0064 && g[1] === 0xff9b && ((g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) || g[2] === 1)) {
    return 'nat64';
  }
  // ULA fc00::/7
  if ((g[0] & 0xfe00) === 0xfc00) return 'private-ula';
  // Link-local fe80::/10
  if ((g[0] & 0xffc0) === 0xfe80) return 'metadata-or-link-local';
  // Deprecated site-local fec0::/10
  if ((g[0] & 0xffc0) === 0xfec0) return 'site-local';
  // Multicast ff00::/8
  if ((g[0] & 0xff00) === 0xff00) return 'multicast';
  return 'public';
}

/**
 * Classifies an IPv4 or IPv6 address and determines whether it is blocked.
 */
export function isBlockedIp(rawIp, { allowLoopback = false } = {}) {
  if (typeof rawIp !== 'string' || !rawIp.trim()) {
    return { blocked: true, reason: 'invalid' };
  }
  const stripped = rawIp.trim().replace(/^\[|\]$/g, '');
  const kind = stripped.includes(':') ? classifyIpv6(stripped) : classifyIpv4(stripped);
  if (kind === 'public') return { blocked: false, reason: 'public' };
  if (kind === 'loopback') {
    return { blocked: !allowLoopback, reason: 'loopback' };
  }
  return { blocked: true, reason: kind };
}

export function isLoopbackHostname(hostname) {
  const h = String(hostname ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === 'localhost.' || h === '::1') return true;
  if (net.isIP(h) === 4) return classifyIpv4(h) === 'loopback';
  if (net.isIP(h) === 6) return classifyIpv6(h) === 'loopback';
  return false;
}

/**
 * Validates a URL and resolves its hostname via DNS, blocking any private,
 * metadata, or unauthorized loopback IP address.
 */
export async function assertSafeUrl(rawUrl, options = {}) {
  const { allowLocal = false, lookupFn = defaultLookup } = options;
  const parsed = validateUrlSyntax(rawUrl);
  const bareHost = parsed.hostname.replace(/^\[|\]$/g, '');
  const allowLoopback = Boolean(allowLocal) && isLoopbackHostname(bareHost);

  let records;
  const literalKind = net.isIP(bareHost);
  if (literalKind === 4 || literalKind === 6) {
    records = [{ address: bareHost, family: literalKind }];
  } else {
    try {
      records = await lookupFn(bareHost, { all: true, verbatim: true });
    } catch (err) {
      throw new GuardError(
        'SSRF_BLOCKED',
        `DNS resolution failed for "${bareHost}": ${err?.message ?? String(err)}`,
        1
      );
    }
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new GuardError('SSRF_BLOCKED', `DNS returned no addresses for "${bareHost}".`, 1);
  }

  const resolvedIps = [];
  for (const rec of records) {
    const addr = typeof rec === 'string' ? rec : rec?.address;
    const verdict = isBlockedIp(addr, { allowLoopback });
    if (verdict.blocked) {
      throw new GuardError(
        'SSRF_BLOCKED',
        `Blocked target "${parsed.href}": resolved IP "${addr}" is forbidden (${verdict.reason}).`,
        1
      );
    }
    resolvedIps.push(addr);
  }

  return { url: parsed, resolvedIps };
}

function resolveNearestRealpath(targetPath, depth = 0) {
  if (depth > 20) {
    throw new GuardError('CONFIG_ERROR', 'Too many symlink hops resolving --out-dir.', 2);
  }
  let current = path.resolve(targetPath);
  const tail = [];
  while (true) {
    let stat = null;
    try {
      stat = fs.lstatSync(current);
    } catch {
      stat = null;
    }
    if (stat) {
      if (stat.isSymbolicLink()) {
        const linkTarget = fs.readlinkSync(current);
        const nextBase = path.resolve(path.dirname(current), linkTarget);
        return resolveNearestRealpath(path.join(nextBase, ...tail), depth + 1);
      }
      const realBase = fs.realpathSync(current);
      return path.join(realBase, ...tail);
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    tail.unshift(path.basename(current));
    current = parent;
  }
  return path.join(current, ...tail);
}

/**
 * Ensures an output directory path stays strictly inside the workspace root
 * (blocking ".." traversal, null bytes, and live or dangling symlink escapes).
 */
export function confineOutDir(outDir, cwd = process.cwd()) {
  if (typeof outDir !== 'string' || !outDir.trim() || outDir.includes('\0')) {
    throw new GuardError('CONFIG_ERROR', '--out-dir must be a non-empty path without null bytes.', 2);
  }
  const realRoot = fs.realpathSync(path.resolve(cwd));
  const candidate = path.resolve(realRoot, outDir.trim());
  const resolvedCandidate = resolveNearestRealpath(candidate);
  const rel = path.relative(realRoot, resolvedCandidate);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new GuardError(
      'CONFIG_ERROR',
      `Refusing --out-dir "${outDir}": resolves outside workspace root "${realRoot}".`,
      2
    );
  }
  return resolvedCandidate;
}
