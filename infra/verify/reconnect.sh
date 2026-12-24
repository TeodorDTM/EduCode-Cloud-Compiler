#!/usr/bin/env bash
set -euo pipefail
verify=$(cd -- "$(dirname -- "$0")" && pwd -P)
if (( $# > 1 )); then echo 'Utilizare: reconnect.sh [--dry-run|--apply]' >&2; exit 2; fi
case ${1:---dry-run} in
    --dry-run)
        echo 'Simulare · laborator gol, web oprit, un cont sintetic, 2 căderi client, restart web izolat și manager, 32 de reluări, curățare.'
        exit 0 ;;
    --apply) (( EUID == 0 )) || { echo 'Doar pe gazda de laborator dedicată.' >&2; exit 1; } ;;
    *) echo 'Utilizare: reconnect.sh [--dry-run|--apply]' >&2; exit 2 ;;
esac
unset EDUCODE_DATA_ROOT EDUCODE_LOOP_FILE
# shellcheck source=infra/educode.env
source "$verify/../educode.env"
export LC_ALL=C
exec /usr/bin/python3 -IB "$verify/reconnect.py" --apply
