---
version: alpha
name: reviewroom
description: A local workbench for reading a diff with an agent's report beside it. Rounded sheets on warm paper, dense, with colour kept for meaning.
colors:
  # the light theme; dark values follow as dark-* (the CSS switches with [data-rr-theme="dark"])
  primary: "#1b1a17"
  secondary: "#67635b"
  tertiary: "#b4570f"
  neutral: "#f2f1ec"
  surface: "#ffffff"
  on-surface: "#1b1a17"
  error: "#b42318"
  surface-paper: "#f4f3ef"
  surface-paper-2: "#e9e7e1"
  surface-sheet: "#ffffff"
  surface-sheet-2: "#f6f5f1"
  surface-well: "#eeede8"
  surface-overlay: "#ffffff"
  surface-overlay-2: "#f5f4f0"
  ink: "#1b1a17"
  ink-2: "#3d3b36"
  solid: "#dcd8cf"
  solid-2: "#d1ccc2"
  on-solid: "#1b1a17"
  send: "#efb97a"
  send-2: "#e9ab64"
  on-send: "#331a03"
  send-glow: "#d98a45"
  muted: "#67635b"
  faint: "#8d897f"
  line: "#dbd7cd"
  line-strong: "#c7c2b6"
  thumb: "#c7c2b6"
  thumb-scroll: "#8d897f"
  focus: "#2f6fec"
  focus-soft: "#e8effd"
  on-focus: "#ffffff"
  comment: "#b4570f"
  comment-soft: "#fdf0e1"
  add: "#1a7f37"
  del: "#c2402a"
  ok: "#1a7f37"
  ok-soft: "#e4f4e8"
  warn: "#a35c00"
  warn-soft: "#fff3dc"
  risk: "#b42318"
  risk-soft: "#fdecea"
  sym-fn: "#7347c4"
  sym-type: "#0f7a6b"
  me: "#7347c4"
  team: "#0f7a6b"
  sym-value: "#9a6200"
  dark-surface-paper: "#0b0c0e"
  dark-surface-paper-2: "#181b20"
  dark-surface-sheet: "#15181c"
  dark-surface-sheet-2: "#22262d"
  dark-surface-well: "#0a0b0d"
  dark-surface-overlay: "#22262d"
  dark-ink: "#e8e6e1"
  dark-ink-2: "#c9c6bf"
  dark-solid: "#353a42"
  dark-solid-2: "#414750"
  dark-on-solid: "#e8e6e1"
  dark-send: "#6b4320"
  dark-send-2: "#784b25"
  dark-on-send: "#fdeedd"
  dark-send-glow: "#f0a35e"
  dark-muted: "#a09c93"
  dark-line: "#2f343b"
  dark-line-strong: "#40464f"
  dark-thumb: "#383d45"
  dark-thumb-scroll: "#484b4f"
  dark-focus: "#7aa2ff"
  dark-on-focus: "#0b0c0e"
  dark-comment: "#f0a35e"
  dark-add: "#8fc9a3"
  dark-del: "#eea393"
  dark-risk: "#f58b80"
typography:
  export-display:
    fontFamily: Mona Sans
    fontSize: 48px
    fontWeight: 600
    lineHeight: 1.08
    letterSpacing: -0.01em
  headline-lg:
    fontFamily: Mona Sans
    fontSize: 32px
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: -0.01em
  headline-md:
    fontFamily: Mona Sans
    fontSize: 23px
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: -0.01em
  headline-sm:
    fontFamily: Mona Sans
    fontSize: 19px
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: -0.01em
  lede:
    fontFamily: Inter
    fontSize: 19px
    fontWeight: 400
    lineHeight: 1.5
  body-lg:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.5
  body-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
  body-sm:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.45
  label-lg:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: 600
    lineHeight: 1
  label-md:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: 500
    lineHeight: 1
  label-sm:
    fontFamily: Inter
    fontSize: 11px
    fontWeight: 500
    lineHeight: 1
  count:
    fontFamily: Inter
    fontSize: 10px
    fontWeight: 600
    lineHeight: 1
  code:
    fontFamily: ui-monospace
    fontSize: 12.5px
    fontWeight: 400
    lineHeight: 1.6
  code-sm:
    fontFamily: ui-monospace
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.5
rounded:
  export-card: 16px
  none: 0px
  sm: 4px
  md: 6px
  lg: 10px
  full: 999px
spacing:
  2xs: 2px
  xs: 4px
  sm: 6px
  md: 8px
  lg: 12px
  xl: 16px
  2xl: 24px
  3xl: 32px
  4xl: 48px
  control-sm: 24px
  control: 28px
  control-lg: 32px
  bar: 36px
  band: 38px
  header: 52px
  indent: 14px
  doc-width: 760px
  tour-width: 1600px
  rail-width: 232px
  gen-width: 760px
  gen-row-gap: 28px
  gen-col-gap: 40px
  gen-gap: 12px
  gen-head-gap: 10px
  gen-head-pad: 20px
  gen-avatar: 20px
  gen-mark: 32px
  gen-mark-gap: 12px
  gen-step-gap: 24px
  gen-draft: 21.6px
  assistant-inset: 12px
  assistant-msg-gap: 8px
  assistant-row-gap: 4px
  assistant-gap: 12px
