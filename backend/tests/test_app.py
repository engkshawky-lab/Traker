import json
import os
import tempfile

os.environ["TR_DATA_DIR"] = tempfile.mkdtemp()
os.environ["TR_ADMIN_EMAIL"] = "admin@test.example"
os.environ["TR_ADMIN_PASSWORD"] = "admin-password-1"
os.environ.pop("DATABASE_URL", None)
if os.environ.get("TR_TEST_DATABASE_URL"):  # run the same tests against Postgres
    os.environ["DATABASE_URL"] = os.environ["TR_TEST_DATABASE_URL"]

from fastapi.testclient import TestClient  # noqa: E402

from app import db  # noqa: E402
from app.main import app, hash_pw  # noqa: E402

H = {"X-Requested-With": "traker"}
SEED = json.load(open(os.path.join(os.path.dirname(__file__), "..", "..", "samples", "demo_seed.json"), encoding="utf-8"))
PW = "test-password-1"

with db.Session() as s:
    for coll in ("roster", "cards", "objectives", "okpis"):
        for k, v in SEED[coll].items():
            db.put_doc(s, coll, k, v)
    for u in SEED["users"]:
        s.add(db.User(email=u["email"], name=u["name"], password_hash=hash_pw(PW), role=u["role"], seat=u["seat"], must_change=False))
    s.commit()


def client(email, pw=PW):
    c = TestClient(app)
    r = c.post("/api/login", json={"email": email, "password": pw}, headers=H)
    assert r.status_code == 200, r.text
    return c


def put(c, coll, doc_id, data):
    return c.put(f"/api/doc/{coll}/{doc_id}", json=data, headers=H)


def test_login_required_and_wrong_password():
    c = TestClient(app)
    assert c.get("/api/state").status_code == 401
    assert c.post("/api/login", json={"email": "gm@demo.example", "password": "nope"}, headers=H).status_code == 401
    assert c.post("/api/login", json={"email": "gm@demo.example", "password": PW}).status_code == 400  # header missing


def test_leader_fills_team_kpis_and_engineer_sees_only_own():
    leader, eng1, eng2 = client("leader@demo.example"), client("engineer1@demo.example"), client("engineer2@demo.example")
    entry = {"seat": "arc-01", "periods": {"2027-01": {"vals": {"tasks-on-time": {"a": 95, "n": ""}}, "status": "final"}}}
    assert put(leader, "entries", "arc-01", entry).status_code == 200
    assert "arc-01" in eng1.get("/api/state").json()["data"]["entries"]
    assert "arc-01" not in eng2.get("/api/state").json()["data"]["entries"]
    # an engineer cannot write KPI results, not even their own
    assert put(eng1, "entries", "arc-01", entry).status_code == 403
    # a leader cannot fill their own card or another team's
    assert put(leader, "entries", "arc-lead", entry).status_code == 403
    assert put(leader, "entries", "str-lead", entry).status_code == 403
    # the other team's leader cannot read this team's results
    other = client("str-leader@demo.example")
    assert "arc-01" not in other.get("/api/state").json()["data"]["entries"]


def test_timesheet_own_only_and_locked_after_approval():
    leader, eng1, eng2 = client("leader@demo.example"), client("engineer1@demo.example"), client("engineer2@demo.example")
    week = {"entries": [{"id": "e1", "date": "2027-01-03", "p": "p1", "cat": "Modeling", "task": "Walls", "h": 8}], "status": "submitted", "at": "2027-01-07T10:00:00Z"}
    doc = {"seat": "arc-01", "weeks": {"2027-01-03": week}, "ot": [{"id": "o1", "date": "2027-01-05", "p": "p1", "h": 3, "why": "Deadline for package"}]}
    assert put(eng1, "time", "arc-01", doc).status_code == 200
    assert put(eng2, "time", "arc-01", doc).status_code == 403
    assert put(leader, "time", "arc-01", doc).status_code == 403
    # engineers cannot approve their own hours or overtime
    approval = {"seat": "arc-01", "weeks": {"2027-01-03": {"status": "approved", "at": "2027-01-08T10:00:00Z", "totals": {"p1": {"n": 8}}}},
                "ot": {"o1": {"status": "approved", "h": 3, "p": "p1"}}}
    assert put(eng1, "approvals", "arc-01", approval).status_code == 403
    assert put(leader, "approvals", "arc-01", approval).status_code == 200
    # after approval the week and the decided overtime request are locked
    changed = json.loads(json.dumps(doc))
    changed["weeks"]["2027-01-03"]["entries"][0]["h"] = 12
    assert put(eng1, "time", "arc-01", changed).status_code == 403
    changed = json.loads(json.dumps(doc))
    changed["ot"][0]["h"] = 9
    assert put(eng1, "time", "arc-01", changed).status_code == 403
    # a new week is still allowed
    more = json.loads(json.dumps(doc))
    more["weeks"]["2027-01-10"] = {"entries": [], "status": "draft", "at": "2027-01-11T10:00:00Z"}
    assert put(eng1, "time", "arc-01", more).status_code == 200
    assert "arc-01" in eng1.get("/api/state").json()["data"]["approvals"]
    assert "arc-01" not in eng2.get("/api/state").json()["data"]["approvals"]


def test_projects_and_rules_by_role():
    gm, leader, eng = client("gm@demo.example"), client("leader@demo.example"), client("engineer1@demo.example")
    project = {"id": "p1", "name": "Demo project", "hours": 1000, "members": ["arc-01"], "deliverables": [], "issues": []}
    assert put(eng, "projects", "p1", project).status_code == 403
    assert put(leader, "projects", "p1", project).status_code == 403
    assert put(gm, "projects", "p1", project).status_code == 200
    assert "p1" in eng.get("/api/state").json()["data"]["projects"]
    assert put(eng, "config", "main", {"cPenalty": 0}).status_code == 403
    assert put(gm, "config", "main", {"cPenalty": 2, "bimPenalty": 3, "weekHours": 40}).status_code == 200
    assert eng.delete("/api/doc/projects/p1", headers=H).status_code == 403


def test_objective_owner_updates_progress_but_not_target():
    leader, eng = client("leader@demo.example"), client("engineer1@demo.example")
    k = dict(SEED["okpis"]["k01"])
    k.update(actual="82%", status="At risk")
    assert put(eng, "okpis", "k01", k).status_code == 403
    assert put(leader, "okpis", "k01", k).status_code == 200
    k["target"] = "≥ 10%"
    assert put(leader, "okpis", "k01", k).status_code == 403


