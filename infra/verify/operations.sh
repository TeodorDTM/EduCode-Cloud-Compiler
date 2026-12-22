#!/usr/bin/env bash
set -euo pipefail
verify=$(cd -- "$(dirname -- "$0")" && pwd -P)
mode=--dry-run
if [[ $# -gt 0 && ( $1 == --apply || $1 == --dry-run ) ]]; then mode=$1; shift; fi
count=4
if [[ $# == 2 && $1 == --students && $2 =~ ^([2-9]|[12][0-9]|30)$ ]]; then count=$2
elif [[ $# != 0 ]]; then
    echo "Utilizare: $0 [--dry-run|--apply] [--students 2..30]" >&2
    exit 2
fi
if [[ $mode == --dry-run ]]; then
    echo "Simulare · $count elevi sintetici, Run simultan, CPU, ieșire, procese, fișiere, Stop, deconectare, restart manager și curățare."
    exit 0
fi
(( EUID == 0 )) || { echo 'Doar pe gazda de laborator, cu web oprit.' >&2; exit 1; }
# shellcheck source=infra/educode.env
source "$verify/../educode.env"
export LC_ALL=C
exec /usr/bin/python3 -IB "$verify/operations.py" --apply "$count"
