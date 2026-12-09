/* Payroll privacy and the HR spreadsheet import.
   Salaries and hourly rates are encrypted in the browser with a payroll passphrase before they are saved,
   so the server, the database and administrators only ever hold ciphertext. The key lives in memory only
   and is gone when the tab is closed or reloaded. */
(function () {
  "use strict";
  var A = window.TRapp, S = window.TRstate, X = window.MODX, esc = A.esc;
  var $ = X.$, sheet = X.sheet, btn = X.btn;
  var KEY = null, PAY = {}, RATES = {}, sig = "", busy = false, P = { err: "", report: null };
  var enc8 = new TextEncoder(), dec8 = new TextDecoder();
  function b64(buf) { var s = "", b = new Uint8Array(buf); for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); }
  function ub64(s) { var r = atob(s), b = new Uint8Array(r.length); for (var i = 0; i < r.length; i++) b[i] = r.charCodeAt(i); return b; }
  function derive(pass, salt) {
    return crypto.subtle.importKey("raw", enc8.encode(pass), "PBKDF2", false, ["deriveKey"]).then(function (k) {
      return crypto.subtle.deriveKey({ name: "PBKDF2", salt: ub64(salt), iterations: 310000, hash: "SHA-256" }, k, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    });
  }
  function seal(key, obj) { var iv = crypto.getRandomValues(new Uint8Array(12)); return crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, key, enc8.encode(JSON.stringify(obj))).then(function (ct) { return { iv: b64(iv), ct: b64(ct) }; }); }
  function open(key, box) { return crypto.subtle.decrypt({ name: "AES-GCM", iv: ub64(box.iv) }, key, ub64(box.ct)).then(function (pt) { return JSON.parse(dec8.decode(pt)); }); }
  function allowed() { return X.is("hr", "accountant", "executive"); }
  function isOpen() { return !!KEY; }
  function keyDoc() { return S.config.paykey || null; }
  function refresh() {
    if (!KEY || busy) return;
    var now = JSON.stringify([S.pay, (S.config.finance || {}).ratesEnc || null]); if (now === sig) return;
    busy = true;
    var pay = {}, jobs = Object.keys(S.pay).map(function (id) { var d = S.pay[id]; return d && d.ct ? open(KEY, d).then(function (v) { pay[id] = v; }, function () { }) : null; });
    var re = (S.config.finance || {}).ratesEnc, rates = {};
    if (re && re.ct) jobs.push(open(KEY, re).then(function (v) { rates = v; }, function () { }));
    Promise.all(jobs).then(function () { PAY = pay; RATES = rates; sig = now; busy = false; window.TRrender(); });
  }
  function gate(title) {
    if (!allowed()) return sheet(esc(title), '<div class="empty">Salaries and hourly rates are encrypted. Only HR, the Accountant and Executive Management can open them, with the payroll passphrase.</div>');
    var has = !!keyDoc();
    return sheet(esc(title) + " · locked", '<form id="pay-unlock" class="form">' + (P.err ? '<div class="note bad full" style="margin:0">' + esc(P.err) + '</div>' : '')
      + '<p class="full" style="margin:0">' + (has ? "Enter the payroll passphrase to see salaries, rates and cost figures. It is asked again each time you open the app." : "No payroll passphrase has been set yet. Choose one now. Salaries and rates are encrypted with it before they are saved, so nobody without it can read them — including administrators and anyone with access to the database. <b>If it is lost, the pay data cannot be recovered</b> and must be imported again.") + '</p>'
      + '<label class="f"><span class="lbl">Payroll passphrase' + (has ? "" : " (at least 12 characters)") + '</span><input type="password" id="pp-1" autocomplete="off" required minlength="' + (has ? 1 : 12) + '"></label>'
      + (has ? "" : '<label class="f"><span class="lbl">Repeat it</span><input type="password" id="pp-2" autocomplete="off" required></label>')
      + '<div class="full"><button class="btn pri">' + (has ? "Unlock" : "Set passphrase") + '</button></div></form>');
  }
  document.addEventListener("submit", function (ev) {
    if (ev.target.id !== "pay-unlock") return;
    ev.preventDefault();
    var pass = $("#pp-1").value, kd = keyDoc();
    if (kd) {
      derive(pass, kd.salt).then(function (k) { return open(k, kd.check).then(function () { KEY = k; P.err = ""; sig = ""; refresh(); window.TRrender(); }); }).catch(function () { P.err = "That passphrase is not correct."; window.TRrender(); });
    } else {
      if (pass.length < 12 || pass !== $("#pp-2").value) { P.err = "Use at least 12 characters and type the same passphrase twice."; window.TRrender(); return; }
      var salt = b64(crypto.getRandomValues(new Uint8Array(16)));
      derive(pass, salt).then(function (k) { return seal(k, { ok: "traker-pay" }).then(function (box) { return S.db.doc("config/paykey").set({ salt: salt, check: box, setAt: new Date().toISOString() }).then(function () { KEY = k; P.err = ""; A.toast("Payroll passphrase set."); window.TRrender(); }); }); })
        .catch(function () { P.err = "Could not save the passphrase. Your role may not allow it."; window.TRrender(); });
    }
  });
  function savePay(seat, v) { return seal(KEY, { salary: +v.salary || 0, hourly: +v.hourly || 0 }).then(function (box) { return S.db.doc("pay/" + seat).set(box); }); }
  function saveRates(rates, otPay, overhead) { return seal(KEY, rates).then(function (box) { return S.db.doc("config/finance").set({ otPay: otPay, overhead: overhead, ratesEnc: box }); }); }

  /* ---------- reading the HR sheet (.xlsx or .csv) without any third-party code ---------- */
  function inflate(bytes) { return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer(); }
  function unzip(buf) {
    var dv = new DataView(buf), u8 = new Uint8Array(buf), e = buf.byteLength - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) return Promise.reject(new Error("not a zip"));
    var n = dv.getUint16(e + 10, true), p = dv.getUint32(e + 16, true), out = {}, jobs = [];
    for (var i = 0; i < n && dv.getUint32(p, true) === 0x02014b50; i++) {
      (function () {
        var method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
        var name = dec8.decode(u8.subarray(p + 46, p + 46 + nl)), start = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true), data = u8.subarray(start, start + csize);
        if (/sharedStrings\.xml$|worksheets\/sheet\d+\.xml$/.test(name)) jobs.push((method === 8 ? inflate(data) : Promise.resolve(data)).then(function (b) { out[name] = dec8.decode(b); }));
        p += 46 + nl + xl + cl;
      })();
    }
    return Promise.all(jobs).then(function () { return out; });
  }
  function xlsxRows(buf, multi) {
    return unzip(buf).then(function (files) {
      var parse = function (t) { return new DOMParser().parseFromString(t, "application/xml"); }, shared = [];
      var ssName = Object.keys(files).filter(function (k) { return /sharedStrings/.test(k); })[0];
      if (ssName) Array.prototype.forEach.call(parse(files[ssName]).getElementsByTagName("si"), function (si) { var s = ""; Array.prototype.forEach.call(si.getElementsByTagName("t"), function (t) { if (t.parentNode.nodeName !== "rPh") s += t.textContent; }); shared.push(s); });
      var all = Object.keys(files).filter(function (k) { return /worksheets\/sheet\d+\.xml$/.test(k); }).sort(function (x, y) { return +x.match(/(\d+)\.xml$/)[1] - +y.match(/(\d+)\.xml$/)[1]; });
      if (!all.length) throw new Error("no sheet");
      var sheets = all.map(function (sh) {
      var rows = [];
      Array.prototype.forEach.call(parse(files[sh]).getElementsByTagName("row"), function (r) {
        var row = [];
        Array.prototype.forEach.call(r.getElementsByTagName("c"), function (c) {
          var ref = (c.getAttribute("r") || "").replace(/\d+/g, ""), col = 0; for (var i = 0; i < ref.length; i++) col = col * 26 + ref.charCodeAt(i) - 64;
          var t = c.getAttribute("t"), v = c.getElementsByTagName("v")[0], val = t === "inlineStr" ? c.textContent : v ? v.textContent : "";
          row[Math.max(0, col - 1)] = t === "s" ? (shared[+val] || "") : val;
        });
        rows.push(row);
      });
      return rows;
      });
      return multi ? sheets : sheets[0];
    });
  }
  function csvRows(text) {
    var rows = [], row = [], cur = "", q = false; text = text.replace(/^﻿/, "");
    for (var i = 0; i < text.length; i++) { var ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true; else if (ch === "," || ch === ";" || ch === "\t") { row.push(cur); cur = ""; } else if (ch === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; } else if (ch !== "\r") cur += ch; }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return rows;
  }
  var HEAD = { cardid: "card", card: "card", jobcard: "card", employeecode: "code", code: "code", employeeid: "code", email: "email", emailaddress: "email", systemrole: "role", role: "role", monthlysalary: "salary", salary: "salary", monthlysalaryegp: "salary", hourlyrate: "hourly", hourly: "hourly", hourlyrateegp: "hourly", phone: "phone", dateofjoining: "join", joined: "join", joindate: "join", contract: "contract", contracttype: "contract" };
  var ROLE = { admin: "admin", executive: "executive", executivemanagement: "executive", projectmanager: "pm", pm: "pm", teamleader: "team_leader", documentcontrol: "doc_control", hr: "hr", accountant: "accountant", engineer: "engineer" };
  function norm(s) { return String(s == null ? "" : s).toLowerCase().replace(/[^a-z0-9]/g, ""); }
  function num(v) { v = String(v == null ? "" : v).replace(/[, ]/g, ""); return v === "" || isNaN(+v) ? null : +v; }
  function dateOf(v) { v = String(v || "").trim(); if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10); if (/^\d+(\.\d+)?$/.test(v) && +v > 20000) { var d = new Date(Date.UTC(1899, 11, 30) + Math.round(+v) * 86400000); return d.toISOString().slice(0, 10); } return ""; }
  function call(method, path, body) { return fetch(path, { method: method, credentials: "same-origin", headers: { "Content-Type": "application/json", "X-Requested-With": "traker" }, body: body ? JSON.stringify(body) : undefined }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.detail || "Request failed"); return j; }); }); }
  function importRows(rows) {
    var hi = -1, map = {};
    for (var i = 0; i < Math.min(rows.length, 15) && hi < 0; i++) { var m = {}; (rows[i] || []).forEach(function (h, c) { var k = HEAD[norm(h)]; if (k && m[k] == null) m[k] = c; }); if (m.card != null || m.code != null) { hi = i; map = m; } }
    if (hi < 0) return Promise.reject(new Error("The sheet needs a header row with a “Card ID” or “Employee code” column."));
    var byCard = {}, byCode = {}; A.seats().forEach(function (s) { if (s.cardId) byCard[norm(s.cardId)] = s; }); Object.keys(S.employees).forEach(function (id) { var c = S.employees[id].code; if (c && S.roster[id]) byCode[norm(c)] = S.roster[id]; });
    var rep = { emp: 0, pay: 0, made: [], linked: 0, skipped: [], payIgnored: 0 }, get = function (r, k) { return map[k] == null ? "" : String(r[map[k]] == null ? "" : r[map[k]]).trim(); };
    return call("GET", "/api/users").then(function (u) {
      var users = {}; u.users.forEach(function (x) { users[x.email.toLowerCase()] = x; });
      var chain = Promise.resolve();
      rows.slice(hi + 1).forEach(function (r, idx) {
        if (!r || !r.some(function (c) { return String(c == null ? "" : c).trim(); })) return;
        var seat = byCard[norm(get(r, "card"))] || byCode[norm(get(r, "code"))], line = hi + idx + 2;
        if (!seat) { rep.skipped.push("Row " + line + ": no job card matches “" + (get(r, "card") || get(r, "code")) + "”"); return; }
        if (seat.vacant) { rep.skipped.push("Row " + line + ": " + seat.title + " is a vacant seat"); return; }
        chain = chain.then(function () {
          var e = X.clone(S.employees[seat.id]), touched = false;
          [["code", get(r, "code")], ["email", get(r, "email")], ["phone", get(r, "phone")], ["join", dateOf(get(r, "join"))], ["contract", get(r, "contract")]].forEach(function (p) { if (p[1] && e[p[0]] !== p[1]) { e[p[0]] = p[1]; touched = true; } });
          if (!touched) return;
          e.dept = seat.team; e.position = seat.title;
          return S.db.doc("employees/" + seat.id).set(e).then(function () { rep.emp++; });
        }).then(function () {
          var sal = num(get(r, "salary")), hr = num(get(r, "hourly")); if (sal == null && hr == null) return;
          if (!KEY) { rep.payIgnored++; return; }
          var old = PAY[seat.id] || {};
          return savePay(seat.id, { salary: sal == null ? old.salary : sal, hourly: hr == null ? old.hourly : hr }).then(function () { rep.pay++; });
        }).then(function () {
          var email = get(r, "email").toLowerCase(); if (!email) return;
          var role = ROLE[norm(get(r, "role"))] || "engineer", ex = users[email];
          if (ex) { if (ex.seat === seat.id) return; return call("PATCH", "/api/users/" + ex.id, { seat: seat.id }).then(function () { rep.linked++; }); }
          return call("POST", "/api/users", { name: seat.name, email: email, role: role, seat: seat.id }).then(function (j) { rep.made.push([seat.name, email, role, j.tempPassword]); });
        }).catch(function (err) { rep.skipped.push("Row " + line + " (" + seat.name + "): " + err.message); });
      });
      return chain.then(function () { return rep; });
    });
  }
  function importBox() {
    var h = '<div class="form"><p class="full" style="margin:0">Upload HR’s sheet (.xlsx or .csv). Each row is matched to a job card by <b>Card ID</b> (for example FO-RC27-016) or <b>Employee code</b>. Columns it reads: Email, System role, Monthly salary, Hourly rate, Employee code, Phone, Date of joining, Contract. A row with an email creates that person’s account and links it to the job card.</p>'
      + '<label class="f"><span class="lbl">HR sheet</span><input type="file" id="hr-file" accept=".xlsx,.csv"></label><div style="align-self:end">' + btn("Import sheet", "hr-import", {}, "pri") + " " + btn("Download template", "hr-template", {}, "") + '</div>'
      + (isOpen() ? "" : '<div class="note warn full" style="margin:0">Payroll is locked, so salary and hourly-rate columns will be ignored. ' + (allowed() ? "Unlock payroll below first to load them." : "Only HR, the Accountant or Executive Management can load them.") + '</div>') + '</div>';
    var r = P.report;
    if (r) {
      h += '<div class="pad" style="border-top:1px solid var(--line)"><div class="note ' + (r.error ? "bad" : "good") + '" style="margin:0">' + (r.error ? esc(r.error) : esc(r.emp + " employee records updated · " + r.pay + " pay records saved (encrypted) · " + r.made.length + " accounts created · " + r.linked + " existing accounts linked" + (r.payIgnored ? " · " + r.payIgnored + " salary rows ignored because payroll is locked" : ""))) + '</div>'
        + (r.skipped && r.skipped.length ? '<ul class="plain" style="margin-top:10px;color:var(--bad)">' + r.skipped.slice(0, 30).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join("") + '</ul>' : "")
        + (r.made && r.made.length ? '<p style="margin:12px 0 6px"><b>Temporary passwords — shown only now.</b> Give each person theirs directly; they must change it at first sign-in. ' + btn("Download as CSV", "hr-pw-csv") + '</p>' + X.tbl(["Name", "Email", "Role", "Temporary password"], r.made.map(function (m) { return [esc(m[0]), esc(m[1]), esc(m[2]), '<span class="mono" style="user-select:all">' + esc(m[3]) + '</span>']; })) : "") + '</div>';
    }
    return sheet("Import from HR sheet", h);
  }
  X.actions["hr-template"] = function () { X.csv("hr-import-template.csv", ["Card ID", "Name", "Position", "Department", "Email", "System role", "Employee code", "Phone", "Date of joining", "Contract", "Monthly salary", "Hourly rate"], X.inpost().map(function (s) { var e = S.employees[s.id] || {}; return [s.cardId, s.name, s.title, s.team, e.email || "", "Engineer", e.code || "", e.phone || "", e.join || "", e.contract || "Full time", "", ""]; })); };
  X.actions["hr-pw-csv"] = function () { if (P.report) X.csv("temporary-passwords.csv", ["Name", "Email", "Role", "Temporary password"], P.report.made); };
  X.actions["hr-import"] = function () {
    var f = $("#hr-file").files[0]; if (!f) { A.toast("Choose the HR sheet first."); return; }
    P.report = { error: "", emp: 0, pay: 0, made: [], linked: 0, skipped: ["Importing…"] };
    var read = /\.csv$/i.test(f.name) ? f.text().then(csvRows) : f.arrayBuffer().then(xlsxRows);
    read.then(importRows).then(function (rep) { P.report = rep; sig = ""; A.toast("Import finished."); window.TRrender(); }, function (e) { P.report = { error: "The sheet could not be imported: " + e.message }; window.TRrender(); });
  };
  window.PAYX = { readSheet: function (f) { return /\.csv$/i.test(f.name) ? f.text().then(csvRows) : f.arrayBuffer().then(function (x) { return xlsxRows(x); }); }, readSheets: function (f) { return /\.csv$/i.test(f.name) ? f.text().then(function (t) { return [csvRows(t)]; }) : f.arrayBuffer().then(function (x) { return xlsxRows(x, true); }); }, isOpen: isOpen, allowed: allowed, gate: gate, refresh: refresh, pay: function (id) { return PAY[id] || null; }, rates: function () { return RATES; }, savePay: savePay, saveRates: saveRates, importBox: importBox, lock: function (v) { return isOpen() ? v : '<span class="chip">Locked</span>'; } };
})();