def test_user_management():
    admin, hr, eng = client("admin@test.example", "admin-password-1"), client("hr@demo.example"), client("engineer1@demo.example")
    assert eng.get("/api/users").status_code == 403
    r = hr.post("/api/users", json={"name": "New Person", "email": "new@demo.example", "role": "engineer", "seat": ""}, headers=H)
    assert r.status_code == 200 and len(r.json()["tempPassword"]) >= 10
    uid = r.json()["user"]["id"]
    # HR cannot grant Admin; a seat cannot be linked twice
    assert hr.patch(f"/api/users/{uid}", json={"role": "admin"}, headers=H).status_code == 403
    assert hr.patch(f"/api/users/{uid}", json={"seat": "arc-01"}, headers=H).status_code == 400
    # first sign-in forces a password change before any data is served
    new = client("new@demo.example", r.json()["tempPassword"])
    assert new.get("/api/state").status_code == 403
    assert new.post("/api/password", json={"current": r.json()["tempPassword"], "new": "short"}, headers=H).status_code == 400
    assert new.post("/api/password", json={"current": r.json()["tempPassword"], "new": "a-longer-password"}, headers=H).status_code == 200
    assert new.get("/api/state").status_code == 200
    # deactivating ends access at once
    assert admin.patch(f"/api/users/{uid}", json={"active": False}, headers=H).status_code == 200
    assert new.get("/api/state").status_code == 401
    assert "password_hash" not in json.dumps(admin.get("/api/users").json())


def test_hr_finance_and_self_service_rules():
    hr, gm, leader, eng1, eng2 = (client(e) for e in ("hr@demo.example", "gm@demo.example", "leader@demo.example", "engineer1@demo.example", "engineer2@demo.example"))
    # pay: HR writes; the person and HR read; colleagues and the team leader do not
    admin = client("admin@test.example", "admin-password-1")
    box = {"iv": "aaaa", "ct": "bbbb"}
    # pay: only encrypted records are accepted, only from HR or the accountant
    assert put(eng1, "pay", "arc-01", box).status_code == 403
    assert put(admin, "pay", "arc-01", box).status_code == 403
    assert put(hr, "pay", "arc-01", {"salary": 15000, "hourly": 85}).status_code == 403
    assert put(hr, "pay", "arc-01", box).status_code == 200
    # nobody without the passphrase roles receives pay records: not the admin, the leader or the person
    for c in (admin, eng1, eng2, leader):
        assert c.get("/api/state").json()["data"]["pay"] == {}
    assert hr.get("/api/state").json()["data"]["pay"] == {"arc-01": box}
    # the payroll passphrase record is set once; admins cannot set or replace it
    assert put(admin, "config", "paykey", {"salt": "x", "check": box}).status_code == 403
    assert put(hr, "config", "paykey", {"salt": "x", "check": box}).status_code == 200
    assert put(hr, "config", "paykey", {"salt": "y", "check": box}).status_code == 403
    assert put(gm, "config", "finance", {"rates": {"Seniors": 120}}).status_code == 403
    assert put(admin, "config", "finance", {"otPay": 1.35, "ratesEnc": box}).status_code == 403
    # finance: engineers neither read nor write budgets, invoices or rates
    assert put(gm, "finance", "p1", {"budget": 100000, "invoices": []}).status_code == 200
    assert put(gm, "config", "finance", {"otPay": 1.35, "overhead": 10, "ratesEnc": box}).status_code == 200
    assert put(eng1, "finance", "p1", {"budget": 1}).status_code == 403
    data = eng1.get("/api/state").json()["data"]
    assert data["finance"] == {} and "finance" not in data["config"]
    # company costs with no project are not shown to HR, who may see project finance
    assert put(gm, "finance", "company", {"expenses": [{"id": "e1", "supplier": "Landlord", "amount": 10}]}).status_code == 200
    assert set(hr.get("/api/state").json()["data"]["finance"]) == {"p1"}
    assert set(gm.get("/api/state").json()["data"]["finance"]) == {"p1", "company"}
    assert put(hr, "config", "main", {"cPenalty": 0}).status_code == 403
    assert put(hr, "config", "org", {"leaveDays": 21}).status_code == 200
    # leave: own requests only, the leader decides, a decided request is locked
    req = {"requests": [{"id": "r1", "type": "Annual leave", "from": "2027-02-01", "to": "2027-02-02", "days": 2}]}
    assert put(eng2, "leave", "arc-01", req).status_code == 403
    assert put(eng1, "leave", "arc-01", req).status_code == 200
    assert put(eng1, "leaveapp", "arc-01", {"items": {"r1": {"status": "approved"}}}).status_code == 403
    assert put(leader, "leaveapp", "arc-01", {"items": {"r1": {"status": "approved"}}}).status_code == 200
    req["requests"][0]["days"] = 20
    assert put(eng1, "leave", "arc-01", req).status_code == 403
    # appraisals follow the reporting line
    ap = {"periods": {"2027-H1": {"scores": {"Quality of work": 4}}}}
    assert put(eng1, "appraisals", "arc-01", ap).status_code == 403
    assert put(leader, "appraisals", "arc-01", ap).status_code == 200
    assert put(leader, "appraisals", "arc-lead", ap).status_code == 403


def test_tickets_and_delegation():
    hr, leader, other, eng1, eng2 = (client(e) for e in ("hr@demo.example", "leader@demo.example", "str-leader@demo.example", "engineer1@demo.example", "engineer2@demo.example"))
    uid = eng1.get("/api/me").json()["id"]
    ticket = {"type": "IT", "title": "Laptop", "status": "Open", "by": uid, "byName": "x", "replies": []}
    assert put(eng1, "tickets", "t1", dict(ticket, by=uid + 99)).status_code == 403  # cannot raise as someone else
    assert put(eng1, "tickets", "t1", ticket).status_code == 200
    assert "t1" not in eng2.get("/api/state").json()["data"]["tickets"]
    assert "t1" in hr.get("/api/state").json()["data"]["tickets"]
    assert put(eng1, "tickets", "t1", dict(ticket, status="Closed")).status_code == 403  # only a handler changes status
    assert put(hr, "tickets", "t1", dict(ticket, status="Resolved")).status_code == 200
    # delegation: the structural leader gains the architecture team only while the delegation is in force
    entry = {"seat": "arc-02", "periods": {}}
    assert put(other, "entries", "arc-02", entry).status_code == 403
    assert put(eng1, "delegations", "arc-lead", {"to": "arc-01", "start": "2000-01-01", "end": "2999-01-01"}).status_code == 403
    assert put(leader, "delegations", "arc-lead", {"to": "str-lead", "start": "2000-01-01", "end": "2999-01-01"}).status_code == 200
    assert put(other, "entries", "arc-02", entry).status_code == 200
    assert put(leader, "delegations", "arc-lead", {"to": "str-lead", "start": "2000-01-01", "end": "2000-01-02"}).status_code == 200
    assert put(other, "entries", "arc-02", entry).status_code == 403
    # sign-in log is for admins
    assert hr.get("/api/logins").status_code == 403
    assert client("admin@test.example", "admin-password-1").get("/api/logins").status_code == 200


