#!/usr/bin/env bash
set -euo pipefail
infra=$(cd -- "$(dirname -- "$0")" && pwd -P)
unset EDUCODE_DATA_ROOT EDUCODE_LOOP_FILE
# shellcheck source=infra/educode.env
source "$infra/educode.env"
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
exec /usr/bin/python3 -IB "$infra/volume.py" "$@"
