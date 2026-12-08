// Client build with Bun: dist/reviewroom.js (+ lazy chunks, mostly syntax grammars), dist/reviewroom.css,
// dist/fonts/, dist/emoji.json, the hub's page (dist/hub.js, dist/hub.css), and the CLI with its dependencies bundled in: dist/cli/reviewroom.js. `bun scripts/build.ts --watch` rebuilds on change. build-demo.ts reuses clientBuild().
import type { BunPlugin } from 'bun';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { readFileSync, readdirSync, realpathSync, writeFileSync, mkdirSync, copyFileSync, rmSync, chmodSync, watch } from 'node:fs';
import { isPhone } from './features-imports';
import { stubShiki } from './shiki';

const root = new URL('..', import.meta.url).pathname;
// RR_DIST: build somewhere other than dist/ (e2e/build.test.ts, so it never wipes the dist/ parallel tests run)
const at = (p: string) => (process.env.RR_DIST && /^dist(\/|$)/.test(p) ? process.env.RR_DIST + p.slice(4) : root + p);
const tablerLicenseFile = 'src/kernel/LICENSE.tabler-icons';
const tablerLicenseBanner = () => `/*! Tabler Icons\n${readFileSync(at(tablerLicenseFile), 'utf8').trimEnd()}\n*/`;

// Fragments within a group must stay interleaved in this order: regrouping them by owner would change the cascade.
const shellStyles = [
  'src/kernel/styles/shell.css',
  'src/threads/styles/feedback-status.css',
  'src/review/styles/selection-cursor.css',
  'src/kernel/styles/buttons.css',
  'src/threads/styles/feedback-buttons.css',
  'src/kernel/styles/controls.css',
];

const panelsStyles = [
  'src/review/styles/panel-surfaces.css',
  'src/kernel/styles/panels.css',
  'src/kernel/styles/side-head.css',
  'src/threads/styles/filter-author.css',
  'src/review/styles/sidebar.css',
  'src/review/styles/files.css',
  'src/review/styles/toc.css',
  'src/review/styles/chip-icon.css',
  'src/review/styles/code.css',
  'src/review/styles/diffs.css',
  'src/threads/styles/inline.css',
  'src/review/styles/walkthrough.css',
  'src/threads/styles/rail.css',
  'src/review/styles/selection.css',
  'src/threads/styles/panel.css',
  'src/review/styles/responsive-panels.css',
  'src/threads/styles/ci.css',
  'src/review/styles/description.css',
  'src/threads/styles/markers.css',
  'src/kernel/styles/slot.css',
  'src/assistant/assistant.css',
];

const overlaysStyles = [
  'src/kernel/styles/dialogs.css',
  'src/threads/styles/thread.css',
  'src/threads/styles/window.css',
  'src/threads/styles/composer.css',
  'src/review/styles/references.css',
  'src/threads/styles/embeds.css',
  'src/review/styles/snippet.css',
  'src/review/styles/palette.css',
  'src/kernel/styles/menus.css',
  'src/review/styles/hover.css',
  'src/review/styles/calls.css',
  'src/kernel/styles/toasts.css',
  'src/kernel/styles/tooltips.css',
  'src/threads/styles/composer-editor.css',
];

const styles = [
  // Shared tokens precede every component and feature that consumes them.
  ['src/kernel/styles/tokens.css', 'src/kernel/styles/tokens.phone.css'],
  shellStyles,
  panelsStyles,
  overlaysStyles,
  ['src/slides/styles/slides.css'],
  ['src/review/styles/generation.css'],
  ['src/review/styles/content.css', 'src/kernel/styles/prose.css'],
  ['src/review/styles/diagrams.css'],
  ['src/kernel/styles/dockview.css'],
  // The phone shell, then each feature's phone rules (they override the shell's and their desktop rules).
  [
    'src/kernel/styles/phone.css',
    'src/review/styles/review.phone.css',
    'src/threads/styles/threads.phone.css',
    'src/slides/styles/slides.phone.css',
  ],
];

