"""Who may read and write what. Every rule here is enforced on the server.

Personal records (`entries`, `time`, `approvals`, `pay`, `attendance`,
`leave`, `leaveapp`, `appraisals`) are keyed by seat id, the position on the
organization chart. A person's reach over other people's records follows the
reporting line in `roster`, plus any approval delegation in force.
"""
import datetime

from . import rfis, submittals

ROLES = {
    "admin": "Admin",
    "executive": "Executive Management",
    "pm": "Project Manager",
    "team_leader": "Team Leader",
    "doc_control": "Document Control",
    "hr": "HR",
    "accountant": "Accountant",
    "engineer": "Engineer",
}
COLLECTIONS = ["roster", "cards", "entries", "time", "approvals", "projects", "config", "objectives", "okpis",
               "employees", "pay", "attendance", "leave", "leaveapp", "tasks", "finance", "tickets", "appraisals",
               "delegations", "projlog", "alloc", "rfis"]
OPEN_READ = {"roster", "cards", "objectives", "okpis", "employees", "delegations"}
# keyed by project id: read only by people who may see that project
BY_PROJECT = {"projects", "projlog", "tasks", "rfis"}
ALL_PROJECTS = {"admin", "executive", "pm", "doc_control", "hr", "accountant"}
# who, besides the person and their managers, reads each personal collection
PERSONAL = {
    "entries": {"admin", "executive", "hr"},
    "appraisals": {"admin", "executive", "hr"},
    "time": {"admin", "executive", "hr", "accountant"},
    "approvals": {"admin", "executive", "hr", "accountant"},
    "attendance": {"admin", "executive", "hr"},
    "leave": {"admin", "executive", "hr"},
    "leaveapp": {"admin", "executive", "hr"},
    # the resource plan: per person, the share of their time planned for each project
    "alloc": {"admin", "executive", "pm", "hr"},
}
LEADS = {"team_leader", "pm"}
PAY_ROLES = {"executive", "hr", "accountant"}
OKPI_OWNER_FIELDS = {"actual", "status", "note", "updatedBy", "updatedAt"}
CONFIG_WRITE = {
    "main": {"admin", "executive"},
    "org": {"admin", "hr"},
    "finance": {"executive", "accountant", "hr"},
    "paykey": {"executive", "accountant", "hr"},
    "tasks": {"admin", "executive", "pm"},
    "appraisal": {"admin", "executive", "hr"},
    "roles": {"admin"},
    "report": {"admin", "executive"},
    "holidays": {"admin", "executive", "hr", "pm"},
}
PLANNERS = {"admin", "executive", "pm"}  # may plan anyone's time; team leaders plan the people under them
FINANCE_READ = {"admin", "executive", "accountant", "pm", "hr"}


def descendants(roster, seat):
    out, stack = set(), [seat]
    while stack:
        cur = stack.pop()
        for sid, s in roster.items():
            if s.get("manager") == cur and sid not in out:
                out.add(sid)
                stack.append(sid)
    return out


def scope(user, ctx):
    """Seats whose records this user manages (fills KPIs, approves hours and leave)."""
    roster = ctx["roster"]
    if user.role in ("admin", "executive"):
        return set(roster)
    out = set()
    if user.role in LEADS and user.seat:
        out |= descendants(roster, user.seat)
    if user.seat:
        today = datetime.date.today().isoformat()
        for from_seat, d in (ctx.get("delegations") or {}).items():
            if d.get("to") == user.seat and (d.get("start") or "") <= today <= (d.get("end") or "9999"):
                out |= descendants(roster, from_seat)
        out.discard(user.seat)
    return out


def sees_all_projects(user, ctx):
    return user.role in ALL_PROJECTS or (ctx["roster"].get(user.seat or "") or {}).get("role") == "management"


def visible_projects(user, ctx):
    """Ids of the projects this user may open; None means every project.

    An engineer sees the projects they are a member or the manager of, have a task on, or are planned on. A team leader also
    sees every project their department works on, and those the people under them are on.
    """
    if sees_all_projects(user, ctx):
        return None
    if not user.seat:
        return set()
    roster, under = ctx["roster"], scope(user, ctx)
    own = roster.get(user.seat) or {}
    leads = user.role in LEADS or own.get("role") == "leader" or bool(under)
    people = under | {user.seat}
    teams = {(roster.get(s) or {}).get("team") for s in people} - {None, ""} if leads else set()
    planned = {r.get("p") for seat in people for r in ((ctx.get("alloc") or {}).get(seat) or {}).get("rows") or []}
    out = set()
    for pid, p in (ctx.get("projects") or {}).items():
        if (pid in planned or p.get("pm") in people or people & set(p.get("members") or []) or teams & set(p.get("depts") or [])
                or any(d.get("dept") in teams for d in p.get("deliverables") or [])
                or any(k.get("assignee") in people for k in ((ctx.get("tasks") or {}).get(pid) or {}).get("tasks") or [])):
            out.add(pid)
    return out


