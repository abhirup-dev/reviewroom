// Slide prerequisite actions: format and match the prompts dispatched by the
// Ask menu ("Explain in the report" and "Add to the walkthrough").
// No DOM or Node imports, so both the browser and tests can import it directly.
import { formatRef } from '../kernel/refs/refs.shared';
import { REPORT_FILE, WALKTHROUGH_FILE } from '../kernel/state/files.shared';

export type PrereqAction = 'report' | 'walkthrough';
export type PrereqStatus = 'staged' | 'sent';
export type PrereqMatch = { action: PrereqAction; status: PrereqStatus };

const PREFIX: Record<PrereqAction, string> = {
  report: 'Prerequisite (add to report):',
  walkthrough: 'Prerequisite (add to walkthrough):',
};

const INSTRUCTION: Record<PrereqAction, string> = {
  report: `I don't know this prerequisite - please explain it and add it to the report (\`${REPORT_FILE}\`), leaving \`${WALKTHROUGH_FILE}\` untouched.`,
  walkthrough: `I don't know this prerequisite - please weave it into the walkthrough (\`${WALKTHROUGH_FILE}\`) however fits best (a new slide, a new chapter, or folded into an existing chapter). On the asking slide, remove this question from \`prerequisites\` (omit the field if empty) and add a \`covered\` link (max 3) to where you explained it; on a new clarification slide, optionally add a deeper structural prerequisite if one genuinely opens a follow-up deep dive.`,
};

/** The prompt body sent to the agent for a slide prerequisite action. */
export function formatPrereqPrompt(question: string, action: PrereqAction): string {
  const q = question.trim();
  return `**${PREFIX[action]}** ${q}\n\n${INSTRUCTION[action]}`;
}

/** Parse a prerequisite action and question from a message body; null for ordinary prompts. */
export function parsePrereqPrompt(body: string): { action: PrereqAction; question: string } | null {
  const firstLine = body.trimStart().split(/\r?\n/, 1)[0]?.trim() ?? '';
  for (const action of ['report', 'walkthrough'] as const) {
    const lead = `**${PREFIX[action]}** `;
    if (firstLine.startsWith(lead)) {
      const question = firstLine.slice(lead.length).trim();
      if (question) return { action, question };
    }
  }
  return null;
}

export type AssistantPromptState = {
  messages: readonly { role: string; text: string; ref?: string }[];
  draft?: string;
  quoteRef?: string;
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
  if (state.quoteRef === targetRef && state.draft) {
    const staged = parsePrereqPrompt(state.draft);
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