def test_seed_upload_is_admin_only():
    admin, hr = client("admin@test.example", "admin-password-1"), client("hr@demo.example")
    seed = {"roster": {"x-1": {"id": "x-1", "name": "Loaded Seat", "title": "T", "team": "Architecture", "manager": None, "vacant": True}}, "cards": {}}
    assert hr.post("/api/seed", json=seed, headers=H).status_code == 403
    assert admin.post("/api/seed", json={"roster": {"bad id!": {}}}, headers=H).status_code == 400
    assert admin.post("/api/seed", json=seed, headers=H).json()["roster"] == 1
    assert "x-1" in hr.get("/api/state").json()["data"]["roster"]


def test_variation_orders_and_justifications():
    from types import SimpleNamespace
    from app.perms import can_write
    gm, leader, eng = client("gm@demo.example"), client("leader@demo.example"), client("engineer1@demo.example")
    pm = SimpleNamespace(role="pm", seat="pm-01", id=99)
    base = {"id": "p2", "name": "VO project", "hours": 100, "deptHours": {"Architecture": 100}, "depts": ["Architecture"], "members": ["arc-01"], "vos": []}
    pending = dict(base, vos=[{"id": "v1", "hours": 20, "status": "Pending"}])
    approved = dict(base, vos=[{"id": "v1", "hours": 20, "status": "Approved"}])
    # a project manager may submit a VO but not approve it; an executive may
    assert can_write(pm, "projects", "p2", pending, base, {"roster": {}})
    assert not can_write(pm, "projects", "p2", approved, pending, {"roster": {}})
    assert not can_write(pm, "projects", "p2", dict(approved, vos=[{"id": "v1", "hours": 90, "status": "Approved"}]), approved, {"roster": {}})
    assert can_write(pm, "projects", "p2", dict(approved, name="Renamed"), approved, {"roster": {}})
    assert put(gm, "projects", "p2", approved).status_code == 200
    # justifications: team leaders send their own, append only; engineers cannot
    j1 = {"dept": "Architecture", "role": "leader", "seat": "arc-lead", "text": "Client added two floors", "used": 120, "budget": 100}
    assert put(eng, "projlog", "p2", {"justifications": [dict(j1, seat="arc-01")]}).status_code == 403
    assert put(leader, "projlog", "p2", {"justifications": [dict(j1, seat="str-lead")]}).status_code == 403
    assert put(leader, "projlog", "p2", {"justifications": [j1]}).status_code == 200
    assert put(leader, "projlog", "p2", {"justifications": []}).status_code == 403
    assert "p2" in eng.get("/api/state").json()["data"]["projlog"]


def test_only_the_top_seat_records_its_own_kpis():
    from types import SimpleNamespace
    from app import perms
    ctx = {"roster": {"ceo": {"manager": None}, "coo": {"manager": "ceo"}, "x": {"manager": "coo"}}, "delegations": {}}
    ceo = SimpleNamespace(role="admin", seat="ceo")
    coo = SimpleNamespace(role="executive", seat="coo")
    assert perms._manages(ceo, "ceo", ctx, own_ok=True)
    assert not perms._manages(coo, "coo", ctx, own_ok=True)  # the COO's KPIs are filled by the CEO
    assert perms._manages(coo, "x", ctx, own_ok=True)
    assert perms._manages(ceo, "coo", ctx)


def test_project_delete_rules():
    from types import SimpleNamespace
    from app import perms
    ctx = {"roster": {}, "delegations": {}}
    old = {"pm": "pm-seat", "vos": []}
    assert perms.can_write(SimpleNamespace(role="executive", seat="x"), "projects", "p1", None, old, ctx)
    assert perms.can_write(SimpleNamespace(role="pm", seat="pm-seat"), "projects", "p1", None, old, ctx)
    assert not perms.can_write(SimpleNamespace(role="pm", seat="other"), "projects", "p1", None, old, ctx)
    assert not perms.can_write(SimpleNamespace(role="doc_control", seat="d"), "projects", "p1", None, old, ctx)


def test_password_reset_by_email(monkeypatch):
    from app import main
    c = TestClient(app)
    # without mail settings the feature says so instead of pretending to send
    monkeypatch.delenv("MAIL_FROM", raising=False)
    monkeypatch.delenv("SMTP_HOST", raising=False)
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    assert c.post("/api/forgot", json={"email": "engineer2@demo.example"}, headers=H).status_code == 503
    sent = []
    monkeypatch.setenv("MAIL_FROM", "noreply@test.example")
    monkeypatch.setenv("SMTP_HOST", "smtp.test.example")
    monkeypatch.setattr(main, "send_mail", lambda to, subj, text: sent.append((to, text)))
    # an unknown email gets the same answer and no mail
    assert c.post("/api/forgot", json={"email": "nobody@demo.example"}, headers=H).status_code == 200
    assert sent == []
    assert c.post("/api/forgot", json={"email": "engineer2@demo.example"}, headers=H).status_code == 200
    assert sent and sent[0][0] == "engineer2@demo.example"
    token = sent[0][1].split("?reset=")[1].split()[0]
    assert c.post("/api/reset", json={"token": token, "new": "short"}, headers=H).status_code == 400
    r = c.post("/api/reset", json={"token": token, "new": "brand-new-password-9"}, headers=H)
    assert r.status_code == 200 and r.json()["email"] == "engineer2@demo.example"
    # the link works once, and the new password signs in
    assert c.post("/api/reset", json={"token": token, "new": "another-password-99"}, headers=H).status_code == 400
    assert c.post("/api/reset", json={"token": "forged", "new": "another-password-99"}, headers=H).status_code == 400
    client("engineer2@demo.example", "brand-new-password-9")


def ver(c, coll, doc_id):
    return c.get("/api/state").json()["versions"][coll].get(doc_id, "none")


def put_at(c, coll, doc_id, data, version):
    return c.put(f"/api/doc/{coll}/{doc_id}", json=data, headers={**H, "X-Base-Version": version})