components:
  button:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.md}"
    padding: 12px
    height: 32px
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.surface-paper}"
    rounded: "{rounded.md}"
    height: 32px
  button-primary-hover:
    backgroundColor: "{colors.ink-2}"
  button-send-agent:
    backgroundColor: "{colors.comment}"
    textColor: "#ffffff"
    rounded: "{rounded.md}"
    height: 32px
  icon-button:
    textColor: "{colors.muted}"
    rounded: "{rounded.md}"
    size: 28px
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: 8px
    height: 28px
  segmented-control:
    textColor: "{colors.muted}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
    height: 28px
  toolbar:
    backgroundColor: "{colors.surface-sheet}"
    typography: "{typography.label-lg}"
    padding: 8px
    height: 36px
  file-band:
    backgroundColor: "{colors.surface-sheet-2}"
    height: 38px
  group-label:
    textColor: "{colors.ink-2}"
    typography: "{typography.label-lg}"
  ref-chip:
    backgroundColor: "{colors.surface-sheet-2}"
    textColor: "{colors.ink}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
    height: 22px
  link:
    textColor: "{colors.ink}"
  thread-mark:
    textColor: "{colors.comment}"
    typography: "{typography.count}"
    size: 12px
  thread-mark-large:
    textColor: "{colors.comment}"
    typography: "{typography.label-md}"
    size: 18px
  login-tag:
    textColor: "{colors.ink-2}"
    typography: "{typography.label-sm}"
  unread-tag:
    textColor: "{colors.risk}"
    typography: "{typography.label-sm}"
  floating-layer:
    backgroundColor: "{colors.surface-overlay}"
    rounded: "{rounded.lg}"
  sheet:
    backgroundColor: "{colors.surface-sheet}"
    rounded: "{rounded.lg}"
  status-bar:
    backgroundColor: "{colors.surface-paper}"
    textColor: "{colors.muted}"
    typography: "{typography.label-md}"
    height: 26px
  walkthrough-card:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.surface-paper}"
    rounded: "{rounded.lg}"
  talk-dot:
    textColor: "{colors.comment}"
    size: 7px
---

# Design System: reviewroom

The values are normative in `src/kernel/styles/tokens.css` (`--rr-*`); this file records them and explains how to use
them. If the two disagree, the CSS is right and this file is stale. Most rules here are also enforced by the build
(see Enforcement), so a change that breaks one fails `bun run check`.

## Overview

**Creative North Star: "The Reading Desk."** Sheets on warm paper. The report, the code and the walkthrough are
sheets laid on the desk; Contents, Files and the bars around them sit on the paper itself, as quiet tooling. Reading comes first, and
the interface asks for attention only where the reviewer has to act.

The system is dense and softly rounded: 13px interface text, 28 to 32px controls, 6px corners on controls and 10px on sheets and what floats, hairline borders. It should feel
like a well-made engineering tool (GitHub, Linear), not a consumer app. Colour is scarce and always means something;
nothing is coloured for decoration. Dark mode is near-black with blue-grey surfaces and pastel diff colours, so long
sessions stay calm.

**Key characteristics:**
- One sans for reading and interface (Inter), Mona Sans for headings, the system monospace for code.
- Two planes: paper (the ground and its navigation) and sheets (what is read). A sheet has 10px corners and a hairline
  ring; only floating layers cast real shadows.
- Three corners (`--rr-radius-sm/-md/-lg`, 4/6/10px, and `-full` for pills): marks inside a control, controls, sheets
  and what floats. Lint refuses any other radius.
- No blue on links, chips or highlights. Links use neutral ink and a cue suited to their context.
- Every value from a token, every derived colour from one mix scale, enforced by lint.

## Colors

A warm neutral palette with one conversational colour (orange) and a handful of state colours.

- **Ink** (`primary`, `ink`, `ink-2`): text, headings, links, the primary button's fill. Links are ink, not blue.
- **Pencil** (`secondary`, `muted`, `faint`): metadata, captions, placeholders, idle icons.
- **Margin Orange** (`tertiary`, `comment`): conversation. Thread marks, comment highlights, the Agent send button,
  the feedback count. It marks talk, never navigation.
- **Planes** (`surface-*`), three layers in `tokens.css`: base values, the planes below, and `--rr-panel`/`-2` (the
  current surface a panel sets). `surface-paper` is the ground: the header, the status bar, the gaps between sheets,
  and the workspace panels; `surface-paper-2` for inputs and hovers on paper. `surface-sheet` is used by the
  walkthrough and thread dialogs; `surface-sheet-2` for
  figures, file bands and snippets on a sheet; `surface-well` recessed areas;
  `surface-overlay` menus, dialogs and the palette. The phone keeps its own planes (`tokens.phone.css`).
- **Hairlines** (`line`, `line-strong`, `line-soft`): borders, dividers, guide lines; strong for control outlines and
  active guides; `line-soft` for the 1px edges of panes and bars. It uses `mix-lg` in light mode and 20% more of the
  theme's line colour in dark mode.
  The dock's resize handles extend beyond the visible 1px line so the split stays easy to grab.
- **Solid** (`solid`, `solid-2` its hover, `on-solid` its text): the filled controls, the walkthrough card and the
  Threads pill. In light stone (#dcd8cf) with black text (never light text in light mode), in dark grey (#353a42)
  with light text. Send, the one call to action, is the same shape in **Send** (`send`, `send-2`, `on-send`):
  apricot (#efb97a) with dark text in light, rust (#6b4320) with light text in dark; its count swaps the two. The
  card's accents are `focus` blue, for where the reader is: its play button (`on-focus` icon) and its progress. Don't
  change these shades unasked. The card's corner (`radius-lg`) and its type: labels in the card
  title's (`font-display` 600 `text-md`), notes in its note's (`text-xs`, `on-solid` at half). The send pill glows while
  comments wait (`rr-glow` in `controls.css`; a still ring with reduced motion), using `send-glow` for Claude and `faint` for GitHub.
- **Focus** (`focus`, `focus-soft`, `on-focus` an icon on it): blue, for focus rings, the current position, selection that is not talk, and
  progress (the walkthrough's timeline, a diagram's focused node). Never talk. There is no general accent: what is not
  talk, focus or state is ink and grey. `--rr-accent` exists only for older reports (orange, like
  `comment`); reviewroom's own CSS never reads it.
- **Diff** (`add`, `del`): added and removed code, its washes and changed words.
- **State** (`ok`, `warn`, `risk` with `-soft` fills): approved, caution, failure. `risk` also marks unread replies.
- **Symbol kinds** (`sym-fn`, `sym-type`, `sym-value`): the kind badge on links that name a function, type or value.
- **Who review is asked of** (`me`, `team`): the hub's Open PRs tab, on the chips saying why a PR is listed (asked of me
  directly, or of one of my teams) and on the teams in the PR snapshot's reviews. Their fills are the colour faded
  (`--rr-mix-sm`), not tokens of their own.

**Derived colours.** Every colour the CSS derives from a token goes through one mix scale, so a wash, tint or rule has
the same strength everywhere: `--rr-mix-xs` 6% (row washes, selections), `-sm` 12% (tints, badges, shadows, hover of
something tinted), `-md` 24% (rules or borders from a colour), `-lg` 48% (done marks, underlines meant to read). Fade
with `color-mix(in srgb, var(--rr-x) var(--rr-mix-sm), transparent)`; move one colour toward another with
`color-mix(in srgb, var(--rr-x), var(--rr-y) var(--rr-mix-sm))`. `--rr-hover` and `--rr-active` are ink at `xs` and
`sm`, translucent so they read on every surface.

**Code colours.** The syntax themes (`pierre-light`, `pierre-dark`) sit close to the paper, so every token colour is
pushed `--rr-code-contrast` (0.3) of the way from the surface: darker in light, lighter in dark, hue and chroma kept.
Selected lines use a neutral grey band, not a third diff colour.

### Named rules
**The Meaning Rule.** Orange is talk (and Claude at work), blue is focus and progress, green and red are the
diff or state. Nothing is coloured for decoration.

**The Quiet Chrome Rule.** Chrome draws only what you need to find your place. Five parts:
1. Space sets groups and sections apart; no rule runs between them (Contents' groups, a toolbar's sets, headings).
2. Pane edges, split dividers, and bar edges (including tab strips and title bars) share a 1px `line-soft` hairline.
   A panel's toolbar (the code panel's) draws none.
