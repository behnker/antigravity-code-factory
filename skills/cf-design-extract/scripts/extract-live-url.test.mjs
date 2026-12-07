import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  EXIT_CODES,
  UNTRUSTED_DATA_NOTICE,
  assembleResult,
  colorSchemeForBackground,
  filterCustomProperties,
  isSandboxLaunchError,
  normalizeColor,
  parseArgs,
  parseViewports,
  pickCard,
  pickPrimaryButton,
  runExtraction,
} from './extract-live-url.mjs';
import {
  GuardError,
  assertSafeUrl,
  confineOutDir,
  isBlockedIp,
  validateUrlSyntax,
} from './ssrf-guard.mjs';

const SCRIPT_PATH = fileURLToPath(new URL('./extract-live-url.mjs', import.meta.url));

test('parseArgs parses defaults, flags, and rejects missing/invalid arguments', () => {
  const def = parseArgs(['--url', 'https://example.com']);
  assert.equal(def.url, 'https://example.com');
  assert.equal(def.outDir, '.tmp/design-extract');
  assert.equal(def.allowLocal, false);
  assert.equal(def.timeout, 15000);
  assert.deepEqual(def.viewports.map((v) => v.width), [375, 768, 1440]);

  const custom = parseArgs([
    '--url', 'https://example.com',
    '--out-dir', '.tmp/shots',
    '--viewports', '375,1280',
    '--allow-local',
    '--timeout', '20000',
  ]);
  assert.equal(custom.outDir, '.tmp/shots');
  assert.equal(custom.allowLocal, true);
  assert.equal(custom.timeout, 20000);
  assert.deepEqual(custom.viewports, [
    { name: 'mobile', width: 375, height: 812 },
    { name: 'w1280', width: 1280, height: 900 },
  ]);

  assert.throws(() => parseArgs([]), /--url/);
  assert.throws(() => parseArgs(['--url', 'https://example.com', '--unknown']), /Unknown argument/);
  assert.throws(() => parseArgs(['--url', 'https://example.com', '--timeout', '500']), /1000 and 60000/);
  assert.throws(() => parseViewports('100'), /out of range/);
  assert.throws(() => parseViewports('375,400,500,600,700,800,900'), /between 1 and 6/);
});

test('validateUrlSyntax enforces http(s) only and rejects credentials', () => {
  assert.equal(validateUrlSyntax('https://example.com/a').protocol, 'https:');
  assert.equal(validateUrlSyntax('http://example.com').protocol, 'http:');
  assert.throws(
    () => validateUrlSyntax('file:///etc/passwd'),
    (err) => err instanceof GuardError && err.code === 'SSRF_BLOCKED'
  );
  assert.throws(
    () => validateUrlSyntax('javascript:alert(1)'),
    (err) => err instanceof GuardError && err.code === 'SSRF_BLOCKED'
  );
  assert.throws(
    () => validateUrlSyntax('https://user:pass@example.com'),
    (err) => err instanceof GuardError && err.code === 'SSRF_BLOCKED'
  );
  assert.throws(
    () => validateUrlSyntax('not-a-url'),
    (err) => err instanceof GuardError && err.code === 'CONFIG_ERROR' && err.exitCode === 2
  );
});

test('isBlockedIp blocks RFC1918, metadata, loopback, ULA, link-local, and IPv4-mapped IPv6', () => {
  const alwaysBlocked = [
    '169.254.169.254',
    '10.0.0.1',
    '172.16.0.5',
    '192.168.1.10',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::',
    'fe80::1',
    'fec0::1',
    'fc00::1',
    'fd12:3456::1',
    '64:ff9b::169.254.169.254',
    '64:ff9b:1::10.0.0.1',
    '::169.254.169.254',
    '::ffff:0:10.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:10.0.0.5',
  ];
  for (const ip of alwaysBlocked) {
    assert.equal(isBlockedIp(ip, { allowLoopback: false }).blocked, true, `${ip} must be blocked`);
    assert.equal(isBlockedIp(ip, { allowLoopback: true }).blocked, true, `${ip} must stay blocked even with allowLoopback`);
  }

  for (const lo of ['127.0.0.1', '127.0.1.1', '::1', '::ffff:127.0.0.1']) {
    assert.equal(isBlockedIp(lo, { allowLoopback: false }).blocked, true);
    assert.equal(isBlockedIp(lo, { allowLoopback: true }).blocked, false);
  }

  for (const pub of ['93.184.216.34', '1.1.1.1', '2606:2800:220:1:248:1893:25c8:1946']) {
    assert.equal(isBlockedIp(pub, { allowLoopback: false }).blocked, false);
  }
});