def test_a_stale_save_is_refused_and_returns_the_saved_copy():
    gm, admin = client("gm@demo.example"), client("admin@test.example", "admin-password-1")
    p = {"id": "c1", "name": "Shared", "hours": 10, "members": [], "deliverables": []}
    assert put_at(gm, "projects", "c1", p, "none").status_code == 200
    assert put_at(admin, "projects", "c1", p, "none").status_code == 409  # created meanwhile
    v = ver(gm, "projects", "c1")
    r = put_at(gm, "projects", "c1", {**p, "hours": 20}, v)
    assert r.status_code == 200 and r.json()["version"] != v
    late = put_at(admin, "projects", "c1", {**p, "name": "Late"}, v)
    assert late.status_code == 409 and late.json()["current"]["hours"] == 20 and late.json()["by"]
    assert admin.delete("/api/doc/projects/c1", headers={**H, "X-Base-Version": v}).status_code == 409
    assert put_at(admin, "projects", "c1", {**p, "name": "Late", "hours": 20}, late.json()["version"]).status_code == 200
    # saving after someone deleted it
    v = ver(gm, "projects", "c1")
    assert admin.delete("/api/doc/projects/c1", headers={**H, "X-Base-Version": v}).status_code == 200
    gone = put_at(gm, "projects", "c1", p, v)
    assert gone.status_code == 409 and gone.json()["current"] is None


def test_sync_sends_only_what_changed():
    gm = client("gm@demo.example")
    put(gm, "projects", "s1", {"id": "s1", "name": "One", "members": []})
    full = gm.get("/api/state").json()
    r = gm.post("/api/sync", json={"known": full["versions"]}, headers=H).json()
    assert r["data"] == {} and r["versions"] == full["versions"]
    put(gm, "projects", "s1", {"id": "s1", "name": "Two", "members": []})
    r = gm.post("/api/sync", json={"known": full["versions"]}, headers=H).json()
    assert r["data"] == {"projects": {"s1": {"id": "s1", "name": "Two", "members": []}}}
    gm.delete("/api/doc/projects/s1", headers=H)
    assert "s1" not in gm.post("/api/sync", json={"known": r["versions"]}, headers=H).json()["versions"]["projects"]


def test_people_see_only_their_projects():
    with db.Session() as s:  # an earlier test changes this password
        s.query(db.User).filter(db.User.email == "engineer2@demo.example").update({"password_hash": hash_pw(PW)})
        s.commit()
    gm, lead, slead, eng1, eng2, hr = (client(f"{n}@demo.example") for n in ("gm", "leader", "str-leader", "engineer1", "engineer2", "hr"))
    put(gm, "projects", "v1", {"id": "v1", "name": "Arch only", "depts": ["Architecture"], "members": ["arc-01"], "pm": "gm"})
    put(gm, "projects", "v2", {"id": "v2", "name": "By task", "depts": ["Structural"], "members": []})
    for pid in ("v1", "v2"):
        put(gm, "tasks", pid, {"tasks": []})

    def seen(c, coll="projects"):
        return {k for k in c.get("/api/state").json()["data"][coll] if k in ("v1", "v2")}
    assert seen(gm) == seen(hr) == {"v1", "v2"}
    assert seen(lead) == seen(eng1) == {"v1"} and seen(slead) == {"v2"} and seen(eng2) == set()
    assert seen(eng1, "tasks") == {"v1"} and seen(eng2, "tasks") == set()
    # hidden projects cannot be written, or probed through a stale save
    assert put(lead, "tasks", "v2", {"tasks": [{"id": "x", "name": "n"}]}).status_code == 403
    r = put_at(lead, "tasks", "v2", {"tasks": []}, "none")
    assert r.status_code == 403 and "current" not in r.json()
    assert put(lead, "tasks", "v1", {"tasks": [{"id": "x", "name": "n"}]}).status_code == 200
    # being given a task opens the project
    put(gm, "tasks", "v2", {"tasks": [{"id": "t", "name": "Check", "assignee": "arc-02"}]})
    assert seen(eng2) == {"v2"}
    # time already logged keeps the project's name after leaving it
    put(eng2, "time", "arc-02", {"seat": "arc-02", "weeks": {"2027-02-07": {"status": "draft", "entries": [{"p": "v1", "h": 2, "date": "2027-02-07"}]}}, "ot": []})
    assert eng2.get("/api/state").json()["projectNames"] == {"v1": "Arch only"}


def test_change_log_and_restore():
    admin, gm, lead, eng, hr = client("admin@test.example", "admin-password-1"), *(client(f"{n}@demo.example") for n in ("gm", "leader", "engineer1", "hr"))
    d = [{"name": "A-101", "dept": "Architecture", "status": "Planned"}, {"name": "A-102", "status": "Planned"}]
    put(gm, "projects", "h1", {"id": "h1", "name": "Logged", "members": [], "deliverables": d})
    put(gm, "projects", "h1", {"id": "h1", "name": "Logged", "members": [], "deliverables": [{**d[0], "status": "Issued"}]})
    rows = [r for r in admin.get("/api/history?coll=projects").json()["rows"] if r["doc"] == "h1"]
    assert [r["action"] for r in rows] == ["changed", "created"] and rows[0]["label"] == "Logged" and rows[0]["by"]
    assert "deliverables: removed A-102" in rows[0]["summary"] and "status: Planned → Issued" in rows[0]["summary"]
    assert rows[0]["canRestore"] and not rows[1]["canRestore"]
    for c in (lead, eng, hr):
        assert c.get("/api/history").status_code == 403
    assert gm.get("/api/history").status_code == 200
    assert gm.post(f"/api/history/{rows[0]['id']}/restore", headers=H).status_code == 403
    assert admin.post(f"/api/history/{rows[0]['id']}/restore", headers=H).status_code == 200
    assert len(gm.get("/api/state").json()["data"]["projects"]["h1"]["deliverables"]) == 2
    # a deleted project comes back
    gm.delete("/api/doc/projects/h1", headers=H)
    last = [r for r in admin.get("/api/history?q=logged").json()["rows"] if r["doc"] == "h1"][0]
    assert last["action"] == "deleted" and admin.post(f"/api/history/{last['id']}/restore", headers=H).status_code == 200
    assert "h1" in gm.get("/api/state").json()["data"]["projects"]
    # an unchanged save adds nothing; autosaves by one person make one row
    n = len(admin.get("/api/history").json()["rows"])
    put(gm, "projects", "h1", gm.get("/api/state").json()["data"]["projects"]["h1"])
    assert len(admin.get("/api/history").json()["rows"]) == n
    for a in (10, 20, 30):
        put(lead, "entries", "arc-02", {"seat": "arc-02", "periods": {"2027-03": {"vals": {"k": {"a": a}}}}})
    got = [r for r in admin.get("/api/history?coll=entries").json()["rows"] if r["doc"] == "arc-02"]
    assert len(got) <= 2 and "empty → 30" in got[0]["summary"]
    # pay: logged as changed, never readable or restorable
    put(hr, "pay", "arc-01", {"iv": "SECRETIV", "ct": "SECRETCT"})
    put(hr, "pay", "arc-01", {"iv": "SECRETIV2", "ct": "SECRETCT2"})
    r = admin.get("/api/history?coll=pay")
    assert r.json()["rows"] and "SECRET" not in r.text and not any(x["canRestore"] for x in r.json()["rows"])
    assert admin.post(f"/api/history/{r.json()['rows'][0]['id']}/restore", headers=H).status_code == 404


