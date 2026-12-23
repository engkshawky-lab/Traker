/* The friendly layer: a Home page with a morning welcome note, menu icons, and a simpler menu.
   Loaded after the other modules; it adds a "home" view and decorates navigation. */
(function () {
  "use strict";
  var A = window.TRapp, S = window.TRstate, X = window.MODX, esc = A.esc, hrs = A.hrs;

  /* ---------- icons (inline SVG, drawn with currentColor) ---------- */
  var P = {
    home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>',
    star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
    ticket: '<path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4z"/>',
    people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.6c2.6.2 4.6 2 5.4 5"/>',
    question: '<path d="M4 5h16v11H11l-4 4v-4H4z"/><path d="M10 9a2 2 0 1 1 2.6 1.9c-.4.2-.6.5-.6.9"/><path d="M12 13.6v.1"/>',
    folder: '<path d="M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
    flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    money: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="3"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    swap: '<path d="M7 7h11l-3-3M17 17H6l3 3"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5"/>'
  };
  function icon(name, size) { return '<svg class="ic" width="' + (size || 18) + '" height="' + (size || 18) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (P[name] || P.list) + '</svg>'; }
  var NAVICON = { home: "home", my: "target", hours: "clock", month: "calendar", requests: "sun", attendance: "check", perf: "star", tickets: "ticket", directory: "people",
    team: "people", fill: "target", notify: "bell", teamreq: "sun", appraise: "star", deleg: "swap", projects: "folder", deliverables: "check", rfis: "question", yearplan: "calendar", tasks: "list", taskprog: "chart", objectives: "flag", company: "chart", exec: "chart",
    depts: "chart", resources: "people", resplan: "people", ceo: "star", capacity: "chart", myload: "clock", budgets: "money", contracts: "folder", invoices: "money", expenses: "money", changelog: "clock", cash: "money", rates: "money", employees: "people", attadmin: "check", payroll: "lock",
    otan: "clock", access: "lock", org: "gear", templates: "book", apptpl: "book", roleperm: "lock", logins: "lock" };

  /* ---------- a simpler menu: everyday items first, the rest under "More" ---------- */
  var EVERYDAY = { home: 1, notify: 1, my: 1, hours: 1, team: 1, fill: 1, projects: 1, deliverables: 1, rfis: 1, yearplan: 1, requests: 1, objectives: 1, company: 1, exec: 1, ceo: 1, resplan: 1, myload: 1, employees: 1, access: 1 };
  var RENAME = { my: "My KPIs", hours: "My timesheet", team: "My team", requests: "Leave", company: "Company KPIs", exec: "Dashboard", access: "Users", teamreq: "Leave approvals" };
  var baseNav = window.MOD.nav, baseView = window.MOD.view, baseHas = window.MOD.has;
  function moreOpen() { try { return localStorage.getItem("tr-more") === "1"; } catch (e) { return false; } }
  window.HOMEX = { EVERYDAY: EVERYDAY, RENAME: RENAME };
  window.MOD.nav = function (tabs, c) {
    /* the layout an admin set for this role under Admin → Side menu by role, if any */
    var lay = (((S.config.roles || {}).menus) || {})[S.me.role] || {}, order = lay.order || [], place = lay.place || {}, labels = lay.labels || {};
    var list = baseNav(tabs, c).map(function (t) { return [t[0], labels[t[0]] || RENAME[t[0]] || t[1], t[2], t[3]]; });
    function main(id) { return place[id] ? place[id] === "main" : !!EVERYDAY[id]; }
    function pos(id) { var i = order.indexOf(id); return i < 0 ? 999 : i; }
    var all = [["home", labels.home || "Home", "Main"]].concat(list), idx = {}; all.forEach(function (t, i) { idx[t[0]] = i; });
    return all.map(function (t) { return [t[0], t[1], t[0] === "home" || main(t[0]) ? "Main" : t[2], t[3]]; })
      .sort(function (a, b) { var ma = a[2] === "Main" ? 0 : 1, mb = b[2] === "Main" ? 0 : 1; if (ma !== mb) return ma - mb; if (order.length) return pos(a[0]) - pos(b[0]) || idx[a[0]] - idx[b[0]]; return idx[a[0]] - idx[b[0]]; });
  };
  window.MOD.navHtml = function (tabs, cur) {
    var main = tabs.filter(function (t) { return t[2] === "Main"; }), rest = tabs.filter(function (t) { return t[2] !== "Main"; });
    var open = moreOpen() || rest.some(function (t) { return t[0] === cur; }), h = "", g = "";
    function link(t) { return '<a href="#' + t[0] + '"' + (t[0] === cur ? ' aria-current="page"' : '') + '>' + icon(NAVICON[t[0]]) + '<span>' + esc(t[1]) + '</span></a>'; }
    h += main.map(link).join("");
    if (rest.length) {
      h += '<button type="button" class="navmore" data-navmore="1" aria-expanded="' + open + '">' + icon("list") + '<span>' + (open ? "Less" : "More") + '</span></button>';
      if (open) rest.forEach(function (t) { if (t[2] !== g) { g = t[2]; h += '<span class="navh">' + esc(g) + '</span>'; } h += link(t); });
    }
    return h;
  };
  document.addEventListener("click", function (ev) { var b = ev.target.closest("[data-navmore]"); if (!b) return; try { localStorage.setItem("tr-more", moreOpen() ? "0" : "1"); } catch (e) { } window.TRrender(); });
  window.MOD.has = function (id) { return id === "home" || baseHas(id); };
  window.MOD.view = function (id, c) { return id === "home" ? homeView(c) : baseView(id, c); };

  /* ---------- the morning note ---------- */
  var NOTES = [
    "Quality is never an accident. It is the result of intelligent effort.",
    "Check the drawing once more before you issue it. The client sees only what you send.",
    "Small steps every day build big projects.",
    "A clash found in the model costs minutes. A clash found on site costs weeks.",
    "Ask early. A question on Monday saves a resubmission on Friday.",
    "Good coordination is the quietest kind of excellence.",
    "Finish today's timesheet today; tomorrow you will not remember the hours.",
    "Help a colleague this week. Teams that share knowledge deliver faster.",
    "Every sheet with your name on it is your signature. Make it a proud one.",
    "Learning one new tool shortcut today saves an hour this month.",
    "Clear naming and a tidy model make the next person's job easy.",
    "Celebrate the packages that pass first time. They are the goal.",
    "Plan the week on Sunday morning; protect two hours each day for focused work.",
    "Safety in design is part of our job: flag every risk you see.",
    "Strong teams say what they need early and keep the promises they make.",
    "Accuracy first, speed second. Rework is the slowest path.",
    "Read the comments on your last package. Each one is a free lesson.",
    "Leave the model better than you found it.",
    "A short daily update keeps everyone moving in the same direction.",
    "Your effort today is tomorrow's reputation for WIDEVUES.",
    "Simple solutions are usually the strongest ones.",
    "Respect deadlines, and respect the people who depend on them.",
    "Curiosity builds engineers. Keep asking why.",
    "One more check of the clashes before the coordination meeting.",
    "Progress, not perfection, but never at the cost of quality.",
    "Share one thing you learned this week with your team.",
    "Great design is invisible: it simply works.",
    "When you are stuck for more than an hour, ask for help.",
    "Take pride in the details. Clients notice them.",
    "Every KPI is a conversation, not a judgement. Use it to grow."
  ];
  function dayIndex() { var d = new Date(); return Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000); }
  function greeting() { var h = new Date().getHours(); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; }
  function firstName(c) { var n = (c.seat && c.seat.name) || S.me.name || ""; n = n.replace(/^(Eng\.|Dr\.|Mr\.|Ms\.)\s*/i, ""); return n.split(" ")[0] || "there"; }
  function todayLong() { return new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" }); }

  /* ---------- what needs attention today ---------- */
  function reminders(c) {
    var out = [], d = new Date(), dom = d.getDate(), uid = S.me.id, wk = A.wkStart(d);
    if (c.seat && !c.preview) {
      var st = A.tStatus(uid, wk), t = A.tWeek(uid, wk), logged = 0, today = A.iso(d);
      ((t && t.entries) || []).forEach(function (e) { if (e.date === today) logged += +e.h || 0; });
      if (st === "none" || st === "draft" || st === "returned") out.push(["clock", logged ? "You have logged " + hrs(logged) + " h today. Keep your timesheet up to date." : "Log today's hours in your timesheet.", "hours", st === "returned" ? "bad" : "warn"]);
      if (d.getDay() === 4 && (st === "draft" || st === "none")) out.push(["check", "It's Thursday: submit this week's timesheet for approval.", "hours", "warn"]);
    }
    if (c.eff === "leader" || c.eff === "management") {
      var team = c.scope.filter(function (s) { return !s.vacant && s.id !== c.seatId; }), wait = 0, ot = 0, leave = 0, unfilled = 0, prev = A.shift(S.period, -1);
      team.forEach(function (s) {
        for (var i = 0; i < 3; i++) { if (A.tStatus(A.uidOfSeat(s.id), A.wkShift(wk, -i)) === "submitted") wait++; }
        var u = A.uidOfSeat(s.id); A.otList(u).forEach(function (o) { if (!A.otApp(u, o.id)) ot++; });
        ((S.leave[s.id] || {}).requests || []).forEach(function (r) { var dd = ((S.leaveapp[s.id] || {}).items || {})[r.id]; if (!dd) leave++; });
      });
      /* KPIs are filled by each person's direct manager, so count only direct reports here */
      A.reportsOf(c.seatId).forEach(function (s) { if (!s.vacant && A.statusOf(s.id, prev) !== "final") unfilled++; });
      if (wait) out.push(["check", wait + " timesheet" + (wait > 1 ? "s are" : " is") + " waiting for your approval.", "hours", "warn"]);
      if (ot) out.push(["clock", ot + " overtime request" + (ot > 1 ? "s" : "") + " to decide.", "hours", "warn"]);
      if (leave) out.push(["sun", leave + " leave request" + (leave > 1 ? "s" : "") + " to decide.", "teamreq", "warn"]);
      if (dom <= 8 && unfilled) out.push(["target", "Fill " + A.plabel(prev) + " KPIs for " + unfilled + " direct report" + (unfilled > 1 ? "s" : "") + " — due by the 5th, sign-off by the 8th.", "fill", dom > 5 ? "bad" : "warn"]);
    }
    /* project hours at 75, 85, 95 and 100% of the budget: team leader, PMO, COO and CEO */
    if (c.seatId && A.projAlerts) {
      var seen = A.readAlerts(), al = A.projAlerts(c.seatId);
      al.forEach(function (a) {
        out.push(["flag", (seen[a.id] ? "" : "New: ") + A.alertText(a), "projects", a.level >= 100 ? "bad" : a.level >= 85 ? "warn" : ""]);
        var nj = a.dept && a.level >= 100 ? A.needsJust(a.pr, a.dept) : null, pmo = a.pr.pm === c.seatId;
        if (nj && ((nj.leader && nj.leaderSeat === c.seatId) || (nj.pmo && pmo))) out.push(["list", "Justify the extra hours of " + a.dept + " on " + a.pr.name + " (Projects → Hours and budget).", "projects", "bad"]);
      });
      if (!c.preview) setTimeout(function () { A.markAlerts(al.map(function (a) { return a.id; })); }, 4000);
    }
    /* people without a team have no Notifications page, so their RFIs are listed here */
    var heads = c.eff === "management" || (c.seatId && A.reportsOf(c.seatId).some(function (s) { return !s.vacant; }));
    if (c.seatId && !heads) window.RFIX.alarms(c.seatId).forEach(function (x) { out.push(["question", x.text + " (" + x.names.slice(0, 4).join(", ") + (x.names.length > 4 ? "…" : "") + ").", "rfis", x.sev === "info" ? "" : x.sev]); });
    if (c.seatId && A.alarmsFor) { var al = A.alarmsFor(c.seatId).filter(function (x) { return heads || x.cat !== "RFIs"; }), urg = al.filter(function (x) { return x.sev === "bad"; }).length; if (urg) out.unshift(["bell", urg + " urgent alarm" + (urg > 1 ? "s" : "") + " for your team: " + al.filter(function (x) { return x.sev === "bad"; }).map(function (x) { return x.cat; }).join(", ") + ".", "notify", "bad"]); }
    window.FINX.alerts(c).forEach(function (a) { out.push(["money", a.text, a.tab, a.sev]); });
    var tickets = Object.keys(S.tickets).filter(function (k) { var x = S.tickets[k]; return x.status === "Open" && x.by !== S.me.uid; }).length;
    if (tickets && (X.is("admin", "hr", "executive") || c.eff === "leader")) out.push(["ticket", tickets + " open ticket" + (tickets > 1 ? "s" : "") + " to look at.", "tickets", ""]);
    if (!out.length) out.push(["check", "You're all caught up. Have a great day!", "", "good"]);
    return out;
  }

  /* ---------- graphics: a score ring and a small bar chart ---------- */
  function ring(pct, label, color) {
    var r = 42, c = 2 * Math.PI * r, v = pct == null ? 0 : Math.max(0, Math.min(100, pct));
    return '<svg class="ring" viewBox="0 0 110 110" role="img" aria-label="' + esc(label + ": " + (pct == null ? "no result yet" : Math.round(pct) + "%")) + '"><circle cx="55" cy="55" r="' + r + '" fill="none" stroke="var(--sunk)" stroke-width="12"/>'
      + '<circle cx="55" cy="55" r="' + r + '" fill="none" stroke="' + color + '" stroke-width="12" stroke-linecap="round" stroke-dasharray="' + (c * v / 100).toFixed(1) + ' ' + c.toFixed(1) + '" transform="rotate(-90 55 55)"/>'
      + '<text x="55" y="53" text-anchor="middle" font-size="22" font-weight="700" fill="var(--ink)">' + (pct == null ? "—" : Math.round(pct) + "%") + '</text><text x="55" y="72" text-anchor="middle" font-size="10" fill="var(--muted)">' + esc(label) + '</text></svg>';
  }
  function bandColor(x) { return x == null ? "var(--line)" : x >= 90 ? "var(--good)" : x >= 70 ? "var(--warn)" : "var(--bad)"; }
  function weekBars(c) {
    var wk = A.wkStart(new Date()), t = A.tWeek(c.seatId, wk), days = [0, 0, 0, 0, 0, 0, 0], names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], max = 10;
    ((t && t.entries) || []).forEach(function (e) { var a = String(e.date).split("-"), d = new Date(+a[0], +a[1] - 1, +a[2]).getDay(); days[d] += +e.h || 0; });
    days.forEach(function (v) { if (v > max) max = v; });
    return '<div class="bars">' + days.map(function (v, i) { return '<div><i style="height:' + Math.round(v / max * 100) + '%" class="' + (v >= 8 ? "full" : v ? "part" : "") + '"></i><span>' + names[i] + '</span><b>' + (v ? hrs(v) : "") + '</b></div>'; }).join("") + '</div>';
  }
  function teamTiles(c) {
    var list = c.eff === "management" ? A.seats() : c.scope, act = list.filter(function (s) { return !s.vacant; }), sum = 0, n = 0, fin = 0, prev = A.shift(S.period, -1);
    act.forEach(function (s) { var e = A.entryOf(s.id, prev), x = e ? A.score(s, e.vals, prev) : null; if (x != null) { sum += x; n++; } if (A.statusOf(s.id, prev) === "final") fin++; });
    return { people: act.length, avg: n ? sum / n : null, filled: fin, of: act.length, month: A.plabel(prev) };
  }

  function homeView(c) {
    var note = (S.config.main && S.config.main.announcement) || "", daily = NOTES[dayIndex() % NOTES.length], rem = reminders(c), h = "";
    h += '<section class="hero"><div class="hero-art" aria-hidden="true">' + icon("sun", 64) + '</div><div class="hero-text"><p class="hero-date">' + esc(todayLong()) + '</p><h2>' + esc(greeting()) + ', ' + esc(firstName(c)) + '</h2><p class="hero-quote">“' + esc(daily) + '”</p>'
      + (note ? '<p class="hero-ann">' + icon("flag", 16) + ' <span>' + esc(note) + '</span></p>' : '') + '</div></section>';
    h += '<section class="sheet"><h2>' + icon("check", 16) + ' Today</h2><ul class="todo">' + rem.map(function (r) { return '<li class="' + r[3] + '">' + icon(r[0]) + '<span>' + esc(r[1]) + '</span>' + (r[2] ? '<a class="btn sm" href="#' + r[2] + '">Open</a>' : '') + '</li>'; }).join("") + '</ul></section>';
    h += '<div class="cards">';
    if (c.seat) {
      var prev = A.shift(S.period, -1), e = A.entryOf(c.seatId, prev), sc = e ? A.score(c.seat, e.vals, prev) : null, ded = A.penalties(c.seat, prev).reduce(function (s, x) { return s + x.pts; }, 0);
      h += '<section class="card c1"><h3>' + icon("target") + ' My KPIs · ' + esc(A.plabel(prev)) + '</h3>' + ring(sc, "attainment", bandColor(sc))
        + '<p>' + (sc == null ? (c.seat.manager ? "Your manager has not filled last month's results yet." : "Record last month's results on your job card.") : sc >= 90 ? "On track — well done!" : sc >= 70 ? "At risk — talk to your manager about support." : "Off track — let's agree a plan together.") + (ded ? ' <b class="neg">−' + ded + ' quality points.</b>' : '') + '</p><a class="btn sm" href="#my">See my job card</a></section>';
      h += '<section class="card c2"><h3>' + icon("clock") + ' This week</h3>' + weekBars(c) + '<a class="btn sm" href="#hours">Open my timesheet</a></section>';
      var prs = A.projects().filter(function (p) { return p.status !== "closed" && (A.onProject(p, c.seatId) || A.plannedOn(p.id, c.seatId)); });
      h += '<section class="card c3"><h3>' + icon("folder") + ' My projects</h3>' + (prs.length ? '<ul class="plist">' + prs.slice(0, 5).map(function (p) { var due = (p.deliverables || []).filter(function (d) { return d.status !== "Issued" && d.due; }).map(function (d) { return d.due; }).sort()[0]; return '<li><b>' + esc(p.code || "") + '</b> ' + esc(p.name) + (due ? '<span>next due ' + esc(due) + '</span>' : '') + '</li>'; }).join("") + '</ul>' : '<p>No projects assigned to you yet.</p>') + '<a class="btn sm" href="#projects">All projects</a></section>';
    }
    if (c.eff === "leader" || c.eff === "management") {
      var t = teamTiles(c);
      h += '<section class="card c4"><h3>' + icon("people") + ' ' + (c.eff === "management" ? "Company" : "My team") + ' · ' + esc(t.month) + '</h3>' + ring(t.avg, "average", bandColor(t.avg))
        + '<p><b>' + t.people + '</b> people · KPIs final for <b>' + t.filled + ' of ' + t.of + '</b></p><a class="btn sm" href="#' + (c.eff === "management" ? "company" : "team") + '">Open</a></section>';
    }
    h += '</div>';
    if (X.is("admin", "executive", "hr")) h += '<section class="sheet"><h2>' + icon("flag", 16) + ' Message to everyone</h2><div class="form"><label class="f full"><span class="lbl">Shown on everyone’s Home page under the morning note. Leave empty to show only the daily note.</span><input type="text" id="ann-text" maxlength="240" value="' + esc(note) + '"></label><div class="full"><button class="btn pri" data-m="ann-save">Save message</button></div></div></section>';
    return h;
  }
  X.actions["ann-save"] = function () { var cfg = X.clone(S.config.main); cfg.announcement = X.$("#ann-text").value.trim().slice(0, 240); X.put("config/main", cfg, "Message saved."); };

  /* ---------- once a day: a welcome card when the app opens ---------- */
  function showWelcome() {
    var key = "tr-welcome-" + A.iso(new Date()), seen = false;
    try { seen = localStorage.getItem(key) === "1"; localStorage.setItem(key, "1"); } catch (e) { seen = true; }
    if (seen || !S.me || !S.me.name) return;
    var c = A.ctx(), d = document.createElement("div");
    d.className = "welcome"; d.setAttribute("role", "dialog"); d.setAttribute("aria-label", "Welcome");
    d.innerHTML = '<div class="welcome-box"><div class="hero-art" aria-hidden="true">' + icon("sun", 56) + '</div><h2>' + esc(greeting()) + ', ' + esc(firstName(c)) + '!</h2><p class="hero-quote">“' + esc(NOTES[dayIndex() % NOTES.length]) + '”</p>'
      + (S.config.main && S.config.main.announcement ? '<p class="hero-ann">' + esc(S.config.main.announcement) + '</p>' : '') + '<button class="btn pri" type="button">Let’s start</button></div>';
    d.addEventListener("click", function (ev) { if (ev.target === d || ev.target.tagName === "BUTTON") d.remove(); });
    document.body.appendChild(d); d.querySelector("button").focus();
  }
  var waited = 0, timer = setInterval(function () { waited++; if ((S.ready && Object.keys(S.roster).length) || waited > 40) { clearInterval(timer); if (!location.hash || location.hash === "#") { S.want = "home"; S.tab = "home"; window.TRrender(); } showWelcome(); } }, 250);
})();
