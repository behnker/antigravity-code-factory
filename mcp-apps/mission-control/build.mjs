import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, "dist");
fs.mkdirSync(distDir, { recursive: true });

// Trim unused non-English Zod v4 locales so committed bundles stay lean
// without dropping any runtime validation.
const zodEnglishOnlyPlugin = {
  name: "zod-english-only-locales",
  setup(build) {
    build.onResolve({ filter: /^\.\/.*\.js$/ }, (args) => {
      if (
        args.resolveDir.endsWith(path.join("zod", "v4", "locales")) &&
        args.path !== "./en.js" &&
        args.path !== "./index.js"
      ) {
        return { path: path.join(args.resolveDir, "en.js") };
      }
      return null;
    });
  },
};

// 1. Bundle standalone Node ESM server (`dist/server.mjs`)
// Includes a createRequire shim so any CJS transitive modules work seamlessly
// when Antigravity runs `node dist/server.mjs` without runtime node_modules.
const serverBanner = [
  "#!/usr/bin/env node",
  'import { createRequire as __cfCreateRequire } from "node:module";',
  "const require = __cfCreateRequire(import.meta.url);",
].join("\n");

await esbuild.build({
  entryPoints: [path.join(__dirname, "src", "server.ts")],
  outfile: path.join(distDir, "server.mjs"),
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  minify: true,
  sourcemap: false,
  banner: { js: serverBanner },
  plugins: [zodEnglishOnlyPlugin],
  logLevel: "info",
});

// 2. Bundle self-contained UI JS and inline CSS + JS into single-file `dist/app.html`
const uiBuild = await esbuild.build({
  entryPoints: [path.join(__dirname, "src", "ui", "app.ts")],
  bundle: true,
  platform: "browser",
  target: "es2022",
  format: "esm",
  minify: true,
  write: false,
  plugins: [zodEnglishOnlyPlugin],
  logLevel: "info",
});

const bundledJs = uiBuild.outputFiles?.[0]?.text ?? "";
if (!bundledJs) {
  throw new Error("esbuild produced empty UI JS bundle.");
}

// Escape `</script` inside bundled JS so HTML parsing can never break prematurely.
const safeInlineJs = bundledJs.replace(/<\/script/gi, "<\\/script");

const rawCss = fs.readFileSync(path.join(__dirname, "src", "ui", "styles.css"), "utf8");
const cssResult = await esbuild.transform(rawCss, { loader: "css", minify: true });
const safeInlineCss = cssResult.code.replace(/<\/style/gi, "<\\/style");

const templateHtml = fs.readFileSync(path.join(__dirname, "src", "ui", "index.html"), "utf8");
if (!templateHtml.includes("/* __INLINE_CSS__ */") || !templateHtml.includes("/* __INLINE_JS__ */")) {
  throw new Error("index.html missing __INLINE_CSS__ or __INLINE_JS__ placeholders.");
}

const singleFileHtml = templateHtml
  .replace("/* __INLINE_CSS__ */", () => safeInlineCss)
  .replace("/* __INLINE_JS__ */", () => safeInlineJs);

const appHtmlPath = path.join(distDir, "app.html");
fs.writeFileSync(appHtmlPath, singleFileHtml, "utf8");

const serverSize = fs.statSync(path.join(distDir, "server.mjs")).size;
const htmlSize = fs.statSync(appHtmlPath).size;

// Hard size safety check (< 1 MiB ceiling; < 500 KiB target)
if (htmlSize >= 1024 * 1024) {
  throw new Error(`dist/app.html exceeded 1 MiB hard cap: ${htmlSize} bytes`);
}

console.log(
  `Built Mission Control MCP App:\n  dist/server.mjs: ${(serverSize / 1024).toFixed(1)} KiB\n  dist/app.html:   ${(htmlSize / 1024).toFixed(1)} KiB`,
);
