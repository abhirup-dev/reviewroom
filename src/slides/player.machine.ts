// The guided walkthrough player as two machines, render-agnostic (the view, src/slides/player.ts, provides the
// rendering actions and the ref resolver):
//
//   walkthroughMachine   closed ──open──▶ open { playing ⇄ paused } ──close──▶ closed
//                        while open it runs a paneMachine child and tells it what the current step shows
//   paneMachine          idle ─show─▶ resolving ─▶ gliding (same files: move the highlights) ─▶ landing ─▶ showing
//                                              └─▶ entering (mount) ────────────────────────────┘
//                        landing waits until every code chunk's panel says its lines are on screen (`landed`,
//                        src/review/reveal.machine.ts), or gives up (`late`); showing settles (the view drops what the
//                        new chunks replaced, kept over them until then)
//                        a new `show` in any state starts over; the stale lookup is cancelled with its state
import { assign, fromPromise, sendTo, setup } from 'xstate';
import { target, type PaneWant, type Walkthrough, type WalkthroughPosition } from './model.shared';

// ------------------------------------------------------------------ the code pane

/** Where a code link lands (a CodeTarget). */
export type CodeAt = { path: string; side: 'base' | 'head'; start?: number; end?: number; rev?: string; view?: 'diff' | 'file' };
/** A chunk's identity, independent of the lines highlighted within it. */
export const sameCode = (a: CodeAt | null | undefined, b: CodeAt | null | undefined) =>
  !!a && !!b && a.path === b.path && a.side === b.side && (a.view ?? 'diff') === (b.view ?? 'diff') && a.rev === b.rev;
/** One stacked chunk: a code view of `code`, or (no code: a section, an unknown symbol) a preview of the link. */
export type Slot = { ref: string; code: CodeAt | null };
/** What the pane shows, resolved. */
export type PaneShown = { kind: 'refs'; slots: Slot[] } | { kind: 'empty' };

/** `pending`: code chunks whose panel has not landed yet; `late`: landing timed out (what is on screen may still move) */
type PaneCtx = { want: PaneWant | null; next: PaneShown | null; shown: PaneShown | null; pending: number; late: boolean; fresh: boolean };
type PaneEvent = { type: 'show'; want: PaneWant; fresh?: boolean } | { type: 'clear' } | { type: 'landed' } | { type: 'rebuild' };

/** Every code chunk's panel lands once per step (its reveal, or a glide's). */
const toLand = (s: PaneShown | null) => (s?.kind === 'refs' ? s.slots.filter((x) => x.code).length : 0);

/** Same files in the same order: the views stay, only their highlights move. */
const sameLayout = (a: PaneShown | null, b: PaneShown | null) =>
  a?.kind === 'refs' && b?.kind === 'refs' && a.slots.length === b.slots.length && a.slots.every((s, i) => sameCode(s.code, b.slots[i].code));

// a show from any state starts over at resolving; from resolving itself it re-enters, which stops the stale lookup
const show = { show: { target: '#pane.resolving', actions: 'want' } } as const;
// what is on screen, built anew (the reader changed how code is drawn); it lands and settles like any mount
const rebuild = { rebuild: { target: '#pane.entering', actions: 'reshow' } } as const;

export const paneMachine = setup({
  types: { context: {} as PaneCtx, events: {} as PaneEvent, input: {} as PaneWant | null },
  actors: {
    /** links -> where each lands (symbols need a search); empty passes through */
    resolve: fromPromise<PaneShown, PaneWant>(async ({ input }) => (input.kind === 'refs' ? { kind: 'refs', slots: input.refs.map((ref) => ({ ref, code: null })) } : input)),
  },
  actions: {
    /** put `context.next` on screen in new views (what they replace stays until `settle`) */
    mount: () => {},
    /** move the highlights of the views on screen to `context.next` */
    glide: () => {},
    /** dispose the views on screen */
    unmount: () => {},
    /** what is on screen has landed (or landing gave up): drop what it replaced */
    settle: () => {},
    want: assign(({ event }) => event.type === 'show' ? { want: event.want, fresh: !!event.fresh } : {}),
    /** what is in `next` is now on screen; its chunks are to land */
    shown: assign(({ context }) => ({ shown: context.next, pending: toLand(context.next), late: false })),
    reshow: assign({ next: ({ context }) => context.shown }),
  },
  guards: { sameLayout: ({ context }) => !context.fresh && sameLayout(context.shown, context.next), wanted: ({ context }) => context.want !== null, landed: ({ context }) => context.pending <= 0 },
  delays: { land: 4000 },
}).createMachine({
  id: 'pane',
  context: ({ input }) => ({ want: input ?? null, next: null, shown: null, pending: 0, late: false, fresh: false }),
  initial: 'starting',
  on: { clear: { target: '.idle', actions: ['unmount', assign({ shown: null, next: null, want: null })] } },
  states: {
    starting: { always: [{ guard: 'wanted', target: 'resolving' }, { target: 'idle' }] },
    idle: { on: show },
    resolving: {
      on: { show: { target: 'resolving', reenter: true, actions: 'want' } },
      invoke: {
        src: 'resolve',
        input: ({ context }) => context.want!,
        onDone: { target: 'deciding', actions: assign({ next: ({ event }) => event.output }) },
        onError: { target: 'entering', actions: assign({ next: { kind: 'empty' } }) },
      },
    },
    deciding: { always: [{ guard: 'sameLayout', target: 'gliding' }, { target: 'entering' }] },
    gliding: {
      entry: ['glide', 'shown'],
      always: 'landing',
    },
    entering: {
      entry: ['mount', 'shown'],
      always: 'landing',
    },
    landing: {
      always: { guard: 'landed', target: 'showing' },
      after: { land: { target: 'showing', actions: assign({ late: true }) } },
      on: { ...show, ...rebuild, landed: { actions: assign({ pending: ({ context }) => context.pending - 1 }) } },
    },
    showing: { entry: 'settle', on: { ...show, ...rebuild } },
  },
});

