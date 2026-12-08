# Getting started

## 1. Install

On macOS or glibc-based Linux (x64 or arm64):

```bash
curl -fsSL https://github.com/abhirup-dev/reviewroom/releases/latest/download/install.sh | bash -s -- --claude
reviewroom --version
```

This installs the `reviewroom` CLI in `~/.local/bin` (add that to your PATH if the last command isn't found),
[Claude Code](https://claude.com/claude-code) if it is missing, and the ReviewRoom plugin for Claude Code. The
installer can also offer to install missing tools, such as Git, the GitHub CLI and, on Linux, Chromium for
walkthroughs. Rerun the same command to update.

Start a new Claude Code session afterwards, and sign in if asked. For GitHub pull requests, also sign in to the
[GitHub CLI](https://cli.github.com) with `gh auth login`.

## 2. Start a review

```bash
reviewroom hub serve
```

The hub opens in your browser. Paste the URL of a pull request you can read into **Add**, then press **Resume**:
Claude writes the walkthrough and the report. Or ask Claude Code to *“review PR 4821 in reviewroom”*.

Using another agent? Point it at the [ReviewRoom skill](skills/reviewroom/SKILL.md). Run `reviewroom --help` for the
CLI reference.

## Optional: the macOS app

The app shows the hub and your reviews in native tabs. Download the universal DMG and its matching `.sha256` file
from the [GitHub release](https://github.com/abhirup-dev/reviewroom/releases/latest), then verify it before opening.
From the download folder:

```bash
shasum -a 256 -c Reviewroom_*_universal.dmg.sha256
```

Drag Reviewroom to Applications. It expects `reviewroom` on your login shell's PATH. The app is ad-hoc signed
and not notarized: if macOS blocks it, see [Apple's first-launch instructions](https://support.apple.com/en-us/102445).

See also the [experimental phone setup](src/kernel/phone.md).