def test_only_recent_copies_are_kept():
    gm = client("gm@demo.example")
    for i in range(35):
        put(gm, "projects", "k1", {"id": "k1", "name": "Many", "hours": i + 1})
    with db.Session() as s:
        rows = s.query(db.DocHistory).filter(db.DocHistory.doc_id == "k1").all()
        assert len(rows) == 35 and sum(r.before is not None for r in rows) == 30


def test_backup_has_no_passwords_or_pay():
    admin, gm = client("admin@test.example", "admin-password-1"), client("gm@demo.example")
    put(gm, "projects", "b1", {"id": "b1", "name": "In backup"})
    assert gm.get("/api/backups").status_code == 403 and gm.get("/api/backups/now").status_code == 403
    r = admin.get("/api/backups/now")
    j = r.json()
    assert j["docs"]["projects"]["b1"]["name"] == "In backup" and len(j["users"]) >= 6
    assert "password" not in r.text.lower() and "SECRET" not in r.text and "pay" not in j["docs"]
    days = admin.get("/api/backups").json()["days"]
    assert days and admin.get("/api/backups/" + days[0]["day"]).json()["docs"]["roster"]
    assert admin.get("/api/backups/1999-01-01").status_code == 404
    # the file loads back: a lost project returns
    import restore
    gm.delete("/api/doc/projects/b1", headers=H)
    path = os.path.join(os.environ["TR_DATA_DIR"], "backup.json")
    json.dump(j, open(path, "w", encoding="utf-8"))
    assert restore.load(path)[1] == 0
    assert gm.get("/api/state").json()["data"]["projects"]["b1"]["name"] == "In backup"


def test_a_project_holds_thousands_of_drawings():
    gm = client("gm@demo.example")
    items = [{"no": f"SEC-ARC-{i:05d}", "title": "General arrangement plan, level and zone " + str(i), "kind": "Drawing", "rev": "R01", "code": "B",
              "comments": "", "link": "https://example.com/files/drawing-" + str(i), "codeDate": "2027-01-01"} for i in range(5000)]
    subs = [{"name": f"Submittal {n}", "dept": "Architecture", "items": items[n * 50:n * 50 + 50]} for n in range(100)]
    assert put(gm, "projects", "big", {"id": "big", "name": "Big", "deliverables": subs}).status_code == 200
    r = gm.get("/api/state")
    assert r.headers["content-encoding"] == "gzip"
    gm.delete("/api/doc/projects/big", headers=H)
    assert put(gm, "config", "main", {"announcement": "x" * 400_000}).status_code == 413


def test_resource_plan_permissions():
    gm, lead, eng, other = client("gm@demo.example"), client("leader@demo.example"), client("engineer1@demo.example"), client("str-leader@demo.example")
    put(gm, "projects", "ra", {"id": "ra", "name": "Arch job", "depts": ["Architecture"], "members": []})
    put(gm, "projects", "rs", {"id": "rs", "name": "Struct job", "depts": ["Structural"], "members": []})
    row = {"id": "r1", "p": "ra", "from": "2027-01-03", "to": "2027-02-04", "pct": 60, "note": ""}
    assert "ra" not in eng.get("/api/state").json()["data"]["projects"]
    # a leader plans their own people, on projects they can open; nobody plans themselves
    assert put(lead, "alloc", "arc-01", {"rows": [row]}).status_code == 200
    assert put(lead, "alloc", "arc-01", {"rows": [row, {**row, "id": "r2", "p": "rs"}]}).status_code == 403
    for c, seat in ((lead, "arc-lead"), (eng, "arc-01"), (other, "arc-01"), (lead, "str-lead")):
        assert put(c, "alloc", seat, {"rows": []}).status_code == 403
    # incomplete rows are refused
    for bad in ({"pct": 0}, {"pct": 101}, {"pct": "60"}, {"pct": True}, {"to": "2027-01-01"}, {"from": "soon"}, {"p": "gone"}, {"id": ""}):
        assert put(gm, "alloc", "arc-01", {"rows": [{**row, **bad}]}).status_code == 403, bad
    assert put(gm, "alloc", "arc-01", {"rows": [row, row]}).status_code == 403
    # the person sees their own plan and the project they were planned on; colleagues and other leaders do not
    j = eng.get("/api/state").json()["data"]
    assert j["alloc"]["arc-01"]["rows"][0]["pct"] == 60 and "ra" in j["projects"]
    assert "arc-01" not in client("engineer2@demo.example").get("/api/state").json()["data"]["alloc"]
    assert "arc-01" not in other.get("/api/state").json()["data"]["alloc"]
    # a row on a project the leader cannot open may stay as it is while they change their own
    assert put(gm, "alloc", "arc-01", {"rows": [row, {**row, "id": "r2", "p": "rs", "pct": 20}]}).status_code == 200
    assert put(lead, "alloc", "arc-01", {"rows": [{**row, "pct": 70}, {**row, "id": "r2", "p": "rs", "pct": 20}]}).status_code == 200
    gm.delete("/api/doc/alloc/arc-01", headers=H)
    for p in ("ra", "rs"):
        gm.delete("/api/doc/projects/" + p, headers=H)


def test_planners_see_when_people_are_away_but_not_why():
    with db.Session() as s:
        s.add(db.User(email="planner@demo.example", name="Planner", password_hash=hash_pw(PW), role="pm", seat="str-lead", must_change=False))
        s.commit()
    eng, lead, pm = client("engineer1@demo.example"), client("leader@demo.example"), client("planner@demo.example")
    old = eng.get("/api/state").json()["data"]
    reqs = ((old["leave"].get("arc-01") or {}).get("requests") or [])
    new = [{"id": "aw1", "type": "Sick leave", "from": "2027-03-07", "to": "2027-03-09", "reason": "private matter"},
           {"id": "aw2", "type": "Annual leave", "from": "2027-04-04", "to": "2027-04-05", "reason": ""}]
    assert put(eng, "leave", "arc-01", {"requests": reqs + new}).status_code == 200
    items = ((old["leaveapp"].get("arc-01") or {}).get("items") or {})
    assert put(lead, "leaveapp", "arc-01", {"items": {**items, "aw1": {"status": "approved"}}}).status_code == 200
    r = pm.get("/api/state")
    assert ["2027-03-07", "2027-03-09"] in r.json()["away"]["arc-01"] and "2027-04-04" not in r.text
    assert "private matter" not in r.text and "arc-01" not in r.json()["data"]["leave"]
    assert eng.get("/api/state").json()["away"] == {}
    assert put(pm, "config", "holidays", {"list": []}).status_code == 200 and put(lead, "config", "holidays", {"list": []}).status_code == 403


