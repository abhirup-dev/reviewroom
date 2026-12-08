#!/bin/sh
set -eu
launcher=$0
while [ -L "$launcher" ]; do
  target=$(readlink "$launcher")
  case "$target" in
    /*) launcher=$target ;;
    *) launcher=$(dirname "$launcher")/$target ;;
  esac
done
dir=$(CDPATH='' cd -P "$(dirname "$launcher")" && pwd)
if [ "${0##*/}" = ast-grep ]; then
  exec "$dir/../node_modules/@ast-grep/cli/ast-grep" "$@"
fi
exec "$dir/bun" "$dir/../dist/cli/reviewroom.js" "$@"
