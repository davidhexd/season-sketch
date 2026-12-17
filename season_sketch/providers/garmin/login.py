"""Garmin sign-in. UNOFFICIAL (python-garminconnect); your own account only.
Never prints credentials or tokens. The password is used once and never stored.

Interactive (a terminal; asks for the email, password and, if Garmin wants it,
the MFA code):

    from season_sketch.providers.garmin.login import interactive; interactive()

Unattended (files in, status out), for a host that can't type into a terminal:

    python -m season_sketch.providers.garmin.login \
        <email_file> <password_file> <mfa_wait_file> <status_file>

The email and password are read from files (delete them afterwards). Run it in
the background: if Garmin asks for MFA it writes "needs_mfa" to status_file and
waits up to 15 minutes for mfa_wait_file to appear, holding the code. The
status file ends as "ok" or "failed: <reason>".

Tokens go to ~/.config/season-sketch/garmin (0600; GOLF_GARMIN_TOKENS
overrides), where pull.py picks them up.
"""
import getpass
import os
import sys
import time
from pathlib import Path

TOKENS = os.environ.get("GOLF_GARMIN_TOKENS", str(Path.home() / ".config/season-sketch/garmin"))


def _sign_in(email: str, password: str, prompt_mfa) -> None:
    from garminconnect import Garmin
    os.makedirs(os.path.dirname(TOKENS) or ".", mode=0o700, exist_ok=True)
    g = Garmin(email=email, password=password, prompt_mfa=prompt_mfa)
    g.login(TOKENS)
    for root, _dirs, files in os.walk(TOKENS) if os.path.isdir(TOKENS) else [(os.path.dirname(TOKENS), [], [os.path.basename(TOKENS)])]:
        for f in files:
            try:
                os.chmod(os.path.join(root, f), 0o600)
            except OSError:
                pass


def interactive() -> int:
    """Sign in from a terminal. Returns 0 on success."""
    email = input("Garmin email: ").strip()
    password = getpass.getpass("Garmin password (not stored): ")
    try:
        _sign_in(email, password, lambda: input("Garmin MFA code: ").strip())
    except Exception as e:  # message only, no payloads
        print(f"sign-in failed: {type(e).__name__}: {str(e)[:200]}", file=sys.stderr)
        return 1
    finally:
        del password
    print(f"signed in; tokens saved under {TOKENS}")
    return 0


def main() -> int:
    email_f, pw_f, mfa_file, status_file = (Path(a) for a in sys.argv[1:5])
    email = email_f.read_text().strip()
    password = pw_f.read_text().strip()

    def status(s: str) -> None:
        status_file.write_text(s + "\n")

    def prompt_mfa() -> str:
        status("needs_mfa")
        deadline = time.time() + 15 * 60
        while time.time() < deadline:
            if mfa_file.exists() and mfa_file.stat().st_size > 0:
                code = mfa_file.read_text().strip()
                mfa_file.unlink()
                status("mfa_submitted")
                return code
            time.sleep(1)
        status("mfa_timeout")
        raise SystemExit(3)

    try:
        _sign_in(email, password, prompt_mfa)
    except SystemExit:
        raise
    except Exception as e:  # message only, no payloads
        status("failed: " + type(e).__name__ + ": " + str(e)[:200])
        return 1
    finally:
        del password
    status("ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
