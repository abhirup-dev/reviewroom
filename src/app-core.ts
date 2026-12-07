// ReviewApp: the shared context every panel, overlay and author element talks to.
// It owns data (meta, files, threads), preferences, navigation and the panel surface (dock or phone shell).
import type { Progress } from './kernel/state/progress.shared';
import type { GenerationSnapshot } from './review/generation.machine';
import type { Layouts } from './kernel/layouts/layout';
import type { DockviewApi } from 'dockview';
import type { Commands } from './kernel/commands';
import { Emitter, loadLocal, saveLocal } from './kernel/store';
import { refLabel } from './kernel/refs/browser';
import { anchorRef, symbolHits, symbolQuery, PR_DESCRIPTION, parseRef, type Ref } from './kernel/refs/refs.shared';
import { h, uid } from './kernel/dom';
import { renderMarkdown } from './kernel/markdown';
import { describeElement, findDocElement } from './kernel/refs/describe';
import { emptyState, type ChangedFile, type Commit, type DiffRange, type GitHubSnapshot, type ReviewMeta, type ReviewState, type SearchHit } from './kernel/state/model.shared';
import { applyOp } from './kernel/state/ops.shared';
import type { CodeProvider, Connection, StateBackend } from './kernel/providers/contracts';
import type { createReviewServices, ReviewServices } from './services';
import type { Walkthrough } from './slides/model.shared';
import type { Presentation } from './kernel/presentation';
import { ensurePanel, showPanel, type PanelSurface } from './kernel/dock';
import type { CodeTarget, Selection } from './review/navigation.shared';
import { fileType, isTestFile, reviewOrder } from './review/files.shared';
import type { Anchor, Op } from './kernel/state/schema.shared';

export interface Prefs {
  theme: 'system' | 'light' | 'dark';
  diffStyle: 'split' | 'unified';
  /** The walkthrough's view: auto picks split or unified per slide (slides/fit.ts); the others force one. */
  tourView: 'auto' | 'split' | 'unified';
  ignoreWhitespace: boolean;
  wrap: boolean;
  focus: 'all' | 'additions' | 'deletions';
  fileGroup: 'tree' | 'type' | 'flat';
  hideTests: boolean;
  hiddenTypes: string[];
  inlineThreads: boolean;
  lineDiff: 'word-alt' | 'char' | 'none';
  popoutPlacement: 'right' | 'below' | 'float';
  /** Agent: comments to the agent, agent threads listed. Team: code/PR comments to GitHub, GitHub threads listed. All: comments to the agent, every thread listed. */
  reviewMode: 'agent' | 'team' | 'all';
  /** The type set (tokens.css): Inter with Mona Sans headings and the system mono (GitHub-like), or the classic serif walkthrough. */
  typeface: 'github' | 'classic';
  /** Call stacks (`<rr-calls>`): leave test files out, pass through calls inside one struct or class, list only what
   *  the diff touches, group callers by file. */
  callsSkipTests: boolean;
  callsSkipSelf: boolean;
  callsOnlyChanged: boolean;
  callsByFile: boolean;
}

const defaultPrefs: Prefs = {
  theme: 'system',
  diffStyle: 'split',
  tourView: 'auto',
  ignoreWhitespace: false,
  wrap: false,
  focus: 'all',
  fileGroup: 'tree',
  hideTests: false,
  hiddenTypes: [],
  inlineThreads: true,
  lineDiff: 'word-alt',
  popoutPlacement: 'right',
  reviewMode: 'agent',
  typeface: 'github',
  callsSkipTests: true,
  callsSkipSelf: false,
  callsOnlyChanged: false,
  callsByFile: true,
};



