"""The company at a glance: each project in green, amber or red for time, hours, money and quality, last week in numbers,
and what is waiting for a decision. The CEO overview screen and the weekly email both come from `build`.

Labour cost and profit are not here: hourly rates are encrypted in the browser and the server cannot read them.
The CEO overview adds the profit forecast by itself once the payroll passphrase is entered."""
import datetime
import html
import math

from . import rfis

BAD, WARN, GOOD, NONE = "bad", "warn", "good", ""
RANK = {NONE: 0, GOOD: 1, WARN: 2, BAD: 3}
AREAS = ("time", "hours", "money", "quality")
WORDS = {BAD: "Red", WARN: "Amber", GOOD: "Green", NONE: "No data"}


def num(v):
    try:
        return float(v or 0)
    except (TypeError, ValueError):
        return 0.0


def whole(v):
    return math.floor(v + 0.5)  # halves go up, as the browser rounds


def egp(v):
    return f"EGP {whole(v):,}"


def plural(n, one, many=None):
    return f"{n:,} {one if n == 1 else many or one + 's'}"


def day(v):
    try:
        return datetime.date.fromisoformat(str(v or "")[:10])
    except ValueError:
        return None


def worst(levels):
    return max(levels, key=RANK.get, default=NONE)


# ---------- money (the same arithmetic as frontend/finance.js) ----------
def _rate(i):
    return num(i.get("rate")) if (i.get("cur") or "EGP") != "EGP" else 1.0


def _total(i):
    a = num(i.get("amount"))
    return round(a + round(a * num(i.get("vat")) / 100, 2) - round(a * num(i.get("wht")) / 100, 2) - round(a * num(i.get("ret")) / 100, 2) - num(i.get("other")), 2)


def _pays(i):
    if i.get("payments"):
        return i["payments"]
    return [{"date": i.get("paidDate") or i.get("date") or "", "amount": _total(i)}] if i.get("status") == "Paid" and i.get("payments") is None else []


def _left(i):
    return max(0.0, round(_total(i) - sum(num(p.get("amount")) for p in _pays(i)), 2))


def _overdue(items, today):
    """(EGP not paid after its due date, days since the oldest due date)"""
    total, days = 0.0, 0
    for i in items:
        due, left = day(i.get("due")), _left(i)
        if left >= 0.01 and due and due < today:
            total, days = total + left * _rate(i), max(days, (today - due).days)
    return total, days


def _ready(p, fin, today):
    """EGP of payment milestones reached and not invoiced yet"""
    k, ds, out = fin.get("contract") or {}, p.get("deliverables") or [], 0.0
    value = num(k.get("value")) + num(k.get("extra"))
    for m in fin.get("milestones") or []:
        link = m.get("link") or ""
        linked = ds if link == "*" else [d for d in ds if d.get("dept") == link[5:]] if link.startswith("dept:") else [d for d in ds if d.get("name") == link[2:]] if link.startswith("d:") else None
        if linked is None:
            hit = bool(m.get("due")) and str(m["due"]) <= today.isoformat()
        else:
            hit = bool(linked) and all(d.get("code") in ("A", "B") if m.get("when") == "Approved" else d.get("status") == "Issued" for d in linked)
        amount = value * num(m.get("pct")) / 100 if m.get("pct") not in ("", None) else num(m.get("amount"))
        done = sum(num(i.get("amount")) for i in fin.get("invoices") or [] if i.get("ms") == m.get("id"))
        if hit and done < amount - 0.01:
            out += (amount - done) * _rate(k)
    return out


# ---------- one project ----------
def _progress(p):
    ds = p.get("deliverables") or []
    if not ds:
        return None
    w = all(num(d.get("hours")) > 0 for d in ds)
    return sum((num(d.get("hours")) if w else 1) for d in ds if d.get("status") == "Issued") / sum((num(d.get("hours")) if w else 1) for d in ds)


