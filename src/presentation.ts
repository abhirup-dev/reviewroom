import { WALKTHROUGH_FILE } from './kernel/state/files.shared';
// What a presentation draws: its header, its panel surface, and its part of each seam (Refactor 3.0, rr-486). main.ts
// picks one by app.presentation (kernel/presentation.ts) and loads it lazily; this is the desktop's, the phone's is
// src/phone.ts, a turned phone's src/turned.ts. Only the presentations with a dock import dockview.
import { h, icon } from './kernel/dom';
import { CLAWD } from './kernel/clawd';
import { buildHeader } from './kernel/header';
import * as dock from './kernel/dockview';
import type { LastLayout } from './kernel/layouts/layout.shared';
import { githubPanelAvailability } from './threads/docking';
import { generateButton, generationIndicator, onGenerationHeader, provideLiveChat } from './review/generation';
import { feedbackButton, githubControls, roundStatusControls, subscribeThreadHeader, threadHeaderControls } from './threads/controls';
import type { WalkthroughExtension } from './review/walkthrough';
import { mountQuoteComment, type PaletteHost, type PaletteVariant } from './review/overlays';
import { mountDesktopPalette } from './review/palette.desktop';
import type { PlayerFormFactory } from './slides/player';
import { summarizePrereqPrompt } from './slides/prerequisites.shared';
import type { ReviewApp } from './app';
import { registerAssistant } from './assistant/panel';

export interface PresentationModule {
  /** The header above the panels. */
  header(app: ReviewApp): HTMLElement;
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
      status: roundStatusControls,
      beforeLayout: () => [
        generationIndicator(app),
        generateButton(app),
        ...githubControls(app),
        app.walkthrough || app.walkthroughIssues
          ? h('button', { class: 'rr-hbtn rr-tour-btn', title: app.walkthroughIssues ? `${WALKTHROUGH_FILE} is invalid: ${app.walkthroughIssues[0]}` : 'Play the walkthrough: the main story of this diff, slide by slide', 'data-keys': app.walkthrough ? 'g w' : null, disabled: !app.walkthrough, onclick: () => app.bus.emit('walkthrough-open', {}) }, icon('play', 14), h('span', null, 'Walkthrough'))
          : null,
        app.meta.assistant
          ? h('button', { class: 'rr-hbtn', title: 'Open the assistant: the same conversation that wrote this review', onclick: () => app.commands.run('assistant.open') }, h('img', { class: 'rr-clawd', src: CLAWD, width: 14, height: 14, alt: '' }), h('span', null, 'Claude'))
          : null,
        ...threadHeaderControls(app),
      ],
      afterTheme: () => [feedbackButton(app)],
      subscribe: (paint) => { app.onDispose(subscribeThreadHeader(app, paint)); app.bus.on('walkthrough', paint); app.onDispose(onGenerationHeader(app, paint)); },
    }),
  mountSurface: (app, host, { lastLayout }) => {
    if (app.meta.assistant) {
      // before the layout restores: a saved layout may show it; the loading screen's window shows the same conversation
      provideLiveChat(app, registerAssistant(app, { promptSummary: summarizePrereqPrompt }));
    }
    app.layout.mount(host, lastLayout, { dock, panelAvailability: githubPanelAvailability(app) });
  },
};
