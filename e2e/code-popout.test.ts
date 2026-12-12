import { describe, expect, test } from 'bun:test';
import { openPage } from '../cli/lib/render.ts';
import { until } from '../src/testing/wait.ts';
import { browser, setup } from './fixture.ts';

describe('code pop-out', () => {
  const { serve } = setup();

  test.skipIf(!browser)('After opens at the part of the file visible below its sticky header', async () => {
    const page = await openPage(await serve(), { width: 1280, height: 768 });
    try {
      const header = `[...document.querySelectorAll('.rr-code-scroll header')].find(h => h.textContent.includes('internal/limit/bucket.go'))`;
      const scroll = await until(() => page.evaluate<boolean>(`(() => {
        const header = ${header};
        if (!header?.closest('diffs-container')?.shadowRoot?.querySelector('[data-line]')) return false;
        const pane = header.closest('.rr-code-scroll');
        pane.scrollTop += header.getBoundingClientRect().top - pane.getBoundingClientRect().top + 480;
        return true;
      })()`));
      expect(scroll).toBe(true);
      const line = await until(() => page.evaluate<string | undefined>(`(() => {
        const header = ${header};
        const root = header.closest('diffs-container').shadowRoot;
        const line = [...root.querySelectorAll('[data-line][data-line-type]')].find(el => el.getBoundingClientRect().bottom > header.getBoundingClientRect().bottom);
        const number = line?.getAttribute('data-line');
        return Number(number) > 10 ? number : undefined;
      })()`));
      await page.evaluate(`(${header}).querySelector('[title="Open in panel"]').click()`);
      expect(await until(() => page.evaluate<boolean>(`(() => {
        const after = [...document.querySelectorAll('ui-menu-item[role=menuitem]')]
          .find(el => el.textContent.startsWith('After'));
        if (!after) return false;
        after.click();
        return true;
      })()`))).toBe(true);
      const position = await until(() => page.evaluate<{ visible: boolean; highlighted: boolean } | false>(`(() => {
        const pane = [...document.querySelectorAll('.rr-code-scroll')].find(el => el.parentElement.querySelector('.rr-toolbar__path')?.textContent === 'bucket.go');
        const root = pane?.querySelector('diffs-container')?.shadowRoot;
        if (!pane?.scrollTop || !root) return false;
        const line = root.querySelector('[data-line="${line}"][data-line-type]');
        const rect = line?.getBoundingClientRect();
        const viewport = pane.getBoundingClientRect();
        return { visible: !!rect && rect.bottom > viewport.top && rect.top < viewport.bottom, highlighted: !!root.querySelector('[data-selected-line]') };
      })()`));
      expect(position).toEqual({ visible: true, highlighted: false });
    } finally {
      await page.close();
    }
  }, 30_000);
});
