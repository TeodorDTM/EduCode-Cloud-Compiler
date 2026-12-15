#!/usr/bin/env bash
set -euo pipefail
# shellcheck source=infra/setup-common.sh
source "$(dirname -- "$0")/setup-common.sh"

mode=dev device='' consent='' action=''
while (($#)); do
    case $1 in
        --dev|--prod) mode=${1#--} ;;
        --device|--format-empty-device)
            (($# >= 2)) || fail "Lipsește calea pentru $1."
            if [[ $1 == --device ]]; then device=$2; else consent=$2; fi
            shift ;;
        --apply|--dry-run)
            [[ -z $action ]] || fail 'Alege doar --apply sau --dry-run.'
            action=$1 ;;
        *) fail "Utilizare: $0 [--dev | --prod --device CALE [--format-empty-device CALE]] [--dry-run|--apply]" ;;
    esac
    shift
done

root=$EDUCODE_DATA_ROOT
safe_path() {
    [[ $1 =~ ^(/[a-zA-Z0-9_][a-zA-Z0-9_.-]*)+$ && $(realpath -m -- "$1") == "$1" && ! -L $1 ]] ||
        fail 'Cale invalidă sau legătură simbolică.'
}
safe_path "$root"
if [[ $mode == dev ]]; then
    [[ -z $device && -z $consent ]] || fail 'Dispozitivul real necesită --prod.'
    source_path=$EDUCODE_LOOP_FILE
    safe_path "$source_path"
    [[ $source_path != "$root" && $source_path != "$root/"* && $EDUCODE_LOOP_SIZE =~ ^[1-9][0-9]*G$ ]] ||
        fail 'Fișierul loop trebuie să fie în afara montării, cu dimensiune în GiB.'
    options=loop,prjquota,discard,nofail
    echo "Dezvoltare: fișier rar $source_path ($EDUCODE_LOOP_SIZE), I/O direct pe loop la pornirea Docker."
else
    [[ $device =~ ^/dev/[a-zA-Z0-9_./+-]+$ && $device != *..* && ( -z $consent || $consent == "$device" ) ]] ||
        fail 'Specifică --device și repetă exact calea după --format-empty-device pentru formatare.'
    source_path=$device
    options=prjquota
    echo "Producție: dispozitiv ales $device. Formatarea distruge datele!"
fi
echo "XFS → $root ($options), fstab, Docker overlay2 → $root/docker, repornire Docker."
echo 'ATENȚIE! Imaginile și containerele vechi rămân în /var/lib/docker (sau în depozitul anterior, inclusiv /var/lib/containerd). Nu vor mai fi vizibile după schimbare.' >&2
if [[ $action != --apply ]]; then
    echo 'Simulare. Nu s-a modificat nimic.'
    exit 0
fi
setup_begin
# Do not follow a user-writable ancestor when creating a root-owned sparse file.
trusted_parent() {
    local dir
    dir=$(dirname "$1")
    while [[ $dir != / ]]; do
        [[ -d $dir && $(stat -c %u "$dir") == 0 && -z $(find "$dir" -maxdepth 0 -perm /022 -print) ]] ||
            fail "Director părinte nesigur sau absent: $dir"
        dir=$(dirname "$dir")
    done
}
trusted_parent "$root"
existing=$(awk -v dest="$root" '$1 !~ /^#/ && $2==dest {print}' "$EDUCODE_FSTAB")
mounted=false
if findmnt -rn -M "$root" >/dev/null; then
    mounted=true
elif [[ -e $root ]]; then
    [[ -d $root && -z $(find "$root" -mindepth 1 -maxdepth 1 -print -quit) ]] ||
        fail "Montarea ar ascunde date din $root."
fi

if [[ $mode == dev ]]; then
    trusted_parent "$source_path"
    if [[ ! -e $source_path ]]; then
        [[ $mounted == false && -z $existing ]] || fail 'Lipsește fișierul unei montări existente.'
        (set -C; : > "$source_path")
        truncate -s "$EDUCODE_LOOP_SIZE" "$source_path"
        mkfs.xfs -L EDUCODE "$source_path"
    fi
    [[ -f $source_path && $(stat -c '%u:%a:%h' "$source_path") == 0:600:1 ]] ||
        fail 'Fișier loop nesigur. Nu va fi modificat.'
    if [[ $mounted == false && -n $(losetup -j "$source_path") ]]; then
        fail 'Fișierul loop este deja folosit.'
    fi
    spec=$source_path
else
    [[ -b $device ]] || fail 'Dispozitiv inexistent.'
    kind=$(lsblk -dnro TYPE "$device")
    [[ $kind == part || $kind == lvm ]] || fail 'Se acceptă numai o partiție sau un volum logic.'
    signatures=$(wipefs --noheadings --output TYPE "$device")
    if [[ -z $signatures ]]; then
        [[ $consent == "$device" && $mounted == false && -z $existing ]] ||
            fail 'Formatarea cere --prod --device CALE --format-empty-device CALE pe o destinație nouă.'
        topology=$(lsblk -nrpo NAME,MOUNTPOINTS "$device")
        [[ $(awk 'END {print NR}' <<<"$topology") == 1 && $(awk '{print NF}' <<<"$topology") == 1 ]] ||
            fail 'Dispozitiv ocupat, montat sau cu descendenți.'
        echo "Formatez dispozitivul gol $device"
        mkfs.xfs -L EDUCODE "$device"
    fi
    [[ $mounted == true || -z $(lsblk -nro MOUNTPOINTS "$device") ]] || fail 'Dispozitiv deja montat în altă parte.'
    spec="UUID=$(blkid -p -s UUID -o value "$device")"
fi
[[ $(blkid -p -s TYPE -o value "$source_path") == xfs &&
   $(blkid -p -s LABEL -o value "$source_path") == EDUCODE ]] ||
    fail 'Nu este un XFS EduCode. Nicio reformatare automată.'
entry="$spec $root xfs $options 0 0"
[[ -z $existing || $existing == "$entry" ]] || fail 'Intrare fstab diferită sau duplicată.'
if [[ $mounted == false ]]; then
    [[ -d $root ]] || mkdir -- "$root"
    mount -t xfs -o "$options" "$source_path" "$root"
fi
actual=$(findmnt -rn -M "$root" -t xfs -o SOURCE)
if [[ $mode == dev ]]; then
    [[ $(losetup -n -O BACK-FILE "$actual") == "$source_path" ]] || fail 'Alt loop montat.'
else
    [[ $(realpath "$actual") == "$(realpath "$device")" ]] || fail 'Alt dispozitiv montat.'
fi
findmnt -rn -M "$root" -o OPTIONS | grep -Eq '(^|,)(prjquota|pquota)(,|$)' || fail 'Lipsește prjquota.'
state=$(xfs_quota -x -c 'state -p' "$root")
if ! grep -Eq 'Accounting: +ON' <<<"$state" || ! grep -Eq 'Enforcement: +ON' <<<"$state"; then
    fail 'Contabilizarea sau aplicarea cotelor este oprită.'
fi
[[ ! -L $root/students && ! -L $root/docker ]] || fail 'Legătură simbolică în rădăcina XFS.'
if [[ -z $existing ]]; then
    backup "$EDUCODE_FSTAB"
    printf '\n%s\n' "$entry" >> "$EDUCODE_FSTAB"
fi
install -d -m 0700 "$root/students"
# Never let Docker populate the underlying host path if the mount fails at boot.
printf '[Unit]\nRequiresMountsFor=%s\nAssertPathIsMountPoint=%s\n' "$root" "$root" > "$staged/dropin"
if [[ $mode == dev ]]; then
    # Avoid charging the same dirty data to the test cgroup through XFS and the backing file.
    # A host without direct I/O support must still be able to start its other Docker workloads.
    install -D -o root -g root -m 0755 "$(dirname -- "$0")/loop-io.sh" "$EDUCODE_LOOP_HELPER"
    printf '\n[Service]\nExecStartPre=-%s --apply %s %s\n' "$EDUCODE_LOOP_HELPER" "$root" "$source_path" >> "$staged/dropin"
fi
if [[ -e $EDUCODE_DROPIN ]] && ! cmp -s "$staged/dropin" "$EDUCODE_DROPIN"; then
    backup "$EDUCODE_DROPIN"
fi
install -D -m 0644 "$staged/dropin" "$EDUCODE_DROPIN"
jq --arg dir "$root/docker" '
    ."data-root" = $dir | ."storage-driver" = "overlay2" | .features."containerd-snapshotter" = false
' "$staged/original" > "$staged/merged"
activate_daemon
if [[ $mode == dev && $(losetup -n -O DIO "$actual") != 1 ]]; then
    echo 'Atenție! I/O direct inactiv. Cache-ul fișierului loop poate epuiza memoria containerului.' >&2
fi
[[ $(docker --context default info --format '{{.DockerRootDir}} {{.Driver}}') == "$root/docker overlay2" ]] ||
    fail 'Verifică data-root și driverul raportat de Docker.'
echo 'Stocarea este configurată. Reconstruiește imaginile aici.'
