import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  evaluateCompositeContrast,
  parseViewportMeta,
  runA11yChecksOnPage,
} from './a11y-checks.mjs';
import { EXIT_CODES, runCli } from './run-verify-map.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const ACADEMY_CWD = path.resolve(__dirname, '../../../academy');

const EXTRA_HTML_ROUTES = {
  '/glass-fail-real.html': `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Glass Fail Real</title>
<style>
  body { background-color: #0f172a; color: #f8fafc; font-size: 16px; }
  .glass { background-color: rgba(255, 255, 255, 0.55); color: #ffffff; padding: 16px; }
</style>
</head>
<body><main><h1>Glass</h1><p id="real-glass-fail" class="glass">Low contrast white on 55% white glass</p></main></body>
</html>`,
  '/gradient-bg.html': `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Gradient BG</title>
<style>
  body { background-color: #ffffff; color: #0f172a; }
  .grad { background-image: linear-gradient(90deg, #1d4ed8, #0f172a); color: #ffffff; padding: 16px; }
</style>
</head>
<body><main><h1>Gradient</h1><p id="grad-text" class="grad">Text over gradient</p></main></body>
</html>`,
  '/missing-doc.html': `<!doctype html>
<html>
<head><meta charset="utf-8"><title>   </title></head>
<body><main><h1>Missing lang and title</h1></main></body>
</html>`,
  '/video-and-layer.html': `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Video and Layer Reduced Motion</title>
<style>
  @layer base {
    @media (prefers-reduced-motion: reduce) {
      * { transition-duration: 0.01ms !important; }
    }
  }
  body { background-color: #ffffff; color: #111827; font-size: 16px; }
  button { min-width: 44px; min-height: 44px; background: #1d4ed8; color: #ffffff; transition: opacity 200ms; }
  button:focus-visible { outline: 3px solid #111827; outline-offset: 2px; }
</style>
</head>
<body>
  <main>
    <h1>Media and Layered Reduced Motion</h1>
    <button id="before-btn" type="button">Before Video</button>
    <video controls width="320" height="180" aria-label="Demo video"></video>
    <button id="after-btn" type="button">After Video</button>
  </main>
</body>
</html>`,
};

let server;
let baseUrl;

