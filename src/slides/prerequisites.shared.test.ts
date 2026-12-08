import { expect, test } from 'bun:test';
import { formatPrereqPrompt, parsePrereqPrompt, prereqSummary, summarizePrereqPrompt } from './prerequisites.shared';

test('formatPrereqPrompt, parsePrereqPrompt, and summarizePrereqPrompt round-trip both targets and ignore ordinary prompts', () => {
  const q = 'How does authentication resolve the caller plan?';
  const reportBody = formatPrereqPrompt(q, 'report');
  const tourBody = formatPrereqPrompt(q, 'walkthrough');
  expect(parsePrereqPrompt(reportBody)).toEqual({ action: 'report', question: q });
  expect(parsePrereqPrompt(tourBody)).toEqual({ action: 'walkthrough', question: q });
  expect(parsePrereqPrompt('Regular question about this slide.')).toBeNull();
  expect(summarizePrereqPrompt(reportBody)).toBe(prereqSummary('report', q));
  expect(summarizePrereqPrompt(tourBody)).toBe(prereqSummary('walkthrough', q));
  expect(summarizePrereqPrompt('Regular question about this slide.')).toBeNull();
});