def test_overview_colours_and_access():
    import datetime
    from app import report
    today = datetime.date(2027, 3, 14)  # a Sunday
    P = {"name": "Tower", "code": "T", "status": "active", "start": "2027-01-01", "end": "2027-12-31", "hours": 100, "pm": "gm"}
    docs = {"roster": {"a": {"name": "Ann", "card": "x"}}, "projects": {
        "red": {**P, "deliverables": [{"name": "D1", "due": "2027-02-01", "status": "Planned"}], "vos": [{"id": "v", "hours": 5}]},
        "ok": {**P, "deliverables": [{"name": "D1", "due": "2027-03-10", "status": "Issued", "issued": "2027-03-09", "code": "A", "codeDate": "2027-03-11"}, {"name": "D2", "due": "2027-04-01", "status": "Planned"}]},
        "empty": {"name": "New", "status": "active"}, "old": {**P, "status": "closed", "end": "2026-01-01"}},
        "approvals": {"a": {"weeks": {"w": {"status": "approved", "totals": {"ok": {"n": 40}, "red": {"n": 90}}}}, "ot": {"o": {"status": "approved", "p": "red", "h": 10}}}},
        "finance": {"ok": {"contract": {"value": 1000}, "invoices": [{"id": "1", "amount": 100, "vat": 14, "wht": 3, "ret": 5, "date": "2027-01-01", "due": "2027-03-01", "payments": [{"date": "2027-03-08", "amount": 6}]}]}},
        "time": {"a": {"weeks": {"2027-03-07": {"status": "draft", "entries": [{"date": "2027-03-08", "h": 8, "p": "ok"}]}}}},
        "alloc": {"a": {"rows": [{"p": "ok", "from": "2027-03-14", "to": "2027-04-14", "pct": 60}, {"p": "red", "from": "2027-03-20", "to": "2027-04-14", "pct": 60}, {"p": "old", "from": "2027-03-14", "to": "2027-04-14", "pct": 90}]}}}
    r = report.build(docs, today)
    p = {x["id"]: x for x in r["projects"]}
    assert "old" not in p and p["empty"]["overall"] == "" and r["projects"][0]["id"] == "red"
    assert [p["red"][k]["s"] for k in report.AREAS] == ["bad", "bad", "", ""]  # 90 h + 10 h overtime counted twice = 110%
    assert [p["ok"][k]["s"] for k in report.AREAS] == ["good", "good", "warn", "good"]
    assert "EGP 100," in p["ok"]["money"]["t"] and r["week"]["overdue"] == 100 and r["week"]["received"] == 6 and r["week"]["billed"] == 0
    assert (r["week"]["hours"], r["week"]["loggers"], r["week"]["sent"]) == (8, 1, 1)
    texts = " | ".join(t["text"] for t in r["todo"])
    assert "1 variation order" in texts and "1 person planned over 100%" in texts and "February are final for 0 of 1" in texts
    docs["projects"]["red"]["deliverables"][0]["status"] = "Issued"
    docs["projects"]["red"]["name"] = "<b>x</b>"
    r2 = report.build(docs, today + datetime.timedelta(days=7), r)
    assert [(c["id"], c["area"], c["from"], c["to"]) for c in r2["changed"]] == [("red", "time", "bad", "good")]
    assert "<b>x</b>" not in report.as_html(r2, "https://x.example") and "red to green" in report.as_text(r2)
    assert report.build({}, today)["projects"] == [] and report.as_html(report.build({}, today))
    for email, code in (("gm@demo.example", 200), ("leader@demo.example", 403), ("engineer1@demo.example", 403), ("hr@demo.example", 403)):
        assert client(email).get("/api/overview").status_code == code


def test_weekly_report_is_sent_once(monkeypatch):
    import datetime
    from app import main
    out = []
    fail = {"on": True}

    def mail(to, subject, text, html=""):
        if fail["on"]:
            raise OSError("down")
        out.append((to, subject, html))
    monkeypatch.setattr(main, "send_mail", mail)
    gm, lead = client("gm@demo.example"), client("leader@demo.example")
    sun = datetime.date(2027, 5, 2)
    assert main.run_weekly(sun) == "kept" and main.run_weekly(sun) == "kept"
    people = gm.get("/api/overview").json()["people"]
    me = next(p["id"] for p in people if p["email"] == "gm@demo.example")
    assert all(p["email"] != "leader@demo.example" for p in people)
    assert put(lead, "config", "report", {"on": True}).status_code == 403
    with db.Session() as s:
        leader = s.query(db.User).filter_by(email="leader@demo.example").one().id
    assert put(gm, "config", "report", {"on": True, "day": 2, "to": [me, leader], "url": "https://kpi.example"}).status_code == 200
    assert "report" not in lead.get("/api/state").json()["data"]["config"]
    assert main.run_weekly(datetime.date(2027, 5, 10)) == "not due"  # Monday, set to Tuesday
    assert "not set up" in main.run_weekly(datetime.date(2027, 5, 11))
    monkeypatch.setattr(main, "mail_ready", lambda: True)
    tue = datetime.date(2027, 5, 11)
    assert main.run_weekly(tue) == "failed" and main.run_weekly(tue) == "already handled"
    fail["on"] = False
    assert main.run_weekly(tue + datetime.timedelta(days=1)) == "sent"
    assert main.run_weekly(tue + datetime.timedelta(days=2)) == "already handled"
    # a team leader's account is ignored even if its number is in the list
    assert [x[0] for x in out] == ["gm@demo.example"] and "https://kpi.example/#ceo" in out[0][2]
    past = gm.get("/api/overview").json()["past"]
    assert past[0]["week"] == "2027-05-09" and past[0]["state"] == "sent" and gm.get("/api/overview/2027-05-09").json()["day"] == "2027-05-11"
    assert gm.post("/api/overview/test", headers=H).json() == {"emailed": "gm@demo.example"}
    gm.delete("/api/doc/config/report", headers=H)


def sub(sid, dept="Architecture", **kw):
    return {"id": sid, "name": "Sub " + sid, "dept": dept, "due": "2030-02-01", "status": "Planned", **kw}


