import { build, transform } from 'esbuild';
import { zipSync } from 'fflate';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';

const read = (name) => readFile('web/' + name, 'utf8');
const options = { minify: true, target: 'es2022' };

// Embed the same worker in both builds so file:// needs no fetch.
const worker = await build({
  ...options,
  entryPoints: ['web/worker.ts'],
  bundle: true,
  write: false,
});
const source = JSON.stringify(worker.outputFiles[0].text);
const scripts = [`const analyzerSource = ${source}`, await read('plot.js'), await read('app.js')];
const app = (await transform(scripts.join(';\n'), { ...options, format: 'iife' })).code;
// Keep both fonts in the initial response so a cold reload doesn't paint
// fallback text while the renderer starts up.
let css = (await transform(await read('style.css'), { ...options, loader: 'css' })).code;
for (const file of ['roboto-mono.woff2', 'radar-labels.woff2']) {
  const font = await readFile('web/' + file, 'base64');
  css = css.replaceAll(file, `data:font/woff2;base64,${font}`);
}
const html = (await read('index.html'))
  .replace('<script src="entry.js"></script>', '')
  .replace('</body>', () => `<script>${app.replace(/<\/script/gi, '<\\/script')}</script></body>`)
  .replace('<link rel="stylesheet" href="style.css" />', () => `<style>${css}</style>`);

const files = {};
const license = await readFile('LICENSE', 'utf8');
const fontLicense = await read('FONTS-LICENSE.txt');
files['LICENSE'] = Buffer.from(license);
files['FONTS-LICENSE.txt'] = Buffer.from(fontLicense);
files['.nojekyll'] = Buffer.alloc(0);

files['index.html'] = Buffer.from(html);

await rm('_pages', { recursive: true, force: true });
await mkdir('_pages');
for (const [name, bytes] of Object.entries(files)) await writeFile('_pages/' + name, bytes);
await mkdir('dist', { recursive: true });
await writeFile('dist/sdvx-radar-pages.zip', zipSync(files, { level: 9 }));

// The standalone build embeds the same assets and notices.
const standalone = html.replace(
  '</body>',
  () => `<script type="text/plain">${license}\n${fontLicense}</script></body>`,
);
await writeFile('dist/sdvx-radar.html', standalone);
console.log('Built _pages, dist/sdvx-radar-pages.zip and dist/sdvx-radar.html');
