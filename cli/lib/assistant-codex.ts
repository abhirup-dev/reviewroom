import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { Effort, type AssistantModel, type Preferences } from '../../src/assistant/preferences.shared.ts';
import { nativeEnvironment } from './assistant-process.ts';
import { prepareAssistantRuntime } from './assistant-runtime.ts';
import { assistantHome } from './paths.ts';

const levels = z.object({ values: z.array(z.string()), recommended: z.string().optional() });
const option = z.object({ value: z.string(), name: z.string(), _meta: z.object({
  jetbrains: z.object({ air: z.object({ reasoningEfforts: levels.optional() }) }),
}).optional() });
const config = z.object({ configOptions: z.array(z.looseObject({ id: z.string() })) });

export function codexCatalogue(response: unknown): AssistantModel[] {
  const options = config.parse(response).configOptions;
  const model = z.object({ currentValue: z.string().nullable(), options: z.array(option) }).parse(options.find((o) => o.id === 'model'));
  const currentEffort = options.find((o) => o.id === 'reasoning_effort')?.currentValue;
  return model.options.map((entry) => {
    const current = entry.value === model.currentValue;
    const support = entry._meta?.jetbrains.air.reasoningEfforts;
    const efforts = (support?.values ?? []).filter((v) => Effort.safeParse(v).success);
    const recommended = current && typeof currentEffort === 'string' && efforts.includes(currentEffort) ? currentEffort : support?.recommended;
    return { value: entry.value, displayName: entry.value.startsWith('gpt-') ? `GPT-${entry.name}` : entry.name, current, efforts, recommended };
  });
}

// The adapter's session/options preview opens no conversation. Request its per-model effort metadata.
export async function codexModels(cwd: string): Promise<AssistantModel[]> {
  const root = path.join(assistantHome(), '.ai-sdk-harness/.harness-bootstrap/reviewroom-codex');
  const executable = path.join(root, 'node_modules/.bin/codex-acp');
  if (!fs.existsSync(executable)) await prepareAssistantRuntime('codex');
  const acp = await import(Bun.resolveSync('@agentclientprotocol/sdk', root));
  const proc = Bun.spawn([Bun.which('node') ?? process.execPath, executable], {
    cwd, env: nativeEnvironment(), detached: true, stdin: 'pipe', stdout: 'pipe', stderr: 'ignore',
  });
  const stop = () => {
    if (proc.exitCode === null) {
      try { process.kill(-proc.pid, 'SIGKILL'); } catch { proc.kill(); }
    }
  };
  const timer = setTimeout(stop, 25000);
  try {
    const output = new WritableStream<Uint8Array>({ async write(chunk) { await proc.stdin.write(chunk); await proc.stdin.flush(); } });
    const { agent } = acp.client({ name: 'reviewroom' }).connect(acp.ndJsonStream(output, proc.stdout));
    await agent.request('initialize', { protocolVersion: 1, clientCapabilities: { _meta: { jetbrains: { air: {} } } } });
    return codexCatalogue(await agent.request('session/options', { cwd }));
  } finally {
    clearTimeout(timer);
    stop();
    await proc.exited;
  }
}

// Codex ACP advertises these compound model IDs and validates both parts in session/set_model.
export function codexSelection(models: AssistantModel[], choice: Preferences) {
  const model = models.find((m) => choice.model && choice.model !== 'default' ? m.value === choice.model : m.current);
  if (!model) throw new Error('That Codex model is unavailable. Choose an available model.');
  const effort = choice.effort ?? model.recommended;
  if (!effort || !model.efforts.includes(effort)) throw new Error('Choose a supported reasoning effort for this Codex model.');
  return { model: model.value, effort, id: `${model.value}[${effort}]` };
}