// Hub cascade: tokens, shell controls, overlays, then hub-specific rules.
const hubStyles = [
  ['src/kernel/styles/tokens.css', 'src/kernel/styles/tokens.phone.css'],
  shellStyles,
  overlaysStyles,
  ['src/kernel/styles/prose.css', 'src/hub/styles/hub.css'],
];

const dockviewCss = () => readFileSync(at('node_modules/dockview/dist/styles/dockview.css'), 'utf8');

// Fonts ship with the tool (latin, variable) so typography never depends on the network.
// [family, package, file, style]
export const fonts: [family: string, pkg: string, file: string, style: string][] = [
  ['Inter', 'inter', 'inter-latin-opsz-normal.woff2', 'normal'],
  ['Inter', 'inter', 'inter-latin-opsz-italic.woff2', 'italic'],
  ['Source Serif 4', 'source-serif-4', 'source-serif-4-latin-opsz-normal.woff2', 'normal'],
  ['Source Serif 4', 'source-serif-4', 'source-serif-4-latin-opsz-italic.woff2', 'italic'],
  ['JetBrains Mono', 'jetbrains-mono', 'jetbrains-mono-latin-wght-normal.woff2', 'normal'],
  ['JetBrains Mono', 'jetbrains-mono', 'jetbrains-mono-latin-wght-italic.woff2', 'italic'],
  ['Mona Sans', 'mona-sans', 'mona-sans-latin-wght-normal.woff2', 'normal'],
  ['Mona Sans', 'mona-sans', 'mona-sans-latin-wght-italic.woff2', 'italic'],
];
export const fontFile = (pkg: string, file: string) => at(`node_modules/@fontsource-variable/${pkg}/files/${file}`);
type FontSrc = (pkg: string, file: string) => string;
const fontFaces = (src: FontSrc) =>
  fonts.map(([family, pkg, file, style]) => `@font-face{font-family:'${family}';font-style:${style};font-weight:100 900;font-display:swap;src:url(${src(pkg, file)}) format('woff2');}`).join('\n');

const sheet = (path: string) => `/* ${path} */\n` + readFileSync(at(path), 'utf8');
const sheets = (groups: string[][]) => groups.map((group) => group.map(sheet).join('')).join('\n');

/** The hub's page (src/hub/): the shared tokens and controls, without the review's panels. */
const hubCss = () => [fontFaces((_pkg, file) => `./fonts/${file}`), sheets(hubStyles)].join('\n');
// lit-html's production files, not the dev-mode ones Bun's "development" export condition picks (it drops that
// condition only when NODE_ENV=production at startup, which would change every bundle)
const litProduction: BunPlugin = {
  name: 'lit-html-production',
  setup(build) {
    build.onResolve({ filter: /^lit-html(\/.*)?$/ }, (args) => ({ path: at(`node_modules/lit-html/${args.path.slice('lit-html/'.length) || 'lit-html.js'}`) }));
  },
};

/** All client CSS. `fontSrc(pkg, file)` says where each font is served from. */
export const clientCss = (fontSrc: FontSrc) => [fontFaces(fontSrc), dockviewCss(), sheets(styles)].join('\n');

// The id hashes the client output, so the client is built with a same-length stand-in (keeps source maps aligned) swapped for the id after.
const BUILD_PLACEHOLDER = 'rr-build-id!';

/** Bundle the client. The CSS is inlined into the JS (src/bundle.css exists only in the build) and injected at boot. */
export function clientBuild({ css, files, plugins = [], ...opts }: { css: string } & Omit<Bun.BuildConfig, 'entrypoints'> & { entrypoints?: string[] }) {
  return Bun.build({
    entrypoints: [at('src/main.ts')],
    format: 'esm',
    target: 'browser',
    minify: true,
    // The single-file demo has no dist/ alongside it.
    banner: opts.splitting ? undefined : tablerLicenseBanner(),
    files: { ...files, [realpathSync(at('src')) + '/bundle.css']: css },
    define: { __RR_BUILD__: JSON.stringify(BUILD_PLACEHOLDER) },
    plugins,
    ...opts,
  });
}

