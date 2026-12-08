import { randomUUID } from 'node:crypto';
import type { ReviewState, Thread } from '../../src/kernel/state/model.shared.ts';
import type { Op } from '../../src/kernel/state/schema.shared.ts';
import { OpError } from '../../src/kernel/state/ops.shared.ts';
import { errorText } from '../../src/kernel/errors.shared.ts';
import type { assistantRoutes } from './assistant.ts';
import { isFullSha, type Provider } from './git.ts';
import { checkLinks } from './links.ts';
import { artifactHash, progressLines } from './progress.ts';
import { reviewStore } from './review-store.ts';
import { validWalkthrough } from './state.ts';
import { anchorRef, parseRef } from '../../src/kernel/refs/refs.shared.ts';
import { formatPrereqPrompt } from '../../src/slides/prerequisites.shared.ts';
import { shellArg } from './config.ts';

export function clarificationPrompt(dir: string, thread: Thread, attempt: string) {
  const request = thread.clarification!;
  return [
    'CLARIFICATION',
    `Source slide: ${anchorRef(thread.anchor)}`,
    `Question thread: rr:thread/${thread.id}`,
    formatPrereqPrompt(thread.messages[0].body, request.destination),
    'After validating the answer artifact, complete the request with this command. Replace the target with the exact rr: link and write a short answer in the body.',
    `reviewroom reply ${shellArg(dir)} ${shellArg(thread.id)} --attempt ${shellArg(attempt)} --target '<rr: link>' '<answer body>'`,
  ].join('\n\n');
}

type StateReader = () => ReviewState;
type Commit = (ops: Op[]) => unknown;

export function deliverClarification(dir: string, read: StateReader, commit: Commit, assistant?: Pick<ReturnType<typeof assistantRoutes>, 'ask' | 'idle'>) {
  if (!assistant?.idle()) return;
  const { threads } = read();
  if (threads.some((t) => t.clarification?.status === 'working')) return;
  const next = threads.find((t) => t.clarification?.status === 'queued');
  if (!next) return;
  const attempt = randomUUID();
  const fail = (error: string) => {
    const current = read().threads.find((t) => t.id === next.id)?.clarification;
    if (current?.status === 'working' && current.attempt === attempt) {
      commit([{ op: 'failClarification', threadId: next.id, attempt, error }]);
    }
  };
  try {
    commit([{ op: 'claimClarification', threadId: next.id, attempt }]);
    assistant.ask(clarificationPrompt(dir, next, attempt), fail);
  } catch (error) {
    fail(errorText(error));
  }
}

export function interruptClarifications(read: StateReader, commit: Commit) {
  const ops = read().threads.flatMap((t): Op[] => {
    const request = t.clarification;
    return request?.status === 'working' && request.attempt ? [{ op: 'failClarification', threadId: t.id, attempt: request.attempt, error: 'The review server restarted.' }] : [];
  });
  if (ops.length) commit(ops);
}

export function checkClarificationAnswer(dir: string, prov: Provider, state: ReviewState, op: Extract<Op, { op: 'answerClarification' }>) {
  const request = state.threads.find((t) => t.id === op.threadId)?.clarification;
  if (!request || request.status !== 'working' || request.attempt !== op.attempt) return; // the reducer checks the attempt
  const target = parseRef(op.target);
  const expected = request.destination === 'walkthrough' ? 'tour' : 'doc';
  if (target?.type !== expected || (target.type === 'doc' && target.path)) throw new OpError('bad_op', 'Link to a slide or a report section matching the requested destination.');
  const checked = progressLines(dir).findLast((line) => line.artifact === request.destination && line.event === 'validated');
  const command = request.destination === 'walkthrough' ? 'slide-lint' : 'check';
  if (checked?.event !== 'validated' || checked.hash !== artifactHash(dir, request.destination) || (isFullSha(prov.head) && checked.head !== prov.head)) {
    throw new OpError('conflict', `Run full reviewroom ${command} on the current answer before replying.`);
  }
  const { results } = checkLinks(reviewStore(dir).report.read() ?? '', prov, {}, [op.target], validWalkthrough(dir));
  if (results[0]?.status !== 'ok') throw new OpError('bad_op', 'The clarification link does not resolve.');
}
