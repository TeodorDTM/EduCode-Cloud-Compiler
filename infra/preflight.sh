#!/usr/bin/env bash
set -euo pipefail
infra=$(cd -- "$(dirname -- "$0")" && pwd -P)
# shellcheck source=infra/educode.env
source "$infra/educode.env"
case ${1:-} in ''|--dry-run) ;; *) echo "Utilizare: $0 [--dry-run]" >&2; exit 2 ;; esac

for cmd in docker runsc xfs_quota xfs_io mkfs.xfs jq shellcheck findmnt sudo nft ip dig systemctl cryptsetup dmsetup gpg rsync; do
    printf '%-14s %s\n' "$cmd" "$(command -v "$cmd" || echo 'lipsește')"
done
if command -v docker >/dev/null; then
    docker --version
    if info=$(timeout 8 docker info --format '{{json .}}'); then
        if command -v jq >/dev/null; then
            jq -r '"Engine=\(.ServerVersion) driver=\(.Driver) root=\(.DockerRootDir) runtime=\(.DefaultRuntime) runsc=\(.Runtimes.runsc.path // "absent") \(.Runtimes.runsc.runtimeArgs // [])"' <<<"$info"
        else
            echo 'Daemon Docker disponibil. Instalează jq pentru detalii.'
        fi
    else
        echo 'Daemon Docker inaccesibil.'
    fi
    docker create --help | grep -F -- '--storage-opt' || echo 'Lipsește --storage-opt.'
fi
if command -v runsc >/dev/null; then
    runsc --version
    runsc flags 2>&1 | grep -A2 -E '(^|[[:space:]])--?(allow-suid|overlay2)([=[:space:]]|$)' || echo 'Verifică runsc flags.'
fi
printf 'Montare exactă %s: ' "$EDUCODE_DATA_ROOT"
findmnt -rn -M "$EDUCODE_DATA_ROOT" -o TARGET,SOURCE,FSTYPE,OPTIONS || echo 'absentă'
if device=$(findmnt -rn -M "$EDUCODE_DATA_ROOT" -t xfs -o SOURCE) && [[ $device =~ ^/dev/loop[0-9]+$ ]]; then
    printf 'I/O direct loop (1 = activ): '
    losetup -n -O DIO "$device" || echo 'necunoscut'
fi
if ! findmnt -rn -M "$EDUCODE_DATA_ROOT" -t xfs -o OPTIONS | grep -Eq '(^|,)(prjquota|pquota)(,|$)'; then
    echo 'XFS cu prjquota nu este activ aici.'
fi

if (( EUID == 0 )); then
    python3 -IB "$infra/volume.py" health || echo "Stocare neconfirmată."
    python3 -IB "$infra/egress.py" --status || echo 'Egress neconfirmat.'
else
    echo 'Starea filtrului se verifică prin sudo ./infra/preflight.sh.'
fi
