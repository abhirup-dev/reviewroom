import { REPORT_FILE } from '../../src/kernel/state/files.shared.ts';
// Whether a walkthrough works as a walkthrough, beyond the schema and its links: what it leaves out, its pacing, and
// (rendered, `slide-lint`) whether each step fits the screen. Findings name the step and say how to fix it.
import { z } from 'zod';
import type { ChangedFile } from '../../src/kernel/state/model.shared.ts';
import { plain } from '../../src/threads/feedback.shared.ts';
import { parseRef } from '../../src/kernel/refs/refs.shared.ts';
import { MAX_COVERED, MAX_PREREQUISITES, nodeLabel, stepRefs, StepAudit, type Walkthrough } from '../../src/slides/model.shared.ts';
import { extractLinks, uncomment } from './links.ts';
import { tourText } from './slides-file.ts';
import { render } from 'pele';

export const Finding = z.object({ check: z.string(), level: z.enum(['warn', 'info']), where: z.string().optional(), message: z.string(), fix: z.string() });
export type Finding = z.infer<typeof Finding>;

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
/** Markup's text as the page's textContent reads it: tags dropped, entities decoded, newlines kept. */
export const textOf = (markup: string) =>
  markup.replace(/<[^>]*>/g, '').replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (all, dec: string, hex: string, name: string) =>
    dec ? String.fromCodePoint(+dec) : hex ? String.fromCodePoint(parseInt(hex, 16)) : (ENTITY[name.toLowerCase()] ?? all));

/** The node labels Pele lays out for each <rr-mermaid>,
 *  read the way the guided walkthrough reads them on the page. */
export const diagramLabels = (html: string): string[] =>
  [...html.matchAll(/<rr-mermaid\b[^>]*>([\s\S]*?)<\/rr-mermaid>/g)].flatMap((m) => {
    try {
      const svg = render(textOf(m[1]).trim(), { links: false, images: false, measurer: { width: (t, size) => t.length * size * 0.6 } }).svg;
      return [...svg.matchAll(/<text class="pele-label"[^>]*>([\s\S]*?)<\/text>/g)].map((t) => nodeLabel(textOf(t[1])));
    } catch {
      return []; // a diagram that doesn't render is reported by `lint` itself
    }
  });

const MAX_STEPS = 6; // per chapter
const MAX_TOTAL = 25;
const MAX_WORDS = 120; // a step's text; past this it rarely fits next to the code (an estimate: `lint` measures)
const MAX_PREREQ_CHARS = 95; // concise single-line question in the quiet footer
const MAX_COVERED_LABEL = 60; // concise concept label in the quiet footer
const PREREQ_QUESTION = /^(How|When|Where|What)\b/;
// highlighted lines that fit per ref at 1280x800, by how many refs the step stacks (an estimate: `lint` measures)
const MAX_LINES = { 1: 25, 2: 10 } as const;
const SMALL = 10; // changed lines below which an unshown file is only mentioned
const TEST = /(^|\/)(tests?|__tests__|testdata)\/|[._-](test|spec)\.[^/]+$|(^|\/)test_[^/]+\.py$/;
// lock, checksum, doc and generated files: only mentioned, like tests
const SKIP = /(^|\/)(bun\.lock|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|go\.sum|Cargo\.lock|Gemfile\.lock|poetry\.lock|uv\.lock|package\.json|go\.mod|Cargo\.toml|Gemfile|pyproject\.toml|requirements[^/]*\.txt|pom\.xml|build\.gradle(\.kts)?)$|\.(sum|sha256|md|pb\.go)$|_generated\.[^/]+$|\.gen\.[^/]+$|(^|\/)dist\//;

function unshownFiles(w: Walkthrough, changed: ChangedFile[], symPath: (name: string) => string | undefined): Finding[] {
  const out: Finding[] = [];
  const shown = new Set<string>();
  for (const ref of extractLinks(uncomment(tourText(w)))) { // a link in an HTML comment shows nothing
    const r = parseRef(ref);
    const p = r?.type === 'code' || r?.type === 'file' ? r.path : r?.type === 'sym' ? symPath(r.name) : undefined;
    if (p) shown.add(p);
  }
  const missed = changed.filter((f) => !f.binary && !shown.has(f.path) && !(f.prevPath && shown.has(f.prevPath))).sort((a, b) => b.additions + b.deletions - (a.additions + a.deletions));
  const size = (f: ChangedFile) => `${f.path} (+${f.additions} -${f.deletions})`;
  const minor = (f: ChangedFile) => TEST.test(f.path) || SKIP.test(f.path);
  const code = missed.filter((f) => !minor(f));
  const big = code.filter((f) => f.additions + f.deletions >= SMALL);
  if (big.length) out.push({ check: 'unshown-file', level: 'warn', message: `${big.length} changed file(s) no slide shows: ${big.map(size).join(', ')}`, fix: 'Show each on a slide, or link it in a slide\'s text saying why the reader can skip it.' });
  const rest = [...code.filter((f) => !big.includes(f)), ...missed.filter(minor)];
  if (rest.length) out.push({ check: 'unshown-file', level: 'info', message: `also not shown (small, tests, generated, lock or doc files): ${rest.map(size).join(', ')}`, fix: 'Fine to skip; show tests when they are the evidence for a claim.' });
  return out;
}

