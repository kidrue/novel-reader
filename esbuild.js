const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/** @type {import('esbuild').BuildOptions} */
const extensionConfig = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  outfile: 'out/extension.js',
  external: ['vscode'],
  format: 'cjs',
  platform: 'node',
  target: 'node16',
  sourcemap: !production,
  minify: production,
  logLevel: 'info'
};

/** @type {import('esbuild').BuildOptions} */
const webviewConfig = {
  entryPoints: ['src/webview/main.ts'],
  bundle: true,
  outfile: 'out/webview.js',
  format: 'iife',
  platform: 'browser',
  target: 'es2020',
  sourcemap: !production,
  minify: production,
  logLevel: 'info'
};

/** @type {import('esbuild').BuildOptions} */
const panelConfig = {
  entryPoints: ['src/webview/panel.ts'],
  bundle: true,
  outfile: 'out/panel.js',
  format: 'iife',
  platform: 'browser',
  target: 'es2020',
  sourcemap: !production,
  minify: production,
  logLevel: 'info'
};

function copyAssets() {
  fs.mkdirSync('out', { recursive: true });
  // Copy webview HTML + CSS so the extension can load them by URI.
  fs.copyFileSync('src/webview/index.html', 'out/webview.html');
  fs.copyFileSync('src/webview/panel.html', 'out/panel.html');
  fs.copyFileSync('src/webview/styles.css', 'out/webview.css');
  console.log('[assets] copied webview.html, panel.html, webview.css');
}

async function run() {
  copyAssets();
  if (watch) {
    const extCtx = await esbuild.context(extensionConfig);
    const webCtx = await esbuild.context(webviewConfig);
    const panelCtx = await esbuild.context(panelConfig);
    await Promise.all([extCtx.watch(), webCtx.watch(), panelCtx.watch()]);
    // Watch HTML/CSS changes too.
    fs.watch('src/webview', { recursive: false }, (_evt, filename) => {
      if (filename === 'index.html' || filename === 'panel.html' || filename === 'styles.css') {
        try { copyAssets(); } catch (e) { console.error('[assets] copy failed', e); }
      }
    });
    console.log('[watch] esbuild watching for changes...');
  } else {
    await Promise.all([
      esbuild.build(extensionConfig),
      esbuild.build(webviewConfig),
      esbuild.build(panelConfig)
    ]);
    console.log('[build] done');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
