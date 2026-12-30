// scripts/build-dist.mjs — 生成两份可离线直接打开的单文件分发包
//   dist/wordfall-full.html  完全版：6 章 30 关、全量词库、正常闯关存档
//   dist/wordfall-demo.html  演示版：前 2 章 10 关、L1–L2 + 精讲词词库、独立存档、演示版标识
// 所有 CSS / JS / 词库 / 图片 / 音频 / 视频都内联进 HTML，不依赖本地服务器或登录。
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

const MIME = {
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4'
};

async function dataUri(rel) {
  const buf = await readFile(path.join(root, rel));
  const ext = path.extname(rel).toLowerCase();
  const mime = MIME[ext];
  if (!mime) throw new Error(`未配置 MIME 类型的资源：${rel}`);
  return `data:${mime};base64,${buf.toString('base64')}`;
}

async function replaceAsync(str, regex, replacer) {
  const jobs = [];
  str.replace(regex, (...args) => { jobs.push(Promise.resolve(replacer(...args))); return ''; });
  const resolved = await Promise.all(jobs);
  let i = 0;
  return str.replace(regex, () => resolved[i++]);
}

// 读取原始词库/释义与精讲词名单（用于演示版裁剪）
async function loadRawData() {
  globalThis.window = globalThis;
  const stamp = `?t=${Date.now()}`;
  await import(pathToFileURL(path.join(root, 'vocab-data.js')).href + stamp);
  await import(pathToFileURL(path.join(root, 'gloss-data.js')).href + stamp);
  const data = await import(pathToFileURL(path.join(root, 'js/data.js')).href + stamp);
  return {
    pool: globalThis.WORDFALL_POOL,
    glosses: globalThis.WORDFALL_GLOSSES,
    richWords: data.rich.map(item => item.w)
  };
}

function demoWordData(raw) {
  const richSet = new Set(raw.richWords);
  // 演示版两章目标档为 1.0 / 1.75，只会抽到 L1–L2 词；精讲词单独保留（只走精讲题位）
  const pool = raw.pool.filter(([w, level]) => Number(level) <= 2 || richSet.has(w));
  const keep = new Set(pool.map(([w]) => w));
  const glosses = Object.fromEntries(Object.entries(raw.glosses).filter(([w]) => keep.has(w)));
  return { pool, glosses };
}

async function buildFlavor(flavor, raw) {
  const isDemo = flavor === 'demo';
  const outFile = isDemo ? 'wordfall-demo.html' : 'wordfall-full.html';

  // 1) 打包 JS（esbuild 把 ES 模块合成单个 IIFE，define 注入构建风味）
  const bundled = await esbuild.build({
    entryPoints: [path.join(root, 'js/main.js')],
    bundle: true,
    format: 'iife',
    target: ['es2020'],
    minify: true,
    legalComments: 'none',
    write: false,
    define: { __WF_BUILD__: JSON.stringify(flavor) }
  });
  const bundleJs = bundled.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');

  // 2) 词库内联
  let vocabJs;
  let glossJs;
  if (isDemo) {
    const { pool, glosses } = demoWordData(raw);
    vocabJs = `window.WORDFALL_POOL=${JSON.stringify(pool)};`;
    glossJs = `window.WORDFALL_GLOSSES=${JSON.stringify(glosses)};`;
  } else {
    vocabJs = (await readFile(path.join(root, 'vocab-data.js'), 'utf8')).replace(/<\/script/gi, '<\\/script');
    glossJs = (await readFile(path.join(root, 'gloss-data.js'), 'utf8')).replace(/<\/script/gi, '<\\/script');
  }

  // 3) 动态资源映射表：JS 里按角色/关卡拼接的图片路径经 assetUrl() 查这张表
  const dynamicAssets = [];
  for (let i = 1; i <= 8; i++) {
    dynamicAssets.push(`avatars/level-${i}-thumb.webp`, `avatars/level-${i}-transparent.webp`);
  }
  dynamicAssets.push('boss-1.png', 'boss-2.png', 'boss-3.png');
  const assetMap = {};
  for (const rel of dynamicAssets) assetMap[rel] = await dataUri(rel);
  const assetScript = `<script>window.__WF_ASSET_MAP__=${JSON.stringify(assetMap).replace(/<\/script/gi, '<\\/script')};</script>`;

  // 4) 组装 HTML
  let html = await readFile(path.join(root, 'index.html'), 'utf8');

  // 资源 preload 对单文件无意义，直接移除
  html = html.replace(/<link rel="preload"[^>]*>\s*/g, '');

  // CSS：内联 <style>，并把 CSS 里的本地 url(...) 换成 data URI（如 map.css 的壁纸底图）
  html = await replaceAsync(html, /<link rel="stylesheet" href="([^"]+)">/g, async (match, href) => {
    let css = await readFile(path.join(root, href), 'utf8');
    const refs = [...css.matchAll(/url\((['"]?)([^'")]+)\1\)/g)]
      .map(m => m[2])
      .filter(ref => !/^(?:data:|https?:|#)/i.test(ref));
    for (const ref of new Set(refs)) {
      const rel = path.posix.normalize(path.posix.join(path.posix.dirname(href), ref));
      css = css.split(ref).join(await dataUri(rel));
    }
    return `<style>/* ${href} */\n${css}\n</style>`;
  });

  // 静态资源属性（图片/音频/视频/封面）→ data URI
  html = await replaceAsync(
    html,
    /(src|poster)="([^"]+\.(?:png|webp|jpg|jpeg|mp3|mp4))"/g,
    async (match, attr, rel) => `${attr}="${await dataUri(rel)}"`
  );

  // 数据脚本与入口脚本
  const before = html;
  html = html.replace(/<script src="vocab-data\.js"><\/script>/, () => `<script>${vocabJs}</script>`);
  html = html.replace(/<script src="gloss-data\.js"><\/script>/, () => `<script>${glossJs}</script>`);
  html = html.replace(
    /<script type="module" src="js\/main\.js"><\/script>/,
    () => `${assetScript}\n<script>${bundleJs}</script>`
  );
  if (html === before) throw new Error('入口脚本替换失败：index.html 结构与预期不一致');

  // 演示版：首页静态占位与标题同步
  if (isDemo) {
    html = html.replace('<title>Wordfall · 词坠城</title>', '<title>Wordfall · 词坠城（演示版）</title>');
    html = html.replace('CH 1/30', 'CH 1/10');
  }

  await mkdir(dist, { recursive: true });
  const target = path.join(dist, outFile);
  await writeFile(target, html, 'utf8');
  return { outFile, bytes: Buffer.byteLength(html, 'utf8') };
}

const raw = await loadRawData();
const results = [];
results.push(await buildFlavor('full', raw));
results.push(await buildFlavor('demo', raw));
for (const r of results) {
  console.log(`${r.outFile}  ${(r.bytes / 1024 / 1024).toFixed(2)} MB`);
}