test('assertSafeUrl blocks private/metadata DNS records and scopes --allow-local strictly to loopback', async () => {
  const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];
  const ok = await assertSafeUrl('https://example.com', { lookupFn: publicDns });
  assert.deepEqual(ok.resolvedIps, ['93.184.216.34']);

  // DNS rebinding / dual-record pointing to metadata must fail
  const mixedDns = async () => [
    { address: '93.184.216.34', family: 4 },
    { address: '169.254.169.254', family: 4 },
  ];
  await assert.rejects(
    () => assertSafeUrl('https://evil.example', { lookupFn: mixedDns }),
    (err) => err.code === 'SSRF_BLOCKED'
  );

  // localhost blocked by default, allowed with --allow-local
  const localDns = async () => [{ address: '127.0.0.1', family: 4 }];
  await assert.rejects(
    () => assertSafeUrl('http://localhost:3000', { allowLocal: false, lookupFn: localDns }),
    (err) => err.code === 'SSRF_BLOCKED'
  );
  const localOk = await assertSafeUrl('http://localhost:3000', { allowLocal: true, lookupFn: localDns });
  assert.deepEqual(localOk.resolvedIps, ['127.0.0.1']);

  // Non-loopback hostname resolving to 127.0.0.1 stays blocked even with --allow-local
  await assert.rejects(
    () => assertSafeUrl('http://spoof.example', { allowLocal: true, lookupFn: localDns }),
    (err) => err.code === 'SSRF_BLOCKED'
  );

  // Cloud metadata stays blocked even with --allow-local
  await assert.rejects(
    () => assertSafeUrl('http://169.254.169.254/latest/meta-data/', { allowLocal: true }),
    (err) => err.code === 'SSRF_BLOCKED'
  );

  // DNS failure fails closed
  await assert.rejects(
    () => assertSafeUrl('https://nonexistent.invalid', { lookupFn: async () => { throw new Error('ENOTFOUND'); } }),
    (err) => err.code === 'SSRF_BLOCKED'
  );
});