before(async () => {
  server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    if (reqPath === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (Object.hasOwn(EXTRA_HTML_ROUTES, reqPath)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(EXTRA_HTML_ROUTES[reqPath]);
      return;
    }
    const safeName = path.basename(reqPath);
    const filePath = path.join(FIXTURES_DIR, safeName);
    if (safeName.endsWith('.html') && fs.existsSync(filePath)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(filePath, 'utf8'));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  });

  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

async function runCliWithCapturedJson(argv, cwd = ACADEMY_CWD) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-a11y-shot-'));
  const origLog = console.log;
  const lines = [];
  console.log = (...args) => lines.push(args.join(' '));
  try {
    const exitCode = await runCli([...argv, '--screenshot-dir', tmpDir], cwd);
    const report = JSON.parse(lines.join('\n'));
    return { exitCode, report };
  } finally {
    console.log = origLog;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function writeTempConfig(targetObj) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-a11y-cfg-'));
  const cfgPath = path.join(dir, 'targets.json');
  fs.writeFileSync(
    cfgPath,
    JSON.stringify({
      baseUrl,
      targets: [targetObj],
    })
  );
  return { dir, cfgPath };
}

describe('a11y-checks unit helpers', () => {
  it('evaluateCompositeContrast resolves transparent & translucent ancestor stacks and flags gradients', () => {
    const res = evaluateCompositeContrast([
      {
        selector: '#d1-fail',
        fgColor: 'rgb(209, 213, 219)',
        elOpacity: 1,
        fontSize: 16,
        fontWeight: 400,
        stack: [
          { bgColor: 'rgba(0, 0, 0, 0)', bgImage: 'none', opacity: 1 },
          { bgColor: 'rgb(255, 255, 255)', bgImage: 'none', opacity: 1 },
        ],
      },
      {
        selector: '#d1-pass',
        fgColor: 'rgb(15, 23, 42)',
        elOpacity: 1,
        fontSize: 16,
        fontWeight: 400,
        stack: [
          { bgColor: 'rgba(0, 0, 0, 0)', bgImage: 'none', opacity: 1 },
          { bgColor: 'rgb(255, 255, 255)', bgImage: 'none', opacity: 1 },
        ],
      },
      {
        selector: '#grad',
        fgColor: 'rgb(255, 255, 255)',
        elOpacity: 1,
        fontSize: 16,
        fontWeight: 400,
        stack: [{ bgColor: 'rgba(0, 0, 0, 0)', bgImage: 'linear-gradient(#000, #fff)', opacity: 1 }],
      },
    ]);

    assert.equal(res.checkedCount, 3);
    assert.equal(res.blocking.length, 1);
    assert.equal(res.blocking[0].code, 'A11Y_CONTRAST_FAIL');
    assert.equal(res.blocking[0].selector, '#d1-fail');
    assert.equal(res.needsReview.length, 1);
    assert.match(res.needsReview[0].detail, /BACKGROUND_IMAGE_OR_GRADIENT/);
  });

  it('parseViewportMeta parses key/value pairs accurately', () => {
    const parsed = parseViewportMeta('width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no');
    assert.equal(parsed['user-scalable'], 'no');
    assert.equal(parsed['maximum-scale'], '1');
  });
});

describe('run-verify-map --a11y runtime fixtures', () => {
  it('preserves 100% backward-compatible output when --a11y is omitted', async () => {
    const { dir, cfgPath } = writeTempConfig({
      feature: 'clean-compat',
      route: '/clean-22aa.html',
    });
    try {
      const { exitCode, report } = await runCliWithCapturedJson(['--config', cfgPath]);
      assert.equal(exitCode, EXIT_CODES.PASS);
      assert.equal(report.results[0].a11y, undefined);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('passes clean-22aa.html with exit 0 and axeStatus "ran"', async () => {
    const { dir, cfgPath } = writeTempConfig({
      feature: 'clean-22aa',
      route: '/clean-22aa.html',
    });
    try {
      const { exitCode, report } = await runCliWithCapturedJson(['--config', cfgPath, '--a11y']);
      assert.equal(exitCode, EXIT_CODES.PASS);
      assert.equal(report.results[0].a11y.axeStatus, 'ran');
      assert.equal(report.results[0].a11y.blocking.length, 0);
      assert.ok(report.results[0].a11y.stats.contrastElementsChecked > 0);
      assert.ok(report.results[0].a11y.stats.tabStopsChecked > 0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('detects D1 transparent-bg.html contrast failure on #d1-false-pass-target only', async () => {
    const { dir, cfgPath } = writeTempConfig({
      feature: 'transparent-bg',
      route: '/transparent-bg.html',
    });
    try {
      const { exitCode, report } = await runCliWithCapturedJson(['--config', cfgPath, '--a11y']);
      assert.equal(exitCode, EXIT_CODES.VERIFICATION_FAIL);
      const contrastFails = report.results[0].a11y.blocking.filter(
        (b) => b.code === 'A11Y_CONTRAST_FAIL'
      );
      assert.ok(contrastFails.some((b) => b.selector === '#d1-false-pass-target'));
      assert.ok(!contrastFails.some((b) => b.selector === '#d1-false-fail-target'));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('handles glass-backdrop.html and flags real low-contrast translucent glass', async () => {
    const { dir: d1, cfgPath: c1 } = writeTempConfig({
      feature: 'glass-backdrop',
      route: '/glass-backdrop.html',
    });
    const { dir: d2, cfgPath: c2 } = writeTempConfig({
      feature: 'glass-fail-real',
      route: '/glass-fail-real.html',
    });
    try {
      const r1 = await runCliWithCapturedJson(['--config', c1, '--a11y']);
      assert.equal(r1.exitCode, EXIT_CODES.VERIFICATION_FAIL);
      assert.ok(r1.report.results[0].a11y.stats.contrastElementsChecked >= 3);
      assert.ok(
        r1.report.results[0].a11y.blocking.some(
          (b) => b.code === 'A11Y_CONTRAST_FAIL' && b.selector === '#glass-fail-text'
        )
      );
      assert.ok(
        !r1.report.results[0].a11y.blocking.some((b) => b.selector === '#glass-pass-text')
      );

      const r2 = await runCliWithCapturedJson(['--config', c2, '--a11y']);
      assert.equal(r2.exitCode, EXIT_CODES.VERIFICATION_FAIL);
      assert.ok(
        r2.report.results[0].a11y.blocking.some(
          (b) => b.code === 'A11Y_CONTRAST_FAIL' && b.selector === '#real-glass-fail'
        )
      );
    } finally {
      fs.rmSync(d1, { recursive: true, force: true });
      fs.rmSync(d2, { recursive: true, force: true });
    }
  });

  it('marks background-image/gradient elements as needsReview BACKGROUND_IMAGE_OR_GRADIENT', async () => {
    const { dir, cfgPath } = writeTempConfig({
      feature: 'gradient-bg',
      route: '/gradient-bg.html',
    });
    try {
      const { report } = await runCliWithCapturedJson(['--config', cfgPath, '--a11y']);
      assert.ok(
        report.results[0].a11y.needsReview.some(
          (n) => n.selector === '#grad-text' && n.detail.includes('BACKGROUND_IMAGE_OR_GRADIENT')
        )
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('detects A11Y_FOCUS_TRAP on focus-trap.html', async () => {
    const { dir, cfgPath } = writeTempConfig({
      feature: 'focus-trap',
      route: '/focus-trap.html',
    });
    try {
      const { exitCode, report } = await runCliWithCapturedJson(['--config', cfgPath, '--a11y']);
      assert.equal(exitCode, EXIT_CODES.VERIFICATION_FAIL);
      assert.ok(
        report.results[0].a11y.blocking.some(
          (b) => b.code === 'A11Y_FOCUS_TRAP' && b.selector === '#trap-btn'
        )
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('detects WCAG 2.2 A11Y_FOCUS_OBSCURED on obscured-focus.html in 2.2 mode', async () => {
    const { dir, cfgPath } = writeTempConfig({
      feature: 'obscured-focus',
      route: '/obscured-focus.html',
    });
    try {
      const { exitCode, report } = await runCliWithCapturedJson([
        '--config',
        cfgPath,
        '--a11y',
        '--wcag-level',
        '2.2',
      ]);
      assert.equal(exitCode, EXIT_CODES.VERIFICATION_FAIL);
      assert.ok(
        report.results[0].a11y.blocking.some(
          (b) => b.code === 'A11Y_FOCUS_OBSCURED' && b.selector === '#obscured-btn'
        )
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('detects A11Y_MODAL_TRAP_FAIL and A11Y_MODAL_RESTORE_FAIL on modal-trap.html', async () => {
    const { dir, cfgPath } = writeTempConfig({
      feature: 'modal-trap',
      route: '/modal-trap.html',
      a11yModalTriggers: [
        {
          triggerSelector: '#open-modal-btn',
          modalSelector: '#broken-modal',
          closeKey: 'Escape',
        },
      ],
    });
    try {
      const { exitCode, report } = await runCliWithCapturedJson(['--config', cfgPath, '--a11y']);
      assert.equal(exitCode, EXIT_CODES.VERIFICATION_FAIL);
      const codes = new Set(report.results[0].a11y.blocking.map((b) => b.code));
      assert.ok(codes.has('A11Y_MODAL_TRAP_FAIL'));
      assert.ok(codes.has('A11Y_MODAL_RESTORE_FAIL'));
      assert.equal(report.results[0].a11y.stats.modalsChecked, 1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('enforces WCAG 2.2 SC 2.5.8 target size on small-targets.html with inline & spacing exemptions', async () => {
    const { dir, cfgPath } = writeTempConfig({
      feature: 'small-targets',
      route: '/small-targets.html',
    });
    try {
      const { exitCode, report } = await runCliWithCapturedJson([
        '--config',
        cfgPath,
        '--a11y',
        '--wcag-level',
        '2.2',
      ]);
      assert.equal(exitCode, EXIT_CODES.VERIFICATION_FAIL);
      const targetFails = report.results[0].a11y.blocking
        .filter((b) => b.code === 'A11Y_TARGET_SIZE_FAIL')
        .map((b) => b.selector);
      assert.ok(targetFails.includes('#tiny-a'));
      assert.ok(targetFails.includes('#tiny-b'));
      assert.ok(!targetFails.includes('#inline-exempt-link'));
      assert.ok(!targetFails.includes('#spaced-small-btn'));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('detects A11Y_ORPHANED_CONTROL on orphaned-inputs.html while skipping type="hidden"', async () => {
    const { dir, cfgPath } = writeTempConfig({
      feature: 'orphaned-inputs',
      route: '/orphaned-inputs.html',
    });
    try {
      const { exitCode, report } = await runCliWithCapturedJson(['--config', cfgPath, '--a11y']);
      assert.equal(exitCode, EXIT_CODES.VERIFICATION_FAIL);
      const orphaned = report.results[0].a11y.blocking
        .filter((b) => b.code === 'A11Y_ORPHANED_CONTROL')
        .map((b) => b.selector);
      assert.ok(orphaned.includes('#orphan-input'));
      assert.ok(orphaned.includes('#broken-labelledby-input'));
      assert.ok(!orphaned.includes('#good-input'));
      assert.ok(!orphaned.some((s) => s.includes('csrf')));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('detects A11Y_VIEWPORT_ZOOM_BLOCKED on bad-viewport.html and missing lang/title on missing-doc.html', async () => {
    const { dir: d1, cfgPath: c1 } = writeTempConfig({
      feature: 'bad-viewport',
      route: '/bad-viewport.html',
    });
    const { dir: d2, cfgPath: c2 } = writeTempConfig({
      feature: 'missing-doc',
      route: '/missing-doc.html',
    });
    try {
      const r1 = await runCliWithCapturedJson(['--config', c1, '--a11y']);
      assert.equal(r1.exitCode, EXIT_CODES.VERIFICATION_FAIL);
      assert.ok(r1.report.results[0].a11y.blocking.some((b) => b.code === 'A11Y_VIEWPORT_ZOOM_BLOCKED'));

      const r2 = await runCliWithCapturedJson(['--config', c2, '--a11y']);
      assert.equal(r2.exitCode, EXIT_CODES.VERIFICATION_FAIL);
      const codes = new Set(r2.report.results[0].a11y.blocking.map((b) => b.code));
      assert.ok(codes.has('A11Y_DOC_LANG_MISSING'));
      assert.ok(codes.has('A11Y_DOC_TITLE_MISSING'));
    } finally {
      fs.rmSync(d1, { recursive: true, force: true });
      fs.rmSync(d2, { recursive: true, force: true });
    }
  });

  it('maps mocked AxeBuilder critical/serious, moderate/minor, and incomplete results accurately', async () => {
    const localRequire = createRequire(path.join(ACADEMY_CWD, '__test_pw__.cjs'));
    const pw = localRequire('playwright');
    const browser = await pw.chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.goto(`${baseUrl}/clean-22aa.html`, { waitUntil: 'domcontentloaded' });

      class MockAxeBuilder {
        withTags() {
          return this;
        }
        async analyze() {
          return {
            violations: [
              {
                id: 'color-contrast',
                impact: 'serious',
                help: 'Elements must have sufficient color contrast',
                nodes: [{ target: ['#submit-btn'] }],
              },
              {
                id: 'heading-order',
                impact: 'moderate',
                help: 'Heading levels should only increase by one',
                nodes: [{ target: ['h1'] }],
              },
            ],
            incomplete: [
              {
                id: 'aria-valid-attr',
                help: 'Check dynamic attribute',
                nodes: [{ target: ['#email-field'] }],
              },
            ],
          };
        }
      }

      const res = await runA11yChecksOnPage({
        page,
        target: { feature: 'mock-axe', route: '/clean-22aa.html', a11y: 'strict' },
        wcagLevel: '2.2',
        AxeBuilder: MockAxeBuilder,
      });

      assert.equal(res.axeStatus, 'ran');
      assert.ok(res.blocking.some((b) => b.code === 'A11Y_AXE_VIOLATION' && b.selector === '#submit-btn'));
      assert.ok(res.warnings.some((w) => w.code === 'A11Y_AXE_WARNING' && w.selector === 'h1'));
      assert.ok(res.needsReview.some((n) => n.code === 'A11Y_AXE_INCOMPLETE' && n.selector === '#email-field'));
    } finally {
      await browser.close();
    }
  });

  it('returns AXE_UNAVAILABLE (3) while still running built-in checks, and supports --allow-missing-axe', async () => {
    const localRequire = createRequire(path.join(ACADEMY_CWD, '__test_pw_dir__.cjs'));
    const pwEntry = path.dirname(localRequire.resolve('playwright'));
    const noAxeCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-no-axe-cwd-'));
    const nmDir = path.join(noAxeCwd, 'node_modules');
    fs.mkdirSync(nmDir, { recursive: true });
    fs.symlinkSync(pwEntry, path.join(nmDir, 'playwright'));

    const { dir: d1, cfgPath: c1 } = writeTempConfig({
      feature: 'clean-no-axe',
      route: '/clean-22aa.html',
    });
    const { dir: d2, cfgPath: c2 } = writeTempConfig({
      feature: 'bad-vp-no-axe',
      route: '/bad-viewport.html',
    });

    try {
      const rMissing = await runCliWithCapturedJson(['--config', c1, '--a11y'], noAxeCwd);
      assert.equal(rMissing.exitCode, EXIT_CODES.AXE_UNAVAILABLE);
      assert.equal(rMissing.report.status, 'AXE_UNAVAILABLE');
      assert.equal(rMissing.report.results[0].a11y.axeStatus, 'unavailable');
      assert.ok(rMissing.report.results[0].a11y.stats.contrastElementsChecked > 0);

      const rAllowPass = await runCliWithCapturedJson(
        ['--config', c1, '--a11y', '--allow-missing-axe'],
        noAxeCwd
      );
      assert.equal(rAllowPass.exitCode, EXIT_CODES.PASS);
      assert.equal(rAllowPass.report.results[0].a11y.axeStatus, 'unavailable');

      const rAllowFail = await runCliWithCapturedJson(
        ['--config', c2, '--a11y', '--allow-missing-axe'],
        noAxeCwd
      );
      assert.equal(rAllowFail.exitCode, EXIT_CODES.VERIFICATION_FAIL);
      assert.ok(
        rAllowFail.report.results[0].a11y.blocking.some((b) => b.code === 'A11Y_VIEWPORT_ZOOM_BLOCKED')
      );
    } finally {
      fs.rmSync(noAxeCwd, { recursive: true, force: true });
      fs.rmSync(d1, { recursive: true, force: true });
      fs.rmSync(d2, { recursive: true, force: true });
    }
  });

  it('handles Tailwind v4 @layer nested prefers-reduced-motion and native <video controls> shadow-DOM tab stops', async () => {
    const { dir, cfgPath } = writeTempConfig({
      feature: 'video-and-layer',
      route: '/video-and-layer.html',
    });
    try {
      const { exitCode, report } = await runCliWithCapturedJson([
        '--config',
        cfgPath,
        '--a11y',
        '--allow-missing-axe',
      ]);
      assert.equal(exitCode, EXIT_CODES.PASS);
      const a11y = report.results[0].a11y;
      assert.deepEqual(a11y.blocking, []);
      assert.equal(
        a11y.warnings.some((w) => w.code === 'A11Y_REDUCED_MOTION_NOTE'),
        false,
        'nested @layer @media (prefers-reduced-motion) should satisfy reduced-motion check'
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
