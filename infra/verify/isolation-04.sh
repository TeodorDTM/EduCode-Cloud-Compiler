#!/usr/bin/env bash
set -euo pipefail
verify=$(cd -- "$(dirname -- "$0")" && pwd -P)
case ${1:-} in
    preflight|regression|profile|observe|nofile|audit|content) ;;
    *) echo "Utilizare: $0 preflight|regression|profile|observe|nofile|audit|content [--dry-run|--apply]" >&2; exit 2 ;;
esac
if [[ $# == 1 || ( $# == 2 && $2 == --dry-run ) ]]; then
    echo "Simulare 04 · $1 · numai pe gazda marcată de laborator, fără conturi existente."
    exit 0
fi
[[ $# == 2 && $2 == --apply && $EUID == 0 ]] || { echo 'FAIL 04 · necesită root și --apply.' >&2; exit 2; }
unset EDUCODE_DATA_ROOT EDUCODE_LOOP_FILE DOCKER_HOST DOCKER_CONTEXT DOCKER_CONFIG DOCKER_TLS_VERIFY DOCKER_CERT_PATH
# shellcheck source=infra/educode.env
source "$verify/../educode.env"
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
umask 077
exec /usr/bin/python3 -IB "$verify/isolation_lab.py" "$1" --apply
