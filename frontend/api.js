/* Sign-in, the data link to the server, and user management.
   app.js talks to `window.claude.use("db")` / `use("user")`; this file provides both over the REST API.
   Records are keyed by seat id, so a person's id inside the app is their seat id. */
(function () {
  "use strict";
  var $ = function (s) { return document.querySelector(s); };
  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  var COLS = ["roster", "cards", "links", "claims", "entries", "staged", "projects", "config", "time", "approvals", "objectives", "okpis", "employees", "pay", "attendance", "leave", "leaveapp", "tasks", "finance", "tickets", "appraisals", "delegations", "projlog"];
  var me = null, subs = {}, last = {}, ready, readyP = new Promise(function (r) { ready = r; });
  var U = { list: null, roles: {}, note: "", err: "" };

  function api(method, path, body) {
    return fetch(path, { method: method, credentials: "same-origin", headers: { "Content-Type": "application/json", "X-Requested-With": "traker" }, body: body === undefined ? undefined : JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) { var e = new Error(j.detail || "Request failed"); e.status = r.status; throw e; } return j; }); });
  }

  /* ---------- data ---------- */
  function dispatch(data) {
    var links = {};
    Object.keys(data.roster || {}).forEach(function (id) { if (!data.roster[id].vacant) links[id] = { seat: id }; });
    data.links = links; data.claims = {}; data.staged = {};
    COLS.forEach(function (c) {
      var docs = data[c] || {}, sig = JSON.stringify(docs);
      if (last[c] === sig) return;
      last[c] = sig;
      (subs[c] || []).forEach(function (fn) {
        fn({ docs: Object.keys(docs).map(function (k) { return { id: k, data: function () { return docs[k]; } }; }), metadata: { fromCache: false } });
      });
    });
  }
  var loading = null;
  function refresh() {
    if (loading) return loading;
    loading = api("GET", "/api/state").then(function (s) { dispatch(s.data); }, function (e) { if (e.status === 401) location.reload(); }).then(function () { loading = null; });
    return loading;
  }
  var db = {
    collection: function (name) {
      return { onSnapshot: function (fn) { (subs[name] = subs[name] || []).push(fn); delete last[name]; refresh(); return function () { }; } };
    },
    doc: function (path) {
      var a = path.split("/"), url = "/api/doc/" + encodeURIComponent(a[0]) + "/" + encodeURIComponent(a[1]);
      function done(p) { return p.then(function () { loading = null; return refresh(); }, function (e) { throw { code: e.status === 403 || e.status === 400 || e.status === 404 ? "invalid_argument" : "unavailable", message: e.message }; }); }
      return { set: function (d) { return done(api("PUT", url, d)); }, delete: function () { return done(api("DELETE", url)); } };
    }
  };
  var user = {
    me: function () {
      return Promise.resolve({
        id: me.seat || null, uid: me.uid, email: me.email, name: me.name, role: me.role, roleName: me.roleName,
        isOwner: me.role === "admin",
        canEdit: ["admin", "executive", "pm", "team_leader"].indexOf(me.role) >= 0,
        canProj: ["admin", "executive", "pm", "doc_control"].indexOf(me.role) >= 0,
        canUsers: ["admin", "hr"].indexOf(me.role) >= 0
      });
    },
    can: function () { return Promise.resolve(null); },
    profiles: function (ids) { var o = {}; ids.forEach(function (i) { o[i] = { name: "" }; }); return Promise.resolve(o); },
    search: function () { return Promise.resolve([]); }
  };
  window.claude = { use: function (name) { return readyP.then(function () { return name === "db" ? db : name === "user" ? user : null; }); } };

  /* ---------- sign-in ---------- */
  function showGate(html) { $("#gate").innerHTML = html; $("#gate").hidden = false; $("#shell").hidden = true; }
  function loginForm(msg) {
    showGate('<form class="sheet gatebox" id="login-form"><div class="gatehead"><span class="logo" aria-hidden="true">WV</span><div><b>Welcome to WIDEVUES</b><span>Sign in to see your KPIs, timesheet and projects</span></div></div><div class="pad">' + (msg ? '<div class="note bad" style="margin:0 0 12px">' + esc(msg) + '</div>' : '')
      + '<label class="f"><span class="lbl">Email</span><input type="email" id="li-email" autocomplete="username" required></label>'
      + '<label class="f" style="margin-top:10px"><span class="lbl">Password</span><input type="password" id="li-pw" autocomplete="current-password" required></label>'
      + '<button class="btn pri" style="margin-top:14px;width:100%">Sign in</button><button type="button" class="btn" id="li-forgot" style="margin-top:8px;width:100%">Forgot password?</button><p class="gatehint">Accounts are created by HR or an administrator.</p></div></form>');
  }
  /* forgot password: ask for the email, the server mails a one-time link valid for 30 minutes */
  function forgotForm(msg, good) {
    showGate('<form class="sheet gatebox" id="fg-form"><h2>Reset your password</h2><div class="pad">' + (msg ? '<div class="note ' + (good ? "good" : "bad") + '" style="margin:0 0 12px">' + esc(msg) + '</div>' : '')
      + (good ? '' : '<p style="margin-top:0">Enter the email you sign in with. We will email you a link to choose a new password.</p><label class="f"><span class="lbl">Email</span><input type="email" id="fg-email" autocomplete="username" required></label><button class="btn pri" style="margin-top:14px;width:100%">Email me a reset link</button>')
      + '<button type="button" class="btn" id="fg-back" style="margin-top:8px;width:100%">Back to sign in</button></div></form>');
  }
  function resetForm(msg) {
    showGate('<form class="sheet gatebox" id="rs-form"><h2>Choose a new password</h2><div class="pad">' + (msg ? '<div class="note bad" style="margin:0 0 12px">' + esc(msg) + '</div>' : '')
      + '<label class="f"><span class="lbl">New password (at least 10 characters)</span><input type="password" id="rs-new" autocomplete="new-password" minlength="10" required></label>'
      + '<label class="f" style="margin-top:10px"><span class="lbl">Type it again</span><input type="password" id="rs-new2" autocomplete="new-password" minlength="10" required></label>'
      + '<button class="btn pri" style="margin-top:14px;width:100%">Save and sign in</button><button type="button" class="btn" id="fg-back" style="margin-top:8px;width:100%">Back to sign in</button></div></form>');
  }
  var resetTok = (location.search.match(/[?&]reset=([^&]+)/) || [])[1] || "";
  if (resetTok) history.replaceState(null, "", location.pathname + location.hash);
  function passwordForm(msg, forced) {
    showGate('<form class="sheet gatebox" id="pw-form"><h2>' + (forced ? "Set your own password" : "Change password") + '</h2><div class="pad">' + (msg ? '<div class="note bad" style="margin:0 0 12px">' + esc(msg) + '</div>' : '')
      + (forced ? '<p style="margin-top:0">You signed in with a temporary password. Choose your own before you continue.</p>' : '')
      + '<label class="f"><span class="lbl">Current password</span><input type="password" id="pw-cur" autocomplete="current-password" required></label>'
      + '<label class="f" style="margin-top:10px"><span class="lbl">New password (at least 10 characters)</span><input type="password" id="pw-new" autocomplete="new-password" minlength="10" required></label>'
      + '<button class="btn pri" style="margin-top:14px;width:100%">Save password</button>' + (forced ? '' : '<button type="button" class="btn" id="pw-cancel" style="margin-top:8px;width:100%">Cancel</button>') + '</div></form>');
  }
  function enter(m) {
    me = m;
    if (me.mustChange) { passwordForm("", true); return; }
    $("#gate").hidden = true; $("#shell").hidden = false;
    ready();
    setInterval(function () { if (!document.hidden) refresh(); }, 20000);
  }
  document.addEventListener("submit", function (ev) {
    if (ev.target.id === "login-form") {
      ev.preventDefault();
      api("POST", "/api/login", { email: $("#li-email").value, password: $("#li-pw").value }).then(enter, function (e) { loginForm(e.message); });
    } else if (ev.target.id === "fg-form") {
      ev.preventDefault();
      var em = $("#fg-email").value.trim();
      api("POST", "/api/forgot", { email: em }).then(function () {
        forgotForm("If " + em + " has an active account, a reset link is on its way. It works once, for 30 minutes. Check the junk folder too.", true);
      }, function (e) { forgotForm(e.message, false); });
    } else if (ev.target.id === "rs-form") {
      ev.preventDefault();
      if ($("#rs-new").value !== $("#rs-new2").value) { resetForm("The two passwords do not match."); return; }
      api("POST", "/api/reset", { token: decodeURIComponent(resetTok), "new": $("#rs-new").value }).then(function (m) { resetTok = ""; enter(m); }, function (e) { resetForm(e.message); });
    } else if (ev.target.id === "pw-form") {
      ev.preventDefault();
      var forced = me.mustChange;
      api("POST", "/api/password", { current: $("#pw-cur").value, "new": $("#pw-new").value }).then(function (m) {
        if (forced) enter(m); else { me = m; $("#gate").hidden = true; $("#shell").hidden = false; }
      }, function (e) { passwordForm(e.message, forced); });
    } else if (ev.target.id === "nu-form") {
      ev.preventDefault();
      api("POST", "/api/users", { name: $("#nu-name").value, email: $("#nu-email").value, role: $("#nu-role").value, seat: $("#nu-seat").value }).then(function (r) {
        U.note = "Account created for " + r.user.email + ". Temporary password: " + r.tempPassword + " — give it to them directly; it is shown only once."; U.err = ""; loadUsers();
      }, function (e) { U.err = e.message; U.note = ""; rerender(); });
    }
  });

  /* ---------- users ---------- */
  function rerender() { if (window.TRrender) window.TRrender(); }
  function loadUsers() { return api("GET", "/api/users").then(function (r) { U.list = r.users; U.roles = r.roles; U.mail = !!r.mail; rerender(); }, function (e) { U.err = e.message; U.list = []; rerender(); }); }
  function patchUser(id, body, okNote) {
    api("PATCH", "/api/users/" + id, body).then(function (r) {
      U.err = ""; U.note = r.tempPassword ? "New temporary password for " + r.user.email + ": " + r.tempPassword + " — shown only once." : (okNote || ""); loadUsers();
    }, function (e) { U.err = e.message; U.note = ""; loadUsers(); });
  }
  function seatOptions(cur, takenBy) {
    var S = window.TRstate, seats = Object.keys(S.roster).map(function (k) { return S.roster[k]; }).filter(function (s) { return !s.vacant; }).sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    return '<option value="">No job card</option>' + seats.filter(function (s) { return s.id === cur || !takenBy[s.id]; }).map(function (s) { return '<option value="' + esc(s.id) + '"' + (s.id === cur ? " selected" : "") + '>' + esc(s.name) + ' — ' + esc(s.title) + '</option>'; }).join("");
  }
  function roleOptions(cur) { return Object.keys(U.roles).filter(function (r) { return me.role === "admin" || r !== "admin" || cur === "admin"; }).map(function (r) { return '<option value="' + r + '"' + (r === cur ? " selected" : "") + '>' + esc(U.roles[r]) + '</option>'; }).join(""); }
  function usersHtml() {
    if (!U.list) { loadUsers(); return '<section class="sheet"><div class="empty">Loading users…</div></section>'; }
    var taken = {}; U.list.forEach(function (u) { if (u.seat && u.active) taken[u.seat] = u.id; });
    var h = '';
    if (U.err) h += '<div class="note bad">' + esc(U.err) + '</div>';
    if (U.note) h += '<div class="note good" style="user-select:all">' + esc(U.note) + '</div>';
    h += '<section class="sheet"><h2>Roles</h2><div class="pad"><ul class="plain">'
      + '<li><b>Engineer</b> — own job card, KPI results, timesheets, overtime requests and assigned projects.</li>'
      + '<li><b>Team Leader</b> — also fills KPIs and approves timesheets and overtime for the people who report to them.</li>'
      + '<li><b>Project Manager</b> — as Team Leader for their reporting line, and creates and edits projects.</li>'
      + '<li><b>Document Control</b> — as Engineer, and edits projects: deliverables, review codes (C codes) and BIM issues.</li>'
      + '<li><b>Executive Management</b> — sees every team, fills or corrects any card, approves any timesheet, edits projects, objectives and rules.</li>'
      + '<li><b>HR</b> — manages user accounts and the seat list, and can read all KPI results and hours.</li>'
      + '<li><b>Accountant</b> — as Engineer, and can read everyone’s hours.</li>'
      + '<li><b>Admin</b> — everything, including granting the Admin role.</li></ul></div></section>';
    h += '<form class="sheet" id="nu-form"><h2>Create account</h2><div class="form"><label class="f"><span class="lbl">Full name</span><input type="text" id="nu-name" maxlength="200" required></label><label class="f"><span class="lbl">Email</span><input type="email" id="nu-email" required></label>'
      + '<label class="f"><span class="lbl">Role</span><select id="nu-role">' + roleOptions("engineer") + '</select></label><label class="f"><span class="lbl">Job card (seat)</span><select id="nu-seat">' + seatOptions("", taken) + '</select></label>'
      + '<div class="full"><button class="btn pri">Create account</button> <span style="color:var(--muted);font-size:13px">A random temporary password is generated; the person must change it at first sign-in.</span></div></div></form>';
    h += '<section class="sheet"><h2>Accounts · ' + U.list.length + '</h2>' + (U.mail ? '' : '<p class="pad hint0">“Forgot password?” emails are off until the mail settings (MAIL_FROM plus RESEND_API_KEY or SMTP_HOST) are added on the server. Until then, use Reset password and pass the temporary password on directly.</p>') + '<div class="scroll"><table class="acct"><thead><tr><th>Name</th><th>Role</th><th>Job card</th><th>Status</th><th>Actions</th></tr></thead><tbody>' + U.list.map(function (u) {
      var locked = me.role !== "admin" && u.role === "admin", self = u.id === me.id;
      return '<tr class="' + (u.active ? "" : "vac") + '"><td><b>' + esc(u.name) + '</b><span class="t2">' + esc(u.email) + '</span></td>'
        + '<td><select data-urole="' + u.id + '" aria-label="Role"' + (locked || self ? " disabled" : "") + '>' + roleOptions(u.role) + '</select></td>'
        + '<td><select data-useat="' + u.id + '" aria-label="Job card"' + (locked ? " disabled" : "") + '>' + seatOptions(u.seat, taken) + '</select></td>'
        + '<td>' + (u.active ? (u.mustChange ? '<span class="chip warn">Temporary password</span>' : '<span class="chip good">Active</span>') : '<span class="chip">Inactive</span>') + '<span class="t2">Last sign-in: ' + esc(u.lastLogin ? u.lastLogin.slice(0, 10) : "never") + '</span></td>'
        + '<td class="acts">' + (locked ? "" : '<button class="btn sm" data-ureset="' + u.id + '">Reset password</button> ' + (U.mail && u.active ? '<button class="btn sm" data-umail="' + u.id + '">Email reset link</button> ' : '') + (self ? "" : '<button class="btn sm" data-uactive="' + u.id + '" data-to="' + (u.active ? "0" : "1") + '">' + (u.active ? "Deactivate" : "Reactivate") + '</button>')) + '</td></tr>';
    }).join("") + '</tbody></table></div></section>';
    return h;
  }
  document.addEventListener("change", function (ev) {
    var d = ev.target.dataset || {};
    if (d.urole) patchUser(+d.urole, { role: ev.target.value }, "Role updated.");
    else if (d.useat) patchUser(+d.useat, { seat: ev.target.value }, "Job card link updated.");
  });
  document.addEventListener("click", function (ev) {
    var t = ev.target.closest("button"); if (!t) return; var d = t.dataset;
    if (t.id === "tr-logout") api("POST", "/api/logout", {}).then(function () { location.reload(); });
    else if (t.id === "tr-pw") passwordForm("", false);
    else if (t.id === "li-forgot") forgotForm("", false);
    else if (t.id === "fg-back") { resetTok = ""; loginForm(""); }
    else if (d.umail) patchUser(+d.umail, { emailReset: true }, "Reset link emailed. It works once, for 30 minutes.");
    else if (t.id === "pw-cancel") { $("#gate").hidden = true; $("#shell").hidden = false; }
    else if (d.ureset) { if (d.sure) patchUser(+d.ureset, { resetPassword: true }); else { d.sure = "1"; t.textContent = "Confirm reset"; } }
    else if (d.uactive) patchUser(+d.uactive, { active: d.to === "1" }, d.to === "1" ? "Account reactivated." : "Account deactivated.");
  });

  window.TR = {
    usersHtml: usersHtml,
    whoHtml: function () { return me ? '<span>' + esc(me.name) + ' · ' + esc(me.roleName) + '</span><button class="btn sm" id="tr-pw">Password</button><button class="btn sm" id="tr-logout">Sign out</button>' : ""; }
  };
  if (resetTok) resetForm(""); else api("GET", "/api/me").then(enter, function () { loginForm(""); });
})();
