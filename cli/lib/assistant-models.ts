import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { ClaudeEffort, type AssistantModel } from '../../src/assistant/preferences.shared.ts';
import { assistantHome } from './paths.ts';
import { prepareAssistantRuntime } from './assistant-runtime.ts';
import { nativeEnvironment } from './assistant-process.ts';

const models = z.array(z.object({
  value: z.string(), displayName: z.string(), supportsEffort: z.boolean().optional(), supportedEffortLevels: z.array(z.string()).optional(),
}));

// Ask the adapter's pinned Claude SDK for this login's catalogue. No prompt or persisted session.
export async function assistantModels(cwd: string, executable: string | null): Promise<AssistantModel[]> {
  const root = path.join(assistantHome(), '.ai-sdk-harness/.harness-bootstrap/reviewroom-claude');
  if (!fs.existsSync(path.join(root, 'node_modules/@anthropic-ai/claude-agent-sdk'))) await prepareAssistantRuntime();
  const { query } = await import(Bun.resolveSync('@anthropic-ai/claude-agent-sdk', root));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  const session = query({
    prompt: (async function* () { yield* []; })(),
    options: { cwd, abortController: controller, env: nativeEnvironment(), pathToClaudeCodeExecutable: executable ?? undefined, persistSession: false, settings: { disableAllHooks: true } },
  });
  try {
    return models.parse(await session.supportedModels()).map(({ value, displayName, supportsEffort, supportedEffortLevels }) => ({
      value, displayName, efforts: supportsEffort ? (supportedEffortLevels ?? []).filter((e) => ClaudeEffort.safeParse(e).success) : [],
    }));
  } finally {
    clearTimeout(timeout);
    session.close();
  }
}
