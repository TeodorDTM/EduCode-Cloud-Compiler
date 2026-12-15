#!/usr/bin/env bash
set -euo pipefail
infra=$(cd -- "$(dirname -- "$0")" && pwd -P)
# shellcheck source=infra/educode.env
source "$infra/educode.env"
exec python3 -IB "$infra/student.py" set-plan "$@"
