#!/usr/bin/env bash
set -euo pipefail
infra=$(cd -- "$(dirname -- "$0")" && pwd -P)
unset EDUCODE_DATA_ROOT EDUCODE_LOOP_FILE
# shellcheck source=infra/educode.env
source "$infra/educode.env"
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
# Some launchers forward stdin through a pipe. Never read a LUKS passphrase
# from that pipe. Bind the child to the controlling terminal before validation.
if [[ -t 2 && ! -t 0 && -p /dev/stdin ]]; then
    case "$*" in
        'check-terminal'|'open --apply'|'--apply open')
            if ! { exec 0<>/dev/tty; } 2>/dev/null; then
                echo 'luks_terminal · Terminalul de control nu este disponibil.' >&2
                exit 1
            fi ;;
    esac
fi
exec /usr/bin/python3 -IB "$infra/volume.py" "$@"
