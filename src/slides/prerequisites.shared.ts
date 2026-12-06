// Slide prerequisite actions: single source of truth for action metadata, prompt formatting,
// summary lines, and matching staged/sent assistant state. No DOM or Node imports.
import { formatRef } from '../kernel/refs/refs.shared';

export type PrereqAction = 'report' | 'walkthrough';
export type PrereqStatus = 'staged' | 'sent';
export type PrereqMatch = { action: PrereqAction; status: PrereqStatus };

export const PREREQ_ACTIONS: Record<
  PrereqAction,
  { prefix: string; menu: string; summary: string; where: string; what: string; icon: 'doc' | 'slide' }
> = {
  report: {
    prefix: 'Prerequisite (add to report):',
    menu: 'Explain in the report',
    summary: 'Explain in report',
    where: 'the report',
    what: 'explain this prerequisite in the report',
    icon: 'doc',
  },
  walkthrough: {
    prefix: 'Prerequisite (add to walkthrough):',
    menu: 'Add to the walkthrough',
    summary: 'Add to walkthrough',
    where: 'the walkthrough',
    what: 'weave this prerequisite into the walkthrough',
    icon: 'slide',
  },
};

/** Short summary line for a prerequisite action in the assistant transcript. */
export function prereqSummary(action: PrereqAction, question: string): string {
  return `${PREREQ_ACTIONS[action].summary}: ${question.trim()}`;
}

/** The prompt body sent to the agent for a slide prerequisite action (points at the canonical skill flow). */
export function formatPrereqPrompt(question: string, action: PrereqAction): string {
  const q = question.trim();
  const { prefix, menu } = PREREQ_ACTIONS[action];
  return `**${prefix}** ${q}\n\nFollow "Resolving slide prerequisites (Clarify)" in the reviewroom skill's \`references/review-rounds.md\` for **${menu}**.`;
}

/** Parse a prerequisite action and question from a message body; null for ordinary prompts. */
export function parsePrereqPrompt(body: string): { action: PrereqAction; question: string } | null {
  const firstLine = body.trimStart().split(/\r?\n/, 1)[0]?.trim() ?? '';
  for (const action of ['report', 'walkthrough'] as const) {
    const lead = `**${PREREQ_ACTIONS[action].prefix}** `;
    if (firstLine.startsWith(lead)) {
      const question = firstLine.slice(lead.length).trim();
      if (question) return { action, question };
    }
  }
  return null;
}

/** Summary line for a prerequisite prompt body, or null for ordinary user messages. */
export function summarizePrereqPrompt(body: string): string | null {
  const parsed = parsePrereqPrompt(body);
  return parsed ? prereqSummary(parsed.action, parsed.question) : null;
}

export type AssistantPromptState = {
  messages: readonly { role: string; text: string; ref?: string }[];
  staged?: { ref: string; text: string };
};

/** Find whether `(chapter, step, question)` is currently staged in the assistant composer or already sent. */
export function findAssistantPrereq(
  state: AssistantPromptState | null | undefined,
  chapter: string,
  step: string,
  question: string,
): PrereqMatch | null {
  if (!state) return null;
  const targetRef = formatRef({ type: 'tour', chapter, step });
  const targetQ = question.trim();
  if (state.staged?.ref === targetRef) {
    const staged = parsePrereqPrompt(state.staged.text);
    if (staged?.question === targetQ) return { action: staged.action, status: 'staged' };
  }
  for (let i = state.messages.length - 1; i >= 0; i--) {
    const m = state.messages[i];
    if (m.role !== 'user' || m.ref !== targetRef) continue;
    const parsed = parsePrereqPrompt(m.text);
    if (parsed?.question === targetQ) return { action: parsed.action, status: 'sent' };
  }
  return null;
}
