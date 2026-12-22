/* Project finance: contracts and milestone payments, client invoices, supplier invoices and expenses,
   profitability with forecast at completion, cash flow. One document per project, finance/<project id>;
   finance/company holds costs that belong to no project.
   Labour cost comes from encrypted hourly rates, so everything built on it stays locked until the payroll passphrase is entered. */
(function () {
  "use strict";
  var A = window.TRapp, S = window.TRstate, X = window.MODX, esc = A.esc, hrs = A.hrs;
  var views = X.views, actions = X.actions, UI = X.UI, is = X.is, clone = X.clone, sheet = X.sheet, btn = X.btn, tiles = X.tiles, tbl = X.tbl, form = X.form, read = X.read, chip = X.chip, $ = X.$;
  var CO = "company", CURS = ["EGP", "USD", "EUR", "SAR", "AED", "GBP"], KINDS = ["Work", "Advance payment", "Retention release"];
  var ECATS = ["Subcontractor", "Software and licences", "Printing", "Travel and transport", "Equipment", "Rent and utilities", "Other"];
  /* figures and dates stay on one line */
  function money(v) { return X.money(v).replace(" ", "\u00a0"); }
  function today() { return A.iso(new Date()); }
  function plusDays(d, n) { var a = String(d).split("-"), x = new Date(+a[0], +a[1] - 1, +a[2] + (+n || 0)); return A.iso(x); }
  function r2(v) { return Math.round((+v || 0) * 100) / 100; }
  function mono(v) { return '<span class="mono" style="white-space:nowrap">' + esc(v == null ? "" : v) + '</span>'; }
  function amt(v, cur) { return !cur || cur === "EGP" ? money(v) : cur + "\u00a0" + Math.round(+v || 0).toLocaleString("en-US"); }
  function tone(v, text) { return '<span style="color:var(--' + (v < 0 ? "bad" : "good") + ')">' + text + '</span>'; }
  function hint(t) { return '<div class="pad" style="color:var(--muted);font-size:13px">' + t + '</div>'; }
  function can() { return is("admin", "executive", "accountant") && !A.ctx().preview; }
  function open() { return window.PAYX.isOpen(); }
  function lock(v) { return open() ? v : window.PAYX.lock(v); }
  /* the passphrase box, shown under a page whose labour figures are locked */
  function gate() { return open() ? "" : window.PAYX.gate("Labour cost and profit"); }

  /* ---------- the figures ---------- */
  function finDoc(pid) {
    var f = S.finance[pid] || {}, k = f.contract || {};
    return { budget0: +f.budget0 || 0, budget: +f.budget || 0, overhead: f.overhead == null || f.overhead === "" ? X.fin().overhead : +f.overhead, invoices: f.invoices || [], expenses: f.expenses || [], milestones: f.milestones || [], fc: f.forecast || {},
      k: { value: +k.value || 0, extra: +k.extra || 0, cur: k.cur || "EGP", rate: k.cur && k.cur !== "EGP" ? +k.rate || 0 : 1, vat: k.vat, wht: k.wht, ret: k.ret, terms: k.terms == null || k.terms === "" ? 30 : +k.terms, no: k.no || "", signed: k.signed || "" } };
  }
  function contractOf(f) { return f.k.value + f.k.extra; }
  function rateOf(i) { return i.cur && i.cur !== "EGP" ? +i.rate || 0 : 1; }
  /* amount is before tax. Receivable = amount + VAT − withholding tax − retention − other deductions */
  function parts(i) { var a = +i.amount || 0, v = r2(a * (+i.vat || 0) / 100), w = r2(a * (+i.wht || 0) / 100), r = r2(a * (+i.ret || 0) / 100); return { amount: a, vat: v, wht: w, ret: r, other: +i.other || 0, total: r2(a + v - w - r - (+i.other || 0)) }; }
  /* invoices from before partial payments existed carry only a Paid mark: read it as one payment in full */
  function pays(i) { return i.payments || (i.status === "Paid" ? [{ id: "old", date: i.paidDate || i.date || "", amount: parts(i).total }] : []); }
  function paid(i) { return r2(pays(i).reduce(function (s, p) { return s + (+p.amount || 0); }, 0)); }
  function left(i) { return Math.max(0, r2(parts(i).total - paid(i))); }
  function egp(i, v) { return v * rateOf(i); }
  function payEgp(i, p) { return (+p.amount || 0) * (i.cur && i.cur !== "EGP" ? +p.rate || rateOf(i) : 1); }
  function isWork(i) { return !i.kind || i.kind === "Work"; }
  /* never earlier than today for unpaid items, so the forecast keeps overdue money in the current month */
  function state(i) {
    if (left(i) < 0.01) return ["Paid", "good"];
    var t = today(), part = paid(i) > 0;
    if (i.due && i.due < t) { var a = i.due.split("-"), b = t.split("-"), n = Math.round((Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / 864e5); return ["Overdue " + n + " day" + (n > 1 ? "s" : ""), "bad", n]; }
    if (i.due && i.due <= plusDays(t, 14)) return [(part ? "Part paid · due soon" : "Due soon"), "warn"];
    return [part ? "Part paid" : "Unpaid", part ? "acc" : ""];
  }
  function sum(list, fn) { return list.reduce(function (s, x) { return s + fn(x); }, 0); }
  function invTotals(pid) {
    var inv = finDoc(pid).invoices, wk = inv.filter(isWork);
    return { invoiced: sum(wk, function (i) { return egp(i, +i.amount || 0); }), paid: sum(inv, function (i) { return sum(pays(i), function (p) { return payEgp(i, p); }); }), left: sum(inv, function (i) { return egp(i, left(i)); }),
      over: sum(inv, function (i) { return state(i)[2] ? egp(i, left(i)) : 0; }),
      held: Math.max(0, sum(wk, function (i) { return egp(i, parts(i).ret); }) - sum(inv, function (i) { return i.kind === "Retention release" ? egp(i, +i.amount || 0) : 0; })) };
  }
  function expCost(pid, filter) { return sum(finDoc(pid).expenses.filter(filter || function () { return true; }), function (i) { return egp(i, +i.amount || 0); }); }
  /* labour cost = approved hours × the person's hourly rate (overtime × the overtime pay factor), plus overhead */
  function labour(pid, filter) {
    var c = 0, f = X.fin();
    X.approvedHours(function (x) { return x.p === pid && (!filter || filter(x)); }).forEach(function (x) { c += (x.n + x.o * f.otPay) * X.rate(x.seat); });
    return c * (1 + finDoc(pid).overhead / 100);
  }
  function cost(pid) { return labour(pid) + expCost(pid); }
  /* share of the deliverables issued, weighted by their hours when every one has hours */
  function progress(p) {
    var d = p.deliverables || []; if (!d.length) return null;
    var w = d.every(function (x) { return +x.hours > 0; }), all = 0, done = 0;
    d.forEach(function (x) { var h = w ? +x.hours : 1; all += h; if (x.status === "Issued") done += h; });
    return done / all;
  }
  /* forecast at completion: spent so far + what is left to do */
  function forecast(p) {
    var f = finDoc(p.id), u = A.used(p.id), done = u.n + u.o, lab = labour(p.id), exp = expCost(p.id), pr = progress(p), bud = A.budgetTotal(p), hl, how;
    if (p.status === "closed") { hl = 0; how = "closed"; }
    else if (f.fc.hours !== undefined && f.fc.hours !== "") { hl = +f.fc.hours || 0; how = "entered by hand"; }
    else if (pr >= 0.1 && done) { hl = done * (1 - pr) / pr; how = Math.round(pr * 100) + "% of deliverables issued"; }
    else { hl = Math.max(0, bud - done); how = "hours budget"; }
    var r = done ? lab / done : 0;
    if (!r) { var rs = (p.members || []).map(X.rate).filter(Boolean); r = rs.length ? sum(rs, Number) / rs.length * (1 + f.overhead / 100) : 0; }
    var rev = contractOf(f) * f.k.rate, eac = lab + exp + hl * r + (p.status === "closed" ? 0 : +f.fc.exp || 0);
    return { rev: rev, lab: lab, exp: exp, cost: lab + exp, hoursLeft: hl, how: how, noRate: hl > 0 && !r, eac: eac, profit: rev - eac, pct: rev ? (rev - eac) / rev * 100 : null, progress: pr };
  }

  /* ---------- milestones ---------- */
  function linked(p, m) {
    var l = m.link || "", d = p.deliverables || [];
    return l === "*" ? d : l.indexOf("dept:") === 0 ? d.filter(function (x) { return x.dept === l.slice(5); }) : l.indexOf("d:") === 0 ? d.filter(function (x) { return x.name === l.slice(2); }) : null;
  }
  function msAmount(f, m) { return m.pct !== "" && m.pct != null ? r2(contractOf(f) * +m.pct / 100) : +m.amount || 0; }
  function msDate(p, m) { if (m.due) return m.due; var l = linked(p, m); return l && l.length ? l.map(function (x) { return x.due || ""; }).sort().pop() : ""; }
  function msReached(p, m) {
    var l = linked(p, m); if (!l) return !!m.due && m.due <= today();
    return !!l.length && l.every(function (x) { return m.when === "Approved" ? x.code === "A" || x.code === "B" : x.status === "Issued"; });
  }
  function msInvoiced(f, m) { return sum(f.invoices.filter(function (i) { return i.ms === m.id; }), function (i) { return +i.amount || 0; }); }
  function msState(p, f, m) {
    var inv = msInvoiced(f, m), a = msAmount(f, m), l = linked(p, m);
    if (inv && inv >= a - 0.01) return ["Invoiced", "good"];
    if (l && !l.length) return ["Linked deliverable not found", "bad"];
    if (msReached(p, m)) return [inv ? "Rest ready to invoice" : "Ready to invoice", "warn", 1];
    if (inv) return ["Part invoiced", "acc"];
    var d = msDate(p, m); return d && d < today() ? ["Late", "bad"] : ["Planned", ""];
  }
  function linkText(m) { var l = m.link || ""; return !l ? "Date only" : (l === "*" ? "All deliverables" : l.indexOf("dept:") === 0 ? "All " + l.slice(5) + " deliverables" : l.slice(2)) + (m.when === "Approved" ? " · coded A or B" : " · issued"); }
  function ready() { var o = []; A.projects().forEach(function (p) { var f = finDoc(p.id); f.milestones.forEach(function (m) { if (msState(p, f, m)[2]) o.push({ p: p, m: m, egp: (msAmount(f, m) - msInvoiced(f, m)) * f.k.rate }); }); }); return o; }

  /* ---------- choosing a project, saving ---------- */
  function picker(key, first) {
    var list = A.projects(), cur = UI.f[key]; if (!cur || (cur !== "*" && cur !== CO && !S.projects[cur])) cur = UI.f[key] = first.length ? first[0][0] : list.length ? list[0].id : "";
    return '<select data-pick="' + key + '" aria-label="Project">' + first.concat(list.map(function (p) { return [p.id, (p.code ? p.code + " · " : "") + p.name]; })).map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === cur ? " selected" : "") + '>' + esc(o[1]) + '</option>'; }).join("") + '</select>';
  }
  function pname(pid) { return pid === CO ? "Company (no project)" : A.projName(pid); }
  function pcell(pid) { var p = S.projects[pid] || {}; return pid === CO ? "Company" : '<b class="mono">' + esc(p.code || "") + '</b><span class="t2">' + esc(p.name || "") + '</span>'; }
  /* e and v: the open form and what was typed, so it comes back filled in if the save fails */
  function save(pid, mut, msg, e, v) {
    var doc = clone(S.finance[pid]); mut(doc);
    A.write(function () { return S.db.doc("finance/" + pid).set(doc).catch(function (err) { if (e && !UI.edit) { UI.edit = e; e.draft = v; window.TRrender(); } throw err; }); }, msg);
  }
  function upsert(doc, key, v) { var a = doc[key] = doc[key] || [], i = a.findIndex(function (x) { return x.id === v.id; }); if (i >= 0) a[i] = v; else a.push(v); }
  function find(pid, key, id) { return finDoc(pid)[key].filter(function (x) { return x.id === id; })[0]; }
  function editing(v) { return UI.edit && UI.edit.v === v ? UI.edit : null; }
  function formSheet(id, title, inner) { return '<div id="fin-form">' + sheet(title, inner) + '</div>'; }
  function show() { setTimeout(function () { var e = $("#fin-form"); if (e) e.scrollIntoView({ block: "nearest" }); }, 0); }
  function curFields() { return [{ k: "cur", label: "Currency", type: "select", options: CURS }, { k: "rate", label: "EGP per 1 unit (if not EGP)", type: "number" }]; }
  function badRate(v) { if (v.cur !== "EGP" && !(+v.rate > 0)) { A.toast("Enter how many EGP one " + v.cur + " is worth."); return true; } if (v.cur === "EGP") v.rate = ""; return false; }
  function remove(m, d, text) { return btn("Remove", m, Object.assign({ confirm: "Confirm remove" }, d)); }

  /* ---------- contracts and milestones ---------- */
  var KF = [{ k: "no", label: "Contract number" }, { k: "signed", label: "Signed on", type: "date" }, { k: "value", label: "Contract value before VAT", type: "number" }, { k: "extra", label: "Approved variations value", type: "number" }].concat(curFields(), [
    { k: "vat", label: "VAT (%)", type: "number" }, { k: "wht", label: "Withholding tax the client deducts (%)", type: "number" }, { k: "ret", label: "Retention (%)", type: "number" }, { k: "terms", label: "Payment terms (days after invoice)", type: "number" }]);
  function msFields(p) {
    var deps = (p.depts || []).filter(function (t) { return (p.deliverables || []).some(function (d) { return d.dept === t; }); }), seen = {};
    return [{ k: "name", label: "Payment milestone", ph: "e.g. 100% shop drawings, Zone A" }, { k: "pct", label: "% of contract", type: "number" }, { k: "amount", label: "or fixed amount before VAT", type: "number" },
      { k: "link", label: "Falls due when", type: "select", options: [["", "On the date only"], ["*", "All deliverables are done"]].concat(deps.map(function (t) { return ["dept:" + t, "All " + t + " deliverables are done"]; }), (p.deliverables || []).filter(function (d) { return d.name && !seen[d.name] && (seen[d.name] = 1); }).map(function (d) { return ["d:" + d.name, d.name]; })) },
      { k: "when", label: "Done means", type: "select", options: ["Issued", "Approved"] }, { k: "due", label: "Expected date (blank = deliverable due date)", type: "date" }];
  }
  views.contracts = function () {
    var sel = picker("fin", []), pid = UI.f.fin, p = S.projects[pid]; if (!p) return sheet("Contracts and milestones", '<div class="empty">Create a project first.</div>');
    var f = finDoc(pid), k = f.k, t = invTotals(pid), total = contractOf(f), ek = editing("contract"), em = editing("ms"), cm = em && find(pid, "milestones", em.id), w = can();
    var ms = f.milestones.slice().sort(function (a, b) { return (msDate(p, a) || "9").localeCompare(msDate(p, b) || "9"); }), planned = sum(ms, function (m) { return msAmount(f, m); }), toInv = Math.max(0, total * k.rate - t.invoiced);
    var h = sheet("Contract", tiles([["Contract value" + (k.extra ? " with variations" : ""), amt(total, k.cur)], ["Invoiced", money(t.invoiced) + (total ? ' <small>' + Math.round(t.invoiced / (total * k.rate) * 100) + "%</small>" : "")], ["Collected", money(t.paid)], ["Left to invoice", money(toInv)]])
      + tiles([["VAT", k.vat == null || k.vat === "" ? "—" : esc(k.vat) + "%"], ["Withholding tax", k.wht == null || k.wht === "" ? "—" : esc(k.wht) + "%"], ["Retention", (+k.ret || 0) + "%" + (t.held ? ' <small>' + money(t.held) + " held</small>" : "")], ["Payment terms", k.terms + " days"]])
      + (k.cur !== "EGP" ? hint("Contract in " + esc(k.cur) + ", counted at " + k.rate + " EGP. Totals are in EGP.") : ""), sel + (w ? btn(total ? "Edit contract" : "Enter contract", "k-edit", {}, "sm pri") : ""));
    if (ek) h += formSheet("k", "Contract · " + esc(p.name), form(KF, ek.draft || Object.assign({ vat: 14, wht: 0, ret: 0, terms: 30, cur: "EGP" }, (S.finance[pid] || {}).contract), btn("Save", "k-save", {}, "pri") + " " + btn("Cancel", "edit-close", {}, "")));
    h += sheet("Payment milestones", (total && ms.length && Math.abs(planned - total) > 1 ? '<div class="note warn" style="margin:12px 16px">The milestones add up to ' + amt(planned, k.cur) + ", " + (planned > total ? "more" : "less") + " than the contract by " + amt(Math.abs(planned - total), k.cur) + '.</div>' : "")
      + tbl(["Milestone", "#Share", "#Amount", "Falls due when", "Expected", "Status", ""], ms.map(function (m) { var s = msState(p, f, m), a = msAmount(f, m);
        return ['<b>' + esc(m.name) + '</b>', total ? Math.round(a / total * 1000) / 10 + "%" : "—", amt(a, k.cur), esc(linkText(m)), mono(msDate(p, m) || "—"), chip(s[0], s[1]), w ? (msInvoiced(f, m) >= a - 0.01 && a ? "" : btn("Invoice it", "ms-inv", { id: m.id }, s[2] ? "sm pri" : "sm") + " ") + btn("Edit", "ms-edit", { id: m.id }) + " " + remove("ms-del", { id: m.id }) : ""]; }), "No milestones yet. Add each payment in the contract and link it to the deliverable that releases it."), w ? btn("New milestone", "ms-new", {}, "sm pri") : "");
    if (em) h += formSheet("ms", cm ? "Edit milestone" : "New milestone", form(msFields(p), em.draft || cm || { when: "Issued" }, btn("Save", "ms-save", {}, "pri") + " " + btn("Cancel", "edit-close", {}, "")));
    return h;
  };
  actions["k-edit"] = function () { UI.edit = { v: "contract" }; show(); };
  actions["k-save"] = function () { var v = read(KF); if (!(+v.value > 0)) { A.toast("Enter the contract value."); return; } if (badRate(v)) return; var e = UI.edit; UI.edit = null; save(UI.f.fin, function (d) { d.contract = v; }, "Contract saved.", e, v); };
  actions["ms-new"] = function () { UI.edit = { v: "ms", id: A.newId() }; show(); };
  actions["ms-edit"] = function (d) { UI.edit = { v: "ms", id: d.id }; show(); };
  actions["ms-save"] = function () {
    var v = read(msFields(S.projects[UI.f.fin])); if (!v.name) { A.toast("Name the milestone."); return; }
    if (v.pct === "" && !(+v.amount > 0)) { A.toast("Enter the share of the contract, or an amount."); return; }
    if (v.pct !== "" && !contractOf(finDoc(UI.f.fin))) { A.toast("Enter the contract value first, or use a fixed amount."); return; }
    if (v.pct !== "") v.amount = ""; if (!v.link && !v.due) { A.toast("Choose a deliverable or enter the expected date."); return; }
    var e = UI.edit; v.id = e.id; UI.edit = null; save(UI.f.fin, function (d) { upsert(d, "milestones", v); }, "Milestone saved.", e, v);
  };
  actions["ms-del"] = function (d) { if (msInvoiced(finDoc(UI.f.fin), { id: d.id })) { A.toast("This milestone has an invoice. Remove the invoice first."); return; } save(UI.f.fin, function (x) { x.milestones = x.milestones.filter(function (m) { return m.id !== d.id; }); }, "Milestone removed."); };
  actions["ms-inv"] = function (d) { var pid = d.pid || UI.f.fin; UI.f.inv = pid; UI.edit = { v: "invoices", pid: pid, id: A.newId(), ms: d.id }; S.want = S.tab = "invoices"; location.hash = "invoices"; show(); };

  /* ---------- lists shared by client invoices and supplier bills ---------- */
  function gather(key, pick) { var o = []; (pick === "*" ? A.projects().map(function (p) { return p.id; }).concat(key === "expenses" ? [CO] : []) : [pick]).forEach(function (pid) { finDoc(pid)[key].forEach(function (i) { o.push({ pid: pid, i: i }); }); }); return o; }
  function aged(list) { var b = [0, 0, 0, 0]; list.forEach(function (x) { var l = egp(x.i, left(x.i)), n = state(x.i)[2]; if (l) b[!n ? 0 : n <= 30 ? 1 : n <= 60 ? 2 : 3] += l; }); return b; }
  function match(x, f) { var s = state(x.i); return !f || (f === "open" ? left(x.i) >= 0.01 : f === "over" ? !!s[2] : left(x.i) < 0.01); }
  function stSelect(k) { return '<select data-pick="' + k + '" aria-label="Status">' + [["", "All"], ["open", "Unpaid"], ["over", "Overdue"], ["paid", "Paid"]].map(function (o) { return '<option value="' + o[0] + '"' + ((UI.f[k] || "") === o[0] ? " selected" : "") + '>' + o[1] + '</option>'; }).join("") + '</select>'; }
  function breakdown(i) { var x = parts(i), o = []; if (x.vat) o.push("+ VAT " + amt(x.vat, i.cur)); if (x.wht) o.push("− WHT " + amt(x.wht, i.cur)); if (x.ret) o.push("− retention " + amt(x.ret, i.cur)); if (x.other) o.push("− other " + amt(x.other, i.cur)); return o.map(function (l) { return '<span class="t2" style="white-space:nowrap">' + l + '</span>'; }).join(""); }
  function payRow(key, x) { var a = { id: x.i.id, pid: x.pid, key: key }; return (left(x.i) >= 0.01 ? btn(key === "invoices" ? "Add payment" : "Pay", "pay-open", a, "sm pri") + " " : pays(x.i).length ? btn("Payments", "pay-open", a) + " " : ""); }
  function payForm(key) {
    var e = editing("pay"); if (!e || e.key !== key) return ""; var i = find(e.pid, key, e.id); if (!i) return "";
    var l = left(i), fx = i.cur && i.cur !== "EGP";
    return formSheet("pay", "Payments · " + esc(i.no || i.supplier || "") + " · " + esc(pname(e.pid)), tiles([["Total", amt(parts(i).total, i.cur)], [key === "invoices" ? "Received" : "Paid", amt(paid(i), i.cur)], ["Left", amt(l, i.cur)]])
      + (pays(i).length ? tbl(["Date", "#Amount", "Note", ""], pays(i).map(function (p) { return [mono(p.date), amt(p.amount, i.cur) + (fx ? '<span class="t2">at ' + (+p.rate || rateOf(i)) + ' EGP</span>' : ""), esc(p.note || ""), remove("pay-del", { id: p.id })]; })) : "")
      + (l >= 0.01 ? form(PF(fx), e.draft || { date: today(), amount: l, rate: i.rate }, btn("Save payment", "pay-save", {}, "pri") + " " + btn("Close", "edit-close", {}, "")) : '<div class="pad">' + btn("Close", "edit-close", {}, "") + '</div>'));
  }
  function PF(fx) { return [{ k: "date", label: "Date", type: "date" }, { k: "amount", label: "Amount", type: "number" }].concat(fx ? [{ k: "rate", label: "EGP per 1 unit on that day", type: "number" }] : [], [{ k: "note", label: "Bank reference or note" }]); }
  /* an old "Paid" mark becomes a real payment the first time the payments change */
  function setPays(e, fn, msg, v) { save(e.pid, function (d) { var i = d[e.key].filter(function (x) { return x.id === e.id; })[0]; if (!i) return; i.payments = fn(clone(pays(i).length ? { a: pays(i) } : { a: [] }).a); delete i.status; delete i.paidDate; }, msg, e, v); }
  actions["pay-open"] = function (d) { UI.edit = { v: "pay", id: d.id, pid: d.pid, key: d.key }; show(); };
  actions["pay-save"] = function () {
    var e = UI.edit, i = find(e.pid, e.key, e.id), fx = i.cur && i.cur !== "EGP", v = read(PF(fx));
    if (!v.date || !(+v.amount > 0)) { A.toast("Enter the date and the amount."); return; }
    if (+v.amount > left(i) + 0.01) { A.toast("That is more than the " + amt(left(i), i.cur) + " left on it."); return; }
    if (v.date > today()) { A.toast("The payment date is in the future."); return; }
    v.id = A.newId(); setPays(e, function (a) { return a.concat(v); }, "Payment saved.", v); if (+v.amount >= left(i) - 0.01) UI.edit = null;
  };
  actions["pay-del"] = function (d) { setPays(UI.edit, function (a) { return a.filter(function (p) { return p.id !== d.id; }); }, "Payment removed."); };

  /* ---------- client invoices ---------- */
  function invFields(pid) {
    var f = finDoc(pid);
    return [{ k: "no", label: "Invoice number" }, { k: "kind", label: "Type", type: "select", options: KINDS }, { k: "ms", label: "Milestone", type: "select", options: [["", "None"]].concat(f.milestones.map(function (m) { return [m.id, m.name]; })) }, { k: "date", label: "Invoice date", type: "date" }, { k: "due", label: "Due date (blank = " + f.k.terms + " days)", type: "date" },
      { k: "amount", label: "Amount before VAT", type: "number" }, { k: "vat", label: "VAT (%)", type: "number" }, { k: "wht", label: "Withholding tax (%)", type: "number" }, { k: "ret", label: "Retention (%)", type: "number" }, { k: "other", label: "Advance recovered or other deduction", type: "number" }].concat(curFields(), [{ k: "note", label: "Note", full: true }]);
  }
  views.invoices = function () {
    var sel = picker("inv", [["*", "All projects"]]), pick = UI.f.inv, all = gather("invoices", pick), list = all.filter(function (x) { return match(x, UI.f.invst); }), e = editing("invoices"), w = can(), b = aged(all), one = pick !== "*", rd = ready().filter(function (r) { return !one || r.p.id === pick; });
    list.sort(function (x, y) { return String(y.i.date).localeCompare(String(x.i.date)); });
    var top = rd.length ? sheet("Ready to invoice", tbl(["Project", "Milestone", "#Amount before VAT", ""], rd.map(function (r) { return [pcell(r.p.id), esc(r.m.name), money(r.egp), w ? btn("Invoice it", "ms-inv", { id: r.m.id, pid: r.p.id }, "sm pri") : ""]; }))) : "";
    var h = top + sheet("Client invoices", tiles([["Invoiced (work, before VAT)", money(sum(all.filter(function (x) { return isWork(x.i); }), function (x) { return egp(x.i, +x.i.amount || 0); }))], ["Received", money(sum(all, function (x) { return sum(pays(x.i), function (p) { return payEgp(x.i, p); }); }))], ["Still to receive", money(b[0] + b[1] + b[2] + b[3])], ["Overdue", '<span style="color:var(--' + (b[1] + b[2] + b[3] ? "bad" : "ink") + ')">' + money(b[1] + b[2] + b[3]) + '</span>']])
      + (b[1] + b[2] + b[3] ? tiles([["Not due yet", money(b[0])], ["1–30 days late", money(b[1])], ["31–60 days late", money(b[2])], ["Over 60 days late", money(b[3])]]) : "")
      + tbl((one ? [] : ["Project"]).concat(["Invoice", "Date and due", "#To receive", "#Received", "#Left", "Status", ""]), list.map(function (x) { var i = x.i, s = state(i), m = i.ms && find(x.pid, "milestones", i.ms);
        return (one ? [] : [pcell(x.pid)]).concat(['<b>' + esc(i.no) + '</b><span class="t2">' + esc([i.kind && i.kind !== "Work" ? i.kind : "", m ? m.name : ""].filter(Boolean).join(" · ")) + '</span>', mono(i.date) + (i.due ? '<span class="t2" style="white-space:nowrap">due ' + esc(i.due) + "</span>" : ""), amt(parts(i).total, i.cur) + '<span class="t2">' + amt(i.amount, i.cur) + '</span>' + breakdown(i), amt(paid(i), i.cur), amt(left(i), i.cur), chip(s[0], s[1]), w ? payRow("invoices", x) + btn("Edit", "inv-edit", { id: i.id, pid: x.pid }) + " " + remove("inv-del", { id: i.id, pid: x.pid }) : ""]); }), UI.f.invst ? "No invoices match." : "No invoices yet."),
      stSelect("invst") + sel + btn("Export CSV", "inv-csv") + (w && one ? btn("New invoice", "inv-new", {}, "sm pri") : ""));
    if (w && !one) h += hint("Choose a project above to add an invoice, or use “Invoice it” on a milestone.");
    if (e) {
      var cur = find(e.pid, "invoices", e.id), f = finDoc(e.pid), m = e.ms && find(e.pid, "milestones", e.ms);
      h += formSheet("inv", (cur ? "Edit invoice" : "New invoice") + " · " + esc(pname(e.pid)), form(invFields(e.pid), e.draft || cur || { date: today(), kind: "Work", ms: e.ms || "", amount: m ? r2(msAmount(f, m) - msInvoiced(f, m)) : "", vat: f.k.vat, wht: f.k.wht, ret: f.k.ret, cur: f.k.cur, rate: f.k.cur === "EGP" ? "" : f.k.rate }, btn("Save", "inv-save", {}, "pri") + " " + btn("Cancel", "edit-close", {}, "")));
    }
    if (e) h += hint("Use “Advance payment” only for an advance that you recover from later invoices under “Advance recovered”. A first payment that is part of the contract price is “Work”.");
    return h + payForm("invoices");
  };
  actions["inv-new"] = function () { UI.edit = { v: "invoices", pid: UI.f.inv, id: A.newId() }; show(); };
  actions["inv-edit"] = function (d) { UI.edit = { v: "invoices", pid: d.pid, id: d.id }; show(); };
  function finish(v, e, key) { /* keep what the form does not show */
    var old = find(e.pid, key, e.id) || {}; v.id = e.id; if (old.payments) v.payments = old.payments; if (old.status) { v.status = old.status; v.paidDate = old.paidDate || ""; }
    if (parts(v).total < paid(v) - 0.01) { A.toast("Payments on it already come to " + amt(paid(v), v.cur) + ". Remove a payment first."); return false; }
    if (parts(v).total < 0) { A.toast("The deductions are more than the amount."); return false; }
    return true;
  }
  actions["inv-save"] = function () {
    var e = UI.edit, v = read(invFields(e.pid)); if (!v.no || !(+v.amount > 0) || !v.date) { A.toast("Enter the invoice number, date and amount."); return; } if (badRate(v)) return;
    if (gather("invoices", "*").some(function (x) { return x.i.id !== e.id && String(x.i.no).toLowerCase() === v.no.toLowerCase(); })) { A.toast("Invoice number " + v.no + " is already used."); return; }
    if (!v.due) v.due = plusDays(v.date, finDoc(e.pid).k.terms); if (v.due < v.date) { A.toast("The due date is before the invoice date."); return; }
    if (v.kind !== "Work") v.ret = ""; if (!finish(v, e, "invoices")) return;
    UI.edit = null; save(e.pid, function (d) { upsert(d, "invoices", v); }, "Invoice saved.", e, v);
  };
  actions["inv-del"] = function (d) { save(d.pid, function (x) { x.invoices = x.invoices.filter(function (i) { return i.id !== d.id; }); }, "Invoice removed."); };
  actions["inv-csv"] = function () { X.csv("client-invoices.csv", ["Project", "Invoice", "Type", "Date", "Due", "Currency", "EGP rate", "Amount before VAT", "VAT", "Withholding", "Retention", "Other deduction", "To receive", "Received", "Left", "Status"], gather("invoices", UI.f.inv || "*").map(function (x) { var i = x.i, q = parts(i); return [(S.projects[x.pid] || {}).code || pname(x.pid), i.no, i.kind || "Work", i.date, i.due, i.cur || "EGP", rateOf(i), q.amount, q.vat, q.wht, q.ret, q.other, q.total, paid(i), left(i), state(i)[0]]; })); };

  /* ---------- suppliers and expenses ---------- */
  function expFields(isNew) {
    return (isNew ? [{ k: "pid", label: "Project", type: "select", options: [[CO, "Company (no project)"]].concat(A.projects().map(function (p) { return [p.id, (p.code ? p.code + " · " : "") + p.name]; })) }] : []).concat([{ k: "supplier", label: "Supplier or payee" }, { k: "no", label: "Bill number" }, { k: "cat", label: "Category", type: "select", options: ECATS }, { k: "date", label: "Bill date", type: "date" }, { k: "due", label: "Due date", type: "date" },
      { k: "amount", label: "Amount before VAT", type: "number" }, { k: "vat", label: "VAT (%)", type: "number" }, { k: "wht", label: "Withholding tax we deduct (%)", type: "number" }], curFields(), [{ k: "note", label: "Note", full: true }]);
  }
  views.expenses = function () {
    var sel = picker("exp", [["*", "All projects"], [CO, "Company (no project)"]]), pick = UI.f.exp, all = gather("expenses", pick), list = all.filter(function (x) { return match(x, UI.f.expst); }), e = editing("expenses"), w = can(), b = aged(all), one = pick !== "*", by = {};
    all.forEach(function (x) { by[x.i.cat] = (by[x.i.cat] || 0) + egp(x.i, +x.i.amount || 0); });
    list.sort(function (x, y) { return String(y.i.date).localeCompare(String(x.i.date)); });
    var h = sheet("Suppliers and expenses", tiles([["Total cost before VAT", money(sum(all, function (x) { return egp(x.i, +x.i.amount || 0); }))], ["Paid", money(sum(all, function (x) { return sum(pays(x.i), function (p) { return payEgp(x.i, p); }); }))], ["Still to pay", money(b[0] + b[1] + b[2] + b[3])], ["Overdue", '<span style="color:var(--' + (b[1] + b[2] + b[3] ? "bad" : "ink") + ')">' + money(b[1] + b[2] + b[3]) + '</span>']])
      + tbl((one ? [] : ["Project"]).concat(["Supplier", "Category", "Date and due", "#To pay", "#Paid", "Status", ""]), list.map(function (x) { var i = x.i, s = state(i);
        return (one ? [] : [pcell(x.pid)]).concat(['<b>' + esc(i.supplier) + '</b><span class="t2">' + esc([i.no, i.note].filter(Boolean).join(" · ")) + '</span>', esc(i.cat || ""), mono(i.date) + (i.due ? '<span class="t2" style="white-space:nowrap">due ' + esc(i.due) + "</span>" : ""), amt(parts(i).total, i.cur) + breakdown(i), amt(paid(i), i.cur), chip(s[0], s[1]), w ? payRow("expenses", x) + btn("Edit", "exp-edit", { id: i.id, pid: x.pid }) + " " + remove("exp-del", { id: i.id, pid: x.pid }) : ""]); }), UI.f.expst ? "No bills match." : "No supplier bills or expenses yet."),
      stSelect("expst") + sel + btn("Export CSV", "exp-csv") + (w ? btn("New bill or expense", "exp-new", {}, "sm pri") : ""));
    if (e) { var cur = find(e.pid, "expenses", e.id); h += formSheet("exp", cur ? "Edit bill · " + esc(pname(e.pid)) : "New bill or expense", form(expFields(!cur), e.draft || cur || { pid: one ? pick : CO, date: today(), cat: ECATS[0], vat: 0, wht: 0, cur: "EGP" }, btn("Save", "exp-save", {}, "pri") + " " + btn("Cancel", "edit-close", {}, ""))); }
    h += payForm("expenses");
    var cats = Object.keys(by); if (cats.length > 1) h += sheet("By category", tbl(["Category", "#Cost before VAT"], cats.sort(function (x, y) { return by[y] - by[x]; }).map(function (c) { return [esc(c), money(by[c])]; })));
    return h;
  };
  actions["exp-new"] = function () { UI.edit = { v: "expenses", pid: CO, id: A.newId(), isNew: true }; show(); };
  actions["exp-edit"] = function (d) { UI.edit = { v: "expenses", pid: d.pid, id: d.id }; show(); };
  actions["exp-save"] = function () {
    var e = UI.edit, v = read(expFields(!!e.isNew)); if (!v.supplier || !(+v.amount > 0) || !v.date) { A.toast("Enter the supplier, date and amount."); return; } if (badRate(v)) return;
    if (v.due && v.due < v.date) { A.toast("The due date is before the bill date."); return; } if (!v.due) v.due = v.date;
    var pid = v.pid || e.pid; delete v.pid; if (!finish(v, { pid: pid, id: e.id }, "expenses")) return;
    UI.edit = null; save(pid, function (d) { upsert(d, "expenses", v); }, "Saved.", e, Object.assign({ pid: pid }, v));
  };
  actions["exp-del"] = function (d) { save(d.pid, function (x) { x.expenses = x.expenses.filter(function (i) { return i.id !== d.id; }); }, "Removed."); };
  actions["exp-csv"] = function () { X.csv("suppliers-expenses.csv", ["Project", "Supplier", "Bill", "Category", "Date", "Due", "Currency", "EGP rate", "Amount before VAT", "VAT", "Withholding", "To pay", "Paid", "Left", "Status", "Note"], gather("expenses", UI.f.exp || "*").map(function (x) { var i = x.i, q = parts(i); return [x.pid === CO ? "Company" : (S.projects[x.pid] || {}).code, i.supplier, i.no, i.cat, i.date, i.due, i.cur || "EGP", rateOf(i), q.amount, q.vat, q.wht, q.total, paid(i), left(i), state(i)[0], i.note]; })); };

  /* ---------- budgets and profitability ---------- */
  var BF = [{ k: "budget0", label: "Original cost budget (EGP)", type: "number" }, { k: "budget", label: "Current cost budget (EGP)", type: "number" }, { k: "overhead", label: "Overhead factor (%)", type: "number" }, { k: "hours", label: "Hours still needed (blank = calculate)", type: "number" }, { k: "exp", label: "Further expenses expected (EGP)", type: "number" }];
  function band(x) { return x.pct == null ? ["No contract value", ""] : x.noRate ? ["Rates missing", "warn"] : x.profit < 0 ? ["Loss", "bad"] : x.pct < 15 ? ["Thin margin", "warn"] : ["Healthy", "good"]; }
  views.budgets = function () {
    var e = editing("budgets"), w = can(), T = { rev: 0, cost: 0, eac: 0, held: 0 }, part = false;
    var rows = A.projects().map(function (p) { var f = finDoc(p.id), x = forecast(p), b = band(x); if (x.rev && !x.noRate) { T.rev += x.rev; T.eac += x.eac; } else part = true; T.cost += x.cost;
      return ['<b>' + esc(p.name) + '</b><span class="t2 mono">' + esc(p.code || "") + '</span>', x.rev ? money(x.rev) : "—", lock(money(x.lab)) + '<span class="t2" style="white-space:nowrap">+ ' + money(x.exp) + "</span>", money(f.budget), lock((x.noRate ? "—" : money(x.eac)) + '<span class="t2">' + hrs(x.hoursLeft) + " h left · " + esc(x.how) + '</span>'), lock(x.pct == null || x.noRate ? "—" : tone(x.profit, money(x.profit) + " · " + Math.round(x.pct) + "%")), lock(chip(b[0], b[1]) + (f.budget && x.eac > f.budget ? " " + chip("Over budget", "bad") : "")), w ? btn("Edit", "bud-edit", { id: p.id }) : ""]; });
    return (e ? formSheet("bud", "Budget and forecast · " + esc(pname(e.id)), form(BF, e.draft || Object.assign({ overhead: X.fin().overhead }, S.finance[e.id], (S.finance[e.id] || {}).forecast), btn("Save", "bud-save", {}, "pri") + " " + btn("Cancel", "edit-close", {}, ""))) : "")
      + sheet("Budgets and profitability", tiles([["Contracts", money(sum(A.projects(), function (p) { var f = finDoc(p.id); return contractOf(f) * f.k.rate; }))], ["Cost to date", lock(money(T.cost))], ["Forecast cost at completion", lock(money(T.eac))], ["Forecast profit", lock(T.rev ? tone(T.rev - T.eac, money(T.rev - T.eac) + " · " + Math.round((T.rev - T.eac) / T.rev * 100) + "%") : "—")]])
        + tbl(["Project", "#Contract", "#Labour and expenses", "#Cost budget", "#Forecast at completion", "#Forecast profit", "Status", ""], rows, "No projects yet.")
        + hint("Labour is approved hours at each person’s hourly rate plus the overhead factor. The forecast adds the hours still needed: from the share of deliverables issued once it passes 10%, before that from the hours budget, or your own figure under Edit. All figures are before VAT." + (part && open() ? " The forecast totals above leave out projects with no contract value or no hourly rates." : "")), btn("Export CSV", "bud-csv")) + gate();
  };
  actions["bud-edit"] = function (d) { UI.edit = { v: "budgets", id: d.id }; };
  actions["bud-save"] = function () { var e = UI.edit, id = e.id, v = read(BF); UI.edit = null; save(id, function (d) { d.budget0 = +v.budget0 || 0; d.budget = +v.budget || 0; d.overhead = v.overhead === "" ? X.fin().overhead : +v.overhead; d.forecast = { hours: v.hours, exp: v.exp }; }, "Saved.", e, v); };
  actions["bud-csv"] = function () { var o = open(); X.csv("project-profitability.csv", ["Code", "Project", "Contract EGP", "Invoiced", "Collected", "Expenses", "Cost budget"].concat(o ? ["Labour to date", "Hours left", "Forecast cost", "Forecast profit", "Margin %"] : []), A.projects().map(function (p) { var f = finDoc(p.id), x = forecast(p), t = invTotals(p.id); return [p.code, p.name, Math.round(x.rev), Math.round(t.invoiced), Math.round(t.paid), Math.round(x.exp), f.budget].concat(o ? [Math.round(x.lab), Math.round(x.hoursLeft), Math.round(x.eac), Math.round(x.profit), x.pct == null ? "" : Math.round(x.pct)] : []); })); };

  /* ---------- cash flow: the last six months as they happened, the next six as expected ---------- */
  var undated = 0;
  function cashRows() {
    undated = 0; var cur = today().slice(0, 7), t = today(), rows = {}, list = [], i;
    for (i = -5; i <= 6; i++) { var m = A.shift(cur, i); list.push(rows[m] = { m: m, next: i > 0, now: i === 0, inn: 0, out: 0, lab: 0, exIn: 0, exOut: 0 }); }
    function past(d, k, v) { var r = rows[String(d).slice(0, 7)]; if (r) r[k] += v; }
    function coming(d, k, v) { var r = rows[(d && d > t ? d : t).slice(0, 7)]; if (r) r[k] += v; }
    gather("invoices", "*").forEach(function (x) { pays(x.i).forEach(function (p) { past(p.date, "inn", payEgp(x.i, p)); }); if (left(x.i)) coming(x.i.due, "exIn", egp(x.i, left(x.i))); });
    gather("expenses", "*").forEach(function (x) { pays(x.i).forEach(function (p) { past(p.date, "out", payEgp(x.i, p)); }); if (left(x.i)) coming(x.i.due, "exOut", egp(x.i, left(x.i))); });
    A.projects().forEach(function (p) {
      var f = finDoc(p.id);
      f.milestones.forEach(function (m) { var a = msAmount(f, m) - msInvoiced(f, m), d = msDate(p, m); if (a <= 0.01) return; if (!d) { undated++; return; } var q = parts({ amount: a, vat: f.k.vat, wht: f.k.wht, ret: f.k.ret }).total * f.k.rate; coming(plusDays(d > t ? d : t, f.k.terms), "exIn", q); });
      list.forEach(function (r) { if (!r.next) r.lab += labour(p.id, function (x) { return x.date.slice(0, 7) === r.m; }); });
    });
    var avg = (list[2].lab + list[3].lab + list[4].lab) / 3; list.forEach(function (r) { if (r.next) r.lab = avg; });
    return list;
  }
  views.cash = function () {
    var list = cashRows(), run = 0, o = open(), max = Math.max.apply(null, list.map(function (r) { return Math.max(r.inn + r.exIn, r.out + r.exOut + (o ? r.lab : 0)); }).concat([1]));
    var nx = list.filter(function (r) { return r.next || r.now; });
    var rows = list.map(function (r) { var i = r.inn + r.exIn, u = r.out + r.exOut + (o ? r.lab : 0), net = i - u; if (r.next || r.now) run += net;
      return ['<b>' + esc(A.plabel(r.m)) + '</b><span class="t2">' + (r.next ? "expected" : r.now ? "so far, plus expected" : "actual") + '</span>', money(r.inn), r.next || r.now ? money(r.exIn) : "", money(r.out + r.exOut), lock(money(r.lab)), tone(net, money(net)), r.next || r.now ? tone(run, money(run)) : "", '<div class="meter"><i><b class="good" style="width:' + Math.round(i / max * 100) + '%"></b></i></div><div class="meter" style="margin-top:3px"><i><b class="warn" style="width:' + Math.round(u / max * 100) + '%"></b></i></div>']; });
    return sheet("Cash flow", tiles([["Received, last 6 months", money(sum(list, function (r) { return r.inn; }))], ["Expected in, to " + esc(A.plabel(list[11].m)), money(sum(nx, function (r) { return r.exIn; }))], ["Bills to pay, same months", money(sum(nx, function (r) { return r.exOut; }))], ["Net expected" + (o ? "" : " before labour"), tone(run, money(run))]])
      + tbl(["Month", "#Received", "#Expected in", "#Suppliers", "#Labour", "#Net", "#Running total", "In vs out"], rows)
      + hint("Expected in: unpaid invoices on their due date, and milestones not invoiced yet on their expected date plus the payment terms, after withholding and retention. Anything overdue is placed in this month. Suppliers include company expenses. Future labour is the average of the last three full months; salaries not booked to projects are not included. Money from clients includes VAT, which is still owed to the tax authority." + (undated ? " <b>" + n(undated, "milestone") + " without a date " + (undated > 1 ? "are" : "is") + " left out.</b>" : "") + (o ? "" : " Net leaves labour out until it is unlocked.")), btn("Export CSV", "cash-csv")) + gate();
  };
  actions["cash-csv"] = function () { var o = open(); X.csv("cash-flow.csv", ["Month", "Received", "Expected in", "Suppliers paid", "Suppliers due"].concat(o ? ["Labour"] : []), cashRows().map(function (r) { return [r.m, r.inn, r.exIn, r.out, r.exOut].concat(o ? [r.lab] : []).map(function (v) { return typeof v === "number" ? Math.round(v) : v; }); })); };

  /* ---------- rates ---------- */
  var RATE_CATS = ["Management", "Team leaders", "Seniors", "Juniors and mid-level", "R&D"];
  views.rates = function () {
    if (!open()) return window.PAYX.gate("Rates and overhead");
    var f = X.fin();
    return sheet("Hourly rates by position (EGP per hour)", '<div class="form">' + RATE_CATS.map(function (c, i) { return '<label class="f"><span class="lbl">' + esc(c) + '</span><input type="number" min="0" step="any" id="rt-' + i + '" value="' + esc(f.rates[c] == null ? "" : f.rates[c]) + '"></label>'; }).join("")
      + '<label class="f"><span class="lbl">Overtime pay factor</span><input type="number" min="1" step="0.05" id="rt-ot" value="' + f.otPay + '"></label><label class="f"><span class="lbl">Default overhead (%)</span><input type="number" min="0" step="any" id="rt-oh" value="' + f.overhead + '"></label>'
      + '<div class="full">' + btn("Save", "rates-save", {}, "pri") + ' <span style="color:var(--muted);font-size:13px">A person’s own hourly rate on their employee record takes priority over the position rate. The overtime pay factor is what the employee is paid; project hours are still charged at double.</span></div></div>');
  };
  actions["rates-save"] = function () { var r = {}; RATE_CATS.forEach(function (c, i) { var v = $("#rt-" + i).value; if (v !== "") r[c] = Math.max(0, +v || 0); }); var op = Math.max(1, +$("#rt-ot").value || 1), oh = Math.max(0, +$("#rt-oh").value || 0); A.write(function () { return window.PAYX.saveRates(r, op, oh); }, "Rates saved (encrypted)."); };

  /* ---------- alerts, for Home and Notifications ---------- */
  function n(k, one, many) { return k + " " + (k === 1 ? one : many || one + "s"); }
  function alerts(c) {
    var o = []; if (c.preview) return o;
    if (is("admin", "executive", "accountant")) {
      var inv = gather("invoices", "*").filter(function (x) { return state(x.i)[2]; }), bills = gather("expenses", "*").filter(function (x) { var s = state(x.i); return s[1] === "bad" || (s[1] === "warn" && x.i.due <= plusDays(today(), 7)); }), late = bills.some(function (x) { return state(x.i)[2]; }), rd = ready();
      if (inv.length) o.push({ sev: "bad", text: n(inv.length, "client invoice") + " overdue: " + money(sum(inv, function (x) { return egp(x.i, left(x.i)); })) + " to collect.", tab: "invoices" });
      if (rd.length) o.push({ sev: "warn", text: n(rd.length, "payment milestone") + " reached and not invoiced: " + money(sum(rd, function (r) { return r.egp; })) + ".", tab: "invoices" });
      if (bills.length) o.push({ sev: late ? "bad" : "warn", text: n(bills.length, "supplier bill") + (late ? " overdue or due this week: " : " due this week: ") + money(sum(bills, function (x) { return egp(x.i, left(x.i)); })) + ".", tab: "expenses" });
    } else if (is("pm") && c.mine) {
      ready().filter(function (r) { return r.p.pm === c.mine; }).forEach(function (r) { o.push({ sev: "warn", text: "Milestone reached on " + (r.p.code || r.p.name) + ": " + r.m.name + ". Ask accounts to invoice it.", tab: "projects" }); });
    }
    return o;
  }
  window.FINX = { finDoc: finDoc, cost: cost, invTotals: invTotals, forecast: forecast, alerts: alerts, parts: parts, state: state, cashRows: cashRows };
})();