/** Static checks. A selection skips whole-tour coverage/pacing and unrelated slides, retaining each slide's real lead. */
export function lintTour(w: Walkthrough, changed: ChangedFile[], symPath: (name: string) => string | undefined, { estimates = true, selected }: { estimates?: boolean; selected?: ReadonlySet<string> } = {}): Finding[] {
  const out = selected ? [] : unshownFiles(w, changed, symPath);
  const total = w.chapters.reduce((n, c) => n + c.steps.length, 0);
  if (!selected && total > MAX_TOTAL) out.push({ check: 'too-long', level: 'warn', message: `${total} slides in all`, fix: `Aim for at most ${MAX_TOTAL}: cut slides that restate the code, leave detail to the walkthrough (${REPORT_FILE}).` });
  w.chapters.forEach((c, i) => {
    // the final Risks chapter the skill asks for is one slide by design
    if (!selected && c.steps.length === 1 && i < w.chapters.length - 1) out.push({ check: 'chapter-size', level: 'warn', where: c.id, message: 'a chapter of one slide', fix: 'Merge it into a neighbouring chapter, or give it the 2 to 5 slides the concept needs.' });
    if (!selected && c.steps.length > MAX_STEPS) out.push({ check: 'chapter-size', level: 'warn', where: c.id, message: `${c.steps.length} slides in one chapter`, fix: 'Split it into two concepts.' });
    c.steps.forEach((s) => {
      const where = `${c.id}/${s.id}`;
      if (selected && !selected.has(where)) return;
      if (s.focus) {
        const labels = diagramLabels((c.lead ?? '') + s.text);
        const gone = s.focus.filter((l) => !labels.includes(nodeLabel(l)));
        if (gone.length) out.push({ check: 'unknown-focus', level: 'warn', where, message: `focus names no diagram node: ${gone.join(', ')}`, fix: 'Use a Mermaid node label from the chapter lead or this slide, exactly as written.' });
      }
      if (s.prerequisites?.length) {
        if (s.prerequisites.length > MAX_PREREQUISITES)
          out.push({ check: 'prerequisite-count', level: 'warn', where, message: `${s.prerequisites.length} prerequisites (max ${MAX_PREREQUISITES})`, fix: `Keep at most ${MAX_PREREQUISITES} prerequisites per slide: name only the highest-leverage assumed concepts.` });
        for (const raw of s.prerequisites) {
          const q = raw.trim();
          if (!PREREQ_QUESTION.test(q) || !q.endsWith('?'))
            out.push({ check: 'prerequisite-phrasing', level: 'warn', where, message: `prerequisite is not framed as a How/When/Where/What question: "${q}"`, fix: 'Phrase each prerequisite as a concise question starting with How, When, Where, or What and ending with "?".' });
          if (q.length > MAX_PREREQ_CHARS)
            out.push({ check: 'prerequisite-length', level: 'warn', where, message: `prerequisite is ${q.length} characters ("${q.slice(0, 40)}...")`, fix: `Keep each prerequisite to one concise line (at most ${MAX_PREREQ_CHARS} characters).` });
        }
      }
      if (s.covered?.length) {
        if (s.covered.length > MAX_COVERED)
          out.push({ check: 'covered-count', level: 'warn', where, message: `${s.covered.length} covered items (max ${MAX_COVERED})`, fix: `Keep at most ${MAX_COVERED} covered links per slide.` });
        for (const item of s.covered) {
          const label = item.label.trim();
          if (label.length > MAX_COVERED_LABEL)
            out.push({ check: 'covered-label', level: 'warn', where, message: `covered label is ${label.length} characters ("${label.slice(0, 35)}...")`, fix: `Keep each covered label concise (at most ${MAX_COVERED_LABEL} characters).` });
          const r = parseRef(item.ref);
          if (!r || (r.type !== 'tour' && r.type !== 'doc'))
            out.push({ check: 'covered-ref', level: 'warn', where, message: `covered ref "${item.ref}" must target a walkthrough slide or report section`, fix: 'Use rr:tour/<chapter>/<step> or rr:doc/<id>.' });
          else if (r.type === 'tour' && r.chapter === c.id && r.step === s.id)
            out.push({ check: 'covered-self', level: 'warn', where, message: `covered ref "${item.ref}" points to this slide itself`, fix: 'Point covered links at an earlier slide or a report section.' });
        }
      }
      if (!estimates) return;
      const words = plain(s.text).split(' ').filter(Boolean).length;
      if (words > MAX_WORDS) out.push({ check: 'long-text', level: 'warn', where, message: `${words} words; likely needs scrolling`, fix: `Split the slide, or move the detail to the report (${REPORT_FILE}) and link it. \`reviewroom slide-lint\` measures it.` });
      const refs = stepRefs(s);
      if (refs.length > 2) out.push({ check: 'short-chunk', level: 'warn', where, message: `${refs.length} refs stacked`, fix: 'Stack at most 2 refs (about 10 lines each), or split the slide.' });
      else for (const ref of refs) {
        const r = parseRef(ref);
        const n = (r?.type === 'code' || r?.type === 'file') && r.start ? (r.end ?? r.start) - r.start + 1 : 0;
        const max = MAX_LINES[refs.length as 1 | 2];
        if (n > max) out.push({ check: 'wide-range', level: 'warn', where, message: `${ref} highlights ${n} lines`, fix: `About ${max} fit${refs.length > 1 ? ' per stacked ref' : ''}: point at the lines the text is about, or split it over steps.` });
      }
    });
  });
  return out;
}

