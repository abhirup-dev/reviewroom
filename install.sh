#!/usr/bin/env bash
set -euo pipefail

die() { printf 'reviewroom install: %s\n' "$*" >&2; exit 1; }

tag=
archive=
prefix=${XDG_DATA_HOME:-"$HOME/.local/share"}/reviewroom
bin_dir="$HOME/.local/bin"
claude_setup=ask
system_deps=ask
while (( $# )); do
  case "$1" in
    -h|--help)
      cat <<'HELP'
Usage: install.sh [--version vX.Y.Z | --archive FILE] [--prefix DIR] [--bin-dir DIR]
                  [--claude | --no-claude] [--system-deps | --no-system-deps]
Install the Reviewroom CLI on macOS or glibc Linux (x64 or arm64).
Defaults to the latest published release. A local archive needs its adjacent .sha256.
The installer installs pinned CLI dependencies in its own directory.
Optional setup prompts use the terminal and default to no without one.
--claude installs Claude Code if needed and adds the Reviewroom plugin. --yes is an alias.
--system-deps lets the installer use the system package manager for missing tools.
HELP
      exit 0
      ;;
    --yes|--claude) claude_setup=yes; shift ;;
    --no-claude) claude_setup=no; shift ;;
    --system-deps) system_deps=yes; shift ;;
    --no-system-deps) system_deps=no; shift ;;
    --version|--archive|--prefix|--bin-dir)
      [[ -n ${2:-} && $2 != --* ]] || die "$1 needs a value"
      case "$1" in
        --version) tag=$2 ;;
        --archive) archive=$2 ;;
        --prefix) prefix=$2 ;;
        --bin-dir) bin_dir=$2 ;;
      esac
      shift 2
      ;;
    *) die "unknown option $1 (see --help)" ;;
  esac
done

version_pattern='[0-9]+\.[0-9]+\.[0-9]+([-+][0-9A-Za-z.+-]+)?'
[[ -z $tag || $tag =~ ^v$version_pattern$ ]] || die "expected a release tag such as v0.1.0"
[[ -z $tag || -z $archive ]] || die "choose either --version or --archive"
os=$(uname -s)
case "$os" in
  Linux)
    platform=linux
    getconf GNU_LIBC_VERSION >/dev/null 2>&1 || die "a glibc-based Linux distribution is required"
    ;;
  Darwin) platform=macos ;;
  *) die "unsupported operating system: $os" ;;
esac
case "$(uname -m)" in
  x86_64)
    arch=x64
    if [[ $platform == macos && $(sysctl -n hw.optional.arm64 2>/dev/null || true) == 1 ]]; then arch=arm64; fi
    ;;
  aarch64|arm64) arch=arm64 ;;
  *) die "unsupported CPU architecture: $(uname -m)" ;;
esac
case "$platform-$arch" in
  linux-x64) bun_asset=bun-linux-x64 ;;
  linux-arm64) bun_asset=bun-linux-aarch64 ;;
  macos-x64) bun_asset=bun-darwin-x64 ;;
  macos-arm64) bun_asset=bun-darwin-aarch64 ;;
esac

have() { command -v "$1" >/dev/null; }
confirm() {
  case "$1" in yes) return 0 ;; no) return 1 ;; esac
  [[ -t 1 || -t 2 ]] || return 1
  local answer
  printf '%s [y/N] ' "$2" >&2
  { IFS= read -r answer < /dev/tty; } 2>/dev/null || return 1
  case "$answer" in y|Y|yes|Yes|YES) return 0 ;; *) return 1 ;; esac
}
as_admin() {
  if [[ $EUID == 0 ]]; then "$@"; else sudo "$@"; fi
}

