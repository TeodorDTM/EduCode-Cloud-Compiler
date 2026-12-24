#!/usr/bin/env bash
set -euo pipefail
verify=$(cd -- "$(dirname -- "$0")" && pwd -P)
if (( $# > 1 )); then exit 2; fi
case ${1:---dry-run} in
    --dry-run)
        echo 'Simulare · laborator gol, web oprit, două conturi sintetice, restaurare, Run, terminal, upload, restarturi și curățare.'
        exit 0 ;;
    --apply) (( EUID == 0 )) || { echo 'Doar pe gazda de laborator dedicată.' >&2; exit 1; } ;;
    *) echo 'Utilizare: deletion.sh [--dry-run|--apply]' >&2; exit 2 ;;
esac
unset EDUCODE_DATA_ROOT EDUCODE_LOOP_FILE
# shellcheck source=infra/educode.env
source "$verify/../educode.env"
export LC_ALL=C
exec /usr/bin/python3 -IB "$verify/deletion.py" --apply
