"""Database: users and a small JSON document store, on SQLite or PostgreSQL."""
import datetime
import json
import os

from sqlalchemy import Boolean, DateTime, Integer, LargeBinary, String, Text, create_engine, tuple_, update
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.pool import NullPool
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker

from . import history, submittals

SERVERLESS = bool(os.environ.get("VERCEL"))
# serverless hosts have a read-only code folder; only /tmp is writable, and it does not persist
DATA_DIR = os.environ.get("TR_DATA_DIR") or ("/tmp/traker" if SERVERLESS else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data"))
os.makedirs(DATA_DIR, exist_ok=True)


def database_url():
    url = os.environ.get("DATABASE_URL") or os.environ.get("POSTGRES_URL") or ""
    if not url:
        return "sqlite:///" + os.path.join(DATA_DIR, "traker.db")
    # hosted Postgres providers hand out postgres:// or postgresql:// addresses
    for prefix in ("postgres://", "postgresql://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url[len(prefix):]
    return url


URL = database_url()
if URL.startswith("sqlite"):
    engine = create_engine(URL, connect_args={"check_same_thread": False})
elif SERVERLESS:
    # one short-lived connection per request; use the provider's pooled address
    engine = create_engine(URL, poolclass=NullPool, pool_pre_ping=True)
else:
    engine = create_engine(URL, pool_pre_ping=True)
Session = sessionmaker(engine, expire_on_commit=False)


def now():
    return datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    email: Mapped[str] = mapped_column(String(200), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(200))
    password_hash: Mapped[str] = mapped_column(String(200))
    role: Mapped[str] = mapped_column(String(30), default="engineer")
    seat: Mapped[str] = mapped_column(String(80), default="")
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    must_change: Mapped[bool] = mapped_column(Boolean, default=True)
    pw_version: Mapped[int] = mapped_column(Integer, default=1)
    last_login: Mapped[datetime.datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime.datetime] = mapped_column(DateTime, default=now)


class Doc(Base):
    __tablename__ = "docs"
    collection: Mapped[str] = mapped_column(String(40), primary_key=True)
    doc_id: Mapped[str] = mapped_column(String(80), primary_key=True)
    data: Mapped[str] = mapped_column(Text)
    updated_by: Mapped[int | None] = mapped_column(Integer, nullable=True)
    updated_at: Mapped[datetime.datetime] = mapped_column(DateTime, default=now)


class LoginLog(Base):
    __tablename__ = "logins"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    email: Mapped[str] = mapped_column(String(200))
    ok: Mapped[bool] = mapped_column(Boolean)
    ip: Mapped[str] = mapped_column(String(60), default="")
    at: Mapped[datetime.datetime] = mapped_column(DateTime, default=now)


class DocHistory(Base):
    __tablename__ = "doc_history"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    collection: Mapped[str] = mapped_column(String(40), index=True)
    doc_id: Mapped[str] = mapped_column(String(80), index=True)
    label: Mapped[str] = mapped_column(String(200), default="")
    action: Mapped[str] = mapped_column(String(20))
    summary: Mapped[str] = mapped_column(Text, default="")
    before: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    user_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    user_name: Mapped[str] = mapped_column(String(200), default="")
    at: Mapped[datetime.datetime] = mapped_column(DateTime, default=now)


class DailyCopy(Base):
    """The whole document store as it was before the first change of each day (UTC)."""
    __tablename__ = "daily_copies"
    day: Mapped[str] = mapped_column(String(10), primary_key=True)
    at: Mapped[datetime.datetime] = mapped_column(DateTime, default=now)
    docs: Mapped[int] = mapped_column(Integer, default=0)
    data: Mapped[bytes] = mapped_column(LargeBinary)


class WeeklyReport(Base):
    """One company report per week (its Sunday): the figures as they were, and whether the email went out."""
    __tablename__ = "weekly_reports"
    week: Mapped[str] = mapped_column(String(10), primary_key=True)
    at: Mapped[datetime.datetime] = mapped_column(DateTime, default=now)
    data: Mapped[str] = mapped_column(Text)
    state: Mapped[str] = mapped_column(String(12), default="new")  # new, sending, sent, failed
    note: Mapped[str] = mapped_column(Text, default="")
    tried: Mapped[str] = mapped_column(String(10), default="")


class StoredFile(Base):
    """A file attached to an RFI. Its content is in FilePart, in pieces small enough for one request."""
    __tablename__ = "files"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    project: Mapped[str] = mapped_column(String(80), index=True)
    name: Mapped[str] = mapped_column(String(200))
    size: Mapped[int] = mapped_column(Integer)
    parts: Mapped[int] = mapped_column(Integer)
    ready: Mapped[bool] = mapped_column(Boolean, default=False)  # every part has arrived
    user_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    at: Mapped[datetime.datetime] = mapped_column(DateTime, default=now)
    lost: Mapped[str] = mapped_column(String(10), default="")  # the day no RFI was found to use it any more


class FilePart(Base):
    __tablename__ = "file_parts"
    file_id: Mapped[str] = mapped_column(String(40), primary_key=True)
    n: Mapped[int] = mapped_column(Integer, primary_key=True)
    data: Mapped[bytes] = mapped_column(LargeBinary)


def init():
    try:
        Base.metadata.create_all(engine)
    except DBAPIError:  # two new server instances creating the same table at once: the second look finds it
        Base.metadata.create_all(engine)


def parse(coll, text):
    doc = json.loads(text)
    return submittals.fill_ids(doc) if coll == "projects" else doc


def load_collection(s, name):
    return {d.doc_id: parse(name, d.data) for d in s.query(Doc).filter(Doc.collection == name)}


def version_of(stamp):
    """A document's version is the exact time it was last written."""
    return stamp.isoformat() if stamp else "none"


_cache: dict[tuple[str, str], tuple[str, dict]] = {}


def load_all(s):
    """Every document with its version. Contents are read again only for documents that changed since this
    server process last looked, so frequent refreshes do not pull the whole database each time.
    The returned documents are shared: callers must not modify them."""
    stamps = {(c, i): version_of(at) for c, i, at in s.query(Doc.collection, Doc.doc_id, Doc.updated_at)}
    stale = [k for k, v in stamps.items() if _cache.get(k, ("",))[0] != v]
    if stale:
        q = s.query(Doc)
        if len(stale) <= 50:
            q = q.filter(tuple_(Doc.collection, Doc.doc_id).in_(stale))
        for d in q:
            stamps[(d.collection, d.doc_id)] = v = version_of(d.updated_at)
            _cache[(d.collection, d.doc_id)] = (v, parse(d.collection, d.data))
    for k in [k for k in _cache if k not in stamps]:
        _cache.pop(k, None)
    data, versions = {}, {}
    for (c, i), v in stamps.items():
        hit = _cache.get((c, i))
        if hit:
            data.setdefault(c, {})[i] = hit[1]
            versions.setdefault(c, {})[i] = hit[0]
    return data, versions


def get_doc(s, coll, doc_id):
    d = s.get(Doc, (coll, doc_id))
    return parse(coll, d.data) if d else None


def lock_doc(s, coll, doc_id):
    """The row, held until this transaction ends, so two saves of one document cannot interleave."""
    return s.get(Doc, (coll, doc_id), with_for_update=True)


def log(s, coll, doc_id, action, user, summary="", label="", before=None):
    s.add(DocHistory(collection=coll, doc_id=str(doc_id), label=label[:200], action=action, summary=summary,
                     before=history.pack(before) if before is not None else None,
                     user_id=user.id if user else None, user_name=user.name if user else "System"))


def _record(s, coll, doc_id, action, user, before, old, new):
    if action == "changed" and coll in history.AUTOSAVED:
        last = (s.query(DocHistory).filter(DocHistory.collection == coll, DocHistory.doc_id == doc_id)
                .order_by(DocHistory.id.desc()).first())
        if (last and last.action == "changed" and last.before and user and last.user_id == user.id
                and now() - last.at < datetime.timedelta(minutes=history.SESSION_MIN)):
            last.summary = history.summarize(coll, doc_id, json.loads(history.unpack(last.before)), new)
            return
    log(s, coll, doc_id, action, user, history.summarize(coll, doc_id, old, new), history.label_of(new or old), before)
    s.flush()
    cut = (s.query(DocHistory.id).filter(DocHistory.collection == coll, DocHistory.doc_id == doc_id, DocHistory.before.isnot(None))
           .order_by(DocHistory.id.desc()).offset(history.KEEP_COPIES).limit(1).scalar())
    if cut:
        s.execute(update(DocHistory).where(DocHistory.collection == coll, DocHistory.doc_id == doc_id, DocHistory.id <= cut)
                  .values(before=None).execution_options(synchronize_session=False))


_copied_day = ""


def daily_copy(s):
    """Before the first change of the day, keep a copy of everything. Runs in the saving request, so it needs no scheduler."""
    global _copied_day
    day = history.today()
    if _copied_day == day:
        return
    if not s.get(DailyCopy, day):
        out, n = {}, 0
        for d in s.query(Doc):
            out.setdefault(d.collection, {})[d.doc_id] = json.loads(d.data)
            n += 1
        if n:
            try:
                with s.begin_nested():
                    s.add(DailyCopy(day=day, docs=n, data=history.pack(json.dumps(out, ensure_ascii=False))))
            except IntegrityError:
                pass  # another request made today's copy a moment earlier
            keep = [d for (d,) in s.query(DailyCopy.day).order_by(DailyCopy.day.desc()).limit(history.KEEP_DAYS)]
            s.query(DailyCopy).filter(DailyCopy.day.notin_(keep)).delete(synchronize_session=False)
        return
    _copied_day = day  # seen in the database, so already committed


def put_doc(s, coll, doc_id, data, user=None, action=None):
    d = s.get(Doc, (coll, doc_id))
    if coll == "projects":
        submittals.fill_ids(data)
    text = json.dumps(data, ensure_ascii=False)
    if d and d.data == text:
        return version_of(d.updated_at)
    daily_copy(s)
    before, old = (d.data, parse(coll, d.data)) if d else (None, None)
    stamp = now()
    if d:
        if stamp <= d.updated_at:  # clocks of two servers may differ; a version must always move
            stamp = d.updated_at + datetime.timedelta(microseconds=1)
        d.data, d.updated_by, d.updated_at = text, user.id if user else None, stamp
    else:
        s.add(Doc(collection=coll, doc_id=doc_id, data=text, updated_by=user.id if user else None, updated_at=stamp))
    _record(s, coll, doc_id, action or ("changed" if d else "created"), user, before, old, data)
    return version_of(stamp)


def delete_doc(s, d, user=None):
    daily_copy(s)
    _record(s, d.collection, d.doc_id, "deleted", user, d.data, json.loads(d.data), None)
    s.delete(d)
