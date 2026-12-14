import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const rootDir = new URL('../', import.meta.url);
const MAX_VERSION_BYTES = 5 * 1024 * 1024; // Batas Kabiru GameModuleVersion: 5 MB

const CSS_FILES = ['css/style.css', 'css/activities.css'];
const JS_FILES = [
  'lib/three.min.js',
  'lib/blockly.min.js',
  'js/config.js',
  'js/world.js',
  'js/interpreter.js',
  'js/activity-view.js',
  'js/view.js',
  'js/editor.js',
  'js/progress.js',
  'js/main.js',
];

function readRoot(relPath, encoding = 'utf8') {
  return readFile(new URL(relPath, rootDir), encoding);
}

async function inlineBlocklySprites(blocklySource) {
  const [spritesB64, foldoutB64, deleteB64, resizeB64] = await Promise.all([
    readRoot('lib/media/sprites.svg', 'base64'),
    readRoot('lib/media/foldout-icon.svg', 'base64'),
    readRoot('lib/media/delete-icon.svg', 'base64'),
    readRoot('lib/media/resize-handle.svg', 'base64'),
  ]);
  const spritesUri = `data:image/svg+xml;base64,${spritesB64}`;
  const foldoutUri = `data:image/svg+xml;base64,${foldoutB64}`;
  const deleteUri = `data:image/svg+xml;base64,${deleteB64}`;
  const resizeUri = `data:image/svg+xml;base64,${resizeB64}`;

  return blocklySource
    .replaceAll('<<<PATH>>>/sprites.svg', spritesUri)
    .replaceAll('url:"sprites.svg"', `url:${JSON.stringify(spritesUri)}`)
    .replace(/(?:this\.)?[a-zA-Z_$][\w$]*\.options\.pathToMedia\+ge\.url/g, 'ge.url')
    .replaceAll('${this.workspace.options.pathToMedia}foldout-icon.svg', foldoutUri)
    .replaceAll('${this.workspace.options.pathToMedia}delete-icon.svg', deleteUri)
    .replaceAll('${e.options.pathToMedia}resize-handle.svg', resizeUri);
}

async function exportKabiru() {
  const { values } = parseArgs({
    options: {
      output: { type: 'string', default: 'dist/kabiru' },
    },
  });
  const outputDir = values.output;

  // Pastikan lib/three.min.js tersedia
  try {
    await stat(new URL('lib/three.min.js', rootDir));
  } catch {
    throw new Error(
      'File lib/three.min.js tidak ditemukan. Unduh Three.js r128 dari https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js ke lib/three.min.js terlebih dahulu.'
    );
  }

  const [sourceHtml, cssParts, jsParts] = await Promise.all([
    readRoot('index.html'),
    Promise.all(CSS_FILES.map((f) => readRoot(f))),
    Promise.all(
      JS_FILES.map(async (f) => {
        const content = await readRoot(f);
        if (f === 'lib/blockly.min.js') return inlineBlocklySprites(content);
        return content;
      })
    ),
  ]);

  // 1. Gabungkan CSS
  const bundledCss = cssParts.join('\n\n');

  // 2. Gabungkan JS (dengan penanda inline build untuk Blockly media/sounds)
  const bundledJs = [
    'window.__KABIRU_INLINE_BUILD__ = true;',
    ...jsParts,
  ].join('\n;\n');

  // 3. Buat index.html bersih yang hanya merujuk ke style.css & script.js lokal
  let bundledHtml = sourceHtml
    .replace(/<link\s+rel="stylesheet"\s+href="css\/style\.css">\s*/i, '<link rel="stylesheet" href="style.css">\n')
    .replace(/<link\s+rel="stylesheet"\s+href="css\/activities\.css">\s*/i, '')
    .replace(
      /<!--\s*Urutan penting:[\s\S]*?<script\s+src="js\/main\.js"><\/script>/i,
      '<script src="script.js"></script>'
    );

  if (!bundledHtml.includes('<script src="script.js"></script>')) {
    throw new Error('Gagal mengganti daftar <script> di index.html.');
  }

  await mkdir(outputDir, { recursive: true });
  await Promise.all([
    writeFile(join(outputDir, 'index.html'), bundledHtml, 'utf8'),
    writeFile(join(outputDir, 'style.css'), bundledCss, 'utf8'),
    writeFile(join(outputDir, 'script.js'), bundledJs, 'utf8'),
  ]);

  const sizes = {
    html: Buffer.byteLength(bundledHtml, 'utf8'),
    css: Buffer.byteLength(bundledCss, 'utf8'),
    js: Buffer.byteLength(bundledJs, 'utf8'),
  };
  const totalBytes = sizes.html + sizes.css + sizes.js;
  const toKB = (b) => `${(b / 1024).toFixed(1)} KB`;
  const toMB = (b) => `${(b / (1024 * 1024)).toFixed(2)} MB`;

  console.log(`Paket Kabiru CMS berhasil dibuat di ${outputDir}:`);
  console.log(`  - index.html : ${toKB(sizes.html)}`);
  console.log(`  - style.css  : ${toKB(sizes.css)}`);
  console.log(`  - script.js  : ${toKB(sizes.js)}`);
  console.log(`  - Total      : ${toMB(totalBytes)} / 5.00 MB`);

  if (totalBytes > MAX_VERSION_BYTES) {
    throw new Error(`Ukuran total (${toMB(totalBytes)}) melebihi batas 5 MB Kabiru GameModuleVersion.`);
  }
}

try {
  await exportKabiru();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

