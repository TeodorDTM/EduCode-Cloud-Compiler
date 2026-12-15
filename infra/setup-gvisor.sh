#!/usr/bin/env bash
set -euo pipefail
# shellcheck source=infra/setup-common.sh
source "$(dirname -- "$0")/setup-common.sh"

install_runtime=true
if [[ ${1:-} == --configure-only ]]; then
    install_runtime=false
    shift
fi
case "$*" in
    ""|--dry-run)
        if $install_runtime; then echo 'Simulare: instalare runsc din depozitul APT oficial gVisor.'; fi
        echo "Simulare: verificare --overlay2=none și --allow-suid=true în runsc, copie și integrare în $EDUCODE_DAEMON, repornire Docker. Implicit runc."
        exit 0 ;;
    --apply) ;;
    *) fail "Utilizare: $0 [--configure-only] [--dry-run|--apply]" ;;
esac
install_package() {
    local arch
    arch=$(dpkg --print-architecture)
    [[ $arch == amd64 || $arch == arm64 ]] || fail 'Arhitectură incompatibilă.'
    echo "deb [arch=$arch signed-by=$EDUCODE_KEY] https://storage.googleapis.com/gvisor/releases release main" > "$staged/repo"
    if [[ -e $EDUCODE_REPO ]] && ! cmp -s "$staged/repo" "$EDUCODE_REPO"; then
        fail "Există deja altă configurație în $EDUCODE_REPO."
    fi
    curl --proto '=https' --proto-redir '=https' -fsSL https://gvisor.dev/archive.key |
        gpg --batch --dearmor > "$staged/key"
    install -m 0644 "$staged/key" "$EDUCODE_KEY"
    install -m 0644 "$staged/repo" "$EDUCODE_REPO"
    apt-get update
    # The Debian package itself may register its runtime during installation.
    if [[ -e $EDUCODE_DAEMON ]]; then backup "$EDUCODE_DAEMON"; fi
    apt-get install -y --no-install-recommends runsc
}
setup_begin
if $install_runtime; then install_package; fi
binary=$(command -v runsc) || fail 'Instalează mai întâi pachetul runsc.'
dpkg-query -L runsc | grep -Fx "$binary" >/dev/null || fail "runsc din PATH nu aparține pachetului instalat."
"$binary" --version
if ! "$binary" flags > "$staged/flags" 2>&1; then
    fail 'Nu am putut citi runsc flags. Verifică versiunea înainte de configurare.'
fi
if ! grep -Eq '(^|[[:space:]])--?overlay2([=[:space:]]|$)' "$staged/flags" ||
    ! grep -Eq '(^|[[:space:]])--?allow-suid([=[:space:]]|$)' "$staged/flags" ||
    ! "$binary" --overlay2=none --allow-suid=true flags >/dev/null 2>&1; then
    fail 'Versiunea instalată nu confirmă --overlay2=none și --allow-suid=true. Verifică runsc flags.'
fi
# Reject unreviewed runtime arguments instead of silently removing or enabling them.
jq -e --arg binary "$binary" '
    if (.runtimes.runsc.runtimeArgs // [] | any(. != "--overlay2=none" and . != "--allow-suid=true"))
        or .runtimes.runsc.runtimeType then error("Configurație runsc incompatibilă") else . end
    | .runtimes.runsc.path = $binary
    | .runtimes.runsc.runtimeArgs = ["--overlay2=none", "--allow-suid=true"]
' "$staged/original" > "$staged/merged"
activate_daemon
docker --context default info --format '{{json .Runtimes}}' |
    jq -e --arg binary "$binary" '.runsc.path == $binary and
        .runsc.runtimeArgs == ["--overlay2=none","--allow-suid=true"]' >/dev/null ||
    fail 'Docker nu confirmă opțiunile runsc.'
echo 'runsc înregistrat. Verifică persistența cu t02.'