3. A selected row anywhere (Files, Contents, the Threads list, the hub's rail and tabs) is the `active` fill alone: no
   ring, no card, no bold.
4. Guide lines show only where the reader is: Contents draws its guide on the section being read, Files none (the indent alone).
   A call stack's elbows are its shape, so they stay, in `line`, and firm up to `line-strong` while the reader is in it;
   its root frame is the `active` fill, like a selected row.
5. Scrollbars sit in a 6px lane with no track: the thumb 2px and almost gone at rest (`thumb` at `mix-md`), 4px and
   `thumb` in the panel that holds focus (or a dialog), 5px and `thumb-scroll` while it scrolls (`controls.css`;
   `kernel/scrollbars.ts` marks the scroller). `thumb` is `line-strong` in light, halfway to `line` in dark;
   `thumb-scroll` is `faint` in light, `thumb` a step toward `faint` in dark. Only
   `scrollbar-width: none` may be set elsewhere; the code's own horizontal bars (Pierre's) take the same thumb.
`scripts/quiet-chrome.ts` (in `bun run lint`) checks parts 2, 3 and 5 on the desktop's CSS; the phone keeps its own
(`docs/design/phone.md`).

**The Ink Link Rule.** Prose links use medium-weight ink and a soft neutral fill that follows wrapped lines.
Linked diagram nodes carry a small circular arrow badge tucked into the upper-right corner.

## Typography

