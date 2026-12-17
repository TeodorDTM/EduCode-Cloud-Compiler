#!/usr/bin/env bash
set -euo pipefail
verify=$(cd -- "$(dirname -- "$0")" && pwd -P)
if [[ $# == 0 || ( $# == 1 && $1 == --dry-run ) ]]; then
    echo 'Simulare. Verific LUKS, creez un elev sintetic, testez Workspace, terminal, Run și ștergerea.'
    exit 0
elif [[ $# == 1 && $1 == --apply ]]; then
    set -- flow
elif [[ $# == 2 && $1 == --diagnose && $2 =~ ^9[0-9]{30}$ ]]; then
    set -- diagnose "$2"
else
    echo "Utilizare: $0 [--dry-run|--apply|--diagnose ID_SINTETIC]" >&2
    exit 2
fi
(( EUID == 0 )) || { echo 'Este necesar root în laborator.' >&2; exit 1; }
# shellcheck source=infra/educode.env
source "$verify/../educode.env"
export LC_ALL=C
exec /usr/bin/python3 -IB "$verify/manager_lab.py" "$@"