export interface AppEvents extends Record<string, unknown> {
  state: ReviewState;
  prefs: Prefs;
  files: ChangedFile[];
  range: DiffRange;
  theme: 'light' | 'dark';
  'reveal-code': CodeTarget;
  /** a code panel finished a reveal: its lines are highlighted and on screen (or there was nothing to highlight) */
  'code-landed': { panel: string };
  'reveal-doc': { id: string; path?: string; threadId?: string };
  picker: boolean | 'alt';
  'open-thread': { id: string; focusComposer?: boolean };
  'compose-thread': { anchor: Anchor; quote?: string; to?: 'agent' | 'github' };
  /** ask the assistant (when the server runs one) about a code range or walkthrough block, with its text if known */
  'ask-assistant': {
    anchor: Extract<Anchor, { kind: 'code' | 'doc' | 'tour' }>;
    quote?: string;
    draft?: string;
    prompt?: string;
    send?: boolean;
    onResult?: (outcome: 'sent' | 'staged') => void;
  };
  'assistant-clear-draft': undefined;
  'assistant-state': {
    messages: readonly { role: string; text: string; ref?: string }[];
    activeStreamId: string | null;
    staged?: { ref: string; text: string };
  };
  selection: Selection;
  /** the report came again in place (takeReport, src/review/walkthrough.ts): what reads it reads it again */
  'doc-ready': HTMLElement;
  /** app.meta changed in place: a report taken in place brought a new #rr-meta (main.ts) */
  meta: ReviewMeta;
  /** What the reader is in: the deepest section or h3/h4 heading (by id, or `${PR_DESCRIPTION}:${path}`) whose top has passed the reading line. */
  'active-section': string;
  /** Which reading document is currently in front ('' for the default report, PR_DESCRIPTION for the PR description). */
  'active-doc': string;
  'active-file': string;
  'round-view': number;
  /** generation progress changed (progress.jsonl) */
  progress: Progress;
  /** where generation stands changed (src/review/generation.ts; `app.generation`) */
  generation: GenerationSnapshot;
  /** fetch the walkthrough and play it from slide 1, written or not (generation: playable, or "Show it anyway") */
  'walkthrough-show': void;
  /** the walkthrough changed on the server: fetch it again, open or not (the player keeps its slide where it still exists) */
  'walkthrough-load': void;
  /** the assistant's conversation changed on the server (a turn started, ended or paused) */
  'assistant-turn': void;
  /** the page's live event stream to its server went up or down (ServerState's own, not the round's badge) */
  connection: Connection;
  /** play the walkthrough at a step (ids; missing: the first) */
  'walkthrough-open': { chapter?: string; step?: string };
  /** walkthrough.json loaded (null: none, or invalid) */
  walkthrough: Walkthrough | null;
  toast: { text: string; kind?: 'info' | 'error'; action?: { label: string; run: () => void } };
}


export class ReviewApp {
  protected workbench?: { commands: Commands; layout: Layouts };
  readonly bus = new Emitter<AppEvents>();
  get commands(): Commands {
    if (!this.workbench) throw new Error('No command registry on this surface');
    return this.workbench.commands;
  }
  /** Shared targeting mode; CSS and the tools only reflect it. */
  picking: AppEvents['picker'] = false;
  setAnnotationAlt(on: boolean) {
    const mode = on ? 'alt' : false;
    if (this.picking !== true && this.picking !== mode) this.bus.emit('picker', mode);
  }
  meta!: ReviewMeta;
  provider!: CodeProvider;
  backend!: StateBackend;
  /** The review's layouts: the saved ones, the default, the one the dock was built from, and the dock's undo. */
  get layout(): Layouts {
    if (!this.workbench) throw new Error('No layouts on this surface');
    return this.workbench.layout;
  }
  state: ReviewState = emptyState();
  /** The PR's GitHub threads, when the review is a GitHub PR and the server can reach it. */
  github: GitHubSnapshot | null = null;
  prefs: Prefs;
  files: ChangedFile[] = [];
  commits: Commit[] = [];
  /** generation progress of the walkthrough and the report */
  progress: Progress = { walkthrough: { state: 'idle' }, report: { state: 'idle' } };
  /** where generation stands (src/review/generation.ts), once mounted */
  generation: GenerationSnapshot | null = null;
  /** walkthrough.json, once loaded and valid; `walkthroughIssues` when it breaks the schema */
  walkthrough: Walkthrough | null = null;
  walkthroughIssues: string[] | null = null;
  range!: DiffRange;
  /** The dock, once mounted; none on a phone. */
  dock?: DockviewApi;
  readonly presentation: Presentation;
  private mounted?: PanelSurface;
  /** Where panels open, once mounted (mountSurface): the dock's surface, or the phone shell. */
  get surface(): PanelSurface | undefined {
    return this.mounted;
  }
  /** The walkthrough root element once mounted (inside the walkthrough panel). */
  doc: HTMLElement | null = null;
  /** The PR's description from GitHub: read-only, but commentable like the walkthrough (anchors target PR_DESCRIPTION). */
  descDoc: HTMLElement = h('div', { id: PR_DESCRIPTION, class: 'rr-prose rr-doc' }, h('p', { class: 'rr-muted' }, 'Loading…'));
  private descKey?: string;
  /** Round being viewed in the walkthrough (current round unless browsing history). */
  viewRound = 0;
  selection: Selection = null;
  /** Esc handlers for open overlays, newest last; each returns true if it closed something. */
  private escapers: (() => boolean)[] = [];
  activeFile = '';
  /** Reading document currently in front ('' for the default report, PR_DESCRIPTION for the PR description). */
  activeDoc = '';
  /** Last active section or heading key emitted by scroll-spy, so a newly opened Contents starts synced. */
  activeSection = '';
  /** Set when the palette overlay mounts. */
  openPalette!: (initial?: string) => void;
  /** Set when the palette overlay mounts: what to type first for each of its modes (the desktop's `#` is threads and
   *  `@` symbols; the phone's `#` is symbols and it has no thread mode). */
  palettePrefixes!: { commands: string; symbols: string; text: string; threads?: string };
  pickRef!: () => Promise<string | null>;
  readonly services: ReviewServices;
  private cleanups: (() => void)[] = [];
  private disposed = false;
  private prefsKey: string;