def _time(p, today):
    ds = p.get("deliverables") or []
    end, start = day(p.get("end")), day(p.get("start"))
    if not end and start and num(p.get("days")):
        end = start + datetime.timedelta(days=int(num(p["days"])) - 1)
    open_ = [d for d in ds if d.get("status") != "Issued"]
    late = [d for d in open_ if day(d.get("due")) and day(d["due"]) < today]
    if end and end < today and (open_ or not ds):
        return BAD, f"Finish date passed {plural((today - end).days, 'day')} ago"
    if late:
        worst_days = max((today - day(d["due"])).days for d in late)
        due = [d for d in ds if day(d.get("due")) and day(d["due"]) < today]
        return (BAD if worst_days > 14 or len(late) / len(due) >= 0.2 and len(late) > 1 else WARN), f"{plural(len(late), 'deliverable')} overdue, up to {plural(worst_days, 'day')}"
    if not any(day(d.get("due")) for d in ds):
        return NONE, "No deliverables with dates"
    nxt = min((d["due"] for d in open_ if day(d.get("due"))), default="")
    return GOOD, f"Nothing overdue; next due {day(nxt):%-d %b}" if nxt else "All deliverables sent"


def _hours(p, used, today):
    budget = num(p.get("hours")) + sum(num(v.get("hours")) for v in p.get("vos") or [] if v.get("status") == "Approved")
    if not budget:
        return NONE, "No hours budget"
    if not used:
        return NONE, "No approved hours yet"
    pct, prog = used / budget * 100, _progress(p)
    text = f"{pct:.0f}% of {budget:,.0f} h used"
    if prog is not None:
        text += f", {prog * 100:.0f}% of deliverables sent"
    ahead = pct - prog * 100 if prog is not None and pct >= 10 else 0
    return (BAD if pct >= 100 or ahead >= 30 else WARN if pct >= 85 or ahead >= 15 else GOOD), text


def _money(p, fin, today):
    inv, exp = fin.get("invoices") or [], fin.get("expenses") or []
    over, days = _overdue(inv, today)
    spent, budget = sum(num(i.get("amount")) * _rate(i) for i in exp), num(fin.get("budget"))
    ready = _ready(p, fin, today)
    if budget and spent > budget:
        return BAD, f"Expenses {egp(spent)} over the budget of {egp(budget)}"
    if over:
        return (BAD if days > 30 else WARN), f"Client owes {egp(over)}, overdue {plural(days, 'day')}"
    if ready:
        return WARN, f"{egp(ready)} ready to invoice"
    if not num((fin.get("contract") or {}).get("value")) and not inv:
        return NONE, "No contract entered"
    left = sum(_left(i) * _rate(i) for i in inv)
    return GOOD, f"{egp(left)} to collect, none overdue" if left else "Nothing overdue"


def _quality(p, bad_codes, today):
    since = (today - datetime.timedelta(days=90)).isoformat()
    coded = bad = 0
    for d in p.get("deliverables") or []:
        items = [x for x in d.get("items") or [] if x.get("code")]
        for x in items or ([d] if d.get("code") else []):
            if (x.get("codeDate") or d.get("codeDate") or "9999") >= since:
                coded, bad = coded + 1, bad + (x["code"] in bad_codes)
    recent = (today - datetime.timedelta(days=30)).isoformat()
    issues = sum(1 for i in p.get("issues") or [] if str(i.get("date") or "") >= recent)
    note = f"; {plural(issues, 'BIM issue')} in 30 days" if issues else ""
    if not coded:
        return (WARN if issues else NONE), "No drawings reviewed in 90 days" + note
    pct = bad / coded * 100
    return (BAD if pct >= 20 and bad > 1 else WARN if bad and pct >= 10 or issues else GOOD), f"{plural(bad, 'drawing')} of {coded} coded {' or '.join(bad_codes)}" + note


