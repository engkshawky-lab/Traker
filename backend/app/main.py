"""Traker: KPIs, projects, timesheets and objectives with role-based access."""
import datetime
import json
import os
import re
import secrets
import time

import bcrypt
import jwt
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError

from . import db, history, perms, report, rfis
from .db import Doc, Session, User

COOKIE = "tr_session"
TOKEN_HOURS = 12
MAX_BODY = 300_000
# one project holds all its submittals and drawings: about 5,000 drawings fit
MAX_DOC = {"projects": 1_500_000, "tasks": 600_000, "finance": 1_000_000, "rfis": 1_500_000}
ID_RE = re.compile(r"^[A-Za-z0-9_.:\-]{1,80}$")
EMAIL_RE = re.compile(r"^[^@\s]{1,100}@[^@\s]{1,100}\.[^@\s]{1,20}$")
FRONTEND = os.environ.get("TR_FRONTEND_DIR") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "frontend")


def secret_key():
    key = os.environ.get("TR_SECRET_KEY")
    if key:
        return key
    if db.SERVERLESS:
        raise RuntimeError("Set TR_SECRET_KEY in the host's environment variables: without it every server instance would sign sessions with a different key")
    path = os.path.join(db.DATA_DIR, "secret.key")
    if not os.path.exists(path):
        with open(path, "w") as f:
            f.write(secrets.token_urlsafe(48))
        os.chmod(path, 0o600)
    return open(path).read().strip()


