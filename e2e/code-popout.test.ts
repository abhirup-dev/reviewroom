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

describe('code context menu lookup', () => {
  const { serve } = setup();

  test.skipIf(!browser)('a second-stage lookup only opens while its menu request is current', async () => {
    const page = await openPage(await serve(), { width: 1280, height: 768 });
    try {
      await page.evaluate(`(() => {
        const code = rr.app.services.code;
        code.hasCalls = () => true;
        code.symbols = async () => ({ symbols: [] });
        code.calls = ({ path, line }, { signal }) => new Promise(resolve => {
          window.pendingMenuLookup = {
            signal,
            finish: () => resolve({ root: { id: 'enclosing', name: 'ResolveBucket', path, line } }),
          };
        });
        window.openCodeContext = () => {
          const line = [...document.querySelectorAll('.rr-code-scroll diffs-container')]
            .flatMap(file => [...(file.shadowRoot?.querySelectorAll('[data-line][data-line-type="change-addition"]') ?? [])])
            .find(el => el.getBoundingClientRect().width > 0);
          if (!line) return false;
          const rect = line.getBoundingClientRect();
          line.dispatchEvent(new MouseEvent('contextmenu', {
            button: 2, bubbles: true, composed: true, cancelable: true,
            clientX: rect.left + 20, clientY: rect.top + 5,
          }));
          return Boolean(window.pendingMenuLookup);
        };
      })()`);
      const lookUp = async () => {
        await until(() => page.evaluate<boolean>('window.openCodeContext()'));
        await until(() => page.evaluate<boolean>(`(() => {
          const action = [...document.querySelectorAll('ui-menu-item[role=menuitem]')]
            .find(el => el.textContent === 'Look up call stack…');
          if (!action) return false;
          action.click();
          return true;
        })()`));
        await until(() => page.evaluate<boolean>("!document.querySelector('ui-menu')"));
      };

      await lookUp();
      expect(await page.evaluate('window.pendingMenuLookup.signal.aborted')).toBe(false);
      await page.evaluate(`(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        window.pendingMenuLookup.finish();
      })()`);
      expect(await page.evaluate('window.pendingMenuLookup.signal.aborted')).toBe(true);
      expect(await page.evaluate(`new Promise(resolve => requestAnimationFrame(() => resolve(!!document.querySelector('ui-menu'))))`)).toBe(false);

      await lookUp();
      await page.evaluate('window.pendingMenuLookup.finish()');
      expect(await until(() => page.evaluate<boolean>(`[...document.querySelectorAll('ui-menu-item')]
        .some(el => el.textContent.includes('View call stack · ResolveBucket'))`))).toBe(true);
    } finally {
      await page.close();
    }
  }, 30_000);
});
