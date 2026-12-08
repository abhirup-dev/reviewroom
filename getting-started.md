# Getting started

You need Git and [Claude Code](https://claude.com/claude-code), signed in. For GitHub pull requests, also the
[GitHub CLI](https://cli.github.com), signed in with `gh auth login`.

## 1. Install the CLI

**Linux** (glibc, x64 or arm64, with curl, tar and unzip):

```bash
curl -fsSL https://github.com/abhirup-dev/reviewroom/releases/latest/download/install.sh -o install.sh
bash install.sh
reviewroom --version
```

The installer brings its own Bun and puts `reviewroom` in `~/.local/bin`; add that to your PATH if the last command
isn't found. Walkthroughs need Chrome or Chromium on the same machine (on Ubuntu: `sudo snap install chromium`). Set
`BUN_CHROME_PATH` if the browser is somewhere unusual.

**macOS** (v0.1.2 has no Mac installer: build from source with [Bun](https://bun.sh) 1.4.2):

```bash
git clone --branch v0.1.2 --depth 1 https://github.com/abhirup-dev/reviewroom.git
cd reviewroom
bun run setup:cli
reviewroom --version
```

This links `reviewroom` into Bun's `bin` folder (usually `~/.bun/bin`); add that to your PATH if the last command
isn't found. Keep the `reviewroom` folder: the link points into it.

The next release installs on macOS and Linux with the same command, and can add Claude Code and the plugin for you.

## 2. Add the Claude Code plugin

```bash
claude plugin install reviewroom --marketplace https://raw.githubusercontent.com/abhirup-dev/reviewroom/refs/heads/abhirup/claude-marketplace/.claude-plugin/marketplace.json
```

This installs and enables the ReviewRoom skill. Start a new Claude Code session to use it.

## 3. Start a review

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
For v0.1.2:

```bash
shasum -a 256 -c Reviewroom_0.1.2_universal.dmg.sha256
```

Drag Reviewroom to Applications. It expects `reviewroom` on your login shell's PATH. The v0.1.2 app is ad-hoc signed
and not notarized: if macOS blocks it, see [Apple's first-launch instructions](https://support.apple.com/en-us/102445).

See also the [experimental phone setup](src/kernel/phone.md).
