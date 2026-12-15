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
const css = (await transform(await read('style.css'), { ...options, loader: 'css' })).code;
const html = (await read('index.html'))
  .replace('<script src="entry.js"></script>', '')
  .replace('<link rel="stylesheet" href="style.css" />', () => `<style>${css}</style>`);

const files = {};
const fonts = ['roboto-mono.woff2', 'radar-labels.woff2'];
const license = await readFile('LICENSE', 'utf8');
const fontLicense = await read('FONTS-LICENSE.txt');
for (const file of fonts) files[file] = await readFile('web/' + file);
files['LICENSE'] = Buffer.from(license);
files['FONTS-LICENSE.txt'] = Buffer.from(fontLicense);
files['.nojekyll'] = Buffer.alloc(0);
files['app.js'] = Buffer.from(app);

// Cross-origin font preloads fail on file://, where CSS can load the files directly.
const preload = `<script>if(location.protocol!=="file:")for(const href of ${JSON.stringify(fonts)})document.head.append(Object.assign(document.createElement("link"),{rel:"preload",as:"font",type:"font/woff2",crossOrigin:"anonymous",href}))</script>`;
files['index.html'] = Buffer.from(html.replace('<style>', preload + '<style>'));

await rm('_pages', { recursive: true, force: true });
await mkdir('_pages');
for (const [name, bytes] of Object.entries(files)) await writeFile('_pages/' + name, bytes);
await mkdir('dist', { recursive: true });
await writeFile('dist/sdvx-radar-pages.zip', zipSync(files, { level: 9 }));

// The standalone build embeds the same assets and notices.
let standalone = html.replace('<script defer src="app.js"></script>', '').replace(
  '</body>',
  () => `<script type="text/plain">${license}\n${fontLicense}</script>
    <script>${app.replace(/<\/script/gi, '<\\/script')}</script></body>`,
);
for (const file of fonts)
  standalone = standalone.replaceAll(file, `data:font/woff2;base64,${files[file].toString('base64')}`);
await writeFile('dist/sdvx-radar.html', standalone);
console.log('Built _pages, dist/sdvx-radar-pages.zip and dist/sdvx-radar.html');
