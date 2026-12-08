#!/usr/bin/env bash
set -euo pipefail

die() { printf 'reviewroom install: %s\n' "$*" >&2; exit 1; }

tag=
archive=
prefix=${XDG_DATA_HOME:-"$HOME/.local/share"}/reviewroom
bin_dir="$HOME/.local/bin"
while (( $# )); do
  case "$1" in
    -h|--help)
      printf '%s\n' 'Usage: install.sh [--version vX.Y.Z | --archive FILE] [--prefix DIR] [--bin-dir DIR]' \
        'Install the Linux CLI and its dependencies. Defaults to the latest published release.' \
        'A local archive needs its adjacent .sha256 file.'
      exit 0
      ;;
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
[[ $(uname -s) == Linux ]] || die "this installer supports glibc-based Linux only"
case "$(uname -m)" in
  x86_64) arch=x64; bun_asset=bun-linux-x64 ;;
  aarch64|arm64) arch=arm64; bun_asset=bun-linux-aarch64 ;;
  *) die "unsupported CPU architecture: $(uname -m)" ;;
esac
getconf GNU_LIBC_VERSION >/dev/null 2>&1 || die "a glibc-based Linux distribution is required"
for tool in curl tar sha256sum unzip git flock timeout; do
  command -v "$tool" >/dev/null || die "install $tool with your system package manager and try again"
done

mkdir -p -- "$prefix/releases" "$bin_dir"
prefix=$(realpath -- "$prefix")
bin_dir=$(realpath -- "$bin_dir")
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
  digest=$(sha256sum < "$2")
  [[ $1 =~ ^[[:xdigit:]]{64}$ && ${digest%% *} == "$1" ]] || die "SHA-256 mismatch for $2"
}

prepare_assistant() {
  local release_root=$1
  # Assets from before this setup command shipped have only the version and Bun fields.
  if [[ $(sed -n '3p' "$release_root/release-info") == assistant-setup ]]; then
    "$release_root/bin/reviewroom" setup-assistant || die "Claude assistant setup failed. Retry installation after resolving the error above."
  fi
}

report_renderer() {
  local bun=$1
  if timeout --kill-after=2s 15s "$bun" -e '
    const view = new Bun.WebView({ backend: { type: "chrome", url: false } });
    try {
      await view.navigate("about:blank");
    } finally {
      view.close();
    }
  ' >/dev/null 2>&1; then
    printf 'Walkthrough renderer is ready (Chrome or Chromium).\n'
  else
    printf '%s\n' 'Reviewroom could not start a headless browser for walkthrough validation and screenshots.' \
      'Install Chrome or Chromium, or set BUN_CHROME_PATH to its executable, then rerun the installer to check.' >&2
  fi
}

current=$(managed_target)
name="reviewroom-linux-$arch"
if [[ -n $archive ]]; then
  checksum="$archive.sha256"
else
  releases=https://github.com/abhirup-dev/reviewroom/releases
  base="$releases/latest/download"
  if [[ -n $tag ]]; then base="$releases/download/$tag"; fi
  archive="$stage/$name.tar.gz"
  checksum="$archive.sha256"
  printf 'Downloading Reviewroom for Linux %s\n' "$arch"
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
    report_renderer "$installed_root/bin/bun"
    exit 0
  fi
fi

tar -xzf "$archive" -C "$stage"
root="$stage/$name"
[[ -f $root/release-info && -x $root/bin/reviewroom ]] || die "expected a $name release"
mapfile -t metadata < "$root/release-info"
version=${metadata[0]:-}
bun_version=${metadata[1]:-}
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
  mv -fT -- "$downloaded_bun" "$bun"
fi

# Install packages at their final path so their generated shims remain valid.
payload=$(mktemp -d "$prefix/releases/$version.XXXXXX")
mv -- "$root"/* "$root"/.claude-plugin "$payload"/
printf 'Installing ast-grep and Reviewroom runtime packages\n'
(cd "$payload" && "$bun" install --frozen-lockfile --production --linker hoisted)
"$payload/node_modules/@ast-grep/cli/ast-grep" --version >/dev/null
# A manifest at the installed plugin root would trigger a second dependency install.
rm -- "$payload/package.json" "$payload/bun.lock"
ln -s -- "$bun" "$payload/bin/bun"
[[ $("$payload/bin/reviewroom" --version) == "$version" ]] || die "could not run Reviewroom $version"
prepare_assistant "$payload"
report_renderer "$bun"
printf '%s\n' "$digest" > "$payload/archive.sha256"

# Switch the command only after the new installation works. Existing servers can keep
# reading their original release directory.
link_stage=$(mktemp -d "$bin_dir/.reviewroom.XXXXXX")
ln -s -- "$payload/bin/reviewroom" "$link_stage/reviewroom"
exec {publish_lock}<"$bin_dir"
flock -x "$publish_lock"
managed_target >/dev/null
payload=
mv -fT -- "$link_stage/reviewroom" "$entry"
if ! command -v ast-grep >/dev/null && [[ ! -e $bin_dir/ast-grep && ! -L $bin_dir/ast-grep ]]; then
  ln -s -- reviewroom "$bin_dir/ast-grep"
fi

printf 'Installed Reviewroom %s at %s\n' "$version" "$entry"
case ":${PATH:-}:" in
  *":$bin_dir:"*) ;;
  *) printf 'Add %s to your PATH, or run %s directly.\n' "$bin_dir" "$entry" ;;
esac
