# ReviewRoom

**An agent-driven code review workspace and harness, for you, your agents <img src="docs/media/clawd.png" alt="" height="20" align="top"> and your human collaborators 🧑‍💻👩‍💻**

Your agent reads the diff and writes you a guided walkthrough and a detailed report. You read them beside the live
code and comment on anything. The agent answers round by round, and your team sees the comments you post to GitHub.

ReviewRoom helped review and build itself!

## At a glance

- **A story, not a wall of diff.** The agent writes an **interactive walkthrough**: the change told in chapters,
  with diagrams beside the code they describe, and **inline clarifications** when you're stuck on a slide.
  [Watch ↓](#follow-the-story-chapter-by-chapter)
- **Navigate like your editor.** **Jump to any symbol** and trace its **call stack** inside the review, with no
  checkout and no context switch. [Watch ↓](#jump-to-a-symbol-then-up-its-call-stack)
- **Annotate the report or the code**, then send your threads to the agent as a round or publish them as a
  **GitHub review** for your teammates. [Watch ↓](#annotate-for-your-agents-and-your-peers)
- **Export the walkthrough** as a single HTML file that anyone can open. [Watch ↓](#share-it-as-a-single-html-file)

## Here’s your workflow in ReviewRoom

### Start from the hub

See the open pull requests across the repositories you track. Pick one and watch the agent write its walkthrough
and report.

![Starting a review from the hub and following generation into the walkthrough](docs/media/features/08-hub-review-flow.gif)

### Walk through what changed

#### Follow the story, chapter by chapter

The walkthrough tells the change in chapters: narration and diagrams on one side, the code they describe on the
other. Click a diagram node to open its code. Comment on a slide or a line.

![Following a diagram link and commenting on a walkthrough slide and its code](docs/media/features/09-walkthrough-and-comments.gif)

#### Ask for clarifications

Stuck on a slide? Ask. The agent adds a clarification slide or explains the prerequisite in the report, then
brings you back to where you asked.

![Requesting walkthrough and report clarifications, opening both answers, and returning to the original slides](docs/media/features/10-11-clarification-loop.gif)

#### Share it as a single HTML file

Export the walkthrough as one standalone HTML page that anyone can open in a browser.

![Downloading the walkthrough and opening the standalone HTML export](docs/media/features/12-walkthrough-export.gif)

### Explore the diff with your agents

The agent's report, its diagrams and the live diff sit side by side, and everything links to code.

![Opening files and code from the review report and its diagram](docs/media/features/01-report-and-diagram.gif)

#### Jump to a symbol, then up its call stack

Press **⌘P**, type **@** and jump to any symbol. Build its call stack, skip the tests, and hover a frame to see
the call.

![Using the command palette to jump to a symbol](docs/media/features/03-jump-to-symbol.gif)

![Generating a call stack, skipping tests, and inspecting a call site](docs/media/features/02-call-stack.gif)

#### Annotate for your agents and your peers

Comment on the report or any line of code. Send the threads to your agent as one round, or stage them as a GitHub
review for your teammates.

![Commenting on the report and code, then handing the threads off to the agent](docs/media/features/04-comments-and-agent-handoff.gif)

![Staging multiple comments and publishing the review to GitHub](docs/media/features/05-github-comment-draft.gif)

#### Clarify with the built-in agent

Ask Claude about the change without leaving the review. Its answers link straight to the report and the code.

![Asking Claude about the change and following its reply to the report](docs/media/features/07-built-in-agent.gif)

#### Arrange the layout your way

Switch between Reading and Code focus, drag and resize panels, and save the layouts you like.

![Switching layouts, rearranging and resizing panels, saving a layout, and undoing a change](docs/media/features/06-layout-customization.gif)

**Coming soon: the full review experience on your phone!**

## Get started

See [Getting started](getting-started.md) to install ReviewRoom and open your first review.

## Built with

ReviewRoom stands on these excellent open-source projects:

- [Bun](https://bun.sh): runtime, bundler and test runner
- [@pierre/diffs](https://diffs.com): diff rendering
- [dockview](https://dockview.dev): docking panels
- [Pele](https://pele.run): Mermaid diagrams
- [sem](https://github.com/Ataraxy-Labs/sem): symbol search across the repository
- [ast-grep](https://ast-grep.github.io): structural code search for the agent
- [AI SDK](https://ai-sdk.dev): the built-in agent
- [XState](https://stately.ai/docs/xstate): the interface's state machines
- [CodeMirror](https://codemirror.net): the comment editor
- [Hono](https://hono.dev): the local server
- [Tauri](https://tauri.app): the macOS app