// ------------------------------------------------------------------ the player

type Ctx = WalkthroughPosition;

type WalkthroughEvent =
  | { type: 'load'; doc: Walkthrough | null }
  /** by ids; unknown or missing ids start at the first chapter / step */
  | { type: 'open'; chapter?: string; step?: string }
  | { type: 'next' }
  | { type: 'prev' }
  /** by indices, clamped */
  | { type: 'goto'; chapter: number; step: number }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'close' }
  /** show these links in the pane without changing the step (a link in the narration, a chip); none: the step's own */
  | { type: 'focus'; refs?: string[] }
  | { type: 'reset-code' }
  /** a code panel of the pane's has its lines on screen (passed to the pane) */
  | { type: 'landed' };

const clamp = (n: number, max: number) => Math.max(0, Math.min(Math.trunc(n) || 0, max)); // NaN, fractions: still a real index
const at = (doc: Walkthrough, chapter: number, step: number) => {
  const c = clamp(chapter, doc.chapters.length - 1);
  return { chapter: c, step: clamp(step, doc.chapters[c].steps.length - 1) };
};

// every move re-aims the pane at the new step
const move = { next: { actions: ['next', 'aim'] }, prev: { actions: ['prev', 'aim'] }, goto: { actions: ['goto', 'aim'] } } as const;

export const walkthroughMachine = setup({
  types: { context: {} as Ctx, events: {} as WalkthroughEvent },
  actors: { pane: paneMachine },
  guards: { loaded: ({ context }) => context.doc !== null, docless: ({ event }) => event.type === 'load' && !event.doc },
  actions: {
    open: assign(({ context: { doc }, event }) => {
      if (event.type !== 'open' || !doc) return {};
      const c = Math.max(0, doc.chapters.findIndex((ch) => ch.id === event.chapter));
      return { chapter: c, step: Math.max(0, doc.chapters[c].steps.findIndex((s) => s.id === event.step)) };
    }),
    next: assign(({ context: { doc, chapter, step } }) =>
      step < doc!.chapters[chapter].steps.length - 1 ? { step: step + 1 } : chapter < doc!.chapters.length - 1 ? { chapter: chapter + 1, step: 0 } : {},
    ),
    prev: assign(({ context: { doc, chapter, step } }) =>
      step > 0 ? { step: step - 1 } : chapter > 0 ? { chapter: chapter - 1, step: doc!.chapters[chapter - 1].steps.length - 1 } : {},
    ),
    goto: assign(({ context, event }) => (event.type === 'goto' ? at(context.doc!, event.chapter, event.step) : {})),
    // a reloaded document keeps the position where it still exists
    load: assign(({ context, event }) => {
      if (event.type !== 'load') return {};
      const doc = event.doc;
      if (!doc) return { doc };
      const previous = context.doc?.chapters[context.chapter];
      const chapter = doc.chapters.findIndex((c) => c.id === previous?.id);
      const step = chapter < 0 ? -1 : doc.chapters[chapter].steps.findIndex((s) => s.id === previous?.steps[context.step]?.id);
      return { doc, ...at(doc, chapter < 0 ? context.chapter : chapter, step < 0 ? context.step : step) };
    }),
    /** point the pane at the current step, or at the links of a `focus` */
    aim: sendTo('pane', ({ context, event }) => ({
      type: 'show' as const,
      want: event.type === 'focus' && event.refs?.length ? { kind: 'refs' as const, refs: event.refs } : target(context),
      fresh: event.type === 'reset-code',
    })),
  },
}).createMachine({
  id: 'walkthrough',
  context: { doc: null, chapter: 0, step: 0 },
  initial: 'closed',
  on: { load: [{ guard: 'docless', target: '.closed', actions: 'load' }, { actions: 'load' }] },
  states: {
    closed: { on: { open: { guard: 'loaded', target: 'open', actions: 'open' } } },
    open: {
      // the pane starts on the step opened; every move after that re-aims it
      invoke: { id: 'pane', src: 'pane', input: ({ context }) => target(context) },
      // a stopped actor runs no exit actions: have the pane dispose its views while it still can
      exit: sendTo('pane', { type: 'clear' }),
      initial: 'playing',
      on: { ...move, load: [{ guard: 'docless', target: 'closed', actions: 'load' }, { actions: ['load', 'aim'] }], focus: { actions: 'aim' }, 'reset-code': { actions: 'aim' }, landed: { actions: sendTo('pane', { type: 'landed' }) }, close: 'closed' },
      states: {
        playing: { on: { open: { actions: ['open', 'aim'] }, pause: 'paused' } },
        paused: { on: { open: { target: 'playing', actions: ['open', 'aim'] }, resume: 'playing' } },
      },
    },
  },
});
