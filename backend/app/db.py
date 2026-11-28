"""Database: users and a small JSON document store, on SQLite or PostgreSQL."""
import datetime
import json
import os

from sqlalchemy import Boolean, DateTime, Integer, String, Text, create_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker

DATA_DIR = os.environ.get("TR_DATA_DIR") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data")
os.makedirs(DATA_DIR, exist_ok=True)
URL = os.environ.get("DATABASE_URL") or "sqlite:///" + os.path.join(DATA_DIR, "traker.db")
engine = create_engine(URL, connect_args={"check_same_thread": False} if URL.startswith("sqlite") else {})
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


def init():
    Base.metadata.create_all(engine)


def load_collection(s, name):
    return {d.doc_id: json.loads(d.data) for d in s.query(Doc).filter(Doc.collection == name)}


def get_doc(s, coll, doc_id):
    d = s.get(Doc, (coll, doc_id))
    return json.loads(d.data) if d else None


def put_doc(s, coll, doc_id, data, user_id=None):
    d = s.get(Doc, (coll, doc_id))
    text = json.dumps(data, ensure_ascii=False)
    if d:
        d.data, d.updated_by, d.updated_at = text, user_id, now()
    else:
        s.add(Doc(collection=coll, doc_id=doc_id, data=text, updated_by=user_id))
