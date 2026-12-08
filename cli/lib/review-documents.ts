import { createHash } from 'node:crypto';
import { pendingArtifact } from '../../src/kernel/state/progress.shared.ts';
import type { Provider } from './git.ts';
import { readProgress } from './progress.ts';
import { reviewStore } from './review-store.ts';
import type { ReviewState } from '../../src/kernel/state/model.shared.ts';

const artifacts = ['report', 'walkthrough'] as const;

export function reviewDocuments(dir: string, { base, head }: Pick<Provider, 'base' | 'head'>, send: (event: string, data: unknown) => void) {
  const store = reviewStore(dir);
  type Artifact = typeof artifacts[number];
  let held: { artifact: Artifact; bytes: string | null } | undefined;
  const read = (artifact: Artifact) => held?.artifact === artifact ? held.bytes : store[artifact].read();
  const parts = () => {
    const progress = readProgress(dir);
    return artifacts.map((artifact) => {
      const bytes = store[artifact].bytes();
      return pendingArtifact(progress[artifact]) ? 'pending' : bytes ? createHash('sha1').update(bytes).digest('hex') : '';
    });
  };
  let last = parts();
  const hash = () => createHash('sha1').update([base, head, ...last].join('|')).digest('hex').slice(0, 12);
  return {
    hash,
    read,
    hold(state: ReviewState) {
      const active = state.threads.find((t) => t.clarification?.status === 'working')?.clarification;
      if (!active) held = undefined;
      else if (!held) held = { artifact: active.destination, bytes: store[active.destination].read() };
    },
    publish(assets = false) {
      const next = parts();
      const changed = artifacts.filter((artifact, i) => {
        if (held?.artifact === artifact) next[i] = last[i];
        return next[i] !== last[i] && next[i] !== 'pending';
      });
      last = next;
      const reload = assets && !held;
      if (changed.length || reload) send('review', { hash: hash(), changed: reload ? [...changed, 'assets'] : changed });
    },
  };
}
