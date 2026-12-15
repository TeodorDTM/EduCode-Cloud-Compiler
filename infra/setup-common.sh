#!/usr/bin/env bash
set -euo pipefail
# shellcheck source=infra/educode.env
source "$(dirname -- "${BASH_SOURCE[0]}")/educode.env"

fail() { echo "Eroare: $*" >&2; exit 1; }

backup() {
    local target=$1 copy
    [[ -f $target && ! -L $target ]] || fail "Fișier nesigur: $target"
    copy="$target.bak.$(date -u +%Y%m%dT%H%M%S.%N)"
    cp -a -- "$target" "$copy"
    echo "Copie: $copy" >&2
}

setup_begin() {
    (( EUID == 0 )) || fail 'Rulează cu sudo pentru --apply.'
    umask 077
    export LC_ALL=C
    unset DOCKER_HOST DOCKER_CONTEXT
    exec 9>"$EDUCODE_LOCK"
    flock -n 9 || fail 'Altă configurare este în curs.'
    local running
    running=$(docker --context default ps -q)
    [[ -z $running ]] || fail 'Oprește containerele active înainte de repornirea Docker.'
    [[ ! -L $EDUCODE_DAEMON ]] || fail 'daemon.json este o legătură simbolică.'
    [[ -d $(dirname "$EDUCODE_DAEMON") ]] || install -d -m 0755 "$(dirname "$EDUCODE_DAEMON")"
    staged=$(mktemp -d "$(dirname "$EDUCODE_DAEMON")/.educode.XXXXXXXX")
    trap 'rm -f -- "$staged"/{key,original,merged,repo,flags,dropin}; rmdir -- "$staged"' EXIT
    if [[ -e $EDUCODE_DAEMON ]]; then
        jq -e 'type == "object" and (."default-runtime" // "runc") == "runc"' "$EDUCODE_DAEMON" >/dev/null ||
            fail 'Verifică JSON și runtime-ul implicit. Este necesar runc.'
        cp -- "$EDUCODE_DAEMON" "$staged/original"
    else
        echo '{}' > "$staged/original"
    fi
}

# Use a same-filesystem staging directory. Keep all unrelated daemon settings.
activate_daemon() {
    dockerd --validate --config-file="$staged/merged"
    if ! cmp -s -- "$staged/merged" "$EDUCODE_DAEMON"; then
        if [[ -e $EDUCODE_DAEMON ]]; then backup "$EDUCODE_DAEMON"; fi
        chmod 0600 "$staged/merged"
        mv -T -- "$staged/merged" "$EDUCODE_DAEMON"
    fi
    systemctl daemon-reload
    systemctl restart docker
    [[ $(docker --context default info --format '{{.DefaultRuntime}}') == runc ]] ||
        fail 'Runtime implicit neașteptat.'
}