# ---------- the whole company ----------
def build(docs, today, before=None):
    """`docs` is {collection: {id: data}}; `before` is an earlier result, used to say what changed since."""
    get = lambda c: docs.get(c) or {}  # noqa: E731
    roster, main = get("roster"), get("config").get("main") or {}
    people = {k: s for k, s in roster.items() if not s.get("vacant")}
    bad_codes = main.get("penaltyCodes") or ["C"]
    used = {}
    for a in get("approvals").values():
        for w in (a.get("weeks") or {}).values():
            if w.get("status") == "approved":
                for pid, t in (w.get("totals") or {}).items():
                    used[pid] = used.get(pid, 0) + num((t or {}).get("n"))
        for o in (a.get("ot") or {}).values():
            if o.get("status") == "approved":
                used[o.get("p")] = used.get(o.get("p"), 0) + 2 * num(o.get("h"))
    was = {p["id"]: p for p in (before or {}).get("projects") or []}
    live = {k: p for k, p in get("projects").items() if p.get("status") != "closed"}
    rows, changed = [], []
    for pid, p in live.items():
        fin = get("finance").get(pid) or {}
        marks = dict(zip(AREAS, (_time(p, today), _hours(p, used.get(pid, 0), today), _money(p, fin, today), _quality(p, bad_codes, today))))
        row = {"id": pid, "code": p.get("code") or "", "name": p.get("name") or "", "pm": (roster.get(p.get("pm") or "") or {}).get("name", ""),
               "overall": worst([m[0] for m in marks.values()]), **{k: {"s": m[0], "t": m[1]} for k, m in marks.items()}}
        old = was.get(pid)
        if old:
            row["was"] = old["overall"]
            for k in AREAS:
                a, b = old[k]["s"], row[k]["s"]
                if a != b and RANK[a] and RANK[b]:
                    changed.append({"id": pid, "p": row["code"] or row["name"], "area": k, "from": a, "to": b, "t": row[k]["t"], "better": RANK[b] < RANK[a]})
        rows.append(row)
    rows.sort(key=lambda r: (-RANK[r["overall"]], -sum(RANK[r[k]["s"]] for k in AREAS), r["code"] or r["name"]))
    changed.sort(key=lambda c: c["better"])

    # last full week, Sunday to Saturday
    sunday = today - datetime.timedelta(days=(today.weekday() + 1) % 7)
    w0, w1 = (sunday - datetime.timedelta(days=7)).isoformat(), (sunday - datetime.timedelta(days=1)).isoformat()
    in_week = lambda d: w0 <= str(d or "")[:10] <= w1  # noqa: E731
    logged, loggers = 0.0, 0
    for seat, t in get("time").items():
        h = sum(num(e.get("h")) for w in (t.get("weeks") or {}).values() for e in w.get("entries") or [] if in_week(e.get("date")))
        h += sum(num(o.get("h")) for o in t.get("ot") or [] if in_week(o.get("date")))
        logged, loggers = logged + h, loggers + (h > 0)
    sent = due = 0
    soon = (today + datetime.timedelta(days=7)).isoformat()
    for p in live.values():
        for d in p.get("deliverables") or []:
            sent += d.get("status") == "Issued" and in_week(d.get("issued"))
            due += d.get("status") != "Issued" and today.isoformat() <= str(d.get("due") or "") <= soon
    fins = {k: f for k, f in get("finance").items() if k == "company" or k in get("projects")}
    inv = [i for f in fins.values() for i in f.get("invoices") or []]
    bills = [i for f in fins.values() for i in f.get("expenses") or []]
    owed, _ = _overdue(inv, today)
    billed = sum(num(i.get("amount")) * _rate(i) for i in inv if in_week(i.get("date")))
    got = sum(num(x.get("amount")) * (num(x.get("rate")) or _rate(i)) for i in inv for x in _pays(i) if in_week(x.get("date")))

    # waiting for somebody
    todo = []

    def add(sev, text, tab):
        todo.append({"sev": sev, "text": text, "tab": tab})

    vos = [(p, v) for p in live.values() for v in p.get("vos") or [] if (v.get("status") or "Pending") == "Pending"]
    if vos:
        add(WARN, f"{plural(len(vos), 'variation order')} to approve or reject ({sum(num(v.get('hours')) for _, v in vos):,.0f} h): " + ", ".join(sorted({p.get("code") or p.get("name") or "" for p, _ in vos})), "projects")
    if owed:
        add(BAD, f"{egp(owed)} overdue from clients", "invoices")
    ready = sum(_ready(p, fins.get(k) or {}, today) for k, p in get("projects").items())
    if ready:
        add(WARN, f"{egp(ready)} of payment milestones reached and not invoiced", "contracts")
    late_bills, _ = _overdue(bills, today)
    if late_bills:
        add(WARN, f"{egp(late_bills)} of supplier bills overdue", "expenses")
    wait = {}
    for seat, t in get("time").items():
        for wk, w in (t.get("weeks") or {}).items():
            a = ((get("approvals").get(seat) or {}).get("weeks") or {}).get(wk)
            if w.get("status") == "submitted" and not (a and str(a.get("at") or "") >= str(w.get("at") or "")) and wk < w0:
                boss = roster.get((roster.get(seat) or {}).get("manager") or "") or {}
                wait[boss.get("name") or "No manager"] = wait.get(boss.get("name") or "No manager", 0) + 1
    if wait:
        add(WARN, f"{plural(sum(wait.values()), 'timesheet')} waiting more than a week for approval: " + ", ".join(f"{k} ({n})" for k, n in sorted(wait.items(), key=lambda x: -x[1])[:5]), "hours")
    prev = (today.replace(day=1) - datetime.timedelta(days=1)).strftime("%Y-%m")
    carded = [k for k, s in people.items() if s.get("card")]
    final = sum(1 for k in carded if (((get("entries").get(k) or {}).get("periods") or {}).get(prev) or {}).get("status") == "final")
    if carded and final < len(carded) and today.day > 5:
        add(BAD if today.day > 8 else WARN, f"KPI results of {day(prev + '-01'):%B} are final for {final} of {len(carded)} people", "company")
    late_rfis = [(p, r) for k, p in live.items() for r in (get("rfis").get(k) or {}).get("items") or [] if rfis.overdue(r, today.isoformat())]
    if late_rfis:
        names = {}
        for p, _ in late_rfis:
            names[p.get("code") or p.get("name") or ""] = names.get(p.get("code") or p.get("name") or "", 0) + 1
        add(BAD if any(r["due"] < (today - datetime.timedelta(days=7)).isoformat() for _, r in late_rfis) else WARN,
            f"{plural(len(late_rfis), 'RFI')} past the answer date: " + ", ".join(f"{k} ({n})" for k, n in sorted(names.items(), key=lambda x: -x[1])[:6]), "rfis")
    # people planned over 100% on any working day of the next four weeks
    busy = []
    for k in people:
        plan = [r for r in (get("alloc").get(k) or {}).get("rows") or [] if r.get("p") in live]
        for n in range(28 if plan else 0):
            d = today + datetime.timedelta(days=n)
            if d.weekday() not in (4, 5) and sum(num(r.get("pct")) for r in plan if str(r.get("from")) <= d.isoformat() <= str(r.get("to"))) > 100:
                busy.append(people[k].get("name", ""))
                break
    if busy:
        add(WARN, f"{plural(len(busy), 'person', 'people')} planned over 100% in the next four weeks: " + ", ".join(busy[:6]) + (f" and {len(busy) - 6} more" if len(busy) > 6 else ""), "resplan")
    todo.sort(key=lambda x: -RANK[x["sev"]])

    return {"day": today.isoformat(), "since": (before or {}).get("day", ""), "projects": rows, "changed": changed, "todo": todo,
            "count": {k or "none": sum(r["overall"] == k for r in rows) for k in RANK},
            "week": {"from": w0, "to": w1, "hours": round(logged, 1), "loggers": loggers, "people": len(people), "sent": sent, "due": due,
                     "billed": whole(billed), "received": whole(got), "overdue": whole(owed), "toCollect": whole(sum(_left(i) * _rate(i) for i in inv))}}


