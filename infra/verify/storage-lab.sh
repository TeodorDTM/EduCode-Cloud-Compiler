#!/usr/bin/env bash
set -euo pipefail
verify=$(cd -- "$(dirname -- "$0")" && pwd -P)
unset EDUCODE_DATA_ROOT EDUCODE_LOOP_FILE
# shellcheck source=infra/educode.env
source "$verify/../educode.env"
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
case ${1:-} in
    diagnose|--diagnose|diagnose-egress)
        [[ $# == 1 ]] || { echo "Diagnosticul nu acceptă alte opțiuni." >&2; exit 2; }
        (( EUID == 0 )) || { echo "Este necesar root în laborator." >&2; exit 1; }
        if [[ $1 == diagnose-egress ]]; then
            exec /usr/bin/python3 -IB "$verify/storage_lab.py" diagnose-egress
        fi
        exec /usr/bin/python3 -IB "$verify/recover_loop.py" diagnose ;;
    plain|retire|provision|web|egress|check-unlock|grow|backup|export|lock) ;;
    *) echo "Utilizare: $0 diagnose|diagnose-egress | plain|retire|provision|web|egress|check-unlock|grow|backup|export|lock [--dry-run|--apply]" >&2; exit 2 ;;
esac
if [[ $# == 1 || ( $# == 2 && $2 == --dry-run ) ]]; then
    echo "Simulare · $1 · numai pe gazda dedicată de laborator."
    exit 0
fi
[[ $# == 2 && $2 == --apply ]] || exit 2
(( EUID == 0 )) || { echo 'Este necesar root în laborator.' >&2; exit 1; }
exec /usr/bin/python3 -IB "$verify/storage_lab.py" "$1"
