import process from 'node:process';
import console from 'node:console';
import { build } from 'vite';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const root = process.cwd();
const manifest = JSON.parse(await readFile(path.join(root, 'dist/.vite/manifest.json'), 'utf8'));
const exampleEntry = Object.values(manifest).find(entry => entry.isDynamicEntry && entry.name === 'ExamplesPage');
if (!exampleEntry?.css?.length) { throw new Error('The public example stylesheet is missing from the build manifest.'); }
const shell = await readFile(path.join(root, 'dist/index.html'), 'utf8');
if (!shell.includes('<div id="root"></div>')) { throw new Error('The public build requires the expected React root.'); }
await build({ publicDir: false, logLevel: 'warn', build: { ssr: 'src/public-render.tsx', outDir: '.cache/public-render', emptyOutDir: true, rollupOptions: { output: { entryFileNames: 'public-render.mjs' } } } });
const { renderPublic } = await import(pathToFileURL(path.join(root, '.cache/public-render/public-render.mjs')).href);
const escape = text => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const directory = path.join(root, 'dist/_pages');
await mkdir(directory, { recursive: true });
await writeFile(path.join(directory, 'app.html'), shell);
for (const pathname of ['/', '/examples', '/help', '/privacy', '/terms']) {
  const page = renderPublic(pathname);
  const styles = pathname === '/examples' ? exampleEntry.css : [];
  const extraStyles = styles.filter(file => !shell.includes(`href="/${file}"`)).map(file => `<link rel="stylesheet" href="/${file}">`).join('');
  const html = shell.replace('</head>', `${extraStyles}</head>`).replace('<div id="root"></div>', `<div id="root">${page.body}</div>`)
    .replace(/<title>[^<]*<\/title>/, `<title>${escape(page.title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*"/, `$1${escape(page.description)}"`)
    .replace(/(<meta property="og:title" content=")[^"]*"/, `$1${escape(page.title)}"`)
    .replace(/(<meta property="og:description" content=")[^"]*"/, `$1${escape(page.description)}"`);
  await writeFile(pathname === '/' ? path.join(root, 'dist/index.html') : path.join(directory, pathname.slice(1) + '.html'), html);
}
console.log('Pre-rendered 5 public pages with readable HTML and page-specific metadata.');
