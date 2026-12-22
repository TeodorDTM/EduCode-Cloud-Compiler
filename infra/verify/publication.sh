#!/usr/bin/env bash
set -euo pipefail
verify=$(cd -- "$(dirname -- "$0")" && pwd -P)
if (( $# > 1 )); then echo 'Utilizare: publication.sh [--dry-run|--apply]' >&2; exit 2; fi
case ${1:---dry-run} in
    --dry-run)
        echo 'Simulare · doar laborator gol, web oprit. Cont sintetic, întrerupere manager și sandbox, salvări simultane, maximum 256 MiB home și curățare.'
        exit 0 ;;
    --apply) ;;
    *) echo 'Utilizare: publication.sh [--dry-run|--apply]' >&2; exit 2 ;;
esac
(( EUID == 0 )) || { echo 'Doar pe gazda de laborator dedicată.' >&2; exit 1; }
unset EDUCODE_DATA_ROOT EDUCODE_LOOP_FILE
# shellcheck source=infra/educode.env
source "$verify/../educode.env"
export LC_ALL=C
exec /usr/bin/python3 -IB "$verify/publication.py" --apply
