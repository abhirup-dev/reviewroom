// reviewroom - entry point.
//
// A review page is any HTML file that loads this module and contains:
//
//   <rr-app>                                  (attributes: provider, api, layout, repo, base, head)
//     <script type="application/json" id="rr-meta">{ "title": "...", ... }</script>   (optional)
//     <rr-review> ...freeform HTML: sections, diagrams, scripts, anything... </rr-review>
//   </rr-app>
//
// Everything else - docking layout, diffs, files, contents, threads, rounds,
// palette, theming - is provided. See skills/reviewroom/references/authoring.md.
import cssText from './bundle.css' with { type: 'text' };
import { canInstall, install } from './kernel/install'; // first: it listens for Chrome's install prompt
import { h } from './kernel/dom';
import { loadRaw, rekeyStorage } from './kernel/store';
import { anchorOf, parseRef, formatRef, PR_DESCRIPTION } from './kernel/refs/refs.shared';
import { renderMarkdown } from './kernel/markdown';
import { emptyState, type ReviewMeta, type ReviewState, type Rev } from './kernel/state/model.shared';
import { ReviewApp } from './app';
import { createReviewServices } from './services';
import { definePanel, ensurePanel, type PanelDef } from './kernel/dock';
import type { LastLayout } from './kernel/layouts/layout.shared';
import { hubHref, saveLayoutDialog } from './kernel/header';
import type { PresentationModule } from './presentation';
import { restoreShell, watchShell } from './kernel/device';
import { currentForm } from './kernel/form';
import { presentationFor } from './kernel/presentation';
import { keepScroll, reloadOnChunkError, restoreScroll, startUpdates, wantReload } from './kernel/pwa';
import { sendDialog, submitReviewDialog, onGitHub } from './threads/controls';
import type { CodeProvider, StateBackend } from './kernel/providers/contracts';
import { BrowserState } from './kernel/providers/browser-state';
import { ServerState } from './kernel/providers/server-state';
import { GitHubProvider } from './review/providers/github';
import { LocalProvider } from './review/providers/local';
import { StaticProvider, type Fixture } from './review/providers/static';
import { defineElements, provideApp } from './review/elements';
import { loadEditor, mountThreadPopup } from './threads/view';
import { errorText } from './kernel/errors.shared';
import { mountHoverCards, mountPalette, mountSelectionRelease } from './review/overlays';
import { mountToasts } from './kernel/toasts';
import { mountTooltips, tip } from './kernel/tooltip';
import { codeAt, mountWalkthrough, renderWalkthroughPreview } from './slides/player';
import { findAssistantPrereq, formatPrereqPrompt, type AssistantPromptState } from './slides/prerequisites.shared';
import { renderPreview, registerPreviewExtensions } from './review/previews';
import { provideFocusCode } from './review/focus';
import { openInNewPanel } from './review/code';
import { registerWalkthroughExtension, takeReport } from './review/walkthrough';
import { mountGeneration } from './review/generation';
import './review/code';
import './review/files';
import './review/contents';
import './threads/panels';
import './threads/ci';
import { recapOnNewRound } from './threads/recap';

export { ReviewApp, definePanel, parseRef, formatRef, renderMarkdown, renderPreview, LocalProvider, GitHubProvider, StaticProvider, ServerState, BrowserState };
export type { CodeProvider, StateBackend, PanelDef, Fixture, ReviewMeta, ReviewState };

function injectCSS() {
  if (document.querySelector('style[data-reviewroom]') || document.querySelector('link[data-reviewroom]')) return;
  const s = document.createElement('style');
  s.dataset.reviewroom = '';
  s.textContent = cssText.replaceAll('__RR_FONTS__', new URL('./fonts', import.meta.url).href);
  document.head.prepend(s);
}

function readJSON(sel: string, root: ParentNode = document): unknown {
  const el = root.querySelector(sel);
  if (!el?.textContent?.trim()) return null;
  try {
    return JSON.parse(el.textContent);
  } catch (e) {
    console.error('[reviewroom] bad JSON in', sel, e);
    return null;
  }
}

