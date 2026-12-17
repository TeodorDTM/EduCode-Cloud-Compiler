#!/usr/bin/env bash
set -euo pipefail
verify=$(cd -- "$(dirname -- "$0")" && pwd -P)
case "$*" in
    ""|--dry-run) echo 'Simulare. Creez un elev sintetic, testez Workspace, terminal, Run și ștergerea.'; exit 0 ;;
    --apply) ;;
    *) echo "Utilizare: $0 [--dry-run|--apply]" >&2; exit 2 ;;
esac
(( EUID == 0 )) || { echo 'Este necesar root în laborator.' >&2; exit 1; }
# shellcheck source=infra/educode.env
source "$verify/../educode.env"
export LC_ALL=C
exec /usr/bin/python3 -IB "$verify/manager_lab.py" flow
