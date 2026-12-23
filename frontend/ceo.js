/* CEO overview: every project in green, amber or red for time, hours, money and quality, what is waiting for a decision,
   and the weekly emailed report. The figures come from the server (backend/app/report.py), the same ones the email uses;
   the profit forecast is added here once the payroll passphrase is entered, because only the browser can read the rates. */
(function () {
  "use strict";
  var A = window.TRapp, S = window.TRstate, X = window.MODX, R = window.RESX, esc = A.esc, hrs = A.hrs;
  var views = X.views, actions = X.actions, UI = X.UI, sheet = X.sheet, btn = X.btn, tiles = X.tiles, tbl = X.tbl;
  var AREAS = [["time", "Time"], ["hours", "Hours"], ["money", "Money"], ["quality", "Quality"]], WORD = { bad: "Red", warn: "Amber", good: "Green", "": "No data" }, RANK = { "": 0, good: 1, warn: 2, bad: 3 };
  var DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var O = { data: null, at: 0, sig: [], busy: false, err: "", past: null };
  function money(v) { return X.money(v).replace(" ", "\u00a0"); }
  function chip(s, text) { return '<span class="chip ' + s + '">' + (text || WORD[s]) + '</span>'; }
  function hint(t) { return '<div class="pad" style="color:var(--muted);font-size:13px">' + t + '</div>'; }
  function date(d) { return d ? +d.slice(8) + " " + A.MON[+d.slice(5, 7) - 1] : ""; }
  /* ask the server again when something it counts has changed here, or after five minutes */
  function load(force) {
    var now = [S.projects, S.approvals, S.finance, S.time, S.entries, S.alloc, S.roster, S.config];
    var same = O.data && Date.now() - O.at < 3e5 && now.every(function (x, i) { return x === O.sig[i]; });
    if (O.busy || (same && !force) || (O.err && Date.now() - O.at < 3e4 && !force)) return;
    O.busy = true; O.sig = now;
    window.TR.api("GET", "/api/overview").then(function (r) { O.data = r; O.err = ""; }, function (e) { O.err = e.message || "No connection"; }).then(function () { O.busy = false; O.at = Date.now(); if (location.hash === "#ceo") A.editing() ? 0 : window.TRrender(); });
  }
  function worst(l) { return l.reduce(function (a, b) { return RANK[b] > RANK[a] ? b : a; }, ""); }
  function withProfit(p) {
    var pr = S.projects[p.id]; if (!pr || !window.PAYX.isOpen()) return p;
    var f = window.FINX.forecast(pr); if (!f.rev || f.noRate) return p;
    var s = f.profit < 0 ? "bad" : f.pct < 10 ? "warn" : "good", q = X.clone(p);
    q.money = { s: worst([p.money.s, s]), t: p.money.t + ". Forecast " + (f.profit < 0 ? "loss " + money(-f.profit) : "profit " + money(f.profit)) + " (" + Math.round(f.pct) + "%)" };
    q.overall = worst(AREAS.map(function (a) { return q[a[0]].s; })); return q;
  }
  function avgKpi(m) { var n = 0, s = 0; X.inpost().forEach(function (x) { var e = A.statusOf(x.id, m) === "final" ? A.entryOf(x.id, m) : null, v = e ? A.score(x, e.vals, m) : null; if (v != null) { n++; s += v; } }); return n ? Math.round(s / n) + "%" : "—"; }

  views.ceo = function (c) {
    if (!O.past) load();
    var r = O.past || (O.data && O.data.now);
    if (!r) return sheet("CEO overview", '<div class="empty">' + (O.err ? "The overview could not be loaded: " + esc(O.err) + " " + btn("Try again", "ceo-again") : "Loading…") + '</div>');
    var ps = O.past ? r.projects : r.projects.map(withProfit), n = { bad: 0, warn: 0, good: 0, "": 0 }, w = r.week, prev = A.shift(A.iso(new Date()).slice(0, 7), -1);
    ps.forEach(function (p) { n[p.overall]++; });
    ps.sort(function (a, b) { return RANK[b.overall] - RANK[a.overall]; });
    var todo = r.todo.slice();
    if (!O.past) R.depts().map(function (d) { return R.shortfall(d, 3); }).filter(Boolean).forEach(function (x) { todo.push({ sev: "warn", text: x.dept + " needs up to " + Math.round(x.peak * 10) / 10 + " more people from " + x.first.long, tab: "capacity" }); });
    var h = sheet("CEO overview · " + esc(date(r.day) + " " + r.day.slice(0, 4)), tiles([["Projects needing action", '<span style="color:var(--' + (n.bad ? "bad" : "good") + ')">' + n.bad + '</span> <span class="hint0">red</span> · ' + n.warn + ' <span class="hint0">amber</span> · ' + n.good + ' <span class="hint0">green</span>'], ["Logged hours last week", w.loggers + ' <span class="hint0">of ' + w.people + " people</span>"], ["To collect from clients", money(w.toCollect) + (w.overdue ? '<span class="t2" style="color:var(--bad)">' + money(w.overdue) + " overdue</span>" : "")], ["Average KPI, " + A.plabel(prev), O.past ? "—" : avgKpi(prev)]])
      + (O.past ? '<div class="pad">You are looking at the report kept for the week of ' + esc(date(O.past.week0)) + ". " + btn("Back to today", "ceo-now", {}, "sm pri") + '</div>' : ""), O.past ? "" : btn("Refresh", "ceo-again"));
    h += sheet("Waiting for a decision or action", todo.length ? '<ul class="alarms">' + todo.map(function (t) { return '<li class="' + t.sev + '">' + chip(t.sev, t.sev === "bad" ? "Urgent" : "To do") + '<div>' + esc(t.text) + '</div>' + (t.tab ? '<a class="btn sm" href="#' + esc(t.tab) + '">Open</a>' : "") + '</li>'; }).join("") + '</ul>' : '<div class="empty">Nothing is waiting.</div>');
    h += sheet("Projects", (ps.length ? '<div class="scroll"><table class="ragt"><thead><tr><th>Project</th>' + AREAS.map(function (a) { return '<th>' + a[1] + '</th>'; }).join("") + '</tr></thead><tbody>' + ps.map(function (p) {
      var here = S.projects[p.id], name = '<b>' + esc(p.code || p.name) + '</b>';
      return '<tr><td>' + (here ? '<button type="button" class="lnk" data-m="ceo-open" data-id="' + esc(p.id) + '">' + name + '</button>' : name) + '<span class="t2">' + esc(p.code ? p.name : "") + '</span>' + (p.pm ? '<span class="t2">' + esc(p.pm) + '</span>' : "") + '</td>'
        + AREAS.map(function (a) { var x = p[a[0]], ch = r.changed.filter(function (y) { return y.id === p.id && y.area === a[0]; })[0]; return '<td class="rag ' + x.s + '">' + chip(x.s) + (ch ? ' <span class="t2 in">was ' + WORD[ch.from].toLowerCase() + '</span>' : "") + '<span class="t2">' + esc(x.t) + '</span></td>'; }).join("") + '</tr>';
    }).join("") + '</tbody></table></div>' : '<div class="empty">No active projects.</div>') + (window.PAYX.isOpen() || O.past ? "" : hint("Profit is not included: labour cost is locked until the payroll passphrase is entered under Budgets and profitability."))
      + '<details class="pad rules"><summary>How the colours are decided</summary><ul><li><b>Time</b>: amber when a deliverable is overdue; red when one is more than 14 days late, when at least a fifth of those due are late, or when the finish date has passed.</li><li><b>Hours</b>: amber from 85% of the hours budget, red at 100%; also when the hours used run ahead of the deliverables sent by 15 points (amber) or 30 (red). Only approved hours count, overtime twice.</li><li><b>Money</b>: amber when a client invoice is overdue or a milestone is ready to invoice; red when an invoice is more than 30 days overdue or expenses pass the budget. With the passphrase entered: amber under 10% forecast profit, red for a loss.</li><li><b>Quality</b>: drawings reviewed in the last 90 days: amber when 10% have a penalty code, red from 20%; a BIM issue in the last 30 days is amber.</li></ul></details>');
    h += '<div class="two">' + sheet("Last week · " + esc(date(w.from) + " – " + date(w.to)), tbl(["Company", "#Total"], [["Hours logged", hrs(w.hours) + " h"], ["Deliverables sent", w.sent], ["Deliverables due in the next 7 days", w.due], ["Invoiced", money(w.billed)], ["Received from clients", money(w.received)]]));
    if (!O.past) { var pr = R.periods("month", 1, 0)[0]; h += sheet("People this month", tbl(["Department", "#Needed", "#Available", ""], R.depts().map(function (d) { var x = R.dept(d, pr), f1 = function (v) { return Math.round(v * 10) / 10; }; return [esc(d), f1(x.need), f1(x.have), x.gap >= 0.5 ? chip("bad", "Short " + f1(x.gap)) : x.need < 0.05 ? "" : x.need >= x.have * 0.85 ? chip("warn", "Full") : chip("good", "Enough")]; }), "No projects with departments yet."), '<a class="btn sm" href="#capacity">Open</a>'); }
    h += '</div>';
    if (r.changed.length) h += sheet("Changed since " + esc(date(r.since)), '<ul class="todo">' + r.changed.map(function (x) { return '<li class="' + (x.better ? "good" : "bad") + '"><span><b>' + esc(x.p) + "</b> " + esc(x.area) + ": " + WORD[x.from].toLowerCase() + " → " + WORD[x.to].toLowerCase() + '<span class="t2">' + esc(x.t) + '</span></span></li>'; }).join("") + '</ul>');
    return h + (O.past ? "" : weekly());
  };
  actions["ceo-again"] = function () { load(true); };
  actions["ceo-now"] = function () { O.past = null; };
  actions["ceo-open"] = function (d) { S.psel = d.id; location.hash = "projects"; };
  actions["ceo-past"] = function (d) { window.TR.api("GET", "/api/overview/" + d.week).then(function (r) { r.week0 = d.week; O.past = r; window.TRrender(); window.scrollTo(0, 0); }, function (e) { A.toast("Not loaded: " + e.message); }); };

  /* ---------- the weekly email ---------- */
  function conf() { return UI.f.rpd || S.config.report || { on: false, day: 0, to: [] }; }
  function weekly() {
    var D = O.data, f = conf(), to = (f.to || []).map(String), can = !A.ctx().preview;
    var ST = { "new": ["Kept", ""], sending: ["Sending", "warn"], sent: ["Emailed", "good"], failed: ["Email failed", "bad"] };
    return '<div id="ceo-mail">' + sheet("Weekly report by email", (D.mail ? "" : '<div class="pad"><b>Email is not set up on the server yet,</b> so nothing is sent. A report is still kept here every week. To turn email on, add MAIL_FROM and either RESEND_API_KEY or the SMTP settings to the host’s environment variables.</div>')
      + '<div class="form"><label class="f"><span class="lbl">Send it</span><select id="rp-on"' + (can ? "" : " disabled") + '><option value="">No</option><option value="1"' + (f.on ? " selected" : "") + '>Every week</option></select></label><label class="f"><span class="lbl">Day (about 7 in the morning, Cairo)</span><select id="rp-day"' + (can ? "" : " disabled") + '>' + DAYS.map(function (d, i) { return '<option value="' + i + '"' + (+f.day === i ? " selected" : "") + '>' + d + '</option>'; }).join("") + '</select></label>'
      + '<div class="full"><span class="lbl">Who receives it (Admin and Executive accounts only, because it shows company money)</span><div class="cks">' + D.people.map(function (p) { return '<label class="ck"><input type="checkbox" data-rp="' + p.id + '"' + (to.indexOf(String(p.id)) >= 0 ? " checked" : "") + (can ? "" : " disabled") + '>' + esc(p.name) + ' <span class="t2 in">' + esc(p.email) + '</span></label>'; }).join("") + '</div></div>'
      + (can ? '<div class="full">' + btn("Save", "rp-save", {}, "pri") + (D.mail ? " " + btn("Send it to me now", "rp-test", {}, "") : "") + '</div>' : "") + '</div>'
      + tbl(["Week of", "Red", "Amber", "Green", "Email", ""], D.past.map(function (p) { return ['<span class="mono">' + esc(p.week) + '</span>', p.count.bad, p.count.warn, p.count.good, X.chip((ST[p.state] || ST["new"])[0], (ST[p.state] || ST["new"])[1]) + (p.note ? '<span class="t2">' + esc(p.note) + '</span>' : ""), btn("Open", "ceo-past", { week: p.week })]; }), "The first weekly report is kept on the next scheduled morning.")) + '</div>';
  }
  function typed() { var a = document.querySelector("#rp-on"); return a ? { on: !!a.value, day: +document.querySelector("#rp-day").value, to: [].map.call(document.querySelectorAll("[data-rp]:checked"), function (x) { return +x.dataset.rp; }) } : null; }
  document.addEventListener("change", function (ev) { if (ev.target.closest && ev.target.closest("#ceo-mail")) UI.f.rpd = typed(); });
  actions["rp-save"] = function () {
    var v = typed(); if (v.on && !v.to.length) { UI.f.rpd = v; A.toast("Choose at least one person to receive it."); return; }
    v.url = location.origin; UI.f.rpd = v;
    A.write(function () { return S.db.doc("config/report").set(v).then(function () { UI.f.rpd = null; }); }, v.on ? "Saved. The report goes out every " + DAYS[v.day] + "." : "Saved.");
  };
  actions["rp-test"] = function () { A.toast("Sending…"); window.TR.api("POST", "/api/overview/test", {}).then(function (r) { A.toast("Sent to " + r.emailed + "."); }, function (e) { A.toast(e.message); }); };
})();
