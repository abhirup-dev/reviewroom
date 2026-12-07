// The agent's identity: the name and mark the review shows wherever the agent speaks or works (thread messages, the
// header, the palette, generation, thread markers). Another agent is a change here and nowhere else.
import { CLAWD, CLAWD_RESOLVED } from './clawd';

export const AGENT = {
  name: 'Claude',
  /** Its mark, in colour: open threads, its messages, while it works. */
  mark: CLAWD,
  /** Its mark, greyed: resolved threads. */
  markDone: CLAWD_RESOLVED,
} as const;
