import json
import os
import tempfile

os.environ["TR_DATA_DIR"] = tempfile.mkdtemp()
os.environ["TR_ADMIN_EMAIL"] = "admin@test.example"
os.environ["TR_ADMIN_PASSWORD"] = "admin-password-1"
os.environ.pop("DATABASE_URL", None)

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
