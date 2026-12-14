// OpenBoost — site build script (esbuild).
// Compiles the client-side app and assembles the static site in docs/.
// The docs/ folder is committed intentionally: it is the GitHub Pages build
// (Pages serves the main branch /docs folder directly).

import { build } from 'esbuild';
import { copyFile, mkdir, rm, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const root = process.cwd();
const src = join(root, 'website');
const out = join(root, 'docs');

await rm(out, { recursive: true, force: true });
await mkdir(join(out, 'assets'), { recursive: true });

// 1. static pages
for (const page of ['index.html', 'app.html', 'docs.html']) {
  await copyFile(join(src, page), join(out, page));
}

// 2. static assets
for (const f of await readdir(join(src, 'assets'))) {
  if (/\.(css|svg|png|ico|txt)$/.test(f)) {
    await copyFile(join(src, 'assets', f), join(out, 'assets', f));
  }
}

// 3. disable Jekyll processing on GitHub Pages (pure static hosting)
await writeFile(join(out, '.nojekyll'), '');

// 4. bundle the app
await build({
  entryPoints: [join(src, 'src', 'main.ts')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  outfile: join(out, 'assets', 'app.js'),
  legalComments: 'none',
});

console.log('OpenBoost site built -> docs/');