def test_leader_records_only_their_departments_submittals():
    gm, lead, other, eng = (client(x + "@demo.example") for x in ("gm", "leader", "str-leader", "engineer1"))
    base = {"id": "ps", "name": "Subs", "code": "PS", "depts": ["Architecture", "Structural"], "members": ["arc-01"], "hours": 100, "vos": [],
            "deliverables": [{"name": "Old one", "dept": "Architecture", "due": "2030-01-10"}, {"name": "Slab", "dept": "Structural", "due": "2030-01-20", "items": [{"no": "S-1"}]},
                             {"name": "No date", "dept": "Architecture"}, {"name": "Late", "dept": "Architecture", "due": "2020-01-01"}]}
    assert put(gm, "projects", "ps", base).status_code == 200

    def now(c=lead):
        return c.get("/api/state").json()["data"]["projects"]["ps"]

    def tries(c, change):
        p = now(c)
        change(p, p["deliverables"])
        return put(c, "projects", "ps", p).status_code
    p = now()
    assert [d["id"] for d in p["deliverables"]] == ["d1", "d2", "d3", "d4"] and p["deliverables"][1]["items"][0]["id"] == "i1"
    # results on their own department: sent, code, comments, drawings
    assert tries(lead, lambda p, d: d[0].update(status="Issued", issued="2030-01-09", code="B", codeDate="2030-01-15", rev="R01", comments="Doors",
                                                action="Proceed with comments", items=[{"no": "A-1", "code": "B", "link": "https://x.example/a"}])) == 200
    # a missing date may be filled in; one that is set stays, and so do the name, the department and the submittal itself
    assert tries(lead, lambda p, d: d[2].update(due="2030-03-01")) == 200
    assert tries(lead, lambda p, d: d[2].update(due="2030-04-01")) == 403
    assert tries(lead, lambda p, d: d[3].update(due="2030-04-01")) == 403
    assert tries(lead, lambda p, d: d[0].update(name="Other")) == 403
    assert tries(lead, lambda p, d: d.pop(3)) == 403
    # nothing of another department, nor of the project, nor moved between departments
    assert tries(lead, lambda p, d: d[1].update(code="A")) == 403
    assert tries(lead, lambda p, d: d[1]["items"].append({"no": "S-2"})) == 403
    assert tries(lead, lambda p, d: d.pop(1)) == 403
    assert tries(lead, lambda p, d: d[1].update(dept="Architecture")) == 403
    assert tries(lead, lambda p, d: d[0].update(dept="Structural")) == 403
    assert tries(lead, lambda p, d: d.append(sub("n0", "Structural", by="arc-lead"))) == 403
    assert tries(lead, lambda p, d: p.update(hours=900)) == 403
    assert tries(lead, lambda p, d: p.update(members=["arc-01", "str-01"])) == 403
    assert tries(lead, lambda p, d: p.update(vos=[{"id": "v", "hours": 5}])) == 403
    # adding: signed by the leader, then theirs to correct or delete until it is sent
    assert tries(lead, lambda p, d: d.append(sub("n1"))) == 403
    assert tries(lead, lambda p, d: d.append(sub("n1", by="str-lead"))) == 403
    assert tries(lead, lambda p, d: d.append(sub("d2", by="arc-lead"))) == 403
    assert tries(lead, lambda p, d: d.extend([sub("n1", by="arc-lead"), sub("n2", by="arc-lead")])) == 200
    assert tries(lead, lambda p, d: d[4].update(due="2030-05-01", name="Renamed")) == 200
    assert tries(lead, lambda p, d: d.pop(5)) == 200
    assert tries(lead, lambda p, d: d[4].update(status="Issued", issued="2030-05-02")) == 200
    assert tries(lead, lambda p, d: d[4].update(due="2030-06-01")) == 403
    assert tries(lead, lambda p, d: d.pop(4)) == 403
    # bad values
    for bad in ({"code": "Z"}, {"issued": "soon"}, {"status": "Done"}, {"items": [{"no": "x", "link": "javascript:alert(1)"}]}, {"comments": "x" * 3000}, {"items": "x"}):
        assert tries(lead, lambda p, d: d[2].update(bad)) == 403, bad
    assert tries(lead, lambda p, d: d.append({**sub("n3", by="arc-lead"), "id": ["x"]})) == 403
    # the other leader works on the same project; engineers read only; a leader cannot create or delete a project
    assert tries(other, lambda p, d: d[1].update(status="Issued", issued="2030-01-19", code="C", codeDate="2030-01-25")) == 200
    assert tries(eng, lambda p, d: d[0].update(comments="x")) == 403
    assert put(lead, "projects", "ps-new", {**base, "id": "ps-new"}).status_code == 403
    assert lead.delete("/api/doc/projects/ps", headers=H).status_code == 403
    # who did what is in the change log, by name
    log = client("admin@test.example", "admin-password-1").get("/api/history?coll=projects").json()["rows"]
    said = " ".join(r["summary"] for r in log)
    assert "Slab › code: empty → C" in said and "deliverables: added Sub n1, Sub n2" in said and "removed Sub n2" in said
    # empty and missing are the same, so a copy tidied by another screen does not lock the leader out
    assert tries(lead, lambda p, d: (d[1].update(sub="", type="", comments=None), d[0].update(comments="Again"))) == 200
    assert gm.delete("/api/doc/projects/ps", headers=H).status_code == 200


def rfi(rid, by="", **kw):
    return {"id": rid, "no": "", "dir": "out", "subject": "Beam clash", "question": "Which level?", "dept": "Architecture", "status": "Open",
            "date": "2027-01-04", "due": "2027-01-11", "by": by, "files": [], **kw}


