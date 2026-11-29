/* Finance, executive dashboards, tasks, tickets and appraisals. Uses the helpers from modules.js. */
(function () {
  "use strict";
  var A = window.TRapp, S = window.TRstate, X = window.MODX, esc = A.esc, hrs = A.hrs;
  var views = X.views, actions = X.actions, UI = X.UI, is = X.is, money = X.money, clone = X.clone, sheet = X.sheet, btn = X.btn, tiles = X.tiles, tbl = X.tbl, form = X.form, read = X.read, put = X.put, chip = X.chip, $ = X.$;
  function mono(v) { return '<span class="mono">' + esc(v == null ? "" : v) + '</span>'; }
  function pname(id) { var p = S.projects[id]; return p ? p.name : "Removed project"; }
  function projSelect(key) {
    var list = A.projects(); if (!UI.f[key] || !S.projects[UI.f[key]]) UI.f[key] = list.length ? list[0].id : "";
    return '<select data-pick="' + key + '" aria-label="Project">' + list.map(function (p) { return '<option value="' + esc(p.id) + '"' + (p.id === UI.f[key] ? " selected" : "") + '>' + esc((p.code ? p.code + " · " : "") + p.name) + '</option>'; }).join("") + '</select>';
  }
  document.addEventListener("change", function (ev) { var k = ev.target.dataset && ev.target.dataset.pick; if (k) { UI.f[k] = ev.target.value; UI.edit = null; window.TRrender(); } });

  /* ---------- money ---------- */
  function finDoc(pid) { var f = S.finance[pid] || {}; return { budget0: +f.budget0 || 0, budget: +f.budget || 0, overhead: f.overhead == null || f.overhead === "" ? X.fin().overhead : +f.overhead, invoices: f.invoices || [] }; }
  /* labour cost = approved hours × the person's hourly rate (overtime × the overtime pay factor), plus overhead */
  function cost(pid, filter) {
    var c = 0, f = X.fin();
    X.approvedHours(function (x) { return x.p === pid && (!filter || filter(x)); }).forEach(function (x) { c += (x.n + x.o * f.otPay) * X.rate(x.seat); });
    return c * (1 + finDoc(pid).overhead / 100);
  }
  function invTotals(pid) { var inv = finDoc(pid).invoices, t = 0, paid = 0; inv.forEach(function (i) { t += +i.amount || 0; if (i.status === "Paid") paid += +i.amount || 0; }); return { invoiced: t, paid: paid }; }
  function variance(b, c) { return b ? Math.round((b - c) / b * 100) + "%" : "—"; }
  var RATE_CATS = ["Management", "Team leaders", "Seniors", "Juniors and mid-level", "R&D"];
  views.rates = function () {
    if (!window.PAYX.isOpen()) return window.PAYX.gate("Rates and overhead");
    var f = X.fin();
    return sheet("Hourly rates by position (EGP per hour)", '<div class="form">' + RATE_CATS.map(function (c, i) { return '<label class="f"><span class="lbl">' + esc(c) + '</span><input type="number" min="0" step="any" id="rt-' + i + '" value="' + esc(f.rates[c] == null ? "" : f.rates[c]) + '"></label>'; }).join("")
      + '<label class="f"><span class="lbl">Overtime pay factor</span><input type="number" min="1" step="0.05" id="rt-ot" value="' + f.otPay + '"></label><label class="f"><span class="lbl">Default overhead (%)</span><input type="number" min="0" step="any" id="rt-oh" value="' + f.overhead + '"></label>'
      + '<div class="full">' + btn("Save", "rates-save", {}, "pri") + ' <span style="color:var(--muted);font-size:13px">A person’s own hourly rate on their employee record takes priority over the position rate. The overtime pay factor is what the employee is paid; project hours are still charged at double.</span></div></div>');
  };
  actions["rates-save"] = function () { var r = {}; RATE_CATS.forEach(function (c, i) { var v = $("#rt-" + i).value; if (v !== "") r[c] = Math.max(0, +v || 0); }); var op = Math.max(1, +$("#rt-ot").value || 1), oh = Math.max(0, +$("#rt-oh").value || 0); A.write(function () { return window.PAYX.saveRates(r, op, oh); }, "Rates saved (encrypted)."); };
  var BUD_F = [{ k: "budget0", label: "Original budget (EGP)", type: "number" }, { k: "budget", label: "Current budget (EGP)", type: "number" }, { k: "overhead", label: "Overhead factor (%)", type: "number" }];
  views.budgets = function () {
    if (!window.PAYX.isOpen()) return window.PAYX.gate("Project budgets");
    var e = UI.edit && UI.edit.v === "budgets" ? UI.edit : null, tb = 0, tc = 0;
    var rows = A.projects().map(function (p) { var f = finDoc(p.id), c = cost(p.id), u = A.used(p.id), t = invTotals(p.id); tb += f.budget; tc += c; return ['<b>' + esc(p.name) + '</b><span class="t2 mono">' + esc(p.code || "") + '</span>', money(f.budget0), money(f.budget), f.overhead + "%", hrs(u.n + u.o), money(c), '<span style="color:var(--' + (f.budget && c > f.budget ? "bad" : "good") + ')">' + variance(f.budget, c) + '</span>', money(t.invoiced), money(t.paid), btn("Edit", "bud-edit", { id: p.id })]; });
    return (e ? sheet("Budget · " + esc(pname(e.id)), form(BUD_F, S.finance[e.id] || { overhead: X.fin().overhead }, btn("Save", "bud-save", {}, "pri") + " " + btn("Cancel", "edit-close", {}, ""))) : "")
      + sheet("Project budgets", tiles([["Projects", rows.length], ["Current budgets", money(tb)], ["Labour cost to date", money(tc)], ["Budget used", tb ? Math.round(tc / tb * 100) + "%" : "—"]])
        + tbl(["Project", "#Original", "#Current", "#Overhead", "#Hours", "#Actual cost", "#Variance", "#Invoiced", "#Collected", ""], rows, "No projects yet.")
        + '<div class="pad" style="color:var(--muted);font-size:13px">Actual cost counts approved hours only, at each person’s hourly rate, plus the overhead factor. Set the rates under Rates and overhead.</div>', btn("Export CSV", "bud-csv"));
  };
  actions["bud-edit"] = function (d) { UI.edit = { v: "budgets", id: d.id }; };
  actions["bud-save"] = function () { var id = UI.edit.id, v = read(BUD_F), doc = clone(S.finance[id]); doc.budget0 = +v.budget0 || 0; doc.budget = +v.budget || 0; doc.overhead = v.overhead === "" ? X.fin().overhead : +v.overhead; doc.invoices = doc.invoices || []; UI.edit = null; put("finance/" + id, doc, "Budget saved."); };
  actions["bud-csv"] = function () { X.csv("project-budgets.csv", ["Code", "Project", "Original budget", "Current budget", "Overhead %", "Approved hours", "Actual cost", "Invoiced", "Collected"], A.projects().map(function (p) { var f = finDoc(p.id), u = A.used(p.id), t = invTotals(p.id); return [p.code, p.name, f.budget0, f.budget, f.overhead, u.n + u.o, Math.round(cost(p.id)), t.invoiced, t.paid]; })); };
  var INV_F = [{ k: "no", label: "Invoice number" }, { k: "date", label: "Invoice date", type: "date" }, { k: "amount", label: "Amount (EGP)", type: "number" }, { k: "status", label: "Status", type: "select", options: ["Unpaid", "Paid"] }, { k: "paidDate", label: "Payment date", type: "date" }];
  views.invoices = function () {
    var sel = projSelect("inv"), pid = UI.f.inv; if (!pid) return sheet("Invoices and payments", '<div class="empty">Create a project first.</div>');
    var f = finDoc(pid), t = invTotals(pid), e = UI.edit && UI.edit.v === "invoices" ? UI.edit : null, cur = e && f.invoices.filter(function (i) { return i.id === e.id; })[0];
    return sheet("Invoices and payments", tiles([["Current budget", money(f.budget)], ["Invoiced", money(t.invoiced)], ["Collected", money(t.paid)], ["Outstanding", money(t.invoiced - t.paid)]])
      + tbl(["Invoice", "Date", "#Amount", "Status", "Paid on", ""], f.invoices.slice().sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); }).map(function (i) { return ['<b>' + esc(i.no) + '</b>', mono(i.date), money(i.amount), chip(i.status, i.status === "Paid" ? "good" : "warn"), mono(i.paidDate || "—"), btn("Edit", "inv-edit", { id: i.id }) + " " + btn("Remove", "inv-del", { id: i.id, confirm: "Confirm remove" })]; }), "No invoices for this project yet."), sel + btn("New invoice", "inv-new", {}, "sm pri"))
      + (e ? sheet(cur ? "Edit invoice" : "New invoice", form(INV_F, cur || { status: "Unpaid", date: A.iso(new Date()) }, btn("Save", "inv-save", {}, "pri") + " " + btn("Cancel", "edit-close", {}, ""))) : "");
  };
  actions["inv-new"] = function () { UI.edit = { v: "invoices", id: A.newId() }; };
  actions["inv-edit"] = function (d) { UI.edit = { v: "invoices", id: d.id }; };
  function saveInv(mut, msg) { var pid = UI.f.inv, doc = clone(S.finance[pid]); doc.invoices = doc.invoices || []; mut(doc.invoices); put("finance/" + pid, doc, msg); }
  actions["inv-save"] = function () { var v = read(INV_F), id = UI.edit.id; if (!v.no || !(+v.amount > 0)) { A.toast("Enter the invoice number and amount."); return; } v.id = id; if (v.status === "Paid" && !v.paidDate) v.paidDate = A.iso(new Date()); if (v.status !== "Paid") v.paidDate = ""; UI.edit = null; saveInv(function (a) { var i = a.findIndex(function (x) { return x.id === id; }); if (i >= 0) a[i] = v; else a.push(v); }, "Invoice saved."); };
  actions["inv-del"] = function (d) { saveInv(function (a) { var i = a.findIndex(function (x) { return x.id === d.id; }); if (i >= 0) a.splice(i, 1); }, "Invoice removed."); };
  views.cash = function () {
    if (!window.PAYX.isOpen()) return window.PAYX.gate("Cash flow");
    var months = []; for (var i = 5; i >= 0; i--) months.push(A.shift(S.period, -i));
    var rows = months.map(function (m) { var inv = 0, paid = 0, c = 0; A.projects().forEach(function (p) { finDoc(p.id).invoices.forEach(function (x) { if (String(x.date).slice(0, 7) === m) inv += +x.amount || 0; if (x.status === "Paid" && String(x.paidDate).slice(0, 7) === m) paid += +x.amount || 0; }); c += cost(p.id, function (x) { return x.date.slice(0, 7) === m; }); }); return { m: m, inv: inv, paid: paid, c: c }; });
    var t = rows.reduce(function (a, r) { return { inv: a.inv + r.inv, paid: a.paid + r.paid, c: a.c + r.c }; }, { inv: 0, paid: 0, c: 0 }), max = Math.max.apply(null, rows.map(function (r) { return Math.max(r.paid, r.c); }).concat([1]));
    return sheet("Cash flow · six months to " + esc(A.plabel(S.period)), tiles([["Invoiced", money(t.inv)], ["Collected", money(t.paid)], ["Labour cost", money(t.c)], ["Net (collected − cost)", '<span style="color:var(--' + (t.paid - t.c < 0 ? "bad" : "good") + ')">' + money(t.paid - t.c) + '</span>']])
      + tbl(["Month", "#Invoiced", "#Collected", "#Labour cost", "#Net", "Collected vs cost"], rows.map(function (r) { return ['<b>' + esc(A.plabel(r.m)) + '</b>', money(r.inv), money(r.paid), money(r.c), '<span style="color:var(--' + (r.paid - r.c < 0 ? "bad" : "good") + ')">' + money(r.paid - r.c) + '</span>', '<div class="meter"><i><b class="good" style="width:' + Math.round(r.paid / max * 100) + '%"></b></i></div><div class="meter" style="margin-top:3px"><i><b class="warn" style="width:' + Math.round(r.c / max * 100) + '%"></b></i></div>']; }))
      + '<div class="pad" style="color:var(--muted);font-size:13px">Green bar: collected. Amber bar: labour cost. Cost covers approved hours only and does not include salaries not booked to projects, rent or other expenses.</div>');
  };

  /* ---------- executive ---------- */
  function avgKpi(list) { var n = 0, s = 0; list.forEach(function (x) { var e = A.entryOf(x.id, S.period), v = e ? A.score(x, e.vals, S.period) : null; if (v != null) { n++; s += v; } }); return n ? s / n : null; }
  function delivCount(p) { var d = p.deliverables || []; return { n: d.length, done: d.filter(function (x) { return x.status === "Issued"; }).length, bad: d.filter(function (x) { return A.isBad(x.code); }).length }; }
  views.exec = function () {
    var ps = A.projects(), act = ps.filter(function (p) { return p.status !== "closed"; }), people = X.inpost(), th = 0, tc = 0, tb = 0, bh = 0;
    var rows = ps.map(function (p) { var u = A.used(p.id), f = finDoc(p.id), c = cost(p.id), d = delivCount(p), left = (+p.hours || 0) - u.charged, pct = +p.hours ? u.charged / p.hours * 100 : 0; th += u.n + u.o; tc += c; tb += f.budget; bh += +p.hours || 0;
      return [chip(p.status === "closed" ? "Closed" : "Active", p.status === "closed" ? "" : "good"), '<b>' + esc(p.code || "") + '</b><span class="t2">' + esc(p.name) + '</span>', esc(X.seatName(p.pm)), (p.members || []).length, hrs(u.n + u.o), hrs(+p.hours || 0), '<div class="meter"><i><b class="' + (pct >= 100 ? "bad" : pct >= 80 ? "warn" : "good") + '" style="width:' + Math.min(100, Math.round(pct)) + '%"></b></i><span>' + hrs(left) + ' h</span></div>', money(f.budget), window.PAYX.lock(money(c)), window.PAYX.lock(variance(f.budget, c)), d.done + " / " + d.n + (d.bad ? " " + chip(d.bad + " penalised", "bad") : "")]; });
    var k = avgKpi(people);
    return sheet("Executive dashboard · " + esc(A.plabel(S.period)), tiles([["Active projects", act.length + " / " + ps.length], ["People in post", people.length], ["Approved hours", hrs(th)], ["Labour cost", window.PAYX.lock(money(tc))]])
      + tiles([["Budget used", window.PAYX.lock(tb ? Math.round(tc / tb * 100) + "%" : "—")], ["Project hours used", bh ? Math.round(ps.reduce(function (a, p) { return a + A.used(p.id).charged; }, 0) / bh * 100) + "%" : "—"], ["Average KPI attainment", k == null ? "—" : Math.round(k) + "%"], ["Penalised drawings", ps.reduce(function (a, p) { return a + delivCount(p).bad; }, 0)]]))
      + sheet("Project portfolio", tbl(["Status", "Project", "Project manager", "#Team", "#Hours", "#Budget h", "Hours left", "#Budget", "#Actual cost", "#Variance", "Deliverables"], rows, "No projects yet."), btn("Export CSV", "exec-csv"));
  };
  actions["exec-csv"] = function () { X.csv("project-portfolio.csv", ["Code", "Project", "Status", "Project manager", "Team", "Approved hours", "Budget hours", "Charged hours", "Budget EGP", "Actual cost", "Deliverables issued", "Deliverables"], A.projects().map(function (p) { var u = A.used(p.id), d = delivCount(p); return [p.code, p.name, p.status, X.seatName(p.pm), (p.members || []).length, u.n + u.o, p.hours, u.charged, finDoc(p.id).budget, Math.round(cost(p.id)), d.done, d.n]; })); };
  views.depts = function () {
    var rows = A.teamNames().concat(["Executive"]).map(function (t) { var all = A.seats().filter(function (s) { return s.team === t; }), act = all.filter(function (s) { return !s.vacant; }), ids = {}; act.forEach(function (s) { ids[s.id] = 1; });
      var hh = X.approvedHours(function (x) { return ids[x.seat] && x.date.slice(0, 7) === S.period; }), n = hh.reduce(function (a, x) { return a + x.n; }, 0), o = hh.reduce(function (a, x) { return a + x.o; }, 0), dk = { coded: 0, c: 0 };
      A.projects().forEach(function (p) { (p.deliverables || []).forEach(function (d) { if (d.dept === t && d.code && String(d.codeDate).slice(0, 7) === S.period) { dk.coded++; if (A.isBad(d.code)) dk.c++; } }); });
      return ['<b>' + esc(t) + '</b>', act.length, all.length - act.length, hrs(n), hrs(o), A.meter(avgKpi(act)), dk.coded, dk.c ? chip(dk.c + "", "bad") : "0"]; });
    return sheet("Department analytics · " + esc(A.plabel(S.period)), tbl(["Department", "#In post", "#Vacant", "#Approved hours", "#Overtime", "Average KPI attainment", "#Drawings reviewed", "#Penalised"], rows));
  };
  views.resources = function () {
    var w0 = A.wkStart(new Date()), weeks = [w0, A.wkShift(w0, -1), A.wkShift(w0, -2), A.wkShift(w0, -3)], cap = A.cfg().wh * 4;
    var rows = X.inpost().map(function (s) { var pr = A.projects().filter(function (p) { return p.status !== "closed" && A.onProject(p, s.id); }), h = 0; weeks.forEach(function (w) { var t = A.tWeek(s.id, w); ((t && t.entries) || []).forEach(function (e) { h += +e.h || 0; }); }); var u = cap ? h / cap * 100 : 0;
      return ['<b>' + esc(s.name) + '</b><span class="t2">' + esc(s.title) + '</span>', esc(s.team), pr.length ? esc(pr.map(function (p) { return p.code || p.name; }).join(", ")) : chip("Unassigned", "warn"), hrs(h), '<div class="meter"><i><b class="' + (u > 100 ? "bad" : u >= 70 ? "good" : "warn") + '" style="width:' + Math.min(100, Math.round(u)) + '%"></b></i><span>' + Math.round(u) + '%</span></div>']; });
    return sheet("Resource allocation · last four weeks", tbl(["Name", "Department", "Active projects", "#Logged hours", "Utilisation of " + cap + " h"], rows) + '<div class="pad" style="color:var(--muted);font-size:13px">Logged hours include drafts and submitted weeks that your role can see.</div>');
  };

  /* ---------- tasks ---------- */
  var TST = ["Not started", "In progress", "Done", "On hold"];
  function taskFields() { var seats = [["", "Unassigned"]].concat(X.inpost().map(function (s) { return [s.id, s.name]; })), tp = ((S.config.tasks || {}).templates) || [], cats = (S.config.main && S.config.main.categories) || [];
    return [{ k: "name", label: "Task" }, { k: "cat", label: "Category", ph: cats[0] || "Modeling" }, { k: "dept", label: "Department", type: "select", options: [""].concat(X.org().departments) }, { k: "assignee", label: "Assigned to", type: "select", options: seats }, { k: "budgetH", label: "Budget hours", type: "number" }, { k: "due", label: "Due date", type: "date" }, { k: "status", label: "Status", type: "select", options: TST }, { k: "progress", label: "Progress (%)", type: "number" }]; }
  function canTask() { return is("admin", "executive", "pm", "doc_control", "team_leader") && !A.ctx().preview; }
  function taskActual(pid, name) { var h = 0; Object.keys(S.time).forEach(function (seat) { var t = S.time[seat] || {}; Object.keys(t.weeks || {}).forEach(function (w) { (t.weeks[w].entries || []).forEach(function (e) { if (e.p === pid && String(e.task).toLowerCase() === String(name).toLowerCase()) h += +e.h || 0; }); }); }); return h; }
  views.tasks = function () {
    var sel = projSelect("task"), pid = UI.f.task; if (!pid) return sheet("Tasks", '<div class="empty">Create a project first.</div>');
    var list = (S.tasks[pid] || {}).tasks || [], can = canTask(), e = UI.edit && UI.edit.v === "tasks" ? UI.edit : null, cur = e && list.filter(function (t) { return t.id === e.id; })[0], today = A.iso(new Date()), tp = ((S.config.tasks || {}).templates) || [];
    return sheet("Tasks", tbl(["Task", "Department", "Assigned to", "Due", "Status", "Progress", "#Budget h", "#Logged h", ""], list.map(function (t) { var act = taskActual(pid, t.name), late = t.status !== "Done" && t.due && t.due < today;
      return ['<b>' + esc(t.name) + '</b><span class="t2">' + esc(t.cat || "") + '</span>', esc(t.dept || ""), esc(t.assignee ? X.seatName(t.assignee) : "Unassigned"), '<span class="mono"' + (late ? ' style="color:var(--bad)"' : "") + '>' + esc(t.due || "—") + (late ? " · late" : "") + '</span>', chip(t.status || TST[0], t.status === "Done" ? "good" : t.status === "In progress" ? "acc" : ""), A.meter(+t.progress || 0), hrs(+t.budgetH || 0), '<span style="color:var(--' + (+t.budgetH && act > t.budgetH ? "bad" : "ink") + ')">' + hrs(act) + '</span>', can ? btn("Edit", "task-edit", { id: t.id }) + " " + btn("Remove", "task-del", { id: t.id, confirm: "Confirm remove" }) : ""]; }), "No tasks on this project yet."), sel + (can ? btn("New task", "task-new", {}, "sm pri") + (tp.length ? btn("Add from templates", "task-tpl", { confirm: "Add " + tp.length + " template tasks" }) : "") : ""))
      + (e ? sheet(cur ? "Edit task" : "New task", form(taskFields(), cur || { status: TST[0], progress: 0 }, btn("Save", "task-save", {}, "pri") + " " + btn("Cancel", "edit-close", {}, ""))) : "")
      + '<p style="color:var(--muted);font-size:13px">Logged hours are the timesheet entries on this project whose task name matches, from the timesheets your role can see.</p>';
  };
  function saveTasks(mut, msg) { var pid = UI.f.task, doc = clone(S.tasks[pid]); doc.tasks = doc.tasks || []; mut(doc.tasks); put("tasks/" + pid, doc, msg); }
  actions["task-new"] = function () { UI.edit = { v: "tasks", id: A.newId() }; };
  actions["task-edit"] = function (d) { UI.edit = { v: "tasks", id: d.id }; };
  actions["task-save"] = function () { var v = read(taskFields()), id = UI.edit.id; if (!v.name) { A.toast("Name the task."); return; } v.id = id; v.progress = Math.min(100, +v.progress || 0); if (v.status === "Done") v.progress = 100; UI.edit = null; saveTasks(function (a) { var i = a.findIndex(function (x) { return x.id === id; }); if (i >= 0) a[i] = v; else a.push(v); }, "Task saved."); };
  actions["task-del"] = function (d) { saveTasks(function (a) { var i = a.findIndex(function (x) { return x.id === d.id; }); if (i >= 0) a.splice(i, 1); }, "Task removed."); };
  actions["task-tpl"] = function () { var tp = ((S.config.tasks || {}).templates) || [], dep = (S.projects[UI.f.task] || {}).depts || []; saveTasks(function (a) { var have = {}; a.forEach(function (t) { have[t.name.toLowerCase()] = 1; }); tp.forEach(function (t) { if (have[t.name.toLowerCase()] || (dep.length && t.dept && dep.indexOf(t.dept) < 0)) return; a.push({ id: A.newId(), name: t.name, cat: t.cat || "", dept: t.dept || "", assignee: "", budgetH: "", due: "", status: TST[0], progress: 0 }); }); }, "Template tasks added."); };
  views.taskprog = function () {
    var today = A.iso(new Date()), late = [], rows = A.projects().map(function (p) { var l = (S.tasks[p.id] || {}).tasks || [], c = {}; TST.forEach(function (s) { c[s] = 0; }); var bud = 0, act = 0, prog = 0; l.forEach(function (t) { c[t.status || TST[0]]++; bud += +t.budgetH || 0; act += taskActual(p.id, t.name); prog += +t.progress || 0; if (t.status !== "Done" && t.due && t.due < today) late.push({ p: p, t: t }); });
      return ['<b>' + esc(p.name) + '</b><span class="t2 mono">' + esc(p.code || "") + '</span>', l.length, c["Not started"], c["In progress"], c.Done, c["On hold"], A.meter(l.length ? prog / l.length : null), hrs(bud), '<span style="color:var(--' + (bud && act > bud ? "bad" : "ink") + ')">' + hrs(act) + '</span>']; });
    return sheet("Task progress", tbl(["Project", "#Tasks", "#Not started", "#In progress", "#Done", "#On hold", "Average progress", "#Budget h", "#Logged h"], rows, "No projects yet."))
      + sheet("Overdue tasks · " + late.length, tbl(["Project", "Task", "Assigned to", "Due", "Status"], late.map(function (x) { return [esc(x.p.name), '<b>' + esc(x.t.name) + '</b>', esc(x.t.assignee ? X.seatName(x.t.assignee) : "Unassigned"), mono(x.t.due), chip(x.t.status || TST[0])]; }), "No overdue tasks."));
  };
  views.templates = function () {
    var tp = ((S.config.tasks || {}).templates) || [];
    return sheet("Task templates", '<div class="form"><label class="f full"><span class="lbl">One task per line: code | task name | category | department | billable (Y or N)</span><textarea id="tp-text" rows="14" placeholder="ARCH-SHEET-PROD-001 | Floor plan sheet production | Shop drawings | Architecture | Y">' + esc(tp.map(function (t) { return [t.code, t.name, t.cat, t.dept, t.billable === false ? "N" : "Y"].join(" | "); }).join("\n")) + '</textarea></label><div class="full">' + btn("Save templates", "tpl-save", {}, "pri") + ' <span style="color:var(--muted);font-size:13px">Templates appear as suggestions in the timesheet task box and can be added to a project in one step under Tasks.</span></div></div>');
  };
  actions["tpl-save"] = function () { var out = []; X.lines($("#tp-text").value).forEach(function (l) { var p = l.split("|").map(function (x) { return x.trim(); }); if (p[1]) out.push({ code: p[0] || "", name: p[1], cat: p[2] || "", dept: p[3] || "", billable: (p[4] || "Y").toUpperCase() !== "N" }); }); put("config/tasks", { templates: out.slice(0, 500) }, out.length + " templates saved."); };

  /* ---------- tickets ---------- */
  var TK_F = [{ k: "type", label: "Type", type: "select", options: [["IT", "IT support"], ["R&D", "R&D request"]] }, { k: "priority", label: "Priority", type: "select", options: ["Normal", "Urgent", "Low"] }, { k: "title", label: "Subject", full: true }, { k: "desc", label: "Details", type: "area" }];
  var TKS = ["Open", "In progress", "Resolved", "Closed"];
  function handles(t) { if (is("admin", "executive")) return true; if (t.type === "IT") return is("hr"); var s = S.roster[S.me.id] || {}; return t.type === "R&D" && is("team_leader", "pm") && s.team === "R&D"; }
  views.tickets = function (c) {
    var list = Object.keys(S.tickets).map(function (id) { var t = clone(S.tickets[id]); t.id = id; return t; }).sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); }), open = UI.edit && UI.edit.v === "tickets" ? S.tickets[UI.edit.id] : null, h = "";
    if (open) { var id = UI.edit.id, can = handles(open) && !c.preview;
      h += sheet(esc(open.type) + " · " + esc(open.title), '<div class="pad"><p style="margin-top:0;white-space:pre-wrap">' + esc(open.desc || "") + '</p><p style="color:var(--muted);font-size:13px">Raised by ' + esc(open.byName || "") + ' on ' + esc(String(open.at).slice(0, 10)) + ' · ' + esc(open.priority || "Normal") + '</p>'
        + (open.replies || []).map(function (r) { return '<div class="note" style="margin:8px 0 0"><b>' + esc(r.name) + '</b> · ' + esc(String(r.at).slice(0, 10)) + '<br>' + esc(r.text) + '</div>'; }).join("") + '</div>'
        + (can ? '<div class="form">' + '<label class="f"><span class="lbl">Status</span><select id="tk-status">' + TKS.map(function (s) { return '<option' + (s === open.status ? " selected" : "") + '>' + s + '</option>'; }).join("") + '</select></label><label class="f"><span class="lbl">Reply</span><input type="text" id="tk-reply" maxlength="500"></label><div class="full">' + btn("Save", "tk-update", { id: id }, "pri") + '</div></div>' : ""), chip(open.status, open.status === "Open" ? "warn" : open.status === "In progress" ? "acc" : "good") + btn("Close", "edit-close"));
    }
    return h + sheet("Tickets", tbl(["Type", "Subject", "Raised by", "Date", "Priority", "Status", ""], list.map(function (t) { return [chip(t.type, "acc"), '<b>' + esc(t.title) + '</b>', esc(t.byName || ""), mono(String(t.at).slice(0, 10)), t.priority === "Urgent" ? chip("Urgent", "bad") : esc(t.priority || "Normal"), chip(t.status, t.status === "Open" ? "warn" : t.status === "In progress" ? "acc" : "good"), btn("Open", "tk-open", { id: t.id })]; }), "No tickets yet."))
      + (c.preview ? "" : sheet("New ticket", form(TK_F, UI.f.ticket, btn("Send ticket", "tk-add", {}, "pri") + ' <span style="color:var(--muted);font-size:13px">IT tickets go to HR and administrators; R&D requests go to the R&D team leader.</span>')));
  };
  actions["tk-open"] = function (d) { UI.edit = { v: "tickets", id: d.id }; };
  actions["tk-add"] = function () { var v = read(TK_F); UI.f.ticket = v; if (!v.title) { A.toast("Give the ticket a subject."); return; } UI.f.ticket = null; put("tickets/t" + A.newId(), { type: v.type, priority: v.priority, title: v.title, desc: v.desc.slice(0, 2000), status: "Open", by: S.me.uid, byName: S.me.name, at: new Date().toISOString(), replies: [] }, "Ticket sent."); };
  actions["tk-update"] = function (d) { var t = clone(S.tickets[d.id]), r = $("#tk-reply").value.trim(); t.status = $("#tk-status").value; t.replies = t.replies || []; if (r) t.replies.push({ by: S.me.uid, name: S.me.name, text: r, at: new Date().toISOString() }); put("tickets/" + d.id, t, "Ticket updated."); };

  /* ---------- appraisals ---------- */
  function criteria() { var c = (S.config.appraisal || {}).criteria; return c && c.length ? c : [{ name: "Quality of work", w: 25 }, { name: "Productivity", w: 25 }, { name: "Teamwork and communication", w: 20 }, { name: "Initiative and learning", w: 15 }, { name: "Attendance and discipline", w: 15 }]; }
  function half() { return S.period.slice(0, 4) + (+S.period.slice(5) <= 6 ? "-H1" : "-H2"); }
  function apScore(a) { if (!a) return null; var sw = 0, sx = 0; criteria().forEach(function (c) { var v = +(a.scores || {})[c.name]; if (v) { sw += +c.w || 1; sx += (+c.w || 1) * v; } }); return sw ? sx / sw : null; }
  function stars(v) { return v == null ? "—" : '<span class="mono">' + (Math.round(v * 10) / 10) + ' / 5</span>'; }
  views.perf = function (c) {
    var p = (S.appraisals[c.seatId] || {}).periods || {}, ks = Object.keys(p).sort().reverse();
    return sheet("My appraisals", ks.length ? ks.map(function (k) { var a = p[k]; return '<div class="pad" style="border-bottom:1px solid var(--line)"><b>' + esc(k.replace("-", " ")) + '</b> · ' + stars(apScore(a)) + (a.comment ? '<p style="margin:6px 0 0">' + esc(a.comment) + '</p>' : "") + '</div>' + tbl(["Criterion", "#Score"], Object.keys(a.scores || {}).map(function (n) { return [esc(n), a.scores[n] + " / 5"]; })); }).join("") : '<div class="empty">No appraisal has been recorded for you yet. Your manager completes it each half-year.</div>');
  };
  views.appraise = function (c) {
    var per = half(), list = X.myScope(c), e = UI.edit && UI.edit.v === "appraise" ? UI.edit : null, h = "";
    if (e && S.roster[e.id]) { var a = ((S.appraisals[e.id] || {}).periods || {})[per] || {};
      h += sheet("Appraisal · " + esc(X.seatName(e.id)) + " · " + esc(per.replace("-", " ")), '<div class="form">' + criteria().map(function (cr, i) { return '<label class="f"><span class="lbl">' + esc(cr.name) + ' · weight ' + esc(cr.w) + '%</span><select id="ap-' + i + '">' + ["", 1, 2, 3, 4, 5].map(function (n) { return '<option value="' + n + '"' + (String((a.scores || {})[cr.name] || "") === String(n) ? " selected" : "") + '>' + (n === "" ? "Not scored" : n + (n === 1 ? " · well below" : n === 3 ? " · meets" : n === 5 ? " · exceptional" : "")) + '</option>'; }).join("") + '</select></label>'; }).join("")
        + '<label class="f full"><span class="lbl">Comment</span><textarea id="ap-comment" rows="3" maxlength="1000">' + esc(a.comment || "") + '</textarea></label><div class="full">' + (c.preview ? "" : btn("Save appraisal", "ap-save", {}, "pri") + " ") + btn("Cancel", "edit-close", {}, "") + '</div></div>'); }
    return h + sheet("Manager appraisals · " + esc(per.replace("-", " ")), tbl(["Name", "Position", "KPI attainment this month", "Appraisal", ""], list.map(function (s) { var a = ((S.appraisals[s.id] || {}).periods || {})[per], en = A.entryOf(s.id, S.period); return ['<b>' + esc(s.name) + '</b>', esc(s.title), A.meter(en ? A.score(s, en.vals, S.period) : null), a ? stars(apScore(a)) : chip("Not done", "warn"), btn(a ? "Edit" : "Appraise", "ap-open", { id: s.id }, a ? "sm" : "sm pri")]; }), "Nobody reports to you."));
  };
  actions["ap-open"] = function (d) { UI.edit = { v: "appraise", id: d.id }; };
  actions["ap-save"] = function () { var id = UI.edit.id, doc = clone(S.appraisals[id]), scores = {}; criteria().forEach(function (cr, i) { var v = $("#ap-" + i).value; if (v) scores[cr.name] = +v; }); if (!Object.keys(scores).length) { A.toast("Score at least one criterion."); return; } doc.periods = doc.periods || {}; doc.periods[half()] = { scores: scores, comment: $("#ap-comment").value.trim().slice(0, 1000), by: S.me.uid, at: new Date().toISOString() }; UI.edit = null; put("appraisals/" + id, doc, "Appraisal saved."); };
  views.apptpl = function () {
    return sheet("Appraisal template", '<div class="form"><label class="f full"><span class="lbl">One criterion per line: name | weight (%)</span><textarea id="at-text" rows="8">' + esc(criteria().map(function (c) { return c.name + " | " + c.w; }).join("\n")) + '</textarea></label><div class="full">' + btn("Save template", "at-save", {}, "pri") + ' <span style="color:var(--muted);font-size:13px">Each criterion is scored 1 to 5. Appraisals are per half-year.</span></div></div>');
  };
  actions["at-save"] = function () { var out = []; X.lines($("#at-text").value).forEach(function (l) { var p = l.split("|"); if (p[0].trim()) out.push({ name: p[0].trim().slice(0, 80), w: Math.max(0, +(p[1] || "").trim() || 0) }); }); if (!out.length) { A.toast("Enter at least one criterion."); return; } put("config/appraisal", { criteria: out.slice(0, 20) }, "Template saved."); };
})();
