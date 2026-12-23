/* Modules beyond the core tracker: navigation, HR, self-service, team, admin.
   Finance, executive, tasks, tickets and appraisals are in modules2.js.
   Each view is a function returning HTML; actions are named in data-m attributes. */
(function () {
  "use strict";
  var A = window.TRapp, S = window.TRstate, esc = A.esc, hrs = A.hrs;
  var $ = function (q) { return document.querySelector(q); };
  var UI = { edit: null, f: {}, note: "" };
  var views = {}, actions = {};

  /* ---------- helpers shared with modules2.js ---------- */
  function is() { return Array.prototype.indexOf.call(arguments, S.me.role) >= 0; }
  function inpost() { return A.seats().filter(function (s) { return !s.vacant; }); }
  function seatName(id) { var s = S.roster[id]; return s ? s.name : "—"; }
  function money(v) { return "EGP " + Math.round(+v || 0).toLocaleString("en-US"); }
  function clone(o) { return JSON.parse(JSON.stringify(o || {})); }
  function sheet(title, inner, right) { return '<section class="sheet"><h2>' + title + (right ? '<span class="sp"></span>' + right : '') + '</h2>' + inner + '</section>'; }
  function btn(label, m, attrs, cls) { var a = ""; for (var k in attrs || {}) a += ' data-' + k + '="' + esc(attrs[k]) + '"'; return '<button class="btn ' + (cls || "sm") + '" data-m="' + m + '"' + a + '>' + label + '</button>'; }
  function tiles(list) { return '<div class="tiles">' + list.map(function (t) { return '<div><span class="lbl">' + esc(t[0]) + '</span><div class="big">' + t[1] + '</div></div>'; }).join("") + '</div>'; }
  /* heads starting with "#" are right-aligned numbers; cells are already-escaped HTML */
  function tbl(heads, rows, empty) {
    if (!rows.length) return '<div class="empty">' + esc(empty || "Nothing here yet.") + '</div>';
    return '<div class="scroll"><table><thead><tr>' + heads.map(function (h) { return h.charAt(0) === "#" ? '<th class="num">' + esc(h.slice(1)) + '</th>' : '<th>' + esc(h) + '</th>'; }).join("") + '</tr></thead><tbody>'
      + rows.map(function (r) { return '<tr>' + r.map(function (c, i) { return '<td' + ((heads[i] || "").charAt(0) === "#" ? ' class="num"' : '') + '>' + (c == null ? "" : c) + '</td>'; }).join("") + '</tr>'; }).join("") + '</tbody></table></div>';
  }
  /* fields: {k,label,type:text|number|date|time|select|area,options:[[value,label]]|[value],full} */
  function form(fields, obj, actionsHtml) {
    obj = obj || {};
    return '<div class="form">' + fields.map(function (f) {
      var v = obj[f.k] == null ? "" : obj[f.k], id = 'mf-' + f.k, c;
      if (f.type === "select") c = '<select id="' + id + '">' + f.options.map(function (o) { var val = Array.isArray(o) ? o[0] : o, lab = Array.isArray(o) ? o[1] : o; return '<option value="' + esc(val) + '"' + (String(val) === String(v) ? " selected" : "") + '>' + esc(lab) + '</option>'; }).join("") + '</select>';
      else if (f.type === "area") c = '<textarea id="' + id + '" rows="' + (f.rows || 3) + '" maxlength="' + (f.max || 2000) + '">' + esc(v) + '</textarea>';
      else c = '<input type="' + (f.type || "text") + '" id="' + id + '" value="' + esc(v) + '"' + (f.type === "number" ? ' step="any" min="0"' : ' maxlength="' + (f.max || 200) + '"') + (f.ph ? ' placeholder="' + esc(f.ph) + '"' : '') + '>';
      return '<label class="f' + (f.full || f.type === "area" ? " full" : "") + '"><span class="lbl">' + esc(f.label) + '</span>' + c + '</label>';
    }).join("") + (actionsHtml ? '<div class="full">' + actionsHtml + '</div>' : '') + '</div>';
  }
  function read(fields) { var o = {}; fields.forEach(function (f) { var el = $("#mf-" + f.k); if (!el) return; o[f.k] = f.type === "number" ? (el.value === "" ? "" : Math.max(0, +el.value || 0)) : el.value.trim(); }); return o; }
  function put(path, doc, msg) { A.write(function () { return S.db.doc(path).set(doc); }, msg); }
  function csv(name, heads, rows) {
    var q = function (v) { v = String(v == null ? "" : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var text = "﻿" + [heads].concat(rows).map(function (r) { return r.map(q).join(","); }).join("\r\n");
    var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" })); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }
  function lines(v) { return String(v || "").split("\n").map(function (x) { return x.trim(); }).filter(Boolean); }
  function org() { var o = S.config.org || {}; return { companies: o.companies || ["First Option Engineering Services"], departments: o.departments && o.departments.length ? o.departments : A.teamNames(), positions: o.positions || [], leaveDays: o.leaveDays == null ? 21 : +o.leaveDays, workStart: o.workStart || "09:00" }; }
  function fin() { var f = S.config.finance || {}; return { rates: window.PAYX.rates(), otPay: f.otPay == null ? 1.35 : +f.otPay, overhead: f.overhead == null ? 0 : +f.overhead }; }
  function rate(seatId) { var p = window.PAYX.pay(seatId), s = S.roster[seatId]; return +(p && p.hourly) || +(fin().rates[s ? A.cat(s) : ""]) || 0; }
  /* approved hours: normal from approved weeks, overtime from approved requests */
  function approvedHours(filter) {
    var out = [];
    Object.keys(S.approvals).forEach(function (seat) {
      var a = S.approvals[seat] || {};
      Object.keys(a.weeks || {}).forEach(function (w) { var x = a.weeks[w]; if (x.status !== "approved") return; Object.keys(x.totals || {}).forEach(function (p) { out.push({ seat: seat, p: p, date: w, n: +x.totals[p].n || 0, o: 0 }); }); });
      Object.keys(a.ot || {}).forEach(function (id) { var x = a.ot[id]; if (x.status === "approved") out.push({ seat: seat, p: x.p, date: x.date || "", n: 0, o: +x.h || 0 }); });
    });
    return filter ? out.filter(filter) : out;
  }
  function workdays(from, to) { return A.workdays(from, to || from); }
  function leaveStatus(seat, r) { var d = ((S.leaveapp[seat] || {}).items || {})[r.id]; return d ? d.status : "pending"; }
  var LST = { pending: ["Pending", "warn"], approved: ["Approved", "good"], rejected: ["Rejected", "bad"] };
  function chip(text, cls) { return '<span class="chip ' + (cls || "") + '">' + esc(text) + '</span>'; }
  function myScope(c) { return c.scope.filter(function (s) { return !s.vacant && s.id !== c.seatId; }); }

  /* ---------- navigation ---------- */
  var NAV = [
    ["ceo", "CEO overview", "Executive", function () { return is("admin", "executive"); }],
    ["my", "My KPIs", "Home"], ["hours", "Timesheets", "Home"],
    ["month", "Monthly timesheet", "Home", function (c) { return !!c.seat; }],
    ["requests", "My leave requests", "Home", function (c) { return !!c.seat; }],
    ["attendance", "My attendance", "Home", function (c) { return !!c.seat; }],
    ["myload", "My workload", "Home", function (c) { return !!c.seat && c.eff !== "management"; }],
    ["perf", "My appraisals", "Home", function (c) { return !!c.seat; }],
    ["tickets", "IT and R&D tickets", "Home", function () { return true; }],
    ["directory", "Employee directory", "Home", function () { return true; }],
    ["team", "My team", "Team"],
    ["fill", "Fill KPIs", "Team"],
    ["notify", "Notifications", "Team"],
    ["teamreq", "Leave approvals", "Team", function (c) { return c.eff === "leader" || c.eff === "management" || is("hr"); }],
    ["appraise", "Manager appraisals", "Team", function (c) { return c.eff === "leader" || c.eff === "management"; }],
    ["deleg", "Approval delegation", "Team", function (c) { return !!c.mine && is("team_leader", "pm", "executive"); }],
    ["projects", "Projects", "Projects"],
    ["deliverables", "Deliverables tracker", "Projects"],
    ["rfis", "RFIs", "Projects", function (c) { return !!c.seat || c.eff === "management"; }],
    ["yearplan", "Year plan", "Projects"],
    ["tasks", "Tasks", "Projects", function (c) { return !!c.seat || c.eff === "management"; }],
    ["taskprog", "Task progress", "Projects", function (c) { return c.eff === "leader" || c.eff === "management" || is("doc_control"); }],
    ["objectives", "Objectives", "Projects"],
    ["resplan", "Resource plan", "Resources", function (c) { return is("admin", "executive", "pm", "hr") || (is("team_leader") && c.scope.length > 0); }],
    ["capacity", "Capacity and hiring", "Resources", function (c) { return is("admin", "executive", "pm", "hr") || (is("team_leader") && c.scope.length > 0); }],
    ["resources", "Planned against logged", "Resources", function (c) { return is("admin", "executive", "pm", "hr") || (is("team_leader") && c.scope.length > 0); }],
    ["company", "Company KPIs", "Executive"],
    ["exec", "Executive dashboard", "Executive", function () { return is("admin", "executive"); }],
    ["depts", "Department analytics", "Executive", function () { return is("admin", "executive"); }],
    ["contracts", "Contracts and milestones", "Financial", function () { return is("admin", "executive", "accountant"); }],
    ["invoices", "Client invoices", "Financial", function () { return is("admin", "executive", "accountant"); }],
    ["expenses", "Suppliers and expenses", "Financial", function () { return is("admin", "executive", "accountant"); }],
    ["budgets", "Budgets and profitability", "Financial", function () { return is("admin", "executive", "accountant"); }],
    ["cash", "Cash flow", "Financial", function () { return is("admin", "executive", "accountant"); }],
    ["rates", "Rates and overhead", "Financial", function () { return is("admin", "executive", "accountant"); }],
    ["employees", "Employees", "HR", function () { return is("admin", "hr"); }],
    ["attadmin", "Attendance", "HR", function () { return is("admin", "hr", "executive"); }],
    ["payroll", "Payroll", "HR", function () { return is("admin", "hr", "accountant"); }],
    ["otan", "Overtime analytics", "HR", function () { return is("admin", "hr", "executive", "accountant"); }],
    ["access", "Users", "Admin"],
    ["org", "Setup and organisation", "Admin", function () { return is("admin", "hr"); }],
    ["templates", "Task templates", "Admin", function () { return is("admin", "executive", "pm"); }],
    ["apptpl", "Appraisal template", "Admin", function () { return is("admin", "executive", "hr"); }],
    ["roleperm", "Side menu by role", "Admin", function () { return is("admin"); }],
    ["changelog", "Change log and backup", "Admin", function () { return is("admin", "executive"); }],
    ["logins", "Sign-in activity", "Admin", function () { return is("admin"); }]
  ];
  function nav(tabs, c) {
    var core = {}; tabs.forEach(function (t) { core[t[0]] = 1; });
    var hidden = (((S.config.roles || {}).hidden || {})[S.me.role]) || [];
    return NAV.filter(function (n) { if (S.me.role !== "admin" && hidden.indexOf(n[0]) >= 0) return false; return n[3] ? n[3](c) : core[n[0]]; });
  }
  function navHtml(tabs, cur) {
    var g = "", h = "";
    tabs.forEach(function (t) { if (t[2] !== g) { g = t[2]; h += '<span class="navh">' + esc(g) + '</span>'; } h += '<a href="#' + t[0] + '"' + (t[0] === cur ? ' aria-current="page"' : '') + '>' + esc(t[1]) + '</a>'; });
    return h;
  }

  /* ---------- Home ---------- */
  views.directory = function () {
    var rows = inpost().map(function (s) { var e = S.employees[s.id] || {}; return ['<b>' + esc(s.name) + '</b>', esc(s.title), esc(e.dept || s.team), '<span class="mono">' + esc(e.code || "") + '</span>', esc(e.email || ""), esc(e.phone || "")]; });
    return sheet("Employee directory · " + rows.length, tbl(["Name", "Position", "Department", "Code", "Email", "Phone"], rows));
  };
  function monthEntries(seat, period) { var out = [], t = S.time[seat] || {}; Object.keys(t.weeks || {}).forEach(function (w) { (t.weeks[w].entries || []).forEach(function (e) { if (String(e.date).slice(0, 7) === period) out.push({ e: e, st: A.tStatus(seat, w) }); }); }); return out; }
  views.month = function (c) {
    var list = monthEntries(c.seatId, S.period), byDay = {}, byProj = {}, tot = 0;
    list.forEach(function (x) { var h = +x.e.h || 0; tot += h; byDay[x.e.date] = (byDay[x.e.date] || 0) + h; byProj[x.e.p] = (byProj[x.e.p] || 0) + h; });
    var ot = approvedHours(function (x) { return x.seat === c.seatId && x.o && x.date.slice(0, 7) === S.period; }).reduce(function (s, x) { return s + x.o; }, 0);
    return sheet("Monthly timesheet · " + esc(A.plabel(S.period)), tiles([["Logged hours", hrs(tot)], ["Days with entries", Object.keys(byDay).length], ["Approved overtime", hrs(ot)], ["Projects", Object.keys(byProj).length]])
      + tbl(["Project", "#Hours"], Object.keys(byProj).map(function (p) { return [esc(A.projName(p)), hrs(byProj[p])]; }), "No time entries this month."))
      + sheet("By day", tbl(["Date", "#Hours"], Object.keys(byDay).sort().map(function (d) { return ['<span class="mono">' + esc(d) + '</span>', hrs(byDay[d])]; }), "No time entries this month."));
  };
  var LEAVE_F = [{ k: "type", label: "Type", type: "select", options: ["Annual leave", "Sick leave", "Unpaid leave", "Permission"] }, { k: "from", label: "From", type: "date" }, { k: "to", label: "To", type: "date" }, { k: "reason", label: "Reason", full: true }];
  function leaveUsed(seat, year) { return ((S.leave[seat] || {}).requests || []).filter(function (r) { return r.type === "Annual leave" && String(r.from).slice(0, 4) === year && leaveStatus(seat, r) === "approved"; }).reduce(function (s, r) { return s + (+r.days || 0); }, 0); }
  views.requests = function (c) {
    var seat = c.seatId, own = !c.preview && c.mine === seat, year = S.period.slice(0, 4), used = leaveUsed(seat, year), ent = org().leaveDays;
    var list = ((S.leave[seat] || {}).requests || []).slice().sort(function (a, b) { return String(b.from).localeCompare(String(a.from)); });
    return sheet("Leave balance · " + year, tiles([["Annual entitlement", ent + " days"], ["Approved", used + " days"], ["Remaining", (ent - used) + " days"], ["Pending requests", list.filter(function (r) { return leaveStatus(seat, r) === "pending"; }).length]]))
      + (own ? sheet("New leave request", form(LEAVE_F, UI.f.leave, btn("Send request", "leave-add", {}, "pri"))) : "")
      + sheet("My requests", tbl(["Type", "From", "To", "#Working days", "Status", "Reason", ""], list.map(function (r) { var st = leaveStatus(seat, r); return [esc(r.type), '<span class="mono">' + esc(r.from) + '</span>', '<span class="mono">' + esc(r.to) + '</span>', r.days, chip(LST[st][0], LST[st][1]), esc(r.reason || ""), own && st === "pending" ? btn("Cancel", "leave-cancel", { id: r.id }) : ""]; }), "No leave requests yet."));
  };
  actions["leave-add"] = function () {
    var c = A.ctx(), v = read(LEAVE_F); UI.f.leave = v;
    if (!v.from) { A.toast("Choose the first day of the leave."); return; }
    if (!v.to || v.to < v.from) v.to = v.from;
    var doc = clone(S.leave[c.mine]); doc.requests = doc.requests || [];
    doc.requests.push({ id: A.newId(), type: v.type, from: v.from, to: v.to, days: workdays(v.from, v.to), reason: v.reason.slice(0, 300), at: new Date().toISOString() });
    UI.f.leave = null; put("leave/" + c.mine, doc, "Leave request sent.");
  };
  actions["leave-cancel"] = function (d) { var c = A.ctx(), doc = clone(S.leave[c.mine]); doc.requests = (doc.requests || []).filter(function (r) { return r.id !== d.id; }); put("leave/" + c.mine, doc, "Request cancelled."); };
  function attRows(seat, period) { var days = (S.attendance[seat] || {}).days || {}; return Object.keys(days).filter(function (d) { return d.slice(0, 7) === period; }).sort().map(function (d) { var x = days[d], m = x.in && x.out ? (parseInt(x.out, 10) * 60 + +x.out.slice(3) - parseInt(x.in, 10) * 60 - +x.in.slice(3)) / 60 : 0; return { date: d, in: x.in || "", out: x.out || "", h: Math.max(0, m), late: !!x.in && x.in > org().workStart }; }); }
  views.attendance = function (c) {
    var rows = attRows(c.seatId, S.period);
    return sheet("My attendance · " + esc(A.plabel(S.period)), tiles([["Days present", rows.length], ["Hours", hrs(rows.reduce(function (s, r) { return s + r.h; }, 0))], ["Late arrivals", rows.filter(function (r) { return r.late; }).length], ["Work starts", org().workStart]])
      + tbl(["Date", "In", "Out", "#Hours", ""], rows.map(function (r) { return ['<span class="mono">' + r.date + '</span>', '<span class="mono">' + esc(r.in) + '</span>', '<span class="mono">' + esc(r.out) + '</span>', hrs(r.h), r.late ? chip("Late", "warn") : ""]; }), "No attendance recorded for this month. HR uploads attendance."));
  };
  function payslip(seat, period) { var p = window.PAYX.pay(seat) || {}, ot = approvedHours(function (x) { return x.seat === seat && x.o && x.date.slice(0, 7) === period; }).reduce(function (s, x) { return s + x.o; }, 0), r = rate(seat), otPay = ot * r * fin().otPay; return { salary: +p.salary || 0, hourly: r, ot: ot, otPay: otPay, total: (+p.salary || 0) + otPay }; }
  views.salary = function (c) {
    if (!window.PAYX.isOpen()) return sheet("My salary", '<div class="empty">Salary records are kept encrypted by HR. Your payslip comes from HR.</div>');
    var p = payslip(c.seatId, S.period);
    return sheet("My salary · " + esc(A.plabel(S.period)), tiles([["Monthly salary", money(p.salary)], ["Approved overtime", hrs(p.ot) + " h"], ["Overtime pay", p.hourly ? money(p.otPay) : "Set by HR"], ["Total", p.hourly || !p.ot ? money(p.total) : money(p.salary) + " + overtime"]])
      + '<div class="pad" style="color:var(--muted);font-size:13px">' + (p.hourly ? 'Overtime pay = approved overtime hours × your hourly rate (' + money(p.hourly) + ') × ' + fin().otPay + '. ' : 'Your overtime pay is calculated by HR from your position rate. ') + 'This is an estimate before deductions; your payslip from HR is the official figure.</div>');
  };

  /* ---------- Team ---------- */
  views.teamreq = function (c) {
    var pool = is("hr", "admin") ? inpost().filter(function (s) { return s.id !== c.seatId; }) : myScope(c), can = !c.preview, rows = [], hist = [];
    pool.forEach(function (s) { ((S.leave[s.id] || {}).requests || []).forEach(function (r) { var st = leaveStatus(s.id, r); (st === "pending" ? rows : hist).push({ s: s, r: r, st: st }); }); });
    return sheet("Leave requests waiting", tbl(["Name", "Type", "From", "To", "#Days", "#Balance left", "Reason", ""], rows.map(function (x) {
      return ['<b>' + esc(x.s.name) + '</b>', esc(x.r.type), '<span class="mono">' + esc(x.r.from) + '</span>', '<span class="mono">' + esc(x.r.to) + '</span>', x.r.days, org().leaveDays - leaveUsed(x.s.id, String(x.r.from).slice(0, 4)), esc(x.r.reason || ""), can ? btn("Approve", "leave-dec", { seat: x.s.id, id: x.r.id, to: "approved" }, "sm pri") + " " + btn("Reject", "leave-dec", { seat: x.s.id, id: x.r.id, to: "rejected" }) : ""];
    }), "No leave requests are waiting."))
      + sheet("Decided", tbl(["Name", "Type", "From", "To", "#Days", "Status"], hist.sort(function (a, b) { return String(b.r.from).localeCompare(String(a.r.from)); }).slice(0, 40).map(function (x) { return [esc(x.s.name), esc(x.r.type), '<span class="mono">' + esc(x.r.from) + '</span>', '<span class="mono">' + esc(x.r.to) + '</span>', x.r.days, chip(LST[x.st][0], LST[x.st][1])]; }), "No decisions yet."));
  };
  actions["leave-dec"] = function (d) { var doc = clone(S.leaveapp[d.seat]); doc.items = doc.items || {}; doc.items[d.id] = { status: d.to, by: S.me.uid, at: new Date().toISOString() }; put("leaveapp/" + d.seat, doc, d.to === "approved" ? "Leave approved." : "Leave rejected."); };
  var DELEG_F = [{ k: "to", label: "Delegate my approvals to", type: "select", options: [] }, { k: "start", label: "From", type: "date" }, { k: "end", label: "Until", type: "date" }];
  views.deleg = function (c) {
    var cur = S.delegations[c.mine] || {}, f = clone(DELEG_F); f[0].options = [["", "Nobody"]].concat(inpost().filter(function (s) { return s.id !== c.mine; }).map(function (s) { return [s.id, s.name + " — " + s.title]; }));
    var toMe = Object.keys(S.delegations).filter(function (k) { return S.delegations[k].to === c.mine; });
    return sheet("Approval delegation", '<div class="pad" style="padding-bottom:0">While you are away, the person you choose can fill KPIs and approve timesheets, overtime and leave for your team, between the two dates.</div>' + form(f, cur, btn("Save delegation", "deleg-save", {}, "pri") + " " + (cur.to ? btn("Remove", "deleg-clear", {}, "") : "")))
      + (toMe.length ? sheet("Delegated to you", tbl(["From", "Start", "Until"], toMe.map(function (k) { var d = S.delegations[k]; return [esc(seatName(k)), '<span class="mono">' + esc(d.start || "") + '</span>', '<span class="mono">' + esc(d.end || "") + '</span>']; }))) : "");
  };
  actions["deleg-save"] = function () { var c = A.ctx(), v = read(DELEG_F); if (!v.to || !v.start || !v.end || v.end < v.start) { A.toast("Choose a person and a valid date range."); return; } put("delegations/" + c.mine, { to: v.to, start: v.start, end: v.end, by: S.me.uid }, "Delegation saved."); };
  actions["deleg-clear"] = function () { var c = A.ctx(); A.write(function () { return S.db.doc("delegations/" + c.mine).delete(); }, "Delegation removed."); };

  /* ---------- HR ---------- */
  function empFields() {
    var o = org(), mgr = [["", "No manager"]].concat(inpost().map(function (s) { return [s.id, s.name]; })), cards = [["", "No KPI card"]].concat(Object.keys(S.cards).map(function (k) { return [k, S.cards[k].title || k]; }));
    return [{ k: "name", label: "Full name" }, { k: "title", label: "Position" }, { k: "grade", label: "Grade", ph: "G6" }, { k: "team", label: "Department", type: "select", options: o.departments.concat(["Executive"]) },
    { k: "manager", label: "Reports to", type: "select", options: mgr }, { k: "card", label: "KPI card", type: "select", options: cards },
    { k: "role", label: "Job-card level", type: "select", options: [["user", "Engineer"], ["leader", "Team leader"], ["management", "Management"]] }, { k: "vacant", label: "Seat status", type: "select", options: [["", "In post"], ["1", "Vacant"]] },
    { k: "code", label: "Employee code" }, { k: "email", label: "Email", type: "email" }, { k: "phone", label: "Phone" }, { k: "company", label: "Company", type: "select", options: o.companies },
    { k: "join", label: "Date of joining", type: "date" }, { k: "contract", label: "Contract type", type: "select", options: ["Full time", "Part time", "Freelance"] }
    ].concat(window.PAYX.isOpen() ? [{ k: "salary", label: "Monthly salary (EGP)", type: "number" }, { k: "hourly", label: "Hourly rate (EGP)", type: "number" }] : []);
  }
  views.employees = function () {
    var e = UI.edit && UI.edit.v === "employees" ? UI.edit : null, h = "";
    if (e) {
      var s = S.roster[e.id] || {}, rec = S.employees[e.id] || {}, p = window.PAYX.pay(e.id) || {};
      var obj = { name: s.name, title: s.title, grade: s.grade, team: s.team, manager: s.manager || "", card: s.card || "", role: s.role || "user", vacant: s.vacant ? "1" : "", code: rec.code, email: rec.email, phone: rec.phone, company: rec.company, join: rec.join, contract: rec.contract || "Full time", salary: p.salary, hourly: p.hourly };
      h += sheet(e.isNew ? "New employee" : "Edit " + esc(s.name || ""), form(empFields(), obj, btn("Save", "emp-save", {}, "pri") + " " + btn("Cancel", "edit-close", {}, "")));
    }
    var rows = A.seats().map(function (s) { var r = S.employees[s.id] || {}, p = window.PAYX.pay(s.id) || {}; return ['<span class="mono">' + esc(r.code || "") + '</span>', '<b>' + esc(s.name) + '</b><span class="t2">' + esc(r.email || "") + '</span>', esc(s.title), esc(s.team), '<span class="mono">' + esc(r.join || "") + '</span>', esc(s.vacant ? "" : r.contract || ""), s.vacant ? chip("Vacant") : chip("Active", "good"), s.vacant ? "" : window.PAYX.lock(p.salary ? money(p.salary) : "—"), btn("Edit", "emp-edit", { id: s.id })]; });
    return window.PAYX.importBox() + (window.PAYX.isOpen() || !window.PAYX.allowed() ? "" : window.PAYX.gate("Payroll")) + h + sheet("Employees · " + inpost().length + " in post", tbl(["Code", "Name", "Position", "Department", "Joined", "Contract", "Status", "#Salary", ""], rows), btn("New employee", "emp-new", {}, "sm pri") + btn("Export CSV", "emp-csv"));
  };
  actions["emp-edit"] = function (d) { UI.edit = { v: "employees", id: d.id }; };
  actions["emp-new"] = function () { UI.edit = { v: "employees", id: "e" + A.newId(), isNew: true }; };
  actions["edit-close"] = function () { UI.edit = null; };
  actions["emp-save"] = function () {
    var e = UI.edit, v = read(empFields()); if (!v.name || !v.title) { A.toast("Enter the name and position."); return; }
    var s = clone(S.roster[e.id]); s.id = e.id; s.name = v.name; s.title = v.title; s.grade = v.grade; s.team = v.team; s.manager = v.manager || null; s.card = v.card; s.role = v.role; s.vacant = !!v.vacant; if (s.order == null) s.order = A.seats().length + 1; if (s.cardId == null) s.cardId = "";
    if (s.manager === s.id) { A.toast("A person cannot report to themselves."); return; }
    UI.edit = null;
    A.write(function () { return S.db.doc("roster/" + e.id).set(s).then(function () { return S.db.doc("employees/" + e.id).set({ code: v.code, email: v.email, phone: v.phone, company: v.company, dept: v.team, position: v.title, join: v.join, contract: v.contract }); }).then(function () { return window.PAYX.isOpen() && v.salary !== undefined ? window.PAYX.savePay(e.id, { salary: v.salary, hourly: v.hourly }) : null; }); }, "Employee saved.");
  };
  actions["emp-csv"] = function () { csv("employees.csv", ["Code", "Name", "Position", "Grade", "Department", "Reports to", "Email", "Phone", "Joined", "Contract", "Status"], A.seats().map(function (s) { var r = S.employees[s.id] || {}; return [r.code, s.name, s.title, s.grade, s.team, seatName(s.manager), r.email, r.phone, r.join, r.contract, s.vacant ? "Vacant" : "Active"]; })); };
  views.attadmin = function () {
    var can = is("admin", "hr"), rows = inpost().map(function (s) { var r = attRows(s.id, S.period); return ['<b>' + esc(s.name) + '</b>', esc(s.team), r.length, hrs(r.reduce(function (a, x) { return a + x.h; }, 0)), r.filter(function (x) { return x.late; }).length]; });
    return (can ? sheet("Upload attendance", '<div class="form"><label class="f full"><span class="lbl">Paste rows: employee code or email, date (YYYY-MM-DD), time in, time out</span><textarea id="att-text" rows="5" placeholder="0018, 2027-01-03, 09:02, 17:10"></textarea></label><div class="full">' + btn("Import rows", "att-import", {}, "pri") + ' <span style="color:var(--muted);font-size:13px">Rows are matched to employees by the code or email on their record. Existing days are replaced.</span></div></div>' + (UI.note ? '<div class="pad" style="padding-top:0"><div class="note" style="margin:0">' + esc(UI.note) + '</div></div>' : "")) : "")
      + sheet("Attendance · " + esc(A.plabel(S.period)), tbl(["Name", "Department", "#Days present", "#Hours", "#Late"], rows));
  };
  actions["att-import"] = function () {
    var key = {}; Object.keys(S.employees).forEach(function (id) { var e = S.employees[id]; if (e.code) key[String(e.code).toLowerCase()] = id; if (e.email) key[String(e.email).toLowerCase()] = id; });
    var by = {}, bad = 0, ok = 0;
    lines($("#att-text").value).forEach(function (l) { var p = l.split(/[,;\t]/).map(function (x) { return x.trim(); }), id = key[(p[0] || "").toLowerCase()]; if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(p[1] || "") || !/^\d{2}:\d{2}$/.test(p[2] || "")) { bad++; return; } (by[id] = by[id] || {})[p[1]] = { in: p[2], out: /^\d{2}:\d{2}$/.test(p[3] || "") ? p[3] : "" }; ok++; });
    UI.note = ok + " rows imported" + (bad ? ", " + bad + " skipped (unknown employee or wrong format)." : ".");
    var ids = Object.keys(by); if (!ids.length) return;
    A.write(function () { return ids.reduce(function (pr, id) { return pr.then(function () { var doc = clone(S.attendance[id]); doc.days = doc.days || {}; for (var d in by[id]) doc.days[d] = by[id][d]; return S.db.doc("attendance/" + id).set(doc); }); }, Promise.resolve()); }, "Attendance imported.");
  };
  function payrollRows() { return inpost().map(function (s) { var p = payslip(s.id, S.period); return { s: s, p: p }; }); }
  views.payroll = function () {
    if (!window.PAYX.isOpen()) return window.PAYX.gate("Payroll");
    var rows = payrollRows(), tot = rows.reduce(function (a, x) { return a + x.p.total; }, 0), ot = rows.reduce(function (a, x) { return a + x.p.otPay; }, 0);
    return sheet("Payroll · " + esc(A.plabel(S.period)), tiles([["Employees", rows.length], ["Salaries", money(tot - ot)], ["Overtime pay", money(ot)], ["Total", money(tot)]])
      + tbl(["Name", "Department", "#Salary", "#Hourly rate", "#Approved OT h", "#OT pay", "#Total"], rows.map(function (x) { return ['<b>' + esc(x.s.name) + '</b>', esc(x.s.team), money(x.p.salary), money(x.p.hourly), hrs(x.p.ot), money(x.p.otPay), money(x.p.total)]; }))
      + '<div class="pad" style="color:var(--muted);font-size:13px">Gross figures before tax, insurance and other deductions. Overtime pay = approved overtime hours × hourly rate × ' + fin().otPay + '.</div>', btn("Export CSV", "pay-csv"));
  };
  actions["pay-csv"] = function () { csv("payroll-" + S.period + ".csv", ["Code", "Name", "Department", "Salary", "Hourly rate", "Approved OT hours", "OT pay", "Total"], payrollRows().map(function (x) { return [(S.employees[x.s.id] || {}).code, x.s.name, x.s.team, x.p.salary, x.p.hourly, x.p.ot, Math.round(x.p.otPay), Math.round(x.p.total)]; })); };
  views.otan = function () {
    var year = S.period.slice(0, 4), list = approvedHours(function (x) { return x.o && x.date.slice(0, 4) === year; }), bySeat = {}, byDept = {}, tot = 0, cost = 0, canCost = window.PAYX.isOpen();
    list.forEach(function (x) { var s = S.roster[x.seat], d = s ? s.team : "Unassigned", c = x.o * rate(x.seat) * fin().otPay; tot += x.o; cost += c; bySeat[x.seat] = bySeat[x.seat] || { h: 0, c: 0 }; bySeat[x.seat].h += x.o; bySeat[x.seat].c += c; byDept[d] = byDept[d] || { h: 0, c: 0, p: {} }; byDept[d].h += x.o; byDept[d].c += c; byDept[d].p[x.seat] = 1; });
    var top = Object.keys(bySeat).sort(function (a, b) { return bySeat[b].h - bySeat[a].h; }).slice(0, 10);
    return sheet("Overtime analytics · " + year, tiles([["Approved overtime", hrs(tot) + " h"], ["Overtime cost", canCost ? money(cost) : "—"], ["Employees with overtime", Object.keys(bySeat).length], ["Average per employee", hrs(Object.keys(bySeat).length ? tot / Object.keys(bySeat).length : 0) + " h"]])
      + tbl(["Department", "#Hours", "#Cost", "#Employees", "#% of total"], Object.keys(byDept).map(function (d) { var x = byDept[d]; return ['<b>' + esc(d) + '</b>', hrs(x.h), window.PAYX.lock(money(x.c)), Object.keys(x.p).length, (tot ? Math.round(x.h / tot * 100) : 0) + "%"]; }), "No approved overtime this year."))
      + sheet("Top 10 employees by overtime", tbl(["Employee", "Department", "#Hours", "#Cost"], top.map(function (id) { var s = S.roster[id] || {}; return [esc(s.name || id), esc(s.team || ""), hrs(bySeat[id].h), window.PAYX.lock(money(bySeat[id].c))]; }), "No approved overtime this year."));
  };

  /* ---------- Admin ---------- */
  views.org = function () {
    var o = org();
    return seedBox() + sheet("Companies, departments and positions", '<div class="form"><label class="f"><span class="lbl">Companies (one per line)</span><textarea id="og-co" rows="5">' + esc(o.companies.join("\n")) + '</textarea></label><label class="f"><span class="lbl">Departments (one per line)</span><textarea id="og-dep" rows="5">' + esc(o.departments.join("\n")) + '</textarea></label><label class="f"><span class="lbl">Positions (one per line)</span><textarea id="og-pos" rows="5">' + esc(o.positions.join("\n")) + '</textarea></label><div><label class="f"><span class="lbl">Annual leave days</span><input type="number" id="og-leave" min="0" value="' + o.leaveDays + '"></label><label class="f" style="margin-top:12px"><span class="lbl">Work starts at</span><input type="time" id="og-start" value="' + esc(o.workStart) + '"></label></div><div class="full">' + btn("Save", "org-save", {}, "pri") + '</div></div>');
  };
  function seedBox() {
    if (!is("admin")) return "";
    return sheet("Load seats, KPI cards and objectives", '<div class="form"><p class="full" style="margin:0">Upload the seed file (JSON) with the organization chart seats, KPI cards and objectives. Entries with the same id are replaced; results, timesheets, projects and accounts are not touched. This is how the job cards are loaded the first time and updated when a new version is issued.</p><label class="f"><span class="lbl">Seed file (.json)</span><input type="file" id="seed-file" accept=".json,application/json"></label><div style="align-self:end">' + btn("Load file", "seed-import", {}, "pri") + '</div>' + (UI.seed ? '<div class="note ' + (UI.seedBad ? "bad" : "good") + ' full" style="margin:0">' + esc(UI.seed) + '</div>' : "") + '</div>');
  }
  actions["seed-import"] = function () {
    var f = $("#seed-file").files[0]; if (!f) { A.toast("Choose the seed file first."); return; }
    UI.seed = "Loading…"; UI.seedBad = false;
    f.text().then(function (t) {
      JSON.parse(t);
      return fetch("/api/seed", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-Requested-With": "traker" }, body: t }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.detail || "request failed"); return j; }); });
    }).then(function (n) { UI.seed = "Loaded " + n.roster + " seats, " + n.cards + " KPI cards, " + n.objectives + " objectives and " + n.okpis + " objective KPIs. Reload the page to see them everywhere."; return S.db.doc("config/org").set(S.config.org || {}).catch(function () { }); }).catch(function (e) { UI.seedBad = true; UI.seed = "The file could not be loaded: " + (e.message || "your role may not allow it"); }).then(function () { window.TRrender(); });
  };
  actions["org-save"] = function () { put("config/org", { companies: lines($("#og-co").value), departments: lines($("#og-dep").value), positions: lines($("#og-pos").value), leaveDays: Math.max(0, +$("#og-leave").value || 0), workStart: $("#og-start").value || "09:00" }, "Saved."); };
  /* ---------- side menu by role: placement (main menu, under More, hidden), order and labels ---------- */
  var RP_ROLES = ["admin", "executive", "pm", "team_leader", "doc_control", "hr", "accountant", "engineer"],
    RP_LABELS = { admin: "Admin", executive: "Executive", pm: "Project Manager", team_leader: "Team Leader", doc_control: "Document Control", hr: "HR", accountant: "Accountant", engineer: "Engineer" };
  function rpItems() { return [["home", "Home", "Main"]].concat(NAV); }
  function rpDefaults() { var H = window.HOMEX || { EVERYDAY: {}, RENAME: {} }; return { EVERYDAY: H.EVERYDAY, RENAME: H.RENAME }; }
  /* the saved layout for a role, or the default one */
  function rpLoad(role) {
    var cfgR = S.config.roles || {}, m = (cfgR.menus || {})[role] || {}, hid = (cfgR.hidden || {})[role] || [], D = rpDefaults(), items = rpItems(), ids = items.map(function (n) { return n[0]; });
    var order = (m.order || []).filter(function (id) { return ids.indexOf(id) >= 0; }); ids.forEach(function (id) { if (order.indexOf(id) < 0) order.push(id); });
    var place = {}; items.forEach(function (n) { var id = n[0]; place[id] = hid.indexOf(id) >= 0 && id !== "home" ? "hidden" : m.place && m.place[id] ? m.place[id] : (D.EVERYDAY[id] ? "main" : "more"); });
    return { role: role, order: order, place: place, labels: clone(m.labels || {}) };
  }
  function rpCollect() { var r = UI.rm; if (!r) return; document.querySelectorAll("[data-rpl]").forEach(function (x) { var v = x.value.trim(); if (v) r.labels[x.dataset.rpl] = v.slice(0, 40); else delete r.labels[x.dataset.rpl]; }); document.querySelectorAll("[data-rpp]").forEach(function (x) { r.place[x.dataset.rpp] = x.value; }); }
  views.roleperm = function () {
    if (!UI.rm) UI.rm = rpLoad("engineer");
    var r = UI.rm, D = rpDefaults(), byId = {}; rpItems().forEach(function (n) { byId[n[0]] = n; });
    var counts = { main: 0, more: 0, hidden: 0 }; r.order.forEach(function (id) { counts[r.place[id]]++; });
    var head = '<div class="pad rp-head"><label class="f"><span class="lbl">Role</span><select id="rp-role" data-rprole="1">' + RP_ROLES.map(function (x) { return '<option value="' + x + '"' + (x === r.role ? " selected" : "") + '>' + RP_LABELS[x] + '</option>'; }).join("") + '</select></label>'
      + '<p class="hint0">Choose what people with this role see in the side menu: in the main menu, under “More”, or hidden. Use the arrows to change the order and type a new name to rename an item. A role only ever sees the items its access level allows, so showing an item cannot grant access. ' + (r.role === "admin" ? "Admin items cannot be hidden." : "") + '</p>'
      + '<div class="chips"><span class="chip good">Main menu · ' + counts.main + '</span><span class="chip">Under More · ' + counts.more + '</span><span class="chip bad">Hidden · ' + counts.hidden + '</span></div></div>';
    var rows = r.order.map(function (id, i) {
      var n = byId[id], def = D.RENAME[id] || n[1], pl = r.place[id];
      return '<tr class="' + (pl === "hidden" ? "vac" : "") + '"><td class="rp-move"><button class="btn sm" data-m="rp-move" data-id="' + id + '" data-dir="-1"' + (i ? "" : " disabled") + ' aria-label="Move ' + esc(def) + ' up">↑</button><button class="btn sm" data-m="rp-move" data-id="' + id + '" data-dir="1"' + (i < r.order.length - 1 ? "" : " disabled") + ' aria-label="Move ' + esc(def) + ' down">↓</button></td>'
        + '<td><b>' + esc(def) + '</b><span class="t2">' + esc(n[2] === "Main" ? "Main" : n[2]) + '</span></td>'
        + '<td><input type="text" maxlength="40" data-rpl="' + id + '" placeholder="' + esc(def) + '" value="' + esc(r.labels[id] || "") + '" aria-label="New name for ' + esc(def) + '"></td>'
        + '<td><select data-rpp="' + id + '" aria-label="Where ' + esc(def) + ' appears"><option value="main"' + (pl === "main" ? " selected" : "") + '>Main menu</option>' + (id === "home" ? "" : '<option value="more"' + (pl === "more" ? " selected" : "") + '>Under “More”</option>') + (id === "home" || r.role === "admin" ? "" : '<option value="hidden"' + (pl === "hidden" ? " selected" : "") + '>Hidden</option>') + '</select></td></tr>';
    });
    return sheet("Side menu by role", head + '<div class="scroll"><table class="rp"><thead><tr><th>Order</th><th>Menu item</th><th>Show as</th><th>Where</th></tr></thead><tbody>' + rows.join("") + '</tbody></table></div>'
      + '<div class="actions">' + btn("Save menu for " + RP_LABELS[r.role], "rp-save", {}, "pri") + ' ' + btn("Reset to default", "rp-reset", {}, "") + ' ' + btn("Copy this layout to every role", "rp-copyall", { confirm: "Confirm: overwrite all roles" }, "") + '</div>');
  };
  actions["rp-move"] = function (d) { rpCollect(); var o = UI.rm.order, i = o.indexOf(d.id), j = i + (+d.dir); if (i < 0 || j < 0 || j >= o.length) return; o.splice(i, 1); o.splice(j, 0, d.id); };
  actions["rp-reset"] = function () { var role = UI.rm.role, D = rpDefaults(), place = {}; rpItems().forEach(function (n) { place[n[0]] = D.EVERYDAY[n[0]] ? "main" : "more"; }); UI.rm = { role: role, order: rpItems().map(function (n) { return n[0]; }), place: place, labels: {} }; A.toast("Default layout restored. Save to keep it."); };
  function rpDoc(list) {
    var cur = clone(S.config.roles || {}); cur.hidden = cur.hidden || {}; cur.menus = cur.menus || {};
    list.forEach(function (r) { cur.hidden[r.role] = r.role === "admin" ? [] : r.order.filter(function (id) { return r.place[id] === "hidden"; }); var p = {}; r.order.forEach(function (id) { if (r.place[id] !== "hidden") p[id] = r.place[id]; }); cur.menus[r.role] = { order: r.order.slice(), place: p, labels: clone(r.labels) }; });
    return cur;
  }
  actions["rp-save"] = function () { rpCollect(); put("config/roles", rpDoc([UI.rm]), "Side menu saved for " + RP_LABELS[UI.rm.role] + "."); };
  actions["rp-copyall"] = function () { rpCollect(); var src = UI.rm; put("config/roles", rpDoc(RP_ROLES.map(function (role) { var c2 = clone(src); c2.role = role; if (role === "admin") Object.keys(c2.place).forEach(function (k) { if (c2.place[k] === "hidden") c2.place[k] = "more"; }); return c2; })), "This layout is now used by every role."); };
  document.addEventListener("change", function (ev) { var t = ev.target; if (t.dataset && t.dataset.rprole) { UI.rm = rpLoad(t.value); window.TRrender(); } else if (t.dataset && t.dataset.rpp) { rpCollect(); window.TRrender(); } });
  views.logins = function () {
    if (!UI.logins) { fetch("/api/logins", { credentials: "same-origin" }).then(function (r) { return r.json(); }).then(function (j) { UI.logins = j.logins || []; window.TRrender(); }); return sheet("Sign-in activity", '<div class="empty">Loading…</div>'); }
    return sheet("Sign-in activity · last 200", tbl(["When", "Email", "Result", "Address"], UI.logins.map(function (l) { return ['<span class="mono">' + esc(l.at.replace("T", " ").slice(0, 16)) + '</span>', esc(l.email), l.ok ? chip("Signed in", "good") : chip("Failed", "bad"), '<span class="mono">' + esc(l.ip) + '</span>']; })), btn("Refresh", "logins-refresh"));
  };
  actions["logins-refresh"] = function () { UI.logins = null; };

  /* ---------- change log and backup ---------- */
  var CL = { projects: "Projects and deliverables", projlog: "Hour justifications", rfis: "RFIs", alloc: "Resource plan", tasks: "Tasks", entries: "KPI results", time: "Timesheets", approvals: "Hour approvals", objectives: "Objectives", okpis: "Objective KPIs", cards: "Job cards", roster: "Seats", employees: "Employees", attendance: "Attendance", leave: "Leave requests", leaveapp: "Leave decisions", appraisals: "Appraisals", delegations: "Delegations", finance: "Budgets and invoices", pay: "Pay (encrypted)", tickets: "Tickets", config: "Settings and rules", users: "Accounts", backup: "Backups" };
  var CLA = { created: "good", deleted: "bad", restored: "acc" };
  function clLoad(more) {
    var f = UI.cl, q = "?coll=" + encodeURIComponent(f.coll) + "&who=" + encodeURIComponent(f.who) + "&q=" + encodeURIComponent(f.q) + (more && f.rows.length ? "&before=" + f.rows[f.rows.length - 1].id : "");
    var n = f.n = (f.n || 0) + 1;
    window.TR.api("GET", "/api/history" + q).then(function (r) { if (n !== f.n) return; f.rows = more ? f.rows.concat(r.rows) : r.rows; f.more = r.more; f.people = r.people; f.err = ""; A.renderKeep('[data-cl="q"]'); }, function (e) { f.rows = f.rows || []; f.err = e.message; A.renderKeep('[data-cl="q"]'); });
    if (is("admin") && !more) window.TR.api("GET", "/api/backups").then(function (r) { f.days = r.days; window.TRrender(); }, function () { });
  }
  function clWhat(r) {
    var s = S.roster[r.doc], n = r.label || (s && s.name) || (["projlog", "tasks", "finance", "rfis"].indexOf(r.coll) >= 0 ? A.projName(r.doc) : "");
    return '<b>' + esc(n || r.doc) + '</b><span class="t2">' + esc(CL[r.coll] || r.coll) + '</span>';
  }
  function when(at) { var d = new Date(at); return A.iso(d) + " " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); }
  function names(text) { return esc(text).split("\n").map(function (l) { return l.replace(/\bfo-\d+\b/g, function (id) { return S.roster[id] ? esc(S.roster[id].name) : id; }); }).join("<br>"); }
  views.changelog = function () {
    if (!UI.cl) { UI.cl = { coll: "", who: "", q: "", rows: null }; clLoad(); }
    var f = UI.cl, opt = function (v, l, cur) { return '<option value="' + esc(v) + '"' + (v === cur ? " selected" : "") + '>' + esc(l) + '</option>'; };
    var h = f.err ? '<div class="note bad">' + esc(f.err) + '</div>' : "";
    if (is("admin")) h += sheet("Backup", '<div class="pad"><p style="margin-top:0">The platform keeps a copy of all data from before the first change of each day, for 30 days. Download one now and then and keep it outside the platform. The file has every record and the account list, without passwords and without encrypted pay data, so treat it as confidential.</p>' + btn("Download today’s data", "bk-get", { day: "now" }, "pri") + '</div>'
      + (f.days && f.days.length ? tbl(["Daily copy", "#Records", ""], f.days.slice(0, f.allDays ? 30 : 5).map(function (d) { return ['<span class="mono">' + esc(d.day) + '</span>', d.docs, btn("Download", "bk-get", { day: d.day })]; })) + (f.days.length > 5 && !f.allDays ? '<div class="pad">' + btn("Show all " + f.days.length, "bk-all") + '</div>' : "") : '<div class="empty">The first daily copy is made with the next change.</div>'));
    h += sheet("Change log", '<div class="filters"><select data-cl="coll" aria-label="Type of record">' + opt("", "All records", f.coll) + Object.keys(CL).map(function (k) { return opt(k, CL[k], f.coll); }).join("") + '</select><select data-cl="who" aria-label="Changed by">' + opt("", "Everyone", f.who) + (f.people || []).map(function (n) { return opt(n, n, f.who); }).join("") + '</select><input type="text" data-cl="q" aria-label="Search the change log" placeholder="Search project, drawing or detail" value="' + esc(f.q) + '"></div>'
      + (!f.rows ? '<div class="empty">Loading…</div>' : tbl(["When", "Who", "Record", "What changed", ""], f.rows.map(function (r) {
        return ['<span class="mono">' + when(r.at) + '</span>', esc(r.by), clWhat(r), (r.action === "changed" ? "" : chip(r.action.charAt(0).toUpperCase() + r.action.slice(1), CLA[r.action] || "") + " ") + (r.summary.toLowerCase() === r.action ? "" : '<span class="chg">' + names(r.summary) + '</span>'),
          r.canRestore ? btn(r.action === "deleted" ? "Bring back" : "Undo", "cl-restore", { id: r.id, confirm: r.action === "deleted" ? "Confirm bring back" : "Put back as before this" }) : ""];
      }), f.coll || f.who || f.q ? "No changes match these filters." : "No changes recorded yet. Changes are recorded from now on."))
      + (f.more ? '<div class="pad">' + btn("Show older changes", "cl-more") + '</div>' : "") + (is("admin") ? '<p class="pad hint0" style="margin:0">Undo puts the whole record back to how it was before that change, including anything changed in it later. The undo is logged too, so it can itself be undone.</p>' : ""), btn("Refresh", "cl-refresh"));
    return h;
  };
  actions["cl-refresh"] = function () { UI.cl = null; };
  actions["cl-more"] = function () { clLoad(true); };
  actions["bk-all"] = function () { UI.cl.allDays = true; };
  actions["cl-restore"] = function (d) {
    window.TR.api("POST", "/api/history/" + d.id + "/restore", {}).then(function () { A.toast("Restored."); window.TR.refresh(); clLoad(); }, function (e) { A.toast("Not restored: " + e.message); });
  };
  actions["bk-get"] = function (d) {
    A.toast("Preparing the file…");
    window.TR.api("GET", "/api/backups/" + d.day).then(function (j) {
      var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(j)], { type: "application/json" })); a.download = "widevues-backup-" + j.day + ".json"; document.body.appendChild(a); a.click(); a.remove();
      A.toast("Backup downloaded.");
    }, function (e) { A.toast("The backup could not be prepared: " + e.message); });
  };
  var clT;
  document.addEventListener("change", function (ev) { var k = ev.target.dataset && ev.target.dataset.cl; if (k && k !== "q") { UI.cl[k] = ev.target.value; clLoad(); } });
  document.addEventListener("input", function (ev) { if (ev.target.dataset && ev.target.dataset.cl === "q") { UI.cl.q = ev.target.value; clearTimeout(clT); clT = setTimeout(function () { clLoad(); }, 400); } });

  /* ---------- wiring ---------- */
  document.addEventListener("click", function (ev) {
    var t = ev.target.closest("[data-m]"); if (!t) return;
    var fn = actions[t.dataset.m]; if (!fn) return;
    if (t.dataset.confirm && !t.dataset.sure) { t.dataset.sure = "1"; t.textContent = t.dataset.confirm; return; }
    fn(t.dataset, t); window.TRrender();
  });
  window.MOD = { nav: nav, navHtml: navHtml, has: function (id) { return !!views[id]; }, view: function (id, c) { if (window.PAYX) window.PAYX.refresh(); return views[id](c); } };
  window.MODX = { views: views, actions: actions, UI: UI, is: is, inpost: inpost, seatName: seatName, money: money, clone: clone, sheet: sheet, btn: btn, tiles: tiles, tbl: tbl, form: form, read: read, put: put, csv: csv, lines: lines, org: org, fin: fin, rate: rate, approvedHours: approvedHours, chip: chip, myScope: myScope, $: $ };
})();
