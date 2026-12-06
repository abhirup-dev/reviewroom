import { REPORT_FILE, WALKTHROUGH_FILE } from '../../src/kernel/state/files.shared.ts';
// slide-lint: `check`, then every slide of the walkthrough measured on screen in a headless browser.
// shotSlide: one slide's picture (`reviewroom shot <chapter>/<step>`).
import os from 'node:os';
import path from 'node:path';
import { type Global, fail, hint } from '../lib/args.ts';
import { reviewArgs } from '../lib/config.ts';
import { artifactHash, readProgress, recordArtifact } from '../lib/progress.ts';
import { pendingArtifact } from '../../src/kernel/state/progress.shared.ts';
import { report } from '../lib/links.ts';
import { readWalkthrough } from '../lib/state.ts';
import { findingReport, judge, type Finding } from '../lib/slide-lint.ts';
import { target } from '../../src/slides/model.shared.ts';
import { parseViewports, pngSize, vpName, withPage, withServer } from '../lib/render.ts';
import { auditJobs, auditSlides } from '../lib/slide-render.ts';
import { runCheck, schemaReport } from './check.ts';

type SlideOpts = Global & { viewport?: string; theme?: string; out?: string; json?: boolean; chapter?: string; slide?: string; native?: boolean; proseOnly?: boolean; jobs?: string };


export async function cmdSlideLint(repo: string | null, dir: string, o: SlideOpts) {
  const jobs = auditJobs(o.jobs);
  const checkedHash = artifactHash(dir, 'walkthrough');
  const c = await runCheck(repo, dir, { store: false, estimates: false, select: { chapter: o.chapter, slide: o.slide } });
  if ('issues' in c) fail(schemaReport(c.issues));
  const tour = c.tour!;
  const selection = c.selection!;
  const partial = selection.scope.kind !== 'all';
  const viewports = parseViewports(o.viewport ?? '1280x800,1440x900');
  const slides = selection.slides.map((at) => {
    const chapter = tour.chapters.findIndex((ch) => ch.id === at.chapter);
    const step = tour.chapters[chapter].steps.findIndex((s) => s.id === at.step);
    const solo = target({ doc: tour, chapter, step }).kind === 'empty'; // prose only, full width
    return { ...at, ownRef: partial || tour.chapters[chapter].steps[step].ref !== undefined, solo };
  });
  const rendered = await withServer(repo, dir, (url) => auditSlides(url, { viewports, slides, jobs, native: o.native }));
  const { engine, boot, measurements: ms } = rendered;
  const findings: Finding[] = [...c.notes, ...boot, ...judge(ms)];
  const coverage = { partial, totalSlides: selection.total, measured: selection.slides.map((s) => `${s.chapter}/${s.step}`) };
  if (o.json) console.log(JSON.stringify({ engine, jobs: rendered.jobs, viewports: viewports.map(vpName), rasterHeight: o.native ? null : 480, selection: selection.scope, coverage, links: c.bad, findings }));
  else {
    console.log(`${selection.slides.length}${partial ? ` of ${selection.total}` : ''} slides measured at ${viewports.map(vpName).join(', ')} (${engine}; ${rendered.jobs} worker${rendered.jobs === 1 ? '' : 's'}${partial ? '; partial check' : ''})`);
    if (c.bad.length) console.log(`\n${c.bad.length} link(s) need attention:\n${report(c.bad)}`);
    console.log(findings.length ? `\n${findingReport(findings, tour)}` : partial ? '\nno findings in the selected slides (partial check).' : '\nno findings: every slide fits.');
  }
  const failed = c.bad.length || findings.some((f) => f.level === 'warn');
  if (failed) process.exitCode = 1;
  else if (!partial) recordArtifact(dir, 'walkthrough', 'validated', { head: c.head }, checkedHash);
  if (o.json) return;
  const args = reviewArgs(repo ?? '', dir);
  hint(
    failed && `Fix, then recheck one slide: \`reviewroom slide-lint ${args} --slide <chapter>/<step>\` (or --chapter <id>)`,
    failed && `See a slide: \`reviewroom shot ${args} <chapter>/<step>\` (add --native when text is blurry)`,
    (failed || partial) && `Finish with a full \`reviewroom slide-lint ${args}\`: only a full pass counts`,
    !failed && !partial && pendingArtifact(readProgress(dir).report) && `Fill ${REPORT_FILE}, then run \`reviewroom check ${args} --fix\``,
  );
}

/** `reviewroom shot <chapter>/<step>`: one slide's PNG, and what lint finds on it. */
export async function shotSlide(repo: string | null, dir: string, o: SlideOpts, at: string) {
  const [chapter, step] = at.split('/');
  const w = readWalkthrough(dir);
  if (!w?.ok) fail(w ? schemaReport(w.issues) : `no ${WALKTHROUGH_FILE} in ${dir}`);
  const ch = w.value.chapters.find((x) => x.id === chapter);
  if (!ch || !ch.steps.some((s) => s.id === step)) fail(`usage: reviewroom shot <chapter>/<step>; steps: ${w.value.chapters.flatMap((x) => x.steps.map((s) => `${x.id}/${s.id}`)).join(', ')}`, 2);
  const theme = (o.theme ?? 'light') as 'light' | 'dark';
  const [vp] = parseViewports(o.viewport ?? '1280x800');
  const out = path.join(path.resolve(o.out ?? path.join(os.tmpdir(), 'reviewroom-shots')), `${chapter}-${step}-${vpName(vp)}-${theme}${o.proseOnly ? '-prose' : ''}${o.native ? '-native' : ''}.png`);
  await withServer(repo, dir, (url) =>
    withPage(url, vp, async (page) => {
      page.errors();
      const audit = await page.audit(chapter, step, theme, { proseOnly: o.proseOnly });
      const png = await page.screenshot(o.proseOnly ? '.rr-tour__left' : undefined);
      await Bun.write(out, png);
      console.log(out);
      const size = await pngSize(png);
      console.log(`${size.width}x${size.height} pixels; ${vpName(vp)} CSS viewport${o.proseOnly ? '; prose only (code pane not audited)' : ''}`);
      const found = judge([{ viewport: vpName(vp), chapter, step, audit, errors: page.errors(), ownRef: ch.steps.find((s) => s.id === step)!.ref !== undefined }]);
      if (found.length) console.log(findingReport(found, w.value));
    }, 1, { animations: false, rasterHeight: o.native ? undefined : 480 }),
  );
}
