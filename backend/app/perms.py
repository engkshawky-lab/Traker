"""Who may read and write what. Every rule here is enforced on the server.

Records in `entries` (monthly KPI results), `time` (timesheets and overtime
requests) and `approvals` are keyed by seat id, the position on the
organization chart. A person's reach over other people's records follows the
reporting line in `roster`.
"""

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
COLLECTIONS = ["roster", "cards", "entries", "time", "approvals", "projects", "config", "objectives", "okpis"]
OPEN_READ = {"roster", "cards", "projects", "config", "objectives", "okpis"}
PERSONAL = {"entries", "time", "approvals"}
SEES_ALL = {"admin", "executive", "hr"}
SEES_ALL_HOURS = SEES_ALL | {"accountant"}
LEADS = {"team_leader", "pm"}
OKPI_OWNER_FIELDS = {"actual", "status", "note", "updatedBy", "updatedAt"}


def descendants(roster, seat):
    out, stack = set(), [seat]
    while stack:
        cur = stack.pop()
        for sid, s in roster.items():
            if s.get("manager") == cur and sid not in out:
                out.add(sid)
                stack.append(sid)
    return out


def scope(user, roster):
    """Seats whose records this user manages (fills KPIs, approves hours)."""
    if user.role in ("admin", "executive"):
        return set(roster)
    if user.role in LEADS and user.seat:
        return descendants(roster, user.seat)
    return set()


def can_read(user, coll, doc_id, roster):
    if coll in OPEN_READ:
        return True
    if coll in PERSONAL:
        if user.seat and doc_id == user.seat:
            return True
        if user.role in (SEES_ALL if coll == "entries" else SEES_ALL_HOURS):
            return True
        return doc_id in scope(user, roster)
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


def can_write(user, coll, doc_id, new, old, roster, approval=None):
    """`new` is None for a delete."""
    role = user.role
    if coll in ("roster", "cards"):
        return role in ("admin", "hr")
    if coll == "projects":
        return role in ("admin", "executive", "pm", "doc_control")
    if coll in ("config", "objectives"):
        return role in ("admin", "executive")
    if coll == "okpis":
        if role in ("admin", "executive"):
            return True
        if new is None or old is None or not user.seat or old.get("owner") != user.seat:
            return False
        changed = {k for k in set(old) | set(new) if old.get(k) != new.get(k)}
        return changed <= OKPI_OWNER_FIELDS
    if coll in ("entries", "approvals"):
        if role == "admin":
            return True
        if role == "executive":
            # an executive may not approve their own hours, but the top seat records its own KPI results
            return coll == "entries" or doc_id != user.seat
        return role in LEADS and doc_id != user.seat and doc_id in scope(user, roster)
    if coll == "time":
        if new is None or not user.seat or doc_id != user.seat:
            return False
        return not _time_locked(old, new, approval)
    return False