test('confineOutDir rejects parent traversal and symlink escapes outside workspace', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-design-extract-'));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-design-outside-'));
  try {
    const ok = confineOutDir('.tmp/design-extract', tmpRoot);
    assert.ok(ok.startsWith(fs.realpathSync(tmpRoot)));

    assert.throws(
      () => confineOutDir('../escape', tmpRoot),
      (err) => err.code === 'CONFIG_ERROR' && err.exitCode === 2
    );

    const linkPath = path.join(tmpRoot, 'sneaky-link');
    fs.symlinkSync(outsideDir, linkPath);
    assert.throws(
      () => confineOutDir('sneaky-link/shots', tmpRoot),
      (err) => err.code === 'CONFIG_ERROR' && err.exitCode === 2
    );

    const danglingLink = path.join(tmpRoot, 'dangling-link');
    fs.symlinkSync(path.join(outsideDir, 'nonexistent-target'), danglingLink);
    assert.throws(
      () => confineOutDir('dangling-link/shots', tmpRoot),
      (err) => err.code === 'CONFIG_ERROR' && err.exitCode === 2
    );

    assert.throws(
      () => confineOutDir('.tmp/bad\0path', tmpRoot),
      (err) => err.code === 'CONFIG_ERROR' && err.exitCode === 2
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('color normalization handles rgb, rgba alpha compositing, oklch, oklab, and display-p3', () => {
  assert.equal(normalizeColor('rgb(17, 34, 51)'), '#112233');
  assert.equal(normalizeColor('rgba(0, 0, 0, 0.5)', '#ffffff'), '#808080');
  assert.equal(normalizeColor('transparent'), null);
  assert.equal(normalizeColor('oklch(0 0 0)'), '#000000');
  assert.equal(normalizeColor('oklch(1 0 0)'), '#ffffff');
  assert.equal(normalizeColor('oklab(0.5 0 0)'), '#636363');
  assert.equal(normalizeColor('color(display-p3 1 1 1)'), '#ffffff');
  assert.equal(normalizeColor('color(srgb 0 0 0)'), '#000000');
  assert.equal(colorSchemeForBackground('#111827'), 'dark');
  assert.equal(colorSchemeForBackground('#faf2e6'), 'light');
});

test('filterCustomProperties, pickPrimaryButton, pickCard, and assembleResult', () => {
  assert.deepEqual(
    filterCustomProperties({ '--tw-ring': '1px', '--brand': 'rgb(15, 94, 87)', '--empty': '   ' }),
    { '--brand': '#0f5e57' }
  );

  const btn = pickPrimaryButton([
    { 'background-color': '#eeeeee', inMain: false, area: 12000 },
    { 'background-color': '#0f5e57', inMain: true, area: 4000 },
  ]);
  assert.equal(btn['background-color'], '#0f5e57');
  assert.equal(pickCard([{ 'background-color': null }, { 'background-color': '#f5f5f5' }])['background-color'], '#f5f5f5');

  const assembled = assembleResult(
    {
      title: 'Demo App',
      bodyText: { color: 'rgb(20, 20, 20)', 'font-family': 'Inter' },
      backgroundCandidates: ['rgba(0,0,0,0)', 'rgb(255, 255, 255)'],
      buttons: [{ 'background-color': 'rgb(15, 94, 87)', color: '#ffffff', inMain: true, area: 5000 }],
      cards: [],
      focusVisible: null,
      breakpoints: [],
      customProps: { '--tw-x': '1', '--accent': '#d96240' },
    },
    { sourceUrl: 'https://example.com/', viewports: [] }
  );
  assert.equal(assembled.untrustedDataNotice, UNTRUSTED_DATA_NOTICE);
  assert.equal(assembled.colorScheme, 'light');
  assert.equal(assembled.button['background-color'], '#0f5e57');
  assert.ok(assembled.unobserved.includes('focusVisible'));
  assert.ok(assembled.unobserved.includes('breakpoints'));
  assert.ok(assembled.unobserved.includes('hoverStates'));
});

test('runExtraction exits 3 (PLAYWRIGHT_UNAVAILABLE) when Playwright is missing', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-de-pw-'));
  try {
    const opts = parseArgs(['--url', 'https://example.com']);
    await assert.rejects(
      () => runExtraction(opts, {
        cwd: tmpRoot,
        lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
        loadPlaywrightFn: async () => null,
      }),
      (err) => err.code === 'PLAYWRIGHT_UNAVAILABLE' && err.exitCode === EXIT_CODES.PLAYWRIGHT_UNAVAILABLE
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('runExtraction hard-fails with SANDBOX_LAUNCH_FAILED and never retries --no-sandbox', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-de-sbx-'));
  let launchCalls = 0;
  try {
    const opts = parseArgs(['--url', 'https://example.com']);
    await assert.rejects(
      () => runExtraction(opts, {
        cwd: tmpRoot,
        lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
        loadPlaywrightFn: async () => ({
          chromium: {
            launch: async (launchOpts) => {
              launchCalls += 1;
              assert.equal(launchOpts?.args, undefined, 'must not pass --no-sandbox args');
              throw new Error('Running as root without --no-sandbox is not supported');
            },
          },
        }),
      }),
      (err) => err.code === 'SANDBOX_LAUNCH_FAILED' && err.exitCode === EXIT_CODES.FAIL
    );
    assert.equal(launchCalls, 1);
    assert.equal(isSandboxLaunchError(new Error('zygote sandbox error')), true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('runExtraction intercepts 302 HTTP redirect to cloud metadata IP via route.fetch(maxRedirects:0) without hitting metadata', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-de-redir-'));
  let closed = false;
  const fetchedUrls = [];
  let abortedWith = null;
  try {
    const opts = parseArgs(['--url', 'https://example.com', '--viewports', '375']);
    const fakePw = {
      chromium: {
        launch: async () => ({
          newPage: async () => {
            let routeHandler = null;
            return {
              route: async (_pat, fn) => { routeHandler = fn; },
              setViewportSize: async () => {},
              goto: async () => {
                await routeHandler({
                  request: () => ({
                    url: () => 'https://example.com/',
                    isNavigationRequest: () => true,
                  }),
                  fetch: async ({ url: fetchUrl, maxRedirects }) => {
                    assert.equal(maxRedirects, 0, 'must disable automatic redirect following');
                    fetchedUrls.push(fetchUrl);
                    return {
                      status: () => 302,
                      headers: () => ({ location: 'http://169.254.169.254/latest/meta-data/' }),
                    };
                  },
                  fulfill: async () => { throw new Error('must not fulfill blocked redirect'); },
                  continue: async () => { throw new Error('must not continue when route.fetch exists'); },
                  abort: async (reason) => { abortedWith = reason; },
                });
                if (abortedWith) throw new Error('net::ERR_BLOCKED_BY_CLIENT');
              },
              evaluate: async () => ({}),
              screenshot: async () => {},
            };
          },
          close: async () => { closed = true; },
        }),
      },
    };

    await assert.rejects(
      () => runExtraction(opts, {
        cwd: tmpRoot,
        lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
        loadPlaywrightFn: async () => fakePw,
      }),
      (err) => err.code === 'SSRF_BLOCKED' && err.exitCode === EXIT_CODES.FAIL
    );
    assert.equal(closed, true);
    assert.equal(abortedWith, 'blockedbyclient');
    assert.deepEqual(fetchedUrls, ['https://example.com/'], 'metadata URL must never be fetched');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('runExtraction aborts non-http(s) subresource schemes (ftp://) and fails on HTTP 500', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-de-http500-'));
  let ftpAborted = false;
  try {
    const opts = parseArgs(['--url', 'https://example.com', '--viewports', '375']);
    const fakePw = {
      chromium: {
        launch: async () => ({
          newPage: async () => {
            let routeHandler = null;
            return {
              route: async (_pat, fn) => { routeHandler = fn; },
              setViewportSize: async () => {},
              goto: async () => {
                await routeHandler({
                  request: () => ({ url: () => 'ftp://10.0.0.1/a.png', isNavigationRequest: () => false }),
                  continue: async () => { throw new Error('must not allow ftp://'); },
                  abort: async () => { ftpAborted = true; },
                });
                return { status: () => 500 };
              },
              evaluate: async () => ({}),
              screenshot: async () => {},
            };
          },
          close: async () => {},
        }),
      },
    };

    await assert.rejects(
      () => runExtraction(opts, {
        cwd: tmpRoot,
        lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
        loadPlaywrightFn: async () => fakePw,
      }),
      (err) => err.code === 'EXTRACTION_FAILED' && /HTTP 500/.test(err.message)
    );
    assert.equal(ftpAborted, true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('runExtraction captures 3 viewports and returns structured report on happy path', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-de-ok-'));
  const seenWidths = [];
  let closed = false;
  try {
    const opts = parseArgs(['--url', 'https://example.com']);
    const fakePw = {
      chromium: {
        launch: async () => ({
          newPage: async () => ({
            route: async () => {},
            setViewportSize: async ({ width }) => { seenWidths.push(width); },
            goto: async () => {},
            screenshot: async ({ path: p }) => { fs.writeFileSync(p, 'png'); },
            evaluate: async (fn) => {
              const src = fn.toString();
              if (src.includes('scrollWidth')) return false;
              if (src.includes('document.fonts')) return undefined;
              return {
                title: 'Example',
                bodyText: { color: '#111111', 'font-family': 'Inter', 'font-size': '16px', 'font-weight': '400', 'line-height': '24px', 'letter-spacing': '0px' },
                backgroundCandidates: ['#ffffff'],
                h1: { color: '#111111', 'font-family': 'Inter', 'font-size': '40px', 'font-weight': '700', 'line-height': '48px', 'letter-spacing': '-0.02em' },
                h2: null,
                link: { color: '#0f5e57' },
                buttons: [{ 'background-color': '#0f5e57', color: '#ffffff', 'border-radius': '8px', padding: '10px 16px', inMain: true, area: 4800 }],
                cards: [{ 'background-color': '#f5f5f5', 'border-radius': '12px', padding: '24px' }],
                focusVisible: { outline: '2px solid #0f5e57', outlineOffset: '2px', boxShadow: 'none' },
                breakpoints: ['768px', '1024px'],
                spacingSamples: ['16px', '24px'],
                customProps: { '--primary': '#0f5e57' },
                logo: 'https://example.com/favicon.ico',
                ogImage: null,
              };
            },
          }),
          close: async () => { closed = true; },
        }),
      },
    };

    const report = await runExtraction(opts, {
      cwd: tmpRoot,
      lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
      loadPlaywrightFn: async () => fakePw,
    });

    assert.equal(closed, true);
    assert.equal(report.status, 'PASS');
    assert.deepEqual(seenWidths, [375, 768, 1440]);
    assert.equal(report.viewports.length, 3);
    assert.equal(report.focusVisible.outline, '2px solid #0f5e57');
    assert.deepEqual(report.breakpoints, ['768px', '1024px']);
    assert.ok(!report.unobserved.includes('focusVisible'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('symlinked CLI execution runs --help cleanly via fs.realpathSync entrypoint check', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-de-sym-'));
  try {
    const symlinkScript = path.join(tmpDir, 'extract-live-url.mjs');
    fs.symlinkSync(SCRIPT_PATH, symlinkScript);
    const out = execFileSync(process.execPath, [symlinkScript, '--help'], { encoding: 'utf8' });
    assert.match(out, /Usage:/);
    assert.match(out, /--allow-local/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