SECRET = secret_key()
app = FastAPI(title="Traker", docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(GZipMiddleware, minimum_size=2000)


def hash_pw(pw):
    return bcrypt.hashpw(pw.encode()[:72], bcrypt.gensalt()).decode()


def check_pw(pw, hashed):
    try:
        return bcrypt.checkpw(pw.encode()[:72], hashed.encode())
    except ValueError:
        return False


def temp_password():
    return secrets.token_urlsafe(9)


def ensure_admin():
    """Create the first administrator from the environment when there are no users."""
    with Session() as s:
        if s.query(User).count():
            return
        email = (os.environ.get("TR_ADMIN_EMAIL") or "admin@example.com").lower()
        pw = os.environ.get("TR_ADMIN_PASSWORD")
        generated = not pw
        pw = pw or temp_password()
        s.add(User(email=email, name="Administrator", password_hash=hash_pw(pw), role="admin", must_change=generated))
        s.commit()
        if generated:
            print(f"[traker] First administrator created: {email} / {pw}  (shown once; you must change it at first sign-in)")


db.init()
ensure_admin()


@app.middleware("http")
async def security_headers(request: Request, call_next):
    if request.method in ("POST", "PUT", "PATCH", "DELETE") and request.url.path.startswith("/api/"):
        # the session cookie is SameSite=Lax; this header check also stops cross-site form posts
        if request.headers.get("x-requested-with") != "traker":
            return Response('{"detail":"Bad request"}', status_code=400, media_type="application/json")
    resp = await call_next(request)
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["X-Frame-Options"] = "DENY"
    resp.headers["Referrer-Policy"] = "same-origin"
    resp.headers["Content-Security-Policy"] = (
        "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
        "font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'none'")
    if request.url.path.startswith("/api/"):
        resp.headers["Cache-Control"] = "no-store"
    return resp


# ---------- sign-in ----------
_fails: dict[str, list[float]] = {}


def throttled(key):
    recent = [t for t in _fails.get(key, []) if time.time() - t < 600]
    _fails[key] = recent
    return len(recent) >= 8


def current_user(request: Request) -> User:
    token = request.cookies.get(COOKIE)
    if not token:
        raise HTTPException(401, "Sign in first")
    try:
        claims = jwt.decode(token, SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise HTTPException(401, "Sign in again")
    with Session() as s:
        u = s.get(User, claims.get("uid"))
    if not u or not u.active or u.pw_version != claims.get("pv"):
        raise HTTPException(401, "Sign in again")
    return u


def me_json(u: User):
    return {"id": u.id, "uid": u.id, "email": u.email, "name": u.name, "role": u.role, "roleName": perms.ROLES.get(u.role, u.role),
            "seat": u.seat or None, "mustChange": u.must_change}


def set_cookie(request: Request, response: Response, u: User):
    token = jwt.encode({"uid": u.id, "pv": u.pw_version, "exp": int(time.time()) + TOKEN_HOURS * 3600}, SECRET, algorithm="HS256")
    secure = request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https"
    response.set_cookie(COOKIE, token, max_age=TOKEN_HOURS * 3600, httponly=True, samesite="lax", secure=secure, path="/")


async def body_json(request: Request, limit: int = MAX_BODY):
    raw = await request.body()
    if len(raw) > limit:
        raise HTTPException(413, "Too large")
    try:
        data = json.loads(raw or b"{}")
    except ValueError:
        raise HTTPException(400, "Invalid JSON")
    if not isinstance(data, dict):
        raise HTTPException(400, "Expected an object")
    return data


@app.post("/api/login")
async def login(request: Request, response: Response):
    data = await body_json(request)
    email = str(data.get("email", "")).strip().lower()
    key = email + "|" + (request.client.host if request.client else "")
    if throttled(key):
        raise HTTPException(429, "Too many attempts. Try again in 10 minutes.")
    ip = request.client.host if request.client else ""
    with Session() as s:
        u = s.query(User).filter(User.email == email).first()
        ok = bool(u and u.active and check_pw(str(data.get("password", "")), u.password_hash))
        s.add(db.LoginLog(email=email[:200], ok=ok, ip=ip[:60]))
        if ok:
            u.last_login = db.now()
        s.commit()
        if not ok:
            _fails.setdefault(key, []).append(time.time())
            raise HTTPException(401, "Wrong email or password")
    _fails.pop(key, None)
    set_cookie(request, response, u)
    return me_json(u)


# ---------- password reset by email ----------
# A reset link carries a signed token: the account id, its password version and a 30-minute expiry.
# Setting a new password raises the version, so each link works once and older links stop working.
RESET_MINUTES = 30
_reset_log: dict[str, list[float]] = {}


def mail_ready():
    return bool(os.environ.get("RESEND_API_KEY") or os.environ.get("SMTP_HOST")) and bool(os.environ.get("MAIL_FROM"))


def send_mail(to, subject, text, html=""):
    sender = os.environ.get("MAIL_FROM", "")
    if os.environ.get("RESEND_API_KEY"):
        import urllib.request
        req = urllib.request.Request("https://api.resend.com/emails", method="POST",
                                     data=json.dumps({"from": sender, "to": [to], "subject": subject, "text": text, **({"html": html} if html else {})}).encode(),
                                     headers={"Authorization": "Bearer " + os.environ["RESEND_API_KEY"], "Content-Type": "application/json"})
        urllib.request.urlopen(req, timeout=15).read()
        return
    import smtplib
    from email.message import EmailMessage
    m = EmailMessage()
    m["From"], m["To"], m["Subject"] = sender, to, subject
    m.set_content(text)
    if html:
        m.add_alternative(html, subtype="html")
    port = int(os.environ.get("SMTP_PORT") or 587)
    cls = smtplib.SMTP_SSL if port == 465 else smtplib.SMTP
    with cls(os.environ["SMTP_HOST"], port, timeout=15) as srv:
        if port != 465:
            srv.starttls()
        if os.environ.get("SMTP_USER"):
            srv.login(os.environ["SMTP_USER"], os.environ.get("SMTP_PASS", ""))
        srv.send_message(m)


def app_url(request: Request):
    base = os.environ.get("APP_URL")
    if base:
        return base.rstrip("/")
    return f"{request.url.scheme}://{request.url.netloc}"


def reset_token(u: User):
    return jwt.encode({"rid": u.id, "pv": u.pw_version, "purpose": "reset", "exp": int(time.time()) + RESET_MINUTES * 60}, SECRET, algorithm="HS256")


def mail_reset_link(request: Request, u: User):
    link = app_url(request) + "/?reset=" + reset_token(u)
    send_mail(u.email, "WIDEVUES: reset your password",
              f"Hello {u.name},\n\nSomeone asked to reset the password for your WIDEVUES account ({u.email}).\n\n"
              f"Open this link within {RESET_MINUTES} minutes to choose a new password:\n{link}\n\n"
              "The link works once. If you did not ask for this, ignore this email; your password stays the same.\n")


@app.post("/api/forgot")
async def forgot(request: Request):
    data = await body_json(request, 2000)
    email = str(data.get("email", "")).strip().lower()
    if not mail_ready():
        raise HTTPException(503, "Password reset by email is not set up yet. Ask HR or an administrator to reset your password.")
    ip = request.client.host if request.client else ""
    now_t = time.time()
    for key in (ip, email):
        recent = [t for t in _reset_log.get(key, []) if now_t - t < 3600]
        if len(recent) >= 5:
            raise HTTPException(429, "Too many reset requests. Try again in an hour.")
        _reset_log[key] = recent + [now_t]
    with Session() as s:
        u = s.query(User).filter(User.email == email).first()
        if u and u.active:
            try:
                mail_reset_link(request, u)
            except Exception as e:  # do not reveal whether the account exists; log for the admin
                print(f"[traker] reset email to {email} failed: {e}")
    return {"ok": True}


@app.post("/api/reset")
async def reset_password(request: Request, response: Response):
    data = await body_json(request, 4000)
    new = str(data.get("new", ""))
    try:
        p = jwt.decode(str(data.get("token", "")), SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise HTTPException(400, "This reset link has expired or is not valid. Ask for a new one.")
    if p.get("purpose") != "reset":
        raise HTTPException(400, "This reset link is not valid.")
    if len(new) < 10:
        raise HTTPException(400, "Use at least 10 characters")
    with Session() as s:
        x = s.get(User, p.get("rid"))
        if not x or not x.active or x.pw_version != p.get("pv"):
            raise HTTPException(400, "This reset link has already been used or has expired. Ask for a new one.")
        x.password_hash, x.must_change, x.pw_version = hash_pw(new), False, x.pw_version + 1
        x.last_login = db.now()
        s.add(db.LoginLog(email=x.email[:200], ok=True, ip=(request.client.host if request.client else "")[:60]))
        s.commit()
        set_cookie(request, response, x)
        return me_json(x)


@app.post("/api/logout")
def logout(response: Response):
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}


@app.get("/api/me")
def me(u: User = Depends(current_user)):
    return me_json(u)


@app.post("/api/password")
async def change_password(request: Request, response: Response, u: User = Depends(current_user)):
    data = await body_json(request)
    new = str(data.get("new", ""))
    if not check_pw(str(data.get("current", "")), u.password_hash):
        raise HTTPException(400, "Current password is wrong")
    if len(new) < 10:
        raise HTTPException(400, "Use at least 10 characters")
    with Session() as s:
        x = s.get(User, u.id)
        x.password_hash, x.must_change, x.pw_version = hash_pw(new), False, x.pw_version + 1
        s.commit()
        set_cookie(request, response, x)
        return me_json(x)


# ---------- data ----------
def readable(s, u: User):
    """The documents this user may read, their versions, and the names of projects they logged time on but cannot open."""
    everything, versions = db.load_all(s)
    ctx = {k: everything.get(k, {}) for k in ("roster", "delegations", "projects", "tasks", "alloc")}
    out, vers = {}, {}
    for coll in perms.COLLECTIONS:
        out[coll] = {k: v for k, v in everything.get(coll, {}).items() if perms.can_read(u, coll, k, ctx, v)}
        vers[coll] = {k: versions[coll][k] for k in out[coll]}
    names = {}
    if ctx.get("visible") is not None:
        for t in out["time"].values():
            for e in [e for w in (t.get("weeks") or {}).values() for e in w.get("entries") or []] + (t.get("ot") or []):
                pid = e.get("p")
                if pid in ctx["projects"] and pid not in ctx["visible"]:
                    names[pid] = ctx["projects"][pid].get("name", "")
    return out, vers, names, perms.away(u, ctx, everything.get("leave", {}), everything.get("leaveapp", {}))


@app.get("/api/state")
def state(u: User = Depends(current_user)):
    if u.must_change:
        raise HTTPException(403, "Change your password first")
    with Session() as s:
        data, versions, names, away = readable(s, u)
    return {"me": me_json(u), "data": data, "versions": versions, "projectNames": names, "away": away}


@app.post("/api/sync")
async def sync(request: Request, u: User = Depends(current_user)):
    """As /api/state, but sends only the documents that differ from the versions the browser already holds."""
    if u.must_change:
        raise HTTPException(403, "Change your password first")
    known = (await body_json(request, 2_000_000)).get("known") or {}
    with Session() as s:
        data, versions, names, away = readable(s, u)
    data = {c: {k: v for k, v in docs.items() if (known.get(c) or {}).get(k) != versions[c][k]} for c, docs in data.items()}
    return {"data": {c: d for c, d in data.items() if d}, "versions": versions, "projectNames": names, "away": away}


RELATED = {"time": "approvals", "leave": "leaveapp"}


def load_ctx(s, coll=""):
    need = ["roster", "delegations"] + (["projects", "tasks", "alloc"] if coll in perms.BY_PROJECT or coll == "alloc" else [])
    return {c: db.load_collection(s, c) for c in need}


def check_target(coll, doc_id):
    if coll not in perms.COLLECTIONS or not ID_RE.match(doc_id):
        raise HTTPException(404, "Not found")


def conflict(s, u, coll, doc_id, row, ctx):
    """409: the record changed after this browser loaded it. Sends the saved copy so the browser can combine the two."""
    out = {"detail": "Someone else changed this record after you opened it", "version": "none", "current": None, "by": "", "at": ""}
    if row:
        data = db.parse(coll, row.data)
        if not perms.can_read(u, coll, doc_id, ctx, data):
            raise HTTPException(403, "Your role does not allow this change")
        who = s.get(User, row.updated_by) if row.updated_by else None
        out.update(version=db.version_of(row.updated_at), current=data, by=who.name if who else "", at=row.updated_at.isoformat() + "Z")
    return JSONResponse(out, status_code=409)


@app.put("/api/doc/{coll}/{doc_id}")
async def put_doc(coll: str, doc_id: str, request: Request, u: User = Depends(current_user)):
    check_target(coll, doc_id)
    if u.must_change:
        raise HTTPException(403, "Change your password first")
    new = await body_json(request, MAX_DOC.get(coll, MAX_BODY))
    base = request.headers.get("x-base-version")
    with Session() as s:
        row = db.lock_doc(s, coll, doc_id)
        ctx = load_ctx(s, coll)
        if base is not None and base != db.version_of(row.updated_at if row else None):
            return conflict(s, u, coll, doc_id, row, ctx)
        old = db.parse(coll, row.data) if row else None
        related = db.get_doc(s, RELATED[coll], doc_id) if coll in RELATED else None
        if not perms.can_write(u, coll, doc_id, new, old, ctx, related):
            raise HTTPException(403, "Your role does not allow this change")
        if coll == "rfis":
            rfis.number(new, old, ctx["projects"][doc_id].get("code"))
        try:
            version = db.put_doc(s, coll, doc_id, new, u)
            s.commit()
        except IntegrityError:  # two people created the same record at the same moment
            s.rollback()
            return conflict(s, u, coll, doc_id, s.get(Doc, (coll, doc_id)), ctx)
    return {"ok": True, "version": version}


@app.delete("/api/doc/{coll}/{doc_id}")
def delete_doc(coll: str, doc_id: str, request: Request, u: User = Depends(current_user)):
    check_target(coll, doc_id)
    base = request.headers.get("x-base-version")
    with Session() as s:
        row = db.lock_doc(s, coll, doc_id)
        if row is None:
            return {"ok": True}
        ctx = load_ctx(s, coll)
        if base is not None and base != db.version_of(row.updated_at):
            return conflict(s, u, coll, doc_id, row, ctx)
        if u.must_change or not perms.can_write(u, coll, doc_id, None, json.loads(row.data), ctx):
            raise HTTPException(403, "Your role does not allow this change")
        db.delete_doc(s, row, u)
        s.commit()
    return {"ok": True}


# ---------- files attached to RFIs ----------
def open_project(s, u, pid):
    if u.must_change:
        raise HTTPException(403, "Change your password first")
    ctx = load_ctx(s, "projects")
    if pid not in ctx["projects"] or not perms.sees_project(u, pid, ctx):
        raise HTTPException(404, "Not found")


def files_used(s):
    return int(s.query(func.coalesce(func.sum(db.StoredFile.size), 0)).scalar())


@app.post("/api/files")
async def new_file(request: Request, u: User = Depends(current_user)):
    """Step one of an upload: name and size. The browser then sends the content in parts."""
    data = await body_json(request, 5000)
    name = re.sub(r"[\x00-\x1f\x7f/\\\\\u200e\u200f\u202a-\u202e\u2066-\u2069]+", " ", str(data.get("name") or "")).strip()[-200:]
    size, pid = data.get("size"), str(data.get("project") or "")
    with Session() as s:
        open_project(s, u, pid)
        if u.role not in rfis.RAISE:
            raise HTTPException(403, "Your role does not allow adding files")
        if rfis.ext_of(name) not in rfis.EXT:
            raise HTTPException(400, "This type of file is not accepted. Use PDF, drawings, models, Office files, pictures or a ZIP.")
        if isinstance(size, bool) or not isinstance(size, int) or size < 1:
            raise HTTPException(400, "The file is empty")
        if size > rfis.MAX_FILE:
            raise HTTPException(413, f"The file is larger than {rfis.MAX_FILE // 1_000_000} MB. Keep it on SharePoint and paste its link in the RFI.")
        if files_used(s) + size > rfis.limit_bytes():
            raise HTTPException(507, "The space for files is full. Keep the file on SharePoint and paste its link in the RFI, and tell the administrator.")
        f = db.StoredFile(id=secrets.token_urlsafe(18), project=pid, name=name, size=size, parts=-(-size // rfis.PART), user_id=u.id)
        s.add(f)
        s.commit()
        return {"id": f.id, "name": name, "size": size, "part": rfis.PART, "parts": f.parts}


@app.put("/api/files/{fid}/{n}")
async def put_file_part(fid: str, n: int, request: Request, u: User = Depends(current_user)):
    raw = b""
    async for piece in request.stream():
        raw += piece
        if len(raw) > rfis.PART:
            raise HTTPException(413, "Too large")
    with Session() as s:
        f = s.get(db.StoredFile, fid)
        if not f or f.user_id != u.id or u.must_change:
            raise HTTPException(404, "Not found")
        if f.ready:
            return {"ready": True}
        if not 0 <= n < f.parts or len(raw) != min(rfis.PART, f.size - n * rfis.PART):
            raise HTTPException(400, "The file did not arrive whole. Try again.")
        old = s.get(db.FilePart, (fid, n))
        if old:
            old.data = raw
        else:
            s.add(db.FilePart(file_id=fid, n=n, data=raw))
        s.flush()
        f.ready = s.query(db.FilePart.n).filter(db.FilePart.file_id == fid).count() == f.parts
        s.commit()
        return {"ready": f.ready}


def file_for(s, u, fid):
    f = s.get(db.StoredFile, fid)
    if not f or not f.ready:
        raise HTTPException(404, "This file is not on the platform any more")
    open_project(s, u, f.project)
    return f


@app.get("/api/files/{fid}")
def file_info(fid: str, u: User = Depends(current_user)):
    with Session() as s:
        f = file_for(s, u, fid)
        return {"id": f.id, "name": f.name, "size": f.size, "parts": f.parts}


@app.get("/api/files/{fid}/{n}")
def get_file_part(fid: str, n: int, u: User = Depends(current_user)):
    with Session() as s:
        file_for(s, u, fid)
        part = s.get(db.FilePart, (fid, n))
        if not part:
            raise HTTPException(404, "Not found")
        # always a download, never shown as a page from this address
        return Response(part.data, media_type="application/octet-stream", headers={"Content-Disposition": "attachment", "Content-Encoding": "identity"})


def sweep_files(today=None):
    """Called every morning: removes uploads that were never finished or attached, and files whose RFI was deleted 30 days ago."""
    today = today or cairo_today()
    F, gone = db.StoredFile, 0
    with Session() as s:
        live = db.load_collection(s, "projects")
        used = {f.get("id") for pid, d in db.load_collection(s, "rfis").items() if pid in live for r in d.get("items") or [] for f in r.get("files") or []}
        for f in s.query(F).all():
            if f.id in used:
                f.lost = ""
            elif not f.lost:
                f.lost = today.isoformat()
            elif f.lost <= (today - datetime.timedelta(days=rfis.KEEP_LOST if f.ready else 1)).isoformat():
                s.query(db.FilePart).filter(db.FilePart.file_id == f.id).delete(synchronize_session=False)
                s.delete(f)
                gone += 1
        s.commit()
    return gone


SEED_COLLECTIONS = ("cards", "roster", "objectives", "okpis")


@app.post("/api/seed")
async def load_seed(request: Request, u: User = Depends(current_user)):
    """Load seats, KPI cards and objectives in one upload. Results, hours, projects and accounts are untouched."""
    if u.role != "admin" or u.must_change:
        raise HTTPException(403, "Only an Admin can load the seed file")
    seed = await body_json(request, 3_000_000)
    counts = {}
    with Session() as s:
        for coll in SEED_COLLECTIONS:
            docs = seed.get(coll) or {}
            if not isinstance(docs, dict):
                raise HTTPException(400, f"{coll} must be an object of documents")
            for doc_id, data in docs.items():
                if not ID_RE.match(str(doc_id)) or not isinstance(data, dict):
                    raise HTTPException(400, f"Bad entry in {coll}: {str(doc_id)[:40]}")
                db.put_doc(s, coll, doc_id, data, u, action="loaded from file")
            counts[coll] = len(docs)
        if not counts["roster"] and not counts["cards"]:
            raise HTTPException(400, "The file has no seats or KPI cards")
        s.commit()
    return counts


# ---------- users ----------
def user_json(x: User):
    return {"id": x.id, "email": x.email, "name": x.name, "role": x.role, "seat": x.seat or "", "active": x.active,
            "mustChange": x.must_change, "lastLogin": x.last_login.isoformat() if x.last_login else None}


def user_admin(u: User = Depends(current_user)) -> User:
    if u.role not in ("admin", "hr") or u.must_change:
        raise HTTPException(403, "Only Admin or HR can manage users")
    return u


def check_user_fields(actor: User, data, s, target: User | None = None):
    role = data.get("role")
    if role is not None:
        if role not in perms.ROLES:
            raise HTTPException(400, "Unknown role")
        if actor.role != "admin" and (role == "admin" or (target and target.role == "admin")):
            raise HTTPException(403, "Only an Admin can grant or change the Admin role")
    seat = data.get("seat")
    if seat:
        if db.get_doc(s, "roster", str(seat)) is None:
            raise HTTPException(400, "Unknown seat")
        other = s.query(User).filter(User.seat == seat, User.active == True).first()  # noqa: E712
        if other and (not target or other.id != target.id):
            raise HTTPException(400, f"That seat is already linked to {other.email}")


@app.get("/api/users")
def list_users(actor: User = Depends(user_admin)):
    with Session() as s:
        return {"users": [user_json(x) for x in s.query(User).order_by(User.name)], "roles": perms.ROLES, "mail": mail_ready()}


@app.post("/api/users")
async def create_user(request: Request, actor: User = Depends(user_admin)):
    data = await body_json(request)
    email = str(data.get("email", "")).strip().lower()
    name = str(data.get("name", "")).strip()[:200]
    if not EMAIL_RE.match(email) or not name:
        raise HTTPException(400, "Enter a name and a valid email")
    data.setdefault("role", "engineer")
    with Session() as s:
        if s.query(User).filter(User.email == email).first():
            raise HTTPException(400, "That email already has an account")
        check_user_fields(actor, data, s)
        pw = temp_password()
        x = User(email=email, name=name, password_hash=hash_pw(pw), role=data["role"], seat=str(data.get("seat") or ""))
        s.add(x)
        db.log(s, "users", email, "created", actor, f"Account created as {perms.ROLES[x.role]}", name)
        s.commit()
        return {"user": user_json(x), "tempPassword": pw}


@app.patch("/api/users/{uid}")
async def update_user(uid: int, request: Request, actor: User = Depends(user_admin)):
    data = await body_json(request)
    with Session() as s:
        x = s.get(User, uid)
        if not x:
            raise HTTPException(404, "Not found")
        if actor.role != "admin" and x.role == "admin":
            raise HTTPException(403, "Only an Admin can change an Admin account")
        check_user_fields(actor, data, s, x)
        was = {"name": x.name, "role": perms.ROLES.get(x.role, x.role), "job card": x.seat or "", "active": x.active}
        if x.id == actor.id and (data.get("active") is False or data.get("role") not in (None, x.role)):
            raise HTTPException(400, "You cannot deactivate yourself or change your own role")
        if "name" in data and str(data["name"]).strip():
            x.name = str(data["name"]).strip()[:200]
        if "role" in data:
            x.role = data["role"]
        if "seat" in data:
            x.seat = str(data["seat"] or "")
        if "active" in data:
            x.active = bool(data["active"])
        out = {}
        if data.get("emailReset"):
            if not mail_ready():
                raise HTTPException(400, "Email is not set up on the server yet. Use Reset password to get a temporary password instead.")
            if not x.active:
                raise HTTPException(400, "Reactivate the account first")
            try:
                mail_reset_link(request, x)
            except Exception as e:
                raise HTTPException(502, f"The email could not be sent ({type(e).__name__}). Check the mail settings.")
            out["emailed"] = x.email
        if data.get("resetPassword"):
            pw = temp_password()
            x.password_hash, x.must_change, x.pw_version = hash_pw(pw), True, x.pw_version + 1
            out["tempPassword"] = pw
        done = [f"{k}: {was[k] if was[k] != '' else 'none'} → {v if v != '' else 'none'}" for k, v in
                {"name": x.name, "role": perms.ROLES.get(x.role, x.role), "job card": x.seat or "", "active": x.active}.items() if v != was[k]]
        done += ["Temporary password issued"] if out.get("tempPassword") else []
        done += ["Password reset link emailed"] if out.get("emailed") else []
        if done:
            db.log(s, "users", x.email, "changed", actor, "\n".join(done), x.name)
        s.commit()
        out["user"] = user_json(x)
        return out


@app.get("/api/logins")
def logins(u: User = Depends(current_user)):
    if u.role != "admin":
        raise HTTPException(403, "Only an Admin can see sign-in activity")
    with Session() as s:
        rows = s.query(db.LoginLog).order_by(db.LoginLog.id.desc()).limit(200)
        return {"logins": [{"email": r.email, "ok": r.ok, "ip": r.ip, "at": r.at.isoformat()} for r in rows]}


# ---------- change log and backup ----------
def admin_only(u: User = Depends(current_user)) -> User:
    if u.role != "admin" or u.must_change:
        raise HTTPException(403, "Only an Admin can do this")
    return u


@app.get("/api/history")
def change_log(coll: str = "", who: str = "", q: str = "", before: int = 0, u: User = Depends(current_user)):
    if u.role not in ("admin", "executive") or u.must_change:
        raise HTTPException(403, "Only Admin and Executive Management can see the change log")
    H = db.DocHistory
    with Session() as s:
        rows = s.query(H.id, H.collection, H.doc_id, H.label, H.action, H.summary, H.user_name, H.at, H.before.isnot(None))
        if coll:
            rows = rows.filter(H.collection == coll)
        if who:
            rows = rows.filter(H.user_name == who)
        if q.strip():
            text = q.strip()[:80]
            rows = rows.filter(H.label.icontains(text, autoescape=True) | H.summary.icontains(text, autoescape=True) | H.doc_id.icontains(text, autoescape=True))
        if before:
            rows = rows.filter(H.id < before)
        rows = rows.order_by(H.id.desc()).limit(101).all()
        people = sorted(n for (n,) in s.query(H.user_name).distinct())
        return {"rows": [{"id": r[0], "coll": r[1], "doc": r[2], "label": r[3], "action": r[4], "summary": r[5], "by": r[6], "at": r[7].isoformat() + "Z",
                          "canRestore": bool(r[8]) and u.role == "admin" and not history.is_secret(r[1], r[2])} for r in rows[:100]],
                "more": len(rows) > 100, "people": people}


@app.post("/api/history/{hid}/restore")
def restore(hid: int, u: User = Depends(admin_only)):
    """Put a document back to how it was before the chosen change. The restore is itself logged, so it can be undone."""
    with Session() as s:
        h = s.get(db.DocHistory, hid)
        if not h or not h.before or h.collection not in perms.COLLECTIONS or history.is_secret(h.collection, h.doc_id):
            raise HTTPException(404, "There is no saved copy for this change")
        back = json.loads(history.unpack(h.before))
        row = db.lock_doc(s, h.collection, h.doc_id)
        old = json.loads(row.data) if row else None
        related = db.get_doc(s, RELATED[h.collection], h.doc_id) if h.collection in RELATED else None
        if h.collection == "time":
            allowed = not perms._time_locked(old, back, related)
        elif h.collection == "leave":
            allowed = not perms._leave_locked(old, back, related)
        elif h.collection in ("projlog", "tickets"):
            allowed = True  # normally append-only; an Admin may put back an earlier copy
        else:
            allowed = perms.can_write(u, h.collection, h.doc_id, back, old, load_ctx(s, h.collection))
        if not allowed:
            raise HTTPException(403, "This copy cannot be restored: it holds approved records, or your own results")
        db.put_doc(s, h.collection, h.doc_id, back, u, action="restored")
        s.commit()
    return {"ok": True}


def backup_file(s, docs, day):
    """Everything except encrypted pay data and password hashes."""
    docs = {c: {k: v for k, v in d.items() if not history.is_secret(c, k)} for c, d in docs.items() if c != "pay"}
    users = [{k: v for k, v in user_json(x).items() if k not in ("mustChange", "lastLogin")} for x in s.query(User).order_by(User.id)]
    return {"app": "WIDEVUES", "day": day, "docs": docs, "users": users}


@app.get("/api/backups")
def list_backups(u: User = Depends(admin_only)):
    with Session() as s:
        rows = s.query(db.DailyCopy.day, db.DailyCopy.at, db.DailyCopy.docs).order_by(db.DailyCopy.day.desc())
        return {"days": [{"day": d, "at": at.isoformat() + "Z", "docs": n} for d, at, n in rows]}


@app.get("/api/backups/{day}")
def download_backup(day: str, u: User = Depends(admin_only)):
    with Session() as s:
        if day == "now":
            docs = db.load_all(s)[0]
        else:
            c = s.get(db.DailyCopy, day)
            if not c:
                raise HTTPException(404, "There is no copy for that day")
            docs = json.loads(history.unpack(c.data))
        out = backup_file(s, docs, history.today() if day == "now" else day)
        db.log(s, "backup", day, "downloaded", u, "Backup file downloaded")
        s.commit()
    return out


# ---------- company overview and weekly report ----------
def executives_only(u: User = Depends(current_user)) -> User:
    if u.role not in ("admin", "executive") or u.must_change:
        raise HTTPException(403, "Only executives can open this")
    return u


def cairo_today():
    # Egypt is UTC+2, or +3 in summer; the day is the same at the time the report runs
    return (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=2)).date()


def sunday_of(d):
    return d - datetime.timedelta(days=(d.weekday() + 1) % 7)


def company_now(s, today):
    """The figures now, compared with the last weekly report from an earlier week."""
    row = s.query(db.WeeklyReport).filter(db.WeeklyReport.week < sunday_of(today).isoformat()).order_by(db.WeeklyReport.week.desc()).first()
    return report.build(db.load_all(s)[0], today, json.loads(row.data) if row else None)


def report_people(s):
    return {x.id: x for x in s.query(User).filter(User.active, User.role.in_(("admin", "executive")))}


@app.get("/api/overview")
def overview(u: User = Depends(executives_only)):
    with Session() as s:
        rows = s.query(db.WeeklyReport).order_by(db.WeeklyReport.week.desc()).limit(12)
        return {"now": company_now(s, cairo_today()), "mail": mail_ready(), "people": [{"id": x.id, "name": x.name, "email": x.email} for x in report_people(s).values()],
                "past": [{"week": r.week, "state": r.state, "note": r.note, "count": json.loads(r.data)["count"]} for r in rows]}


@app.get("/api/overview/{week}")
def past_report(week: str, u: User = Depends(executives_only)):
    with Session() as s:
        row = s.get(db.WeeklyReport, week)
        if not row:
            raise HTTPException(404, "There is no report for that week")
        return json.loads(row.data)


@app.post("/api/overview/test")
def test_report(request: Request, u: User = Depends(executives_only)):
    """Send the report as it is now to the person asking, and nobody else."""
    if not mail_ready():
        raise HTTPException(400, "Email is not set up on the server yet.")
    with Session() as s:
        r = company_now(s, cairo_today())
    try:
        send_mail(u.email, report.subject(r), report.as_text(r, app_url(request)), report.as_html(r, app_url(request)))
    except Exception as e:
        raise HTTPException(502, f"The email could not be sent ({type(e).__name__}). Check the mail settings.")
    return {"emailed": u.email}


def run_weekly(today=None):
    """Called every morning by the host's scheduler. Keeps one report a week, from the chosen day on, and emails it once.
    Safe to call again at any time: a report is written once, and one caller at a time may send it."""
    today = today or cairo_today()
    week, R = sunday_of(today).isoformat(), db.WeeklyReport
    with Session() as s:
        conf = db.get_doc(s, "config", "report") or {}
        try:
            first = min(6, max(0, int(conf.get("day") or 0)))
        except (TypeError, ValueError):
            first = 0
        if (today - sunday_of(today)).days < first:
            return "not due"
        row = s.get(R, week)
        if not row:
            s.add(R(week=week, data=json.dumps(company_now(s, today), ensure_ascii=False)))
            try:
                s.commit()
            except IntegrityError:
                s.rollback()
            row = s.get(R, week)
        chosen = {str(x) for x in conf.get("to") or []}
        to = [x for x in report_people(s).values() if str(x.id) in chosen]
        if not conf.get("on") or not to:
            return "kept"
        if not mail_ready():
            return "kept; email is not set up"
        # one try a day, by one caller
        mine = s.query(R).filter(R.week == week, R.state.in_(("new", "failed", "sending")), R.tried < today.isoformat()).update({"state": "sending", "tried": today.isoformat()}, synchronize_session=False)
        s.commit()
        if not mine:
            return "already handled"
        r, url, bad, done = json.loads(row.data), os.environ.get("APP_URL") or str(conf.get("url") or ""), [], [x for x in (row.note or "").split("\n") if x.startswith("Sent to ")]
        url = url.rstrip("/") if url.startswith("https://") else ""
        for x in to:
            if "Sent to " + x.email in done:
                continue
            try:
                send_mail(x.email, report.subject(r), report.as_text(r, url), report.as_html(r, url))
                done.append("Sent to " + x.email)
            except Exception as e:
                print(f"[traker] weekly report to {x.email} failed: {e}")
                bad.append(f"Not sent to {x.email} ({type(e).__name__})")
        s.query(R).filter(R.week == week).update({"state": "failed" if bad else "sent", "note": "\n".join(done + bad)}, synchronize_session=False)
        s.commit()
        return "failed" if bad else "sent"


@app.get("/api/health")
def health():
    return {"ok": True}


if db.SERVERLESS and db.URL.startswith("sqlite"):
    raise RuntimeError("Set DATABASE_URL (or POSTGRES_URL) to a Postgres database: on a serverless host a local file database is erased between requests")

if os.path.isdir(FRONTEND) and not db.SERVERLESS:
    app.mount("/", StaticFiles(directory=FRONTEND, html=True), name="ui")
