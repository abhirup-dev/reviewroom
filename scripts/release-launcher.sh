#!/bin/sh
set -eu
launcher=$(readlink -f -- "$0")
dir=$(dirname -- "$launcher")
if [ "${0##*/}" = ast-grep ]; then
  exec "$dir/../node_modules/@ast-grep/cli/ast-grep" "$@"
fi
exec "$dir/bun" "$dir/../dist/cli/reviewroom.js" "$@"
