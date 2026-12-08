import { $ } from 'bun';
import fs from 'node:fs';
import path from 'node:path';
import { localReviewFolder } from '../cli/lib/review-id.ts';
import { routeId } from '../cli/lib/registry.ts';
import { reviewStore } from '../cli/lib/review-store.ts';

const root = path.resolve(import.meta.dir, '..');
const repo = path.join(root, '.demo', 'uploads');
const source = reviewStore(path.join(root, 'examples', 'uploads'));
const demo = reviewStore(localReviewFolder(`reviewroom-demo-${routeId(root)}`, 'feat/upload-rate-limit'));

if (!fs.existsSync(path.join(repo, '.git'))) {
  await $`bash ${path.join(root, 'examples', 'make-demo-repo.sh')} ${repo}`;
}
if (!demo.config.exists()) {
  fs.mkdirSync(demo.dir, { recursive: true });
  for (const key of ['report', 'walkthrough', 'state', 'config'] as const) {
    if (!demo[key].exists()) fs.copyFileSync(source[key].file, demo[key].file);
  }
}
await $`bun ${path.join(root, 'dist', 'cli', 'reviewroom.js')} pr ${demo.dir} --repo ${repo} --assistant --no-agent ${process.argv.slice(2)}`;
