"""RFIs (requests for information) of a project: who may change what, numbering, and the rules for attached files.

One document per project: {"items": [...], "last": highest automatic number so far}. The files themselves are kept in
their own table (db.StoredFile, db.FilePart); an RFI only carries their id, name and size.
"""
import datetime
import os
import re

FULL = {"admin", "executive", "pm", "doc_control"}  # any RFI on any project
RAISE = FULL | {"team_leader", "engineer"}  # may raise RFIs and attach files on the projects they can open
ANSWER = {"answer", "answerDate", "answeredBy", "status", "files", "cost", "time"}
STATUS = ("Open", "Answered", "Closed")
MAX_ITEMS = 3000

PART = 2_500_000  # a request may carry 4.5 MB at most on the host
MAX_FILE = 25_000_000
EXT = {"pdf", "dwg", "dxf", "dgn", "ifc", "nwd", "nwc", "nwf", "rvt", "rfa", "skp", "bcf", "bcfzip", "doc", "docx", "xls", "xlsx", "xlsm", "csv",
       "ppt", "pptx", "txt", "png", "jpg", "jpeg", "webp", "heic", "tif", "tiff", "bmp", "zip", "rar", "7z", "msg", "eml", "mp4", "mov"}
KEEP_LOST = 30  # days a file is kept after the last RFI that used it is gone, so an undo brings it back with the RFI

_SEAT = re.compile(r"^[A-Za-z0-9_.:\-]{0,80}$")
_FILE = re.compile(r"^[A-Za-z0-9_\-]{16,40}$")
_TEXT = {"no": 60, "subject": 200, "question": 6000, "dept": 80, "party": 160, "ref": 300, "link": 600, "answer": 6000, "answeredBy": 160,
         "priority": 20, "cost": 20, "time": 20, "byName": 200, "resp": 80}
_DAYS = ("date", "due", "answerDate")


def limit_bytes():
    """Room for all files together. The database also holds everything else, so this stays below its size."""
    try:
        return max(0, int(os.environ.get("TR_FILES_LIMIT_MB") or 300)) * 1_000_000
    except ValueError:
        return 300_000_000


def ext_of(name):
    return name.rsplit(".", 1)[-1].lower() if "." in name else ""


def _day(v):
    if v in ("", None):
        return True
    try:
        return isinstance(v, str) and len(v) == 10 and bool(datetime.date.fromisoformat(v))
    except ValueError:
        return False


def _valid(r):
    if not str(r.get("subject") or "").strip() or r.get("status") not in STATUS or r.get("dir") not in ("out", "in"):
        return False
    if any(not isinstance(r.get(k) or "", str) or len(r.get(k) or "") > n for k, n in _TEXT.items()) or not all(_day(r.get(k)) for k in _DAYS):
        return False
    if r.get("link") and not re.match(r"^https?://", r["link"], re.I):
        return False
    if not _SEAT.match(r.get("by") or "") or not _SEAT.match(r.get("resp") or ""):
        return False
    files = r.get("files") or []
    return isinstance(files, list) and len(files) <= 40 and all(
        isinstance(f, dict) and _FILE.match(str(f.get("id") or "")) and isinstance(f.get("name"), str) and 0 < len(f["name"]) <= 200
        and isinstance(f.get("size"), int) and f.get("kind") in ("question", "answer") for f in files)


def _answers(user, r, was):
    """The engineer named as responsible may record the answer, without touching the question or closing the RFI."""
    changed = {k for k in set(r) | set(was) if r.get(k) != was.get(k)}
    return (was.get("resp") == user.seat and changed <= ANSWER and r.get("status") != "Closed"
            and {f.get("id") for f in was.get("files") or []} <= {f.get("id") for f in r.get("files") or []})


def can_write(user, new, old):
    """The project itself was already checked. Full roles change any RFI; a team leader any, but deletes only their own;
    an engineer adds RFIs, changes their own until they are closed, and answers those they are responsible for."""
    if user.role not in RAISE:
        return False
    if new is None:
        return user.role in ("admin", "executive")
    items = new.get("items")
    if set(new) - {"items", "last", "updatedBy", "updatedAt"} or not isinstance(items, list) or len(items) > MAX_ITEMS:
        return False
    if not all(isinstance(r, dict) and isinstance(r.get("id"), str) and r["id"] for r in items):
        return False
    now, before = {r["id"]: r for r in items}, {r.get("id"): r for r in (old or {}).get("items") or []}
    if len(now) != len(items):
        return False
    for rid, r in now.items():
        was = before.get(rid)
        if was == r:
            continue
        if not _valid(r):
            return False
        if user.role == "admin":
            continue  # an Admin may also bring back an RFI somebody else raised
        if was is None:
            if (r.get("by") or "") != (user.seat or ""):
                return False
        elif (r.get("by") or "") != (was.get("by") or ""):
            return False
        elif user.role == "engineer" and not (user.seat and was.get("status") != "Closed" and (was.get("by") == user.seat or _answers(user, r, was))):
            return False
    for rid, was in before.items():
        if rid in now or user.role in FULL:
            continue
        if not user.seat or was.get("by") != user.seat or was.get("status") != "Open":
            return False
    return True


def number(new, old, code):
    """Give every RFI saved without a number the next one, e.g. T1-RFI-004. A number is never given twice, even after a delete."""
    code = re.sub(r"\s+", "", str(code or ""))[:20]
    head = (code + "-" if code else "") + "RFI-"
    rx = re.compile(re.escape(head) + r"(\d{1,6})$", re.I)
    last = int((old or {}).get("last") or 0)
    for r in (new.get("items") or []) + ((old or {}).get("items") or []):
        m = rx.match(str(r.get("no") or ""))
        last = max(last, int(m.group(1)) if m else 0)
    for r in new.get("items") or []:
        if not str(r.get("no") or "").strip():
            last += 1
            r["no"] = f"{head}{last:03d}"
    new["last"] = last
    return new


def overdue(r, today):
    return r.get("status") == "Open" and bool(r.get("due")) and r["due"] < today
