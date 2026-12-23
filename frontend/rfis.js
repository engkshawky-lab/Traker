/* RFIs (requests for information): a register per project and one for all projects, with files, answers, Excel in and out.
   Records are in S.rfis[projectId].items; the files are sent to /api/files in parts and are only ever downloaded, never opened as a page. */
(function () {
  "use strict";
  var A = window.TRapp, S = window.TRstate, X = window.MODX, esc = A.esc, UI = X.UI, btn = X.btn, chip = X.chip, is = X.is, $ = X.$;
  var MAXF = 25e6, SHOW = 150;
  var ST = { Open: "", Answered: "good", Closed: "" };
  function today() { return A.iso(new Date()); }
  function plus(day, n) { var a = String(day).split("-"); return A.iso(new Date(+a[0], +a[1] - 1, +a[2] + n)); }
  function days(a, b) { return Math.round((new Date(b + "T00:00:00") - new Date(a + "T00:00:00")) / 864e5); }
  function many(n, one, more) { return n + " " + (n === 1 ? one : more || one + "s"); }
  function mono(v) { return '<span class="mono">' + esc(v || "—") + '</span>'; }
  function itemsOf(pid) { return ((S.rfis[pid] || {}).items) || []; }
  function late(r) { return r.status === "Open" && !!r.due && r.due < today(); }
  function size(n) { return n >= 1e6 ? (n / 1e6).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1e3)) + " KB"; }
  function label(p) { return (p.code ? p.code + " " : "") + p.name; }
  function show(q) { setTimeout(function () { var e = $(q || "#rfi-panel"); if (e) e.scrollIntoView({ block: "nearest" }); }, 0); }

  /* the page is not redrawn while a field has the cursor, so leave the field first; what was typed is in the draft */
  function draw() { var a = document.activeElement; if (a && a !== document.body && a.closest && a.closest("#view")) a.blur(); window.TRrender(); }

  /* ---------- who may do what (the server applies the same rules) ---------- */
  function full() { return is("admin", "executive", "pm", "doc_control"); }
  function lead() { return full() || is("team_leader"); }
  function can(c) { return !c.preview && !!S.db && (lead() || is("engineer")); }
  function own(r) { return !!S.me.id && r.by === S.me.id; }
  function canEdit(c, r) { return can(c) && (lead() || (own(r) && r.status !== "Closed")); }
  function canAnswer(c, r) { return canEdit(c, r) || (can(c) && !!S.me.id && r.resp === S.me.id && r.status !== "Closed"); }
  function canDelete(c, r) { return can(c) && (full() || (own(r) && r.status === "Open")); }

  /* ---------- the register ---------- */
  function flt() { return UI.rf || (UI.rf = { p: "", dept: "", st: "", dir: "", q: "", all: false }); }
  function rowsFor(pid) {
    var ps = pid ? [S.projects[pid]] : A.projects(), out = [];
    ps.forEach(function (p) { if (p) itemsOf(p.id).forEach(function (r) { out.push({ p: p, r: r }); }); });
    return out;
  }
  function match(x, f, pid) {
    var r = x.r;
    if (!pid && f.p && x.p.id !== f.p) return false;
    if (f.dept && r.dept !== f.dept) return false;
    if (f.dir && r.dir !== f.dir) return false;
    if (f.st === "late" ? !late(r) : f.st ? r.status !== f.st : false) return false;
    if (f.q && [r.no, r.subject, r.question, r.answer, r.party, r.ref, r.answeredBy, x.p.name, x.p.code].concat((r.files || []).map(function (a) { return a.name; })).join(" ").toLowerCase().indexOf(f.q.toLowerCase()) < 0) return false;
    return true;
  }
  var RANK = { Open: 0, Answered: 1, Closed: 2 };
  function order(a, b) { return RANK[a.r.status] - RANK[b.r.status] || (a.r.status === "Open" ? String(a.r.due || "9999").localeCompare(String(b.r.due || "9999")) : 0) || String(b.r.date || "").localeCompare(String(a.r.date || "")) || String(b.r.no).localeCompare(String(a.r.no), "en", { numeric: true }); }
  function statusChip(r) { return late(r) ? chip("Overdue", "bad") : chip(r.status, r.status === "Open" ? "warn" : ST[r.status]); }
  function lateBy(r) { return late(r) ? many(days(r.due, today()), "day") + " late" : ""; }
  function opt(v, l, cur) { return '<option value="' + esc(v) + '"' + (v === cur ? " selected" : "") + '>' + esc(l) + '</option>'; }

  function register(c, pid) {
    var f = flt(), all = rowsFor(pid), list = all.filter(function (x) { return match(x, f, pid); }).sort(order), e = UI.re, h = "";
    var open = all.filter(function (x) { return x.r.status === "Open"; }), od = open.filter(function (x) { return late(x.r); });
    var ans = all.filter(function (x) { return x.r.date && x.r.answerDate && x.r.answerDate >= x.r.date; }), avg = ans.length ? ans.reduce(function (s, x) { return s + days(x.r.date, x.r.answerDate); }, 0) / ans.length : null;
    h += X.tiles([["Open", open.length], ["Past the answer date", od.length ? '<span style="color:var(--bad)">' + od.length + '</span>' : "0"], ["Answered, not closed", all.filter(function (x) { return x.r.status === "Answered"; }).length], ["Average time to answer", avg == null ? "—" : (Math.round(avg * 10) / 10) + '<span class="hint0"> days</span>']]);
    h += '<div class="pad rfi-bar">' + (can(c) ? btn("New RFI", "rfi-new", { pid: pid || "" }, "pri") + " " + (lead() ? btn("Upload RFI log (Excel)", "rfi-imp", { pid: pid || "" }, "") + " " : "") : "") + (all.length ? btn("Download log", "rfi-csv", { pid: pid || "" }, "") : "") + '</div>';
    if (UI.rimp && UI.rimp.pid === (pid || "") && lead() && can(c)) h += importBox(pid);
    if (e && e.kind === "edit" && (pid ? e.pid === pid : true)) h += editForm(c, e, pid);
    else if (UI.ro && (!pid || UI.ro.pid === pid)) h += detail(c);
    h += '<div class="filters">' + (pid ? "" : '<select data-rfq="p" aria-label="Project">' + opt("", "All projects", f.p) + A.projects().map(function (p) { return opt(p.id, label(p), f.p); }).join("") + '</select>')
      + '<select data-rfq="st" aria-label="Status">' + [["", "Every status"], ["Open", "Open"], ["late", "Past the answer date"], ["Answered", "Answered, not closed"], ["Closed", "Closed"]].map(function (o) { return opt(o[0], o[1], f.st); }).join("") + '</select>'
      + '<select data-rfq="dept" aria-label="Department">' + opt("", "All departments", f.dept) + A.teamNames().map(function (t) { return opt(t, t, f.dept); }).join("") + '</select>'
      + '<select data-rfq="dir" aria-label="Sent or received">' + opt("", "Sent and received", f.dir) + opt("out", "Sent by us", f.dir) + opt("in", "Received by us", f.dir) + '</select>'
      + '<input type="search" data-rfq="q" id="rfi-q" placeholder="Search number, subject, answer or file" aria-label="Search RFIs" value="' + esc(f.q) + '"></div>';
    var cut = f.all ? list : list.slice(0, SHOW), cur = UI.ro || {};
    if (!list.length) return h + '<div class="empty">' + (all.length ? "No RFIs match these filters." : "No RFIs yet." + (can(c) ? " Add the first one with “New RFI”" + (lead() ? ", or upload the log you already keep in Excel." : ".") : "")) + '</div>';
    h += '<div class="scroll"><table class="rfi"><thead><tr><th>RFI</th>' + (pid ? "" : "<th>Project</th>") + '<th>Subject</th><th>To / from</th><th>Date</th><th>Answer needed</th><th>Status</th><th>Files</th></tr></thead><tbody>'
      + cut.map(function (x) {
        var r = x.r, n = (r.files || []).length;
        return '<tr class="' + (cur.id === r.id ? "sel" : "") + '"><td><button type="button" class="lnk" data-m="rfi-open" data-pid="' + esc(x.p.id) + '" data-id="' + esc(r.id) + '"><b class="mono">' + esc(r.no || "—") + '</b></button><span class="t2">' + (r.dir === "in" ? "Received" : "Sent") + (r.priority === "Urgent" ? " · urgent" : "") + '</span></td>'
          + (pid ? "" : '<td><b>' + esc(x.p.code || x.p.name) + '</b>' + (x.p.code ? '<span class="t2">' + esc(x.p.name) + '</span>' : "") + '</td>')
          + '<td class="rfi-s"><button type="button" class="lnk" data-m="rfi-open" data-pid="' + esc(x.p.id) + '" data-id="' + esc(r.id) + '"><b>' + esc(r.subject) + '</b></button><span class="t2">' + esc([r.dept, r.resp && S.roster[r.resp] ? S.roster[r.resp].name : ""].filter(Boolean).join(" · ")) + '</span></td>'
          + '<td>' + esc(r.party || "—") + '</td><td>' + mono(r.date) + '</td><td>' + mono(r.due) + '</td><td>' + statusChip(r) + (late(r) ? '<span class="t2">' + lateBy(r) + '</span>' : "") + '</td><td>' + (n ? many(n, "file") : r.link ? "Link" : "—") + '</td></tr>';
      }).join("") + '</tbody></table></div>';
    if (cut.length < list.length) h += '<div class="pad">' + btn("Show all " + list.length, "rfi-all") + '</div>';
    return h;
  }
  X.views.rfis = function (c) { return X.sheet("RFIs · all projects", register(c, "")); };

  /* ---------- one RFI ---------- */
  function find(pid, id) { return itemsOf(pid).filter(function (r) { return r.id === id; })[0]; }
  function fact(l, v) { return v ? '<div><span class="lbl">' + l + '</span>' + v + '</div>' : ""; }
  function fileList(c, r, kind) {
    var list = (r.files || []).filter(function (f) { return f.kind === kind; }), edit = kind === "question" ? canEdit(c, r) : canAnswer(c, r), up = UI.rup && UI.rup.id === r.id && UI.rup.kind === kind;
    var h = list.map(function (f) {
      return '<li><span><b>' + esc(f.name) + '</b><span class="t2">' + size(f.size) + (f.byName ? " · " + esc(f.byName) : "") + (f.at ? " · " + esc(f.at) : "") + '</span></span><span class="rfi-fb">' + btn("Download", "rfi-get", { id: f.id, name: f.name }) + (edit && canEdit(c, r) ? " " + btn("Remove", "rfi-frem", { id: f.id, confirm: "Confirm remove" }) : "") + '</span></li>';
    }).join("");
    if (h) h = '<ul class="rfi-files">' + h + '</ul>';
    if (up) return h + '<p class="hint0" data-rfiprog="1" role="status">' + esc(UI.rup.text) + '</p>';
    return h + (edit && !UI.rup ? '<label class="btn sm rfi-up">Upload files<input type="file" multiple data-rfiup="' + kind + '"></label>' : "");
  }
  function detail(c) {
    var o = UI.ro, p = S.projects[o.pid], r = p && find(o.pid, o.id); if (!r) return "";
    var ans = UI.re && UI.re.kind === "answer" && UI.re.id === r.id ? UI.re : null, has = r.answer || r.answerDate || r.answeredBy;
    var h = '<div id="rfi-panel" class="rfi-panel"><div class="rfi-head"><div><span class="mono">' + esc(r.no) + '</span> ' + statusChip(r) + ' <span class="hint0">' + lateBy(r) + '</span>' + '<h3>' + esc(r.subject) + '</h3></div>' + btn("Close panel", "rfi-shut") + '</div>';
    h += '<div class="rfi-facts">' + fact("Project", esc(label(p))) + fact(r.dir === "in" ? "Received from" : "Sent to", esc(r.party)) + fact("Date", mono(r.date)) + fact("Answer needed by", r.due ? mono(r.due) : "") + fact("Department", esc(r.dept)) + fact("Responsible", r.resp && S.roster[r.resp] ? esc(S.roster[r.resp].name) : "") + fact("Drawing or submittal", esc(r.ref)) + fact("Priority", r.priority === "Urgent" ? chip("Urgent", "bad") : "") + fact("Raised by", esc((S.roster[r.by] || {}).name || r.byName)) + '</div>';
    h += '<h4>Question</h4>' + (r.question ? '<p class="rfi-t">' + esc(r.question) + '</p>' : '<p class="hint0">No details written.</p>') + (r.link && /^https?:\/\//i.test(r.link) ? '<p><a href="' + esc(r.link) + '" target="_blank" rel="noopener noreferrer">Open the linked files</a></p>' : "") + fileList(c, r, "question");
    h += '<h4>Answer</h4>';
    if (ans) h += answerForm(c, ans, r);
    else {
      h += has ? (r.answer ? '<p class="rfi-t">' + esc(r.answer) + '</p>' : "") + '<p class="hint0">' + esc([r.answeredBy, r.answerDate, r.cost === "Yes" ? "cost impact" : "", +r.time ? many(+r.time, "day") + " of time impact" : ""].filter(Boolean).join(" · ")) + '</p>' : '<p class="hint0">Not answered yet.</p>';
      h += fileList(c, r, "answer");
    }
    if (!ans) h += '<div class="rfi-acts">' + (canAnswer(c, r) ? btn(has ? "Edit answer" : "Record the answer", "rfi-ans", {}, r.status === "Open" ? "pri" : "") + " " : "") + (canEdit(c, r) && r.status !== "Closed" ? btn("Close RFI", "rfi-st", { st: "Closed", confirm: r.status === "Open" ? "Close without an answer" : "" }, r.status === "Answered" ? "pri" : "") + " " : "") + (r.status === "Closed" && can(c) && lead() ? btn("Reopen", "rfi-st", { st: has ? "Answered" : "Open" }, "") + " " : "") + (canEdit(c, r) ? btn("Edit", "rfi-edit", {}, "") + " " : "") + (canDelete(c, r) ? btn("Delete", "rfi-del", { confirm: "Confirm delete" }, "") : "") + '</div>';
    return h + '</div>';
  }

  /* ---------- forms ---------- */
  function nextNo(pid) {
    var p = S.projects[pid]; if (!p) return "";
    var code = String(p.code || "").replace(/\s+/g, "").slice(0, 20), head = (code ? code + "-" : "") + "RFI-", n = (S.rfis[pid] || {}).last || 0;
    itemsOf(pid).forEach(function (r) { var no = String(r.no || ""), m = no.toUpperCase().indexOf(head.toUpperCase()) === 0 && no.slice(head.length).match(/^\d{1,6}$/); if (m) n = Math.max(n, +m[0]); });
    return head + String(n + 1).padStart(3, "0");
  }
  function people(p) {
    var list = X.inpost(), on = list.filter(function (s) { return p && (A.onProject(p, s.id) || (s.role === "leader" && (p.depts || []).indexOf(s.team) >= 0)); }), rest = list.filter(function (s) { return on.indexOf(s) < 0; });
    return [["", "—"]].concat(on.concat(rest).map(function (s) { return [s.id, s.name + (on.indexOf(s) >= 0 ? "" : " (not on this project)")]; }));
  }
  function fields(e, fixed) {
    var p = S.projects[e.pid], out = [];
    if (e.isNew && !fixed) out.push({ k: "pid", label: "Project", type: "select", options: [["", "Choose the project"]].concat(A.projects().filter(function (x) { return x.status !== "closed"; }).map(function (x) { return [x.id, label(x)]; })) });
    return out.concat([
      { k: "dir", label: "Direction", type: "select", options: [["out", "Sent by us"], ["in", "Received by us"]] },
      { k: "no", label: "RFI number", max: 60, ph: p ? "Automatic: " + (e.isNew ? nextNo(e.pid) : e.base.no) : "Automatic" },
      { k: "subject", label: "Subject", max: 200, full: true }, { k: "question", label: "Question", type: "area", rows: 4, max: 6000 },
      { k: "party", label: "To / from (client, consultant or contractor)", max: 160 }, { k: "ref", label: "Drawing or submittal number", max: 300 },
      { k: "dept", label: "Department", type: "select", options: [["", "—"]].concat(A.teamNames().slice().sort(function (a, b) { var d = (p && p.depts) || []; return (d.indexOf(b) >= 0) - (d.indexOf(a) >= 0); }).map(function (t) { return [t, t]; })) },
      { k: "resp", label: "Responsible person", type: "select", options: people(p) },
      { k: "date", label: "Date sent or received", type: "date" }, { k: "due", label: "Answer needed by", type: "date" },
      { k: "priority", label: "Priority", type: "select", options: ["Normal", "Urgent"] }, { k: "link", label: "Link to larger files (SharePoint)", max: 600, ph: "https://" }]);
  }
  function answerFields(c, r) {
    return [{ k: "answer", label: "Answer", type: "area", rows: 4, max: 6000 }, { k: "answeredBy", label: "Answered by", max: 160 }, { k: "answerDate", label: "Answer date", type: "date" },
      { k: "cost", label: "Cost impact", type: "select", options: [["", "Not known"], ["No", "No"], ["Yes", "Yes"]] }, { k: "time", label: "Time impact (days)", type: "number" },
      { k: "status", label: "Status after saving", type: "select", options: [["Answered", "Answered"]].concat(canEdit(c, r) ? [["Closed", "Answered and closed"]] : []) }];
  }
  function picker(e) {
    return '<div class="rfi-pick"><span class="lbl">Files to upload</span>' + (e.files.length ? '<ul class="rfi-files">' + e.files.map(function (f, i) { return '<li><span><b>' + esc(f.file.name) + '</b><span class="t2">' + size(f.file.size) + '</span></span>' + (e.busy ? "" : btn("Remove", "rfi-unpick", { i: i })) + '</li>'; }).join("") + '</ul>' : "")
      + (e.busy ? '<p class="hint0" data-rfiprog="1" role="status">' + esc(e.busy) + '</p>' : '<label class="btn sm rfi-up">Choose files<input type="file" multiple data-rfipick="1"></label> <span class="hint0">PDF, drawings, models, Office files, pictures or ZIP, up to 25 MB each.</span>') + '</div>';
  }
  function saveRow(e, m) { return e.busy ? '<button class="btn pri" disabled>Saving…</button>' : btn("Save", m, {}, "pri") + " " + btn("Cancel", "rfi-cancel", {}, ""); }
  function editForm(c, e, fixed) {
    return '<div id="rfi-panel" class="rfi-panel"><div id="rfi-form"><h3>' + (e.isNew ? "New RFI" : "Edit " + esc(e.base.no)) + (fixed && e.isNew ? " · " + esc(label(S.projects[fixed])) : "") + '</h3>' + X.form(fields(e, fixed), e.draft, (e.isNew ? picker(e) : "") + '<div class="rfi-acts">' + saveRow(e, "rfi-save") + '</div>') + '</div></div>';
  }
  function answerForm(c, e, r) { return '<div id="rfi-form">' + X.form(answerFields(c, r), e.draft, picker(e) + '<div class="rfi-acts">' + saveRow(e, "rfi-asave") + '</div>') + '</div>'; }
  function formFields(e) { return e.kind === "answer" ? answerFields(A.ctx(), find(e.pid, e.id) || {}) : fields(e, e.fixed); }
  /* typed text is kept outside the page, so a refresh or a file choice never loses it */
  function collect() { var e = UI.re; if (!e || e.busy || !$("#rfi-form")) return; var v = X.read(formFields(e)); Object.keys(v).forEach(function (k) { e.draft[k] = String(v[k]); }); }

  /* ---------- files ---------- */
  function send(method, url, body, tries) {
    return fetch(url, { method: method, credentials: "same-origin", headers: { "X-Requested-With": "traker", "Content-Type": "application/octet-stream" }, body: body }).then(function (r) {
      if (r.ok) return r;
      return r.json().catch(function () { return {}; }).then(function (j) { var err = new Error(typeof j.detail === "string" ? j.detail : "The connection failed"); err.status = r.status; throw err; });
    }).catch(function (err) {
      if ((tries || 0) >= 3 || (err.status && err.status < 500)) throw err;
      return new Promise(function (ok) { setTimeout(ok, 800 * Math.pow(3, tries || 0)); }).then(function () { return send(method, url, body, (tries || 0) + 1); });
    });
  }
  /* sends one after another; `list` keeps what already arrived, so a second try does not send it again */
  function upload(pid, list, say) {
    var total = list.reduce(function (s, f) { return s + f.file.size; }, 0) || 1, done = 0;
    return list.reduce(function (ch, f, i) {
      return ch.then(function () {
        if (f.meta) { done += f.file.size; return; }
        say("Uploading " + (list.length > 1 ? (i + 1) + " of " + list.length : f.file.name) + " · " + Math.round(done / total * 100) + "%");
        return window.TR.api("POST", "/api/files", { project: pid, name: f.file.name, size: f.file.size }).then(function (m) {
          var parts = []; for (var n = 0; n < m.parts; n++) parts.push(n);
          return parts.reduce(function (c2, n) {
            return c2.then(function () { var b = f.file.slice(n * m.part, (n + 1) * m.part); return send("PUT", "/api/files/" + m.id + "/" + n, b).then(function () { done += b.size; say("Uploading " + (list.length > 1 ? (i + 1) + " of " + list.length : f.file.name) + " · " + Math.round(done / total * 100) + "%"); }); });
          }, Promise.resolve()).then(function () { f.meta = { id: m.id, name: m.name, size: m.size, by: S.me.id || "", byName: S.me.name || "", at: today() }; });
        }).catch(function (err) { throw new Error(f.file.name + ": " + (err.message || "the upload failed")); });
      });
    }, Promise.resolve());
  }
  function good(files) {
    var out = [], big = [];
    Array.prototype.forEach.call(files, function (f) { if (f.size > MAXF) big.push(f.name); else if (!f.size) A.toast(f.name + " is empty."); else out.push({ file: f }); });
    if (big.length) A.toast(big.join(", ") + (big.length > 1 ? " are" : " is") + " larger than 25 MB. Keep it on SharePoint and paste the link in the RFI.");
    return out;
  }
  function say(o, k) { return function (t) { o[k] = t; var p = $("[data-rfiprog]"); if (p) p.textContent = t; else draw(); }; }
  function busy() { return !!UI.rup || !!(UI.re && UI.re.busy); }
  window.addEventListener("beforeunload", function (ev) { if (busy()) { ev.preventDefault(); ev.returnValue = ""; } });
  function download(id, name) {
    A.toast("Preparing " + name + "…");
    return window.TR.api("GET", "/api/files/" + id).then(function (m) {
      var parts = [], ch = Promise.resolve();
      for (var i = 0; i < m.parts; i++) (function (n) { ch = ch.then(function () { return send("GET", "/api/files/" + id + "/" + n).then(function (r) { return r.blob(); }).then(function (b) { parts.push(b); if (m.parts > 2) A.toast("Downloading " + name + " · " + Math.round((n + 1) / m.parts * 100) + "%"); }); }); })(i);
      return ch.then(function () {
        var a = document.createElement("a"), u = URL.createObjectURL(new Blob(parts, { type: "application/octet-stream" })); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 60000);
        A.toast(name + " downloaded.");
      });
    }).catch(function (e) { A.toast("Not downloaded: " + e.message); });
  }

  /* ---------- saving ---------- */
  function save(pid, mut, msg, back) {
    var doc = { items: X.clone(itemsOf(pid)), last: (S.rfis[pid] || {}).last || 0 };
    if (mut(doc.items) === false) { A.toast("This RFI was deleted by someone else."); return; }
    doc.updatedBy = S.me.id || ""; doc.updatedAt = new Date().toISOString();
    A.write(function () { return S.db.doc("rfis/" + pid).set(doc).catch(function (err) { if (back) { back(); draw(); } throw err; }); }, msg);
  }
  function change(pid, id, fn, msg, back) { save(pid, function (a) { var r = a.filter(function (x) { return x.id === id; })[0]; if (!r) return false; fn(r); }, msg, back); }
  function attach(r, list, kind) { r.files = (r.files || []).concat(list.map(function (f) { return Object.assign({ kind: kind }, f.meta); })); }

  var act = X.actions, BLANK = { dir: "out", no: "", subject: "", question: "", party: "", ref: "", dept: "", resp: "", priority: "Normal", link: "" };
  act["rfi-new"] = function (d) {
    var pid = d.pid || flt().p || "", s = S.roster[S.me.id] || {}, p = S.projects[pid];
    UI.re = { kind: "edit", isNew: true, pid: pid, fixed: d.pid || "", id: A.newId(), base: {}, files: [], draft: Object.assign({}, BLANK, { pid: pid, date: today(), due: plus(today(), 7), dept: p && (p.depts || []).indexOf(s.team) >= 0 ? s.team : "" }) }; UI.rimp = null; show();
  };
  act["rfi-open"] = function (d) { if (busy()) return; UI.ro = { pid: d.pid, id: d.id }; UI.re = null; show(); };
  act["rfi-shut"] = function () { UI.ro = null; if (!busy()) UI.re = null; };
  act["rfi-cancel"] = function () { UI.re = null; };
  act["rfi-all"] = function () { flt().all = true; };
  act["rfi-edit"] = function () { var o = UI.ro, r = X.clone(find(o.pid, o.id)); UI.re = { kind: "edit", pid: o.pid, fixed: o.pid, id: o.id, base: r, files: [], draft: Object.assign({}, BLANK, r) }; show(); };
  act["rfi-ans"] = function () {
    var o = UI.ro, r = X.clone(find(o.pid, o.id));
    UI.re = { kind: "answer", pid: o.pid, id: o.id, base: r, files: [], draft: { answer: r.answer || "", answeredBy: r.answeredBy || (r.dir === "in" ? S.me.name || "" : r.party || ""), answerDate: r.answerDate || today(), cost: r.cost || "", time: r.time || "", status: r.status === "Closed" ? "Closed" : "Answered" } };
    show("#rfi-form");
  };
  act["rfi-unpick"] = function (d) { collect(); UI.re.files.splice(+d.i, 1); };
  function sendThen(e, fin) {
    e.busy = "Saving…"; draw();
    upload(e.pid, e.files, say(e, "busy")).then(function () { e.busy = ""; UI.re = null; fin(function () { UI.re = e; }); }, function (err) { e.busy = ""; A.toast("Not saved. " + err.message); }).then(function () { draw(); });
  }
  act["rfi-save"] = function () {
    collect(); var e = UI.re, v = e.draft; if (e.busy) return;
    if (e.isNew && !e.fixed) e.pid = v.pid;
    if (!S.projects[e.pid]) { A.toast("Choose the project."); return; }
    if (!v.subject) { A.toast("Write the subject of the RFI."); return; }
    if (v.link && !/^https?:\/\//i.test(v.link)) { A.toast("The link must start with https://"); return; }
    if (v.date && v.due && v.due < v.date) { A.toast("The answer date is before the RFI date."); return; }
    if (v.no && itemsOf(e.pid).some(function (r) { return r.id !== e.id && String(r.no).toLowerCase() === v.no.toLowerCase(); })) { A.toast("RFI " + v.no + " already exists on this project."); return; }
    var keys = Object.keys(BLANK).concat(["date", "due"]);
    sendThen(e, function (back) {
      if (e.isNew) {
        var r = { id: e.id, status: "Open", by: S.me.id || "", byName: S.me.name || "", files: [] }; keys.forEach(function (k) { r[k] = v[k] || ""; }); attach(r, e.files, "question");
        UI.ro = { pid: e.pid, id: e.id }; save(e.pid, function (a) { a.push(r); }, "RFI saved.", back);
      } else change(e.pid, e.id, function (r) { keys.forEach(function (k) { if ((v[k] || "") !== (e.base[k] || "")) r[k] = v[k] || ""; }); }, "RFI saved.", back); /* a number left empty gets the next automatic one */
    });
  };
  act["rfi-asave"] = function () {
    collect(); var e = UI.re, v = e.draft; if (e.busy) return;
    if (!v.answer && !e.files.length && !(find(e.pid, e.id).files || []).some(function (f) { return f.kind === "answer"; })) { A.toast("Write the answer or upload it as a file."); return; }
    if (!v.answerDate) { A.toast("Enter the date of the answer."); return; }
    sendThen(e, function (back) { change(e.pid, e.id, function (r) { ["answer", "answeredBy", "answerDate", "cost", "time", "status"].forEach(function (k) { r[k] = v[k] || ""; }); attach(r, e.files, "answer"); }, "Answer saved.", back); });
  };
  act["rfi-st"] = function (d) { var o = UI.ro; change(o.pid, o.id, function (r) { r.status = d.st; }, d.st === "Closed" ? "RFI closed." : "RFI reopened."); };
  act["rfi-del"] = function () { var o = UI.ro; UI.ro = null; save(o.pid, function (a) { for (var i = 0; i < a.length; i++) if (a[i].id === o.id) { a.splice(i, 1); return; } }, "RFI deleted."); };
  act["rfi-get"] = function (d) { download(d.id, d.name); };
  act["rfi-frem"] = function (d) { var o = UI.ro; change(o.pid, o.id, function (r) { r.files = (r.files || []).filter(function (f) { return f.id !== d.id; }); }, "File removed."); };

  document.addEventListener("change", function (ev) {
    var t = ev.target, d = t.dataset || {};
    if (d.rfipick) { var got = good(t.files); collect(); UI.re.files = UI.re.files.concat(got).slice(0, 20); draw(); return; }
    if (d.rfiup) {
      var list = good(t.files), o = UI.ro; if (!list.length) return;
      var u = UI.rup = { id: o.id, kind: d.rfiup, text: "Uploading…" }; draw();
      upload(o.pid, list, say(u, "text")).then(function () { UI.rup = null; change(o.pid, o.id, function (r) {
          attach(r, list, d.rfiup);
          if (d.rfiup === "answer" && r.status === "Open") { r.status = "Answered"; r.answerDate = r.answerDate || today(); } /* the reply itself is the file */
        }, many(list.length, "file") + " uploaded."); }, function (err) { UI.rup = null; A.toast("Not uploaded. " + err.message); }).then(function () { draw(); });
      return;
    }
    if (d.rfq && d.rfq !== "q") { flt()[d.rfq] = t.value; flt().all = false; draw(); return; }
    if (t.closest && t.closest("#rfi-form")) { collect(); if (t.id === "mf-pid") { UI.re.pid = t.value; draw(); } }
  });
  var qT;
  document.addEventListener("input", function (ev) {
    var t = ev.target;
    if (t.id === "rfi-q") { clearTimeout(qT); qT = setTimeout(function () { var f = flt(); if (f.q === t.value) return; f.q = t.value; f.all = false; A.renderKeep("#rfi-q"); }, 300); return; }
    if (t.closest && t.closest("#rfi-form")) collect();
  });

  /* ---------- Excel in and out: the same columns both ways ---------- */
  var HEADS = ["RFI No", "Direction", "Subject", "Question", "Department", "To / from", "Drawing or submittal", "Priority", "Date", "Answer needed by", "Responsible", "Status", "Answer", "Answered by", "Answer date", "Cost impact", "Time impact (days)", "Link", "Files"];
  /* text that Excel would run as a formula is kept as text */
  function safe(v) { v = String(v == null ? "" : v); return /^[=+@\t]/.test(v) || /^-[^\d.]/.test(v) ? "'" + v : v; }
  act["rfi-csv"] = function (d) {
    var f = flt(), p = S.projects[d.pid || f.p], rows = rowsFor(d.pid).filter(function (x) { return match(x, f, d.pid); }).sort(order), all = !d.pid;
    X.csv("rfi-log" + (p ? "-" + String(p.code || p.name).replace(/[^\w-]+/g, "-") : "") + "-" + today() + ".csv", (all ? ["Project"] : []).concat(HEADS), rows.map(function (x) {
      var r = x.r; return (all ? [x.p.code || x.p.name] : []).concat([r.no, r.dir === "in" ? "Received" : "Sent", r.subject, r.question, r.dept, r.party, r.ref, r.priority, r.date, r.due, (S.roster[r.resp] || {}).name, late(r) ? "Open (overdue)" : r.status, r.answer, r.answeredBy, r.answerDate, r.cost, r.time, r.link, (r.files || []).map(function (a) { return a.name; }).join("; ")]).map(safe);
    }));
  };
  act["rfi-tpl"] = function () {
    X.csv("rfi-log-template.csv", HEADS.slice(0, -1), [["", "Sent", "Beam clashes with duct at grid C4", "Please confirm the beam level at grid C4, level 2.", "Structural", "Consultant name", "S-201", "Normal", "2027-01-10", "2027-01-17", "", "Open", "", "", "", "", "", ""],
      ["CON-RFI-015", "Received", "Door schedule revision", "Which revision applies to the ground floor?", "Architecture", "Contractor name", "A-101", "Urgent", "2027-01-12", "2027-01-15", "", "Closed", "Revision 02 applies.", "Engineer name", "2027-01-14", "No", "", ""]]);
  };
  function importBox(pid) {
    return '<div class="rfi-panel" id="rfi-imp">' + '<h3>Upload an RFI log</h3><p class="hint0">Excel (.xlsx) or CSV, one row per RFI. It needs a Subject or Question column; the others are read when they are there. A number that is already on the project is updated, other rows are added.</p><div class="addrow">'
      + (pid ? "" : '<select id="rfi-imp-p" aria-label="Project">' + opt("", "Choose the project", flt().p) + A.projects().map(function (p) { return opt(p.id, label(p), flt().p); }).join("") + '</select>')
      + '<input type="file" id="rfi-imp-f" accept=".xlsx,.xlsm,.csv" aria-label="RFI log file">' + btn("Upload", "rfi-impgo", { pid: pid || "" }, "pri") + " " + btn("Download the template", "rfi-tpl", {}, "") + " " + btn("Cancel", "rfi-impx", {}, "") + '</div></div>';
  }
  act["rfi-imp"] = function (d) { UI.rimp = UI.rimp && UI.rimp.pid === d.pid ? null : { pid: d.pid }; UI.re = UI.ro = null; show("#rfi-imp"); };
  act["rfi-impx"] = function () { UI.rimp = null; };
  function readLog(rows) {
    var c = null, at = -1;
    for (var i = 0; i < Math.min(rows.length, 40) && at < 0; i++) {
      c = {}; var put = function (k, j) { if (c[k] == null) { c[k] = j; return true; } return false; };
      (rows[i] || []).forEach(function (v, j) {
        var x = String(v == null ? "" : v).replace(/\s+/g, " ").trim().toLowerCase(); if (!x) return;
        if (/due|needed|required|(answer|reply|response) by/.test(x)) put("due", j);
        else if (/(answered|replied|responded) by/.test(x)) put("answeredBy", j);
        else if (/(answer|response|reply|replied|return|clos).*date|date.*(answer|response|repl|return|clos)/.test(x)) put("answerDate", j);
        else if (/cost/.test(x)) put("cost", j);
        else if (/time|delay|schedule impact/.test(x)) put("time", j);
        else if (/link|url|path/.test(x)) put("link", j);
        else if (/^files?$|attachment/.test(x)) return;
        else if (/subject|title/.test(x)) put("subject", j);
        else if (/question|query|description|details/.test(x)) put("question", j);
        else if (/answer|response|reply/.test(x)) put("answer", j);
        else if (/status|state/.test(x)) put("status", j);
        else if (/priority|urgen/.test(x)) put("priority", j);
        else if (/discipline|department|dept|trade/.test(x)) put("dept", j);
        else if (/responsible|assigned|action by|owner/.test(x)) put("resp", j);
        else if (/direction|sent ?\/ ?received|in ?\/ ?out/.test(x)) put("dir", j);
        else if (/date|raised on|sent on/.test(x)) put("date", j);
        else if (/^to\b|^from\b|(sent|issued|addressed) to|raised by|company|party/.test(x)) put("party", j);
        else if (/drawing|document|submittal|spec/.test(x)) put("ref", j);
        else if (/^rfi$|^rfi ?(no|num|ref|#|id|code)|^(no|number|ref|reference|#|id|s\/?n)\b/.test(x)) { if (!put("no", j)) put("ref", j); }
      });
      if ((c.subject != null || c.question != null) && Object.keys(c).length > 1) at = i;
    }
    if (at < 0) return null;
    return rows.slice(at + 1).map(function (r) {
      var g = function (k, n) { return c[k] == null ? "" : String((r || [])[c[k]] == null ? "" : r[c[k]]).trim().slice(0, n || 160); };
      var o = { no: g("no", 60), subject: g("subject", 200).replace(/\s+/g, " ") || g("question", 120).replace(/\s+/g, " "), question: g("question", 6000), dept: A.xDept(g("dept")), party: g("party"), ref: g("ref", 300), priority: /urg|high|crit/i.test(g("priority")) ? "Urgent" : "", date: A.xDate(g("date")), due: A.xDate(g("due")),
        answer: g("answer", 6000), answeredBy: g("answeredBy"), answerDate: A.xDate(g("answerDate")), cost: /^(y|true)/i.test(g("cost")) ? "Yes" : /^(n|false)/i.test(g("cost")) ? "No" : "", time: +g("time") > 0 ? String(+g("time")) : "", link: /^https?:\/\//i.test(g("link", 600)) ? g("link", 600) : "" };
      var who = g("resp").toLowerCase(), s = who && X.inpost().filter(function (p) { return p.name.toLowerCase() === who || A.shortName(p).toLowerCase() === who; })[0]; o.resp = s ? s.id : "";
      var st = g("status"); o.status = /clos|done/i.test(st) ? "Closed" : /not answered|unanswered|open|pend|wait/i.test(st) ? "Open" : /answ|repl|respon/i.test(st) || o.answer || o.answerDate ? "Answered" : "Open"; o.hasStatus = !!st || !!o.answer || !!o.answerDate;
      var dir = g("dir"); o.dir = /^(rec|in\b|incoming)/i.test(dir) ? "in" : dir ? "out" : ""; return o;
    }).filter(function (o) { return o.subject; });
  }
  act["rfi-impgo"] = function (d) {
    var f = ($("#rfi-imp-f").files || [])[0], pid = d.pid || $("#rfi-imp-p").value, p = S.projects[pid];
    if (!p) { A.toast("Choose the project."); return; } if (!f) { A.toast("Choose the Excel or CSV file first."); return; }
    if (/\.xls$/i.test(f.name)) { A.toast("This is an old Excel 97-2003 file (.xls). In Excel choose File → Save As → Excel Workbook (.xlsx), then upload that file."); return; }
    window.PAYX.readSheets(f).then(function (sheets) {
      var list = null; sheets.some(function (rows) { list = readLog(rows); return list && list.length; });
      if (!list || !list.length) { A.toast("No RFIs found. The sheet needs a header row with “Subject” or “Question”. Download the template to see the layout."); return; }
      if (list.length + itemsOf(pid).length > 3000) { A.toast("A project holds up to 3,000 RFIs."); return; }
      var add = 0, upd = 0; UI.rimp = null;
      save(pid, function (a) {
        list.forEach(function (o) {
          var has = o.hasStatus; delete o.hasStatus;
          var r = a.filter(function (x) { return o.no ? String(x.no).toLowerCase() === o.no.toLowerCase() : x.subject === o.subject && (x.date || "") === o.date; })[0];
          if (r) { upd++; Object.keys(o).forEach(function (k) { if (o[k] && (k !== "status" || has)) r[k] = o[k]; }); return; }
          add++; a.push(Object.assign({}, o, { id: A.newId() + add, dir: o.dir || "out", priority: o.priority || "Normal", by: S.me.id || "", byName: S.me.name || "", files: [] }));
        });
      }, "");
      A.toast(add + " added, " + upd + " updated on " + (p.code || p.name) + "."); draw();
    }, function (err) { A.toast("The file could not be read (" + (err && err.message || "unknown error") + "). Save it as .xlsx or .csv and try again."); });
  };

  /* ---------- alarms: for the person responsible, whoever raised it, the department's leader, the project manager and management ---------- */
  function alarms(sid) {
    var me = S.roster[sid], out = []; if (!me) return out;
    var mine = rowsFor("").filter(function (x) { return x.p.status !== "closed" && (me.role === "management" || x.r.resp === sid || x.r.by === sid || x.p.pm === sid || (me.role === "leader" && x.r.dept === me.team)); });
    var od = mine.filter(function (x) { return late(x.r); }), ready = mine.filter(function (x) { return x.r.status === "Answered" && x.r.by === sid; }), no = function (x) { return x.r.no; };
    if (od.length) out.push({ sev: "bad", cat: "RFIs", text: many(od.length, "RFI is", "RFIs are") + " past the answer date", tab: "rfis", names: od.map(no) });
    if (ready.length) out.push({ sev: "info", cat: "RFIs", text: many(ready.length, "RFI you raised was", "RFIs you raised were") + " answered: check and close", tab: "rfis", names: ready.map(no) });
    return out;
  }
  window.RFIX = { tab: register, alarms: alarms, open: function (pid) { return itemsOf(pid).filter(function (r) { return r.status === "Open"; }).length; } };
})();
