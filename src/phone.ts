// The phone's presentation: the status bar and menu drawer, the phone shell, and its part of each
// seam. Phone code: only main.ts reaches it (scripts/features.ts), and later only by a lazy import.
import { h, icon } from './kernel/dom';
import { buildPhoneBar, type PhoneBarContributions } from './kernel/header.phone';
import { mountPhone } from './kernel/phone';
import { githubPanelAvailability } from './threads/docking';
import { generateButton, generationIndicator, onGenerationHeader } from './review/generation';
import { feedbackButton, onGitHub, reviewModeSwitch, roundMenu, roundStatusControls, subscribeThreadHeader } from './threads/controls';
import { contentsButton } from './review/walkthrough.phone';
import { phonePalette } from './review/overlays.phone';
import type { PresentationModule } from './presentation';
import { phonePlayer } from './slides/player.phone';
import type { ReviewApp } from './app';
import { shows } from './kernel/state/threads.shared';


export const phone: PresentationModule = {
  header: (app) => buildPhoneBar(app, phoneBar(app)),
  mountSurface: (app, host) =>
    mountPhone(app, host, {
      panelAvailability: githubPanelAvailability(app),
    }),
  walkthrough: contentsButton,
  palette: phonePalette,
  player: phonePlayer,
};

/** Open threads this review mode lists by default: the drawer's count. */
function openThreadCount(app: ReviewApp) {
  const listed = app.services.threads.listedSources();
  return app.services.threads.threads().filter((t) => !t.gh?.conversation && t.status === 'open' && shows(listed, t)).length;
}

/** The phone's status bar and menu drawer: the review's rounds, generation, walkthrough, send and GitHub. */
function phoneBar(app: ReviewApp): PhoneBarContributions {
  const team = () => app.services.threads.teamMode;
  return {
    sub: () => {
      if (team()) return { label: 'Team review' };
      const past = !!app.viewRound && app.viewRound !== app.state.round;
      return { label: `Round ${past ? app.viewRound + ' of ' + app.state.round : app.state.round}`, past };
    },
    titleMenu: () => (team() ? null : (anchor) => roundMenu(app, anchor)),
    status: roundStatusControls,
    // the bar has room for one: generation under way, else Generate, else Play; the drawer keeps each that is offered
    actions: () => [generationIndicator(app, true), generateButton(app, true), app.walkthrough ? h('button', { class: 'rr-hbtn rr-hbtn--icon rr-tour-btn', 'aria-label': 'Play the walkthrough', title: 'Play walkthrough', onclick: () => app.commands.run('walkthrough.play') }, icon('play', 24)) : null],
    // a round ink icon button, its count a badge on the corner (kernel/styles/phone.css)
    send: () => feedbackButton(app, 24),
    facts: () => {
      const open = openThreadCount(app);
      return [`Round ${app.state.round}`, `${open} open thread${open === 1 ? '' : 's'}`];
    },
    drawer: (item, row) => {
      const g = app.github;
      const chapters = app.walkthrough?.chapters.length ?? 0;
      // where generation is at, in the indicator's own words (review/generation.ts)
      const generating = generationIndicator(app, true)?.getAttribute('aria-label');
      return {
        review: [
          app.walkthrough ? item('Play the walkthrough', 'play', 'walkthrough.play', { hint: `${chapters} chapter${chapters === 1 ? '' : 's'}` }) : null,
          generating ? item(generating, 'sparkle', 'generation.show', { hint: 'Show progress' }) : null,
          item('Generate review', 'bolt', 'generation.generate', { hint: 'The assistant writes what is unfinished' }),
        ],
        github: onGitHub(app)
          ? [
              g?.url ? item('Open PR on GitHub', 'github', () => window.open(g.url, '_blank', 'noopener')) : null,
              item('Refresh comments', 'round', 'github.refresh'),
              g?.ok ? row('Review mode', 'thread', reviewModeSwitch(app)) : null,
            ]
          : [],
      };
    },
    subscribe: (paint) => {
      app.onDispose(subscribeThreadHeader(app, paint));
      app.bus.on('walkthrough', paint);
      app.onDispose(onGenerationHeader(app, paint));
    },
  };
}
