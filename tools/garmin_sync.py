#!/usr/bin/env python3
"""Brings your runs, rides and swims from Garmin Connect into The Clubhouse.

Runs on your Mac, because Garmin won't give tokens to most cloud servers.
tools/garmin_google.gs does the same from Google, with no Mac needed. Use one
or the other: setting one up replaces the other's upload token. This reads
your activity list with your own Garmin key, and sends the basics (type, name,
date, distance, time, climb, heart rate) to the garmin-sync Edge Function. No
GPS or location is sent, and the Garmin key never leaves this Mac.

    python3 tools/garmin_sync.py setup    key, preview, first import, schedule
    python3 tools/garmin_sync.py sync     check for new activities now
    python3 tools/garmin_sync.py status   when it last ran, and whether it's on
    python3 tools/garmin_sync.py remove   turn it off and delete the key here

Only Python's standard library, and nothing newer than 3.9: that's what comes
with a Mac's developer tools. Web requests go through curl (see request()).
"""
import datetime
import getpass
import json
import os
import plistlib
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.parse

PROJECT = "saaiukdzwllatqtdqqhf"
GARMIN = os.environ.get("CLUBHOUSE_GARMIN_URL", "https://personal.connectapi.garmin.com")
CLUBHOUSE = os.environ.get("CLUBHOUSE_FUNCTION_URL", "https://%s.supabase.co/functions/v1/garmin-sync" % PROJECT)
WAIT = float(os.environ.get("CLUBHOUSE_WAIT", "10"))  # seconds between tries

# A copy of this script lives here, so moving the repo or switching branch
# can't break the schedule.
HOME_DIR = os.path.expanduser("~/Library/Application Support/Clubhouse Garmin")
SETTINGS = os.path.join(HOME_DIR, "settings.json")
INSTALLED = os.path.join(HOME_DIR, "garmin_sync.py")
LABEL = "org.myclubhouse.garmin"
PLIST = os.path.expanduser("~/Library/LaunchAgents/%s.plist" % LABEL)
LOG = os.path.expanduser("~/Library/Logs/clubhouse-garmin.log")

EVERY_HOURS = 3
OVERLAP_DAYS = 7    # a watch can sync days after the run
PAGE = 100
MAX_REQUESTS = 100
BATCH = 250
# All that's ever sent on. Anything else Garmin returns stays here.
FIELDS = ("activityId", "activityName", "startTimeLocal", "distance", "duration", "averageSpeed", "elevationGain", "averageHR")


class Problem(Exception):
    """Something to tell the person. code is what the app's card shows."""

    def __init__(self, message, code=None):
        super().__init__(message)
        self.code = code


curl_path = shutil.which("curl") or "/usr/bin/curl"


def request(url, headers, data=None, method="GET"):
    """(status, body text). Only a failure to connect raises.

    Uses curl, not Python's own urllib: the Python that comes with a Mac is
    built on an old LibreSSL that Garmin's servers refuse to talk to.
    """
    # The headers hold the key or token, so they go to curl down a pipe. On
    # its command line, any program on the Mac could read them.
    def quoted(text):
        return '"%s"' % text.replace("\\", "\\\\").replace('"', '\\"')
    everything = dict({"User-Agent": "TheClubhouse-GarminSync/1.0"}, **headers)
    config = "".join("header = %s\n" % quoted("%s: %s" % h) for h in everything.items())
    read_end, write_end = os.pipe()
    try:
        with os.fdopen(write_end, "wb") as f:
            f.write(config.encode())  # a few KB at most, so it fits in the pipe
        # -q: ignore any ~/.curlrc.
        command = [curl_path, "-q", "-sS", "--max-time", "60", "-X", method, "-K", "/dev/fd/%d" % read_end, "-w", "\n%{http_code}"]
        if data is not None:
            command += ["--data-binary", "@-"]
        result = subprocess.run(command + [url], input=data or b"", stdout=subprocess.PIPE, stderr=subprocess.PIPE, pass_fds=(read_end,))
    except OSError as err:
        raise Problem("Couldn't run curl (%s)." % err)
    finally:
        os.close(read_end)
    if result.returncode:
        raise Problem("Couldn't connect (%s). Are you online?" % result.stderr.decode("utf-8", "replace").strip())
    body, _, status = result.stdout.decode("utf-8", "replace").rpartition("\n")
    return int(status), body.strip()


