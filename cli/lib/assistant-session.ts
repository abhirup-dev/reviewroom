import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { HarnessAgent } from '@ai-sdk/harness/agent';
import { PKG, astGrepBinary, assistantHome } from './paths.ts';
import type { ReviewConfig } from './config.ts';
import { readState } from './state.ts';
import { reapAssistantGroup, spawnAssistantBridge } from './assistant-process.ts';
import { assistantSetupRun, createAssistantHarness } from './assistant-runtime.ts';
import { claudeBinary, readAssistantSettings, type Settings } from './assistant-settings.ts';
import type { assistantStore, SavedAssistant } from './assistant-store.ts';
import { errorText } from '../../src/kernel/errors.shared.ts';

export function instructions(repo: string, dir: string, cfg: ReviewConfig, promptFile: string, codex = false) {
  const prompt = fs.readFileSync(promptFile, 'utf8').trim();
  if (!prompt) throw new Error(`The agent prompt file is empty: ${promptFile}`);
  return `${prompt}\n\nReview instance:\n${JSON.stringify({
    repository: repo, directory: dir, base: cfg.base, head: cfg.head,
    title: cfg.title, reviewId: cfg.id, round: readState(dir).round,
  }, null, 2)}\n\nUse the reviewroom skill before working on this review. ${codex ? 'Read SKILL.md directly at' : "Its files are loaded by the session's Review Room plugin at"} ${path.join(PKG, 'skills/reviewroom')}: read its reference files from there, never from a global install.`;
}

type Store = ReturnType<typeof assistantStore>;

/** The review's native session: started on its first question, resumed from the review's saved state when there is one. */
export async function start({ repo, dir, cfg, settings, store, model }: { repo: string; dir: string; cfg: ReviewConfig; settings: Settings; store: Store; model: () => string }) {
  const coldResumeData = z.object({ acpSessionId: z.string().min(1), coldSession: z.looseObject({}) });
  const previous = coldResumeData.safeParse(store.saved.session?.resume?.data).success ? store.saved.session : undefined;
  // ACP fingerprints session metadata. Preserve the original launch options on cold restore,
  // including older sessions created with the machine effort in their metadata.
  const startupEffort = previous && previous.startupEffort === undefined ? readAssistantSettings().defaultReviewEffort : previous?.startupEffort;
  const codex = settings.defaultAgentHarness === 'codex';
  const claudeExecutable = codex ? null : claudeBinary(settings);
  const prompt = instructions(repo, dir, cfg, settings.reviewAgentPromptFile, codex);
  const [{ HarnessAgent }, { createACP }, { createLocalSandbox }] = await Promise.all([import('@ai-sdk/harness/agent'), import('@ai-sdk/harness-acp'), import('ai-sdk-sandbox-local')]);
  // Keep the session's CLI and plugin on the running build, without changing the host PATH.
  const home = assistantHome();
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const bin = fs.mkdtempSync(path.join(home, 'bin-'));
  let local: Awaited<ReturnType<ReturnType<typeof createLocalSandbox>['createSession']>> | undefined;
  const cleanup = async () => {
    try {
      reapAssistantGroup(dir);
    } finally {
      await local?.stop(); // the local runner owns the setup commands
      fs.rmSync(bin, { recursive: true, force: true });
    }
  };
  try {
    fs.symlinkSync(path.join(PKG, 'dist/cli/reviewroom.js'), path.join(bin, 'reviewroom'));
    fs.symlinkSync(process.execPath, path.join(bin, 'bun'));
    fs.symlinkSync(astGrepBinary(), path.join(bin, 'ast-grep'));
    if (!Bun.which('node')) fs.symlinkSync(process.execPath, path.join(bin, 'node'));
    const free = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
    const port = free.port!;
    await free.stop();
    const harness = createAssistantHarness(createACP, {
      port,
      portEndpoint: { url: `ws://127.0.0.1:${port}` }, // ai-sdk-sandbox-local lacks getPortEndpoint
      session: codex ? undefined : { meta: { claudeCode: { options: {
        plugins: [{ type: 'local', path: PKG, skipMcpDiscovery: true }],
        // the reviewer's own hooks (settings files and plugins: command guards, output rewriters) are for their sessions,
        // not this one; their MCP servers and login stay. The adapter's programmatic hooks are not settings and still run.
        settings: { disableAllHooks: true },
        ...(startupEffort ? { effort: startupEffort } : {}),
      } } } },
    }, settings.defaultAgentHarness);
    // shortcut: allow-all approves every tool, generation and questions alike, so no turn waits on the reviewer;
    // rr-wd3.17 replaces it with an allowlist aligned with Claude's permission rules.
    const agent: HarnessAgent = new HarnessAgent({ harness, model: model(), prepareCall: (options) => ({ ...options, model: model() }), permissionMode: 'allow-all', instructions: prompt, sandboxConfig: { workDir: '.' } });
    // the local "sandbox" is the harness's process runner on this machine, not isolation. The harness installs the agent
    // through it (restricted() views) with pnpm; Bun installs the same lock instead (it migrates pnpm-lock.yaml).
    const provider = createLocalSandbox({ cwd: repo });
    // resuming creates a new runner with the saved id: it never adopts processes another server started
    local = previous ? await provider.resumeSession!({ sessionId: previous.sandboxId }) : await provider.createSession();
    const runner = local;
    const launchEnv = (env?: Record<string, string>) => ({ ...env, ...(codex ? { CODEX_CONFIG: JSON.stringify({ developer_instructions: prompt, model: settings.defaultReviewModel, sandbox_workspace_write: { writable_roots: [dir] } }) } : settings.defaultReviewEffort ? { CLAUDE_CODE_EFFORT_LEVEL: settings.defaultReviewEffort } : {}), REVIEWROOM_ASSISTANT_DIR: dir, PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}` });
    const adapt = (view: ReturnType<typeof runner.restricted>) => Object.assign(Object.create(view) as typeof view, {
      run: assistantSetupRun((o) => view.run({ ...o, env: launchEnv(o.env) }), home),
      spawn: (o: Parameters<typeof view.spawn>[0]) => spawnAssistantBridge(dir, repo, { ...o, env: launchEnv(o.env) }, claudeExecutable ?? undefined),
    });
    const sandbox = Object.assign(adapt(runner), { restricted: () => adapt(runner.restricted()) });
    let session: Awaited<ReturnType<HarnessAgent['createSession']>>;
    try {
      session = await agent.createSession({ sandboxSession: sandbox, ...(previous ? { sessionId: previous.id, resumeFrom: previous.resume } : {}) });
    } catch (error) {
      if (!previous) throw error;
      throw new Error(`Could not resume this review's ${codex ? 'Codex' : 'Claude Code'} session (${errorText(error)}). The conversation is preserved in ${store.file}. Move that file aside to keep it, or delete it to start a new conversation.`, { cause: error });
    }
    const remember = (resume: NonNullable<SavedAssistant['session']>['resume']) => {
      if (!coldResumeData.safeParse(resume.data).success) return;
      store.saved.session = { id: session.sessionId, sandboxId: runner.id, startupEffort: startupEffort ?? null, resume };
      store.write();
    };
    let stopped: Promise<void> | undefined;
    return {
      agent,
      session,
      stop: () => (stopped ??= session.stop().then(remember).finally(cleanup)),
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
export type Live = Pick<Awaited<ReturnType<typeof start>>, 'agent' | 'session' | 'stop'>;