const MIN_VISIBLE = 8; // code lines a stacked chunk should show at once
// sparse prose-only slides (warn): one of a pair is past SPARSE_ONE empty and the two together past SPARSE_PAIR
const SPARSE_ONE = 0.6;
const SPARSE_PAIR = 0.5;
const LEAD_SHARE = 0.4; // of the narration's height, past which the lead is named as the cause of an overflow
/** Whether the collapsible Prerequisites/Covered footer counts toward slide-lint's overflow & sparse fit budget. */
export const COUNT_CONTEXT_IN_FIT = false;

/** One step measured at one viewport (`slide-lint`). `solo`: prose only, the code pane empty and the narration full
 *  width (`target()` is `empty`). */
export const Measured = z.object({ viewport: z.string(), chapter: z.string(), step: z.string(), audit: StepAudit, errors: z.array(z.string()), ownRef: z.boolean().optional(), solo: z.boolean().optional() });
export type Measured = z.infer<typeof Measured>;

const overflowOf = (a: StepAudit, countContext: boolean) => a.left.content - (countContext ? 0 : (a.left.context ?? 0)) - a.left.visible;
const roomOf = (a: StepAudit, countContext: boolean) => Math.max(0, a.left.room - (countContext ? (a.left.context ?? 0) : 0));

