import { z } from 'zod';

export const Harness = z.enum(['claude', 'codex']);
export type Harness = z.infer<typeof Harness>;
export const ClaudeEffort = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);
export const Effort = z.enum([...ClaudeEffort.options, 'none', 'minimal', 'ultra', 'persistent']);
export const Preferences = z.strictObject({ model: z.string().trim().min(1).optional(), effort: Effort.optional() });
export type Preferences = z.infer<typeof Preferences>;
export type AssistantModel = { value: string; displayName: string; efforts: string[]; recommended?: string; current?: boolean };

export function inheritedEffort(model: AssistantModel | undefined, machine: Preferences['effort']) {
  if (!model || (machine && model.efforts.includes(machine))) return machine;
  const recommended = Effort.safeParse(model.recommended).data;
  return recommended && model.efforts.includes(recommended) ? recommended : undefined;
}

export const ReviewerFamily = z.enum(['Opus', 'Sonnet', 'Fable']);
export type ReviewerFamily = z.infer<typeof ReviewerFamily>;
export const reviewerFamilies = ReviewerFamily.options;

export function modelGroups(models: AssistantModel[], families = reviewerFamilies) {
  const version = (model: AssistantModel) => model.displayName.match(/\d+(?:\.\d+)*/)?.[0] ?? '';
  return families.flatMap((family) => {
    const matches = models.filter((m) => m.displayName.split(' ')[0] === family);
    matches.sort((a, b) => version(b).localeCompare(version(a), 'en', { numeric: true }) || Number(b.value === family.toLowerCase()) - Number(a.value === family.toLowerCase()));
    const [latest, ...older] = matches.filter((m, i) => !i || version(m) !== version(matches[i - 1]));
    return latest ? [{ family, latest, older }] : [];
  });
}
