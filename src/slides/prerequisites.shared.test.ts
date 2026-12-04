import { expect, test } from 'bun:test';
import { findAssistantPrereq, formatPrereqPrompt, parsePrereqPrompt, prereqSummary, summarizePrereqPrompt, type AssistantPromptState } from './prerequisites.shared';

test('formatPrereqPrompt, parsePrereqPrompt, and summarizePrereqPrompt round-trip both targets and ignore ordinary prompts', () => {
  const q = 'How does authentication resolve the caller plan?';
  const reportBody = formatPrereqPrompt(q, 'report');
  const tourBody = formatPrereqPrompt(q, 'walkthrough');
  expect(reportBody).toContain('references/review-rounds.md');
  expect(reportBody).toContain('Explain in the report');
  expect(tourBody).toContain('references/review-rounds.md');
  expect(tourBody).toContain('Add to the walkthrough');
  expect(parsePrereqPrompt(reportBody)).toEqual({ action: 'report', question: q });
  expect(parsePrereqPrompt(tourBody)).toEqual({ action: 'walkthrough', question: q });
  expect(parsePrereqPrompt('Regular question about this slide.')).toBeNull();
  expect(summarizePrereqPrompt(reportBody)).toBe(prereqSummary('report', q));
  expect(summarizePrereqPrompt(tourBody)).toBe(prereqSummary('walkthrough', q));
  expect(summarizePrereqPrompt('Regular question about this slide.')).toBeNull();
});

test('findAssistantPrereq matches staged drafts first, then sent user messages for the exact slide anchor', () => {
  const q = 'When does the cache invalidate entries?';
  const sent: AssistantPromptState = {
    messages: [
      { role: 'user', text: formatPrereqPrompt(q, 'report'), ref: 'rr:tour/enforce/s1' },
      { role: 'assistant', text: 'Explained in rr:doc/cache.' },
    ],
  };
  expect(findAssistantPrereq(sent, 'enforce', 's1', q)).toEqual({ action: 'report', status: 'sent' });
  expect(findAssistantPrereq(sent, 'enforce', 's2', q)).toBeNull();

  // Staged draft in composer takes precedence while busy and can switch action cleanly.
  const staged: AssistantPromptState = {
    ...sent,
    staged: { ref: 'rr:tour/enforce/s1', text: formatPrereqPrompt(q, 'walkthrough') },
  };
  expect(findAssistantPrereq(staged, 'enforce', 's1', q)).toEqual({ action: 'walkthrough', status: 'staged' });
  expect(findAssistantPrereq(null, 'enforce', 's1', q)).toBeNull();
});
