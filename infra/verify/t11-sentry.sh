#!/usr/bin/env bash
set -euo pipefail
verify=$(cd -- "$(dirname -- "$0")" && pwd -P)
# shellcheck source=infra/educode.env
source "$verify/../educode.env"
case "$*" in
    ""|--dry-run)
        echo 'Simulare t11. Creez un cont temporar, verific Sentry și cgroup v2 înainte și după repornire, apoi șterg contul.'
        exit 0 ;;
    --apply) ;;
    *) echo "Utilizare: $0 [--dry-run|--apply]" >&2; exit 2 ;;
esac
(( EUID == 0 )) || { echo 'Proba reală necesită sudo pe gazda de laborator.' >&2; exit 1; }
export LC_ALL=C
exec python3 -IB "$verify/sentry_lab.py"