**Text:** Inter, for both the report's prose and the interface.
**Headings:** Mona Sans (GitHub's face), 600, slightly tightened; no rules under them: space sets sections apart.
**Code:** the system monospace (SF Mono on a Mac), for code, paths, ids and identifiers.

A reader can switch to the classic set (Typography: classic serif): Source Serif 4 for the report, Inter for the
interface, JetBrains Mono for code. Inter, Mona Sans and the classic faces are bundled; nothing loads
from the network.

### Hierarchy
- **Headline** (Mona Sans 600): h1 32px, h2 23px, h3 19px. The walkthrough's chapter title is an h2 (desktop; the phone keeps its own).
- **Lede** (19px, `ink-2`): a report's opening paragraph.
- **Body** (16px / 1.5): the report. **Comments** 14px. **Interface** 13px: controls, rows, lists.
- **Label** (12px): tabs, group headings and toolbar titles at 600, in sentence case. Segments and chips at 500.
- **Small** (11px): metadata, a GitHub thread's `@login` (mono, semibold, no fill), the unread tag (dark red, semibold).
- **Count** (10px, 600): numbers inside a fixed box.
- **Code** 12.5px in the code panel, 12px in snippets.

### Named rules
**The Sentence Case Rule.** Labels and group headings are sentence case at 600 in `ink-2`. No tracked capitals in the
desktop interface.

**The Type Scale Rule.** Every font size is a `--rr-text-*` step (10, 11, 12, 13, 14, 16, 19, 23, 32px) or relative
to its context (em, %). Weights are 400, 500 and 600.

## Layout

A 52px header on the paper over the dock's sheets. The All reviews link pairs the mark with its visible label, then space
separates it from the change's number and title. The repository, branch and author with their avatar (or the GitHub
mark) sit under the title. Search review (⌘P) sits in its own grid column, up to 280px wide and centred in the window
when the right-hand controls fit. Long titles and metadata shorten within the identity column. Review mode
(Agent / Team / All), GitHub and Claude appear when available, followed by Comment on…, Layout and Theme. The right-hand
labels give way to icons at 1200px when review mode is present, and at 960px for every review. Search shows its icon
and shortcut at 960px, then just its icon at 720px. All reviews keeps its label. Header buttons are quiet,
28px high and `text-sm`. Send is a pill, bottom right. The walkthrough plays from its card in Contents (and the palette),
not from the header. Under the
dock, a 26px **status bar** (`status-h`, `statusbar.desktop.ts`) on the paper, `muted` small text: the connection
(Live · saved, Disconnected or Not saved yet, with a dot in `ok` or `warn`), approval, generation (its indicator, or
Generate when artifacts are unfinished), the file count
and diffstat, the branch (mono); at the right the round ("n replies queued" with a `comment` dot, or "Round N sent ·
Claude answering") and "n / N files viewed". Nothing in it is the only way to do something; the
phone keeps these facts in its own bar. The repository, author, branches, merge base and worktree are available in a
popover from the title, each row copying its value (and a PR opens on GitHub). Every bar of tools (the dock's tab bars, the code panel's toolbar, a
floating window's title bar) is 36px with 8px padding at its ends and 6px between controls. A file's band, its status,
path, size and Viewed above its code, is 38px and is the same component in the code panel and the report. In the code
panel it is a small toolbar: a bar inset 4px by 8px, `radius-lg`, a hairline ring, on the code's own surface, with no
hairlines between files. The expanded diff uses the same 8px side inset and `radius-lg` corners, including where inline
threads interrupt the diff. The band’s fold chevron
lines up with the diff’s expand chevrons. The phone keeps its full-width band and diff.

Docked panes meet at a single straight 1px `line-soft` divider, with matching rules under the tab bars. Panels pick
their secondary surface by kind (`data-rr-kind`). The report, diagram canvases, code, and sidebar share
`surface-paper` in both themes. The panel mapping lives in one place
(`review/styles/panel-surfaces.css`): it sets `--rr-panel` and `--rr-panel-2` on both the panel and its dock group.
A floating window is a rounded frame with the sheet square inside it. A component paints `--rr-panel` and `--rr-panel-2`, which the panel holding it
sets, so it fits any panel. The report column is capped at 760px, and the thread rail beside it is 232px.

Spacing is a fixed scale: 2px steps up to 12 for dense controls (2, 4, 6, 8, 10, 12), then 16, 24, 32, 48 for layout.
Trees indent 14px per level.

**The walkthrough** is a two-column player on one sheet, inset 12px over the review with the sheet's corners:
narration and code both on `surface-sheet` (no well, card
edges or band fill), the code full height under one white file band (path, Diff/Before/After, size, Auto/Split/Unified and Viewed).
Each chapter takes
a shape from its longest slide (`src/slides/fit.ts`), so its text keeps one size: short slides with no intro
read at the lede size (`text-xl`) beside a 28% narration, long ones (over 150 words) get 50%,
the rest 36%. Each slide's text sits centred on the code pane (`player.ts`), lifted a little over its prerequisites and
covered; under an intro it stays at the top. Narrow code widens it, up to half: the code keeps only the room the chapter's longest changed line needs
(`codeWidth`, never less than the file band). A dragged width wins. The chapter title wraps under its arrows and
position. Long titles use the 19px headline and wrap in balanced lines. Ref chips wrap and the bottom bar is ticks only. Slides with `covered` or `prerequisites` show them as two quiet sections under the prose ("Also in the walkthrough", then "Clarify"), using Margin Orange (`--rr-comment`) only for a queued agent action and fading row actions in on hover without shifting layout; crowded desktop slides fold them behind toggles in the actions row, while the phone shows them open.
The player stops growing at `tour-width` and sits centred,
so a wide screen keeps a laptop's proportions. The code is centred, whatever the narration does (`placement.ts`): the
slide's change (its lines and the change blocks they touch, or its lines alone when that is taller than the pane) sits
in the middle of the pane, near a file's ends too (blank room above its first line or below its last). The boundary
between the two sides drags; only the pointer says so (no line, no colour). One file
is shown whole, nothing folded, and so are up to three stacked ones, sharing the pane by their slide's lines; more than
three fold to their hunks and share it by the height of what each shows (never less than its slide's lines). Each is
centred and scrolls on its own; the line between two drags like the boundary (held while the slides show the same
files). Each demo slide is one of these cases, named and
checked in `testing/slides/layout.test.ts`.

Its diff is quiet (`diffs.css`, scoped to `.rr-tour`; the rest of the review keeps its look): no hairline beside the line
numbers, no change bars or selection band; its red, green and changed words (knocked out in the paper colour in light)
are the review's own, unchanged. Focus is two things only: the slide's lines get a rule at their numbers (in ink, semibold;
a split view's left column), and the file's changes outside the slide's change blocks fade. Split or unified, and wrap, are chosen per slide and file from
the change blocks the slide touches, whole (`fitDiff`), unless the reader picks Split or Unified in the file band's
Auto / Split / Unified switch (the `tourView` pref, Auto by default): split when they remove 5 lines or more, or more than
they add (a one-for-one change stays unified); wrap a compact change (5 changed lines or fewer) whose lines overflow a column, else clip and scroll sideways.
The desktop review player has a full-width toolbar above both columns, with Close at the right.
When a link, chip or file view changes what the slide shows, Reset code appears beside Close. It restores the slide's
refs, views and centred highlights. On a phone it sits alongside the file tabs.

**The portable walkthrough deck** places the shared player inside a paper card with a persistent toolbar and progress
footer. Cover, chapter dividers and the end page use balanced Mona Sans titles. Titles start at 48px (32px on phones)
and step down through the headline sizes at 55 and 85 characters. Wide title columns use 32px for long titles.
Dividers centre the chapter number and title in one column. The toolbar's Skip chapter intro toggle keeps the cover,
slides and end in the page sequence. Reset code appears in the same toolbar group, before the theme toggle,
with an undo icon at phone widths.
The 16px `--rr-export-radius` and modal shadow frame the floating card on desktop. The stage is the export's exception
to the Meaning Rule: a fixed dot grid and two washes of the orange accent sit behind the opaque card. Gaps tighten
on laptops. At phone widths the stage is plain, the card fills it, the presentation pages stack, and the navigation
buttons keep 48px targets. The deck reuses the player’s code, narration and fit rules.

The backdrop drifts with `--rr-export-drift-motion` (48s per leg). Page changes lift the card by 4px and settle with
`--rr-export-card-motion` (280ms) and `--rr-export-settle-ease` (`cubic-bezier(0.2, 0.75, 0.25, 1)`).
`--rr-export-fade-motion` (180ms) times the solo page entrance and the player's narration crossfade in the deck.
Reduced motion leaves the stage still and swaps pages immediately.

**Generation loading** (`src/review/generation.ts`, `generation.css`; its measures are the `--rr-gen-*` tokens, its own group in `tokens.css`, from which it derives the transcript's height) is a quiet full-page surface over the review, on desktop and phone, on `surface-paper` (the workspace's ground) with one accent, Margin Orange (`comment`); everything else is ink and grey, and nothing on it is red. Centred across and pinned from the top: Claude's sheet keeps a fixed size and the steps grow downwards, so nothing moves as the work goes on. The head runs across on a hairline: the repository, PR number and branches (`mono` `text-sm` `muted`), the PR's title (`text-2xl` display 600), then the author with GitHub's avatar (their initials in an `ink-2` tile without one) and when they opened it, the size (`+412 −88`, `mono`, in `add` and `del`) and the file count, `·` (`faint`) between them. No clock: it says what is happening, never how long it has taken. Under the head, the **generation steps** (no visible label: "Writing the review" is for screen readers), and beside them Claude's sheet (a sheet laid on the paper, as the dock's panels are: `radius-lg`, `sheet-shadow`, a `.rr-titlebar` with Clawd, "Claude", the busy dots and Stop, then the transcript) with the actions in one row under it (under the steps where there is no sheet): Continue to the review (primary), Peek at the walkthrough once slides exist; after a stop, Retry and the walkthrough so far. It closes when the walkthrough passes (the player opens). Closed, the header's indicator (Clawd and the busy dots, still and without dots once stopped) shows generation running and opens the screen again.

- **Generation steps** (`generationSteps()` in `src/review/generation.machine.ts` derives them from the progress): Reading the diff (until the agent records that it has read it, or the walkthrough's first save), Writing the walkthrough (until a draft passes), Walkthrough ready, Writing the report. Each step is a square marker `control-lg` high (1.5px `line-strong` border, its number in `mono` 600 `muted`) joined to the next by a 2px `line` rule (`ink` once done) and a `text-lg` 600 title, `space-24` apart: the screen's subject, larger than the transcript beside it. No detail line under it; the detail is the step's tooltip. Done: an `ink` box with a check. Current: a dashed `comment` outline that marches, a `comment` square at its centre (steady under reduced motion). Stopped: an `ink-2` border and "!". Upcoming: `ink-2` title (500). Under Writing the walkthrough, the last two saves as `mono` `text-sm` rows, one line each (cut with an ellipsis, never wrapped) ("Draft 2 · 7 slides in 4 chapters · checking"; "passes" on the last), earlier ones folded into a count; the current row `comment` with a square, the rest `muted`. Steps never move backwards.
- **Claude's sheet**: with the built-in assistant (and only on this machine's own URL, never through the hub) the steps and Claude's sheet sit side by side in two equal columns 40px apart, in one 760px block centred on the stage (rows 28px apart). One measure ties them: the four steps with their most draft rows (4 markers + 3 × 24px + three draft rows) is the sheet's fixed height, title bar included, so the steps never outgrow it; they start half their drafts' room lower than the sheet's top, so the four sit centred against it and, with every draft row, reach at most its foot. With the actions' row always reserved, nothing in the centred block moves as the work goes on. The sheet is the dock's: `surface-sheet`, `radius-lg`, `sheet-shadow`, and a `.rr-titlebar` head with Clawd, "Claude" and, while it works, Clawd's bob and the busy dots (the screen's one busy signal), Stop (a small ghost button) at the bar's end. Under the bar, the page's one conversation with the assistant, read-only (no composer, no approvals), scrolling inside and always following its newest line: **the assistant's transcript**, below. The actions follow 12px under the sheet, sharing the column's width, so the column ends square. Below 840px it goes under the steps. Your own agent gets a `muted` note instead.

**The assistant** (`src/assistant/`) is something to watch, not a console: the same transcript on the loading screen and in its panel, from one set of measures (the `--rr-assistant-*` tokens), and calm. In the panel it is edgeless on the panel's sheet; read-only on the loading screen it is a sheet of its own with a title bar (Generation loading), its height fixed. Built-in Codex reviews use the monochrome Codex mark in the header, panel tab, generation and thread UI, black on light and white on dark. The model menu shows the active agent’s available models and the effort picker follows the selected model. Both use shared action menus. Claude lists the latest models first, with older versions in a second menu for each family. The Claude identity is Margin Orange and Clawd: Clawd on the header's "Claude" button and the loading screen's head, a robot (`bot`) on the panel's tab, Send (`rr-btn--agent`). **The busy signal** (`.rr-dots`, `.rr-clawd.is-working`, `controls.css`): Clawd bobs and three `comment` squares cycle; it replaces every "Working…". **The transcript**: what Claude says in `text-md` prose; each tool call a quiet row on the sheet's second step (`panel-2`, `radius-md`, no border, as the chrome has none): its verb (500), its target (`mono`, `ink-2`, cut with an ellipsis: "Read  cli/lib/upload.ts", "Ran  bun test") and a `faint` `text-xs` state word (done, failed, denied; running and needs approval in `comment`). A failed call looks like any other and an error is a `muted` line: nothing red. Scrolled, what went past fades out at the top. What you sent sits on the right, as in a chat, on the well (`surface-well`, `radius`), its first lines only when long (fading out) with Show more / Show less (`muted`, never the accent). The generate prompt is instructions, not a question: one folded line, "Generate review artifacts", across the transcript on the well, opened on request. In the panel the transcript is edgeless on the panel's surface, the shared composer under it, and at the foot, beside Send, the model and its state; the busy dots run at the transcript's foot. The panel follows the transcript while you are at its foot, and stays put once you scroll up.

**The walkthrough card** tops Contents on the desktop (`src/slides/card.ts`): a `solid` card with `on-solid` text, the one
filled block in the sidebar. Start shows how many chapters are ready and Resume shows how many are left. Both show the
chapter title, a smaller label from the slide's prose, and a progress segment per chapter. The compact Finished state
shows a full track and a Restart button. Once Contents scrolls well in, the card narrows to its status and action and
opens out again at the top. The player's current slide is a taller tick, with no ring.

**Windows open toward what opened them.** The walkthrough player opens from its card at the top left. The Threads
window opens from its pill at the bottom right or from the individual thread's control. Both zoom in from 94%,
drifting from the opener with a fade (220ms, ease-out); Esc, × or the
backdrop zooms them back out that way (160ms). Never a stretch from the opener's box (`src/kernel/morph.ts`). Reduced
motion: the fade alone.

**Side lists fade at their edges** while there is more past them, 16px at the top and 32px at the foot, instead of
cutting a line in half (`src/kernel/scroll-edges.ts`).

**Files** names files in the interface face with the extension `faint`; folders a step smaller (`text-xs`, 500,
`muted`), a collapsed parent `faint`. A row ends with its counts (`+a −d`, `text-xs`, `faint`), a `ok` tick once
viewed. The selected row is the `active` fill (the Quiet Chrome Rule).

**The talk dot** (`threadDot()`, `.rr-talk-dot`) is the only thread mark in Contents and Files: a 7px ring in
`comment`, filled when a reply is unread. No counts, no agent icons.

**Diagrams** (Pele, `kernel/styles/prose.css` and `diagrams.css`) are drawn as Sheets: each node a small sheet (`surface-sheet`,
`--rr-radius-lg`, a soft two-layer shadow), edges `muted`. A diagram is edgeless everywhere (report, walkthrough,
snapshot cover): no well or fill of its own, it sits on the surface that holds it. In the delta preset, added is `add` on
`ok-soft`, changed is neutral (`ink-2` on `surface-sheet-2`), removed is dashed `del` on `risk-soft`; the baseline preset
is dashed and faint. The other presets (soft, square, warm, blueprint, raised, signal) differ in form only: corners,
stroke weight, dashes and shadows over neutral surfaces and ink or `muted` edges, never a state, talk or focus colour.
The canvas has no frame. Diagrams in the review, desktop walkthrough and Hub show their controls at the top right on hover or keyboard focus, and keep
them visible on touch. The source button opens the Mermaid text. Expand opens the diagram at its natural size, fits
it to the viewport when needed, and supports zoom. The walkthrough's focused node is outlined in `focus`.
The `rr-diagram-*` names are the agents': restyle them, never rename them. Optional semantic node roles (`external`,
`store`, `contract`, `layer`, `risk`) use the existing semantic tokens; an opening snapshot cover omits chapter chrome
and opens with an unfilled progress bar and a `Start` button.

**A thread on a report block** is marked by its chip in the thread rail. Quoted text keeps its highlight. Hovering over
the chip shows its preview without changing the report.

**Rounds stay out of the way.** A section added in a later round shows nothing until hovered: then its heading, and its
row in Contents, say "added in round N" in `faint` italics on the right. Thread views draw no round dividers or round tags.

**Contents** follows the reader: the section and headings above the one being read are bold; that one is
highlighted (an `active` fill: no ring, no bold), and only its guide lines show (no guides at rest). Each group's heading is one button, a chevron before its name, with no
hover fill: it folds the current document and opens another. Its entries sit in, under the heading's text.

## Elevation & Depth

Flat at rest. Depth comes from two planes: the paper, and the sheets on it, each set apart by a hairline ring
(`--rr-sheet-shadow`, a 1px `line-soft` ring in both themes). Real shadows appear
only on layers that float above the page.

- **Small** (`--rr-shadow-sm`): a slight lift for cards inside a panel, the block handle.
- **Floating** (`--rr-shadow`): menus, hover cards, tooltips.
- **Modal** (`--rr-shadow-lg`) over a `--rr-scrim` backdrop: dialogs, the palette, the walkthrough player.

The Threads window keeps the dock's tab indicator, paper surface and single pane dividers inside its rounded outer frame; its composer is a sheet (`surface-sheet`) on that paper, as in the single-thread dialog. Existing threads and the new-comment dialog show their anchor preview on the conversation surface. Code anchors
in changed files show a single unified excerpt from the same diff as the Code pane, with the referenced lines marked in the gutter.
The gutter's add-thread plus uses a `comment` glyph on a transparent background, with a `focus` outline on keyboard focus.

### Named rules
**The Float-Only Shadow Rule.** If it doesn't float, it has no shadow beyond the sheet's ring.

## Shapes

Sheets and floating layers take 10px corners (`--rr-radius-lg`): the dock's groups, the walkthrough player, its card, inline thread cards, diagram nodes, menus, dialogs, the
palette, popovers and floating windows. Controls, chips, rows and blocks inside a sheet take 6px (`--rr-radius-md`);
marks inside a control (a segment, a key cap, a tick) 4px (`--rr-radius-sm`); a pill `--rr-radius-full`. 1px hairlines
define controls and separate rows. The phone takes Material 3 Expressive shapes on the same palette (Phone, below).

## Components

### Buttons
- **Glyphs:** Use the locally bundled Tabler Icons through the shared icon adapter. Outline glyphs use Tabler's
  24-unit grid and 2-unit stroke, inherit the control's colour, and scale to its requested icon size.
- **Default:** 32px, 12px side padding, strong hairline border, current-surface fill, 500 weight. Hover: the
  translucent hover fill. Disabled: 50% opacity.
- **Primary:** ink fill with paper-coloured text; hover lightens to `ink-2`.
- **Ghost:** no border or fill until hover. **Small:** 24px.
- **Icon button:** 28px square (24px in a bar), muted icon, hover fill; pressed uses the active fill. Labelled toolbar
  actions use the same muted treatment and size to their labels.
- **Send:** one button wherever a comment can go. Agent is a flat `comment` fill; PR is a plain button. When the review
  mode leaves one out it stays visible at 45% opacity, its tooltip saying why.

### Toolbars, tabs and title bars
36px on the paper above its sheet. Tabs lead with their panel's icon; the active tab is 600, others 500; the close cross is
small and shows on hover or on the focused panel. Files carries its progress in its tab ("Files 0/5").

### Segmented controls and inputs
Segments are borderless, like the rest of the chrome: they sit on their bar and the selected one takes the active fill
(the phone's drawer keeps its framed pill). A bar's menu button ("All lines ⌄") is borderless too, filled on hover. Inputs are 28px with a
hairline border; a filter or search field in a bar (`rr-input--quiet`) drops the border for a shade off its surface;
focus adds the blue ring.

### Links and reference chips
- **Prose link:** ink, medium weight, `surface-well` fill, `radius-sm` corners, and `solid` fill on hover or keyboard focus.
- **Symbol link:** mono, with a one-letter kind badge in its symbol-kind colour (ƒ function, S struct, T type, v value).
- **Ref chip:** 22px, `surface-sheet-2` fill, ink text, hairline border that darkens on hover; mono when it names code.

### Thread marks
The agent's sprite (or GitHub's mark, or the starter's avatar) and the message count, with no fill. 12px in side panels,
18px with larger numbers in the report, the walkthrough and the code. Orange for the agent, `ink-2` for
GitHub, grey once resolved.

### The agent
One name and one mark wherever the agent speaks or works (thread messages, the header, the palette, generation, thread
marks), from `src/kernel/agent.ts`: Claude and its sprite. Never a generic "Agent" or "AI" label.

### Threads
One place for threads on the desktop: the Threads window, opened from its pill.
- **Pill:** bottom right, floating over the panels, `solid`, 32px. Idle: "Threads" and
  its open count. While the agent works on your feedback: its mark, animated, and "answering". When a round the agent
  answered is in: "Round N recap" and how many it answered, until that recap is opened.
  Both pills slide together to clear the assistant panel when it occupies their corner. If they cannot fit beside it,
  they dock at the top of the panel, away from its composer.
- **Send:** on the right of Threads, in one row with it. "Send to Claude" shows the agent's mark, the queued comment count
  and the warm, glowing Send fill. "Submit to GitHub" shows the GitHub mark, the draft count, the neutral `solid` fill and a gray glow.
  Each opens its queue in Threads. With both pending, one neutral pill shows “Send” and the two destination marks, separated by a slash.
  When one queue clears, the pill names the remaining destination. Approve the round separately from the rounds menu.
  A queued message carries a `queued` tag (`comment-soft`).
- **Window:** the list on paper (420px; 320px on a laptop) beside the thread on its sheet. Text tabs (Round N while it
  has threads, Open, Resolved), the active one underlined in ink. The top bar and list share the paper, around the
  rounded conversation sheet with the workspace's sheet gap. Round N groups Answered (with Resolve all) and Needs
  you; Open and Resolved group by where (Code, Report, Walkthrough, PR). One Filter menu (Where, Started by), search
  behind an icon. Pending queues add destination tabs that show only queued threads. The first row opens the review
  or round summary. The right pane gives the count and destination, uses the shared Markdown composer for the optional
  summary, and groups the editor and counted submit action at the foot. GitHub keeps Comment, Approve and Request changes together,
  with Comment selected at first. Selecting a thread returns to its usual conversation and composer.
- **List row:** an unread dot (filled in `comment` when the agent answered this round), where it is as a jump link (mono
  for code, ↗ on hover), the question, then the latest reply under a small elbow: the agent by its mark alone (anyone else by name),
  its first 50 characters on up to two lines. The selected row is the `active` fill (the Quiet Chrome Rule).
- **Thread:** a bar with the jump link, GitHub and the ‹ n / N › pager; the opening question as the title; what
  it is on as a clickable block that jumps there; the messages; the reply box with ✓ Resolve beside Reply. It scrolls as a whole.
- **One thread** (opened from anywhere on the page): the same thread alone, 720px and centred, with "All threads" to
  widen it into the window with that thread selected.
- **In the code:** one row under its lines: the dot, the latest message (the agent by its mark alone), Open and ✓.

### Link previews
Hovering a link for 400ms opens its preview; it closes 200ms after the pointer leaves the link and the card, and at
once on any scroll. A scroll moving content under a still pointer doesn't count as hovering.

### Report block actions
Either margin, or a 500ms block dwell, reveals Comment and Copy reference through a `comment`-coloured plus.
The right shares the
thread rail and yields to its markers. Right-click offers Comment and Copy reference, preserving native menus.
Saved quotes stay highlighted; selecting text offers Comment. Only Pick/Alt outlines whole blocks; menus use a bracket.
Pick and Alt share one targeting state; headers and tools reflect it. Composing, opening a thread or changing rounds exits picking.

### Floating layers
Action menus use UI SDK in the browser and AppKit in the macOS app. Reviewroom opens them at an action button or at
the pointer on a Reviewroom context target. Selection tools and the emoji picker use web popovers to keep their controls interactive.

Web menus, the palette and dialogs: `surface-overlay`, hairline border, `--rr-radius-lg`, a shadow from the vocabulary above,
entering with a short fade (0.12 to 0.14s ease-out). Every dialog is one frame (`modalFrame()`, `kernel/dialog.ts`):
a title bar (`.rr-titlebar`, drawn as a tab bar, as a thread's header is), a body, a footer of actions.

**Threads are one kind of thing.** An agent thread and a GitHub thread look and act alike: the same list row, message,
author mark (`authorMark()`: the agent's mark, a GitHub avatar or an initial), actions and filter (`threads/filter.ts`).
What differs is decided once, in `kernel/state/threads.shared.ts`: who may reply, resolve, edit or delete (GitHub's
permissions for its own), the composer's words, and "a reply since this round began" (the agent's this round, or a
colleague's on GitHub), which every new-reply mark reads.

**Sending** follows the pending queues (`threads/controls.ts`). The desktop and phone offer both marks while both queues are pending.
On narrow phones the combined control gets its own row to keep both targets touch-sized.
The palette prefers the current review mode when both are available. Each destination opens a preview, in the Threads window
or a modal on the phone. The final action sends the round, copies a static round, or publishes the GitHub review.
Comment targets
say where a comment goes: For Claude, On the PR.
Action popups use the shared menu surface: hover fills sit over an opaque background, and clear labels need no repeated tooltip.

### The hub's boards
Open PRs and Active reviews are one layout on `surface-paper`: the rail, then the board, then (Open PRs) the PR snapshot.
Repos & teams gives identity and teams 26em on the left (20em below 1280px). Track repos fills the remaining width.
Below 1080px the board fills the screen with identity under it. The Track form and filter use `control-lg` and grow
with the board. Repository names get the largest share of extra space. PR counts and push times sit centred in
their columns, and the last column stays just wide enough for Untrack.
Column widths depend on available space, never on incoming data. Cards keep their order (by name), and the snapshot
keeps the PR it shows.
- **Lenses** (`lenses()`, `src/hub/views/list.ts`): a count (display face, `text-xl`, `faint` at zero) over a one-line
  caption (`text-xs`, `muted`). No second line: what a lens counts is in its title. The one picked is the `active` fill;
  picking it again goes back to the whole list.
- **Cards** (`cardList()`): one sheet card per group (`surface-sheet`, `radius-lg`, `sheet-shadow`) under one head row,
  every row on one column template (`--_cols`, per board, in `em`), so the columns line up from card to card. A card
  fits its rows; a card alone stops at 70% of the board. Cards that don't all fit share the board, the longest giving
  most, down to 4½ rows each; past that the board scrolls. A card scrolls inside under a shade at its foot, shown only
  while rows are hidden below. With no groups, one card fits its rows up to the board's height. A click anywhere on a
  row that isn't one of its controls picks it.
- **Marks, not words**: an author is their GitHub avatar (the login in its title); CI is a tick, a cross or a `warn` dot;
  approvals are a ringed tick and a count (a ringed bar in `risk` once changes are requested); time is `5m`, `3h`, `2d`.
- **A review's phase** (`phaseBadge()`, `phaseOf()` in `src/hub/reviews.model.ts`), the same on both boards and in the
  snapshot: Ready (the rr mark), Round N (the rr mark), Round N with Claude's spinner (`comment`) while it is written,
  Stopped (the mark in `faint`). A row leads with one action (Review, Open or Resume); the rest is in its ⋯ menu,
  where what stops or removes is `risk`.
- **The PR snapshot** (`src/hub/views/snapshot.ts`): a sheet beside the board (539px, 288px below 1440px; its left edge drags it
  from 260px to half the body, kept per device, a double-click resets it; it lays over the board below 1280px, once a PR
  is picked): the one action that fits its state, then Author, Reviews (one line per team reviewed for, or per
  person: approved, changes requested, still asked), CI, Branch, reviewroom, and the description.

## Phone

The phone is its own presentation of the same features (`src/kernel/phone.ts`, `*.phone.ts`, `*.phone.css`), designed in
`docs/design/phone.md`: Material 3 Expressive shapes (`--rr-shape-*`, 4 to 28px and full), springs sampled as
`linear()` easings, touch sizes, and its own dark paper, on this palette. Core CSS never styles the phone; the phone's
CSS loads last and overrides.

The phone keeps this system's scales (type steps, spacing, mixes, weights 400/500/600) and takes Material 3's size for
each role, snapped to a step. It names no roles of its own: its CSS uses the steps directly.

| Role | Desktop | Phone (M3) | On the phone |
|---|---|---|---|
| Headline | 32 / 23 / 19 | 32 / 23 / 19 | report headings |
| Title | 16 | 16 (title-medium) | app bar, drawer, sheet headers |
| Body | 16 / 14 / 13 | 16 / 14 / 13 | reading and slide text / rows / interface |
| Label large | 12 | 14 (label-large) | chips, primary tabs, the code sheet's title |
| Label | 12 / 11 | 12 / 11 | navigation bar labels / group headings |
| Count | 10 | 10 | badges |

Touch targets are `--rr-touch` (48px); it is the one size token the phone adds.

**The One Layer Rule.** A token that points at another token exists only when it switches value in one place (theme,
typeface, panel, form) or is a public contract (`--rr-text-prose`). Otherwise use the step itself. A phone rule that
re-styles a core selector is a layer too: keep it only where the phone genuinely differs.

## Enforcement

`bun run check` holds most of this file:
- **stylelint** (`stylelint.config.js`): sizes, spacing, weights, letter-spacing and colours only from tokens, on the phone too; no hex
  or `rgb()` outside `tokens.css`; no literal percentage in `color-mix()`; correctness rules (duplicate selectors and
  properties, unknown properties and units); no phone selectors in core CSS.
- **`scripts/css-usage.ts`**: an `rr-` class nothing writes, a `--rr-*` token set outside `tokens.css` (but the
  `--rr-panel` pair), a variable read but never set or set but never read.
- **Layout cases** (`testing/slides/layout.test.ts`): every demo slide is a named case (view, wrap, whole or folded,
  where it sits), checked in a browser.
- **Snapshots** for refactors meant to change nothing: `bun scripts/snapshot.ts` diffs computed styles on a phone and a
  computer, light and dark.

Token layers: (1) `tokens.css`, the scales and palette, the only place `--rr-*` are set; (2) `--rr-panel` and
`--rr-panel-2`, the current surface a panel sets; (3) bridges, a library's own variables (`--pele-*` diagrams,
`--diffs-*` code, `--dv-*` the dock) set from `--rr-*` in that library's CSS. A component's private variable is
`--_name`.

## Do's and Don'ts

### Do
- Do take every colour, size, space, weight and radius from a `--rr-*` token, and derive colours with a
  `--rr-mix-*` step.
- Do keep new surfaces dense: 13px interface text, 28 to 32px controls, the three corners.
- Do put code, paths and ids in mono, and group headings in sentence case at 600.
- Do separate planes by surface tone; give shadows only to what floats.
- Do reuse the shared components: the file band, the thread mark, the send button, the 36px bar.
- Do check light and dark, at wide and laptop widths, and the phone when shared CSS changes.
- Do use up to three words for routine tooltips, with no key hints: there are no shortcuts (only ⌘K / ⌘P, Esc, and the
  keys a control needs, such as arrows in a list). Use more words for warning details,
  unavailable actions, or consequences the label cannot convey. A tooltip can also reveal a full path or clipped title.

### Don't
- Don't colour links, chips or highlights blue, or use any colour for decoration.
- Don't use tracked capitals for labels, or a filled pill where plain text will do.
- Don't add shadows, gradients or large radii to static surfaces.
- Don't set a `--rr-*` token outside `tokens.css`, or write a literal percentage in `color-mix()`.
- Don't load fonts from the network.
- Don't show raw `rr:` strings, ids or CSS paths as visible text; label them.
- Don't let the report's agent content be rewritten: layer on it with data attributes and overlays.