async function pickProvider(root: HTMLElement, meta: Partial<ReviewMeta>, fx: Fixture | null): Promise<{ provider: CodeProvider; backend: 'server' | 'browser' }> {
  const want = root.getAttribute('provider') || 'auto';
  const api = root.getAttribute('api') || 'api';
  if (want === 'local' || want === 'auto') {
    const local = await LocalProvider.detect(api);
    if (local) return { provider: local, backend: 'server' };
    if (want === 'local') console.warn('[reviewroom] local server not reachable, falling back');
  }
  if (want === 'static' || (want === 'auto' && fx)) {
    if (!fx) throw new Error('provider="static" needs <script type="application/json" id="rr-fixture">');
    return { provider: new StaticProvider(fx), backend: 'browser' };
  }
  const repo = root.getAttribute('repo') || meta.repo;
  if (repo && meta.base && meta.head) {
    const token = loadRaw('reviewroom:github-token') || undefined;
    return { provider: new GitHubProvider(repo, meta.base, meta.head, token), backend: 'browser' };
  }
  throw new Error('No code source: run `reviewroom pr` or `reviewroom review`, or set repo/base/head for GitHub, or embed #rr-fixture.');
}

/** Agent-supplied colours: { "theme": { "light": { "surface-doc": "#fffdf8" }, "dark": { "bg": "#000" } } } in #rr-meta. */
export type ThemeOverrides = { light?: Record<string, string>; dark?: Record<string, string> };
function applyThemeOverrides(t: ThemeOverrides) {
  const decl = (o: Record<string, string> = {}) =>
    Object.entries(o)
      .filter(([k, v]) => /^[\w-]+$/.test(k) && !/[;{}<]/.test(v))
      .map(([k, v]) => `${k.startsWith('--') ? k : '--rr-' + k}:${v};`)
      .join('');
  const s = document.head.querySelector<HTMLStyleElement>('style[data-reviewroom-theme]') ?? document.head.appendChild(h('style', { 'data-reviewroom-theme': '' }));
  s.textContent = `:root{${decl(t.light)}}:root[data-rr-theme='dark']{${decl(t.dark)}}`;
}

/** What the page says of the review: its #rr-meta, under its <rr-app>'s own attributes. */
function authoredMeta(root: Element): Partial<ReviewMeta> & { theme?: ThemeOverrides } {
  const authored = (readJSON('#rr-meta', root) as (Partial<ReviewMeta> & { theme?: ThemeOverrides }) | null) ?? {};
  for (const k of ['repo', 'base', 'head', 'title'] as const) if (root.getAttribute(k)) authored[k] = root.getAttribute(k)!;
  return authored;
}

/** A report taken in place (takeReport) brings its page's #rr-meta: the header and the tab show it, as a reload would.
 *  The review's identity (route, range) and what the server may do here stay as they are. */
function takeMeta(app: ReviewApp, page: Document) {
  const root = page.querySelector('rr-app');
  if (!root) return;
  // shortcut: a field the new #rr-meta drops keeps its old value until a reload; refetch provider.meta() if that matters
  const { theme, assistant: _a, generate: _g, routeId: _r, base: _b, head: _h, ...fromReport } = authoredMeta(root);
  applyThemeOverrides(theme ?? {});
  Object.assign(app.meta, fromReport);
  document.title = page.title || app.meta.title;
  app.bus.emit('meta', app.meta);
}

export interface BootOptions {
  provider?: CodeProvider;
  backend?: StateBackend;
  reload?: () => void;
}

