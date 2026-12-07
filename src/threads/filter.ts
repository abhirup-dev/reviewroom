// Which threads the Threads window lists. Agent and GitHub threads are filtered alike: by source, by where they are,
// by who started them.
import { authorName, avatarUrl, h, plural } from '../kernel/dom';
import { popMenu, menuItem, menuLabel } from '../kernel/menus';
import { codeThreadsOn, isCodeThreadOn, openCodeThreadsOn } from '../review/files.shared';
import { PR_DESCRIPTION } from '../kernel/refs/refs.shared';
import type { Thread } from '../kernel/state/model.shared';
import { authorOf, shows, type ThreadSource } from '../kernel/state/threads.shared';
import type { ReviewApp } from '../app';

export type Where = 'code' | 'report' | 'walkthrough' | 'pr';
export const WHERE: Record<Where, string> = { code: 'Code', report: 'Report', walkthrough: 'Walkthrough', pr: 'PR' };

export const whereOf = (t: Thread): Where =>
  t.anchor.kind === 'tour' ? 'walkthrough'
  : t.anchor.kind === 'code' || t.anchor.kind === 'symbol' ? 'code'
  : t.anchor.kind === 'doc' && t.anchor.target !== PR_DESCRIPTION ? 'report'
  : 'pr';

/** Who started a thread: you (here or on GitHub), the agent, or a colleague by login. */
export function starter(t: Thread) {
  const a = t.messages[0] ? authorOf(t.messages[0]) : { kind: 'you' as const, mine: true };
  if (a.mine) return { key: 'you', label: 'You', avatar: undefined, order: 0 };
  if (a.kind === 'agent') return { key: 'agent', label: authorName(a), avatar: undefined, order: 1 };
  return { key: 'gh:' + a.login, label: '@' + a.login, avatar: a.avatar, order: 2 };
}

const same = <T,>(a: Set<T>, b: Set<T>) => a.size === b.size && [...a].every((x) => b.has(x));

export class ThreadFilter {
  /** Agent or GitHub threads, picked here; null = what the review mode lists. */
  private sources: Set<ThreadSource> | null = null;
  readonly where = new Set<Where>();
  /** Thread starters to show (starter().key); empty = everyone. */
  readonly starters = new Set<string>();
  file: string | undefined;
  private mode = '';
  constructor(private app: ReviewApp) {}

  /** The sources shown. Switching the review mode starts over from that mode's default. */
  listed() {
    const mode = this.app.github?.ok ? this.app.prefs.reviewMode : 'all';
    if (mode !== this.mode) {
      this.mode = mode;
      this.clear();
    }
    return this.sources ?? this.app.services.threads.listedSources();
  }
  inScope(threads: Thread[], status?: Thread['status']) {
    const sources = this.listed();
    const scoped = this.file
      ? status === 'open' ? openCodeThreadsOn(threads, this.file) : codeThreadsOn(threads, this.file)
      : threads;
    return scoped.filter(t => (!status || t.status === status) && shows(sources, t)
      && (!this.where.size || this.where.has(whereOf(t))) && (!this.starters.size || this.starters.has(starter(t).key)));
  }
  /** How many choices narrow the list past the review mode's default (the Filter button's count). */
  narrowed() {
    this.listed(); // a review mode change resets first
    return (this.sources && !same(this.sources, this.app.services.threads.listedSources()) ? 1 : 0) + this.where.size + this.starters.size + Number(!!this.file);
  }
  clear() {
    this.file = undefined;
    this.sources = null;
    this.where.clear();
    this.starters.clear();
  }
  /** Every thread, whatever the review mode lists. */
  showAll() {
    this.clear();
    this.sources = new Set(['agent', 'github']);
  }
  forFile(path: string) {
    this.listed();
    this.showAll();
    this.file = path;
  }
  /** What the list holds, in words: "GitHub threads started by @ana". */
  describe() {
    const src = this.listed();
    const what = src.size === 2 ? 'threads' : src.has('agent') ? 'agent threads' : 'GitHub threads';
    return this.starters.size ? `${what} started by ${[...this.starters].map((k) => (k === 'you' ? 'you' : k.replace(/^gh:/, '@'))).join(', ')}` : what;
  }

  /** The filter menu under `anchor`; each toggle re-renders (`changed`) and reopens it in place. */
  menu(anchor: HTMLElement, changed: () => void) {
    const src = this.listed();
    const threads = this.app.services.threads.threads().filter((t) => !t.gh?.conversation && (!this.file || isCodeThreadOn(t, this.file)));
    const again = (fn: () => void) => () => { fn(); changed(); this.menu(anchor, changed); };
    const flip = <T,>(set: Set<T>, v: T) => again(() => (set.has(v) ? set.delete(v) : set.add(v)));
    const toggleSource = (s: ThreadSource) => again(() => {
      const next = new Set(src);
      if (next.has(s) && next.size > 1) next.delete(s);
      else next.add(s);
      this.sources = next;
    });
    const inSource = threads.filter((t) => shows(src, t));
    const n = (f: (t: Thread) => boolean) => String(inSource.filter(f).length);
    // only people whose threads the sources let through, plus anyone already picked
    const people = new Map<string, ReturnType<typeof starter>>();
    threads.filter((t) => shows(src, t) || this.starters.has(starter(t).key)).forEach((t) => people.set(starter(t).key, starter(t)));
    popMenu(anchor, (close) => [
      ...(this.app.github?.ok
        ? [
            menuLabel('Show'),
            menuItem('Agent threads', toggleSource('agent'), { checked: src.has('agent'), hint: String(threads.filter((t) => !t.gh).length) }),
            menuItem('GitHub threads', toggleSource('github'), { checked: src.has('github'), hint: String(threads.filter((t) => !!t.gh).length) }),
          ]
        : []),
      menuLabel('Where'),
      ...(Object.keys(WHERE) as Where[]).map((w) => menuItem(WHERE[w], flip(this.where, w), { checked: this.where.has(w), hint: n((t) => whereOf(t) === w) })),
      menuLabel('Started by'),
      menuItem('Everyone', again(() => this.starters.clear()), { checked: !this.starters.size }),
      ...[...people.values()]
        .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))
        .map((p) =>
          menuItem(h('span', { class: 'rr-filter-author' }, p.avatar ? h('img', { src: avatarUrl(p.avatar, 32), alt: '' }) : null, p.label), flip(this.starters, p.key), {
            checked: this.starters.has(p.key),
            hint: n((t) => starter(t).key === p.key),
          }),
        ),
      this.narrowed() ? menuItem('Back to the default for this mode', () => { close(); this.clear(); changed(); }, { icon: 'round', hint: plural(this.narrowed(), 'choice') }) : null,
    ]);
  }
}