# ---------- the email ----------
COLOR = {BAD: "#a8322b", WARN: "#8a5a00", GOOD: "#1d7a4c", NONE: "#6b7280"}
TINT = {BAD: "#f7dedb", WARN: "#f6e8c8", GOOD: "#dcf0e5", NONE: "#eef0f2"}


def subject(r):
    n = r["count"]
    return f"WIDEVUES weekly report, {day(r['day']):%-d %b %Y}: {n['bad']} red, {n['warn']} amber, {n['good']} green"


def facts(r):
    w = r["week"]
    return [("Hours logged", f"{w['hours']:,.0f} h by {w['loggers']} of {w['people']} people"), ("Deliverables sent", f"{w['sent']}"), ("Deliverables due in the next 7 days", f"{w['due']}"),
            ("Invoiced", egp(w["billed"])), ("Received from clients", egp(w["received"])), ("Still to collect", egp(w["toCollect"]) + (f" ({egp(w['overdue'])} overdue)" if w["overdue"] else ""))]


def change_text(c):
    return f"{c['p']}, {c['area']}: {WORDS[c['from']].lower()} to {WORDS[c['to']].lower()} ({c['t']})"


def as_text(r, url=""):
    span = f"{day(r['week']['from']):%-d %b} to {day(r['week']['to']):%-d %b %Y}"
    out = ["WIDEVUES weekly report", "", "WAITING FOR A DECISION OR ACTION"] + [f"- {t['text']}" for t in r["todo"] or [{"text": "Nothing"}]]
    out += ["", "PROJECTS"]
    for p in r["projects"]:
        out.append(f"{WORDS[p['overall']].upper()}  {(p['code'] + ' ' + p['name']).strip()}")
        out += [f"    {k.capitalize()}: {WORDS[p[k]['s']]}. {p[k]['t']}" for k in AREAS]
    if r["changed"]:
        out += ["", "CHANGED SINCE " + r["since"]] + ["- " + change_text(c) for c in r["changed"]]
    out += ["", "LAST WEEK, " + span] + [f"- {k}: {v}" for k, v in facts(r)]
    return "\n".join(out + (["", "Open the overview: " + url + "/#ceo"] if url else [])) + "\n"


