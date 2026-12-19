# Phone design: Material 3 Expressive on the Reading Desk

The phone shell (`src/phone.ts` its presentation, `src/kernel/phone.ts`, `src/kernel/styles/phone.css`; each feature's phone rules in its own
`*.phone.css`, the walkthrough's player in `src/slides/player.phone.ts`) follows Material 3 Expressive (M3E) for shape,
touch, and motion, and keeps reviewroom's own colour, type, and restraint (`DESIGN.md`). Everything here is
scoped to `.is-phone` (the root), `.rr-phone` (the shell) and `:root:has(.is-phone)`
(dialogs, outside the root), the walkthrough's player to its own `data-form="phone"`.
Shared shape, motion and phone bar tokens live in `src/kernel/styles/tokens.phone.css`, loaded after the base tokens
and before component rules.

## The deal between the two systems

| From M3 Expressive                                  | From reviewroom (`DESIGN.md`)                                 |
| --------------------------------------------------- | ------------------------------------------------------------- |
| Shape scale, rounded touch surfaces, pill indicators | Colours: `--rr-*` tokens only, light and dark                 |
| Flexible navigation bar, primary tabs, sheets        | The Meaning Rule: orange = talk, blue = focus and progress    |
| Search view, floating toolbar, modal drawer          | Type: Inter, Mona Sans headings, the system mono for code     |
| Spring motion, 48px touch targets                    | Flat at rest; shadow only on things that float                |

**Minimal means:** one accent, no FAB, no gradients, no dynamic colour, no shape morphing for decoration. Expressive
moments are limited to three: the nav indicator, the code sheet, and the walkthrough's toolbar.

## Colour roles (M3 role → token)

| M3 role                         | Light / dark token                 | Used for                                      |
| ------------------------------- | ---------------------------------- | --------------------------------------------- |
| surface-container (bars)        | `--rr-surface-paper`                          | top app bar, navigation bar                   |
| surface (content)               | `--rr-surface-paper`               | review workspace pages, as on desktop         |
| surface-container-high          | `--rr-surface-overlay`             | sheets, drawer, search view, menus            |
| secondary-container (indicator) | `--rr-comment-soft`                | nav indicator, selected row, active chip      |
| on-secondary-container          | `--rr-comment`                     | icon and label on the indicator               |
| primary (filled button)         | `--rr-ink` on `--rr-surface-paper` text       | Send, primary actions (DESIGN.md: ink fill)   |
| tertiary (conversation)         | `--rr-comment`, `--rr-comment-soft` | thread badge, unsent count, comment marks    |
| outline-variant                 | `--rr-line` / `--rr-line-soft`      | chip outlines / pane and bar edges            |
| scrim                           | `--rr-scrim`                       | behind drawer, modal sheet, search            |

## Shape (M3 shape scale, phone only)

| Token          | Radius | Where                                                        |
| -------------- | ------ | ------------------------------------------------------------ |
| extra-small    | 4px    | code `rr:` chips, inline marks, line highlight               |
| small          | 8px    | filter chips, file rail segments, small buttons              |
| medium         | 12px   | cards (threads), menu, file jump list, toast                 |
| large          | 16px   | drawer trailing corners, the walkthrough's slide card        |
| extra-large    | 28px   | sheet top corners (code sheet, composer)                     |
| full           | 50%    | nav indicator (56×32), search bar, icon buttons, Send, badges |

Larger than the desktop's corners (4/6/10px) on purpose: thumbs need soft, large targets.

## Components

- **Top app bar** (small, 64px; taller only when its text needs it): menu icon button · title (Inter 16/600, one line,
  cut with an ellipsis) over `Round N ⌄ · repo` (12px, muted) · search · one action · Send. Flat; gains a hairline only
  when content scrolls under it.
  - The title and its line are one 48px button to the rounds. An earlier round on show reads `Round 1 of 2` in
    `--rr-focus` on `--rr-focus-soft`. A team review reads `Team review` and is not a button.
  - The one action is the first there is of: generation under way, Generate, Play. The drawer keeps the others.
  - One status at most, after the repo: Disconnected, else Not saved yet, else Approved. Short of room the repo goes
    (whole, never cut short), then the status takes a line of its own.
  - Picking an element: `Pick an element` over `Tap what to comment on`, with Cancel in place of search and the action.
- **Send**: the one filled control in the bar: a 48px round icon button, ink fill, `send` icon, `title` "Send
  round"; unsent count as an orange badge on its corner (a label doesn't fit beside the title at 360px). The other Send buttons (Agent and PR, in the composer) are M3E
  filled full pills with their label: Agent `--rr-comment` fill with `--rr-comment-ink`, PR neutral tonal. All flat: no
  lift or press-in; hover (pointers only) and press are an 8% / 12% state layer of the content colour;
  unavailable is flat and muted (ink at 10% fill, 38% text). Dialog buttons are full pills too.
- **Primary tabs** (48px): Inter 14/500, muted; selected is ink with a 3px accent indicator, rounded top corners,
  width of the label, moving with the swipe (elastic, follows the finger). Hairline under the row.
- **Navigation bar** (M3E flexible, 64px + safe-area): 4 items, 24px icons, 12px labels (not bold when selected).
  Active indicator 56×32 full pill in `--rr-comment-soft`, icon in `--rr-comment`. Badges: orange, 16px, top-end of
  the icon. The indicator grows from the centre with the fast spatial spring when switching.
- **Code sheet** (standard bottom sheet): extra-large top corners, drag handle 32×4 in a 24px strip (with the header row under it, 72px drag), header with
  file (mono 13), a line chip, and expand / close icon buttons. Detents: peek 40%, full → becomes the Code area.
  Shadow `--rr-shadow-lg`; no scrim at peek (the text stays usable), scrim only while dragging above 70%.
- **Code area**: files as medium-radius cards on `--rr-surface-well`, 8px apart; sticky file header (surface-container,
  mono 12, `n / N`, chevron); file rail on the trailing edge, 4px wide segments with small radius, 12px when dragged.
- **Search view** (M3E contained): search bar is a 56px full pill on `--rr-surface-paper-2` with leading back arrow and
  trailing clear; filter chips (small radius, 32px in a 48px target) below, in one sideways row that fades at its
  trailing edge, a chip with nothing in it muted and off; results are rows of at least 56px with a 32px kind tile (a
  thread's name takes two lines, anything else one), actions one line at 48px, group labels in the DESIGN.md label
  style. Before typing it leads with Recent, else the report's sections and the files, then a few actions. When nothing
  matches it says what was looked for, then the ways on as rows (every result, the code search); Go takes the first.
  Opens with a container transform from the search icon (standard spatial spring).
- **Drawer** (modal navigation drawer): 320px max (86% of the screen), large trailing corners. Its header is the title
  as a heading, on as many lines as it takes, the facts, and every status that holds. All reviews and Search, then
  labelled sections: This review (Play, generation, Review rounds, the element picker), GitHub, App (theme, install,
  version). An entry that would do nothing is left out.
  - Items: 56px or taller, extra-large corners (a full pill at one line), a 24px icon, the label over its supporting
    line. Pressed, or a mode that is on (Stop picking), in `--rr-comment-soft`.
  - A segmented button (theme, review mode) takes a line of its own under its label: full pill outer, equal segments.
  - Closing it returns focus to the menu button.
- **Hub** (not built: the hub page, `src/hub/`, has no phone layout yet; this is the spec for when it gets one): an M3 list, not cards or a table. The page scrolls as one:
  app bar, a 56px full-pill search bar, the Add PR field at touch height, the snapshot counts as 48px tabs in one
  sideways row (the chosen one underlined in accent), filters folded to a 48px row that opens to chips. The "N
  reviews" line shows only while a filter narrows the list. Groups are sticky 48px subheaders (14/500, name and open
  threads). Each review is a list item with no dividers: a 40px leading avatar (the PR author, else the tool's mark)
  with the live dot as its badge; the title as headline (16/400, wraps, never cut); one wrapping supporting line of
  plain 14px text (PR, branch, round, state, +/−, open/total threads, agent, last active); play as the one trailing
  action, level with the leading (a stopped review's Play starts it). The whole item opens the review. Close, Remove,
  Use my own agent, selection and bulk Open/Close stay on the computer. A phone on its side gets the table.
- **Walkthrough**: the code fills the screen; the slide is a large-radius card over it; controls are an M3E floating
  toolbar (full pill, 52px, surface-container-high, the only surface): Back, Contents, Comment, Full screen and Next are plain 44px
  icon buttons on it, no fills of their own; pressed or hovered, a round 12% / 8% state layer. Back and Next are
  `--rr-ink`; Contents and Full screen `--rr-ink-2`; Comment is marked only by its `chat` icon's `--rr-comment` stroke. On the first
  slide Back is disabled (muted), on the last Next is ("Last slide"): the close in the top bar ends the walkthrough. No
  blue, no pulse. Contents (and the chapter title in the top bar) opens a bottom sheet of the chapters with their
  slide counts, the current one expanded to its slides; a swipe up on it opens every chapter on its slides, the sheet up to 92% of the screen (each opening starts compact); Back or the scrim closes it. A tap on the rail opens it too. Immersive:
  4 s untouched (not while a menu, the composer, the Contents sheet or a selection is open), the top bar and the
  toolbar fade, the code fills the screen edge to edge and the card drops to just above the progress row with a small
  Show controls icon in its corner, the only thing that brings them back. The progress row (the rail) is a tick per
  slide, 3px apart within a chapter and 10px between chapters, so the chapters read; a tap anywhere on it (a taller
  target than it looks) opens Contents. Immersive, a new chapter lifts the rail into a band of the card's raised
  surface ("CHAPTER 2" in accent, then its title) for 2.5 s, the card stepping up out of its way (upright only): swipes, slide changes, card drags,
  scrolling and taps keep it immersive. Only the walkthrough is full screen: the installed app is
  `display: standalone` (status bar kept, nothing under a cutout; no manifest `theme_color`, which Chrome paints the
  navigation bar with in one colour for both themes: without it the phone's own light or dark bar shows, and the
  `theme-color` metas still colour the status bar; `background_color`, the launch splash, is the dark background,
  since Chrome may paint the navigation bar with it too), and the walkthrough asks for full screen
  (the Fullscreen API) on the opening tap and any later one, in the app and in a browser tab; after Back leaves full screen, only reopening asks again. The Show controls icon has an edge and a shadow so it reads over code or prose. Full screen (`maximize`) goes
  immersive at once. The coach (coachMachine), on going immersive (once a page load for each orientation) and on every Full screen tap: a one-line
  note at the top (15px; "Full screen · swipe the slide below to move", "on the left" on its side) while the rest of
  the screen dims around a spotlight on the card and an accent touch dot, ringed in white, traces its swipes from the
  card's edge 70% of the way across with an inverse one-word cue (up More, down Less, left Next, right Back; on its side only the sideways two),
  each stroke on the animation clock; then the spotlight moves to Show controls, which rings and glows in accent, under
  "Tap ⋯ to show the controls" for 6 s, then "Show this again next time?" with Skip next time and Repeat (replays now). Skip is kept per
  orientation (local storage), so a turned phone still gets its own once; unanswered, it plays again next time. Leaving
  immersive or turning the phone ends it. Reduced motion: the notes and a still ring, no dot. Reduced
  motion: they fade, nothing moves. The card is a bottom sheet with three detents, kept across slides: collapsed (grip
  and the text's first two lines), default (its content, up to 40% of the screen) and tall (up to all but the bar and a
  strip of code). Dragging the grip or the card follows the finger and settles on the nearest detent, a flick at least
  one step; the text scrolls once tall, and a drag down from its top shrinks it. Sideways swipes change the slide. The
  chapter intro opens its first slide; on the others it folds to its first line with More, and a swipe up (or a tall
  card) opens it. The code is one sheet on the code surface to the bottom edge. The walkthrough's progress (chapters ×
  slides) is a thin row at the screen's foot, always shown.
- **Walkthrough's files**: the code shows one of the slide's chunks at a time (the others stay mounted, hidden). The
  card is a raised sheet (a step lighter than the code, `--rr-surface-overlay-2`, with a hairline rim lit along the top:
  `--rr-rim`, `--rr-rim-top`), and a file tab rises from its top edge on the same surface and rim (mono 12): one or two
  file names, the shown one in accent and underlined; three or more, the shown one with `▾ +N`, opening a bottom sheet
  of them. The walkthrough's code has no file header: its toolbar row names the chunk and holds the file's open threads
  and Viewed (marking it leaves it open). It replaces the card's ref
  chips, moves with the card (immersive too) and heads the slide column on its side. Every jump to code (a tab, a
  narration link, a symbol, a chunk's name) goes through `navMachine` (`src/slides/nav.machine.ts`): it waits while the
  pane changes, then selects the chunk showing that file and reveals the lines in it, or (another file) has the pane
  show the link, with an undo icon on the tab back to the slide's own code. A new jump cancels the last; a slide change
  cancels a pending one. Lines land centred in the code left showing above the card (its file tab's top edge), re-centred once the card has finished sizing to the new slide (revealMachine's settle; instantly under reduced motion) unless the reader scrolled or selected lines meanwhile; too tall to fit, they land at the top. The desktop keeps its stacked chunks
  and chips.
- **Walkthrough on its side**: the phone player goes by the device (the `player` of `phone` and `turned` in `src/phone.ts`:
  a phone either way up, or `?phone`), not the shell, so a turned phone keeps it under the dock; tablets and computers get
  the desktop player. It marks itself `data-form="phone"` and `data-orient` (the viewport's, live), and its styles key
  off those. Landscape: the slide is a column on the left, the code on the right edge to edge, the desktop's draggable
  divider between them (half and half by default); the toolbar floats at the foot of the code, centred on it; the top
  bar folds away when immersive and Show controls sits in the screen's top-right corner. The rest (immersive, toolbar,
  swipes, Contents) is the same; the card's detents are portrait only.
- **Rotation**: a phone on its side gets the dock (from the Tablet layout, never saved over the reviewer's last
  layout); upright, the phone shell. It reloads into the other shell on rotation, keeping the panel in front, the open
  file and the slide (`src/kernel/device.ts`); the walkthrough comes back in the other orientation's variant.
- **Composer**: extra-large top corners, sits on `--rr-kb`; text field medium radius with accent focus outline.
- **Toast** (snackbar): medium radius, inverse surface (`--rr-ink` fill, `--rr-surface-paper` text), action in
  `--rr-comment-soft`; sits above the navigation bar.
- **Generation loading**: the desktop's generation steps alone (the assistant has no panel on the phone, so reading
  and writing are one step), then one plain line of where it stands (the status, with its pulsing dot) and the
  touch-size buttons. No assistant window (`review.phone.css`).

## Icons

24px on phones, drawn on the 16px grid of `src/kernel/dom.ts` (same stroke style, `stroke-width` 1.4 → renders ~2px).
No emoji. Additions to the set: `menu`, `back`, `home` (all reviews), `book` (Read), `refresh`, `theme` (half
circle), `info`, `more`, `chat` (Comment: a rounded bubble with a tail and three dots). Selected nav icons stay outlined (minimal); the indicator carries the state.

## Motion (springs as CSS `linear()`)

| Use                                        | Spring (damping / stiffness) | CSS                                 |
| ------------------------------------------ | ---------------------------- | ----------------------------------- |
| Tab pager snap, nav indicator, search open | standard fast 0.9 / 1400     | `--rr-m-fast`, 200ms                |
| Sheets, drawer, page transitions           | standard default 0.9 / 700   | `--rr-m-default`, 280ms             |
| Code sheet → Code area, slide card in      | expressive default 0.8 / 380 | `--rr-m-expressive`, 480ms (slight overshoot) |
| Fades, colour, opacity                     | effects (no overshoot)       | 150ms ease-out                      |

```css
--rr-m-fast: linear(0, 0.067, 0.174, 0.296, 0.418, 0.53, 0.646, 0.726, 0.791, 0.843, 0.883, 0.915, 0.939, 0.957, 0.97, 0.98, 0.986, 0.991, 0.995, 0.997, 0.999, 0.999, 1, 1, 1);
--rr-m-default: linear(0, 0.058, 0.16, 0.279, 0.4, 0.513, 0.613, 0.697, 0.768, 0.824, 0.869, 0.904, 0.931, 0.949, 0.964, 0.976, 0.984, 0.99, 0.994, 0.996, 0.998, 0.999, 1, 1, 1);
--rr-m-expressive: linear(0, 0.077, 0.223, 0.388, 0.544, 0.679, 0.786, 0.867, 0.925, 0.964, 0.988, 1.003, 1.01, 1.013, 1.013, 1.011, 1.009, 1.007, 1.005, 1.004, 1.002, 1.001, 1.001, 1, 1);
```

Curves come from the Compose Material 3 motion tokens (`StandardMotionTokens`, `ExpressiveMotionTokens`), sampled by
a mass-1 spring. After a drag, start the settle from the finger's velocity where practical. Under
`prefers-reduced-motion`, replace movement with a 150ms fade.

## Touch

48px minimum targets (`--rr-touch`); 8px between adjacent targets. Type follows the role table in `DESIGN.md` (Phone). Horizontal swipes start only after 10px of mostly-horizontal
travel and never inside code, selection, or a long-press. Back (`popstate`) closes the topmost layer first; a dialog (a sheet, the menu, search) is the browser's own close request, before history.

## Sources

- Material Components Android, M3 Expressive styles: navigation bar (64dp bar, 56dp indicator width, 32dp height,
  full rounding), floating toolbar, search view (contained style), bottom sheets, tabs.
- Jetpack Compose Material 3: `ShapeTokens` (4/8/12/16/28/32/48dp, full), `StandardMotionTokens`,
  `ExpressiveMotionTokens` (spring damping and stiffness).
- m3.material.io, "Building with M3 Expressive".
