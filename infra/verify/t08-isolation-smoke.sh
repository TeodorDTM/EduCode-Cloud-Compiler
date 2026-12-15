#!/usr/bin/env bash
set -euo pipefail
verify=$(cd -- "$(dirname -- "$0")" && pwd -P)
# shellcheck source=infra/educode.env
source "$verify/../educode.env"
exec python3 -IB "$verify/checks.py" t08-isolation-smoke "$@"
