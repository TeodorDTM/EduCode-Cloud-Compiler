#!/usr/bin/env bash
set -euo pipefail
# Standalone, installed as root-owned code. The loop number can change on reboot.
fail() { echo "EduCode: $*" >&2; exit 1; }
[[ $# == 3 && ( $1 == --dry-run || $1 == --apply ) ]] ||
    fail 'Utilizare: loop-io.sh --dry-run|--apply MONTARE FIȘIER'
root=$2
backing=$3
[[ $root == /* && $backing == /* && $(realpath -e "$root") == "$root" &&
   $(realpath -e "$backing") == "$backing" && -f $backing ]] || fail 'Cale loop invalidă.'
device=$(findmnt -rn -M "$root" -t xfs -o SOURCE)
[[ $device =~ ^/dev/loop[0-9]+$ && $(losetup -n -O BACK-FILE "$device") == "$backing" ]] ||
    fail 'Dispozitivul loop nu corespunde montării EduCode.'
if [[ $1 == --dry-run ]]; then
    echo "Simulare: I/O direct pentru $device ($backing)."
    exit 0
fi
(( EUID == 0 )) || fail 'Este necesar sudo.'
[[ $(stat -c '%u:%a:%h' "$backing") == 0:600:1 ]] || fail 'Fișier loop nesigur.'
if [[ $(losetup -n -O DIO "$device") != 1 ]]; then
    losetup --direct-io=on "$device"
fi
[[ $(losetup -n -O DIO "$device") == 1 ]] || fail 'I/O direct indisponibil.'
echo "EduCode: I/O direct activ pentru $device."
