import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Hono } from 'hono';
import { Effort, Harness, ClaudeEffort, Preferences, ReviewerFamily, type AssistantModel } from '../../src/assistant/preferences.shared.ts';
import { errorText } from '../../src/kernel/errors.shared.ts';
import { PKG, settingsFile } from './paths.ts';
import { readConfig } from './config.ts';
import { reviewStore, type SavedAssistant } from './review-store.ts';
import { codexModels } from './assistant-codex.ts';
import { assistantModels } from './assistant-models.ts';

const AssistantSettings = z.object({
  defaultAgentHarness: Harness.default('claude'),
  claudeReviewerModels: z.array(ReviewerFamily).min(1).transform((names) => [...new Set(names)]).optional(),
  defaultReviewModel: z.string().trim().min(1).optional(),
  defaultReviewEffort: Effort.optional(), // unset: the agent's own default
  claudeExecutable: z.string().trim().min(1).optional(),
  reviewAgentPromptFile: z.string().trim().min(1).default(path.join(PKG, 'templates/assistant-prompt.md')),
});

/** Machine-wide defaults: model and effort are read for each new turn. */
export function readAssistantSettings(file = settingsFile()) {
  try {
    const settings = AssistantSettings.parse(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {});
    if (settings.defaultAgentHarness === 'claude') ClaudeEffort.optional().parse(settings.defaultReviewEffort);
    return { ...settings, defaultReviewModel: settings.defaultReviewModel ?? (settings.defaultAgentHarness === 'codex' ? 'default' : 'sonnet'),
      ...(settings.claudeExecutable && /[/\\]/.test(settings.claudeExecutable) ? { claudeExecutable: path.resolve(path.dirname(file), settings.claudeExecutable) } : {}),
      reviewAgentPromptFile: path.resolve(path.dirname(file), settings.reviewAgentPromptFile),
    };
  } catch (error) {
    throw new Error(`Invalid assistant settings in ${file}: ${errorText(error)}`, { cause: error });
  }
}

export type Settings = ReturnType<typeof readAssistantSettings>;

export function conversationSettings(machine: () => Settings, conversation: () => SavedAssistant) {
  // The page's identity and the cached ACP catalogue belong to the same harness for this server.
  let selectedHarness: Settings['defaultAgentHarness'] | undefined;
  return () => {
    const defaults = machine();
    const saved = conversation();
    const harness = selectedHarness ??= saved.harness ?? (saved.session || saved.messages.length ? 'claude' : defaults.defaultAgentHarness);
    return harness === defaults.defaultAgentHarness ? defaults : {
      ...defaults, defaultAgentHarness: harness, defaultReviewModel: harness === 'codex' ? 'default' : 'sonnet', defaultReviewEffort: undefined,
    };
  };
}

export function effectiveSettings(defaults: Settings, choice: Preferences) {
  return {
    ...defaults,
    defaultReviewModel: choice.model ?? defaults.defaultReviewModel,
    defaultReviewEffort: choice.effort ?? defaults.defaultReviewEffort,
    inheritedEffort: !choice.effort,
  };
}

export type TurnSettings = ReturnType<typeof effectiveSettings>;

export function selectedModel(models: AssistantModel[], settings: Settings) {
  return models.find((m) => settings.defaultAgentHarness === 'codex' && settings.defaultReviewModel === 'default' ? m.current : m.value === settings.defaultReviewModel);
}

/** The Claude binary: a configured one must exist; otherwise `claude` on PATH, or none (the adapter's bundled one). */
export function claudeBinary(settings: Settings) {
  const requested = settings.claudeExecutable ?? process.env.CLAUDE_CODE_EXECUTABLE;
  const found = Bun.which(requested ?? 'claude');
  if (requested && !found) throw new Error(`Claude executable not found or not executable: ${requested}. Fix claudeExecutable in ${settingsFile()} or CLAUDE_CODE_EXECUTABLE.`);
  return found;
}

export function discoverModels(repo: string, settings: Settings) {
  return settings.defaultAgentHarness === 'codex' ? codexModels(repo) : assistantModels(repo, claudeBinary(settings));
}

export function registerPreferences(app: Hono, { repo, dir, readSettings, discover, idle, changed }: {
  repo: string; dir: string; readSettings: typeof readAssistantSettings; discover: typeof discoverModels; idle: () => boolean; changed: () => void;
}) {
  let catalogue: ReturnType<typeof discover> | undefined;
  const available = () => catalogue ??= discover(repo, readSettings()).catch((error) => {
    catalogue = undefined;
    throw error;
  });
  app.get('/models', async (c) => c.json(await available()));
  app.post('/preferences', async (c) => {
    if (!idle()) return c.text('Finish the current turn before switching.', 409);
    const parsed = Preferences.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.text('Invalid assistant selection.', 400);
    const models = await available();
    const selected = selectedModel(models, effectiveSettings(readSettings(), parsed.data));
    if (parsed.data.model && !selected) return c.text('That model is unavailable.', 400);
    if (parsed.data.effort && !selected?.efforts.includes(parsed.data.effort))
      return c.text('That effort is unavailable for this model.', 400);
    if (!idle()) return c.text('Finish the current turn before switching.', 409);
    reviewStore(dir).config.write({ ...readConfig(dir), assistantPreferences: parsed.data });
    changed();
    return c.body(null, 204);
  });
  return available;
}