def as_html(r, url=""):
    e = html.escape
    span = f"{day(r['week']['from']):%-d %b} to {day(r['week']['to']):%-d %b %Y}"
    h2 = lambda t: f'<h2 style="font-size:16px;margin:26px 0 8px;color:#1c2430">{e(t)}</h2>'  # noqa: E731
    chip = lambda s: f'<span style="display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px;font-weight:bold;color:{COLOR[s]};background:{TINT[s]}">{WORDS[s]}</span>'  # noqa: E731
    td = 'style="padding:9px 8px;border-bottom:1px solid #e4e6ea;vertical-align:top;font-size:13px"'
    out = [f'<div style="max-width:860px;margin:0 auto;padding:16px;font-family:Arial,Helvetica,sans-serif;color:#1c2430;line-height:1.45"><h1 style="font-size:20px;margin:0">WIDEVUES weekly report</h1><p style="margin:4px 0 0;color:#5b6472;font-size:13px">{day(r["day"]):%A, %-d %B %Y}</p>']
    out.append(h2("Waiting for a decision or action"))
    out.append('<ul style="margin:0;padding-left:18px;font-size:14px">' + "".join(f'<li style="margin:4px 0;color:{COLOR[t["sev"]]}">{e(t["text"])}</li>' for t in r["todo"]) + "</ul>" if r["todo"] else '<p style="font-size:14px;margin:0">Nothing is waiting.</p>')
    out.append(h2("Projects"))
    out.append('<table cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse"><tr>' + "".join(f'<th align="left" {td}>{t}</th>' for t in ("Project", "Time", "Hours", "Money", "Quality")) + "</tr>")
    for p in r["projects"]:
        out.append(f'<tr><td {td}><b>{e(p["code"] or p["name"])}</b><br><span style="color:#5b6472">{e(p["name"] if p["code"] else "")}</span></td>' + "".join(f'<td {td}>{chip(p[k]["s"])}<br><span style="color:#5b6472;font-size:12px">{e(p[k]["t"])}</span></td>' for k in AREAS) + "</tr>")
    out.append("</table>" if r["projects"] else "</table><p>No active projects.</p>")
    if r["changed"]:
        out.append(h2("Changed since " + f"{day(r['since']):%-d %b}") + '<ul style="margin:0;padding-left:18px;font-size:14px">' + "".join(f'<li style="margin:4px 0;color:{COLOR[GOOD if c["better"] else BAD]}">{e(change_text(c))}</li>' for c in r["changed"]) + "</ul>")
    out.append(h2("Last week, " + span) + '<table cellpadding="0" cellspacing="0" style="border-collapse:collapse">' + "".join(f'<tr><td {td}>{e(k)}</td><td {td}><b>{e(v)}</b></td></tr>' for k, v in facts(r)) + "</table>")
    if url:
        out.append(f'<p style="margin:24px 0"><a href="{e(url)}/#ceo" style="background:#a8772a;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;font-size:14px">Open the overview</a></p>')
    out.append('<p style="color:#5b6472;font-size:12px">Sent once a week to the people chosen in WIDEVUES under CEO overview. Contains company figures; do not forward outside the company.</p></div>')
    return "".join(out)
