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
    base = {"id": "p2", "name": "VO project", "hours": 100, "deptHours": {"Architecture": 100}, "vos": []}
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
