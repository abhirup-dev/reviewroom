// The one stand-in for Claude, shaped like the harness's `Live` (cli/lib/assistant.ts): launched once and reused, a
// start that can wait or fail, a session that can hold its turn on an approval, a checkpoint, a stop. Turns stream
// through AI SDK's real streamText on a mock model, so routes and pages follow them as they would Claude's.
// The server loads `launch` by REVIEWROOM_TEST_ASSISTANT (e2e): a generation says it is reading, then waits for the
// test's `go-1` (REVIEWROOM_TEST_GATES), records that it has read the diff, writes and validates the walkthrough, waits for `go-2`, then the report. A
// question is answered at once. Unit tests make their own with `fakeAgent`.
import fs from 'node:fs';
import path from 'node:path';
import { streamText } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { recordArtifact, recordRead } from '../cli/lib/progress.ts';
import { REPORT_FILE, WALKTHROUGH_FILE } from '../src/kernel/state/files.shared.ts';

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
type Prompt = { role: string; content: unknown }[];
const lastText = (prompt: Prompt) => {
  const last = prompt.findLast((m) => m.role === 'user');
  return last && Array.isArray(last.content) ? last.content.map((p: { text?: string }) => p.text ?? '').join('') : '';
};
/** A turn: says things, and returns to finish (or never returns: it runs until it is stopped). */
type Script = (turn: { say: (text: string) => void; asked: string; dir: string }) => Promise<void>;

/** `starting`: Claude still starting (or failing to); `held`: the session keeps its last turn on an approval. */
export function fakeAgent(script: Script, { starting, held = () => false }: { starting?: Promise<void>; held?: () => boolean } = {}) {
  const calls = { launched: 0, stopped: 0 };
  const run = async (c: ReadableStreamDefaultController<object>, prompt: Prompt, dir: string) => {
    let n = 0;
    c.enqueue({ type: 'stream-start', warnings: [] });
    const say = (text: string) => {
      const id = `t${n++}`;
      c.enqueue({ type: 'text-start', id });
      c.enqueue({ type: 'text-delta', id, delta: text });
      c.enqueue({ type: 'text-end', id });
    };
    await script({ say, asked: lastText(prompt), dir });
    c.enqueue({ type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage });
    c.close();
  };
  const launch = async ({ dir }: { dir: string }) => {
    calls.launched++;
    await starting;
    const model = new MockLanguageModelV4({
      // detached: a stream's chunks can't be read until its start() returns
      doStream: async ({ prompt }) => ({ stream: new ReadableStream({ start: (c) => void run(c, prompt, dir) }) as never }),
    });
    return {
      agent: { stream: (o: { messages: never; abortSignal: AbortSignal }) => streamText({ model, messages: o.messages, abortSignal: o.abortSignal }) },
      session: { hasUnfinishedTurn: held },
      checkpoint: async () => {},
      stop: async () => void calls.stopped++,
    } as never;
  };
  return { launch, calls };
}

const gate = async (name: string) => {
  const file = path.join(process.env.REVIEWROOM_TEST_GATES!, name);
  while (!fs.existsSync(file)) await Bun.sleep(50);
};
const write = (dir: string, artifact: 'walkthrough' | 'report', file: string) => {
  fs.copyFileSync(path.join(import.meta.dir, `../examples/uploads/${file}`), path.join(dir, file));
  recordArtifact(dir, artifact, 'validated');
};

export const { launch } = fakeAgent(async ({ say, asked, dir }) => {
  if (!asked.startsWith('Write only the following requested review artifacts')) return say(`You asked: ${asked}`);
  say('Reading the diff.');
  await gate('go-1');
  recordRead(dir);
  write(dir, 'walkthrough', WALKTHROUGH_FILE);
  say('The walkthrough passes. Writing the report.');
  await gate('go-2');
  write(dir, 'report', REPORT_FILE);
  say('Both pass.');
});

export const discover = async (harness = 'claude') => harness === 'codex' ? [
  { value: 'gpt-a', displayName: 'GPT-A', current: true, recommended: 'low', efforts: ['low', 'medium'] },
  { value: 'gpt-b', displayName: 'GPT-B', recommended: 'high', efforts: ['high', 'ultra'] },
] : [
  { value: 'sonnet', displayName: 'Sonnet 5.5', efforts: ['low', 'medium', 'high'] },
  { value: 'claude-opus-4-8', displayName: 'Opus 4.8', efforts: ['low', 'high'] },
  { value: 'haiku', displayName: 'Haiku 5.5', efforts: [] },
  { value: 'fable', displayName: 'Fable 5.2', efforts: ['low'] },
  { value: 'opus', displayName: 'Opus 5.5', efforts: ['low', 'high', 'max'] },
];
