import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { createACP } from '@ai-sdk/harness-acp';
import type { createLocalSandbox } from 'ai-sdk-sandbox-local';
import type { Harness } from '../../src/assistant/preferences.shared.ts';
import { bunCommand } from './assistant-process.ts';
import { assistantHome, PKG } from './paths.ts';

const PNPM_INSTALL = 'pnpm install --frozen-lockfile --prod --store-dir .pnpm-store';
type ACPOptions = Pick<Parameters<typeof createACP>[0], 'port' | 'portEndpoint' | 'session'>;
type Runner = Awaited<ReturnType<ReturnType<typeof createLocalSandbox>['createSession']>>;
type Run = ReturnType<Runner['restricted']>['run'];

export function createAssistantHarness(create: typeof createACP, options: ACPOptions = {}, kind: Harness = 'claude') {
  const codex = kind === 'codex';
  const agentFile = (file: string) => fs.readFileSync(path.join(PKG, 'cli/lib/assistant-agent', codex ? 'codex' : '.', file), 'utf8');
  return create({
    harnessId: `reviewroom-${kind}`,
    source: { type: 'npm-locked', packageJson: agentFile('package.json'), pnpmLockYaml: agentFile('pnpm-lock.yaml') },
    executable: codex ? 'codex-acp' : 'claude-agent-acp',
    modelMapping: codex ? { type: 'session-model', path: 'modelId' } : { type: 'session-config-option', path: 'model' },
    isMcpToolCall: (tc) => typeof tc.title === 'string' && tc.title.startsWith('mcp__'),
    resolveHostToolCall: () => undefined,
    auth: 'direct',
    ...options,
  });
}

export function assistantSetupRun(run: Run, home: string): Run {
  return async (options) => {
    const env = { ...options.env, HOME: home };
    if (!options.command.startsWith('pnpm ')) return run({ ...options, env });
    if (options.command !== PNPM_INSTALL) throw new Error('The ACP bootstrap command changed. Update the Reviewroom Bun adapter before upgrading the harness.');

    console.error('Installing pinned assistant dependencies...');
    // Bun migrates the shipped pnpm lock; discard the previous migration on upgrades.
    // Keep downloaded packages in Bun's user cache when REVIEWROOM_HOME is cleared.
    const cache = process.env.BUN_INSTALL_CACHE_DIR || path.join(os.homedir(), '.bun', 'install', 'cache');
    return run({
      ...options,
      env: { ...env, BUN_INSTALL_CACHE_DIR: path.resolve(cache) },
      command: `rm -f bun.lock && exec ${bunCommand} install --frozen-lockfile --production`,
    });
  };
}

export async function prepareAssistantRuntime(kind: Harness = 'claude') {
  const [{ createHarnessSandboxTemplate }, { createACP }, { createLocalSandbox }] = await Promise.all([
    import('@ai-sdk/harness/agent'),
    import('@ai-sdk/harness-acp'),
    import('ai-sdk-sandbox-local'),
  ]);
  const home = assistantHome();
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const template = await createHarnessSandboxTemplate({ harnesses: [createAssistantHarness(createACP, {}, kind)] });
  if (!template) throw new Error('The assistant bootstrap recipe is missing.');
  const session = await createLocalSandbox({ cwd: home }).createSession();
  const view = session.restricted();
  try {
    await template.prepare({
      session: Object.assign(Object.create(view) as typeof view, { run: assistantSetupRun(view.run.bind(view), home) }),
      abortSignal: AbortSignal.timeout(300_000),
    });
  } finally {
    await session.stop();
  }
}
