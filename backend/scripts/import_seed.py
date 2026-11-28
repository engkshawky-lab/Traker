"""Load seats, KPI cards, objectives and (optionally) user accounts from a JSON file.

    python scripts/import_seed.py path/to/seed.json

The file looks like samples/demo_seed.json:
  {"roster": {seatId: {...}}, "cards": {...}, "objectives": {...}, "okpis": {...},
   "users": [{"email": "...", "name": "...", "role": "engineer", "seat": "seatId"}]}

Existing documents with the same id are replaced; results, timesheets and
projects are never touched. New users get a random temporary password,
printed once, which they must change at first sign-in. Existing users are
left as they are. Keep real staff files out of the repository.
"""
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from app import db, perms  # noqa: E402
from app.main import hash_pw, temp_password  # noqa: E402


def main(path):
    seed = json.load(open(path, encoding="utf-8"))
    db.init()
    with db.Session() as s:
        for coll in ("roster", "cards", "objectives", "okpis", "config", "employees"):
            for doc_id, data in (seed.get(coll) or {}).items():
                db.put_doc(s, coll, doc_id, data)
            print(f"{coll}: {len(seed.get(coll) or {})} documents")
        for u in seed.get("users") or []:
            email = u["email"].strip().lower()
            if s.query(db.User).filter(db.User.email == email).first():
                print(f"user exists, skipped: {email}")
                continue
            if u.get("role", "engineer") not in perms.ROLES:
                raise SystemExit(f"unknown role for {email}")
            pw = temp_password()
            s.add(db.User(email=email, name=u["name"], password_hash=hash_pw(pw), role=u.get("role", "engineer"), seat=u.get("seat", "")))
            print(f"user created: {email}  temporary password: {pw}")
        s.commit()


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    main(sys.argv[1])
