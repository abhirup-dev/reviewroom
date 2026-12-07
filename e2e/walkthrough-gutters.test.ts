import { REPORT_FILE } from '../src/kernel/state/files.shared.ts';
import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { openPage } from '../cli/lib/render.ts';
import { browser, setup } from './fixture.ts';


describe('walkthrough gutters in the built client', () => {
  const { dir, serve } = setup();
  const authored = `<section id="overview"><h2>Overview</h2>
    <p id="free">An unmarked block with <a href="https://example.com">a normal link</a>.</p>
    <button id="author-action">Authored action</button>
  </section>`;
  fs.writeFileSync(path.join(dir, REPORT_FILE), authored); // only the writing: the server supplies the page

  test.skipIf(!browser)('a selection quotes its anchor, and the picker never fires the author\'s button', async () => {
    const page = await openPage(await serve(), { width: 1280, height: 800 });
    try {
      await page.evaluate(`(async () => {
        rr.layout('narrative-focus');
        rr.app.showPanel('code');
        await new Promise(requestAnimationFrame);
        rr.app.showPanel('narrative');
      })()`);
      const selectQuote = `(async () => {
        const p = rr.app.doc.querySelector('#free');
        const range = document.createRange();
        range.setStart(p.firstChild, 3);
        range.setEnd(p.firstChild, 17);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        const r = range.getBoundingClientRect();
        p.dispatchEvent(new MouseEvent('mouseup', { bubbles:true, clientX:r.right, clientY:r.bottom }));
        await new Promise(ok => setTimeout(ok, 0));
        const button = document.querySelector('button[aria-label="Comment on selected text"]');
        return JSON.stringify({ quote:rr.app.selection?.anchor?.quote?.exact,
          visible:!!button?.closest(':popover-open') });
      })()`;
      const selectionAction = await page.evaluate<string>(selectQuote);
      expect(JSON.parse(selectionAction)).toEqual({ quote: 'unmarked block', visible: true });
      expect(await page.evaluate(`(() => {
        rr.app.bus.emit('round-view', 0);
        return rr.app.selection === null && !document.querySelector('.rr-menu:popover-open');
      })()`)).toBe(true);
      await page.evaluate(selectQuote);
      // Open the real composer once, after layout checks, so its autofocus cannot interfere with later cases.
      const anchor = await page.evaluate<string>(`(() => {
        let anchor;
        const off = rr.on('compose-thread', event => { anchor = event.anchor; });
        const button = document.querySelector('button[aria-label="Comment on selected text"]');
        button.dispatchEvent(new PointerEvent('pointerdown', { bubbles:true, cancelable:true, pointerType:'mouse' }));
        button.click();
        off();
        return JSON.stringify(anchor);
      })()`);
      expect(JSON.parse(anchor)).toEqual({ kind: 'doc', target: 'free', quote: {
        exact: 'unmarked block', prefix: 'An ', suffix: ' with a normal link.',
      } });
      expect(await page.evaluate(`!document.querySelector('.rr-menu:popover-open')`)).toBe(true);
      // Closing the existing thread machine clears selection; its keyboard compose route also dismisses the menu.
      const closeComposer = `new Promise(resolve => {
        const box = document.querySelector('dialog[open]');
        box.addEventListener('close', () => resolve(rr.app.selection === null), { once:true });
        box.close();
      })`;
      expect(await page.evaluate(closeComposer)).toBe(true);
      await page.evaluate(selectQuote);
      expect(await page.evaluate(`(() => {
        rr.commands.run('comment.selection');
        return !document.querySelector('.rr-menu:popover-open');
      })()`)).toBe(true);
      expect(await page.evaluate(closeComposer)).toBe(true);
      const picked = await page.evaluate<string>(`(() => {
        let anchor, clicks = 0;
        const button = rr.app.doc.querySelector('#author-action');
        button.onclick = () => clicks++;
        const off = rr.on('compose-thread', event => { anchor = event.anchor; });
        rr.app.bus.emit('picker', true);
        rr.layout('reading');
        rr.layout('narrative-focus');
        button.click();
        off();
        return JSON.stringify({ anchor, clicks, active:rr.app.root.classList.contains('is-picking') });
      })()`);
      expect(JSON.parse(picked)).toEqual({ anchor: { kind:'doc', target:'author-action' }, clicks:0, active:false });
      expect(page.errors()).toEqual([]);
    } finally {
      await page.close();
    }
  }, 60_000);
});
