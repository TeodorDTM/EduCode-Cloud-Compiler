"""Read-only lab diagnostic for a first mount interrupted before layout()."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import storage as s


def main(args):
    if args != ["diagnose"]:
        sys.exit("Utilizare: recover_loop.py diagnose")
    try:
        s.verify()
    except Exception as error:
        s.audit("diagnose", "deny", error)
        sys.exit("STOP · păstrează ambele imagini și raportează doar codul stage.")
    s.audit("diagnose", "ok")
    print("PASS · LUKS2 activ, aes-xts-plain64, XFS prjquota")


if __name__ == "__main__":
    main(sys.argv[1:])
