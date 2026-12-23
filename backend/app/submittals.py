"""Submittals (a project's `deliverables`) and the drawings inside them: their ids, and what a team leader may change.

Admin, executives, project managers and document control change the whole project. A team leader changes only the
submittals of their own department: they add them and record the results, but do not move a date somebody else set.
"""
import datetime
import re

RESULTS = {"status", "issued", "rev", "code", "codeDate", "comments", "action", "items"}
FILL = {"due", "sub", "type", "start", "days", "hours"}  # a leader may fill these in when they are still empty
STATUS = {"", "Planned", "In progress", "Issued"}
CODES = {"", "A", "B", "C", "D", "Rejected"}
MAX_TEXT = {"name": 200, "sub": 80, "type": 80, "rev": 20, "comments": 2000, "action": 60}
MAX_ITEM = {"no": 100, "title": 250, "kind": 20, "rev": 20, "comments": 1000, "link": 600}


def _number(rows, letter):
    seen = {x["id"] for x in rows if isinstance(x, dict) and isinstance(x.get("id"), str) and x["id"]}
    used = set()
    for i, x in enumerate(rows):
        if not isinstance(x, dict):
            continue
        cur = x.get("id")
        if not isinstance(cur, str) or not cur or cur in used:
            cur = f"{letter}{i + 1}"
            while cur in seen or cur in used:
                cur += "x"
            x["id"] = cur
        used.add(cur)


def fill_ids(project):
    """Give every submittal and drawing an id if it has none. The same stored project always gets the same ids, so records
    saved before ids existed can be read, combined and compared as if they had them."""
    rows = (project or {}).get("deliverables")
    if isinstance(rows, list):
        _number(rows, "d")
        for d in rows:
            if isinstance(d, dict) and isinstance(d.get("items"), list):
                _number(d["items"], "i")
    return project


def blank(v):
    return v is None or v == "" or v == [] or v == {}


def same(a, b):
    """Equal as the screens see it: a missing value and an empty one are the same, and so are 5 and "5"."""
    if blank(a) or blank(b):
        return blank(a) and blank(b)
    if isinstance(a, dict) and isinstance(b, dict):
        return all(same(a.get(k), b.get(k)) for k in set(a) | set(b))
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(same(x, y) for x, y in zip(a, b))
    if isinstance(a, (dict, list)) or isinstance(b, (dict, list)):
        return False
    return str(a) == str(b)


def _texts(x, limits):
    return all(isinstance(x.get(k) or "", str) and len(x.get(k) or "") <= n for k, n in limits.items())


def _day(v):
    if blank(v):
        return True
    try:
        return isinstance(v, str) and len(v) == 10 and bool(datetime.date.fromisoformat(v))
    except ValueError:
        return False


def _valid(d):
    if blank(d.get("name")) or not _texts(d, MAX_TEXT) or not all(_day(d.get(k)) for k in ("due", "issued", "codeDate", "start")):
        return False
    if (d.get("status") or "") not in STATUS or (d.get("code") or "") not in CODES:
        return False
    if any(not blank(d.get(k)) and (isinstance(d[k], bool) or not isinstance(d[k], (int, float)) or not 0 <= d[k] <= 100_000) for k in ("days", "hours")):
        return False
    items = d.get("items") or []
    return isinstance(items, list) and all(
        isinstance(x, dict) and _texts(x, MAX_ITEM) and (x.get("code") or "") in CODES
        and (blank(x.get("link")) or re.match(r"^https?://", x["link"], re.I)) for x in items)


def is_open(d, seat, today):
    """Added by this leader, not sent, not coded and not overdue: still theirs to correct or delete."""
    return (bool(seat) and d.get("by") == seat and blank(d.get("issued")) and d.get("status") != "Issued" and blank(d.get("code"))
            and (blank(d.get("due")) or str(d["due"]) >= today))


def leader_may(user, new, old, team, today=None):
    """The change touches only submittals of the leader's own department, in the ways a leader may change them."""
    if not user.seat or not team or not old or not new:
        return False
    if any(not same(old.get(k), new.get(k)) for k in (set(old) | set(new)) - {"deliverables", "updatedBy", "updatedAt"}):
        return False
    a, b = old.get("deliverables") or [], new.get("deliverables") or []
    if not isinstance(b, list) or not all(isinstance(d, dict) for d in b):
        return False
    if not same([d for d in a if d.get("dept") != team], [d for d in b if d.get("dept") != team]):
        return False
    today = today or datetime.date.today().isoformat()
    ids = [d.get("id") for d in b if not blank(d.get("id"))]
    if not all(isinstance(i, str) and len(i) <= 60 for i in ids) or len(set(ids)) != len(ids):
        return False
    was = {d["id"]: d for d in a if d.get("dept") == team}
    for d in b:
        if d.get("dept") != team:
            continue
        o = was.pop(d.get("id"), None)
        if o is not None and same(o, d):
            continue
        if not _valid(d) or not same(d.get("by"), user.seat if o is None else o.get("by")):
            return False
        if o is None or is_open(o, user.seat, today):
            continue
        changed = {k for k in set(o) | set(d) if not same(o.get(k), d.get(k))}
        if any(k not in RESULTS and not (k in FILL and blank(o.get(k))) for k in changed):
            return False
    return all(is_open(o, user.seat, today) for o in was.values())  # what is left was deleted