linux_packages() {
  local group=$1
  if have apt-get; then
    case "$group" in
      base) as_admin apt-get install -y curl git tar unzip coreutils util-linux ;;
      github) as_admin apt-get install -y gh ;;
      browser)
        if /usr/bin/grep -Eq '^ID="?ubuntu"?$' /etc/os-release && have snap; then
          as_admin snap install chromium
        else
          as_admin apt-get install -y chromium
        fi
        ;;
    esac
  elif have dnf; then
    case "$group" in
      base) as_admin dnf install -y curl git tar unzip coreutils util-linux ;;
      github) as_admin dnf install -y gh ;;
      browser) as_admin dnf install -y chromium ;;
    esac
  elif have pacman; then
    case "$group" in
      base) as_admin pacman -S --needed --noconfirm curl git tar unzip coreutils util-linux ;;
      github) as_admin pacman -S --needed --noconfirm github-cli ;;
      browser) as_admin pacman -S --needed --noconfirm chromium ;;
    esac
  else
    return 1
  fi
}

if [[ $platform == linux ]]; then
  required=(curl git tar unzip sha256sum flock timeout)
  for tool in "${required[@]}"; do
    if ! have "$tool"; then
      if confirm "$system_deps" "Install missing Linux prerequisites with the system package manager (may need sudo)?"; then
        linux_packages base || die "could not install prerequisites with the system package manager"
      fi
      break
    fi
  done
else
  required=(curl git tar unzip shasum)
  if ! have git || { [[ $(command -v git) == /usr/bin/git ]] && ! xcode-select -p >/dev/null 2>&1; }; then
    if confirm "$system_deps" "Open Apple's Command Line Tools installer to get Git?"; then
      xcode-select --install
    fi
    die "a working Git is required; finish installing Git and rerun this command"
  fi
fi
for tool in "${required[@]}"; do
  have "$tool" || die "install $tool with your system package manager and try again"
done

mkdir -p -- "$prefix/releases" "$bin_dir"
prefix=$(cd -- "$prefix" && pwd -P)
bin_dir=$(cd -- "$bin_dir" && pwd -P)
entry="$bin_dir/reviewroom"
stage=$(mktemp -d "$prefix/.install.XXXXXX")
payload=
link_stage=
cleanup() {
  rm -rf -- "$stage"
  if [[ -n $payload ]]; then rm -rf -- "$payload"; fi
  if [[ -n $link_stage ]]; then rm -rf -- "$link_stage"; fi
}
trap cleanup EXIT