# --- Garmin -----------------------------------------------------------------

def garmin_problem(status, doing):
    if status in (401, 403):
        return Problem("Garmin didn't accept the key while %s (%s). It may be mistyped, expired or deleted." % (doing, status), "key")
    if status == 429:
        return Problem("Garmin is asking us to slow down. Try again later.", "limit")
    return Problem("Garmin sent back an error while %s (%s). Try again later; turn off any VPN." % (doing, status), "garmin")


def garmin_token(key):
    status, body = request(GARMIN + "/personalapitoken-service/personal-api/personal-api-key/token",
                           {"Authorization": "ApiKey " + key, "Accept": "*/*"}, data=b"", method="POST")
    if status != 200 or not body:
        raise garmin_problem(status, "signing in")
    return body.strip('"')


def garmin_activities(key, since):
    token = garmin_token(key)
    found = []
    # Ask from where the last page ended until there's nothing more, which
    # works whatever page size Garmin allows.
    for _ in range(MAX_REQUESTS):
        query = urllib.parse.urlencode({"start": len(found), "limit": PAGE, "startDate": since})
        status, body = request(GARMIN + "/activitylist-service/activities/search/activities?" + query,
                               {"Authorization": "Bearer " + token, "Accept": "application/json"})
        if status not in (200, 204):
            raise garmin_problem(status, "reading activities")
        try:
            page = json.loads(body) if body else []
        except ValueError:
            page = "unreadable"
        if not page:
            return [trim(a) for a in found]
        if not isinstance(page, list):
            raise Problem("Garmin's answer wasn't a list of activities.", "garmin")
        found += page
        time.sleep(min(0.3, WAIT))
    # Better to stop than to quietly miss some.
    raise Problem("That's more than %d activities. Start from a later date." % len(found), "garmin")


def trim(activity):
    out = {k: activity.get(k) for k in FIELDS}
    out["activityType"] = {"typeKey": (activity.get("activityType") or {}).get("typeKey")}
    return out


# --- The Clubhouse ------------------------------------------------------------

def clubhouse(token, **body):
    status, text = request(CLUBHOUSE, {"x-garmin-upload": token, "Content-Type": "application/json"},
                           data=json.dumps(body).encode(), method="POST")
    if status == 200:
        return json.loads(text)
    if status == 404:
        raise Problem("The garmin-sync function isn't deployed yet.")
    if status == 401:
        raise Problem("The Clubhouse didn't accept this Mac. If Google does the checking now, turn this off with: remove. If not, check garmin-sync was deployed with --no-verify-jwt, then run set-up again.")
    try:
        reason = json.loads(text).get("error", "")
    except (ValueError, AttributeError):
        reason = ""
    raise Problem("The Clubhouse sent back an error (%s). %s" % (status, reason))


def send(token, action, since, activities):
    total = {"added": {}, "linked": 0, "already": 0, "failed": 0, "others": 0}
    # At least one batch even when it's empty: the last one records the sync.
    starts = range(0, max(len(activities), 1), BATCH)
    for i in starts:
        result = clubhouse(token, action=action, activities=activities[i:i + BATCH], last=i == starts[-1], **{"from": since})
        for sport, n in (result.get("added") or {}).items():
            total["added"][sport] = total["added"].get(sport, 0) + n
        for k in ("linked", "already", "failed", "others"):
            total[k] += result.get(k) or 0
    return total


def in_words(added):
    names = (("run", "run", "runs"), ("ride", "ride", "rides"), ("swim", "swim", "swims"), ("gym", "gym session", "gym sessions"))
    bits = ["%d %s" % (added[s], one if added[s] == 1 else many) for s, one, many in names if added.get(s)]
    return (", ".join(bits[:-1]) + " and " + bits[-1]) if len(bits) > 1 else "".join(bits)


