#!/usr/bin/env bash
set -euo pipefail
verify=$(cd -- "$(dirname -- "$0")" && pwd -P)
usage='Utilizare: publication.sh [--dry-run|--check-install|--apply] sau publication.sh (--external|--writer) [--dry-run|--apply]'
probe=()
case ${1:-} in --external|--writer) probe=("$1"); shift ;; esac
if (( $# > 1 )); then echo "$usage" >&2; exit 2; fi
mode=${1:---dry-run}
case $mode in
    --dry-run)
        if [[ ${probe[0]:-} == --writer ]]; then
            echo 'Simulare · laborator gol, web oprit. Cont sintetic, scriere concurentă din Run, conflict, descriptor vechi și curățare.'
            exit 0
        fi
        if [[ ${probe[0]:-} == --external ]]; then
            echo 'Simulare · laborator gol, web oprit. Cont sintetic, modificări din terminal, Run și git, refuzul salvărilor vechi și curățare.'
            exit 0
        fi
        echo 'Simulare · doar laborator gol, web oprit. Cont sintetic, întrerupere manager și sandbox, salvări simultane, maximum 256 MiB home și curățare.'
        exit 0 ;;
    --check-install) if (( ${#probe[@]} )); then echo "$usage" >&2; exit 2; fi ;;
    --apply) (( EUID == 0 )) || { echo 'Doar pe gazda de laborator dedicată.' >&2; exit 1; } ;;
    *) echo "$usage" >&2; exit 2 ;;
esac
unset EDUCODE_DATA_ROOT EDUCODE_LOOP_FILE
# shellcheck source=infra/educode.env
source "$verify/../educode.env"
export LC_ALL=C
exec /usr/bin/python3 -IB "$verify/publication.py" "${probe[@]}" "$mode"
