"""Traker: KPIs, projects, timesheets and objectives with role-based access."""
import json
import os
import re
import secrets
import time

import bcrypt
import jwt
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.staticfiles import StaticFiles

from . import db, perms
from .db import Doc, Session, User

COOKIE = "tr_session"
TOKEN_HOURS = 12
MAX_BODY = 300_000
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


def send_mail(to, subject, text):
    sender = os.environ.get("MAIL_FROM", "")
    if os.environ.get("RESEND_API_KEY"):
        import urllib.request
        req = urllib.request.Request("https://api.resend.com/emails", method="POST",
                                     data=json.dumps({"from": sender, "to": [to], "subject": subject, "text": text}).encode(),
                                     headers={"Authorization": "Bearer " + os.environ["RESEND_API_KEY"], "Content-Type": "application/json"})
        urllib.request.urlopen(req, timeout=15).read()
        return
    import smtplib
    from email.message import EmailMessage
    m = EmailMessage()
    m["From"], m["To"], m["Subject"] = sender, to, subject
    m.set_content(text)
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
@app.get("/api/state")
def state(u: User = Depends(current_user)):
    if u.must_change:
        raise HTTPException(403, "Change your password first")
    with Session() as s:
        ctx = load_ctx(s)
        out = {}
        for coll in perms.COLLECTIONS:
            docs = ctx[coll] if coll in ctx else db.load_collection(s, coll)
            out[coll] = {k: v for k, v in docs.items() if perms.can_read(u, coll, k, ctx, v)}
    return {"me": me_json(u), "data": out}


RELATED = {"time": "approvals", "leave": "leaveapp"}


def load_ctx(s):
    return {"roster": db.load_collection(s, "roster"), "delegations": db.load_collection(s, "delegations")}


def check_target(coll, doc_id):
    if coll not in perms.COLLECTIONS or not ID_RE.match(doc_id):
        raise HTTPException(404, "Not found")


@app.put("/api/doc/{coll}/{doc_id}")
async def put_doc(coll: str, doc_id: str, request: Request, u: User = Depends(current_user)):
    check_target(coll, doc_id)
    if u.must_change:
        raise HTTPException(403, "Change your password first")
    new = await body_json(request)
    with Session() as s:
        old = db.get_doc(s, coll, doc_id)
        related = db.get_doc(s, RELATED[coll], doc_id) if coll in RELATED else None
        if not perms.can_write(u, coll, doc_id, new, old, load_ctx(s), related):
            raise HTTPException(403, "Your role does not allow this change")
        db.put_doc(s, coll, doc_id, new, u.id)
        s.commit()
    return {"ok": True}


@app.delete("/api/doc/{coll}/{doc_id}")
def delete_doc(coll: str, doc_id: str, u: User = Depends(current_user)):
    check_target(coll, doc_id)
    with Session() as s:
        old = db.get_doc(s, coll, doc_id)
        if old is None:
            return {"ok": True}
        if u.must_change or not perms.can_write(u, coll, doc_id, None, old, load_ctx(s)):
            raise HTTPException(403, "Your role does not allow this change")
        s.delete(s.get(Doc, (coll, doc_id)))
        s.commit()
    return {"ok": True}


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
                db.put_doc(s, coll, doc_id, data, u.id)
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


@app.get("/api/health")
def health():
    return {"ok": True}


if db.SERVERLESS and db.URL.startswith("sqlite"):
    raise RuntimeError("Set DATABASE_URL (or POSTGRES_URL) to a Postgres database: on a serverless host a local file database is erased between requests")

if os.path.isdir(FRONTEND) and not db.SERVERLESS:
    app.mount("/", StaticFiles(directory=FRONTEND, html=True), name="ui")