export async function boot(root: HTMLElement | null = document.querySelector('rr-app'), options: BootOptions = {}): Promise<ReviewApp> {
  if (!root) throw new Error('reviewroom: no <rr-app> element');
  injectCSS();
  defineElements();
  const app = new ReviewApp(root, createReviewServices, presentationFor(currentForm()));
  // each presentation is its own chunk, fetched alongside the review: the desktop never loads the phone's code, the
  // phone upright never loads the dock (dockview)
  const form = app.presentation.form;
  const presentation: Promise<PresentationModule> =
    form === 'phone' ? import('./phone').then((m) => m.phone) : form === 'turned' ? import('./turned').then((m) => m.turned) : import('./presentation').then((m) => m.desktop);
  presentation.catch(() => {}); // awaited with the review below
  startUpdates(import.meta.url, app); // before loading: an old shell that can't load the review still updates
  app.applyTheme();
  const themeQuery = matchMedia('(prefers-color-scheme: dark)');
  const onTheme = () => { if (app.prefs.theme === 'system') app.applyTheme(); };
  themeQuery.addEventListener('change', onTheme);
  app.onDispose(() => themeQuery.removeEventListener('change', onTheme));

  const authored = authoredMeta(root);
  if (authored.theme) applyThemeOverrides(authored.theme);
  const fixture = readJSON('#rr-fixture') as Fixture | null;
  const seedState = readJSON('#rr-state') as ReviewState | null;
  const seedTour = document.querySelector('#rr-walkthrough')?.textContent ?? undefined;
  const review = root.querySelector('rr-review') as HTMLElement | null;
  const doc = review ?? h('rr-review', null, h('p', { class: 'rr-muted' }, 'No report yet.'));
  doc.remove();
  doc.classList.add('rr-prose', 'rr-doc');
  app.doc = doc;
  root.replaceChildren(h('div', { class: 'rr-loading' }, h('div', { class: 'rr-skeleton' }), 'Loading review…'));

  let lastLayout: LastLayout | null = null;
  let ui!: PresentationModule;
  try {
    const { provider, backend } = options.provider ? { provider: options.provider, backend: 'browser' as const } : await pickProvider(root, authored, fixture);
    app.provider = provider;
    const pm = await provider.meta();
    // what the server may do here (run the assistant, generate) is the server's to say, never the report's own #rr-meta
    const { assistant: _assistant, generate: _generate, ...fromReport } = authored;
    const meta = { ...pm, ...fromReport, ...(provider.name === 'local' ? { base: pm.base, head: pm.head, assistant: pm.assistant, generate: pm.generate } : { assistant: undefined, generate: undefined }) } as ReviewMeta;
    meta.title ||= document.title || 'Code review';
    meta.base ||= 'base';
    meta.head ||= 'head';
    const titleId = [meta.repo, meta.number, meta.title].filter(Boolean).join('#').replace(/\s+/g, '-').slice(0, 80);
    meta.routeId ||= titleId; // the server sends the directory hash: titles collide once every review shares the hub's origin
    rekeyStorage(titleId, meta.routeId);
    app.meta = meta;
    if (!document.title) document.title = meta.title;
    app.backend = options.backend ?? (backend === 'server' ? new ServerState(root.getAttribute('api') || 'api') : new BrowserState(meta.routeId, seedState ?? undefined, seedTour));
    app.state = { ...emptyState(), ...(await app.backend.load()) };
    app.progress = await app.backend.progress?.() ?? app.progress;
    const layouts = app.backend.layouts;
    [app.layout.saved, app.layout.defaultId, lastLayout] = await Promise.all([layouts.get('saved').catch(() => ({})), layouts.get('default').catch(() => null), layouts.get('last').catch(() => null)]);
    app.viewRound = app.state.round;
    app.commits = await provider.commits().catch(() => []);
    await app.setRange({ base: meta.base, head: meta.head, label: 'All changes', key: 'all' });
    ui = await presentation;
  } catch (e) {
    app.dispose();
    // a chunk that won't load (a build replaced since this page loaded, or offline): the update flow reloads instead
    if (!reloadOnChunkError(e)) root.replaceChildren(h('div', { class: 'rr-fatal' }, h('strong', null, 'Could not load the review'), h('pre', null, errorText(e))));
    throw e;
  }

  registerPreviewExtensions({ tour: renderWalkthroughPreview });
  provideFocusCode(app, { openFile: (path, view, at) => openInNewPanel(app, path, view, 'center', undefined, at) });
  provideApp(app);
  const dockHost = h('div', { class: 'rr-dock' });
  app.bus.on('picker', (on) => {
    app.picking = on;
    root.classList.toggle('is-picking', !!on);
    if (!on) return;
    app.selection = null;
    document.getSelection()?.removeAllRanges();
    app.bus.emit('selection', null);
  });
  for (const event of ['compose-thread', 'open-thread', 'round-view'] as const)
    app.bus.on(event, () => app.bus.emit('picker', false));
  app.bus.on('selection', (s) => { if (s && app.picking) app.bus.emit('picker', false); });
  app.listen(window, 'keyup', (e) => { if (e.key === 'Alt') app.setAnnotationAlt(false); });
  app.listen(window, 'blur', () => app.setAnnotationAlt(false));
  root.replaceChildren(ui.header(app), dockHost);
  registerWalkthroughExtension(ui.walkthrough); // before the surface creates the panel
  root.classList.add('rr-root');
  mountToasts(app);
  mountTooltips(app);
  mountPalette(app, ui.palette);
  mountSelectionRelease(app);
  ui.selection?.(app);
  mountHoverCards(app);
  mountThreadPopup(app);
  mountGeneration(app); // first: the headers, the player and the report read where it stands
  let assistantState: AssistantPromptState | null = null;
  app.onDispose(app.bus.on('assistant-state', (s) => { assistantState = s; }));
  const tour = mountWalkthrough(app, {
    formFactory: ui.player,
    resolveCode: (ref) => codeAt(app, ref),
    holdCommands: (playing) => { app.commands.held = playing; },
    openLink: (ref) => void app.open(ref),
    threads: {
      compose: (anchor) => app.compose(anchor),
      onSlide: (chapter, step) => app.state.threads.flatMap((t) => t.status === 'open' && t.anchor.kind === 'tour' && t.anchor.chapter === chapter && t.anchor.step === step ? [t.id] : []),
      open: (id) => app.bus.emit('open-thread', { id }),
    },
    prerequisites: {
      available: () => !!app.commands.get('assistant.ask'),
      state: (chapter, step, question) => findAssistantPrereq(assistantState, chapter, step, question),
      trigger: (anchor, question, action, { pause }) => {
        const match = findAssistantPrereq(assistantState, anchor.chapter, anchor.step, question);
        if (match?.action === action) {
          if (match.status === 'staged') {
            app.bus.emit('assistant-clear-draft', undefined);
            return;
          }
          pause();
          app.commands.run('assistant.open');
          return;
        }
        app.bus.emit('ask-assistant', {
          anchor,
          quote: question,
          draft: formatPrereqPrompt(question, action),
          prompt: `${action === 'report' ? 'Explain in report' : 'Add to walkthrough'}: ${question.trim()}`,
          send: true,
          onResult: (outcome) => {
            if (outcome === 'sent') pause();
            else app.toast('Assistant is busy - prompt staged in Claude panel', 'info', { label: 'Open Claude', run: () => { pause(); app.commands.run('assistant.open'); } });
          },
        });
      },
      subscribe: (repaint) => app.bus.on('assistant-state', repaint),
    },
  });
  ui.mountSurface(app, dockHost, { lastLayout });
  watchShell(app);
  registerCommands(app);
  app.commands.scopeOf = (t) => ((t as Element | null)?.closest?.('[data-rr-scope]')?.getAttribute('data-rr-scope') as 'code' | 'narrative' | null) ?? 'global';
  app.onDispose(app.commands.attach(document));

  const reloadReview = () => {
    if (!options.reload) return wantReload('review', 'the review changed');
    keepScroll();
    options.reload();
  };
  app.backend.subscribe?.({
    // generation (review/generation.ts) decides what it means
    progress: (p) => {
      app.progress = p;
      app.bus.emit('progress', p);
    },
    assistant: () => app.bus.emit('assistant-turn', undefined),
    state: (s) => {
      app.state = s;
      app.bus.emit('state', s);
    },
    error: (text) => app.toast(text, 'error'),
    unsaved: (on) => app.root.classList.toggle('is-unsaved', on),
    status: (s) => (['approved', 'offline'] as const).forEach((k) => app.root.classList.toggle('is-' + k, s === k)),
    connection: (c) => app.bus.emit('connection', c),
    github: (s) => app.services.github.set(s),
    // the backend has let a save in flight finish first; held while the reader is busy (pwa.ts busy(): the loading
    // screen and the playing walkthrough among it)
    review: reloadReview,
    // a document in place: the walkthrough as the player's data, the report swapped in, unless threads are anchored in it
    changed: (docs) => {
      if (docs.includes('walkthrough')) app.bus.emit('walkthrough-load', undefined);
      if (!docs.includes('report')) return;
      if (app.state.threads.some((t) => t.anchor.kind === 'doc' && t.anchor.target !== PR_DESCRIPTION)) return reloadReview();
      void takeReport(app).then((page) => (page ? takeMeta(app, page) : reloadReview()));
    },
  });
  restoreScroll();
  restoreShell(app);
  app.bus.emit('state', app.state);
  app.bus.emit('prefs', app.prefs);
  recapOnNewRound(app);
  // the composer's editor stays out of the first paint, then loads while the reviewer reads
  const idle = setTimeout(() => loadEditor().catch(() => {}), 1500);
  app.onDispose(() => clearTimeout(idle));
  if (app.backend.github) {
    const age = () => Date.now() - Date.parse(app.github?.at ?? '');
    // the server answers from its cache at once; refetch when that cache is old
    app.backend.github().then(
      (s) => {
        app.services.github.set(s);
        if (s.ok && age() > 30_000) app.services.github.refresh().catch(() => {});
      },
      () => {},
    );
    if (app.presentation.canArrange) app.bus.on('state', () => app.layout.offerAvailable()); // the phone shell repaints its pages on state itself
    // colleagues comment while you read: refetch when you come back to the tab
    app.listen(document, 'visibilitychange', () => {
      if (document.visibilityState === 'visible' && app.github?.ok && age() > 30_000) app.services.github.refresh().catch(() => {});
    });
    // while CI runs on the latest commit, follow it
    const refreshTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && app.github?.ci?.[0]?.state === 'pending' && age() > 30_000) app.services.github.refresh().catch(() => {});
    }, 10_000);
    app.onDispose(() => clearInterval(refreshTimer));
  }

  // Public API for agent-authored scripts inside the review.
  const api = {
    app,
    open: (ref: string) => app.open(ref),
    /** Play the walkthrough, at a chapter and step (ids) or from the start. */
    walkthrough: (chapter?: string, step?: string) => app.bus.emit('walkthrough-open', { chapter, step }),
    /** For `reviewroom slide-lint`, not for review authors: measure a step on screen. */
    auditWalkthrough: tour.audit,
    findSymbol: (name: string) => app.findSymbol(name),
    read: (path: string, rev: Rev = 'head') => app.services.code.read(path, rev === 'base' || rev === 'head' ? app.services.code.revFor(rev) : rev),
    files: () => app.files,
    search: (q: string, symbol = false) => app.services.code.search(q, symbol),
    comment: (ref: string, body?: string) => {
      const anchor = anchorOf(ref);
      return body ? app.services.threads.createThread(anchor, body) : app.compose(anchor);
    },
    on: app.bus.on.bind(app.bus),
    commands: app.commands,
    definePanel,
    // the dock hands agents its panel; a phone has nothing to arrange, so a layout that exists is already applied
    addPanel: (id: string, params?: Record<string, unknown>) => (app.presentation.canArrange ? app.layout.ensurePanel(id, params) : void ensurePanel(app, id, params)),
    layout: (name: string) => (app.presentation.canArrange ? app.layout.apply(name) : !!app.layout.all()[name]),
    toast: (t: string) => app.toast(t),
    theme: () => app.resolvedTheme(),
    markdown: renderMarkdown,
    tip,
  };
  Object.assign(window, { rr: api });
  app.onDispose(() => { if (Reflect.get(window, 'rr') === api) Reflect.deleteProperty(window, 'rr'); });
  window.dispatchEvent(new CustomEvent('reviewroom:ready', { detail: api }));
  return app;
}