def sees_project(user, pid, ctx):
    if "visible" not in ctx:
        ctx["visible"] = visible_projects(user, ctx)
    return ctx["visible"] is None or pid in ctx["visible"]


def _ticket_handler(user, ticket, ctx):
    if user.role in ("admin", "executive"):
        return True
    kind = (ticket or {}).get("type")
    if kind == "IT":
        return user.role == "hr"
    if kind == "R&D":
        seat = ctx["roster"].get(user.seat or "", {})
        return user.role in LEADS and seat.get("team") == "R&D"
    return False


def can_read(user, coll, doc_id, ctx, data=None):
    if coll in OPEN_READ:
        return True
    if coll in BY_PROJECT:
        return sees_project(user, doc_id, ctx)
    if coll == "config":
        return user.role in {"finance": FINANCE_READ, "report": {"admin", "executive"}}.get(doc_id, ROLES)
    if coll == "pay":
        # ciphertext only, and only for the roles that hold the payroll passphrase; not Admin, not the person
        return user.role in PAY_ROLES
    if coll in PERSONAL:
        if user.seat and doc_id == user.seat:
            return True
        if user.role in PERSONAL[coll]:
            return True
        return doc_id in scope(user, ctx)
    if coll == "finance":
        # company costs that belong to no project (rent, overheads) stay with the people who run the money
        return user.role in FINANCE_READ and (doc_id != "company" or user.role in ("admin", "executive", "accountant"))
    if coll == "tickets":
        return (data or {}).get("by") == user.id or _ticket_handler(user, data, ctx)
    return False


def _time_locked(old, new, approval):
    """A week the leader approved, or an overtime request already decided, cannot be changed."""
    old, new, approval = old or {}, new or {}, approval or {}
    for wk, a in (approval.get("weeks") or {}).items():
        if a.get("status") == "approved" and (old.get("weeks") or {}).get(wk) != (new.get("weeks") or {}).get(wk):
            return True
    old_ot = {o.get("id"): o for o in old.get("ot") or []}
    new_ot = {o.get("id"): o for o in new.get("ot") or []}
    for oid in (approval.get("ot") or {}):
        if old_ot.get(oid) != new_ot.get(oid):
            return True
    return False


def _leave_locked(old, new, decisions):
    """A leave request that has been decided cannot be changed or removed."""
    old_r = {r.get("id"): r for r in (old or {}).get("requests") or []}
    new_r = {r.get("id"): r for r in (new or {}).get("requests") or []}
    return any(old_r.get(rid) != new_r.get(rid) for rid in ((decisions or {}).get("items") or {}))


def _day(v):
    try:
        return isinstance(v, str) and len(v) == 10 and bool(datetime.date.fromisoformat(v))
    except ValueError:
        return False


def _alloc_ok(old, new, user, ctx):
    """Every new or changed row of a person's plan is complete and on a project this user may open."""
    rows = new.get("rows")
    if set(new) - {"rows"} or not isinstance(rows, list) or len(rows) > 400 or not all(isinstance(r, dict) for r in rows):
        return False
    before = {r.get("id"): r for r in (old or {}).get("rows") or []}
    if len({r.get("id") for r in rows}) != len(rows):
        return False
    for r in rows:
        if before.get(r.get("id")) == r:
            continue
        pct = r.get("pct")
        if (not r.get("id") or isinstance(pct, bool) or not isinstance(pct, (int, float)) or not 0 < pct <= 100
                or not _day(r.get("from")) or not _day(r.get("to")) or r["from"] > r["to"]
                or r.get("p") not in (ctx.get("projects") or {}) or not sees_project(user, r["p"], ctx)):
            return False
    return True


def away(user, ctx, leave, leaveapp):
    """Approved leave as dates only (no type, no reason), for those who plan people's time but may not open their leave."""
    if user.role not in PLANNERS:
        return {}
    out = {}
    for seat, doc in leave.items():
        items = (leaveapp.get(seat) or {}).get("items") or {}
        days = [[r.get("from"), r.get("to") or r.get("from")] for r in doc.get("requests") or []
                if (items.get(r.get("id")) or {}).get("status") == "approved" and r.get("type") != "Permission"]
        if days:
            out[seat] = days
    return out


