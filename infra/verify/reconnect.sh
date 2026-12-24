#!/usr/bin/env bash
set -euo pipefail
verify=$(cd -- "$(dirname -- "$0")" && pwd -P)
usage='Utilizare: reconnect.sh [--dry-run|--check-install|--apply]'
if (( $# > 1 )); then echo "$usage" >&2; exit 2; fi
mode=${1:---dry-run}
case $mode in
    --dry-run)
        echo 'Simulare · laborator gol, web oprit, un cont sintetic, 2 căderi client, restart web izolat și manager, 32 de reluări, curățare.'
        echo 'Înainte de oprirea webului, verifică instalarea cu ./infra/verify/reconnect.sh --check-install'
        exit 0 ;;
    --check-install) ;;
    --apply) (( EUID == 0 )) || { echo 'Doar pe gazda de laborator dedicată.' >&2; exit 1; } ;;
    *) echo "$usage" >&2; exit 2 ;;
esac
unset EDUCODE_DATA_ROOT EDUCODE_LOOP_FILE
# shellcheck source=infra/educode.env
source "$verify/../educode.env"
export LC_ALL=C
exec /usr/bin/python3 -IB "$verify/reconnect.py" "$mode"
