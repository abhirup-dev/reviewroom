// Raster size must not alter layout; a prose shot skips the right-hand work.
import { expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { pngSize, withPage, withServer } from '../../cli/lib/render.ts';
import { read } from '../../e2e/fixture.ts';
import { browser, setupSlides } from './fixture.ts';

const { dir, repo, tmp, d, cli, file } = setupSlides();
const out = path.join(tmp, 'shot-modes');
const shot = (args: string[]) => cli(['shot', ...d, ...args, '--out', out]);
const image = (stdout: string) => new Blob([fs.readFileSync(stdout.split('\n')[0])]);
test.skipIf(!browser)('shot defaults to a 480-high raster and native opts out without changing the CSS viewport; the review is untouched', async () => {
  const listing = () => fs.readdirSync(dir).sort().map((f) => [f, fs.statSync(path.join(dir, f)).mtimeMs, read(dir, f)]);
  const before = listing();
  const capped = await shot(['enforce/s2', '--viewport', '1440x900']);
  const native = await shot(['enforce/s2', '--viewport', '1440x900', '--native']);
  expect([capped.code, native.code]).toEqual([0, 0]);
  expect(await pngSize(image(capped.stdout))).toEqual({ width: 768, height: 480 });
  const nativeSize = await pngSize(image(native.stdout));
  // Chrome pins 1x; WebKit keeps the display's native density (2x on Retina).
  expect(nativeSize.width).toBeGreaterThanOrEqual(1440);
  expect(nativeSize.height).toBeGreaterThanOrEqual(900);
  expect(nativeSize.width / 1440).toBe(nativeSize.height / 900);
  expect(capped.stdout).toContain('1440x900 CSS viewport');
  expect(native.stdout).toContain('-native.png');
  const prose = await shot(['enforce/s2', '--viewport', '1440x900', '--prose-only']);
  expect(prose.code).toBe(0);
  const size = await pngSize(image(prose.stdout));
  expect(size.width).toBeLessThan(768);
  expect(size.height).toBeLessThan(480);
  expect(prose.stdout).toContain('code pane not audited');
  expect(listing()).toEqual(before);
}, 30_000);

test.skipIf(!browser)('prose-only keeps focus, inheritance and embedded code while skipping the right pane', async () => {
  const w = JSON.parse(read(file));
  w.chapters[2].steps[0].ref = 'rr:sym/DefinitelyMissingPaneSymbol';
  w.chapters[2].steps[1].ref = undefined;
  w.chapters[2].steps[1].focus = ['Plan lookup', 'Take'];
  w.chapters[2].steps[1].text += '<rr-code ref="rr:code/internal/limit/bucket.go#L1-48"></rr-code>';
  fs.writeFileSync(file, JSON.stringify(w));
  await withServer(repo, dir, (url) => withPage(url, { width: 1440, height: 900 }, async (page) => {
    await page.evaluate(`(() => {
      const code=rr.app.services.code, read=code.read;
      code.read=async(...args)=>{await new Promise(r=>setTimeout(r,300));return read(...args)};
      rr.app.searchSymbol=()=>{throw new Error('unexpected symbol resolution')};
      return true;
    })()`);
    const audit = await page.audit('enforce', 's2', 'light', { proseOnly: true });
    expect(audit.settled).toBe(true);
    expect(await page.evaluate(`!!document.querySelector('.rr-tour__left rr-code .rr-code__body')`)).toBe(true);
    expect(await page.evaluate(`document.querySelectorAll('.rr-tour__lead .pele-node.is-focus').length`)).toBe(2);
    expect(await page.evaluate(`document.querySelector('.rr-tour__body').classList.contains('is-solo')`)).toBe(false);
    expect(page.errors()).toEqual([]);
  }, 1, { animations: false, rasterHeight: 480 }));
}, 30_000);

test.skipIf(!browser)('normal review screenshots also cap each part while native keeps its layout size', async () => {
  const capped = await shot(['summary']);
  const native = await shot(['summary', '--native']);
  expect([capped.code, native.code]).toEqual([0, 0]);
  const files = (stdout: string) => stdout.split('\n').flatMap((line) => { const match = /^(.*\.png)  \(/.exec(line); return match ? [match[1]] : []; });
  const small = await Promise.all(files(capped.stdout).map((f) => pngSize(new Blob([fs.readFileSync(f)]))));
  const large = await Promise.all(files(native.stdout).map((f) => pngSize(new Blob([fs.readFileSync(f)]))));
  expect(small.length).toBeGreaterThan(0);
  expect(small.every((s) => s.height <= 480)).toBe(true);
  expect(large.some((s) => s.height > 480)).toBe(true);
}, 30_000);
