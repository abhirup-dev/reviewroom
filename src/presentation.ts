// What a presentation draws: its header, its panel surface, and its part of each seam (Refactor 3.0, rr-486). main.ts
// picks one by app.presentation (kernel/presentation.ts) and loads it lazily; this is the desktop's, the phone's is
// src/phone.ts, a turned phone's src/turned.ts. Only the presentations with a dock import dockview.
import { h } from './kernel/dom';
import { AGENT } from './kernel/agent';
import { agentMark } from './kernel/dom';
import { buildHeader } from './kernel/header';
import { buildStatusBar } from './kernel/statusbar.desktop';
import * as dock from './kernel/dockview';
import type { LastLayout } from './kernel/layouts/layout.shared';
import { githubPanelAvailability } from './threads/docking';
import { generateButton, generationIndicator, onGenerationHeader, provideLiveChat } from './review/generation';
import { githubControls, queueStatus, roundStatusControls, subscribeThreadHeader, threadHeaderControls } from './threads/controls';
import type { WalkthroughExtension } from './review/walkthrough';
import { mountQuoteComment, type PaletteHost, type PaletteVariant } from './review/overlays';
import { mountDesktopPalette } from './review/palette.desktop';
import type { PlayerFormFactory } from './slides/player';
import { walkthroughCards } from './slides/card';
import { provideContentsLead } from './review/contents';
import { mountThreadsPill, mountThreadsWindow } from './threads/window.desktop';
import { mountSendPill } from './threads/send-pill.desktop';
import { threadsHost } from './threads/host';
import { provideInlineThread } from './review/code';
import { inlineThreadCard } from './threads/inline';
import { summarizePrereqPrompt } from './slides/prerequisites.shared';
import type { ReviewApp } from './app';
import { registerAssistant } from './assistant/panel';

export interface PresentationModule {
  /** The header above the panels. */
  header(app: ReviewApp): HTMLElement;
  /** The status bar under them, if the presentation has one. */
  statusBar?(app: ReviewApp): HTMLElement;
  /** The panel surface (the dock, or the phone shell) into `host`; `lastLayout` is the dock's last layout. */
  mountSurface(app: ReviewApp, host: HTMLElement, ctx: { lastLayout: LastLayout | null }): void;

  // Each seam's part (rr-486): features never ask which presentation they're in, they take what main.ts hands them.
  /** What it adds to the walkthrough panel (not the description): the phone's Contents button. */
  walkthrough?: WalkthroughExtension;
  /** The shared palette's variant (the phone's search), when the presentation has no palette of its own. */
  palette?: (app: ReviewApp, host: PaletteHost) => PaletteVariant;
  /** A palette of its own: the desktop's ⌘P (review/palette.desktop.ts). */
  mountPalette?: (app: ReviewApp) => void;
  /** A selection action outside the panel surface, if the presentation does not already supply one. */
  selection?: (app: ReviewApp) => void;
  /** The guided walkthrough player's form; none is the desktop's. */
  player?: PlayerFormFactory;
}

export const desktop: PresentationModule = {
  selection: mountQuoteComment,
  mountPalette: mountDesktopPalette,
  header: (app) =>
    buildHeader(app, {
      beforeLayout: () => {
        const [picker] = threadHeaderControls(app);
        const [github, mode] = githubControls(app);
        // the mock's order: who comments go to, GitHub, Claude; then the quiet tools. Generate sits in the status
        // bar; the walkthrough plays from its card in Contents (and g w)
        return [
          mode ?? null,
          github ?? null,
          app.meta.assistant
            ? h('button', { class: 'rr-hbtn', title: 'Open assistant', onclick: () => app.commands.run('assistant.open') }, agentMark(14), h('span', null, AGENT.name))
            : null,
          h('span', { class: 'rr-header__rule', 'aria-hidden': 'true' }),
          picker,
        ];
      },
      subscribe: (paint) => app.onDispose(subscribeThreadHeader(app, paint)),
    }),
  statusBar: (app) =>
    buildStatusBar(app, {
      left: () => [...roundStatusControls(), generationIndicator(app), generateButton(app)],
      right: () => [queueStatus(app)],
      subscribe: (paint) => app.onDispose(onGenerationHeader(app, paint)),
    }),
  mountSurface: (app, host, { lastLayout }) => {
    if (app.meta.assistant) {
      // before the layout restores: a saved layout may show it; the loading screen's window shows the same conversation
      provideLiveChat(app, registerAssistant(app, { promptSummary: summarizePrereqPrompt }));
    }
    provideContentsLead(app, walkthroughCards(app)); // before the layout mounts Contents
    mountThreadsWindow(app); // every thread in one window: the list, the recap, one thread on its own
    mountThreadsPill(app, () => threadsHost(app)?.list());
    mountSendPill(app);
    provideInlineThread(app, inlineThreadCard); // the conversation under its lines, in the diff and the walkthrough
    app.layout.mount(host, lastLayout, { dock, panelAvailability: githubPanelAvailability(app), retired: ['threads', 'recap'] });
  },
};
