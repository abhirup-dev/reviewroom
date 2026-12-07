// Lint step: DESIGN.md's Quiet chrome rule, enforced on the desktop's CSS (the phone keeps its own, docs/design/phone.md). Reports
//   - a bar's edge (a head, top, toolbar, title bar, foot or bottom bar) drawn in --rr-line: it takes --rr-line-soft;
//   - a selected row (a -row, -item or -link that is .is-active, .is-on, .is-current, [aria-current] or [aria-selected])
//     that sets a ring, a shadow, an outline or a weight: selection is the --rr-active fill alone;
//   - a scrollbar's colour or size set anywhere but controls.css, which owns the faint / focused / scrolling bars.
// A deliberate exception carries `quiet-chrome: ok -- why` in a comment inside the rule.
import fs from 'node:fs';
import { Glob } from 'bun';

const BAR = /(__head|__top|__bottom|__foot|__footer|__chapter-head|__chunk-head|toolbar|titlebar)\b(?![\w-])/;
const EDGE = /border(-top|-bottom)?\s*:\s*1px solid var\(--rr-line\)/;
const SELECTED = /\.rr-[\w-]*(row|item|link)\b[\w-]*(\.[\w-]+)*(\.is-(active|on|current)|\[aria-(current|selected))/;
const DECORATION = /(?:^|;)\s*(box-shadow|outline|border-color|font-weight)\s*:/;

const problems: string[] = [];
for (const file of new Glob('src/**/*.css').scanSync()) {
  if (/(^|\/)phone\.css$|\.phone\.css$/.test(file)) continue;
  const raw = fs.readFileSync(file, 'utf8');
  // comments blanked to spaces, so offsets and line numbers match the raw file (an exception's marker is read there)
  const text = raw.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  for (const m of text.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    const selector = m[1].trim();
    const plain = m[2];
    if (selector.startsWith('@') || raw.slice(m.index, m.index + m[0].length).includes('quiet-chrome: ok')) continue;
    const at = `${file}:${text.slice(0, m.index).split('\n').length + 1}`;
    const last = (s: string) => s.split(',').map((part) => part.trim().split(/\s+/).pop() ?? '');
    if (EDGE.test(plain) && last(selector).some((s) => BAR.test(s))) problems.push(`${at}: a bar's edge is --rr-line-soft (${selector})`);
    if (/(?<![\w-])scrollbar-(color|width)\s*:\s*(?!none\b)\S/.test(plain) && !file.endsWith('controls.css')) problems.push(`${at}: scrollbars are drawn in controls.css, one rule for every scroller (${selector})`);
    const decoration = plain.match(DECORATION);
    if (decoration && last(selector).some((s) => SELECTED.test(s))) problems.push(`${at}: a selected row is the --rr-active fill alone, not ${decoration[1]} (${selector})`);
  }
}
if (problems.length) {
  console.error(`Quiet chrome (DESIGN.md, scripts/quiet-chrome.ts):\n${problems.join('\n')}`);
  process.exit(1);
}