managed_target() {
  if [[ -e $entry || -L $entry ]]; then
    [[ -L $entry ]] || die "$entry already exists. Use --bin-dir to install elsewhere."
    local target
    target=$(readlink -- "$entry")
    [[ $target == "$prefix"/releases/*/bin/reviewroom ]] ||
      die "$entry points to a different installation. Use --bin-dir to install elsewhere."
    printf '%s\n' "$target"
  fi
}
download() { curl --fail --silent --show-error --location --retry 3 --output "$2" "$1"; }
verify() {
  local digest
  if [[ $platform == linux ]]; then
    digest=$(sha256sum < "$2")
  else
    digest=$(shasum -a 256 < "$2")
  fi
  [[ $1 =~ ^[[:xdigit:]]{64}$ && ${digest%% *} == "$1" ]] || die "SHA-256 mismatch for $2"
}

prepare_assistant() {
  local release_root=$1
  # Assets from before this setup command shipped have only the version and Bun fields.
  if [[ $(sed -n '3p' "$release_root/release-info") == assistant-setup ]]; then
    "$release_root/bin/reviewroom" setup-assistant || die "Claude assistant setup failed. Retry installation after resolving the error above."
  fi
}

renderer_ready() {
  timeout --kill-after=2s 15s "$1" -e '
    const view = new Bun.WebView({ backend: { type: "chrome", url: false } });
    try {
      await view.navigate("about:blank");
    } finally {
      view.close();
    }
  ' >/dev/null 2>&1
}
report_renderer() {
  [[ $platform == linux ]] || return 0
  if renderer_ready "$1"; then
    printf 'Walkthrough renderer is ready (Chrome or Chromium).\n'
    return 0
  fi
  if [[ -z ${BUN_CHROME_PATH:-} ]] && confirm "$system_deps" "Install Chromium for walkthrough validation and screenshots (may need sudo)?"; then
    if linux_packages browser && renderer_ready "$1"; then
      printf 'Walkthrough renderer is ready (Chrome or Chromium).\n'
      return 0
    fi
  fi
  printf '%s\n' 'Reviewroom could not start a headless browser for walkthrough validation and screenshots.' \
    'Install Chrome or Chromium, or set BUN_CHROME_PATH to its executable, then rerun the installer to check.' >&2
}

setup_optional_tools() {
  local catalog=https://raw.githubusercontent.com/abhirup-dev/reviewroom/refs/heads/abhirup/claude-marketplace/.claude-plugin/marketplace.json
  # Keep existing command resolution, then look in the native Claude install directory.
  local PATH="$PATH:$HOME/.local/bin"
  export PATH
  if ! have gh && confirm "$system_deps" "Install GitHub CLI for reviewing pull requests?"; then
    if [[ $platform == linux ]]; then
      linux_packages github || printf 'Could not install gh with the system package manager.\n' >&2
    elif have brew; then
      brew install gh || printf 'Could not install gh with Homebrew.\n' >&2
    else
      printf 'Install the optional GitHub CLI from https://cli.github.com/.\n' >&2
    fi
    if have gh; then printf 'Run gh auth login to sign in to GitHub.\n'; fi
  fi
  local prompt='Install the Reviewroom plugin in Claude Code?'
  if ! have claude; then prompt='Install Claude Code and add the Reviewroom plugin?'; fi
  if ! confirm "$claude_setup" "$prompt"; then return 0; fi
  if ! have claude; then
    printf 'Installing Claude Code with the Anthropic installer.\n'
    download https://claude.ai/install.sh "$stage/claude-install.sh" &&
      bash "$stage/claude-install.sh" </dev/null || die "Reviewroom is installed; Claude Code setup failed. Retry with --claude."
    have claude || die "Reviewroom is installed; add Claude Code to PATH and retry with --claude"
  fi
  printf 'Installing the Reviewroom Claude plugin.\n'
  (cd "$stage" && claude plugin install reviewroom --marketplace "$catalog" --scope user </dev/null) ||
    die "Reviewroom is installed; Claude plugin setup failed. Retry with --claude."
  printf 'Start or restart Claude Code to use the Reviewroom plugin. Claude Code will prompt for sign-in if needed.\n'
}

check_path() {
  if [[ $(command -v reviewroom || true) != "$entry" ]]; then
    printf 'Put %s first on your PATH, or run %s directly.\n' "$bin_dir" "$entry"
  fi
}

current=$(managed_target)
name="reviewroom-$platform-$arch"
if [[ -n $archive ]]; then
  checksum="$archive.sha256"
else
  releases=https://github.com/abhirup-dev/reviewroom/releases
  base="$releases/latest/download"
  if [[ -n $tag ]]; then base="$releases/download/$tag"; fi
  archive="$stage/$name.tar.gz"
  checksum="$archive.sha256"
  printf 'Downloading Reviewroom for %s %s\n' "$platform" "$arch"
  download "$base/$name.tar.gz" "$archive"
  download "$base/$name.tar.gz.sha256" "$checksum"
fi
[[ -r $archive && -r $checksum ]] || die "the archive and its adjacent .sha256 file are required"
read -r digest _ < "$checksum"
verify "$digest" "$archive"
installed_root=${current%/bin/reviewroom}
if [[ -x $current && -x $installed_root/node_modules/@ast-grep/cli/ast-grep &&
      $(cat "$installed_root/archive.sha256" 2>/dev/null) == "$digest" ]]; then
  if installed_version=$("$current" --version) && [[ -z $tag || $tag == "v$installed_version" ]]; then
    prepare_assistant "$installed_root"
    printf 'Reviewroom %s is already installed at %s\n' "$installed_version" "$entry"
    check_path
    report_renderer "$installed_root/bin/bun"
    setup_optional_tools
    exit 0
  fi
fi

tar -xzf "$archive" -C "$stage"
root="$stage/$name"
[[ -f $root/release-info && -x $root/bin/reviewroom ]] || die "expected a $name release"
{
  read -r version
  read -r bun_version
} < "$root/release-info" || die "invalid release metadata"
[[ $version =~ ^$version_pattern$ && $bun_version =~ ^$version_pattern$ ]] || die "invalid release metadata"
[[ -z $tag || $tag == "v$version" ]] || die "the archive does not match $tag"

bun_dir="$prefix/bun/$bun_version"
bun="$bun_dir/bun"
if [[ ! -x $bun || $("$bun" --version) != "$bun_version" ]]; then
  printf 'Installing Bun %s\n' "$bun_version"
  bun_release="https://github.com/oven-sh/bun/releases/download/bun-v$bun_version"
  download "$bun_release/$bun_asset.zip" "$stage/bun.zip"
  download "$bun_release/SHASUMS256.txt" "$stage/bun-shasums"
  bun_hash=$(awk -v asset="$bun_asset.zip" '$2 == asset { print $1 }' "$stage/bun-shasums")
  verify "$bun_hash" "$stage/bun.zip"
  unzip -q "$stage/bun.zip" -d "$stage"
  downloaded_bun="$stage/$bun_asset/bun"
  [[ $("$downloaded_bun" --version) == "$bun_version" ]] || die "could not run Bun $bun_version"
  mkdir -p -- "$bun_dir"
  mv -f -- "$downloaded_bun" "$bun"
fi

# Install packages at their final path so their generated shims remain valid.
payload=$(mktemp -d "$prefix/releases/$version.XXXXXX")
mv -- "$root"/* "$root"/.claude-plugin "$payload"/
printf 'Installing ast-grep and Reviewroom runtime packages\n'
(cd "$payload" && "$bun" install --frozen-lockfile --production --linker hoisted)
"$payload/node_modules/@ast-grep/cli/ast-grep" --version >/dev/null
if [[ -f $payload/dist/cli/setup-sem.js ]]; then
  "$bun" "$payload/dist/cli/setup-sem.js"
fi
# A manifest at the installed plugin root would trigger a second dependency install.
rm -- "$payload/package.json" "$payload/bun.lock"
ln -s -- "$bun" "$payload/bin/bun"
[[ $("$payload/bin/reviewroom" --version) == "$version" ]] || die "could not run Reviewroom $version"
prepare_assistant "$payload"
printf '%s\n' "$digest" > "$payload/archive.sha256"

# Switch the command only after the new installation works. Existing servers can keep
# reading their original release directory.
link_stage=$(mktemp -d "$bin_dir/.reviewroom.XXXXXX")
ln -s -- "$payload/bin/reviewroom" "$link_stage/reviewroom"
if [[ $platform == linux ]]; then
  exec 9<"$bin_dir"
  flock -x 9
  managed_target >/dev/null
  mv -fT -- "$link_stage/reviewroom" "$entry"
else
  managed_target >/dev/null
  mv -fh "$link_stage/reviewroom" "$entry"
fi
payload=
if ! command -v ast-grep >/dev/null && [[ ! -e $bin_dir/ast-grep && ! -L $bin_dir/ast-grep ]]; then
  ln -s -- reviewroom "$bin_dir/ast-grep" || [[ -e $bin_dir/ast-grep || -L $bin_dir/ast-grep ]]
fi
if [[ $platform == linux ]]; then exec 9<&-; fi

printf 'Installed Reviewroom %s at %s\n' "$version" "$entry"
check_path
report_renderer "$bun"
setup_optional_tools
