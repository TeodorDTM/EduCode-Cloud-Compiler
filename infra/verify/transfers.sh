#!/usr/bin/env bash
set -euo pipefail
verify=$(cd -- "$(dirname -- "$0")" && pwd -P)
usage='Utilizare: transfers.sh [--dry-run|--apply]'
if (( $# > 1 )); then echo "$usage" >&2; exit 2; fi
case ${1:---dry-run} in
    --dry-run)
        echo 'Simulare · laborator gol, web oprit, cont sintetic. Întrerupere conexiune și manager, reluare, SHA-256, cititor lent și cotă de 256 MiB. Curățare automată.'
        exit 0 ;;
    --apply) (( EUID == 0 )) || { echo 'Doar pe gazda de laborator dedicată.' >&2; exit 1; } ;;
    *) echo "$usage" >&2; exit 2 ;;
esac
unset EDUCODE_DATA_ROOT EDUCODE_LOOP_FILE
# shellcheck source=infra/educode.env
source "$verify/../educode.env"
export LC_ALL=C
exec /usr/bin/python3 -IB "$verify/publication.py" --transfers --apply
