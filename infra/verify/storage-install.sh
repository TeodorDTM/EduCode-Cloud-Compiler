#!/usr/bin/env bash
# Install the reviewed Task 07 delta on top of a stopped native Task 03 installation.
set -euo pipefail
cd "$(dirname -- "$0")/../.."
# shellcheck source=infra/setup-common.sh
source infra/setup-common.sh
case "$*" in
    ""|--dry-run) echo 'Simulare. Instalez protecțiile systemd, codul și configurația daemonului oprit.'; exit 0 ;;
    --apply) ;;
    *) exit 2 ;;
esac
(( EUID == 0 )) || fail 'Este necesar root.'
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
exec 9>"$EDUCODE_LOCK"
flock -n 9
for unit in docker.socket docker.service containerd.service educode-{manager,verify}.{socket,service} educode-web.service; do
    case $(systemctl show "$unit" -p ActiveState --value) in
        inactive|failed) ;;
        *) fail "Oprește $unit." ;;
    esac
done
[[ -d /opt/educode/infra/verify && -f /opt/educode/backend/models/db.js ]] || fail 'Instalează mai întâi 03.'
[[ ! -L $EDUCODE_DAEMON && ! -L $EDUCODE_DROPIN ]] || fail 'Configurare redirecționată.'
printf 'Confirmă înlocuirea configurației pe gazda dedicată. Scrie INSTALL EDUCODE\n' >/dev/tty
read -r answer </dev/tty
[[ $answer == 'INSTALL EDUCODE' ]] || fail 'Confirmare absentă.'
install -d -m 0755 /etc/docker /etc/educode
staged=$(mktemp -d /etc/docker/.educode.XXXXXXXX)
trap 'rm -f -- "$staged"/{merged,original}; rmdir -- "$staged"' EXIT
if [[ -f $EDUCODE_DAEMON ]]; then
    cp "$EDUCODE_DAEMON" "$staged/original"
else
    echo '{}' >"$staged/original"
fi
jq -e 'select(type=="object" and (."default-runtime" // "runc")=="runc" and (."live-restore" != true))
    | ."data-root"="/srv/educode/docker" | ."storage-driver"="overlay2"
    | .features."containerd-snapshotter"=false' "$staged/original" >"$staged/merged"
dockerd --validate --config-file="$staged/merged"
if ! cmp -s "$staged/merged" "$EDUCODE_DAEMON"; then
    if [[ -e $EDUCODE_DAEMON ]]; then backup "$EDUCODE_DAEMON"; fi
    mv -T "$staged/merged" "$EDUCODE_DAEMON"
fi
for service in docker containerd; do
    dest=/etc/systemd/system/$service.service.d/educode.conf
    if [[ -e $dest ]] && ! cmp -s "infra/$service-storage.conf" "$dest"; then backup "$dest"; fi
    install -D -m 0644 "infra/$service-storage.conf" "$dest"
done
install -m 0644 infra/{educode.env,plans.conf,student.py,storage.py,sandbox_host.py,egress.py} /opt/educode/infra/
install -m 0644 backend/models/db.js /opt/educode/backend/models/
install -m 0644 infra/verify/manager_flow.js /opt/educode/infra/verify/
install -m 0644 infra/educode-{manager,verify}.{socket,service} infra/educode-web.service /etc/systemd/system/
systemctl daemon-reload
echo 'PASS · protecții instalate, serviciile rămân oprite'
