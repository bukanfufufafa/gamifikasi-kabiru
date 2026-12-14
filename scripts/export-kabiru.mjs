import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import vm from 'node:vm';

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

async function loadGameConfig() {
  const src = await readRoot('js/config.js');
  const sandbox = {};
  sandbox.window = sandbox;
  vm.runInNewContext(src, sandbox);
  return sandbox.Petani.Config;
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

function slugifyId(id) {
  return String(id).replace(/[^a-zA-Z0-9_-]+/g, '-');
}

async function writeBundle(outputDir, { bundledHtml, bundledCss, baseJs, defaultConfig }) {
  const preamble = ['window.__KABIRU_INLINE_BUILD__ = true;'];
  if (defaultConfig && Object.keys(defaultConfig).length > 0) {
    preamble.push(`window.__KABIRU_DEFAULT_CONFIG__ = ${JSON.stringify(defaultConfig)};`);
  }
  const bundledJs = [...preamble, baseJs].join('\n;\n');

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
  if (totalBytes > MAX_VERSION_BYTES) {
    const toMB = (b) => `${(b / (1024 * 1024)).toFixed(2)} MB`;
    throw new Error(`Ukuran total (${toMB(totalBytes)}) melebihi batas 5 MB Kabiru GameModuleVersion.`);
  }
  return { sizes, totalBytes };
}

async function exportKabiru() {
  const { values } = parseArgs({
    options: {
      level: { type: 'string' },
      quest: { type: 'string' },
      'all-levels': { type: 'boolean', default: false },
      'all-quests': { type: 'boolean', default: false },
      'unlock-all': { type: 'boolean', default: false },
      output: { type: 'string' },
    },
  });

  const modeFlags = [values.level, values.quest, values['all-levels'], values['all-quests']].filter(Boolean);
  if (modeFlags.length > 1) {
    throw new Error('Pilih salah satu saja: --level <id>, --quest <id>, --all-levels, --all-quests, atau tanpa flag.');
  }

  // Pastikan lib/three.min.js tersedia
  try {
    await stat(new URL('lib/three.min.js', rootDir));
  } catch {
    throw new Error(
      'File lib/three.min.js tidak ditemukan. Unduh Three.js r128 dari https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js ke lib/three.min.js terlebih dahulu.'
    );
  }

  const [gameConfig, sourceHtml, cssParts, jsParts] = await Promise.all([
    loadGameConfig(),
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

  const bundledCss = cssParts.join('\n\n');
  const baseJs = jsParts.join('\n;\n');

  const bundledHtml = sourceHtml
    .replace(/<link\s+rel="stylesheet"\s+href="css\/style\.css">\s*/i, '<link rel="stylesheet" href="style.css">\n')
    .replace(/<link\s+rel="stylesheet"\s+href="css\/activities\.css">\s*/i, '')
    .replace(
      /<!--\s*Urutan penting:[\s\S]*?<script\s+src="js\/main\.js"><\/script>/i,
      '<script src="script.js"></script>'
    );

  if (!bundledHtml.includes('<script src="script.js"></script>')) {
    throw new Error('Gagal mengganti daftar <script> di index.html.');
  }

  const toKB = (b) => `${(b / 1024).toFixed(1)} KB`;
  const toMB = (b) => `${(b / (1024 * 1024)).toFixed(2)} MB`;
  const extraCfg = values['unlock-all'] ? { unlockAll: true } : {};

  // Mode 1: Batch semua 20 level tantangan
  if (values['all-levels']) {
    const baseOut = values.output || 'dist/kabiru-levels';
    const levels = gameConfig.QUESTS.flatMap((q) => q.levels.filter((lv) => !lv.isExample));
    for (const lv of levels) {
      const dir = join(baseOut, slugifyId(lv.id));
      await writeBundle(dir, {
        bundledHtml,
        bundledCss,
        baseJs,
        defaultConfig: { levelId: lv.id, ...extraCfg },
      });
    }
    console.log(`Berhasil membuat ${levels.length} paket per-level di ${baseOut}/ (masing-masing 3 file: index.html, style.css, script.js).`);
    return;
  }

  // Mode 2: Batch semua 6 quest
  if (values['all-quests']) {
    const baseOut = values.output || 'dist/kabiru-quests';
    for (const q of gameConfig.QUESTS) {
      const dir = join(baseOut, slugifyId(q.id));
      await writeBundle(dir, {
        bundledHtml,
        bundledCss,
        baseJs,
        defaultConfig: { questId: q.id, ...extraCfg },
      });
    }
    console.log(`Berhasil membuat ${gameConfig.QUESTS.length} paket per-quest di ${baseOut}/.`);
    return;
  }

  // Mode 3: Single level
  if (values.level) {
    const lv = gameConfig.levelById(values.level);
    if (!lv) {
      const valid = gameConfig.QUESTS.flatMap((q) => q.levels.map((l) => l.id)).join(', ');
      throw new Error(`Level "${values.level}" tidak ditemukan. Pilihan valid: ${valid}`);
    }
    const outDir = values.output || join('dist', `kabiru-level-${slugifyId(lv.id)}`);
    const { sizes, totalBytes } = await writeBundle(outDir, {
      bundledHtml,
      bundledCss,
      baseJs,
      defaultConfig: { levelId: lv.id, ...extraCfg },
    });
    console.log(`Paket Kabiru (Level ${lv.id}) tersimpan di ${outDir}:`);
    console.log(`  - index.html : ${toKB(sizes.html)}`);
    console.log(`  - style.css  : ${toKB(sizes.css)}`);
    console.log(`  - script.js  : ${toKB(sizes.js)}`);
    console.log(`  - Total      : ${toMB(totalBytes)} / 5.00 MB`);
    return;
  }

  // Mode 4: Single quest
  if (values.quest) {
    const q = gameConfig.questById(values.quest);
    if (!q) {
      const valid = gameConfig.QUESTS.map((x) => x.id).join(', ');
      throw new Error(`Quest "${values.quest}" tidak ditemukan. Pilihan valid: ${valid}`);
    }
    const outDir = values.output || join('dist', `kabiru-quest-${slugifyId(q.id)}`);
    const { sizes, totalBytes } = await writeBundle(outDir, {
      bundledHtml,
      bundledCss,
      baseJs,
      defaultConfig: { questId: q.id, ...extraCfg },
    });
    console.log(`Paket Kabiru (Quest ${q.id}) tersimpan di ${outDir}:`);
    console.log(`  - index.html : ${toKB(sizes.html)}`);
    console.log(`  - style.css  : ${toKB(sizes.css)}`);
    console.log(`  - script.js  : ${toKB(sizes.js)}`);
    console.log(`  - Total      : ${toMB(totalBytes)} / 5.00 MB`);
    return;
  }

  // Mode 5: Default (semua 20 level)
  const outDir = values.output || 'dist/kabiru';
  const { sizes, totalBytes } = await writeBundle(outDir, {
    bundledHtml,
    bundledCss,
    baseJs,
    defaultConfig: Object.keys(extraCfg).length ? extraCfg : null,
  });
  console.log(`Paket Kabiru CMS (Semua Level) berhasil dibuat di ${outDir}:`);
  console.log(`  - index.html : ${toKB(sizes.html)}`);
  console.log(`  - style.css  : ${toKB(sizes.css)}`);
  console.log(`  - script.js  : ${toKB(sizes.js)}`);
  console.log(`  - Total      : ${toMB(totalBytes)} / 5.00 MB`);
}

try {
  await exportKabiru();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
