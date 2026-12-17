#!/usr/bin/env bash
set -euo pipefail
infra=$(cd -- "$(dirname -- "$0")" && pwd -P)
# shellcheck source=infra/educode.env
source "$infra/educode.env"
unset DOCKER_HOST DOCKER_CONTEXT
export LC_ALL=C
exec python3 -IB "$infra/setup_egress.py" "$@"
