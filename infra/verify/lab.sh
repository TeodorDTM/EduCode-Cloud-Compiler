#!/usr/bin/env bash
set -euo pipefail
verify=$(cd -- "$(dirname -- "$0")" && pwd -P)
if [[ $# != 1 || $1 != --apply || $EUID != 0 ]]; then
    echo 'Laborator refuzat. Este necesar root pe o gazdă Linux dedicată, fără elevi reali.' >&2
    echo 'Cerințe: Docker local, imaginea eccc-student-env, runsc, cgroup v2, XFS cu prjquota pe LUKS, nftables și filtrul EduCode activ cu DNS/APT/pip.' >&2
    echo 'Operatorul pornește explicit ./infra/verify/lab.sh --apply după pregătirea din docs/TESTING.md.' >&2
    exit 2
fi
# shellcheck source=infra/educode.env
source "$verify/../educode.env"
export LC_ALL=C
python3 -IB "$verify/lab_preflight.py"
"$verify/run-all.sh"
exec "$verify/t11-sentry.sh" --apply