def test_rfis_by_role_and_numbering():
    gm, lead, eng, other, hr = (client(e + "@demo.example") for e in ("gm", "leader", "engineer1", "engineer2", "hr"))
    base = {"name": "RFI tower", "code": "T 9", "depts": ["Architecture"], "pm": "gm", "status": "active", "deliverables": []}
    assert put(gm, "projects", "rf1", {**base, "members": ["arc-01"]}).status_code == 200
    assert put(gm, "projects", "rf2", {**base, "code": "", "depts": ["Structural"], "members": []}).status_code == 200
    read = lambda c, p="rf1": c.get("/api/state").json()["data"]["rfis"].get(p)
    # an engineer on the project raises one; the server gives it a number
    assert put(eng, "rfis", "rf1", {"items": [rfi("a", "arc-01")]}).status_code == 200
    a = read(eng)["items"][0]
    assert a["no"] == "T9-RFI-001"
    # not in somebody else's name, not on a project they cannot open, not on one that does not exist
    assert put(eng, "rfis", "rf1", {"items": [a, rfi("b", "arc-lead")]}).status_code == 403
    assert put(eng, "rfis", "rf2", {"items": [rfi("a", "arc-01")]}).status_code == 403
    assert put(gm, "rfis", "nothere", {"items": [rfi("a", "gm")]}).status_code == 403
    assert read(client("str-leader@demo.example")) is None and read(hr)["items"] and put(hr, "rfis", "rf1", {"items": []}).status_code == 403
    # the leader adds one with its own number and one without
    b, d = rfi("b", "arc-lead", no="CON-77", dir="in", resp="arc-01"), rfi("d", "arc-lead")
    assert put(lead, "rfis", "rf1", {"items": [a, b, d]}).status_code == 200
    doc = read(lead)
    assert [r["no"] for r in doc["items"]] == ["T9-RFI-001", "CON-77", "T9-RFI-002"]
    a, b, d = doc["items"]
    # the engineer: may not change or remove the leader's, may answer the one they are responsible for, but not reword or close it
    assert put(eng, "rfis", "rf1", {"items": [a, b, {**d, "status": "Closed"}]}).status_code == 403
    assert put(eng, "rfis", "rf1", {"items": [a, b]}).status_code == 403
    assert put(eng, "rfis", "rf1", {"items": [a, {**b, "question": "other"}, d]}).status_code == 403
    assert put(eng, "rfis", "rf1", {"items": [a, {**b, "answer": "L3", "status": "Closed"}, d]}).status_code == 403
    assert put(eng, "rfis", "rf1", {"items": [a, {**b, "answer": "L3", "answerDate": "2027-01-06", "status": "Answered"}, d]}).status_code == 200
    # nor one of their own once it is closed; the leader may not delete it either
    b = read(lead)["items"][1]
    a2 = {**a, "status": "Closed"}
    assert put(lead, "rfis", "rf1", {"items": [a2, b, d]}).status_code == 200
    assert put(eng, "rfis", "rf1", {"items": [{**a2, "status": "Open"}, b, d]}).status_code == 403
    assert put(lead, "rfis", "rf1", {"items": [b, d]}).status_code == 403
    # a number is not used again after its RFI is deleted
    assert put(lead, "rfis", "rf1", {"items": [a2, b]}).status_code == 200
    assert put(gm, "rfis", "rf1", {"items": [a2, b, rfi("e", "gm")]}).status_code == 200
    assert read(gm)["items"][2]["no"] == "T9-RFI-003"
    # bad content
    for bad in ({"link": "javascript:alert(1)"}, {"due": "soon"}, {"status": "Done"}, {"subject": " "}, {"files": [{"id": "../x", "name": "a", "size": 1, "kind": "question"}]}, {"answer": 5}):
        assert put(gm, "rfis", "rf1", {"items": [a2, b, rfi("f", "gm", **bad)]}).status_code == 403, bad
    # late ones reach the company overview
    from app import report
    import datetime
    with db.Session() as s:
        todo = report.build(db.load_all(s)[0], datetime.date(2027, 1, 20))["todo"]
    assert any(t["tab"] == "rfis" and t["text"] == "1 RFI past the answer date: T 9 (1)" and t["sev"] == "bad" for t in todo), todo


def test_rfi_files(monkeypatch):
    import datetime
    from app import main, rfis
    gm, eng, other, hr = (client(e + "@demo.example") for e in ("gm", "engineer1", "engineer2", "hr"))
    monkeypatch.setattr(rfis, "PART", 1000)
    data = bytes(range(256)) * 9 + b"end"  # 2,307 bytes: three parts
    new = lambda c, **kw: c.post("/api/files", json={"project": "rf1", "name": "T9 plan.PDF", "size": len(data), **kw}, headers=H)
    f = new(eng).json()
    assert f["parts"] == 3 and f["part"] == 1000
    send = lambda c, n, raw: c.put(f"/api/files/{f['id']}/{n}", content=raw, headers=H)
    assert gm.get(f"/api/files/{f['id']}").status_code == 404  # not whole yet
    assert send(other, 0, data[:1000]).status_code == 404 and send(eng, 0, data[:999]).status_code == 400 and send(eng, 3, b"").status_code == 400
    assert send(eng, 0, data[:1500]).status_code == 413
    assert eng.put(f"/api/files/{f['id']}/0", content=data[:1000]).status_code == 400  # header missing
    assert [send(eng, n, data[n * 1000:n * 1000 + 1000]).json()["ready"] for n in (0, 2, 2, 1)] == [False, False, False, True]
    assert send(eng, 1, b"x" * 1000).json()["ready"] and b"".join(gm.get(f"/api/files/{f['id']}/{n}").content for n in range(3)) == data
    r = gm.get(f"/api/files/{f['id']}/0")
    assert r.headers["content-type"] == "application/octet-stream" and r.headers["content-disposition"] == "attachment"
    assert gm.get(f"/api/files/{f['id']}").json()["name"] == "T9 plan.PDF"
    # people who cannot open the project cannot fetch the file; HR reads, but adds nothing
    for c in (other, TestClient(app)):
        assert c.get(f"/api/files/{f['id']}").status_code in (401, 404) and c.get(f"/api/files/{f['id']}/0").status_code in (401, 404)
    assert hr.get(f"/api/files/{f['id']}/0").status_code == 200 and new(hr).status_code == 403
    assert new(other).status_code == 404 and new(eng, project="rf2").status_code == 404
    for bad, code in (({"name": "x.html"}, 400), ({"name": "x.exe"}, 400), ({"name": "noext"}, 400), ({"size": 0}, 400), ({"size": 26_000_000}, 413), ({"size": "9"}, 400)):
        assert new(eng, **bad).status_code == code, bad
    assert "/" not in new(eng, name="..\\../a/b.pdf").json()["name"]
    # the space for all files together
    monkeypatch.setenv("TR_FILES_LIMIT_MB", "0")
    assert new(eng).status_code == 507
    monkeypatch.delenv("TR_FILES_LIMIT_MB")
    # tidying: attached files stay; others go after 30 days, unfinished uploads after a day
    doc = gm.get("/api/state").json()["data"]["rfis"]["rf1"]
    doc["items"][0]["files"] = [{"id": f["id"], "name": f["name"], "size": len(data), "kind": "question", "by": "arc-01", "at": "2027-01-04"}]
    assert put(gm, "rfis", "rf1", doc).status_code == 200
    day = datetime.date(2027, 6, 1)
    later = lambda n: day + datetime.timedelta(days=n)
    assert main.sweep_files(day) == 0 and main.sweep_files(later(1)) == 1 and main.sweep_files(later(90)) == 0
    doc["items"][0]["files"] = []
    assert put(gm, "rfis", "rf1", doc).status_code == 200
    assert main.sweep_files(later(100)) == 0 and main.sweep_files(later(129)) == 0 and gm.get(f"/api/files/{f['id']}").status_code == 200
    assert main.sweep_files(later(130)) == 1 and gm.get(f"/api/files/{f['id']}").status_code == 404
    with db.Session() as s:
        assert s.query(db.FilePart).count() == 0
