import { describe, expect, test } from 'bun:test';
import { openPage } from '../cli/lib/render.ts';
import { until } from '../src/testing/wait.ts';
import { browser, setup } from './fixture.ts';

describe('review controls in limited space', () => {
  const { serve } = setup();

  test.skipIf(!browser)('the current name, change arrows and short thread footer fit', async () => {
    const page = await openPage(await serve(), { width: 1100, height: 300 }, 1, { animations: false });
    try {
      await until(() => page.evaluate<boolean>(`!!document.querySelector('.rr-file__path strong')`));
      expect(await page.evaluate<boolean>(`(() => {
        const path = document.querySelector('.rr-file__path');
        const next = document.querySelector('[aria-label="Next change"]');
        return path.querySelector('strong').getBoundingClientRect().right <= path.getBoundingClientRect().right + 1
          && next.getBoundingClientRect().right <= next.closest('.rr-toolbar').getBoundingClientRect().right + 1;
      })()`)).toBe(true);
      await page.evaluate(`(async () => {
        await rr.app.services.threads.createThread({kind:'general'}, 'Please check this');
        rr.app.bus.emit('open-thread', {id:rr.app.state.threads[0].id});
      })()`);
      await until(() => page.evaluate<boolean>(`!!document.querySelector('.rr-thread .cm-editor')`));
      expect(await page.evaluate<boolean>(`(() => {
        const foot = document.querySelector('.rr-thread .rr-composer__foot');
        return foot.getBoundingClientRect().bottom <= foot.closest('dialog').getBoundingClientRect().bottom;
      })()`)).toBe(true);
    } finally {
      await page.close();
    }
  });

  test.skipIf(!browser)('phone feedback actions stay above the keyboard when the viewport pans', async () => {
    const page = await openPage((await serve()) + '?phone', { width: 390, height: 844 }, 1, { animations: false });
    try {
      await until(() => page.evaluate<boolean>(`!!document.querySelector('.rr-phonebar .rr-send-btn')`));
      await page.evaluate(`(async () => {
        await rr.app.services.threads.createThread({kind:'general'}, 'Please check this');
        document.querySelector('.rr-phonebar .rr-send-btn').click();
      })()`);
      await until(() => page.evaluate<boolean>(`!!document.querySelector('.rr-queue-sheet .cm-editor')`));
      expect(await page.evaluate<boolean>(`(() => {
        const box = document.querySelector('.rr-queue-sheet');
        box.querySelector('.cm-content').focus();
        Object.defineProperties(visualViewport, {height:{value:410}, offsetTop:{value:40}});
        visualViewport.dispatchEvent(new Event('resize'));
        const send = box.querySelector('.rr-composer__foot button').getBoundingClientRect();
        const input = box.querySelector('.rr-composer__input').getBoundingClientRect();
        return box.getBoundingClientRect().top >= 39 && send.height > 0 && send.bottom <= 450
          && input.top >= 40 && input.bottom <= send.top;
      })()`)).toBe(true);
    } finally {
      await page.close();
    }
  });
});