async function buildStandalone() {
  const languages = [
    'typescript', 'javascript', 'tsx', 'jsx', 'go', 'python', 'kotlin', 'java', 'swift', 'rust',
    'sql', 'yaml', 'json', 'shellscript', 'bash', 'css', 'html', 'markdown', 'diff', 'proto', 'protobuf',
  ];
  const result = await Bun.build({
    entrypoints: [at('src/standalone.ts')],
    format: 'esm',
    target: 'browser',
    minify: true,
    banner: tablerLicenseBanner(),
    splitting: false,
    metafile: true,
    plugins: [stubShiki(languages)],
  });
  if (!result.success) throw new AggregateError(result.logs, 'standalone build failed');
  const outputs = Object.values(result.metafile!.outputs);
  const forbidden = /(?:^|\/)(?:src\/(?:threads|assistant|hub|kernel\/layouts)\/|src\/(?:presentation|phone|turned)\.ts$|node_modules\/(?:dockview[^/]*|@codemirror)\/)/;
  const leaks = outputs.flatMap((o) => Object.keys(o.inputs).filter((file) => forbidden.test(file)));
  if (leaks.length) fail(`standalone loads ${[...new Set(leaks)].join(', ')}`);
  if (outputs.length !== 1 || outputs[0].imports.length) fail('standalone must be a single module with no imports');
  const js = (await result.outputs[0].text()).replace(/<\/script/gi, '<\\/script');
  const inlineFonts = fontFaces((pkg, file) => `data:font/woff2;base64,${readFileSync(fontFile(pkg, file)).toString('base64')}`);
  const css = sheets(styles.map((group) => group.filter((file) => !/(?:src\/(?:threads|assistant)\/|(?:\.phone|\/phone|\/dockview)\.css$)/.test(file)))) + sheet('src/slides/styles/slides.standalone.css');
  // The CLI replaces these two markers in one pass, so marker text in the walkthrough stays literal.
  const shell = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'">
<title><!--RR_TITLE--></title>
<style>${inlineFonts}
${css}</style></head>
<body><rr-app class="rr-root"></rr-app>
<script type="application/json" id="rr-bundle"><!--RR_BUNDLE--></script>
<script type="module">${js}</script></body></html>`;
  writeFileSync(at('dist/standalone.html'), shell);
  console.log(`standalone shell: ${Buffer.byteLength(js)} bytes JS, ${Buffer.byteLength(css)} CSS, ${Buffer.byteLength(inlineFonts)} inline fonts`);
}

async function build() {
  const t = performance.now();
  rmSync(at('dist'), { recursive: true, force: true });
  mkdirSync(at('dist/fonts'), { recursive: true });
  copyFileSync(at(tablerLicenseFile), at('dist/LICENSE.tabler-icons'));
  for (const [, pkg, file] of fonts) copyFileSync(fontFile(pkg, file), at(`dist/fonts/${file}`));
  // the composer's emoji picker reads its data from here (its default is a CDN); GitHub's shortcodes for search
  copyFileSync(at('node_modules/emoji-picker-element-data/en/github/data.json'), at('dist/emoji.json'));
  // the web app manifest (served at the hub root) and its icons. Its start_url and scope stay ./ and it has no id:
  // changing either orphans installed Home Screen icons
  for (const f of readdirSync(at('src/pwa'))) copyFileSync(at(`src/pwa/${f}`), at(`dist/${f}`));
  writeFileSync(at('dist/reviewroom.css'), clientCss((_pkg, file) => `./fonts/${file}`));
  // __RR_FONTS__ is resolved at runtime against the script's own URL (injectCSS in src/main.ts)
  // One browser build lets the hub and review share kernels such as the icon registry. The virtual entries
  // keep the public URLs stable and preserve the review entry's exports for code that imports it.
  const reviewEntry = at('src/reviewroom.ts');
  const hubEntry = at('src/hub.ts');
  const client = await clientBuild({
    entrypoints: [reviewEntry, hubEntry],
    files: { [reviewEntry]: "export * from './main';", [hubEntry]: "import './hub/main';" },
    css: clientCss((_pkg, file) => `__RR_FONTS__/${file}`),
    outdir: at('dist'),
    splitting: true,
    sourcemap: 'linked',
    metafile: true,
    plugins: [litProduction],
    naming: { entry: '[name].[ext]', chunk: 'chunks/[name]-[hash].[ext]' },
  });
  writeFileSync(at('dist/hub.css'), hubCss());
  // dist/cli/ sits as deep as cli/lib/, so the CLI's `../..` package-root lookup holds in both
  // the experimental assistant's packages (cli/lib/assistant.ts) load from node_modules: the harness reads its bridge
  // files beside its own module, which bundling breaks
  const external = ['ai', '@ai-sdk/*', 'ai-sdk-sandbox-local'];
  const cli = await Bun.build({ entrypoints: [at('cli/reviewroom.ts'), at('scripts/setup-sem.ts')], target: 'bun', format: 'esm', outdir: at('dist/cli'), naming: '[name].js', external });
  for (const r of [client, cli]) {
    if (r.success) continue;
    for (const log of r.logs) console.error(log);
    throw new Error('build failed');
  }
  chmodSync(at('dist/cli/reviewroom.js'), 0o755);
  // Each presentation is a lazy chunk (src/main.ts), part of the app shell: precached with the editor, so a page that is
  // open keeps working offline (its first composer, say). Pages themselves come from the network (src/sw.ts).
  const meta = client.metafile!;
  const lazy = (src: string) => Object.entries(meta.outputs).find(([, o]) => o.entryPoint?.endsWith(src))?.[0] ?? fail(`no chunk for ${src}`);
  // the composer's editor (CodeMirror) loads when the first composer opens; it too is part of the shell
  const [desktop, phone, turned, editor] = ['src/presentation.ts', 'src/phone.ts', 'src/turned.ts', 'src/threads/editor.ts'].map(lazy);
  // what each form loads before it draws: the entry, its presentation chunk, and their static imports
  const inputs = (...entries: string[]) => ['./reviewroom.js', ...[...staticImports(meta, ...entries)].map((p) => `./${p}`)].flatMap((o) => Object.keys(meta.outputs[o]?.inputs ?? {}));
  const leaks = (what: string, found: string[]) => found.length && fail(`${what}: ${[...new Set(found)].join(', ')}`);
  leaks('phone code the desktop loads', inputs('./reviewroom.js', desktop).filter(isPhone));
  leaks('dockview the phone loads', inputs('./reviewroom.js', phone).filter((i) => i.includes('node_modules/dockview')));
  // a module's URL is its chunk's: anything resolved against it (sw.js, build-info.json, fonts) belongs in the entry
  leaks('import.meta.url in a shared chunk (pass the entry\'s URL in)', Object.keys(meta.outputs).filter((o) => o.startsWith('./chunks/') && o.endsWith('.js') && readFileSync(at(`dist/${o.slice(2)}`), 'utf8').includes('import.meta.url')));
  leaks('CodeMirror at boot', inputs('./reviewroom.js', desktop, phone, turned).filter((i) => i.includes('node_modules/@codemirror')));
  const reviewShell = staticImports(meta, './reviewroom.js', desktop, phone, turned, editor);
  const hubShell = staticImports(meta, './hub.js');
  const iconOutputs = Object.entries(meta.outputs).filter(([, o]) => Object.keys(o.inputs).some((p) => p.endsWith('/kernel/tabler-icons.ts')));
  const iconChunk = iconOutputs[0]?.[0].replace(/^\.\//, '');
  if (iconOutputs.length !== 1 || !iconChunk || !reviewShell.has(iconChunk) || !hubShell.has(iconChunk)) {
    fail('the hub and the review must share one Tabler icon chunk');
  }
  await buildStandalone();
  await buildWorker(new Set([...reviewShell, ...hubShell]));
  await precompress();
  console.log(`built dist/ in ${Math.round(performance.now() - t)}ms`);
}

/**
 * The chunks the `entries` load before they run (their static imports, transitively), as dist/-relative paths. A lazy
 * entry (an output of a dynamic import) is itself included.
 */
const fail = (why: string): never => {
  throw new Error(`build: ${why}`);
};

function staticImports(meta: NonNullable<Bun.BuildOutput['metafile']>, ...entries: string[]) {
  const seen = new Set<string>();
  const walk = (out: string) => {
    for (const i of meta.outputs[out]?.imports ?? []) {
      if (i.kind !== 'import-statement' || seen.has(i.path)) continue;
      seen.add(i.path);
      walk(i.path);
    }
  };
  for (const e of entries) {
    seen.add(e);
    walk(e);
  }
  return new Set([...seen].map((p) => p.replace(/^\.\//, '')));
}

/**
 * The build id (a hash of the client's files), dist/build-info.json, and dist/sw.js with the id and precache list baked in.
 * The worker precaches the app shell: entries, CSS, fonts and the chunks the entry imports statically. The lazy chunks
 * (~900, mostly syntax grammars) and emoji.json (~0.4MB, only the emoji picker reads it) are cached at runtime.
 */
async function buildWorker(shellChunks: Set<string>) {
  const skip = /^(cli\/|sw\.js$|standalone\.html$|build-info\.json$|emoji\.json$|manifest\.webmanifest$)|\.(map|br)$/;
  const files = readdirSync(at('dist'), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => `${e.parentPath}/${e.name}`.slice(at('dist/').length))
    .filter((f) => !skip.test(f))
    .sort();
  const h = crypto.createHash('sha256');
  for (const f of files) h.update(f + '\0').update(readFileSync(at(`dist/${f}`)));
  const id = h.digest('hex').slice(0, 12);
  for (const f of files.filter((f) => f.endsWith('.js'))) {
    const js = readFileSync(at(`dist/${f}`), 'utf8');
    if (js.includes(BUILD_PLACEHOLDER)) writeFileSync(at(`dist/${f}`), js.replaceAll(BUILD_PLACEHOLDER, id));
  }
  writeFileSync(at('dist/build-info.json'), JSON.stringify({ id }) + '\n');
  const sw = await Bun.build({
    entrypoints: [at('src/sw.ts')],
    target: 'browser',
    minify: true,
    define: { __RR_BUILD__: JSON.stringify(id), __RR_PRECACHE__: JSON.stringify(files.filter((f) => !f.startsWith('chunks/') || shellChunks.has(f)).map((f) => `/_rr/${f}`)) },
    outdir: at('dist'),
    naming: 'sw.js',
  });
  if (!sw.success) {
    for (const log of sw.logs) console.error(log);
    throw new Error('build failed');
  }
}

/**
 * A Brotli copy (`<file>.br`) of each text file the client serves, written last (after the build id is baked in).
 * serveClient() sends it to browsers that accept br (secure origins, so the phone through its HTTPS front): ~18%
 * smaller than the gzip compress() makes on the fly, and no per-request CPU.
 */
async function precompress() {
  const brotli = promisify(zlib.brotliCompress);
  const text = readdirSync(at('dist'), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(js|css|json|webmanifest|svg)$/.test(e.name) && !e.parentPath.startsWith(at('dist/cli')))
    .map((e) => `${e.parentPath}/${e.name}`);
  const params = { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT };
  await Promise.all(text.map(async (f) => writeFileSync(`${f}.br`, await brotli(readFileSync(f), { params }))));
}

if (import.meta.main) {
  await build();
  if (process.argv.includes('--watch')) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const rebuild = () => {
      clearTimeout(timer);
      timer = setTimeout(() => build().catch((e) => console.error(e.message)), 80);
    };
    watch(at('src'), { recursive: true }, rebuild);
    watch(at('cli'), { recursive: true }, rebuild);
    console.log('watching src/ and cli/ ...');
  }
}
