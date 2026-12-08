// The guided walkthrough player on a desktop (and a tablet): the chapter button opens a menu, Next is a labelled button.
import { h, icon, plural } from '../kernel/dom';
import { errorText } from '../kernel/errors.shared';
import { menuItem, popMenu } from '../kernel/menus';
import type { current } from './model.shared';
import type { PlayerParts } from './player';

export function desktopPlayer(parts: PlayerParts) {
  const { app, player, reset, close, chapterHead, chapterPrev, chapterNext, position, badge } = parts;
  const title = 'Download walkthrough';
  const getExport = app.backend.downloadWalkthrough?.bind(app.backend);
  const download = getExport && h('button', {
    class: 'rr-icon-btn', title, 'aria-label': title, onclick: async () => {
      if (!download) return;
      download.disabled = true;
      try {
        const { file, filename } = await getExport();
        if (!download.isConnected) return;
        const href = URL.createObjectURL(file);
        const link = h('a', { href, download: filename });
        link.click();
        // Give the browser time to start consuming the object URL.
        setTimeout(() => URL.revokeObjectURL(href), 1000);
      } catch (e) {
        if (download.isConnected) app.toast(`Could not download walkthrough: ${errorText(e)}`, 'error');
      } finally {
        download.disabled = false;
      }
    },
  }, icon('download', 14));
  // one strip: the chapter arrows and where they are on the left, the player's own tools on the right; the chapter's
  // title heads the narration with its threads beside it
  player.prepend(h('div', { class: 'rr-tour__top' }, chapterPrev, chapterNext, position, h('span', { class: 'rr-toolbar__spacer' }), reset, download, close));
  if (badge) chapterHead.append(badge);
  return desktopNavigation(parts);
}

export function desktopNavigation({ actor, root, chapterBtn, next, isClarification }: Pick<PlayerParts, 'actor' | 'root' | 'chapterBtn' | 'next' | 'isClarification'>) {
  root.dataset.form = 'desktop'; // slides.css: the chapter as the narration's heading, the code full height beside it
  const ctx = () => actor.getSnapshot().context;
  chapterBtn.title = 'Jump to chapter';
  chapterBtn.setAttribute('aria-haspopup', 'menu');
  return {
    contents: () =>
      popMenu(chapterBtn, (close) =>
        ctx().doc!.chapters.flatMap((c, i) => [
          menuItem(c.title, () => { close(); actor.send({ type: 'goto', chapter: i, step: 0 }); }, { checked: i === ctx().chapter, hint: plural(c.steps.length, 'slide') }),
          ...c.steps.flatMap((s, step) => isClarification(c.id, s.id) ? [
            menuItem(`${c.title} · Slide ${step + 1}`, () => { close(); actor.send({ type: 'goto', chapter: i, step }); }, { hint: 'Updated', icon: 'sparkle' }),
          ] : []),
        ]),
      ),
    paintNav: ({ isLast, isSnapshot }: ReturnType<typeof current>) => {
      next.title = isLast ? 'End walkthrough' : isSnapshot ? 'Start walkthrough' : 'Next slide';
      next.replaceChildren(isLast ? 'Finish' : isSnapshot ? 'Start' : 'Next', isLast ? icon('check', 14) : icon('chevron', 14));
    },
  };
}
