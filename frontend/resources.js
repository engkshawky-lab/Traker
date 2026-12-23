/* Resources: who is planned on which project, for what share of their time, less leave and holidays;
   each department's need against the people it has; and planned against logged hours.
   alloc/{seat} holds rows [{id, p: project id, from, to, pct, note, name}] (name only labels the row in the change log). The work a department needs comes from the
   Year plan (app.js needHours), so the two screens always agree. */
(function () {
  "use strict";
  var A = window.TRapp, S = window.TRstate, X = window.MODX, esc = A.esc, hrs = A.hrs, MON = A.MON;
  var views = X.views, actions = X.actions, UI = X.UI, is = X.is, clone = X.clone, sheet = X.sheet, btn = X.btn, tiles = X.tiles, tbl = X.tbl, form = X.form, read = X.read, chip = X.chip;
  var $ = function (q) { return document.querySelector(q); };
  var HPD = 8, SHORT = 0.5; /* a gap under half an engineer is not reported */
  function mono(v) { return '<span class="mono">' + esc(v == null ? "" : v) + '</span>'; }
  function hint(t) { return '<div class="pad" style="color:var(--muted);font-size:13px">' + t + '</div>'; }
  function today() { return A.iso(new Date()); }
  function plus(day, n) { var a = day.split("-"); return A.iso(new Date(+a[0], +a[1] - 1, +a[2] + n)); }
  function short(d) { return +d.slice(8) + " " + MON[+d.slice(5, 7) - 1]; }
  function one(n) { return (Math.round(n * 10) / 10).toFixed(1).replace(/\.0$/, ""); }
  function byId(list, id) { return list.filter(function (x) { return x.id === id; })[0]; }
  function sum(list, f) { return list.reduce(function (s, x) { return s + (+f(x) || 0); }, 0); }

  /* ---------- the plan ---------- */
  function rowsOf(seat) { return (S.alloc[seat] || {}).rows || []; }
  /* a closed or deleted project no longer takes anyone's time */
  function live(pid) { var p = S.projects[pid]; return p ? p.status !== "closed" : !!((window.TR && window.TR.projectNames) || {})[pid]; }
  function label(pid) { var p = S.projects[pid]; return p ? (p.code || p.name) : A.projName(pid); }
  function away(seat) {
    var items = (S.leaveapp[seat] || {}).items || {};
    var own = ((S.leave[seat] || {}).requests || []).filter(function (r) { return r.type !== "Permission" && (items[r.id] || {}).status === "approved"; }).map(function (r) { return [r.from, r.to || r.from]; });
    return own.concat(((window.TR && window.TR.away) || {})[seat] || []);
  }
  /* results are kept until any of the records they come from changes */
  var memo = {}, seen = [];
  function kept(key, fn) {
    var now = [S.alloc, S.leave, S.leaveapp, S.projects, S.roster, S.config, window.TR && window.TR.away, today()];
    if (now.some(function (x, i) { return x !== seen[i]; })) { seen = now; memo = {}; }
    return key in memo ? memo[key] : (memo[key] = fn());
  }
  function workingDays(from, to) { return kept("d" + from + to, function () { var out = [], d = from; while (d <= to) { if (A.isWorkday(d)) out.push(d); d = plus(d, 1); } return out; }); }
  /* one person over a period: days in it, days away, days planned, and the busiest single day in % */
  function load(seat, from, to) {
    return kept("l" + seat + "|" + from + to, function () {
      var rows = rowsOf(seat).filter(function (r) { return live(r.p) && r.from <= to && r.to >= from; }), off = away(seat), o = { work: 0, off: 0, avail: 0, plan: 0, peak: 0, by: {} };
      workingDays(from, to).forEach(function (d) {
        o.work++;
        if (off.some(function (r) { return r[0] <= d && d <= r[1]; })) { o.off++; return; }
        o.avail++; var t = 0;
        rows.forEach(function (r) { if (r.from <= d && d <= r.to) { t += +r.pct; o.by[r.p] = (o.by[r.p] || 0) + r.pct / 100; } });
        o.plan += t / 100; if (t > o.peak) o.peak = t;
      });
      o.pct = o.avail ? o.plan / o.avail * 100 : null; o.free = Math.max(0, o.avail - o.plan); o.over = o.peak > 100.01;
      return o;
    });
  }
  /* columns: the next weeks (Sunday to Thursday) or months, moved by `off` steps */
  function periods(kind, n, off) {
    var out = [], t = today(), i;
    if (kind === "week") { for (i = 0; i < n; i++) { var w = A.wkShift(A.wkStart(new Date()), i + off); out.push({ from: w, to: plus(w, 4), label: short(w), long: short(w) + " – " + short(plus(w, 4)), now: w <= t && t <= plus(w, 6) }); } return out; }
    for (i = 0; i < n; i++) { var m = A.shift(t.slice(0, 7), i + off), last = A.iso(new Date(+m.slice(0, 4), +m.slice(5), 0)); out.push({ from: m + "-01", to: last, label: MON[+m.slice(5) - 1], long: A.plabel(m), now: m === t.slice(0, 7) }); }
    return out;
  }

  /* ---------- need against people, by department ---------- */
  function deptPeople(d) { return X.inpost().filter(function (s) { return s.team === d && s.role !== "management"; }); }
  function active() { return A.projects().filter(function (p) { return p.status !== "closed"; }); }
  function onDept(p, d) { return (p.depts || []).indexOf(d) >= 0 || (p.deliverables || []).some(function (x) { return x.dept === d; }); }
  /* in engineers: need (from the Year plan), have (after leave), planned. This month counts from today, not from the 1st. */
  function dept(d, pr) {
    var t = today(), from = pr.from < t && pr.to >= t ? t : pr.from;
    return kept("n" + d + "|" + from + pr.to, function () {
      var w = workingDays(from, pr.to).length || 1, o = { need: 0, have: 0, plan: 0, by: {} };
      active().forEach(function (p) { if (!onDept(p, d)) return; var h = A.needHours(p, d, from, pr.to); if (h) { o.by[p.id] = h / HPD / w; o.need += h / HPD / w; } });
      deptPeople(d).forEach(function (s) { var l = load(s.id, from, pr.to); o.have += l.avail / w; o.plan += l.plan / w; });
      o.gap = o.need - o.have; return o;
    });
  }
  function depts() { return kept("depts", function () { return A.ypDepts(); }); }
  /* people whose time goes to projects: their department works on one, or they are planned or on a team themselves.
     Office staff (administration, finance…) are left out of the counts and the alarms. */
  function projectStaff(list) { return list.filter(function (s) { return depts().indexOf(s.team) >= 0 || rowsOf(s.id).length || active().some(function (p) { return A.onProject(p, s.id); }); }); }
  function shortfall(d, months) {
    var ps = periods("month", months, 0), run = [], best = [];
    ps.forEach(function (p) { var x = dept(d, p); if (x.gap >= SHORT) { run.push({ p: p, gap: x.gap }); if (run.length > best.length) best = run.slice(); } else run = []; });
    if (!best.length) return null;
    var avg = sum(best, function (x) { return x.gap; }) / best.length, peak = Math.max.apply(null, best.map(function (x) { return x.gap; }));
    return { dept: d, months: best.length, first: best[0].p, last: best[best.length - 1].p, peak: peak, hire: best.length >= 3 ? Math.max(1, Math.round(avg)) : 0 };
  }

  /* ---------- who may do what ---------- */
  function planner() { return is("admin", "executive", "pm"); }
  function team(c) {
    var list = planner() || is("hr") ? X.inpost().filter(function (s) { return s.role !== "management"; }) : c.scope.filter(function (s) { return !s.vacant && s.id !== c.seatId; });
    return c.preview && c.eff !== "management" ? c.scope.filter(function (s) { return !s.vacant; }) : list;
  }
  function mayPlan(c, seat) { return !c.preview && !!S.db && (planner() || (is("team_leader") && c.mine !== seat && c.scope.some(function (s) { return s.id === seat; }))); }

  /* ---------- resource plan ---------- */
  function seg(key, cur, opts) { return '<nav class="seg2">' + opts.map(function (o) { return btn(o[1], "rs-set", { k: key, val: o[0] }, "sm" + (cur === o[0] ? " pri" : "")); }).join("") + '</nav>'; }
  function cell(l, p, seat, pick) {
    var cls = l.over ? "over" : l.pct == null ? "off" : l.pct < 1 ? "none" : l.pct >= 85 ? "full" : "part";
    var tip = p.long + ": " + (l.pct == null ? "away all of it" : Math.round(l.pct) + "% planned") + (l.over ? " · busiest day " + Math.round(l.peak) + "%" : "") + (l.off ? " · " + l.off + " working day" + (l.off > 1 ? "s" : "") + " away" : "")
      + Object.keys(l.by).map(function (k) { return " · " + label(k) + " " + Math.round(l.by[k] / l.avail * 100) + "%"; }).join("");
    return '<td class="rc ' + cls + (p.now ? " now" : "") + '"><button type="button" data-m="rs-pick" data-seat="' + esc(seat) + '" data-from="' + p.from + '" title="' + esc(tip) + '" aria-label="' + esc(tip) + '"' + (pick ? ' aria-pressed="true"' : "") + '>'
      + (l.pct == null ? (l.work ? "Away" : "Holiday") : l.pct < 1 ? "–" : Math.round(l.pct) + "%") + (l.over && l.pct <= 100 ? '<span class="t2">peak ' + Math.round(l.peak) + "%</span>" : l.off && l.avail ? '<span class="t2">' + l.off + "d away</span>" : "") + '</button></td>';
  }
  function projOpts(cur) {
    var l = active().map(function (p) { return [p.id, (p.code ? p.code + " · " : "") + p.name]; });
    if (cur && !byId(active(), cur)) l.push([cur, A.projName(cur)]);
    return [["", "Choose a project…"]].concat(l);
  }
  function AF(cur) { return [{ k: "p", label: "Project", type: "select", options: projOpts(cur) }, { k: "pct", label: "Share of their time (%)", type: "number" }, { k: "from", label: "From", type: "date" }, { k: "to", label: "To", type: "date" }, { k: "note", label: "Note (optional)", full: true }]; }
  function freePct(seat, from, to) { var l = load(seat, from, to); return Math.max(0, Math.round((100 - l.peak) / 5) * 5); }
  function endOf(p) { return (p && (p.end || A.finishOf(p.start, p.days))) || ""; }
  function person(c, id) {
    var s = S.roster[id], can = mayPlan(c, id), t = today(), e = UI.edit && UI.edit.v === "resplan" && UI.edit.seat === id ? UI.edit : null, rows = rowsOf(id).slice().sort(function (a, b) { return a.from < b.from ? -1 : 1; });
    var old = rows.filter(function (r) { return r.to < t; }).length, l = load(id, t, plus(t, 27)), aw = away(id).filter(function (r) { return r[1] >= t; }).sort();
    var un = active().filter(function (p) { return A.onProject(p, id) && !rows.some(function (r) { return r.p === p.id && r.to >= t; }); });
    var h = '<div id="rs-person">' + sheet(esc(s.name) + '<span class="hint0"> · ' + esc(s.title || "") + '</span>',
      tiles([["Next four weeks", l.pct == null ? "Away" : Math.round(l.pct) + "%"], ["Busiest day", Math.round(l.peak) + "%"], ["Free days", one(l.free)], ["Days away", l.off]])
      + tbl(["Project", "#Share", "From", "To", "Note", ""], rows.filter(function (r) { return UI.f.rsOld || r.to >= t; }).map(function (r) {
        return ['<b>' + esc(label(r.p)) + '</b>' + (S.projects[r.p] && S.projects[r.p].code ? '<span class="t2">' + esc(S.projects[r.p].name) + '</span>' : "") + (live(r.p) ? "" : " " + chip("Closed", "")), Math.round(r.pct) + "%", mono(r.from), mono(r.to), esc(r.note || ""),
          can ? btn("Edit", "rs-edit", { seat: id, id: r.id }) + " " + btn("Remove", "rs-del", { seat: id, id: r.id, confirm: "Confirm remove" }) : ""];
      }), "Not planned on any project from today on.")
      + (aw.length ? hint("Away: " + aw.map(function (r) { return mono(r[0]) + (r[1] !== r[0] ? " → " + mono(r[1]) : ""); }).join(", ") + ". Days away are left out of the plan automatically.") : "")
      + (can && un.length && !e ? '<div class="pad">On the project team but not planned: ' + un.map(function (p) { return btn("Plan " + esc(p.code || p.name), "rs-new", { seat: id, p: p.id }); }).join(" ") + '</div>' : ""),
      (old ? btn(UI.f.rsOld ? "Hide past" : "Show past (" + old + ")", "rs-old") + " " : "") + (can && !e ? btn("Add project", "rs-new", { seat: id }, "sm pri") + " " : "") + btn("Close", "rs-close"));
    if (e) h += sheet(e.isNew ? "Plan " + esc(s.name) + " on a project" : "Edit plan", form(AF(e.o.p), e.o, btn("Save plan", "rs-save", {}, "pri") + " " + btn("Cancel", "edit-close", {}, "")));
    return h + '</div>';
  }
  function show(id) { setTimeout(function () { var e = $(id); if (e) e.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, 0); }
  views.resplan = function (c) {
    var wk = UI.f.rsk !== "month", n = wk ? 10 : 6, per = periods(wk ? "week" : "month", n, UI.f.rso || 0), whole = team(c), staff = projectStaff(whole), f = UI.f.rsd || (staff.length ? "" : "*"), all = whole, show0 = UI.f.rss || "", t = today(), t4 = plus(t, 27);
    var teams = A.teamNames().filter(function (d) { return all.some(function (s) { return s.team === d; }); }), other = all.filter(function (s) { return teams.indexOf(s.team) < 0; });
    var list = f === "*" ? whole : f ? whole.filter(function (s) { return s.team === f; }) : staff, any = list.some(function (s) { return rowsOf(s.id).length; });
    var span = function (s) { return per.map(function (p) { return load(s.id, p.from, p.to); }); };
    var over = list.filter(function (s) { return load(s.id, t, plus(t, 55)).over; }), idle = list.filter(function (s) { var l = load(s.id, t, t4); return l.avail && l.plan < 0.01; }), free = sum(list, function (s) { return load(s.id, t, t4).free; }), av = sum(list, function (s) { return load(s.id, t, t4).avail; });
    var vis = list.filter(function (s) { return show0 === "over" ? over.indexOf(s) >= 0 : show0 === "idle" ? idle.indexOf(s) >= 0 : show0 === "free" ? load(s.id, t, t4).free >= 2 : true; });
    if (UI.f.rsp && !byId(all, UI.f.rsp)) UI.f.rsp = "";
    var body = function (d, ps) {
      if (!ps.length) return "";
      var tot = per.map(function (p) { var a = 0, b = 0; ps.forEach(function (s) { var l = load(s.id, p.from, p.to); a += l.avail; b += l.plan; }); return a ? Math.round(b / a * 100) + "%" : "–"; });
      return '<tr class="rdept"><th scope="rowgroup">' + esc(d) + '<span class="t2">' + ps.length + (ps.length > 1 ? " people" : " person") + '</span></th>' + tot.map(function (x) { return '<td>' + x + '</td>'; }).join("") + '</tr>'
        + ps.map(function (s) { return '<tr class="' + (UI.f.rsp === s.id ? "sel" : "") + '"><td><button type="button" class="lnk" data-m="rs-pick" data-seat="' + esc(s.id) + '"><b>' + esc(s.name) + '</b></button><span class="t2">' + esc(s.title || "") + '</span></td>' + span(s).map(function (l, i) { return cell(l, per[i], s.id); }).join("") + '</tr>'; }).join("");
    };
    var h = sheet("Resource plan · who works on what", tiles([["People", list.length], ["Planned, next four weeks", av ? Math.round((av - free) / av * 100) + "%" : "—"], ["Planned over 100%", over.length ? '<span style="color:var(--bad)">' + over.length + '</span>' : "0"], ["Nothing planned", idle.length]])
      + '<div class="filters">' + seg("rsk", wk ? "week" : "month", [["week", "Weekly"], ["month", "Monthly"]]) + ' ' + btn("‹", "rs-move", { n: -1 }) + ' <b class="mono">' + esc(per[0].long.split(" – ")[0] + " → " + per[n - 1].long.split(" – ").pop()) + '</b> ' + btn("›", "rs-move", { n: 1 }) + (UI.f.rso ? " " + btn("Today", "rs-now") : "")
      + ' <select data-pick="rsd" aria-label="Department"><option value="">Project departments</option><option value="*"' + (f === "*" ? " selected" : "") + '>Everyone in the company</option>' + teams.map(function (d) { return '<option' + (f === d ? " selected" : "") + '>' + esc(d) + '</option>'; }).join("") + '</select>'
      + ' <select data-pick="rss" aria-label="Show">' + [["", "Any load"], ["over", "Over 100%"], ["free", "With free time"], ["idle", "Nothing planned"]].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === show0 ? " selected" : "") + '>' + o[1] + '</option>'; }).join("") + '</select><span class="sp"></span>'
      + (planner() && !c.preview ? btn("Plan a project team", "rt-open", {}, "sm pri") + " " : "") + btn("Export CSV", "rs-csv") + '</div>'
      + (any ? "" : '<div class="pad">Nobody is planned yet. ' + (planner() ? "Start with “Plan a project team”: choose a project, then give each member a share of their time." : is("team_leader") ? "Choose a person below, then “Add project”." : "") + '</div>'));
    h += teamForm(c);
    if (UI.f.rsp) h += person(c, UI.f.rsp);
    h += '<section class="sheet">' + (vis.length ? '<div class="scroll"><table class="rplan"><thead><tr><th>Name</th>' + per.map(function (p) { return '<th class="' + (p.now ? "now" : "") + '" title="' + esc(p.long) + '">' + p.label + '</th>'; }).join("") + '</tr></thead><tbody>'
      + teams.map(function (d) { return body(d, vis.filter(function (s) { return s.team === d; })); }).join("") + body("Other", vis.filter(function (s) { return other.indexOf(s) >= 0; })) + '</tbody></table></div>' : '<div class="empty">Nobody matches this filter.</div>')
      + '<div class="pad rkey"><span class="full">85–100%</span><span class="part">has free time</span><span class="none">nothing planned</span><span class="over">over 100%</span><span class="off">away</span></div>'
      + hint("Each figure is the share of a person’s available days that is planned on projects, after approved leave and public holidays. Choose a name or a figure to see or change that person’s plan.") + '</section>';
    return h + holidays(c);
  };
  actions["rs-set"] = function (d) { UI.f[d.k] = d.val; UI.f.rso = 0; };
  actions["rs-move"] = function (d) { UI.f.rso = (UI.f.rso || 0) + (+d.n) * (UI.f.rsk === "month" ? 3 : 4); };
  actions["rs-now"] = function () { UI.f.rso = 0; };
  actions["rs-old"] = function () { UI.f.rsOld = !UI.f.rsOld; };
  actions["rs-pick"] = function (d) { UI.f.rsp = d.seat; UI.edit = null; show("#rs-person"); };
  actions["rs-close"] = function () { UI.f.rsp = ""; UI.edit = null; };
  actions["rs-new"] = function (d) {
    var p = S.projects[d.p], t = today(), from = p && p.start > t ? p.start : t, to = endOf(p); if (!to || to < from) to = plus(from, 89);
    UI.edit = { v: "resplan", seat: d.seat, id: A.newId(), isNew: true, o: { p: d.p || "", from: from, to: to, pct: freePct(d.seat, from, to) || "" } }; show("#rs-person");
  };
  actions["rs-edit"] = function (d) { var r = byId(rowsOf(d.seat), d.id); if (r) { UI.edit = { v: "resplan", seat: d.seat, id: d.id, o: clone(r) }; show("#rs-person"); } };
  function problem(seat, r) {
    if (!r.p) return "Choose the project.";
    if (!(r.pct > 0 && r.pct <= 100)) return "Enter a share between 1 and 100%.";
    if (!r.from || !r.to) return "Enter the first and the last day.";
    if (r.to < r.from) return "The last day is before the first day.";
    if (rowsOf(seat).some(function (x) { return x.id !== r.id && x.p === r.p && x.from <= r.to && x.to >= r.from; })) return A.projName(r.p) + " is already planned in these dates. Edit that line instead.";
    return "";
  }
  /* the busiest day once `r` is in the plan */
  function peakWith(seat, r) {
    var rows = rowsOf(seat).filter(function (x) { return x.id !== r.id && live(x.p); }).concat([r]), off = away(seat), m = 0;
    workingDays(r.from, r.to).forEach(function (d) { if (off.some(function (o) { return o[0] <= d && d <= o[1]; })) return; m = Math.max(m, sum(rows.filter(function (x) { return x.from <= d && d <= x.to; }), function (x) { return x.pct; })); });
    return m;
  }
  function saveRows(seat, mut) { var doc = { rows: clone({ r: rowsOf(seat) }).r }; mut(doc.rows); return function () { return S.db.doc("alloc/" + seat).set(doc); }; }
  actions["rs-save"] = function () {
    var e = UI.edit, v = read(AF()), r = { id: e.id, p: v.p, from: v.from, to: v.to, pct: Math.round(+v.pct || 0), note: v.note.slice(0, 200), name: v.p ? A.projName(v.p) : "" }, bad = problem(e.seat, r);
    e.o = v; if (bad) { A.toast(bad); return; }
    var pk = peakWith(e.seat, r), run = saveRows(e.seat, function (rows) { var i = rows.findIndex(function (x) { return x.id === r.id; }); if (i >= 0) rows[i] = r; else rows.push(r); });
    UI.edit = null;
    A.write(function () { return run().catch(function (err) { if (!UI.edit) { UI.edit = e; window.TRrender(); } throw err; }); }, pk > 100 ? "Saved. " + X.seatName(e.seat) + " is now planned at " + Math.round(pk) + "% on the busiest day." : "Plan saved.");
  };
  actions["rs-del"] = function (d) { A.write(saveRows(d.seat, function (rows) { var i = rows.findIndex(function (x) { return x.id === d.id; }); if (i >= 0) rows.splice(i, 1); }), "Removed from the plan."); };
  actions["rs-csv"] = function () {
    var c = A.ctx(), out = []; team(c).forEach(function (s) { rowsOf(s.id).forEach(function (r) { out.push([s.name, s.team, (S.projects[r.p] || {}).code || "", A.projName(r.p), r.pct, r.from, r.to, r.note || ""]); }); });
    X.csv("resource-plan.csv", ["Name", "Department", "Project code", "Project", "Share %", "From", "To", "Note"], out);
  };

  /* plan everyone on a project in one go */
  function teamOf(p) { return X.inpost().filter(function (s) { return s.role !== "management" && (A.onProject(p, s.id) || rowsOf(s.id).some(function (r) { return r.p === p.id; })); }); }
  function teamForm(c) {
    var e = UI.edit && UI.edit.v === "resteam" ? UI.edit : null; if (!e || !planner() || c.preview) return "";
    var p = S.projects[e.p], h = '<div class="form"><label class="f"><span class="lbl">Project</span><select id="rt-p">' + projOpts().map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === e.p ? " selected" : "") + '>' + esc(o[1]) + '</option>'; }).join("") + '</select></label>'
      + '<label class="f"><span class="lbl">From</span><input type="date" id="rt-from" value="' + esc(e.from || "") + '"></label><label class="f"><span class="lbl">To</span><input type="date" id="rt-to" value="' + esc(e.to || "") + '"></label></div>';
    if (p) {
      var list = teamOf(p);
      h += tbl(["Name", "Department", "Already planned on it", "Free in these dates", "Share (%)"], list.map(function (s) {
        var on = rowsOf(s.id).filter(function (r) { return r.p === p.id && r.from <= e.to && r.to >= e.from; }), fr = freePct(s.id, e.from, e.to);
        return ['<b>' + esc(s.name) + '</b><span class="t2">' + esc(s.title || "") + '</span>', esc(s.team), on.length ? on.map(function (r) { return Math.round(r.pct) + "% " + mono(r.from) + " → " + mono(r.to); }).join("<br>") : "—", fr + "%",
          on.length ? '<span class="t2">Edit it under the person</span>' : '<input type="number" min="0" max="100" step="5" class="num6" data-rt="' + esc(s.id) + '" value="' + esc(e.pct[s.id] == null ? "" : e.pct[s.id]) + '" placeholder="0" aria-label="Share for ' + esc(s.name) + '">'];
      }), "Nobody is on this project’s team yet. Add them under Projects → Edit project → Team, or plan each person from the list below.")
        + hint("Leave a person empty to skip them. People come from the project team; what each department needs is in Capacity and hiring.");
    }
    return '<div id="rs-team">' + sheet("Plan a project team", h + '<div class="actions">' + btn("Save plan", "rt-save", {}, "pri") + " " + btn("Cancel", "edit-close", {}, "") + '</div>') + '</div>';
  }
  function rtTyped() { var e = UI.edit; if (!e || e.v !== "resteam" || !$("#rt-from")) return; e.from = $("#rt-from").value; e.to = $("#rt-to").value; document.querySelectorAll("[data-rt]").forEach(function (x) { e.pct[x.dataset.rt] = x.value; }); }
  actions["rt-open"] = function () { var t = today(); UI.edit = { v: "resteam", p: "", from: t, to: plus(t, 89), pct: {} }; show("#rs-team"); };
  document.addEventListener("change", function (ev) {
    var id = ev.target.id, e = UI.edit; if (["rt-p", "rt-from", "rt-to"].indexOf(id) < 0 || !e || e.v !== "resteam") return;
    rtTyped();
    if (id === "rt-p") { var p = S.projects[ev.target.value], t = today(); e.p = ev.target.value; e.pct = {}; if (p) { e.from = p.start > t ? p.start : t; var z = endOf(p); e.to = z >= e.from ? z : plus(e.from, 89); } }
    window.TRrender();
  });
  actions["rt-save"] = function () {
    rtTyped(); var e = UI.edit, todo = [], bad = "", hot = 0;
    if (!e.p) { A.toast("Choose the project."); return; }
    teamOf(S.projects[e.p]).forEach(function (s) {
      var v = Math.round(+e.pct[s.id] || 0); if (!v || bad) return;
      var r = { id: A.newId(), p: e.p, from: e.from, to: e.to, pct: v, note: "", name: A.projName(e.p) }; bad = problem(s.id, r); if (bad) { bad = s.name + ": " + bad; return; }
      if (peakWith(s.id, r) > 100) hot++; todo.push(saveRows(s.id, function (rows) { rows.push(r); }));
    });
    if (bad) { A.toast(bad); return; }
    if (!todo.length) { A.toast("Enter a share for at least one person."); return; }
    UI.edit = null;
    A.write(function () { return todo.reduce(function (ch, fn) { return ch.then(fn); }, Promise.resolve()).catch(function (err) { if (!UI.edit) { UI.edit = e; window.TRrender(); } throw err; }); },
      todo.length + (todo.length > 1 ? " people" : " person") + " planned." + (hot ? " " + hot + " now over 100%." : ""));
  };

  /* ---------- public holidays ---------- */
  var HF = [{ k: "name", label: "Holiday" }, { k: "from", label: "First day", type: "date" }, { k: "to", label: "Last day", type: "date" }];
  function hol() { return (S.config.holidays || {}).list || []; }
  function holidays(c) {
    var can = is("admin", "executive", "pm", "hr") && !c.preview, list = hol().filter(function (x) { return x.to >= today(); }).sort(function (a, b) { return a.from < b.from ? -1 : 1; }), e = UI.edit && UI.edit.v === "holiday";
    if (!can && !list.length) return "";
    return sheet("Public holidays", (e ? form(HF, UI.edit.o, btn("Save holiday", "hol-save", {}, "pri") + " " + btn("Cancel", "edit-close", {}, "")) : "")
      + tbl(["Holiday", "First day", "Last day", ""], list.map(function (x) { return ['<b>' + esc(x.name) + '</b>', mono(x.from), mono(x.to), can ? btn("Remove", "hol-del", { id: x.id, confirm: "Confirm remove" }) : ""]; }), "No coming holidays entered. Holidays are not counted as working days in this plan, the Year plan or leave requests."),
      can && !e ? btn("Add holiday", "hol-new") : "");
  }
  actions["hol-new"] = function () { UI.edit = { v: "holiday", o: {} }; };
  actions["hol-save"] = function () {
    var v = read(HF), e = UI.edit; e.o = v; if (!v.name || !v.from) { A.toast("Enter the holiday and its first day."); return; } if (!v.to) v.to = v.from; if (v.to < v.from || v.to > plus(v.from, 30)) { A.toast("Check the last day."); return; }
    UI.edit = null; X.put("config/holidays", { list: hol().concat([{ id: A.newId(), name: v.name, from: v.from, to: v.to }]) }, "Holiday saved.");
  };
  actions["hol-del"] = function (d) { X.put("config/holidays", { list: hol().filter(function (x) { return x.id !== d.id; }) }, "Holiday removed."); };

  /* ---------- capacity and hiring ---------- */
  views.capacity = function (c) {
    var per = periods("month", 6, 0), all = depts(), mine = planner() || is("hr") ? all : all.filter(function (d) { return c.seat && (d === c.seat.team || team(c).some(function (s) { return s.team === d; })); });
    var open = function (d) { return A.seats().filter(function (s) { return s.vacant && s.team === d; }).length; };
    var sf = mine.map(function (d) { return shortfall(d, 6); }).filter(Boolean), hire = sum(sf, function (x) { return x.hire; }), vac = sum(mine, open);
    var rows = mine.map(function (d) {
      var s = byId(sf.map(function (x) { return { id: x.dept, x: x }; }), d), n = deptPeople(d).length, spare = Math.min.apply(null, per.map(function (p) { return -dept(d, p).gap; }));
      var act = s ? (s.x.hire ? '<b>Hire ' + s.x.hire + '</b><span class="t2">needed from ' + esc(s.x.first.long) + (open(d) ? "; " + open(d) + " open seat" + (open(d) > 1 ? "s" : "") + " already" : "") + '</span>' : '<b>Cover ' + one(s.x.peak) + '</b><span class="t2">' + esc(s.x.first.long + (s.x.months > 1 ? " and " + s.x.last.long : "")) + ": overtime, another team or outside help</span>") : spare >= 1 ? '<span class="t2">Room for ' + one(Math.floor(spare)) + ' more all six months</span>' : '<span class="t2">' + (per.some(function (p) { return dept(d, p).need >= 0.05; }) ? "Enough people" : "No hours planned for it") + "</span>";
      return '<tr class="' + (UI.f.cpd === d ? "sel" : "") + '"><td><button type="button" class="lnk" data-m="cp-pick" data-d="' + esc(d) + '"><b>' + esc(d) + '</b></button><span class="t2">' + n + " in post</span></td>"
        + per.map(function (p) { var x = dept(d, p), cls = x.gap >= SHORT ? "over" : x.need < 0.05 ? "none" : x.need >= x.have * 0.85 ? "full" : "part"; return '<td class="rc ' + cls + (p.now ? " now" : "") + '" title="' + esc(p.long + ": need " + one(x.need) + ", available " + one(x.have) + ", planned " + one(x.plan)) + '"><b>' + one(x.need) + '</b> / ' + one(x.have) + '<span class="t2">' + (x.gap >= SHORT ? "short " + one(x.gap) : "planned " + one(x.plan)) + '</span></td>'; }).join("") + '<td>' + act + '</td></tr>';
    });
    var h = sheet("Capacity and hiring · next six months", tiles([["Departments short", sf.length ? '<span style="color:var(--bad)">' + sf.length + '</span>' : "0"], ["People to hire", hire], ["Open seats in the organisation", vac], ["People in post", sum(mine, function (d) { return deptPeople(d).length; })]])
      + (rows.length ? '<div class="scroll"><table class="rplan cap"><thead><tr><th>Department</th>' + per.map(function (p) { return '<th class="' + (p.now ? "now" : "") + '">' + p.label + '</th>'; }).join("") + '<th>What to do</th></tr></thead><tbody>' + rows.join("") + '</tbody></table></div>' : '<div class="empty">No departments yet.</div>')
      + hint("<b>Engineers needed / engineers available.</b> Need comes from the Year plan: the hours of deliverables not sent yet and of active projects, spread over their dates. Available is everyone in post after approved leave and holidays. Hiring is suggested when a department is short for three months or more in a row; a shorter gap is better covered."), btn("Export CSV", "cp-csv"));
    /* projects the need leaves out, so a low figure is not mistaken for spare people */
    var gaps = active().map(function (p) { var why = []; if (!p.start || !endOf(p)) why.push("no dates"); else if (endOf(p) < today()) why.push("finish date has passed"); (p.depts || []).forEach(function (d) { if (mine.indexOf(d) >= 0 && !(+((p.deptHours || {})[d]) > 0)) why.push("no hours for " + d); }); var late = (p.deliverables || []).filter(function (x) { return x.status !== "Issued" && x.due && x.due < today() && mine.indexOf(x.dept) >= 0; }).length; if (late) why.push(late + " overdue deliverable" + (late > 1 ? "s" : "") + " still to finish"); return { p: p, why: why }; }).filter(function (x) { return x.why.length; });
    if (UI.f.cpd && mine.indexOf(UI.f.cpd) >= 0) {
      var d = UI.f.cpd, ps = active().filter(function (p) { return onDept(p, d); });
      h += '<div id="cp-dept">' + sheet(esc(d) + " · by project", ps.length ? '<div class="scroll"><table class="rplan cap"><thead><tr><th>Project</th>' + per.map(function (p) { return '<th>' + p.label + '</th>'; }).join("") + '</tr></thead><tbody>' + ps.map(function (pr) {
        return '<tr><td><b>' + esc(pr.code || pr.name) + '</b>' + (pr.code ? '<span class="t2">' + esc(pr.name) + '</span>' : "") + '</td>' + per.map(function (p) {
          var t = today(), from = p.from < t ? t : p.from, w = workingDays(from, p.to).length || 1, need = dept(d, p).by[pr.id] || 0, plan = sum(deptPeople(d), function (s) { return load(s.id, from, p.to).by[pr.id] || 0; }) / w;
          return '<td class="rc ' + (need - plan >= SHORT ? "over" : need < 0.05 && plan < 0.05 ? "none" : "part") + '"><b>' + one(need) + '</b> / ' + one(plan) + '</td>'; }).join("") + '</tr>'; }).join("") + '</tbody></table></div>' + hint("Engineers needed / engineers planned on the project. Red means the project needs more people than the Resource plan gives it.") : '<div class="empty">No active projects for this department.</div>', btn("Close", "cp-pick", { d: "" })) + '</div>';
    }
    if (gaps.length) h += sheet("Projects this may understate", tbl(["Project", "Why"], gaps.map(function (x) { return ['<b>' + esc(x.p.code || x.p.name) + '</b><span class="t2">' + esc(x.p.code ? x.p.name : "") + '</span>', esc(x.why.join(", "))]; })) + hint("Their work is missing or only partly counted in the need above until the dates and department hours are completed under Projects."));
    return h;
  };
  actions["cp-pick"] = function (d) { UI.f.cpd = UI.f.cpd === d.d ? "" : d.d; if (UI.f.cpd) show("#cp-dept"); };
  actions["cp-csv"] = function () { var per = periods("month", 6, 0), out = []; depts().forEach(function (d) { per.forEach(function (p) { var x = dept(d, p); out.push([d, p.long, one(x.need), one(x.have), one(x.plan), one(Math.max(0, x.gap))]); }); }); X.csv("capacity.csv", ["Department", "Month", "Engineers needed", "Available", "Planned", "Short by"], out); };

  /* ---------- a person's own workload ---------- */
  views.myload = function (c) {
    var per = periods("week", 8, 0), id = c.seatId, ls = per.map(function (p) { return load(id, p.from, p.to); }), ids = {}; ls.forEach(function (l) { Object.keys(l.by).forEach(function (k) { ids[k] = 1; }); });
    var t = today(), l4 = load(id, t, plus(t, 27)), keys = Object.keys(ids);
    var h = sheet("My workload · next eight weeks", tiles([["Next four weeks", l4.pct == null ? "Away" : Math.round(l4.pct) + "%"], ["Projects", keys.length], ["Free days", one(l4.free)], ["Days away", l4.off]])
      + (keys.length ? '<div class="scroll"><table class="rplan"><thead><tr><th>Project</th>' + per.map(function (p) { return '<th class="' + (p.now ? "now" : "") + '">' + p.label + '</th>'; }).join("") + '</tr></thead><tbody>'
        + keys.map(function (k) { return '<tr><td><b>' + esc(label(k)) + '</b><span class="t2">' + esc((S.projects[k] || {}).code ? S.projects[k].name : "") + '</span></td>' + ls.map(function (l) { var v = l.avail ? (l.by[k] || 0) / l.avail * 100 : 0; return '<td class="rc ' + (v ? "part" : "none") + '">' + (v ? Math.round(v) + "%<span class=\"t2\">" + hrs((l.by[k] || 0) * HPD) + " h</span>" : "–") + '</td>'; }).join("") + '</tr>'; }).join("")
        + '<tr class="rdept"><th>Total</th>' + ls.map(function (l) { return '<td>' + (l.pct == null ? "Away" : Math.round(l.pct) + "%") + '</td>'; }).join("") + '</tr></tbody></table></div>' : '<div class="empty">Nothing is planned for you yet. Your team leader or the project management office plans this.</div>')
      + hint("If a week shows more than 100%, talk to your team leader about what comes first."));
    var past = periods("week", 4, -4).map(function (p) { return versus(id, p.from, p.to); });
    return h + sheet("Planned and logged · last four weeks", tbl(["Week", "#Planned hours", "#Logged hours"], past.map(function (x) { return [mono(x.from), hrs(x.plan), hrs(x.log)]; })));
  };
  function versus(seat, from, to) { var l = load(seat, from, to), h = 0; for (var w = A.wkStart(new Date(from + "T00:00:00")); w <= to; w = A.wkShift(w, 1)) ((A.tWeek(A.uidOfSeat(seat), w) || {}).entries || []).forEach(function (e) { if (e.date >= from && e.date <= plus(to, 2)) h += +e.h || 0; }); return { from: from, plan: l.plan * HPD, avail: l.avail * HPD, log: h }; }

  /* ---------- planned against logged, everyone ---------- */
  views.resources = function (c) {
    var w0 = A.wkStart(new Date()), from = A.wkShift(w0, -4), to = plus(w0, -3), rows = projectStaff(team(c)).map(function (s) {
      var v = versus(s.id, from, to), pr = active().filter(function (p) { return A.onProject(p, s.id) || A.plannedOn(p.id, s.id); }), u = v.avail ? v.log / v.avail * 100 : 0, off = v.plan ? (v.log - v.plan) / v.plan * 100 : null;
      return ['<b>' + esc(s.name) + '</b><span class="t2">' + esc(s.title || "") + '</span>', esc(s.team), pr.length ? esc(pr.map(function (p) { return p.code || p.name; }).join(", ")) : chip("Unassigned", "warn"), hrs(v.avail), hrs(v.plan), hrs(v.log), off == null ? "—" : chip((off > 0 ? "+" : "") + Math.round(off) + "%", Math.abs(off) > 20 ? "warn" : "good"),
        '<div class="meter"><i><b class="' + (u > 100 ? "bad" : u >= 70 ? "good" : "warn") + '" style="width:' + Math.min(100, Math.round(u)) + '%"></b></i><span>' + Math.round(u) + '%</span></div>'];
    });
    return sheet("Planned against logged · last four full weeks", tbl(["Name", "Department", "Active projects", "#Available h", "#Planned h", "#Logged h", "Difference", "Used of available"], rows) + hint("From " + mono(from) + " to " + mono(to) + ". Available hours leave out approved leave and holidays. Logged hours include weeks not approved yet. A difference over 20% either way is worth a question."));
  };

  /* ---------- alarms ---------- */
  function alarms(sid) {
    var me = S.roster[sid], out = []; if (!me) return out;
    var c = A.ctx(), all = me.role === "management" || (c.mine === sid && !c.preview && planner()), t = today(), sn = function (s) { return A.shortName(s); };
    var list = (all ? X.inpost() : A.descendants(sid)).filter(function (s) { return !s.vacant && s.role !== "management" && s.id !== sid; }); list = projectStaff(list); if (!list.length) return out;
    var over = list.filter(function (s) { return load(s.id, t, plus(t, 55)).over; });
    if (over.length) out.push({ sev: "bad", cat: "Resources", text: over.length + (over.length > 1 ? " people are" : " person is") + " planned over 100% in the next eight weeks", tab: "resplan", names: over.map(sn) });
    /* only once planning has started, or everybody would be on this list */
    if (list.some(function (s) { return rowsOf(s.id).some(function (r) { return r.to >= t; }); })) {
      var idle = list.filter(function (s) { var l = load(s.id, t, plus(t, 27)); return l.avail && l.plan < 0.01; });
      if (idle.length) out.push({ sev: "warn", cat: "Resources", text: idle.length + (idle.length > 1 ? " people have" : " person has") + " nothing planned in the next four weeks", tab: "resplan", names: idle.map(sn) });
    }
    var sf = (all ? depts() : depts().filter(function (d) { return d === me.team; })).map(function (d) { return shortfall(d, 3); }).filter(Boolean);
    if (sf.length) out.push({ sev: "warn", cat: "Resources", text: sf.length > 1 ? sf.length + " departments need more people than they have in the next three months" : sf[0].dept + " needs up to " + one(sf[0].peak) + " more people from " + sf[0].first.long, tab: "capacity", names: sf.length > 1 ? sf.map(function (x) { return x.dept + " (" + one(x.peak) + ")"; }) : [] });
    return out;
  }
  window.RESX = { load: load, alarms: alarms, dept: dept, depts: depts, shortfall: shortfall, periods: periods };
})();