function registerCommands(app: ReviewApp) {
  const C = app.commands;
  const pal = (q = '') => () => app.openPalette(q);
  const codeCmd = (name: string) => () => {
    const scroller = (document.activeElement?.closest('.rr-code-panel') ?? document.querySelector('.rr-code-panel'));
    if (scroller && !scroller.checkVisibility({ visibilityProperty: true })) ensurePanel(app, 'code'); // on a phone, from another tab: show where it moves
    scroller?.dispatchEvent(new CustomEvent('rr-code-cmd', { detail: name }));
  };
  C.register(
    { id: 'palette', title: 'Go to anything', group: 'Navigate', keys: ['mod+k'], run: pal('') },
    { id: 'palette.commands', title: 'Show all commands', group: 'Navigate', keys: ['mod+shift+p', '?'], run: pal('>') },
    { id: 'palette.symbols', title: 'Find symbol', group: 'Navigate', keys: ['mod+shift+o', '#'], run: pal('#') },
    { id: 'palette.search', title: 'Search code', group: 'Navigate', keys: ['mod+shift+f', '/'], run: pal('/') },
    { id: 'hub', title: 'All reviews', group: 'Navigate', hint: 'Every review running on this machine', when: () => app.backend.kind === 'server', run: () => window.open(hubHref(), '_blank') },
    { id: 'focus.narrative', title: 'Focus the report', group: 'Panels', keys: ['g n'], run: () => { ensurePanel(app, 'narrative'); (document.querySelector('.rr-narrative-scroll') as HTMLElement)?.focus(); } },
    { id: 'focus.code', title: 'Focus code', group: 'Panels', keys: ['g c'], run: () => { ensurePanel(app, 'code'); (document.querySelector('.rr-code-scroll') as HTMLElement)?.focus(); } },
    { id: 'focus.files', title: 'Show files', group: 'Panels', keys: ['g f'], run: () => ensurePanel(app, 'files') },
    { id: 'focus.threads', title: 'Show threads', group: 'Panels', keys: ['g t'], run: () => ensurePanel(app, 'threads') },
    { id: 'focus.toc', title: 'Show contents', group: 'Panels', keys: ['g o'], run: () => ensurePanel(app, 'toc') },
    { id: 'walkthrough.play', title: 'Play the walkthrough', group: 'Navigate', keys: ['g w'], run: () => app.bus.emit('walkthrough-open', {}) },
    { id: 'layout.saveDefault', title: 'Save layout as default…', group: 'Layout', hint: 'Reviews without a layout of their own open like this', when: () => app.presentation.canArrange, run: () => saveLayoutDialog(app, true) },
    { id: 'layout.undo', title: 'Undo layout change', group: 'Layout', hint: 'Back to the layout before the last change', when: () => app.layout.canUndo(), run: () => app.layout.undo() },
    { id: 'layout.reset', title: 'Reset layout', group: 'Layout', hint: 'Every panel back where it started', when: () => app.presentation.canArrange, run: () => app.layout.reset() },
    ...Object.keys(app.layout.all()).map((id) => app.layout.command(id)),
    { id: 'theme.toggle', title: 'Toggle light / dark', group: 'View', run: () => app.setPref('theme', app.resolvedTheme() === 'dark' ? 'light' : 'dark') },
    { id: 'app.install', title: 'Install app', group: 'View', hint: 'Its own window; on a phone, an icon on the home screen', when: canInstall, run: () => void install() },
    { id: 'theme.system', title: 'Theme: follow system', group: 'View', run: () => app.setPref('theme', 'system') },
    { id: 'type.github', title: 'Typography: default', group: 'View', hint: 'Inter text, Mona Sans headings, code in the system monospace', when: () => app.prefs.typeface !== 'github', run: () => app.setPref('typeface', 'github') },
    { id: 'type.classic', title: 'Typography: classic serif', group: 'View', hint: 'A Source Serif walkthrough between Inter and JetBrains Mono', when: () => app.prefs.typeface !== 'classic', run: () => app.setPref('typeface', 'classic') },
    { id: 'diff.split', title: 'Toggle split / unified diff', group: 'Code', keys: ['s'], scope: 'code', run: () => app.setPref('diffStyle', app.prefs.diffStyle === 'split' ? 'unified' : 'split') },
    { id: 'diff.wrap', title: 'Toggle line wrap', group: 'Code', keys: ['w'], scope: 'code', run: () => app.setPref('wrap', !app.prefs.wrap) },
    { id: 'diff.ws', title: 'Toggle ignore whitespace', group: 'Code', keys: ['i'], scope: 'code', run: () => app.setPref('ignoreWhitespace', !app.prefs.ignoreWhitespace) },
    { id: 'diff.focus.add', title: 'Focus on new code', group: 'Code', keys: ['+'], scope: 'code', run: () => app.setPref('focus', app.prefs.focus === 'additions' ? 'all' : 'additions') },
    { id: 'diff.focus.del', title: 'Focus on old code', group: 'Code', keys: ['-'], scope: 'code', run: () => app.setPref('focus', app.prefs.focus === 'deletions' ? 'all' : 'deletions') },
    { id: 'diff.next', title: 'Next change', group: 'Code', keys: ['j'], scope: 'code', run: codeCmd('next') },
    { id: 'diff.prev', title: 'Previous change', group: 'Code', keys: ['k'], scope: 'code', run: codeCmd('prev') },
    { id: 'diff.nextFile', title: 'Next file', group: 'Code', keys: ['] f', 'shift+j'], scope: 'code', run: codeCmd('nextFile') },
    { id: 'diff.prevFile', title: 'Previous file', group: 'Code', keys: ['[ f', 'shift+k'], scope: 'code', run: codeCmd('prevFile') },
    { id: 'diff.viewed', title: 'Mark current file viewed', group: 'Code', keys: ['v'], scope: 'code', run: () => app.activeFile && app.setViewed(app.activeFile, app.state.viewed[app.activeFile] === undefined) },
    { id: 'files.tests', title: 'Toggle test files', group: 'Files', run: () => app.setPref('hideTests', !app.prefs.hideTests) },
    { id: 'doc.next', title: 'Next section', group: 'Report', keys: [']', 'n'], scope: 'narrative', run: () => stepSection(app, 1) },
    { id: 'doc.prev', title: 'Previous section', group: 'Report', keys: ['[', 'p'], scope: 'narrative', run: () => stepSection(app, -1) },
    { id: 'pick', title: 'Pick an element to comment on', group: 'Comments', keys: ['x'], run: () => app.bus.emit('picker', !app.picking) },
    { id: 'comment.selection', title: 'Comment on selection', group: 'Comments', keys: ['c'], when: () => !!app.selection, run: () => {
      const s = app.selection!;
      app.compose(s.kind === 'code' ? { kind: 'code', path: s.path, rev: s.side, start: s.start, end: s.end } : s.anchor, s.kind === 'doc' ? s.label : undefined);
    } },
    { id: 'comment.general', title: 'New general comment', group: 'Comments', run: () => app.compose({ kind: 'general' }) },
    { id: 'round.send', title: 'Finish round & send feedback (Team review: submit your GitHub review)', group: 'Rounds', keys: ['mod+shift+enter'], run: () => (app.services.threads.teamMode ? submitReviewDialog(app) : sendDialog(app)) },
    { id: 'github.refresh', title: 'Refresh GitHub comments', group: 'GitHub', when: () => onGitHub(app), run: () => app.services.github.refresh() },
    { id: 'round.current', title: 'Back to current round', group: 'Rounds', run: () => app.bus.emit('round-view', 0) },
    { id: 'escape', title: 'Close / clear selection', group: 'View', keys: ['escape'], run: () => {
      // innermost first: overlays (newest first), then the selection, then pick mode
      if (app.escape()) return;
      if (app.picking) return app.bus.emit('picker', false);
      app.selection = null;
      document.getSelection()?.removeAllRanges();
      app.bus.emit('selection', null);
    } },
  );
}

function stepSection(app: ReviewApp, dir: 1 | -1) {
  const secs = [...(app.doc?.querySelectorAll('section[id]') ?? [])].filter((s) => !s.parentElement?.closest('section[id]'));
  const sc = document.querySelector('.rr-narrative-scroll') as HTMLElement;
  if (!sc || !secs.length) return;
  if (!sc.checkVisibility()) ensurePanel(app, 'narrative'); // on a phone, from another tab: hidden, it measures nothing
  const top = sc.getBoundingClientRect().top + 60;
  const idx = secs.findIndex((s) => s.getBoundingClientRect().top > top + 2);
  const cur = idx < 0 ? secs.length : idx;
  const target = dir > 0 ? secs[cur] : secs[Math.max(0, cur - 2)];
  if (target) app.bus.emit('reveal-doc', { id: target.id });
}

// Auto-boot when loaded on a page with <rr-app> (opt out with <rr-app manual>).
if (typeof document !== 'undefined') {
  const go = () => {
    const root = document.querySelector('rr-app');
    if (root && !root.hasAttribute('manual')) boot(root as HTMLElement).catch((e) => console.error('[reviewroom]', e));
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go);
  else go();
}
