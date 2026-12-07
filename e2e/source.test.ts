import { REPORT_FILE } from '../src/kernel/state/files.shared.ts';
import { expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './fixture';
import { reviewStore } from '../cli/lib/review-store.ts';

const { repo, dir, d, cli, git } = setup();

test('check resolves rr:sym links in the sem index of the committed head (Owner.Name, path:Name), git grep past it', async () => {
  const files = {
    '.gitattributes': 'symbols.ts export-ignore\n',
    'README.md': '# DoesNotExist\n',
    'symbols.go': 'package symbols\ntype Worker struct{}\nfunc (w *Worker) Process() {}\nvar First, Second = 1, 2\n',
    'symbols.py': 'class Worker:\n def process(self): pass\n',
    'symbols.ts': Array.from({ length: 505 }, (_, n) => `class Other${n} { run() {} }`).join('\n') + '\nclass Target {\n run() {}\n}\n',
    'supported.rs': 'struct Fallback {}\n',
    'unsupported.custom': 'class Legacy {}\n',
  };
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(repo, name), text);
  await git('add', '.');
  await git('commit', '-qm', 'source checker fixture');
  const refs = ['Worker.Process', 'symbols.py:process', 'Target.run', 'Second', 'supported.rs:Fallback', 'unsupported.custom:Legacy'];
  fs.writeFileSync(path.join(dir, REPORT_FILE), `<rr-app><rr-review>${refs.map((r) => `<a href="rr:sym/${r}">${r}</a>`).join('')}</rr-review></rr-app>`);
  const checked = await cli(['check', ...d, '--json']);
  expect([checked.code, JSON.parse(checked.stdout).links]).toEqual([0, []]);
  expect(checked.stderr).not.toContain('no symbol index');
  // A dirty checkout must not replace the committed revision's definitions.
  fs.writeFileSync(path.join(repo, 'symbols.go'), 'package symbols\n// Worker Process Second\n');
  expect((await cli(['check', ...d, '--json'])).code).toBe(0);
  reviewStore(dir).config.update((c) => ({ ...c, head: 'worktree' }));
  fs.writeFileSync(path.join(repo, 'untracked.py'), 'class NewlyAdded: pass\n');
  fs.appendFileSync(path.join(dir, REPORT_FILE), '<a href="rr:sym/NewlyAdded">new</a><a href="rr:sym/ActuallyMissing">missing</a>');
  const changed = await cli(['check', ...d, '--json']);
  const links = JSON.parse(changed.stdout).links;
  expect(changed.code).toBe(1);
  expect(links).toContainEqual(expect.objectContaining({ ref: 'rr:sym/Worker.Process', status: 'changed' }));
  expect(links).toContainEqual(expect.objectContaining({ ref: 'rr:sym/ActuallyMissing', status: 'broken' }));
  expect(links.some((l: { ref: string }) => l.ref === 'rr:sym/NewlyAdded')).toBe(false);
});
