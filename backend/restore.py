"""Load a backup file (Change log and backup > Download) into the database set by DATABASE_URL.

    python restore.py widevues-backup-2026-12-22.json

Records in the file replace those with the same id; other records are left alone. Accounts that do not exist
are created, each with a random temporary password: issue a real one from Users > Reset password.
Encrypted pay data is not part of a backup file.
"""
import json
import sys

from app import db, history, perms
from app.main import hash_pw, temp_password


def load(path):
    with open(path, encoding="utf-8") as f:
        backup = json.load(f)
    n = users = 0
    with db.Session() as s:
        for coll, docs in backup["docs"].items():
            if coll not in perms.COLLECTIONS:
                continue
            for doc_id, data in docs.items():
                if not history.is_secret(coll, doc_id):
                    db.put_doc(s, coll, doc_id, data, action="restored")
                    n += 1
        for x in backup.get("users", []):
            if not s.query(db.User).filter(db.User.email == x["email"]).first():
                s.add(db.User(email=x["email"], name=x["name"], role=x["role"], seat=x["seat"], active=x["active"], password_hash=hash_pw(temp_password())))
                users += 1
        s.commit()
    return n, users


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    print("Restored %d records and created %d accounts" % load(sys.argv[1]))