  /** The presentation's panel surface (the dock's, or the phone shell), once it has mounted. */
  mountSurface(surface: PanelSurface) {
    this.mounted = surface;
  }

  /** Esc runs `close` before older handlers while it's registered; it returns true if it closed something.
   *  The returned function unregisters it. */
  registerEscape(close: () => boolean): () => void {
    this.escapers.push(close);
    return () => {
      const i = this.escapers.indexOf(close);
      if (i >= 0) this.escapers.splice(i, 1);
    };
  }

  /** Esc: the newest handler that closes something; false if none did. */
  escape(): boolean {
    return [...this.escapers].reverse().some((close) => close());
  }

  onDispose(cleanup: () => void) {
    if (this.disposed) cleanup();
    else this.cleanups.push(cleanup);
  }
  listen<K extends keyof DocumentEventMap>(target: Document, type: K, handler: (event: DocumentEventMap[K]) => void, options?: boolean | AddEventListenerOptions): void;
  listen<K extends keyof WindowEventMap>(target: Window, type: K, handler: (event: WindowEventMap[K]) => void, options?: boolean | AddEventListenerOptions): void;
  listen(target: EventTarget, type: string, handler: EventListener, options?: boolean | AddEventListenerOptions) {
    target.addEventListener(type, handler, options);
    this.onDispose(() => target.removeEventListener(type, handler, options));
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const cleanup of this.cleanups.splice(0).reverse()) cleanup();
    this.dock?.dispose();
    this.backend?.dispose?.();
    this.bus.clear();
  }

  constructor(
    public root: HTMLElement,
    createServices: (deps: Parameters<typeof createReviewServices>[0]) => Pick<ReviewServices, 'code'> & Partial<ReviewServices>,
    presentation: Presentation,
  ) {
    this.presentation = presentation;
    this.prefsKey = presentation.prefs.key;
    this.bus.on('active-doc', (id) => { this.activeDoc = id; });
    this.bus.on('active-section', (id) => { this.activeSection = id; });
    this.prefs = loadLocal(this.prefsKey, { ...defaultPrefs, ...presentation.prefs.defaults });
    const services = createServices({
      github: {
        backend: () => this.backend,
        snapshot: () => this.github,
        publish: (snapshot) => {
          this.github = snapshot;
          this.renderDescription();
          this.bus.emit('state', this.state);
        },
        error: (message) => this.toast(message, 'error'),
      },
      code: {
        provider: () => this.provider,
        range: () => this.range,
        meta: () => this.meta,
        commits: () => this.commits,
        files: () => this.files,
      },
      threads: {
        getState: () => this.state,
        getGitHub: () => this.github,
        getReviewMode: () => this.prefs.reviewMode,
        apply: (op) => this.apply(op),
        githubAct: (action) => this.services.github.act(action),
        uid,
      },
    });
    this.services = {
      code: services.code,
      get threads() {
        if (!services.threads) throw new Error('No thread service on this surface');
        return services.threads;
      },
      get github() {
        if (!services.github) throw new Error('No GitHub service on this surface');
        return services.github;
      },
    };
  }

  // ------------------------------------------------------------ prefs/theme
  setPref<K extends keyof Prefs>(k: K, v: Prefs[K]) {
    this.prefs = { ...this.prefs, [k]: v };
    saveLocal(this.prefsKey, this.prefs);
    this.bus.emit('prefs', this.prefs);
    if (k === 'theme' || k === 'typeface') this.applyTheme();
  }
  resolvedTheme(): 'light' | 'dark' {
    if (this.prefs.theme !== 'system') return this.prefs.theme;
    const host = document.documentElement.dataset.theme; // embedding host's explicit choice, if any
    if (host === 'light' || host === 'dark') return host;
    return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  applyTheme() {
    const t = this.resolvedTheme();
    document.documentElement.dataset.rrTheme = t;
    document.documentElement.style.colorScheme = t;
    document.documentElement.dataset.rrType = this.prefs.typeface;
    this.bus.emit('theme', t);
  }

  // ------------------------------------------------------------ code data
  async setRange(r: DiffRange) {
    this.range = r;
    this.files = (await this.provider.files(r)).sort(reviewOrder);
    this.bus.emit('range', r);
    this.bus.emit('files', this.files);
  }
  visibleFiles(): ChangedFile[] {
    return this.files.filter((f) => !(this.prefs.hideTests && isTestFile(f.path)) && !this.prefs.hiddenTypes.includes(fileType(f.path)));
  }

  // ------------------------------------------------------------ navigation
  /** Open anything addressable. Accepts an rr: string or a parsed Ref. */
  async open(ref: string | Ref) {
    const r = typeof ref === 'string' ? parseRef(ref) : ref;
    if (!r) return this.toast(`Unknown link: ${ref as string}`, 'error'); // a Ref always resolves
    switch (r.type) {
      case 'doc':
        ensurePanel(this, r.id === PR_DESCRIPTION ? 'description' : 'narrative');
        this.bus.emit('reveal-doc', { id: r.id, path: r.path });
        break;
      case 'code': {
        const side = r.rev === 'base' ? 'base' : 'head';
        const rev = r.rev !== 'base' && r.rev !== 'head' ? r.rev : undefined;
        // a path outside the diff has no hunks to show: open the whole file instead
        const view = this.files.some((f) => f.path === r.path) ? 'diff' : 'file';
        this.bus.emit('reveal-code', { path: r.path, side, start: r.start, end: r.end, rev, view });
        break;
      }
      case 'file':
        this.bus.emit('reveal-code', { path: r.path, side: r.rev === 'base' ? 'base' : 'head', start: r.start, end: r.end, rev: /^(base|head)$/.test(r.rev) ? undefined : r.rev, view: 'file' });
        break;
      case 'sym':
        return this.findSymbol(r.name);
      case 'thread':
        this.bus.emit('open-thread', { id: r.id });
        break;
      case 'round':
        this.bus.emit('round-view', r.n);
        break;
      case 'tour':
        this.bus.emit('walkthrough-open', { chapter: r.chapter, step: r.step });
        break;
    }
  }

  /** Search hits for an `rr:sym` name (`Name`, `Owner.Name`, `path:Name`), definitions first. */
  // shortcut: filters the first 60 hits (definitions come first), so a qualifier can miss when a name has more
  // definitions than that; pass a larger limit through search() if that shows up.
  async searchSymbol(name: string): Promise<SearchHit[]> {
    return symbolHits(await this.services.code.search(symbolQuery(name).word, true), name);
  }

  async findSymbol(name: string) {
    const hits = await this.searchSymbol(name);
    const defs = hits.filter((h) => h.kind === 'definition');
    const pick = defs.length === 1 ? defs[0] : hits.length === 1 ? hits[0] : null;
    if (pick) {
      const inDiff = this.files.some((f) => f.path === pick.path);
      this.bus.emit('reveal-code', { path: pick.path, side: 'head', start: pick.line, end: pick.line, view: inDiff ? 'diff' : 'file' });
    } else {
      this.openPalette?.((this.palettePrefixes?.symbols ?? '') + symbolQuery(name).word);
    }
    return hits;
  }

  /** Human name for a walkthrough element (section title, or "Table in Proto & storage"). */
  describeDoc(id: string, path?: string): string {
    const el = this.docElement(id, path);
    if (id === PR_DESCRIPTION) return path && el ? describeElement(el) + ' in the PR description' : 'PR description';
    return el ? describeElement(el) : id ? id.replace(/[-_]+/g, ' ') : 'Report';
  }
  docTitle = (id: string): string | undefined => {
    const el = this.doc?.querySelector(`#${CSS.escape(id)}`);
    if (!el) return undefined;
    const hd = el.matches('h1,h2,h3,h4') ? el : el.querySelector('h1,h2,h3,h4');
    return (hd?.textContent || el.getAttribute('data-title') || id).trim();
  };
  label(ref: string) {
    const r = parseRef(ref);
    if (!r) return 'Link';
    if (r.type === 'doc') return this.describeDoc(r.id, r.path);
    if (r.type === 'thread') {
      const t = this.services.threads.thread(r.id);
      return t ? 'Thread on ' + this.anchorLabel(t.anchor) : 'Thread';
    }
    if (r.type === 'sym') return r.name;
    if (r.type === 'tour') {
      const ch = this.walkthrough?.chapters.find((c) => c.id === r.chapter);
      const n = ch ? ch.steps.findIndex((s) => s.id === r.step) + 1 : 0;
      return ch && n ? `Walkthrough · ${ch.title} · slide ${n}` : 'Walkthrough slide';
    }
    return refLabel(r, this.docTitle);
  }
  anchorLabel(a: Anchor): string {
    if (a.kind === 'general') return 'General';
    if (a.kind === 'doc' && a.quote) return `“${a.quote.exact.length > 48 ? a.quote.exact.slice(0, 47) + '…' : a.quote.exact}”`;
    return this.label(anchorRef(a)!);
  }

  // ------------------------------------------------------------ threads
  /** The one way to change review state: apply locally, show it, hand it to the backend to store. */
  apply(op: Op): boolean {
    try {
      this.state = applyOp(this.state, op);
    } catch (e) {
      this.toast('Could not change that: ' + (e as Error).message, 'error');
      return false;
    }
    this.bus.emit('state', this.state);
    this.backend.apply(op, this.state);
    return true;
  }
  private renderDescription() {
    const d = this.github?.description;
    // only on change: rebuilding drops the reader's open <details> and moves highlights
    const key = d ? d.body + d.at : String(this.github?.ok);
    if (key === this.descKey) return;
    this.descKey = key;
    if (d) this.descDoc.innerHTML = renderMarkdown(d.body.trim() || '_No description._');
    else this.descDoc.replaceChildren(h('p', { class: 'rr-muted' }, 'The description shows for GitHub pull requests.'));
    // ids from the author's HTML would collide with the walkthrough's anchors
    this.descDoc.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  }
  /** The element a doc anchor points at, in the walkthrough or the PR description. */
  docElement(id: string, path?: string): Element | null {
    if (id === PR_DESCRIPTION) return findDocElement(this.descDoc, '', path);
    return this.doc && findDocElement(this.doc, id, path);
  }
  togglePin(ref: string) {
    this.apply({ op: 'setPin', ref, pinned: !this.state.pins.includes(ref) });
  }
  setViewed(path: string, viewed: boolean) {
    this.apply({ op: 'setViewed', path, viewed });
  }
  /** `to`: the send button ⌘↵ uses, when the comment can go to the agent or GitHub. */
  compose(anchor: Anchor, quote?: string, to?: 'agent' | 'github') {
    this.bus.emit('compose-thread', { anchor, quote, to });
  }

  // ------------------------------------------------------------ misc
  toast(text: string, kind: 'info' | 'error' = 'info', action?: { label: string; run: () => void }) {
    this.bus.emit('toast', { text, kind, action });
  }
  showPanel(id: string) {
    return showPanel(this, id);
  }
}