# --- Settings and schedule -------------------------------------------------------

def load_settings():
    global curl_path
    try:
        with open(SETTINGS) as f:
            settings = json.load(f)
        if os.path.exists(settings.get("curl") or ""):
            curl_path = settings["curl"]
        return settings
    except (OSError, ValueError):
        raise Problem("This Mac isn't set up yet. Run: python3 tools/garmin_sync.py setup")


def save_settings(settings):
    os.makedirs(HOME_DIR, mode=0o700, exist_ok=True)
    # Readable only by you from the moment it exists.
    fd = os.open(SETTINGS + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(settings, f)
    os.replace(SETTINGS + ".new", SETTINGS)


def launchctl(*args):
    return subprocess.run(["launchctl"] + list(args), stdout=subprocess.PIPE, stderr=subprocess.STDOUT)


def schedule():
    if os.path.abspath(__file__) != INSTALLED:
        shutil.copyfile(os.path.abspath(__file__), INSTALLED)
    python = "/usr/bin/python3" if os.path.exists("/usr/bin/python3") else sys.executable
    os.makedirs(os.path.dirname(PLIST), exist_ok=True)
    with open(PLIST, "wb") as f:
        plistlib.dump({
            "Label": LABEL,
            "ProgramArguments": [python, INSTALLED, "sync"],
            # Set times, not StartInterval: that one skips any check that falls
            # while the Mac is asleep. With these, a missed check runs once
            # when it wakes. RunAtLoad covers the Mac having been switched off.
            "StartCalendarInterval": [{"Hour": h, "Minute": 10} for h in range(0, 24, EVERY_HOURS)],
            "RunAtLoad": True,
            "StandardOutPath": LOG,
            "StandardErrorPath": LOG,
        }, f)
    domain = "gui/%d" % os.getuid()
    launchctl("bootout", domain + "/" + LABEL)  # in case it's on already
    result = launchctl("bootstrap", domain, PLIST)
    if result.returncode:
        # bootout finishes in the background, so give it a moment.
        time.sleep(min(2, WAIT))
        result = launchctl("bootstrap", domain, PLIST)
    if result.returncode:
        raise Problem("Imported, but couldn't turn on the schedule: " + result.stdout.decode(errors="replace").strip())


def share_token(token):
    """Saves the upload token as a Supabase secret, with the CLI if possible."""
    print("\nSaving a private token in Supabase, so it accepts this Mac. Say yes if it asks.\n")
    fd, path = tempfile.mkstemp()  # only readable by you
    try:
        with os.fdopen(fd, "w") as f:
            f.write("GARMIN_UPLOAD_TOKEN=%s\n" % token)
        done = subprocess.run(["supabase", "secrets", "set", "--env-file", path, "--project-ref", PROJECT]).returncode == 0
    except OSError:
        done = False
    finally:
        os.remove(path)
    if done:
        return
    subprocess.run(["pbcopy"], input=token.encode(), check=True)
    print("\nThat didn't work, so please add it by hand. The token is on your clipboard.")
    print("In Supabase: Edge Functions > Secrets. Name: GARMIN_UPLOAD_TOKEN. Value: paste.")
    input("Press Enter here once it's saved. ")


# --- Commands ------------------------------------------------------------------------

def setup():
    print("Garmin set-up for The Clubhouse\n")
    print("If Google is doing this for you, this Mac will take over from it.\n")
    print("Paste your Garmin key and press Enter. Nothing shows as you paste.")
    key = getpass.getpass("Garmin key: ").strip().strip("\"'")
    if key.lower().startswith("apikey "):
        key = key[7:].strip()
    if not key:
        raise Problem("No key was pasted. Nothing has changed.")
    garmin_token(key)  # fail now if it's wrong
    print("Garmin accepted the key.")

    token = secrets.token_urlsafe(32)
    share_token(token)
    # A new secret takes a few seconds to reach the function.
    for attempt in range(7):
        try:
            state = clubhouse(token, action="status")
            break
        except Problem:
            if attempt == 6:
                raise
            time.sleep(WAIT)
    print("The Clubhouse accepts this Mac.")

    since = state.get("import_from")
    if since:
        print("\nAlready importing from %s, so just catching up." % since)
    else:
        today = datetime.date.today()
        starts = {"1": today.isoformat(), "2": "%d-01-01" % today.year, "3": "2000-01-01"}
        print("\nImport from:\n  1  Today\n  2  The start of this year\n  3  Everything")
        choice = ""
        while choice not in starts:
            choice = input("1, 2 or 3: ").strip()
        since = starts[choice]

    print("\nReading your activities from Garmin...")
    activities = garmin_activities(key, since)
    seen = send(token, "preview", since, activities)
    print("\nTo import: %s." % (in_words(seen["added"]) or "nothing yet"))
    if seen["linked"]:
        print("Left as they are, because you've logged them by hand: %d." % seen["linked"])
    if seen["others"]:
        print("Left out (golf, walks and so on, and gym unless it's turned on): %d." % seen["others"])
    if input("\nGo ahead, and check for new ones every 3 hours? (y/n): ").strip().lower() not in ("y", "yes"):
        raise Problem("Stopped. Nothing was imported, and the key wasn't saved.")

    done = send(token, "import", since, activities)
    # The same curl that just worked: the schedule has a shorter PATH.
    save_settings({"key": key, "token": token, "curl": curl_path})
    schedule()
    print("\nDone. Added %s." % (in_words(done["added"]) or "nothing yet"))
    if done["failed"]:
        print("%d couldn't be saved." % done["failed"])
    print("Only you can see them in the app. This Mac will check every 3 hours while it's awake, and when it wakes up if it missed one.")


def sync():
    settings = load_settings()
    try:
        for attempt in range(3):
            try:
                state = clubhouse(settings["token"], action="status")
                break
            except Problem:
                # A Mac that's just woken up may not be online yet.
                if attempt == 2:
                    raise
                time.sleep(WAIT)
        since = state["import_from"] or datetime.date.today().isoformat()
        if state["last_synced_at"]:
            recent = datetime.date.fromisoformat(state["last_synced_at"][:10]) - datetime.timedelta(days=OVERLAP_DAYS)
            since = max(since, recent.isoformat())
        result = send(settings["token"], "import", since, garmin_activities(settings["key"], since))
    except Problem as problem:
        if problem.code:
            try:
                clubhouse(settings["token"], action="problem", code=problem.code)
            except Problem:
                pass  # the first problem is the one worth reporting
        raise
    print("Added %s." % in_words(result["added"]) if result["added"] else "Nothing new.")


def status():
    settings = load_settings()
    state = clubhouse(settings["token"], action="status")
    on = launchctl("print", "gui/%d/%s" % (os.getuid(), LABEL)).returncode == 0
    print("Schedule: %s" % ("on, every 3 hours" if on else "off"))
    print("Importing from: %s" % state["import_from"])
    print("Last checked: %s" % (state["last_synced_at"] or "never"))
    print("Log: %s" % LOG)


def remove():
    launchctl("bootout", "gui/%d/%s" % (os.getuid(), LABEL))
    for path in (PLIST, SETTINGS, INSTALLED):
        if os.path.exists(path):
            os.remove(path)
    print("Turned off, and the key is deleted from this Mac. Imported activities stay in the app.")
    print("The key itself still exists: delete it in Garmin Connect if you don't need it.")


def main():
    commands = {"setup": setup, "sync": sync, "status": status, "remove": remove}
    command = commands.get(sys.argv[1] if len(sys.argv) == 2 else "")
    if not command:
        print(__doc__)
        return 2
    quiet = command is sync and not sys.stdout.isatty()
    if quiet:
        print(datetime.datetime.now().strftime("%Y-%m-%d %H:%M"), end="  ")
    try:
        command()
        return 0
    except Problem as problem:
        print("\n%s" % problem if not quiet else problem)
        return 1
    except (KeyboardInterrupt, EOFError):
        print("\nStopped.")
        return 1


if __name__ == "__main__":
    sys.exit(main())
