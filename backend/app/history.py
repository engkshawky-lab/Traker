"""Change log, one-step restore, daily copies and the downloadable backup.

Every write to the document store passes through db.put_doc / db.delete_doc, which call `record`.
A row keeps who, when, a readable summary and the document as it was before the change (compressed).
"""
import datetime
import json
import re
import zlib

KEEP_COPIES = 30      # restorable versions kept per document; older rows keep only their summary
KEEP_DAYS = 30        # daily copies of the whole database
SESSION_MIN = 10      # autosaved screens: one log row per person per document within this window
AUTOSAVED = {"entries", "time"}
QUIET = {"updatedBy", "updatedAt", "at", "by", "end"}
MAX_LINES, MAX_SUMMARY = 12, 1500
# encrypted pay material: an Admin may see that it changed, never the ciphertext
SECRET_DOCS = {("config", "paykey"), ("config", "finance")}


def is_secret(coll, doc_id):
    return coll == "pay" or (coll, doc_id) in SECRET_DOCS


def pack(text):
    return zlib.compress(text.encode(), 6)


def unpack(blob):
    return zlib.decompress(blob).decode()


def _blank(v):
    return v is None or v == "" or v == [] or v == {}


def _words(k):
    return re.sub(r"(?<=[a-z])(?=[A-Z])", " ", str(k)).lower() if re.fullmatch(r"[a-z]+[A-Za-z]*", str(k)) else str(k)


def _show(v):
    if _blank(v):
        return "empty"
    if isinstance(v, bool):
        return "yes" if v else "no"
    if isinstance(v, (dict, list)):
        return f"{len(v)} item{'' if len(v) == 1 else 's'}"
    t = str(v).replace("\n", " ")
    return t if len(t) <= 60 else t[:57] + "…"


def _item_name(x):
    return next((str(x[k]) for k in ("name", "no", "title", "id") if x.get(k)), "")


def _keyed(items):
    """Index a list of objects by its own names; None when names are missing or repeated."""
    if not all(isinstance(x, dict) for x in items):
        return None
    out = {str(x.get("id") or x.get("name") or x.get("no") or x.get("title") or x.get("at") or ""): x for x in items}
    return out if len(out) == len(items) and "" not in out else None


def _diff(old, new, path, out):
    if old == new or (_blank(old) and _blank(new)):
        return
    if (isinstance(old, dict) or isinstance(new, dict)) and all(isinstance(x, dict) or _blank(x) for x in (old, new)):
        old, new = old or {}, new or {}
        if set(old) | set(new) == {"iv", "ct"}:
            out.append(" › ".join(path + ["encrypted value changed"]))
            return
        for k in list(new) + [k for k in old if k not in new]:
            if k not in QUIET:
                _diff(old.get(k), new.get(k), path + [_words(k)], out)
        return
    if isinstance(old or [], list) and isinstance(new or [], list):
        old, new = old or [], new or []
        a, b = _keyed(old), _keyed(new)
        head = " › ".join(path)
        if all(isinstance(x, str) for x in old + new):
            for word, names in (("added", [x for x in new if x not in old]), ("removed", [x for x in old if x not in new])):
                if names:
                    out.append(f"{head}: {word} " + ", ".join(names[:6]) + (f" and {len(names) - 6} more" if len(names) > 6 else ""))
            if set(old) == set(new):
                out.append(f"{head}: order changed")
        elif a is not None and b is not None:
            added, gone = [_item_name(b[k]) or "entry" for k in b if k not in a], [_item_name(a[k]) or "entry" for k in a if k not in b]
            for word, names in (("added", added), ("removed", gone)):
                if names:
                    out.append(f"{head}: {word} " + ", ".join(names[:4]) + (f" and {len(names) - 4} more" if len(names) > 4 else ""))
            for k in b:
                if k in a:
                    _diff(a[k], b[k], path + [_item_name(b[k]) or "entry"], out)
        elif len(old) != len(new):
            out.append(f"{head}: {len(old)} → {len(new)} items")
        else:
            out.append(f"{head}: changed")
        return
    out.append(f"{' › '.join(path) or 'value'}: {_show(old)} → {_show(new)}")


def summarize(coll, doc_id, old, new):
    if is_secret(coll, doc_id):
        return "Encrypted pay data changed"
    if old is None:
        return "Created"
    if new is None:
        return "Deleted"
    out = []
    _diff(old, new, [], out)
    if len(out) > MAX_LINES:
        out = out[:MAX_LINES] + [f"and {len(out) - MAX_LINES} more changes"]
    return ("\n".join(out) or "Saved with no visible change")[:MAX_SUMMARY]


def label_of(data):
    return str((data or {}).get("name") or (data or {}).get("title") or "")[:200]


def today():
    return datetime.datetime.now(datetime.timezone.utc).date().isoformat()