/** The rendered checks: what each step looks like on screen. The same problem at several viewports is one finding. */
export function judge(ms: Measured[], { countContext = COUNT_CONTEXT_IN_FIT }: { countContext?: boolean } = {}): Finding[] {
  const found = new Map<string, Finding & { at: string[] }>();
  const add = (f: Finding, viewport: string, detail: string) => {
    const key = `${f.where}\0${f.check}\0${f.message}`;
    const had = found.get(key);
    if (had) had.at.push(`${viewport}: ${detail}`);
    else found.set(key, { ...f, at: [`${viewport}: ${detail}`] });
  };
  for (const { viewport, chapter, step, audit: a, errors, ownRef = true } of ms) {
    const where = `${chapter}/${step}`;
    const over = overflowOf(a, countContext);
    if (over > 2) {
      const lead = a.left.lead / a.left.visible > LEAD_SHARE ? ` The chapter lead takes ${Math.round((a.left.lead / a.left.visible) * 100)}% of it: shorten the lead, or fold its diagram into the slides that need it.` : '';
      add({ check: 'overflow', level: 'warn', where, message: 'the narration needs scrolling', fix: `Shorten or split the slide; move detail to the walkthrough (${REPORT_FILE}) and link it.${lead}` }, viewport, `${over}px more than the ${a.left.visible}px it has`);
    }
    // a step without a ref shows the previous pane: its chunk findings are that step's
    for (const c of ownRef && a.settled ? a.chunks : []) {
      const r = parseRef(c.ref);
      if (!c.code && (r?.type === 'code' || r?.type === 'file' || r?.type === 'sym'))
        add({ check: 'no-code', level: 'warn', where, message: `${c.ref} shows a preview card, not code`, fix: 'The symbol or file was not found: link the code with rr:code/<path>#L<a>-<b>.' }, viewport, 'preview');
      if (c.hidden) {
        const fit = c.lines - c.hidden;
        const narrow = fit > 0 && (r?.type === 'code' || r?.type === 'file') && r.start ? ` such as ${c.ref.replace(/#.*$/, '')}#L${r.start}-${r.start + fit - 1}` : '';
        add({ check: 'hidden-lines', level: 'warn', where, message: `highlighted lines of ${c.ref} are off screen`, fix: `About ${fit} lines fit: point at fewer${narrow}, or split them over slides (each can show a part). ast-grep outline gives exact declaration ranges.` }, viewport, `${c.hidden} of ${c.lines}, ${fit} fit`);
      }
      else if (c.code && a.chunks.length > 1 && c.visible < MIN_VISIBLE)
        add({ check: 'short-chunk', level: 'warn', where, message: `${a.chunks.length} stacked chunks leave ${c.ref} too little room`, fix: 'Stack at most 2 or 3 chunks, or split the slide.' }, viewport, `${c.visible} lines visible`);
    }
    for (const w of a.wide) add({ check: 'too-wide', level: 'warn', where, message: `content wider than its box (${w})`, fix: `Narrow it (fewer columns or nodes, shorter lines), or move it to ${REPORT_FILE}.` }, viewport, 'scrolls sideways');
    if (a.stripped.lead.length) add({ check: 'stripped', level: 'warn', where: chapter, message: `the lead loses ${a.stripped.lead.join(', ')}`, fix: 'Guided walkthrough prose is display-only (it can come from a PR): text, http(s) and rr: links, <rr-ref>, <rr-code>, <rr-mermaid>, <rr-callout>, <rr-embed>; no scripts, styles, forms, media or <rr-check>.' }, viewport, 'removed');
    if (a.stripped.text.length) add({ check: 'stripped', level: 'warn', where, message: `the text loses ${a.stripped.text.join(', ')}`, fix: 'Guided walkthrough prose is display-only (it can come from a PR): text, http(s) and rr: links, <rr-ref>, <rr-code>, <rr-mermaid>, <rr-callout>, <rr-embed>; no scripts, styles, forms, media or <rr-check>.' }, viewport, 'removed');
    for (const e of errors) add({ check: 'page-error', level: 'warn', where, message: e.slice(0, 200), fix: 'An error on the page while this slide showed: check its HTML.' }, viewport, 'console');
    if (!a.settled) add({ check: 'unsettled', level: 'warn', where, message: 'the page was still changing when measured', fix: 'The numbers for this slide may be off; measure it again.' }, viewport, 'timed out');
  }
  // Adjacent prose-only slides of one chapter, pair by pair: one mostly empty and the two together over half empty
  // would fit in the room one slide gives its prose. Measurements come in walkthrough order per viewport; a lone sparse
  // slide is fine.
  const empty = (m: Measured) => Math.max(0, 1 - m.audit.left.used / (roomOf(m.audit, countContext) || 1));
  ms.forEach((b, i) => {
    const a = ms[i - 1];
    if (!a?.solo || !b.solo || a.viewport !== b.viewport || a.chapter !== b.chapter || !a.audit.settled || !b.audit.settled) return;
    const together = 1 - (a.audit.left.used + b.audit.left.used) / (roomOf(a.audit, countContext) + roomOf(b.audit, countContext) || 1);
    if (Math.max(empty(a), empty(b)) <= SPARSE_ONE || together <= SPARSE_PAIR) return;
    const pct = (x: number) => `${Math.round(x * 100)}%`;
    add({ check: 'sparse', level: 'warn', where: `${a.chapter}/${a.step}`, message: `this slide and ${b.chapter}/${b.step} are mostly empty`, fix: 'Consider merging them into one slide.' }, a.viewport, `${pct(empty(a))} and ${pct(empty(b))} empty`);
  });
  return [...found.values()].map(({ at, ...f }) => ({ ...f, message: `${f.message} (${at.join('; ')})` }));
}

/** Findings for the agent, grouped by where they are (the whole walkthrough first, then in walkthrough order). */
export function findingReport(fs: Finding[], w: Walkthrough) {
  const order = ['', ...w.chapters.flatMap((c) => [c.id, ...c.steps.map((s) => `${c.id}/${s.id}`)])];
  const groups = new Map<string, Finding[]>();
  const rank = (f: Finding) => (order.indexOf(f.where ?? '') + 1 || order.length + 1); // unknown places last
  for (const f of [...fs].sort((a, b) => rank(a) - rank(b))) groups.set(f.where ?? '', [...(groups.get(f.where ?? '') ?? []), f]);
  return [...groups].map(([where, g]) => `${where ? `[${where}]` : '[guided walkthrough]'}\n${g.map((f) => `  ${f.level.padEnd(4)} ${f.check}: ${f.message}\n       fix: ${f.fix}`).join('\n')}`).join('\n');
}
