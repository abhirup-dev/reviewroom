# Getting started

ReviewRoom currently supports [Claude Code](https://claude.com/claude-code) as its agent.

## 1. Install

On macOS or glibc-based Linux (x64 or arm64):

```bash
curl -fsSL https://github.com/abhirup-dev/reviewroom/releases/latest/download/install.sh | bash -s -- --claude
reviewroom --version
```

This installs the `reviewroom` CLI in `~/.local/bin` (add that to your PATH if the last command isn't found) and the
ReviewRoom plugin for Claude Code. Rerun the same command to update.

## 2. Start a review

```bash
reviewroom hub serve
```

The hub opens in your browser. Paste the URL of a pull request you can read into **Add**, then press **Resume**:
Claude writes the walkthrough and the report. Or ask Claude Code to *“review PR 4821 in reviewroom”*.

Run `reviewroom --help` for the CLI reference.

## Optional: the macOS app

The app shows the hub and your reviews in native tabs. Download the DMG from the
[latest release](https://github.com/abhirup-dev/reviewroom/releases/latest). The app is not notarized, so clear the
quarantine flag before opening it the first time:

```bash
xattr -dr com.apple.quarantine /Applications/Reviewroom.app
```
