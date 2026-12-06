// The sparse check on real measurements: thin prose-only slides side by side warn; a full neighbour, or a pane of
// code, keeps a slide out of it.
import { expect, test } from 'bun:test';
import fs from 'node:fs';
import type { Walkthrough } from '../../src/slides/model.shared.ts';
import type { Finding } from '../../cli/lib/slide-lint.ts';
import { browser, setupSlides } from './fixture.ts';

const { d, cli, file } = setupSlides();

const thin = (id: string) => ({ id, text: '<p>One short sentence on its own slide.</p>' });
const prose = (id: string, n: number) => ({ id, text: `<p>${'A sentence that adds a line or so to the narration on a laptop screen. '.repeat(n)}</p>` });
const list = (id: string, n: number) => ({ id, text: `<ul>${Array.from({ length: n }, (_, i) => `<li>Point ${i + 1} here</li>`).join('')}</ul>` });
const tour: Walkthrough = {
  version: 1,
  title: 'Sparse slides',
  chapters: [
    // prose only until the first ref. Two thin slides warn; a sparse slide (about a quarter full) next to a fuller one (about 85%)
    // doesn't: together they would not fit on one slide. Pairs never cross a chapter.
    { id: 'intro', title: 'Intro', steps: [thin('a'), thin('b')] },
    { id: 'more', title: 'More', steps: [prose('c', 9), prose('d', 27)] },
    // short lists in a short chapter: the layout's spacer, divider and padding leave less room than the pane's height.
    // Five and seven points are each mostly empty, yet merged they overflow (as 'merged' shows): no hint to merge.
    { id: 'lists', title: 'Lists', steps: [list('a', 5), list('b', 7)] },
    { id: 'merged', title: 'Merged', steps: [list('a', 12), thin('b')] },
    // code in the pane from here on, inherited by the slide without a ref: never judged
    { id: 'code', title: 'Code', steps: [{ ...thin('a'), ref: 'rr:code/internal/limit/bucket.go#L37-44' }, thin('b')] },
  ],
};

test.skipIf(!browser)('slide-lint warns on adjacent sparse prose-only slides only', async () => {
  fs.writeFileSync(file, JSON.stringify(tour));
  const r = await cli(['slide-lint', ...d, '--json', '--viewport', '1280x800']);
  const findings = (JSON.parse(r.stdout).findings as Finding[]).filter((f) => f.check !== 'unshown-file');
  expect(findings.filter((f) => f.check === 'sparse').map((f) => f.where)).toEqual(['intro/a']);
  expect(findings.filter((f) => f.check === 'overflow').map((f) => f.where)).toEqual(['merged/a']);
}, 60_000);