def _vo_decided(old, new):
    """True when a variation order is approved or rejected, or a decided one changed; only executives decide."""
    old_v = {v.get("id"): v for v in (old or {}).get("vos") or []}
    new_v = {v.get("id"): v for v in (new or {}).get("vos") or []}
    for vid, v in new_v.items():
        before = old_v.get(vid)
        if v.get("status", "Pending") != "Pending" and before != v:
            return True
    return any(v.get("status", "Pending") != "Pending" and new_v.get(vid) != v for vid, v in old_v.items())


def _manages(user, doc_id, ctx, own_ok=False):
    if user.role in ("admin", "executive") and user.seat and doc_id == user.seat:
        # only the top seat (nobody above it in the organization chart) records its own KPI results
        return own_ok and not (ctx["roster"].get(user.seat) or {}).get("manager")
    if user.role == "admin":
        return True
    if user.role == "executive":
        return True
    return doc_id != user.seat and doc_id in scope(user, ctx)


def can_write(user, coll, doc_id, new, old, ctx, related=None):
    """`new` is None for a delete. `related` is the matching approvals/leaveapp document."""
    role = user.role
    if coll in BY_PROJECT and not sees_project(user, doc_id, ctx):
        return False
    if coll in ("roster", "cards", "employees", "attendance"):
        return role in ("admin", "hr")
    if coll == "pay":
        # the browser encrypts pay before saving; plain numbers are refused
        return role in ("hr", "accountant") and (new is None or (set(new) == {"iv", "ct"}))
    if coll == "projects":
        if role == "team_leader":
            # the submittals of their own department and nothing else
            return submittals.leader_may(user, new, old, (ctx["roster"].get(user.seat or "") or {}).get("team"))
        if role not in ("admin", "executive", "pm", "doc_control"):
            return False
        if new is None:
            # deleting a project: Admin, executives, or that project's own manager
            return role in ("admin", "executive") or (role == "pm" and bool(user.seat) and (old or {}).get("pm") == user.seat and not _vo_decided(old, None))
        return role in ("admin", "executive") or not _vo_decided(old, new)
    if coll == "projlog":
        # over-budget justifications: append only, each signed by the person sending it
        if role not in ("admin", "executive", "pm", "team_leader") or new is None:
            return False
        old_j, new_j = (old or {}).get("justifications") or [], new.get("justifications") or []
        if new_j[:len(old_j)] != old_j or set(new) - {"justifications"}:
            return False
        return all(role == "admin" or (user.seat and j.get("seat") == user.seat) for j in new_j[len(old_j):])
    if coll == "tasks":
        return role in ("admin", "executive", "pm", "doc_control", "team_leader")
    if coll == "rfis":
        return (new is None or doc_id in (ctx.get("projects") or {})) and rfis.can_write(user, new, old)
    if coll == "finance":
        return role in ("admin", "executive", "accountant")
    if coll == "config":
        if doc_id == "paykey" and old is not None:
            # the passphrase cannot be replaced; an executive may remove it, after which pay data must be re-imported
            return new is None and role == "executive"
        if doc_id == "finance" and new is not None and "rates" in new:
            return False  # rates must arrive encrypted
        return role in CONFIG_WRITE.get(doc_id, set())
    if coll == "objectives":
        return role in ("admin", "executive")
    if coll == "okpis":
        if role in ("admin", "executive"):
            return True
        if new is None or old is None or not user.seat or old.get("owner") != user.seat:
            return False
        changed = {k for k in set(old) | set(new) if old.get(k) != new.get(k)}
        return changed <= OKPI_OWNER_FIELDS
    if coll in ("entries", "appraisals"):
        # the top seat records its own KPI results; nobody appraises themselves
        return _manages(user, doc_id, ctx, own_ok=(coll == "entries"))
    if coll == "approvals":
        return _manages(user, doc_id, ctx)
    if coll == "alloc":
        if role not in PLANNERS and (doc_id == user.seat or doc_id not in scope(user, ctx)):
            return False
        return new is None or _alloc_ok(old, new, user, ctx)
    if coll == "leaveapp":
        return (role == "hr" and doc_id != user.seat) or _manages(user, doc_id, ctx)
    if coll == "time":
        return new is not None and bool(user.seat) and doc_id == user.seat and not _time_locked(old, new, related)
    if coll == "leave":
        return new is not None and bool(user.seat) and doc_id == user.seat and not _leave_locked(old, new, related)
    if coll == "delegations":
        if role == "admin":
            return True
        return bool(user.seat) and doc_id == user.seat and role in LEADS | {"executive"}
    if coll == "tickets":
        if old is None:
            return new is not None and new.get("by") == user.id
        if _ticket_handler(user, old, ctx):
            return new is None or new.get("by") == old.get("by")
        return (new is not None and old.get("by") == user.id and new.get("by") == user.id
                and old.get("status") == "Open" and new.get("status") == "Open")
    return False
