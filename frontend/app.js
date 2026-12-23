(function(){
"use strict";
var FIRST="2026-11";
var COLS=["roster","cards","links","claims","entries","staged","projects","config","time","approvals","objectives","okpis","employees","pay","attendance","leave","leaveapp","tasks","finance","tickets","appraisals","delegations","projlog","alloc","rfis"];
/* links (seat = person id), claims and staged are filled by api.js; they exist only for compatibility. */
var $=function(s){return document.querySelector(s)};
function esc(v){return String(v==null?"":v).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
function curPeriod(){var d=new Date(),p=d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0");return p<FIRST?FIRST:p}
function shift(p,n){var y=+p.slice(0,4),m=+p.slice(5)-1+n;y+=Math.floor(m/12);m=((m%12)+12)%12;return y+"-"+String(m+1).padStart(2,"0")}
var MON=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
function plabel(p){return MON[+p.slice(5)-1]+" "+p.slice(0,4)}
function clone(o){return JSON.parse(JSON.stringify(o||{}))}

var S={db:null,user:null,ready:false,me:{id:null,isOwner:false,canEdit:false,name:""},
  roster:{},cards:{},links:{},claims:{},entries:{},staged:{},projects:{},config:{},time:{},approvals:{},objectives:{},okpis:{},employees:{},pay:{},attendance:{},leave:{},leaveapp:{},tasks:{},finance:{},tickets:{},appraisals:{},delegations:{},projlog:{},alloc:{},rfis:{},oedit:null,week:"",psel:null,pedit:null,ptab:"overview",dedit:null,tsel:null,tform:null,otform:null,loaded:{},slow:false,err:"",fresh:0,
  period:curPeriod(),viewAs:null,tab:"",sel:null,filter:"",draft:{},draftKey:"",dirty:false,pending:false,
  names:{},namesKey:"",assign:null,moved:{}};

/* ---------- model ---------- */
function seats(){return Object.keys(S.roster).map(function(k){return S.roster[k]}).sort(function(a,b){return (a.order||0)-(b.order||0)})}
function kpisOf(seat){var c=seat&&S.cards[seat.card];return (c&&c.kpis)||[]}
/* Who reviews a seat: its line manager on the organization chart; while that seat is vacant, the person above it covers
   (as the job-card register says, e.g. Academy Manager vacant: the CEO; Senior IT Engineer vacant: the COO). */
function lineMgr(s){var m=s&&s.manager&&S.roster[s.manager],n=0;while(m&&m.vacant&&m.manager&&n++<10)m=S.roster[m.manager];return m||null}
function reportsOf(id){return seats().filter(function(s){var m=lineMgr(s);return m&&m.id===id&&s.id!==id})}
function descendants(id){var out=[],all=seats();(function walk(pid){all.forEach(function(s){if(s.manager===pid){out.push(s);walk(s.id)}})})(id);return out}
function uidOfSeat(id){for(var u in S.links){if(S.links[u]&&S.links[u].seat===id)return u}return null}
function docOf(id){var u=uidOfSeat(id);return (u&&S.entries[u])||S.staged[id]||null}
function entryOf(id,p){var u=uidOfSeat(id),e=u&&S.entries[u],x=e&&e.periods&&e.periods[p];if(x)return x;var s=S.staged[id];return (s&&s.periods&&s.periods[p])||null}
function statusOf(id,p){var s=S.roster[id];if(!s)return "none";if(s.vacant)return "vacant";var e=entryOf(id,p);return !e?"none":e.status==="final"?"final":"draft"}
var STAT={vacant:["Vacant",""],none:["Not filled",""],draft:["Draft","warn"],final:["Final","good"]};
function statChip(st){var x=STAT[st]||STAT.none;return '<span class="chip '+x[1]+'">'+x[0]+'</span>'}
function isDue(k,p){var m=+p.slice(5),f=String(k.freq||"").toLowerCase();if(f.indexOf("quarter")>=0)return m%3===0;if(f.indexOf("semi")>=0)return m%6===0;if(f.indexOf("annual")>=0||f.indexOf("year")>=0)return m===12;return true}
function nextDue(k,p){var q=p;for(var i=0;i<12;i++){if(isDue(k,q))return q;q=shift(q,1)}return p}
/* Job cards carry starter weights for Jan–Mar 2027 and full weights from April. */
function wOf(k,p){var w=p<"2027-04"?k.w0:k.w;return w==null?1:+w}
/* Scoring rule printed on the job cards: result ÷ target, capped at 120%; lower-is-better is target ÷ result. */
function attain(k,a){if(a==null||isNaN(a)||!k.op||k.op==="base")return null;if(k.op==="yn")return Math.max(0,Math.min(10,a))*10;var t=+k.tv;
  if(k.op==="<="&&t===0)return a===0?100:0; /* zero target: only zero scores */
  if(k.op===">=")return t<=0?100:Math.max(0,Math.min(120,a/t*100));
  if(k.op==="<=")return a<=0?120:Math.max(0,Math.min(120,t/a*100));
  if(k.op==="range"){var hi=+k.tv2;if(a>=t&&a<=hi)return 100;var d=a<t?t-a:a-hi,span=Math.max(Math.abs(t),Math.abs(hi),1);return Math.max(0,100-d/span*100)}
  return null}
function kstat(k,a){if(a==null||isNaN(a))return ["—",""];if(!k.op||k.op==="base")return ["Recorded","acc"];var x=attain(k,a);return x>=90?["On track","good"]:x>=70?["At risk","warn"]:["Off track","bad"]}
function rawScore(seat,vals,p){var sw=0,sx=0;kpisOf(seat).forEach(function(k){if(!isDue(k,p))return;var v=vals&&vals[k.k],x=v?attain(k,v.a):null;if(x==null)return;var w=wOf(k,p);if(!w)return;sw+=w;sx+=w*x});return sw?sx/sw:null}
function band(x){return x==null?"":x>=90?"good":x>=70?"warn":"bad"}
function meter(x){return x==null?'<span class="mono" style="color:var(--muted)">—</span>':'<div class="meter"><i><b class="'+band(x)+'" style="width:'+Math.min(100,Math.round(x))+'%"></b></i><span>'+Math.round(x)+'%</span></div>'}
function tgt(k){return k.op==="yn"?"10 / 10":esc(k.target||"No fixed target")}
/* a 0-10 grade slider, used where a KPI used to be answered Yes or No */
function gradeInput(k,a){var set=a!=null&&!isNaN(a);return '<div class="grade'+(set?"":" unset")+'"><input type="range" min="0" max="10" step="1" data-k="'+esc(k.k)+'" data-f="a" value="'+(set?a:0)+'" aria-label="Grade out of 10 for '+esc(k.name)+'"><output>'+(set?a+" / 10":"Drag to grade")+'</output></div><div class="ticks" aria-hidden="true">'+[0,1,2,3,4,5,6,7,8,9,10].map(function(i){return "<span>"+i+"</span>"}).join("")+'</div>'}
function gradeText(a){return a==null?"—":esc(a)+" / 10"}
function roleName(r){return r==="management"?"Management":r==="leader"?"Team leader":"Engineer"}

function ctx(){
  var mine=S.me.id&&S.links[S.me.id]?S.links[S.me.id].seat:null;
  if(mine&&!S.roster[mine])mine=null;
  var seatId=S.viewAs||mine,seat=seatId?S.roster[seatId]:null,preview=!!S.viewAs;
  var acct={admin:"management",executive:"management",pm:"leader",team_leader:"leader"}[S.me.role]||"user";
  var role=preview?(seat?(seat.role||"user"):null):(seat||acct==="management"?acct:null);
  var elevated=preview||S.me.canEdit;
  var eff=(role==="leader"||role==="management")&&!elevated?"user":role;
  var scope=[];
  if(eff==="management")scope=seats().filter(function(s){return s.id!==seatId||!s.manager});
  else if(eff==="leader")scope=descendants(seatId);
  var claim=S.me.id&&S.claims[S.me.id]?S.claims[S.me.id].seat:null;
  return {seatId:seatId,seat:seat,mine:mine,claim:claim,preview:preview,role:role,eff:eff,scope:scope,needsEditor:!!role&&role!=="user"&&!elevated};
}
function inScope(c,id){return c.scope.some(function(x){return x.id===id})}
function canFill(c,id){return !c.preview&&!!S.db&&S.me.canEdit&&inScope(c,id)&&!S.roster[id].vacant&&(id!==c.mine||((S.me.role==="admin"||S.me.role==="executive")&&!S.roster[id].manager))}
function pendingClaims(c){var out=[];for(var u in S.claims){var cl=S.claims[u];if(!cl||S.links[u]||!S.roster[cl.seat])continue;
  if(S.me.isOwner||c.eff==="management"||inScope(c,cl.seat))out.push({uid:u,seat:cl.seat})}return out}

/* ---------- writes ---------- */
var chain=Promise.resolve();
/* `mark` is what the person was looking at when they made the change (default: the latest loaded). The save is compared with it,
   so a change somebody else saved in the meantime is combined or shown, never overwritten. */
function write(fn,okMsg,mark){var m=mark||(S.db&&S.db.mark?S.db.mark():null);
  chain=chain.then(function(){if(S.db&&S.db.use)S.db.use(m);return fn()}).then(function(){if(okMsg)toast(okMsg)},function(e){var c=e&&e.code;
  toast(c==="invalid_argument"?"Not saved: your access level does not allow this change.":c==="too_large"?"Not saved: this record is too large. Split the project, or remove old revisions from it.":c==="conflict"?"Not saved: "+(e.by||"someone else")+" changed this after you opened it. The screen now shows the latest; check it and try again.":c==="quota_exceeded"?"Not saved: the tracker's storage is full.":"Not saved. Check your connection and try again.")})
  .then(function(){if(S.db&&S.db.use)S.db.use(null)});return chain}
var toastT;function toast(m){var t=$("#toast");t.textContent=m;t.hidden=false;clearTimeout(toastT);toastT=setTimeout(function(){t.hidden=true},4200)}
function saveEntry(seatId,status,quiet){var c=ctx();if(!canFill(c,seatId))return;
  var seat=S.roster[seatId],uid=uidOfSeat(seatId),periods=clone((docOf(seatId)||{}).periods);
  var vals={};
  if(status==="final"){var miss=kpisOf(seat).filter(function(k){var v=S.draft[k.k];return isDue(k,S.period)&&!(v&&v.a!=null&&!isNaN(v.a))}).length;if(miss){toast("Fill the "+miss+" remaining KPI"+(miss>1?"s":"")+" due this month before finalising.");render();return}}
  if(status==="reopen"){var cur=periods[S.period];if(!cur)return;vals=cur.vals||{};status="draft"}
  else kpisOf(seat).forEach(function(k){var v=S.draft[k.k];if(v&&(v.a!=null||v.n))vals[k.k]={a:v.a==null?null:+v.a,n:String(v.n||"").slice(0,400)}});
  periods[S.period]={vals:vals,status:status,by:S.me.id,at:new Date().toISOString()};
  S.dirty=false;
  var path=uid?"entries/"+uid:"staged/"+seatId;
  var typed=S.draft,dk=S.draftKey;
  return write(function(){return S.db.doc(path).set({seat:seatId,periods:periods}).catch(function(e){if(S.draftKey===dk&&!S.dirty){S.draft=typed;S.dirty=true;render()}throw e})},quiet?"":status==="final"?"Finalised. "+seat.name+" can now see the result.":"Draft saved.",S.draftMark)}
/* Results filled before a person had an account are kept under the seat; move them once the account is linked. */
function moveStaged(){if(!S.db||!S.me.canEdit)return;Object.keys(S.staged).forEach(function(id){var uid=uidOfSeat(id);if(!uid||S.moved[id])return;S.moved[id]=true;
  var periods=clone(S.staged[id].periods),mine=clone((S.entries[uid]||{}).periods);for(var p in mine)periods[p]=mine[p];
  write(function(){return S.db.doc("entries/"+uid).set({seat:id,periods:periods}).then(function(){return S.db.doc("staged/"+id).delete()})})})}

/* ---------- render ---------- */
function allLoaded(){return COLS.every(function(k){return S.loaded[k]})}
function render(){
  var ae=document.activeElement;
  if(ae&&$("#view").contains(ae)&&(ae.tagName==="TEXTAREA"||(ae.tagName==="INPUT"&&!/^(checkbox|radio|button|submit|range)$/.test(ae.type)))){S.pending=true;return}
  S.pending=false;S.typing=false;
  var c=ctx();
  $("#p-label").textContent=plabel(S.period);
  $("#p-prev").disabled=S.period<=FIRST;$("#p-next").disabled=S.period>=curPeriod();
  var tabs=[["my","My KPIs"]];
  if(c.seat)tabs.push(["hours","Timesheets"]);
  if(c.seat||c.eff==="management"){tabs.push(["projects","Projects"]);tabs.push(["deliverables","Deliverables tracker"]);tabs.push(["objectives","Objectives"])}
  tabs.push(["yearplan","Year plan"]);/* every team sees the project loading and deliverables plan (read-only) */
  if(c.eff==="leader"||(c.eff==="management"&&c.seat&&descendants(c.seatId).length)){tabs.push(["team","My team"]);if(S.me.canEdit)tabs.push(["fill","Fill KPIs"])}
  if(c.seatId&&(c.eff==="management"||reportsOf(c.seatId).some(function(s){return !s.vacant}))){var nb=notifyBadge(c);tabs.push(["notify","Notifications"+(nb?" ("+nb+")":"")])}
  if(c.eff==="management")tabs.push(["company","Company"]);
  if(S.me.canUsers)tabs.push(["access","Users"]);
  if(window.MOD)tabs=window.MOD.nav(tabs,c);
  if(S.want&&S.want!==S.tab&&tabs.some(function(t){return t[0]===S.want}))S.tab=S.want;
  if(!tabs.some(function(t){return t[0]===S.tab}))S.tab=tabs[0][0];
  $("#tabs").innerHTML=window.MOD?window.MOD.navHtml(tabs,S.tab):tabs.map(function(t){return '<a href="#'+t[0]+'"'+(t[0]===S.tab?' aria-current="page"':'')+'>'+t[1]+'</a>'}).join("");
  var who="";
  if(c.preview&&c.seat)who+='<span>Previewing <b>'+esc(c.seat.name)+'</b></span>';
  who=window.TR.whoHtml()+who;
  if(S.me.isOwner&&seats().length){
    who+='<select id="viewas" aria-label="Preview as"><option value="">'+(c.preview?"Back to my own view":"Preview as…")+'</option>';
    var g="";seats().forEach(function(s){if(s.vacant)return;if(s.team!==g){if(g)who+="</optgroup>";g=s.team;who+='<optgroup label="'+esc(g)+'">'}
      who+='<option value="'+esc(s.id)+'"'+(S.viewAs===s.id?" selected":"")+'>'+esc(s.name)+' — '+esc(roleName(s.role))+'</option>'});
    if(g)who+="</optgroup>";who+="</select>"}
  $("#who").innerHTML=who;
  var n="";
  if(S.ready&&!S.db)n+='';
  if(S.err)n+='<div class="note bad">Some data could not be loaded. Reload the page to try again.</div>';
  else if(S.slow)n+='<div class="note warn">The data is taking long to arrive. What you see may be out of date.</div>';
  if(c.preview)n+='<div class="note">You are previewing what <b>'+esc(c.seat?c.seat.name:"")+'</b> sees. Preview is read-only.</div>';
  if(c.needsEditor)n+='<div class="note warn">Your job card gives you a '+esc(roleName(c.role).toLowerCase())+' view, but your account role does not include it, so only your own KPIs are shown. Ask an administrator to change your role.</div>';
  $("#notes").innerHTML=n;
  var v=$("#view");
  if(S.db&&!allLoaded()){v.innerHTML='<section class="sheet"><div class="empty">Loading job cards…</div></section>';return}
  if(S.tab==="my")v.innerHTML=viewMy(c);
  else if(S.tab==="team")v.innerHTML=viewTeam(c);
  else if(S.tab==="fill")v.innerHTML=viewFill(c);
  else if(S.tab==="notify")v.innerHTML=viewNotify(c);
  else if(S.tab==="hours")v.innerHTML=viewHours(c);
  else if(S.tab==="projects")v.innerHTML=viewProjects(c);
  else if(S.tab==="deliverables")v.innerHTML=viewDeliverables(c);
  else if(S.tab==="yearplan")v.innerHTML=viewYear(c);
  else if(S.tab==="objectives")v.innerHTML=viewObjectives(c);
  else if(window.MOD&&window.MOD.has(S.tab))v.innerHTML=window.MOD.view(S.tab,c);
  else if(S.tab==="company")v.innerHTML=viewCompany(c);
  else v.innerHTML=window.TR.usersHtml();
}

function titleBlock(seat,st,sc){
  var mgr=seat.manager&&S.roster[seat.manager];
  return '<div class="tb"><div><span class="lbl">Job card'+(seat.cardId?' · <span class="mono">'+esc(seat.cardId)+'</span>':'')+'</span><div class="name">'+esc(seat.name)+'</div><div class="sub"><span class="grade">'+esc(seat.grade||"")+'</span>'+esc(seat.title)+'</div></div>'
   +'<div><span class="lbl">Team</span>'+esc(seat.team||"")+'<div class="sub">Reports to '+esc(seat.reportsTo||(mgr?mgr.name:"—"))+'</div></div>'
   +'<div><span class="lbl">'+esc(plabel(S.period))+'</span>'+statChip(st)+'</div>'
   +'<div><span class="lbl">Target attainment</span><div class="big">'+(sc==null?"—":Math.round(sc)+"%")+'</div>'+penNote(seat)+'</div></div>'}

function kpiRows(seat,vals,editable){
  var ks=kpisOf(seat);if(!ks.length)return '<div class="empty">No KPIs are recorded on this job card yet.</div>';
  return ks.map(function(k){var due=isDue(k,S.period),v=(vals&&vals[k.k])||{},a=v.a==null?null:+v.a,st=kstat(k,a);
    var act;
    if(!due)act='<span class="chip">Next due '+esc(plabel(nextDue(k,S.period)))+'</span>';
    else if(editable&&k.op==="yn")act='<div class="act">'+gradeInput(k,a)+'</div>';
    else if(editable)act='<div class="act"><input type="number" step="any" inputmode="decimal" id="a-'+esc(k.k)+'" data-k="'+esc(k.k)+'" data-f="a" value="'+(a==null?"":esc(a))+'" aria-label="Actual for '+esc(k.name)+'"><span class="mono">'+esc(k.unit||"")+'</span></div>';
    else act='<div class="act"><span class="val">'+(k.op==="yn"?gradeText(a):a==null?"—":esc(a))+'</span><span class="mono">'+(a==null||k.op==="yn"?"":esc(k.unit||""))+'</span></div>';
    var nt=!due?"":editable?'<input type="text" maxlength="400" id="n-'+esc(k.k)+'" data-k="'+esc(k.k)+'" data-f="n" value="'+esc(v.n||"")+'" placeholder="Evidence or note" aria-label="Note for '+esc(k.name)+'">':(v.n?'<p style="margin:0">'+esc(v.n)+'</p>':"");
    var w=wOf(k,S.period),wt=(k.w==null&&k.w0==null)?"":(w?"Weight "+w+"%":"Not weighted until April");
    return '<div class="kpi'+(due?"":" off")+'"><div><h3>'+esc(k.name)+'</h3>'+(k.meaning?'<p>'+esc(k.meaning)+'</p>':'')+(k.measure?'<p><b>Measured:</b> '+esc(k.measure)+'</p>':'')+(k.how?'<p><b>How to hit it:</b> '+esc(k.how)+'</p>':'')+kpiHint(seat,k)+'</div>'
      +'<div><span class="lbl">Target · '+esc(k.freq||"Monthly")+'</span><span class="tv">'+tgt(k)+'</span>'+(k.pillar||wt?'<p style="margin:4px 0 0;font-size:12.5px;color:var(--muted)">'+esc([k.pillar,wt].filter(Boolean).join(" · "))+'</p>':'')+'</div>'
      +'<div><span class="lbl">Actual</span>'+act+(due&&a!=null?'<div style="margin-top:6px"><span class="chip '+st[1]+'">'+st[0]+'</span></div>':'')+'</div>'
      +'<div class="nt">'+(due&&(editable||v.n)?'<span class="lbl">Note</span>':'')+nt+'</div></div>'}).join("")}

function history(seat){var h="";for(var i=5;i>=0;i--){var p=shift(S.period,-i);if(p<FIRST)continue;var e=entryOf(seat.id,p),x=e?score(seat,e.vals,p):null;
  h+='<div><i class="'+(x==null?"none":"")+'" style="height:'+(x==null?2:Math.max(4,Math.round(Math.min(x,120)*0.5)))+'px"></i>'+(x==null?"—":Math.round(x)+"%")+'<br>'+esc(MON[+p.slice(5)-1])+'</div>'}return h}

function signInBox(c){
  return '<section class="sheet"><h2>No job card linked</h2><div class="empty">Your account is not linked to a job card yet. Ask HR or an administrator to link it under Users.</div></section>'}

/* ---------- the job card's scorecard: KPIs in the four pillars of the balanced scorecard, as printed on the card ---------- */
var PILLARS=[["Numbers","Are we creating value?","p-num"],["Customer","Are the people we serve satisfied?","p-cus"],["Process & workflow","Do we work well?","p-pro"],["Learning & coaching","Are we growing?","p-lea"]];
function wtxt(v){return v==null||+v===0?"—":esc(v)+"%"}
function scorecard(seat,vals,mine){
  var ks=kpisOf(seat);if(!ks.length)return "";
  var other=ks.filter(function(k){return !PILLARS.some(function(p){return p[0]===k.pillar})});
  var groups=PILLARS.map(function(p){return [p,ks.filter(function(k){return k.pillar===p[0]})]});
  if(other.length)groups.push([["Other","",""],other]);
  function box(g){var p=g[0],list=g[1],tot=list.reduce(function(s,k){return s+(+k.w||0)},0);
    return '<div class="pil '+p[2]+'"><div class="pil-h"><div><b>'+esc(p[0])+'</b>'+(p[1]?'<i>'+esc(p[1])+'</i>':"")+'</div><span>'+Math.round(tot)+'%</span></div><div class="scroll"><table><thead><tr><th>KPI</th><th>Target</th><th>Measured</th><th class="num">Jan–Mar</th><th class="num">From Apr</th><th>'+esc(MON[+S.period.slice(5)-1])+'</th></tr></thead><tbody>'
      +(list.length?list.map(function(k){var due=isDue(k,S.period),v=(vals||{})[k.k]||{},x=v.a==null?null:+v.a,st=kstat(k,x);
        return '<tr'+(due?"":' class="off"')+'><td>'+esc(k.name)+'</td><td><b>'+tgt(k)+'</b></td><td>'+esc(k.freq||"Monthly")+'</td><td class="num">'+wtxt(k.w0)+'</td><td class="num">'+wtxt(k.w)+'</td><td>'+(!due?'<span class="t2">Not due</span>':x==null?'<span class="t2">—</span>':'<b>'+(k.op==="yn"?gradeText(x):esc(x)+(k.unit&&k.unit.length<4?esc(k.unit):""))+'</b> <span class="chip '+st[1]+'">'+st[0]+'</span>')+'</td></tr>'}).join("")
        :'<tr><td colspan="6">—</td></tr>')+'</tbody></table></div></div>'}
  return '<section class="sheet sc"><h2>'+(mine?"Your scorecard":"Scorecard")+'<span class="sp"></span><span class="hint0">'+esc(seat.name)+' · '+esc(seat.title)+'</span></h2>'
    +'<p class="pad hint0" style="padding-bottom:0">KPIs grouped in the four pillars of the balanced scorecard. <b>Measured</b> = how often the result is counted. <b>Jan–Mar</b> = starter weights (learning period: results are recorded and discussed but do not affect pay or promotion) · <b>From Apr</b> = full weights. Each weight column adds up to 100%.</p>'
    +'<div class="pils">'+groups.map(box).join("")+'</div>'
    +'<div class="bands pad"><span class="chip good">90+ On track</span><span class="chip warn">70–89 At risk</span><span class="chip bad">&lt; 70 Off track</span><span class="hint0">Each KPI scores your result ÷ the target (up to 120%); for “lower is better” KPIs it is the target ÷ your result. Graded KPIs score the grade × 10. Each score is multiplied by its weight; the total is divided by the weights of the KPIs due that month.</span></div></section>'}

function viewMy(c){
  if(!c.seat)return signInBox(c);
  var seat=c.seat,st=statusOf(seat.id,S.period),e=entryOf(seat.id,S.period),sc=e?score(seat,e.vals,S.period):null,m=seat.manager&&S.roster[seat.manager];
  var h=scorecard(seat,(e&&e.vals)||{},true)+'<section class="sheet"><h2>What each KPI means</h2>'+titleBlock(seat,st,sc)+kpiRows(seat,(e&&e.vals)||{},false);
  h+='<div class="actions"><span class="hint">'+(st==="none"?"No results entered for "+esc(plabel(S.period))+" yet. ":st==="draft"?"These results are still a draft. ":"")+(m?'Your results are entered by '+esc(m.name)+'.':(canFill(c,seat.id)?'You enter your own results: <button class="btn sm" data-open="'+esc(seat.id)+'" data-goto="company">Fill this month</button>':''))+'</span></div>';
  return h+'</section>'+penSheet(seat)+'<section class="sheet"><h2>Last six months · target attainment</h2><div class="hist">'+history(seat)+'</div></section>'}

function requests(c){
  if(c.preview||!S.me.canEdit)return "";
  var list=pendingClaims(c);if(!list.length)return "";
  resolveNames(list.map(function(x){return x.uid}));
  return '<section class="sheet"><h2>Access requests</h2><div class="scroll"><table><thead><tr><th>Claude account</th><th>Asks to sign in as</th><th></th></tr></thead><tbody>'+list.map(function(x){var s=S.roster[x.seat];
    return '<tr><td><b>'+esc(S.names[x.uid]||"Account name not shown")+'</b></td><td>'+esc(s.name)+'<span class="t2">'+esc(s.title)+' · '+esc(s.team)+'</span></td><td><button class="btn sm pri" data-confirm="'+esc(x.uid)+'" data-seat="'+esc(x.seat)+'">Confirm</button> <button class="btn sm" data-reject="'+esc(x.uid)+'">Reject</button></td></tr>'}).join("")+'</tbody></table></div></section>'}

function peopleTable(list,c){
  if(!list.length)return '<div class="empty">Nobody reports into this view yet.</div>';
  return '<div class="scroll"><table><thead><tr><th>Name</th><th>Team</th><th>Status</th><th>KPIs filled</th><th>Target attainment</th><th></th></tr></thead><tbody>'+list.map(function(s){
    var st=statusOf(s.id,S.period),e=entryOf(s.id,S.period),due=kpisOf(s).filter(function(k){return isDue(k,S.period)}),
      done=e?due.filter(function(k){var v=e.vals&&e.vals[k.k];return v&&v.a!=null}).length:0,sc=e?score(s,e.vals,S.period):null;
    return '<tr class="'+(s.vacant?"vac":"")+(S.sel===s.id?" sel":"")+'"><td><b>'+esc(s.name)+'</b><span class="t2"><span class="mono">'+esc(s.grade||"")+'</span> · '+esc(s.title)+'</span></td><td>'+esc(s.team||"")+'</td><td>'+statChip(st)+'</td>'
      +'<td class="num">'+(s.vacant?"":done+" / "+due.length)+'</td><td>'+(s.vacant?"":meter(sc))+'</td><td>'+(s.vacant?"":'<button class="btn sm'+(st!=="final"&&canFill(c,s.id)?" pri":"")+'" data-open="'+esc(s.id)+'">'+(st!=="final"&&canFill(c,s.id)?"Fill KPIs":"Open")+'</button>')+'</td></tr>'}).join("")+'</tbody></table></div>'}

function detail(c){
  var s=S.sel&&S.roster[S.sel];if(!s||!inScope(c,s.id)||s.vacant)return "";
  var st=statusOf(s.id,S.period),e=entryOf(s.id,S.period),fill=canFill(c,s.id),editable=fill&&st!=="final";
  var key=s.id+"|"+S.period;
  if(S.draftKey!==key||!S.dirty){S.draft=clone(e&&e.vals);S.draftKey=key;S.dirty=false;S.draftMark=S.db&&S.db.draftMark?S.db.draftMark():null}
  var vals=editable?S.draft:((e&&e.vals)||{}),sc=score(s,vals,S.period);
  var h='<section class="sheet" id="detail"><h2>'+(editable?"Fill KPIs":"Results")+'<span class="sp"></span><button class="btn sm" data-open="">Close</button></h2>'+titleBlock(s,st,sc)+kpiRows(s,vals,editable);
  if(editable){var due=kpisOf(s).filter(function(k){return isDue(k,S.period)}),done=due.filter(function(k){var v=S.draft[k.k];return v&&v.a!=null&&!isNaN(v.a)}).length;
    h+='<div class="actions"><button class="btn" data-save="draft">Save draft</button><button class="btn pri" data-save="final">Finalise month</button><span class="hint">'+done+' of '+due.length+' KPIs due this month filled'+(S.dirty?' · unsaved changes':'')+(uidOfSeat(s.id)?'':' · '+esc(s.name)+' has no confirmed account yet and will see this after signing in')+'</span></div>'}
  else if(fill)h+='<div class="actions"><button class="btn" data-save="reopen">Reopen to correct</button><span class="hint">This month is final and visible to '+esc(s.name)+'.</span></div>';
  else if(c.preview)h+='<div class="actions"><span class="hint">Filling is switched off in preview.</span></div>';
  return h+'</section>'+(editable?"":scorecard(s,vals,false))+penSheet(s)+'<section class="sheet"><h2>'+esc(s.name)+' · last six months</h2><div class="hist">'+history(s)+'</div></section>'}

function tiles(list){
  var act=list.filter(function(s){return !s.vacant}),dr=0,fin=0,sw=0,n=0;
  act.forEach(function(s){var st=statusOf(s.id,S.period);if(st==="draft")dr++;if(st==="final")fin++;var e=entryOf(s.id,S.period),x=e?score(s,e.vals,S.period):null;if(x!=null){sw+=x;n++}});
  return '<div class="tiles"><div><span class="lbl">People in post</span><div class="big">'+act.length+'</div></div><div><span class="lbl">Final</span><div class="big">'+fin+' / '+act.length+'</div></div><div><span class="lbl">In draft</span><div class="big">'+dr+'</div></div><div><span class="lbl">Average attainment</span><div class="big">'+(n?Math.round(sw/n)+"%":"—")+'</div></div></div>'}

function kpiAverages(list){
  var m={},order=[];
  list.forEach(function(s){if(s.vacant)return;var e=entryOf(s.id,S.period);kpisOf(s).forEach(function(k){if(!isDue(k,S.period))return;var key=k.name+"|"+(k.target||"");if(!m[key]){m[key]={k:k,n:0,sum:0,met:0,of:0};order.push(key)}m[key].of++;var v=e&&e.vals&&e.vals[k.k];if(v&&v.a!=null){m[key].n++;m[key].sum+=+v.a;var x=attain(k,+v.a);if(x!=null&&x>=100)m[key].met++}})});
  if(!order.length)return "";
  return '<section class="sheet"><h2>KPI averages · '+esc(plabel(S.period))+'</h2><div class="scroll"><table><thead><tr><th>KPI</th><th>Target</th><th class="num">Average actual</th><th class="num">Filled</th><th class="num">On target</th></tr></thead><tbody>'+order.map(function(key){var x=m[key];
    return '<tr><td>'+esc(x.k.name)+'</td><td class="mono">'+tgt(x.k)+'</td><td class="num">'+(x.n?(Math.round(x.sum/x.n*10)/10)+" "+esc(x.k.unit||""):"—")+'</td><td class="num">'+x.n+' / '+x.of+'</td><td class="num">'+(x.k.op&&x.k.op!=="base"?x.met:"—")+'</td></tr>'}).join("")+'</tbody></table></div></section>'}

/* ---------- My team: the organization chart below me, with each person's job card and KPI status ---------- */
function orgRows(c){var rows=[],top=c.seatId&&S.roster[c.seatId];
  function walk(id,lvl){if(c.direct&&lvl>0&&!S.roster[id].vacant)return;seats().filter(function(s){return s.manager===id}).sort(function(a,b){return (a.vacant?1:0)-(b.vacant?1:0)||(a.order||0)-(b.order||0)}).forEach(function(s){rows.push({s:s,lvl:lvl});walk(s.id,lvl+1)})}
  if(top)walk(top.id,0);else seats().filter(function(s){return !s.manager}).forEach(function(s){rows.push({s:s,lvl:0});walk(s.id,1)});
  var seen={};rows.forEach(function(r){seen[r.s.id]=1});
  /* seats with no line manager in the tracker (e.g. reviewed by the shared Finance team) */
  if(c.eff==="management"&&!c.direct&&c.seatId===c.mine)seats().forEach(function(s){if(!seen[s.id]&&s.id!==c.seatId){rows.push({s:s,lvl:0,outside:true});seen[s.id]=1;(function w2(pid,l){seats().filter(function(k){return k.manager===pid}).forEach(function(k){if(!seen[k.id]){rows.push({s:k,lvl:l});seen[k.id]=1;w2(k.id,l+1)}})})(s.id,1)}});
  return rows}
function teamTree(c){var rows=orgRows(c);if(!rows.length)return '<div class="empty">Nobody reports into this view on the organization chart.</div>';
  return '<div class="scroll"><table class="otree"><thead><tr><th>Person and job card</th><th>Unit</th><th>KPIs filled by</th><th>Status</th><th>KPIs due</th><th>Attainment</th><th></th></tr></thead><tbody>'+rows.map(function(r){var s=r.s,m=lineMgr(s),st=statusOf(s.id,S.period),e=entryOf(s.id,S.period),due=kpisOf(s).filter(function(k){return isDue(k,S.period)}),
      done=e?due.filter(function(k){var v=e.vals&&e.vals[k.k];return v&&v.a!=null}).length:0,sc=e?score(s,e.vals,S.period):null,cover=m&&s.manager&&s.manager!==m.id;
    var who=r.outside&&!m?'<span class="t2">Outside the tracker'+(/finance/i.test(s.team||"")?" (Finance Section Head)":"")+'</span>':m?esc(m.id===c.mine?"You":m.name)+(cover?'<span class="t2">covers the vacant '+esc(S.roster[s.manager].title)+'</span>':""):'<span class="t2">Board</span>';
    var btn=s.vacant?"":'<button class="btn sm'+(st!=="final"&&canFill(c,s.id)?" pri":"")+'" data-open="'+esc(s.id)+'">'+(st!=="final"&&canFill(c,s.id)?"Fill KPIs":"Open")+'</button>';
    if(s.vacant&&seats().some(function(k){return k.manager===s.id})){var cv=lineMgr(s);who='<span class="t2">Vacant — '+esc(cv?(cv.id===c.mine?"you cover":cv.name+" covers"):"")+' its team</span>'}
    return '<tr class="'+(s.vacant?"vac":"")+(S.sel===s.id?" sel":"")+'"><td><div class="ot-n" style="padding-left:'+(r.lvl*22)+'px">'+(r.lvl?'<span class="ot-l" aria-hidden="true">└</span>':"")+'<div><b>'+esc(s.vacant?"Vacant seat":s.name)+'</b><span class="t2"><span class="mono">'+esc(s.cardId||"")+'</span> · <span class="mono">'+esc(s.grade||"")+'</span> · '+esc(s.title)+'</span></div></div></td><td>'+esc(s.team||"")+'</td><td>'+who+'</td>'
      +'<td>'+(s.vacant?'<span class="chip">Vacant</span>':statChip(st))+'</td><td class="num">'+(s.vacant?"":done+" / "+due.length)+'</td><td>'+(s.vacant?"":meter(sc))+'</td><td>'+btn+'</td></tr>'}).join("")+'</tbody></table></div>'}
function viewTeam(c){
  var mgmt=c.eff==="management",list=mgmt?reportsOf(c.seatId):c.scope;
  return requests(c)+'<section class="sheet"><h2>My team · '+esc(plabel(S.period))+'<span class="sp"></span><span class="hint0">from the organization chart and job cards</span></h2>'+tiles(list)+teamTree(mgmt?Object.assign({},c,{direct:true}):c)+'<p class="pad hint0">Each person’s KPIs are filled by their line manager on the organization chart. While a manager’s seat is vacant, the person above it covers, as the job-card register says.</p></section>'+detail(c)+(mgmt?otherTeams(c):"")+kpiAverages(list)}
function otherTeams(c){var hs=heads().filter(function(s){return s.id!==c.seatId});if(!hs.length)return "";
  var h='<section class="sheet"><h2>Other teams · '+esc(plabel(S.period))+'<span class="sp"></span><span class="hint0">view results; each head fills their own team</span></h2><div class="scroll"><table><thead><tr><th>Head</th><th>Unit</th><th class="num">People</th><th>KPIs final</th><th>Average attainment</th><th>Alarms</th><th></th></tr></thead><tbody>'
    +hs.map(function(s){var t=reportsOf(s.id).filter(function(k){return !k.vacant}),fin=t.filter(function(k){return statusOf(k.id,S.period)==="final"}).length,sum=0,n=0;
      t.forEach(function(k){var e=entryOf(k.id,S.period),x=e?score(k,e.vals,S.period):null;if(x!=null){sum+=x;n++}});var al=alarmsFor(s.id),bad=al.filter(function(x){return x.sev==="bad"}).length;
      return '<tr class="'+(S.vhead===s.id?"sel":"")+'"><td><b>'+esc(s.name)+'</b><span class="t2">'+esc(s.title)+'</span></td><td>'+esc(s.team)+'</td><td class="num">'+t.length+'</td><td>'+fin+' / '+t.length+'</td><td>'+meter(n?sum/n:null)+'</td><td>'+(bad?'<span class="chip bad">'+bad+' urgent</span>':al.length?'<span class="chip warn">'+al.length+'</span>':'<span class="chip good">None</span>')+'</td><td><button class="btn sm" data-vhead="'+(S.vhead===s.id?"":esc(s.id))+'">'+(S.vhead===s.id?"Hide":"View team")+'</button></td></tr>'}).join("")+'</tbody></table></div></section>';
  if(S.vhead&&S.roster[S.vhead]){var hd=S.roster[S.vhead];h+='<section class="sheet" id="vhead"><h2>Team of '+esc(hd.name)+'<span class="sp"></span><button class="btn sm" data-vhead="">Close</button></h2>'+teamTree(Object.assign({},c,{seatId:hd.id}))+'</section>'}
  return h}

function viewCompany(c){
  var all=seats(),teams=[];all.forEach(function(s){if(teams.indexOf(s.team)<0)teams.push(s.team)});
  var rows=teams.map(function(t){var list=all.filter(function(s){return s.team===t}),act=list.filter(function(s){return !s.vacant}),lead=list.filter(function(s){return s.role!=="user"&&!s.vacant})[0],fin=0,sw=0,n=0;
    act.forEach(function(s){if(statusOf(s.id,S.period)==="final")fin++;var e=entryOf(s.id,S.period),x=e?score(s,e.vals,S.period):null;if(x!=null){sw+=x;n++}});
    return '<tr><td><b>'+esc(t)+'</b><span class="t2">'+esc(lead?lead.name:"")+'</span></td><td class="num">'+act.length+'</td><td class="num">'+(list.length-act.length)+'</td><td class="num">'+fin+' / '+act.length+'</td><td>'+meter(n?sw/n:null)+'</td></tr>'}).join("");
  var list=all.filter(function(s){return (!S.filter||s.team===S.filter)&&inScope(c,s.id)});
  var f='<div class="filters"><button aria-pressed="'+(!S.filter)+'" data-filter="">All</button>'+teams.map(function(t){return '<button aria-pressed="'+(S.filter===t)+'" data-filter="'+esc(t)+'">'+esc(t)+'</button>'}).join("")+'</div>';
  return requests(c)+'<section class="sheet"><h2>Company · '+esc(plabel(S.period))+'</h2>'+tiles(all)+'<div class="scroll"><table><thead><tr><th>Team</th><th class="num">In post</th><th class="num">Vacant</th><th class="num">Final</th><th>Average attainment</th></tr></thead><tbody>'+rows+'</tbody></table></div></section>'
    +'<section class="sheet"><h2>People<span class="sp"></span>'+f+'</h2>'+peopleTable(list,c)+'</section>'+detail(c)+kpiAverages(list)}

function viewAccess(c){
  var need={user:"Contributor",leader:"Editor",management:"Editor"};
  resolveNames(Object.keys(S.links));
  var rows=seats().map(function(s){var u=uidOfSeat(s.id),cell;
    if(s.vacant)cell="";
    else if(u)cell='<span class="chip good">Confirmed</span> <span class="t2">'+esc(S.names[u]||"Account name not shown")+'</span>';
    else if(S.assign===s.id)cell='<input type="text" id="asg-q" placeholder="Type a colleague’s name" aria-label="Find the account for '+esc(s.name)+'" style="width:100%;max-width:240px"><div id="asg-res" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px"></div>';
    else cell='<span class="chip">No account</span>';
    return '<tr class="'+(s.vacant?"vac":"")+'"><td><b>'+esc(s.name)+'</b><span class="t2"><span class="mono">'+esc(s.grade||"")+'</span> · '+esc(s.title)+'</span></td><td>'+esc(s.team)+'</td><td>'+esc(roleName(s.role))+'</td><td>'+esc(need[s.role||"user"])+'</td><td>'+cell+'</td><td>'+(s.vacant?"":u?'<button class="btn sm" data-unlink="'+esc(u)+'">Remove</button>':'<button class="btn sm" data-assign="'+esc(S.assign===s.id?"":s.id)+'">'+(S.assign===s.id?"Cancel":"Assign account")+'</button>')+'</td></tr>'}).join("");
  return requests(c)+'<section class="sheet"><h2>Permission levels</h2><div class="pad"><ul class="plain"><li><b>Engineer</b> — share the page as <b>Contributor</b>. Logs daily time entries per project, requests overtime, and sees only their own job card, KPI results and projects. Cannot change KPI results.</li><li><b>Team leader / section head</b> — share as <b>Editor</b>. Fills the KPIs and approves the weekly timesheets and overtime requests of the people who report to them on the organization chart. A project manager with Editor access can also edit their own projects.</li><li><b>Management</b> — share as <b>Editor</b>. Sees every team, creates projects, sets the deduction rules and can fill or correct any card.</li><li>Everyone signs in with their own Claude account. A person’s view starts only after their account is confirmed for their seat, here or under Access requests.</li></ul></div></section>'
   +'<section class="sheet"><h2>Seats and accounts</h2><div class="scroll"><table><thead><tr><th>Seat</th><th>Team</th><th>Permission</th><th>Share level</th><th>Account</th><th></th></tr></thead><tbody>'+rows+'</tbody></table></div></section>'}

function resolveNames(ids){var key=ids.slice().sort().join(",");if(!S.user||!ids.length||key===S.namesKey)return;S.namesKey=key;
  S.user.profiles(ids).then(function(ps){ids.forEach(function(i){S.names[i]=(ps[i]&&ps[i].name)||""});render()})}
function link(uid,seatId,msg){if(uidOfSeat(seatId)){toast("That seat already has a confirmed account.");return}
  write(function(){return S.db.doc("links/"+uid).set({seat:seatId,by:S.me.id,at:new Date().toISOString()})},msg)}

/* ---------- projects, timesheets, quality deductions ---------- */
var DAYS=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
function iso(d){return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")}
function wkStart(d){var x=new Date(d.getFullYear(),d.getMonth(),d.getDate());x.setDate(x.getDate()-x.getDay());return iso(x)}
function wkDay(w,i){var a=w.split("-");return new Date(+a[0],+a[1]-1,+a[2]+i)}
function wkShift(w,n){return iso(wkDay(w,7*n))}
function wkLabel(w){var s=wkDay(w,0),e=wkDay(w,6);return s.getDate()+" "+MON[s.getMonth()]+" – "+e.getDate()+" "+MON[e.getMonth()]+" "+e.getFullYear()}
S.week=wkStart(new Date());
function cfg(){var c=S.config.main||{};return {c:c.cPenalty==null?2:+c.cPenalty,b:c.bimPenalty==null?3:+c.bimPenalty,wh:c.weekHours==null?40:+c.weekHours}}
/* The server sends each person only their projects (backend/app/perms.py visible_projects). While an Admin previews
   someone, the same rule is applied here, so the preview matches what that person gets. */
function seesProject(id,pr){var s=S.roster[id];if(!s||s.role==="management")return true;var ppl=[s].concat(s.role==="leader"?descendants(id):[]),ids=ppl.map(function(x){return x.id}),teams=s.role==="leader"?ppl.map(function(x){return x.team}):[];
  return ids.indexOf(pr.pm)>=0||ids.some(function(i){return plannedOn(pr.id,i)})||(pr.members||[]).some(function(m){return ids.indexOf(m)>=0})||(pr.depts||[]).some(function(d){return teams.indexOf(d)>=0})||(pr.deliverables||[]).some(function(d){return d.dept&&teams.indexOf(d.dept)>=0})||((S.tasks[pr.id]||{}).tasks||[]).some(function(k){return ids.indexOf(k.assignee)>=0})}
function projects(){return Object.keys(S.projects).map(function(k){return S.projects[k]}).filter(function(pr){return pr&&(!S.viewAs||seesProject(S.viewAs,pr))}).sort(function(a,b){return String(a.name).localeCompare(String(b.name))})}
/* on the Resource plan for this project: the person can open it and log hours on it, but is not a team member for KPI deductions */
function plannedOn(pid,id){return ((S.alloc[id]||{}).rows||[]).some(function(r){return r.p===pid})}
function onProject(pr,id){return (pr.members||[]).indexOf(id)>=0||pr.pm===id}

/* A drawing coded C counts against the department's team leader and every member of that department on the project.
   A BIM issue counts against everyone on the project, the project manager and the COO. */
function penalties(seat,p){var out=[],g=cfg();projects().forEach(function(pr){var mem=(pr.members||[]).indexOf(seat.id)>=0;
  (pr.deliverables||[]).forEach(function(d){if(isBad(d.code)&&String(d.codeDate||"").slice(0,7)===p&&d.dept===seat.team&&(mem||seat.role==="leader"))out.push({t:"Code "+d.code,pts:g.c,what:d.name,proj:pr.name})});
  (pr.issues||[]).forEach(function(i){if(String(i.date||"").slice(0,7)===p&&(mem||pr.pm===seat.id||/chief operating officer/i.test(seat.title||"")))out.push({t:"BIM issue",pts:g.b,what:i.note,proj:pr.name})})});return out}
function score(seat,vals,p){var r=rawScore(seat,vals,p);if(r==null)return null;var t=0;penalties(seat,p).forEach(function(x){t+=x.pts});return Math.max(0,r-t)}
function penNote(seat){var l=penalties(seat,S.period),t=0;l.forEach(function(x){t+=x.pts});return l.length?'<div class="sub" style="color:var(--bad)">−'+t+' pts · '+l.length+' quality deduction'+(l.length>1?"s":"")+'</div>':""}
function penSheet(seat){var l=penalties(seat,S.period);if(!l.length)return "";
  return '<section class="sheet"><h2>Quality deductions · '+esc(plabel(S.period))+'</h2><div class="scroll"><table><thead><tr><th>Type</th><th>Project</th><th>Drawing or issue</th><th class="num">Points</th></tr></thead><tbody>'+l.map(function(x){
    return '<tr><td><span class="chip bad">'+esc(x.t)+'</span></td><td>'+esc(x.proj)+'</td><td>'+esc(x.what||"")+'</td><td class="num">−'+x.pts+'</td></tr>'}).join("")+'</tbody></table></div></section>'}

/* ----- timesheets ----- */
var DEFCATS=["Modeling","Shop drawings","Coordination and clash resolution","Design review and RFIs","Quantity take-off","Revisions and comments","Meetings","Training","Other"];
function cats(){var c=S.config.main&&S.config.main.categories;return c&&c.length?c:DEFCATS}
function tWeek(uid,w){var t=uid&&S.time[uid];return (t&&t.weeks&&t.weeks[w])||null}
function aWeek(uid,w){var a=uid&&S.approvals[uid];return (a&&a.weeks&&a.weeks[w])||null}
function tStatus(uid,w){var t=tWeek(uid,w),a=aWeek(uid,w);if(!t)return "none";if(t.status==="submitted"&&a&&a.at>=t.at)return a.status==="approved"?"approved":"returned";return t.status==="submitted"?"submitted":"draft"}
var TSTAT={none:["No entries",""],draft:["Draft","warn"],submitted:["Awaiting approval","acc"],approved:["Approved","good"],returned:["Returned","bad"]};
function tChip(st){var x=TSTAT[st]||TSTAT.none;return '<span class="chip '+x[1]+'">'+x[0]+'</span>'}
function hrs(v){return Math.round(v*10)/10}
function wkDates(w){var a=[];for(var i=0;i<7;i++)a.push(iso(wkDay(w,i)));return a}
function tTotals(entries,w){var n=0,per={},day=[0,0,0,0,0,0,0],ds=wkDates(w);(entries||[]).forEach(function(e){var h=+e.h||0;n+=h;if(!per[e.p])per[e.p]={n:0};per[e.p].n+=h;var i=ds.indexOf(e.date);if(i>=0)day[i]+=h});return {n:n,per:per,day:day}}
function otList(uid){var t=uid&&S.time[uid];return (t&&t.ot)||[]}
function otApp(uid,id){var a=uid&&S.approvals[uid];return (a&&a.ot&&a.ot[id])||null}
function otStatus(uid,o){var a=otApp(uid,o.id);return a?a.status:"pending"}
var OSTC={pending:["Pending","warn"],approved:["Approved","good"],rejected:["Rejected","bad"]};
/* Project hours charged: approved normal hours once, approved overtime twice. */
function used(pid){var n=0,o=0;for(var u in S.approvals){var a=S.approvals[u]||{},w=a.weeks||{};for(var k in w){var x=w[k];if(x.status==="approved"&&x.totals&&x.totals[pid])n+=+x.totals[pid].n||0}
  var ot=a.ot||{};for(var id in ot){if(ot[id].status==="approved"&&ot[id].p===pid)o+=+ot[id].h||0}}return {n:n,o:o,charged:n+2*o}}
function myProjects(seatId){return projects().filter(function(pr){return pr.status!=="closed"&&(onProject(pr,seatId)||plannedOn(pr.id,seatId))})}
function pname(id){var p=S.projects[id];return p?p.name:(window.TR&&window.TR.projectNames[id])||"Removed project"}
function weekNav(){return '<span class="period"><button class="btn sm" data-wk="-1" aria-label="Previous week">‹</button><span style="min-width:150px">'+esc(wkLabel(S.week))+'</span><button class="btn sm" data-wk="1" aria-label="Next week"'+(S.week>=wkStart(new Date())?" disabled":"")+'>›</button></span>'}
function dayBoxes(tot){var today=iso(new Date());return '<div class="days">'+wkDates(S.week).map(function(d,i){return '<div class="'+(d===today?"today":"")+'"><span class="lbl">'+DAYS[i]+'</span>'+wkDay(S.week,i).getDate()+' '+MON[wkDay(S.week,i).getMonth()]+'<div class="big" style="font-size:18px">'+hrs(tot.day[i])+'h</div></div>'}).join("")+'</div>'}
function entryTable(entries,editable){
  if(!entries.length)return '<div class="empty">No time entries for this week yet.</div>';
  var list=entries.slice().sort(function(a,b){return String(a.date+(a.start||"")).localeCompare(String(b.date+(b.start||"")))});
  return '<div class="scroll"><table><thead><tr><th>Date</th><th>Project</th><th>Category · task</th><th>Sheet</th><th>Time</th><th class="num">Hours</th>'+(editable?"<th></th>":"")+'</tr></thead><tbody>'+list.map(function(e){
    return '<tr><td class="mono">'+esc(e.date)+'</td><td>'+esc(pname(e.p))+'</td><td><b>'+esc(e.task)+'</b><span class="t2">'+esc(e.cat)+(e.desc?" · "+esc(e.desc):"")+(e.notes?" · "+esc(e.notes):"")+(e.due?" · due "+esc(e.due):"")+'</span></td><td class="mono">'+esc(e.sheet||"—")+'</td><td class="mono">'+esc(e.start&&e.end?e.start+"–"+e.end:"—")+'</td><td class="num">'+hrs(+e.h||0)+'</td>'+(editable?'<td><button class="btn sm" data-trem="'+esc(e.id)+'">Remove</button></td>':"")+'</tr>'}).join("")+'</tbody></table></div>'}
function opt(v,cur,label){return '<option value="'+esc(v)+'"'+(v===cur?" selected":"")+'>'+esc(label==null?v:label)+'</option>'}

function viewHours(c){
  if(!c.seat)return signInBox(c);
  var uid=uidOfSeat(c.seatId),st=tStatus(uid,S.week),t=tWeek(uid,S.week),a=aWeek(uid,S.week),g=cfg(),own=!c.preview&&c.mine===c.seatId&&!!S.db&&!!uid;
  var editable=own&&(st==="none"||st==="draft"||st==="returned");
  var entries=(t&&t.entries)||[],tot=tTotals(entries,S.week),prs=myProjects(c.seatId),ds=wkDates(S.week);
  var otw=otList(uid).filter(function(o){return ds.indexOf(o.date)>=0&&otStatus(uid,o)==="approved"}).reduce(function(s,o){return s+(+(otApp(uid,o.id).h)||0)},0);
  var h='<section class="sheet"><h2>Weekly timesheet<span class="sp"></span>'+tChip(st)+weekNav()+'</h2>'+dayBoxes(tot);
  h+='<div class="tiles" style="border-top:1px solid var(--line)"><div><span class="lbl">Total week</span><div class="big">'+hrs(tot.n)+'h</div></div><div><span class="lbl">Left of '+g.wh+' h week</span><div class="big">'+hrs(Math.max(0,g.wh-tot.n))+'</div></div><div><span class="lbl">Approved overtime</span><div class="big">'+hrs(otw)+'h</div></div><div><span class="lbl">Entries</span><div class="big">'+entries.length+'</div></div></div>';
  if(a&&(st==="returned"||st==="approved")&&a.note)h+='<div class="pad" style="border-bottom:1px solid var(--line)"><div class="note '+(st==="approved"?"good":"bad")+'" style="margin:0"><b>'+(st==="approved"?"Approved.":"Returned.")+'</b> '+esc(a.note)+'</div></div>';
  h+=entryTable(entries,editable);
  if(editable)h+='<div class="actions"><button class="btn pri" data-tsubmit="1"'+(entries.length?"":" disabled")+'>Submit for approval</button>'+(entries.length?"":'<button class="btn" data-tcopy="1">Copy from previous week</button>')+'<span class="hint">Your team leader approves the week. Approved hours are deducted from each project’s hours.</span></div>';
  else if(own&&st==="submitted")h+='<div class="actions"><span class="hint">Submitted. Your team leader approves it at the end of the week.</span></div>';
  else if(own&&st==="approved")h+='<div class="actions"><span class="hint">Approved and locked.</span></div>';
  h+='</section>';
  if(editable){var f=S.tform;if(!f||ds.indexOf(f.date)<0){var td=iso(new Date());f=S.tform={date:ds.indexOf(td)>=0?td:ds[0],p:"",cat:"",task:"",start:"",end:"",h:"",sheet:"",desc:"",notes:"",due:""}}
    h+='<section class="sheet" id="tform"><h2>Add time entry</h2>';
    if(!prs.length)h+='<div class="empty">No projects are assigned to you yet. Entries can be added once the project manager adds you to a project.</div>';
    else h+='<div class="form"><label class="f"><span class="lbl">Date</span><select id="tf-date">'+ds.map(function(d,i){return opt(d,f.date,DAYS[i]+", "+wkDay(S.week,i).getDate()+" "+MON[wkDay(S.week,i).getMonth()])}).join("")+'</select></label>'
      +'<label class="f"><span class="lbl">Project *</span><select id="tf-p">'+opt("",f.p,"Select project")+prs.map(function(p){return opt(p.id,f.p,(p.code?p.code+" · ":"")+p.name)}).join("")+'</select></label>'
      +'<label class="f"><span class="lbl">Task category *</span><select id="tf-cat">'+opt("",f.cat,"Select category")+cats().map(function(x){return opt(x,f.cat)}).join("")+'</select></label>'
      +'<label class="f"><span class="lbl">Task *</span><input type="text" id="tf-task" maxlength="120" list="tf-tasks" value="'+esc(f.task)+'"><datalist id="tf-tasks">'+(((S.config.tasks||{}).templates)||[]).map(function(x){return '<option value="'+esc(x.name)+'">'+esc((x.code?x.code+" · ":"")+(x.cat||""))+'</option>'}).join("")+'</datalist></label>'
      +'<label class="f"><span class="lbl">Start time</span><input type="time" id="tf-start" value="'+esc(f.start)+'"></label>'
      +'<label class="f"><span class="lbl">End time</span><input type="time" id="tf-end" value="'+esc(f.end)+'"></label>'
      +'<label class="f"><span class="lbl">Hours *</span><input type="number" id="tf-h" min="0" max="24" step="0.25" placeholder="8" value="'+esc(f.h)+'"></label>'
      +'<label class="f"><span class="lbl">Sheet name</span><input type="text" id="tf-sheet" maxlength="60" placeholder="S-101" value="'+esc(f.sheet)+'"></label>'
      +'<label class="f full"><span class="lbl">Task description</span><textarea id="tf-desc" maxlength="400" rows="2">'+esc(f.desc)+'</textarea></label>'
      +'<label class="f"><span class="lbl">Notes</span><input type="text" id="tf-notes" maxlength="200" value="'+esc(f.notes)+'"></label>'
      +'<label class="f"><span class="lbl">Due date (optional)</span><input type="date" id="tf-due" value="'+esc(f.due)+'"></label>'
      +'<div class="full"><button class="btn pri" data-tadd="1">Add entry</button></div></div>';
    h+='</section>'}
  /* overtime requests */
  var ol=otList(uid).slice().sort(function(x,y){return String(y.date).localeCompare(String(x.date))});
  if(own||ol.length){var o=S.otform||(S.otform={date:"",p:"",h:"",start:"",end:"",why:""});
    h+='<section class="sheet" id="otform"><h2>Overtime request</h2>';
    if(own&&prs.length)h+='<div class="form"><p class="full" style="margin:0;color:var(--muted);font-size:13px">Request approval before working overtime. Only approved overtime counts, and it is deducted from the project’s hours at double.</p>'
      +'<label class="f"><span class="lbl">Overtime date *</span><input type="date" id="of-date" value="'+esc(o.date)+'"></label>'
      +'<label class="f"><span class="lbl">Project *</span><select id="of-p">'+opt("",o.p,"Select project")+prs.map(function(p){return opt(p.id,o.p,(p.code?p.code+" · ":"")+p.name)}).join("")+'</select></label>'
      +'<label class="f"><span class="lbl">Requested hours *</span><input type="number" id="of-h" min="0" max="16" step="0.5" placeholder="3.0" value="'+esc(o.h)+'"></label>'
      +'<label class="f"><span class="lbl">Planned start – end (optional)</span><span style="display:flex;gap:8px"><input type="time" id="of-start" value="'+esc(o.start)+'" aria-label="Planned start"><input type="time" id="of-end" value="'+esc(o.end)+'" aria-label="Planned end"></span></label>'
      +'<label class="f full"><span class="lbl">Business justification * (at least 10 characters)</span><textarea id="of-why" maxlength="400" rows="2">'+esc(o.why)+'</textarea></label>'
      +'<div class="full"><button class="btn pri" data-otadd="1">Submit request</button></div></div>';
    h+=ol.length?'<div class="scroll" style="border-top:1px solid var(--line)"><table><thead><tr><th>Date</th><th>Project</th><th class="num">Requested</th><th class="num">Approved</th><th>Status</th><th>Reason</th><th></th></tr></thead><tbody>'+ol.map(function(x){var s=otStatus(uid,x),ap=otApp(uid,x.id);
      return '<tr><td class="mono">'+esc(x.date)+'</td><td>'+esc(pname(x.p))+'</td><td class="num">'+hrs(+x.h||0)+'</td><td class="num">'+(ap&&ap.status==="approved"?hrs(+ap.h||0):"—")+'</td><td><span class="chip '+OSTC[s][1]+'">'+OSTC[s][0]+'</span></td><td>'+esc(x.why)+'</td><td>'+(own&&s==="pending"?'<button class="btn sm" data-otcancel="'+esc(x.id)+'">Cancel</button>':"")+'</td></tr>'}).join("")+'</tbody></table></div>':'<div class="empty">No overtime requests yet.</div>';
    h+='</section>'}
  /* recent weeks */
  var wk=[];for(var i=0;i<8;i++){var w=wkShift(wkStart(new Date()),-i);if(tWeek(uid,w))wk.push(w)}
  if(wk.length)h+='<section class="sheet"><h2>Recent timesheets</h2><div class="scroll"><table><thead><tr><th>Week starting</th><th class="num">Total hours</th><th>Status</th><th>Team leader approval</th><th></th></tr></thead><tbody>'+wk.map(function(w){var s=tStatus(uid,w),x=tTotals(tWeek(uid,w).entries,w);
    return '<tr class="'+(w===S.week?"sel":"")+'"><td class="mono">'+esc(w)+'</td><td class="num">'+hrs(x.n)+'h</td><td>'+tChip(s==="approved"||s==="returned"?"submitted":s).replace("Awaiting approval","Submitted")+'</td><td>'+(s==="approved"?'<span class="chip good">Approved</span>':s==="returned"?'<span class="chip bad">Returned</span>':'<span class="chip">Pending</span>')+'</td><td><button class="btn sm" data-wkgo="'+esc(w)+'">Open</button></td></tr>'}).join("")+'</tbody></table></div></section>';
  /* approvals for leaders */
  if(c.eff==="leader"||c.eff==="management"){
    var list=c.scope.filter(function(s){return !s.vacant&&s.id!==c.seatId}),can=!c.preview&&S.me.canEdit;
    h+='<section class="sheet"><h2>Timesheet approvals · '+esc(wkLabel(S.week))+'</h2>';
    if(!list.length)h+='<div class="empty">Nobody reports into this view yet.</div>';
    else h+='<div class="scroll"><table><thead><tr><th>Name</th><th>Team</th><th>Status</th><th class="num">Hours</th><th></th></tr></thead><tbody>'+list.map(function(s){var u=uidOfSeat(s.id),ts=tStatus(u,S.week),tw=tWeek(u,S.week),x=tTotals(tw&&tw.entries,S.week);
      return '<tr class="'+(S.tsel===s.id?"sel":"")+'"><td><b>'+esc(s.name)+'</b><span class="t2">'+esc(s.title)+'</span></td><td>'+esc(s.team)+'</td><td>'+(u?tChip(ts):'<span class="chip">No account</span>')+'</td><td class="num">'+hrs(x.n)+'</td><td>'+(tw?'<button class="btn sm'+(ts==="submitted"?" pri":"")+'" data-topen="'+esc(s.id)+'">'+(ts==="submitted"?"Review":"Open")+'</button>':"")+'</td></tr>'}).join("")+'</tbody></table></div>';
    h+='</section>';
    var s=S.tsel&&S.roster[S.tsel];
    if(s&&inScope(c,s.id)){var u=uidOfSeat(s.id),tw=tWeek(u,S.week),ts=tStatus(u,S.week),aw=aWeek(u,S.week),tt=tTotals(tw&&tw.entries,S.week);
      h+='<section class="sheet" id="tdetail"><h2>'+esc(s.name)+' · '+esc(wkLabel(S.week))+'<span class="sp"></span>'+tChip(ts)+'<button class="btn sm" data-topen="">Close</button></h2>'+dayBoxes(tt)+entryTable((tw&&tw.entries)||[],false);
      if(c.preview)h+='<div class="actions"><span class="hint">Approving is switched off in preview.</span></div>';
      else if(can&&tw&&ts!=="draft")h+='<div class="pad rev" style="border-top:1px solid var(--line)"><label class="lbl" for="tnote">Comment</label><textarea id="tnote" maxlength="400">'+esc(aw&&aw.at>=tw.at?aw.note||"":"")+'</textarea></div><div class="actions"><button class="btn pri" data-tapp="approved">Approve week</button><button class="btn" data-tapp="returned">Return for correction</button><span class="hint">Approving deducts '+hrs(tt.n)+' h from the projects.</span></div>';
      else h+='<div class="actions"><span class="hint">Not submitted yet.</span></div>';
      h+='</section>'}
    var pend=[];list.forEach(function(s){var u=uidOfSeat(s.id);otList(u).forEach(function(o){pend.push({s:s,u:u,o:o,st:otStatus(u,o)})})});
    pend=pend.filter(function(x){return x.st==="pending"});
    h+='<section class="sheet"><h2>Overtime approvals</h2>'+(pend.length?'<div class="scroll"><table><thead><tr><th>Name</th><th>Date</th><th>Project</th><th>Reason</th><th class="num">Requested</th><th>Approve hours</th><th></th></tr></thead><tbody>'+pend.map(function(x){
      return '<tr><td><b>'+esc(x.s.name)+'</b></td><td class="mono">'+esc(x.o.date)+(x.o.start&&x.o.end?'<span class="t2">'+esc(x.o.start+"–"+x.o.end)+'</span>':"")+'</td><td>'+esc(pname(x.o.p))+'</td><td>'+esc(x.o.why)+'</td><td class="num">'+hrs(+x.o.h||0)+'</td><td><input type="number" class="th" style="margin:0" min="0" max="16" step="0.5" id="oa-'+esc(x.o.id)+'" value="'+esc(x.o.h)+'" aria-label="Hours to approve"'+(can?"":" disabled")+'></td><td>'+(can?'<button class="btn sm pri" data-otapp="approved" data-seat="'+esc(x.s.id)+'" data-oid="'+esc(x.o.id)+'">Approve</button> <button class="btn sm" data-otapp="rejected" data-seat="'+esc(x.s.id)+'" data-oid="'+esc(x.o.id)+'">Reject</button>':"")+'</td></tr>'}).join("")+'</tbody></table></div>':'<div class="empty">No overtime requests are waiting.</div>')+'</section>'}
  return h}

function collectT(){var f=S.tform;if(!f||!$("#tf-p"))return;f.date=$("#tf-date").value;f.p=$("#tf-p").value;f.cat=$("#tf-cat").value;f.task=$("#tf-task").value;f.start=$("#tf-start").value;f.end=$("#tf-end").value;f.h=$("#tf-h").value;f.sheet=$("#tf-sheet").value;f.desc=$("#tf-desc").value;f.notes=$("#tf-notes").value;f.due=$("#tf-due").value}
function collectOT(){var o=S.otform;if(!o||!$("#of-p"))return;o.date=$("#of-date").value;o.p=$("#of-p").value;o.h=$("#of-h").value;o.start=$("#of-start").value;o.end=$("#of-end").value;o.why=$("#of-why").value}
function mins(t){var a=String(t).split(":");return (+a[0])*60+(+a[1]||0)}
function newId(){return Date.now().toString(36)+Math.random().toString(36).slice(2,6)}
function myTimeDoc(){var c=ctx(),uid=S.me.id;if(c.preview||!uid||!c.mine||c.mine!==c.seatId||!S.db)return null;var d=clone(S.time[uid]);d.seat=c.mine;d.weeks=d.weeks||{};d.ot=d.ot||[];return d}
function putWeek(mut,msg){var d=myTimeDoc();if(!d)return;var st=tStatus(S.me.id,S.week);if(st==="submitted"||st==="approved"){toast("This week is locked.");return}
  var w=d.weeks[S.week]||{entries:[]};w.entries=w.entries||[];w.status="draft";if(mut(w)===false)return;w.at=new Date().toISOString();d.weeks[S.week]=w;
  write(function(){return S.db.doc("time/"+S.me.id).set(d)},msg)}
function addEntry(){collectT();var f=S.tform;if(!f)return;var h=+f.h;
  if(!f.p||!f.cat||!String(f.task).trim()){toast("Choose a project and category, and name the task.");return}
  if(!(h>0)||h>24){toast("Enter the hours worked, between 0 and 24.");return}
  putWeek(function(w){w.entries.push({id:newId(),date:f.date,p:f.p,cat:f.cat,task:f.task.trim().slice(0,120),start:f.start,end:f.end,h:h,sheet:f.sheet.trim().slice(0,60),desc:f.desc.trim().slice(0,400),notes:f.notes.trim().slice(0,200),due:f.due})},"Entry added.");
  S.tform={date:f.date,p:f.p,cat:f.cat,task:"",start:"",end:"",h:"",sheet:"",desc:"",notes:"",due:""}}
function addOT(){collectOT();var o=S.otform,d=myTimeDoc();if(!o||!d)return;var h=+o.h;
  if(!o.date||!o.p||!(h>0)||h>16){toast("Enter the overtime date, project and hours.");return}
  if(String(o.why).trim().length<10){toast("Explain why the overtime is needed, in at least 10 characters.");return}
  d.ot.push({id:newId(),date:o.date,p:o.p,h:h,start:o.start,end:o.end,why:o.why.trim().slice(0,400),at:new Date().toISOString()});S.otform=null;
  write(function(){return S.db.doc("time/"+S.me.id).set(d)},"Overtime request sent to your team leader.")}
function approveTime(seatId,status,note){var c=ctx(),uid=uidOfSeat(seatId),tw=tWeek(uid,S.week);if(c.preview||!S.me.canEdit||!uid||!tw||!inScope(c,seatId))return;
  var d=clone(S.approvals[uid]);d.seat=seatId;d.weeks=d.weeks||{};
  d.weeks[S.week]={status:status,note:String(note||"").slice(0,400),by:S.me.id,at:new Date().toISOString(),totals:tTotals(tw.entries,S.week).per};
  write(function(){return S.db.doc("approvals/"+uid).set(d)},status==="approved"?"Week approved and deducted from the projects.":"Week returned.")}
function approveOT(seatId,oid,status){var c=ctx(),uid=uidOfSeat(seatId);if(c.preview||!S.me.canEdit||!uid||!inScope(c,seatId))return;
  var o=otList(uid).filter(function(x){return x.id===oid})[0];if(!o)return;var inp=$("#oa-"+oid),h=Math.max(0,Math.min(16,+(inp?inp.value:o.h)||0));
  if(status==="approved"&&!(h>0)){toast("Enter the hours to approve.");return}
  var d=clone(S.approvals[uid]);d.seat=seatId;d.weeks=d.weeks||{};d.ot=d.ot||{};
  d.ot[oid]={status:status,h:status==="approved"?h:0,p:o.p,date:o.date,by:S.me.id,at:new Date().toISOString()};
  write(function(){return S.db.doc("approvals/"+uid).set(d)},status==="approved"?"Overtime approved: "+hrs(h)+" h, charged to the project at double.":"Overtime rejected.")}
function timeClick(t,d){
  if(d.tadd){addEntry();return true}
  if(d.trem){var id=d.trem;putWeek(function(w){w.entries=w.entries.filter(function(e){return e.id!==id})},"Entry removed.");return true}
  if(d.tsubmit){var dd=myTimeDoc();if(!dd||!dd.weeks[S.week]||!(dd.weeks[S.week].entries||[]).length)return true;dd.weeks[S.week].status="submitted";dd.weeks[S.week].at=new Date().toISOString();
    write(function(){return S.db.doc("time/"+S.me.id).set(dd)},"Week submitted for approval.");return true}
  if(d.tcopy){var prev=tWeek(S.me.id,wkShift(S.week,-1));if(!prev||!(prev.entries||[]).length){toast("The previous week has no entries to copy.");return true}
    putWeek(function(w){w.entries=prev.entries.map(function(e){var x=clone(e),a=e.date.split("-");x.id=newId();x.date=iso(new Date(+a[0],+a[1]-1,+a[2]+7));x.due="";return x})},"Copied from the previous week.");return true}
  if(d.wkgo){S.week=d.wkgo;S.tform=null;render();window.scrollTo(0,0);return true}
  if(d.otadd){addOT();return true}
  if(d.otcancel){var oc=d.otcancel,d2=myTimeDoc();if(!d2)return true;d2.ot=d2.ot.filter(function(x){return x.id!==oc});write(function(){return S.db.doc("time/"+S.me.id).set(d2)},"Request cancelled.");return true}
  if(d.otapp){approveOT(d.seat,d.oid,d.otapp);return true}
  return false}
function timeInput(t){
  if(t.closest&&t.closest("#tform")){collectT();if((t.id==="tf-start"||t.id==="tf-end")&&S.tform.start&&S.tform.end){var m=mins(S.tform.end)-mins(S.tform.start);if(m>0){S.tform.h=String(Math.round(m/15)/4);$("#tf-h").value=S.tform.h}}return true}
  if(t.closest&&t.closest("#otform")){collectOT();return true}
  return false}

/* ----- projects ----- */
function teamNames(){var t=[];seats().forEach(function(s){if(t.indexOf(s.team)<0&&s.team!=="Executive")t.push(s.team)});return t}
function cat(s){return s.team==="R&D"?"R&D":s.role==="leader"?"Team leaders":s.role==="management"?"Management":s.grade==="G8"?"Seniors":"Juniors and mid-level"}
var CATS=["Team leaders","Seniors","Juniors and mid-level","R&D"];
/* a person's role on one project: chosen on the project (anyone can be a senior on a project), otherwise from the organization chart */
var PROLE={leader:"Team leaders",senior:"Seniors",engineer:"Juniors and mid-level"};
function projCat(pr,s){var r=((pr&&pr.roles)||{})[s.id];return r&&PROLE[r]?PROLE[r]:cat(s)}
function canManage(c,pr){return !c.preview&&!!S.db&&!!S.me.canProj}
/* a team leader adds the submittals of their own department and records the results; the server checks the same rules */
function leadDept(c){var s=c.mine&&S.roster[c.mine];return !c.preview&&!!S.db&&S.me.role==="team_leader"&&s?s.team||"":""}
function canSub(c,pr,d){var t;return canManage(c,pr)||!!(t=leadDept(c))&&(!d||d.dept===t)}
/* added by this leader, not sent, not coded and not overdue: still theirs to change or delete */
function subOpen(c,d){return canManage(c,null)||!!c.mine&&d.by===c.mine&&!d.issued&&d.status!=="Issued"&&!d.code&&(!d.due||d.due>=iso(new Date()))}
/* ' disabled' for what a leader may not change: the name and department, and a plan value that is already set */
function subLock(c,d,k){return subOpen(c,d)?(k==="dept"&&!canManage(c,null)?" disabled":""):k==="name"||k==="dept"||d[k]?" disabled":""}
function lockNote(d){return '<p class="hint0" style="flex-basis:100%">The name'+(d.due?' and the due date were':' was')+' set in the project plan. To change '+(d.due?'them':'it')+', ask the project manager or document control.</p>'}
function subId(){return "s"+Date.now().toString(36)+Math.random().toString(36).slice(2,7)}
function byId(list,id){return (list||[]).filter(function(x){return x.id===id})[0]}
/* put a form's values on the current record: only what this person changed, so a change someone else saved meanwhile stays */
function onTop(cur,orig,v){var o=clone(cur);Object.keys(v).forEach(function(k){if(String((orig||{})[k]==null?"":orig[k])!==String(v[k]==null?"":v[k]))o[k]=v[k]});return o}
function budgetCells(pr){var u=used(pr.id),b=budgetTotal(pr),left=b-u.charged,pct=b?u.charged/b*100:0,cls=pct>=100?"bad":pct>=80?"warn":"good";
  return {u:u,left:left,meter:'<div class="meter"><i><b class="'+cls+'" style="width:'+Math.min(100,Math.round(pct))+'%"></b></i><span>'+hrs(left)+' h</span></div>'}}
function delivStats(pr){var d=pr.deliverables||[],done=d.filter(function(x){return x.status==="Issued"}).length,next=d.filter(function(x){return x.status!=="Issued"&&x.due}).map(function(x){return x.due}).sort()[0],cc=d.filter(function(x){return isBad(x.code)}).length;return {n:d.length,done:done,next:next,c:cc}}

function viewProjects(c){
  if(S.pedit)return projForm(c);
  var wide=c.eff&&c.eff!=="user";
  var list=projects().filter(function(pr){return c.eff==="management"||(c.seatId&&onProject(pr,c.seatId))||(c.eff==="leader"&&c.seat&&(pr.depts||[]).indexOf(c.seat.team)>=0)});
  var h='<section class="sheet"><h2>Projects<span class="sp"></span>'+(canManage(c,null)?'<button class="btn sm pri" data-pnew="1">New project</button>':"")+'</h2>';
  if(!list.length)h+='<div class="empty">'+(canManage(c,null)?"No projects yet. Create the first one to assign the team, hours and deliverables.":"You are not assigned to a project yet.")+'</div>';
  else h+='<div class="scroll"><table><thead><tr><th>Project</th><th>Project manager</th><th>Deliverables</th><th>Next due</th>'+(wide?'<th class="num">Budget</th><th class="num">Charged</th><th>Hours left</th>':"")+'<th></th></tr></thead><tbody>'+list.map(function(pr){var ds=delivStats(pr),pm=S.roster[pr.pm],b=budgetCells(pr);
    return '<tr class="'+(S.psel===pr.id?"sel":"")+(pr.status==="closed"?" vac":"")+'"><td><b>'+esc(pr.name)+'</b><span class="t2"><span class="mono">'+esc(pr.code||"")+'</span> '+esc((pr.depts||[]).join(", "))+(pr.status==="closed"?" · closed":"")+'</span></td><td>'+esc(pm?pm.name:"—")+'</td><td>'+ds.done+' / '+ds.n+(ds.c?' <span class="chip bad">'+ds.c+' coded '+esc(badCodes().join("/"))+'</span>':"")+'</td><td class="mono">'+esc(ds.next||"—")+'</td>'
      +(wide?'<td class="num">'+hrs(budgetTotal(pr))+'</td><td class="num">'+hrs(b.u.charged)+'</td><td>'+b.meter+'</td>':"")+'<td><button class="btn sm" data-popen="'+esc(pr.id)+'">Open</button></td></tr>'}).join("")+'</tbody></table></div>';
  h+='</section>';
  var pr=S.psel&&S.projects[S.psel];if(pr)h+=projDetail(c,pr,wide);
  if(c.eff==="management"){var g=cfg(),ro=canManage(c,null)?"":" disabled";
    h+='<section class="sheet"><h2>Rules</h2><div class="form"><label class="f"><span class="lbl">Points off per penalised drawing</span><input type="number" min="0" step="0.5" id="cf-c" value="'+g.c+'"'+ro+'></label><label class="f"><span class="lbl">Points off per BIM issue</span><input type="number" min="0" step="0.5" id="cf-b" value="'+g.b+'"'+ro+'></label><label class="f"><span class="lbl">Standard working week (hours)</span><input type="number" min="1" step="1" id="cf-w" value="'+g.wh+'"'+ro+'></label><label class="f"><span class="lbl">Review codes that take points off (comma separated; codes are A, B, C, D, Rejected)</span><input type="text" id="cf-codes" maxlength="60" value="'+esc(badCodes().join(", "))+'"'+ro+'></label><label class="f full"><span class="lbl">Timesheet task categories (comma separated)</span><input type="text" id="cf-cat" maxlength="600" value="'+esc(cats().join(", "))+'"'+ro+'></label><div style="align-self:end">'+(ro?"":'<button class="btn" data-csave="1">Save rules</button>')+'</div>'
     +'<p class="full" style="margin:0;color:var(--muted);font-size:13px">Points come off the monthly target attainment. A C-coded drawing counts against the department’s team leader and every member of that department on the project. A BIM issue counts against everyone on the project, the project manager and the COO.</p></div></section>'}
  return h}

function projDetail(c,pr,wide){
  var b=budgetCells(pr),ds=delivStats(pr),pm=S.roster[pr.pm],uid=uidOfSeat(c.seatId),mine=0;
  if(uid){var w=(S.approvals[uid]&&S.approvals[uid].weeks)||{};for(var k in w){if(w[k].status==="approved"&&w[k].totals&&w[k].totals[pr.id])mine+=(+w[k].totals[pr.id].n||0)}}
  var h='<section class="sheet" id="pdetail"><h2><span class="mono">'+esc(pr.code||"")+'</span> '+esc(pr.name)+'<span class="sp"></span>'+(canManage(c,pr)?'<button class="btn sm" data-pedit="'+esc(pr.id)+'">Edit project</button>':"")+(canDelete(c,pr)?'<button class="btn sm danger" data-pdel="'+esc(pr.id)+'">Delete project</button>':"")+'<button class="btn sm" data-popen="">Close</button></h2>';
  h+=ptabs(pr);
  if(S.ptab==="deliv")return h+delivTab(c,pr)+'</section>';
  if(S.ptab==="hours")return h+budgetBlock(c,pr)+'<h2 class="subh">Hours by department and task</h2>'+hoursTab(c,pr)+'</section>';
  if(S.ptab==="vo")return h+voTab(c,pr)+'</section>';
  if(S.ptab==="rfi")return h+window.RFIX.tab(c,pr.id)+'</section>';
  h+=wide?'<div class="tiles"><div><span class="lbl">Project hours</span><div class="big">'+hrs(budgetTotal(pr))+'</div></div><div><span class="lbl">Normal logged</span><div class="big">'+hrs(b.u.n)+'</div></div><div><span class="lbl">Overtime × 2</span><div class="big">'+hrs(b.u.o)+' → '+hrs(b.u.o*2)+'</div></div><div><span class="lbl">Hours left</span><div class="big" style="color:var(--'+(b.left<0?"bad":"ink")+')">'+hrs(b.left)+'</div></div></div>'
    :'<div class="tiles"><div><span class="lbl">Deliverables issued</span><div class="big">'+ds.done+' / '+ds.n+'</div></div><div><span class="lbl">My approved hours</span><div class="big">'+hrs(mine)+'</div></div><div><span class="lbl">Start</span><div class="big" style="font-size:16px">'+esc(pr.start||"—")+'</div></div><div><span class="lbl">Finish</span><div class="big" style="font-size:16px">'+esc(pr.end||"—")+'</div></div></div>';
  h+='<div class="form"><div><span class="lbl">Project manager</span>'+esc(pm?pm.name:"—")+'</div><div><span class="lbl">Departments</span>'+esc((pr.depts||[]).join(", ")||"—")+'</div><div><span class="lbl">Time</span><span class="mono">'+esc(pr.start||"—")+' → '+esc(pr.end||"—")+'</span></div><div><span class="lbl">Status</span>'+esc(pr.status==="closed"?"Closed":"Active")+'</div><div><span class="lbl">Client</span>'+esc(pr.client||"—")+'</div><div><span class="lbl">Project number · duration</span><span class="mono">'+esc(pr.number||"—")+' · '+esc(pr.days===""||pr.days==null?"—":pr.days+" days")+'</span></div><div class="full"><span class="lbl">Scope</span>'+esc(pr.scope||"—")+'</div>';
  CATS.forEach(function(ct){var m=(pr.members||[]).map(function(id){return S.roster[id]}).filter(function(s){return s&&projCat(pr,s)===ct});if(!m.length)return;
    h+='<div class="full"><span class="lbl">'+ct+'</span><div class="chips">'+m.map(function(s){return '<span class="chip">'+esc(s.name)+'</span>'}).join("")+'</div></div>'});
  h+='</div><div class="scroll"><table><thead><tr><th>Deliverable</th><th>Department</th><th>Due</th><th>Status</th><th>Review code</th></tr></thead><tbody>'+((pr.deliverables||[]).length?(pr.deliverables||[]).map(function(d){var late=d.status!=="Issued"&&d.due&&d.due<iso(new Date());
    return '<tr><td>'+esc(d.name)+'</td><td>'+esc(d.dept||"")+'</td><td class="mono"'+(late?' style="color:var(--bad)"':"")+'>'+esc(d.due||"—")+(late?" · late":"")+'</td><td>'+esc(d.status||"Planned")+'</td><td>'+(d.code?'<span class="chip '+(d.code==="C"?"bad":d.code==="A"?"good":"")+'">'+esc(d.code)+'</span> <span class="t2 mono" style="display:inline">'+esc(d.codeDate||"")+'</span>':"—")+'</td></tr>'}).join(""):'<tr><td colspan="5" style="color:var(--muted)">No deliverables listed yet.</td></tr>')+'</tbody></table></div>';
  if((pr.issues||[]).length)h+='<div class="scroll" style="border-top:1px solid var(--line)"><table><thead><tr><th>BIM issue</th><th>Date</th><th></th></tr></thead><tbody>'+pr.issues.map(function(i,n){return '<tr><td><span class="chip bad">BIM</span> '+esc(i.note||"")+'</td><td class="mono">'+esc(i.date||"")+'</td><td>'+(canManage(c,pr)?'<button class="btn sm" data-bimrem="'+n+'">Remove</button>':"")+'</td></tr>'}).join("")+'</tbody></table></div>';
  if(canManage(c,pr))h+='<div class="addrow pad"><input type="date" id="bim-date" value="'+iso(new Date())+'" aria-label="BIM issue date"><input type="text" id="bim-note" maxlength="240" placeholder="Record a BIM issue: what happened" style="flex:1 1 260px;min-width:0"><button class="btn sm" data-bimadd="1">Record BIM issue</button><span class="hint0">Takes points off everyone on the project, the project manager and the COO.</span></div>';
  return h+'</section>'}

/* ----- project form, department hour budgets, alerts, justifications and variation orders ----- */
var LEVELS=[75,85,95,100];
function addDays(s,n){if(!s)return "";var a=s.split("-");return iso(new Date(+a[0],+a[1]-1,+a[2]+n))}
function finishOf(start,days){return start&&+days>0?addDays(start,+days-1):""}
function seatByTitle(re){return seats().filter(function(s){return !s.vacant&&re.test(s.title||"")})[0]}
function deptLeader(d){return seats().filter(function(s){return s.team===d&&s.role==="leader"&&!s.vacant&&!/senior/i.test(s.title||"")})[0]||seats().filter(function(s){return s.team===d&&s.role==="leader"&&!s.vacant})[0]}
function pmoSeats(pr){var out=[];if(pr.pm)out.push(pr.pm);var m=seatByTitle(/Projects Delivery/i);if(m&&out.indexOf(m.id)<0)out.push(m.id);return out}
function execSeats(){return [seatByTitle(/Chief Operating Officer/i),seatByTitle(/Chief Executive Officer/i)].filter(Boolean).map(function(s){return s.id})}
function vos(pr){return pr.vos||[]}
function voHours(pr,dept){return vos(pr).filter(function(v){return v.status==="Approved"&&(dept==null||v.dept===dept)}).reduce(function(s,v){return s+(+v.hours||0)},0)}
function budgetTotal(pr){return (+pr.hours||0)+voHours(pr)}
function budgetDept(pr,d){return (+((pr.deptHours||{})[d])||0)+voHours(pr,d)}
/* Approved hours per department: approved weeks once, approved overtime twice. */
function deptUsed(pr){var out={};function add(d,n,o){var x=out[d]||(out[d]={n:0,o:0,charged:0});x.n+=n;x.o+=o;x.charged+=n+2*o}
  Object.keys(S.approvals).forEach(function(seat){var a=S.approvals[seat]||{},s=S.roster[(S.links[seat]||{}).seat||seat],d=s?s.team:"Unassigned";
    Object.keys(a.weeks||{}).forEach(function(w){var x=a.weeks[w];if(x.status==="approved"&&x.totals&&x.totals[pr.id])add(d,+x.totals[pr.id].n||0,0)});
    Object.keys(a.ot||{}).forEach(function(id){var x=a.ot[id];if(x.status==="approved"&&x.p===pr.id)add(d,0,+x.h||0)})});
  return out}
function pctBand(p){return p>=100?"bad":p>=85?"warn":p>=75?"acc":"good"}
function levelOf(p){var l=0;LEVELS.forEach(function(x){if(p>=x)l=x});return l}
function justs(pr){return ((S.projlog[pr.id]||{}).justifications)||[]}
/* A department over budget needs a justification from its team leader and from the PMO. */
function needsJust(pr,d){var used=(deptUsed(pr)[d]||{charged:0}).charged,b=budgetDept(pr,d);if(!b||used<=b)return null;
  var j=justs(pr).filter(function(x){return x.dept===d&&x.budget===b}),lead=deptLeader(d);
  return {leader:!j.some(function(x){return x.role==="leader"}),pmo:!j.some(function(x){return x.role==="pmo"}),leaderSeat:lead&&lead.id,used:used,budget:b}}
/* Alerts at 75, 85, 95 and 100% of the hours, for the people each one concerns. */
function projAlerts(seatId){var out=[];if(!seatId)return out;
  projects().forEach(function(pr){if(pr.status==="closed")return;var ex=execSeats(),pm=pmoSeats(pr),du=deptUsed(pr),tot=0;
    Object.keys(du).forEach(function(d){tot+=du[d].charged});
    var bt=budgetTotal(pr);if(bt){var p=tot/bt*100,l=levelOf(p);if(l&&(pm.indexOf(seatId)>=0||ex.indexOf(seatId)>=0))out.push({id:pr.id+"|*|"+l+"|"+bt,pr:pr,dept:"",level:l,pct:p,used:tot,budget:bt})}
    (pr.depts||[]).forEach(function(d){var b=budgetDept(pr,d);if(!b)return;var u=(du[d]||{charged:0}).charged,p=u/b*100,l=levelOf(p);if(!l)return;var ld=deptLeader(d);
      if((ld&&ld.id===seatId)||pm.indexOf(seatId)>=0||ex.indexOf(seatId)>=0)out.push({id:pr.id+"|"+d+"|"+l+"|"+b,pr:pr,dept:d,level:l,pct:p,used:u,budget:b})})});
  return out.sort(function(a,b){return b.pct-a.pct})}
function alertText(a){return (a.dept?a.dept+" on ":"")+(a.pr.code?a.pr.code+" ":"")+a.pr.name+" has used "+Math.round(a.pct)+"% of its hours ("+hrs(a.used)+" of "+hrs(a.budget)+" h)"+(a.level>=100?" — over budget.":".")}
function readAlerts(){try{return JSON.parse(localStorage.getItem("tr-alerts-read")||"{}")}catch(e){return {}}}
function markAlerts(ids){var r=readAlerts();ids.forEach(function(i){r[i]=1});try{localStorage.setItem("tr-alerts-read",JSON.stringify(r))}catch(e){}}

function projForm(c){
  var p=S.pedit,tn=teamNames(),inpost=seats().filter(function(s){return !s.vacant}),dep=p.depts||[];
  function inDept(s){return dep.indexOf(s.team)>=0}
  var sec=function(t){return '<h2 class="subh">'+t+'</h2>'};
  var fin=finishOf(p.start,p.days),alloc=dep.reduce(function(s,d){return s+(+((p.deptHours||{})[d])||0)},0);
  var h='<section class="sheet" id="pform"><h2>'+(p._new?"New project":"Edit project")+'</h2>'+sec("1 · Project")+'<div class="form">'
   +'<label class="f"><span class="lbl">Project name *</span><input type="text" id="pf-name" maxlength="120" value="'+esc(p.name||"")+'"></label>'
   +'<label class="f"><span class="lbl">Project code</span><input type="text" id="pf-code" maxlength="30" placeholder="AZ-27" value="'+esc(p.code||"")+'"></label>'
   +'<label class="f"><span class="lbl">Project number</span><input type="text" id="pf-number" maxlength="30" placeholder="2027-001" value="'+esc(p.number||"")+'"></label>'
   +'<label class="f"><span class="lbl">Client</span><input type="text" id="pf-client" maxlength="120" value="'+esc(p.client||"")+'"></label>'
   +'<label class="f full"><span class="lbl">Project scope</span><textarea id="pf-scope" maxlength="1500" rows="3">'+esc(p.scope||"")+'</textarea></label>'
   +'<label class="f"><span class="lbl">Start date</span><input type="date" id="pf-start" value="'+esc(p.start||"")+'"></label>'
   +'<label class="f"><span class="lbl">Duration (days)</span><input type="number" min="1" step="1" id="pf-days" value="'+esc(p.days==null?"":p.days)+'"></label>'
   +'<div class="full finish">'+(fin?'Finishes on <b class="mono">'+esc(fin)+'</b>':'Enter the start date and duration; the finish date is worked out for you.')+'</div>'
   +'<label class="f"><span class="lbl">Project manager</span><select id="pf-pm"><option value="">Choose…</option>'+inpost.filter(function(s){return s.role!=="user"||/project/i.test(s.title)}).map(function(s){return '<option value="'+esc(s.id)+'"'+(p.pm===s.id?" selected":"")+'>'+esc(s.name)+' — '+esc(s.title)+'</option>'}).join("")+'</select></label>'
   +'<label class="f"><span class="lbl">Status</span><select id="pf-status"><option value="active"'+(p.status!=="closed"?" selected":"")+'>Active</option><option value="closed"'+(p.status==="closed"?" selected":"")+'>Closed</option></select></label></div>';
  h+=sec("2 · Departments and hours")+'<div class="form"><div class="full"><span class="lbl">Departments on this project</span><div class="cks">'+tn.map(function(t){return '<label class="ck"><input type="checkbox" data-pd="'+esc(t)+'"'+(dep.indexOf(t)>=0?" checked":"")+'>'+esc(t)+'</label>'}).join("")+'</div></div>'
   +'<label class="f"><span class="lbl">Total hours of project *</span><input type="number" min="0" step="1" id="pf-hours" value="'+esc(p.hours==null?"":p.hours)+'"></label>'
   +'<div class="f"><span class="lbl">Allocated to departments</span><div class="alloc '+(+p.hours&&alloc!==+p.hours?"warnt":"")+'">'+hrs(alloc)+' of '+hrs(+p.hours||0)+' h'+(+p.hours&&alloc!==+p.hours?" — the department hours should add up to the total":"")+'</div></div>'
   +(dep.length?'<div class="full dh">'+dep.map(function(d){return '<label class="f"><span class="lbl">'+esc(d)+' hours</span><input type="number" min="0" step="1" data-ph="'+esc(d)+'" value="'+esc((p.deptHours||{})[d]==null?"":p.deptHours[d])+'"></label>'}).join("")+'</div>':'<p class="full hint0">Tick the departments first; then set the hours for each one.</p>')+'</div>';
  h+=sec("3 · Team")+'<div class="form">';
  if(!dep.length)h+='<p class="full hint0">Tick the departments first; the people of those departments appear here.</p>';
  else{
    /* one block per department: its team leaders, then seniors and engineers picked from that department's own lists */
    var roles=p.roles||{},mem=p.members||[],role=function(s){return roles[s.id]||(cat(s)==="Seniors"?"senior":"engineer")};
    dep.forEach(function(dn,di){var inD=inpost.filter(function(s){return s.team===dn}),leads=inD.filter(function(s){return cat(s)==="Team leaders"}),pool=inD.filter(function(s){return cat(s)!=="Team leaders"&&cat(s)!=="Management"}),
        free=pool.filter(function(s){return mem.indexOf(s.id)<0}),picked=function(r){return pool.filter(function(s){return mem.indexOf(s.id)>=0&&role(s)===r})};
      var picker=function(r,label,ph){var ch=picked(r);return '<div><span class="lbl">'+label+'</span><div class="addrow"><select id="pf-'+r+'-'+di+'" aria-label="'+esc(label+" — "+dn)+'"><option value="">'+ph+'</option>'+free.map(function(s){return '<option value="'+esc(s.id)+'">'+esc(s.name)+' — '+esc(s.title)+'</option>'}).join("")+'</select><button class="btn sm" data-tmadd="'+r+'|'+di+'">Add</button></div>'
        +'<div class="chips">'+ch.map(function(s){return '<span class="chip pick">'+esc(s.name)+' <button type="button" data-tmrem="'+esc(s.id)+'" aria-label="Remove '+esc(s.name)+'">×</button></span>'}).join("")+(ch.length?"":'<span class="t2">Nobody chosen yet.</span>')+'</div></div>'};
      h+='<div class="full tmdept"><h3>'+esc(dn)+'</h3><div class="tmgrid"><div><span class="lbl">Team leader</span><div class="cks">'+(leads.length?leads.map(function(s){return '<label class="ck"><input type="checkbox" data-pm="'+esc(s.id)+'"'+(mem.indexOf(s.id)>=0?" checked":"")+'>'+esc(s.name)+'</label>'}).join(""):'<span class="t2">No team leader in post.</span>')+'</div></div>'
        +(pool.length?picker("senior","Seniors","Choose a senior…")+picker("engineer","Engineers (junior and mid-level)","Choose an engineer…"):'<div><span class="t2">No other staff in post in '+esc(dn)+'.</span></div>')+'</div></div>'});
    h+='<p class="full hint0">Each department has its own lists. The role is for this project only: a mid-level engineer can be the senior on one project and an engineer on another, without changing their job card or grade.</p>';
  }
  h+='</div>'+sec("4 · Deliverables")+'<div class="scroll"><table><thead><tr><th>Deliverable / drawing</th><th>Department</th><th>Due date</th><th>Duration (working days)</th><th>Hours</th><th></th></tr></thead><tbody>'
   +(p.deliverables||[]).map(function(d,i){return '<tr><td><input class="rowin" type="text" maxlength="140" data-di="'+i+'" data-df="name" value="'+esc(d.name||"")+'" aria-label="Deliverable name"></td><td><select data-di="'+i+'" data-df="dept" aria-label="Department">'+[""].concat(dep.length?dep:tn).map(function(o){return '<option'+(o===(d.dept||"")?" selected":"")+'>'+esc(o)+'</option>'}).join("")+'</select></td><td><input type="date" data-di="'+i+'" data-df="due" value="'+esc(d.due||"")+'" aria-label="Due date"></td><td><input type="number" min="1" step="1" class="num6" data-di="'+i+'" data-df="days" placeholder="auto" value="'+esc(d.days||"")+'" aria-label="Duration in working days"></td><td><input type="number" min="0" step="1" class="num6" data-di="'+i+'" data-df="hours" placeholder="auto" value="'+esc(d.hours||"")+'" aria-label="Hours"></td><td><button class="btn sm" data-prem="deliverables" data-idx="'+i+'">Remove</button></td></tr>'}).join("")
   +'</tbody></table></div><div class="pad"><button class="btn sm" data-padd="deliverables">Add deliverable</button> <span class="hint0">Duration and hours are optional: left on “auto”, each deliverable is worked on from the previous due date, with an equal share of the department’s hours. They drive the Year plan. Issue dates and review codes are recorded later in the Deliverable tracker.</span></div>'+importBox("pf");
  return h+'<div class="actions"><button class="btn pri" data-psave="1">Save project</button><button class="btn" data-pcancel="1">Cancel</button></div></section>'}

function collectForm(){var p=S.pedit,f=$("#pform");if(!p||!f)return;
  p.name=$("#pf-name").value.trim();p.code=$("#pf-code").value.trim();p.number=$("#pf-number").value.trim();p.client=$("#pf-client").value.trim();p.scope=$("#pf-scope").value.trim();
  p.start=$("#pf-start").value;p.days=$("#pf-days").value===""?"":Math.max(1,Math.round(+$("#pf-days").value||1));p.end=finishOf(p.start,p.days);
  p.hours=$("#pf-hours").value===""?"":Math.max(0,+$("#pf-hours").value||0);p.pm=$("#pf-pm").value;p.status=$("#pf-status").value;
  p.depts=[];f.querySelectorAll("[data-pd]").forEach(function(x){if(x.checked)p.depts.push(x.dataset.pd)});
  p.deptHours=p.deptHours||{};f.querySelectorAll("[data-ph]").forEach(function(x){p.deptHours[x.dataset.ph]=x.value===""?"":Math.max(0,+x.value||0)});
  var keep=(p.members||[]).filter(function(id){var s=S.roster[id];return s&&p.depts.indexOf(s.team)>=0});
  f.querySelectorAll("[data-pm]").forEach(function(x){var i=keep.indexOf(x.dataset.pm);if(x.checked&&i<0)keep.push(x.dataset.pm);if(!x.checked&&i>=0)keep.splice(i,1)});
  p.members=keep;
  f.querySelectorAll("[data-di]").forEach(function(x){var d=(p.deliverables||[])[+x.dataset.di];if(d)d[x.dataset.df]=x.value});
  f.querySelectorAll("[data-ii]").forEach(function(x){var d=(p.issues||[])[+x.dataset.ii];if(d)d[x.dataset.if]=x.value})}
function saveProject(){var c=ctx();collectForm();var p=S.pedit;if(!p)return;
  if(!p.name){toast("Give the project a name.");return}
  if(!canManage(c,null)){toast("Your role cannot save projects.");return}
  if(!p.start||!p.days){toast("Enter the start date and the duration in days.");return}
  if(!(+p.hours>0)){toast("Enter the total hours of the project.");return}
  var today=iso(new Date()),dh={};(p.depts||[]).forEach(function(d){dh[d]=+((p.deptHours||{})[d])||0});
  var doc={id:p.id,name:p.name,code:p.code||"",number:p.number||"",client:p.client||"",scope:p.scope||"",start:p.start,days:+p.days,end:finishOf(p.start,p.days),
    depts:p.depts||[],hours:+p.hours,deptHours:dh,pm:p.pm||"",status:p.status==="closed"?"closed":"active",members:p.members||[],roles:(function(){var r={};(p.members||[]).forEach(function(id){var x=(p.roles||{})[id];if(x)r[id]=x});return r})(),vos:p.vos||[],
    deliverables:(p.deliverables||[]).filter(function(d){return String(d.name||"").trim()}).map(function(d){return {id:d.id||subId(),by:d.by||"",name:d.name.trim(),dept:d.dept||"",due:d.due||"",status:d.status||"Planned",issued:d.issued||"",rev:d.rev||"",code:d.code||"",codeDate:d.codeDate||"",comments:d.comments||"",action:d.action||"",start:d.start||"",days:+d.days>0?Math.round(+d.days):"",hours:+d.hours>0?Math.round(+d.hours):"",sub:d.sub||"",type:d.type||"",items:d.items||[]}}),
    issues:(p.issues||[]).filter(function(x){return String(x.note||"").trim()}).map(function(x){return {date:x.date||today,note:x.note.trim()}}),
    updatedBy:S.me.id,updatedAt:new Date().toISOString()};
  S.pedit=null;S.psel=doc.id;
  /* if the save fails, reopen the form with everything that was typed */
  write(function(){return S.db.doc("projects/"+doc.id).set(doc).catch(function(e){if(!S.pedit){S.pedit=p;render()}throw e})},"Project saved.",S.pmark)}

/* ----- Hours tab: budget by department, alerts and justifications ----- */
function budgetBlock(c,pr){
  var du=deptUsed(pr),tot=0,deps=(pr.depts||[]).slice();Object.keys(du).forEach(function(d){tot+=du[d].charged;if(deps.indexOf(d)<0)deps.push(d)});
  var bt=budgetTotal(pr),pt=bt?tot/bt*100:0,vo=voHours(pr);
  var h='<div class="tiles"><div><span class="lbl">Total hours (with approved VOs)</span><div class="big">'+hrs(bt)+'</div>'+(vo?'<p class="hint0">'+hrs(+pr.hours||0)+' + '+hrs(vo)+' from VOs</p>':"")+'</div><div><span class="lbl">Used so far</span><div class="big">'+hrs(tot)+'</div><p class="hint0">approved timesheets, overtime × 2</p></div><div><span class="lbl">Left</span><div class="big" style="color:var(--'+(bt-tot<0?"bad":"ink")+')">'+hrs(bt-tot)+'</div></div><div><span class="lbl">Used</span>'+gauge(pt)+'</div></div>';
  h+='<div class="scroll"><table><thead><tr><th>Department</th><th class="num">Budget h</th><th class="num">Normal h</th><th class="num">Overtime h</th><th class="num">Used h</th><th>Progress</th><th>Status</th></tr></thead><tbody>'+deps.map(function(d){var x=du[d]||{n:0,o:0,charged:0},b=budgetDept(pr,d),p=b?x.charged/b*100:0,nj=needsJust(pr,d);
    return '<tr><td><b>'+esc(d)+'</b>'+(voHours(pr,d)?'<span class="t2">incl. '+hrs(voHours(pr,d))+' h from VOs</span>':"")+'</td><td class="num">'+hrs(b)+'</td><td class="num">'+hrs(x.n)+'</td><td class="num">'+hrs(x.o)+'</td><td class="num">'+hrs(x.charged)+'</td><td>'+(b?'<div class="meter"><i><b class="'+pctBand(p)+'" style="width:'+Math.min(100,Math.round(p))+'%"></b></i><span>'+Math.round(p)+'%</span></div>':'<span class="t2">No budget set</span>')+'</td><td>'+(nj?'<span class="chip bad">Over budget</span>'+((nj.leader||nj.pmo)?'<span class="t2">Waiting for '+[nj.leader?"team leader":"",nj.pmo?"PMO":""].filter(Boolean).join(" and ")+' justification</span>':'<span class="t2">Justified</span>'):b&&p>=75?'<span class="chip '+pctBand(p)+'">'+levelOf(p)+'% reached</span>':'<span class="chip good">On track</span>')+'</td></tr>'}).join("")+'</tbody></table></div>';
  var over=deps.map(function(d){return [d,needsJust(pr,d)]}).filter(function(x){return x[1]}),pmo=pmoSeats(pr),can=!c.preview&&!!S.db;
  over.forEach(function(x){var d=x[0],nj=x[1],isLead=c.mine&&nj.leaderSeat===c.mine,isPmo=c.mine&&pmo.indexOf(c.mine)>=0,role=isLead&&nj.leader?"leader":isPmo&&nj.pmo?"pmo":"";
    if(role&&can)h+='<div class="justbox"><b>'+esc(d)+' is over its hours ('+hrs(nj.used)+' of '+hrs(nj.budget)+' h).</b> As '+(role==="leader"?"the department’s team leader":"the PMO")+', explain why and what happens next.<textarea id="jt-'+esc(d)+'" rows="2" maxlength="800" placeholder="Reason for the extra hours, and the plan"></textarea><button class="btn sm pri" data-just="'+esc(d)+'" data-role="'+role+'">Send justification</button></div>'});
  var js=justs(pr);if(js.length)h+='<h2 class="subh">Justifications</h2><div class="scroll"><table><thead><tr><th>Date</th><th>Department</th><th>From</th><th>At</th><th>Reason</th></tr></thead><tbody>'+js.slice().reverse().map(function(j){var s=S.roster[j.seat];return '<tr><td class="mono">'+esc(String(j.at).slice(0,10))+'</td><td>'+esc(j.dept)+'</td><td>'+esc(s?s.name:"—")+'<span class="t2">'+(j.role==="pmo"?"PMO":"Team leader")+'</span></td><td class="mono">'+hrs(j.used)+' / '+hrs(j.budget)+' h</td><td>'+esc(j.text)+'</td></tr>'}).join("")+'</tbody></table></div>';
  return h}
function gauge(p){var v=Math.max(0,Math.min(100,p)),cls=pctBand(p);return '<div class="gauge '+cls+'"><i style="width:'+v+'%"></i>'+LEVELS.map(function(l){return '<s style="left:'+Math.min(l,99.5)+'%" title="'+l+'%"></s>'}).join("")+'</div><div class="big" style="font-size:18px">'+Math.round(p)+'%</div>'}
function saveJust(pr,d,role){var t=$("#jt-"+d);if(!t||!t.value.trim()){toast("Write the reason first.");return}var nj=needsJust(pr,d);if(!nj)return;
  var doc=clone(S.projlog[pr.id]);doc.justifications=doc.justifications||[];doc.justifications.push({dept:d,role:role,seat:ctx().mine,text:t.value.trim().slice(0,800),used:nj.used,budget:nj.budget,at:new Date().toISOString()});
  write(function(){return S.db.doc("projlog/"+pr.id).set(doc)},"Justification sent.")}

/* ----- Variation orders ----- */
/* deleting a project: Admin and executives, or the project's own manager */
function canDelete(c,pr){return canManage(c,pr)&&(S.me.role==="admin"||S.me.role==="executive"||(S.me.role==="pm"&&pr.pm&&pr.pm===c.mine))}
function delProject(t,id){var pr=S.projects[id];if(!pr)return;
  if(t.dataset.sure!=="1"){t.dataset.sure="1";t.textContent="Click again to delete “"+pr.name+"” for good";setTimeout(function(){if(t.isConnected){t.dataset.sure="";t.textContent="Delete project"}},6000);return}
  S.psel=null;S.pedit=null;write(function(){return S.db.doc("projects/"+id).delete()},"Project “"+pr.name+"” deleted.")}
function canApproveVO(){return S.me.role==="admin"||S.me.role==="executive"}
function voTab(c,pr){
  var can=canManage(c,pr),list=vos(pr).slice().sort(function(a,b){return String(b.date).localeCompare(String(a.date))}),deps=pr.depts||[];
  var h='<div class="tiles"><div><span class="lbl">Original hours</span><div class="big">'+hrs(+pr.hours||0)+'</div></div><div><span class="lbl">Approved VO hours</span><div class="big">+'+hrs(voHours(pr))+'</div></div><div><span class="lbl">Total now</span><div class="big">'+hrs(budgetTotal(pr))+'</div></div><div><span class="lbl">Pending VOs</span><div class="big">'+list.filter(function(v){return v.status==="Pending"}).length+'</div></div></div>';
  h+='<div class="scroll"><table><thead><tr><th>VO</th><th>Date</th><th>Department</th><th>Description and reason</th><th class="num">Hours</th><th>Status</th><th></th></tr></thead><tbody>'+(list.length?list.map(function(v){var cls=v.status==="Approved"?"good":v.status==="Rejected"?"bad":"warn";
    return '<tr><td><b class="mono">'+esc(v.no||"")+'</b></td><td class="mono">'+esc(v.date||"")+'</td><td>'+esc(v.dept||"Whole project")+'</td><td>'+esc(v.desc||"")+'</td><td class="num">+'+hrs(+v.hours||0)+'</td><td><span class="chip '+cls+'">'+esc(v.status)+'</span>'+(v.decidedBy&&S.roster[v.decidedBy]?'<span class="t2">'+esc(S.roster[v.decidedBy].name)+'</span>':"")+'</td><td>'+(v.status==="Pending"&&canApproveVO()&&!c.preview?'<button class="btn sm pri" data-vodec="Approved" data-vo="'+esc(v.id)+'">Approve</button> <button class="btn sm" data-vodec="Rejected" data-vo="'+esc(v.id)+'">Reject</button>':"")+(can&&v.status==="Pending"?' <button class="btn sm" data-voedit="'+esc(v.id)+'">Edit</button> <button class="btn sm" data-vorem="'+esc(v.id)+'">Remove</button>':"")+'</td></tr>'}).join(""):'<tr><td colspan="7" style="color:var(--muted)">No variation orders yet.</td></tr>')+'</tbody></table></div>';
  if(can)h+='<h2 class="subh">New variation order</h2><div class="form"><label class="f"><span class="lbl">VO number</span><input type="text" id="vo-no" maxlength="30" placeholder="VO-01"></label><label class="f"><span class="lbl">Date</span><input type="date" id="vo-date" value="'+iso(new Date())+'"></label>'
    +'<label class="f"><span class="lbl">Department</span><select id="vo-dept"><option value="">Whole project</option>'+deps.map(function(d){return '<option>'+esc(d)+'</option>'}).join("")+'</select></label><label class="f"><span class="lbl">Extra hours</span><input type="number" min="1" step="1" id="vo-hours"></label>'
    +'<label class="f full"><span class="lbl">Description and reason (what changed in the scope)</span><textarea id="vo-desc" rows="3" maxlength="1000"></textarea></label><div class="full"><button class="btn pri" data-voadd="1">Submit VO</button> <span class="hint0">'+(canApproveVO()?"You can approve it straight after.":"The CEO or COO approves it; the hours are added to the budget once approved.")+'</span></div></div>';
  return h}
function saveVOs(pr,mut,msg){var doc=clone(pr);doc.vos=doc.vos||[];if(mut(doc.vos)===false)return;doc.updatedBy=S.me.id;doc.updatedAt=new Date().toISOString();write(function(){return S.db.doc("projects/"+doc.id).set(doc)},msg)}
function voClick(t,d){var pr=S.psel&&S.projects[S.psel];if(!pr)return false;
  if(d.vorem){if(t.dataset.sure!=="1"){t.dataset.sure="1";t.textContent="Confirm remove";return true}var rid=d.vorem;saveVOs(pr,function(a){var i=a.map(function(x){return x.id}).indexOf(rid);if(i<0||a[i].status!=="Pending")return false;a.splice(i,1)},"VO removed.");return true}
  if(d.voedit){var ev=vos(pr).filter(function(x){return x.id===d.voedit})[0];if(!ev)return true;S.voedit=ev.id;$("#vo-no").value=ev.no||"";$("#vo-date").value=ev.date||"";$("#vo-dept").value=ev.dept||"";$("#vo-hours").value=ev.hours||"";$("#vo-desc").value=ev.desc||"";
    var b=$("[data-voadd]");if(b)b.textContent="Save changes to "+(ev.no||"this VO");$("#vo-desc").focus();return true}
  if(d.voadd){var h=+$("#vo-hours").value,desc=$("#vo-desc").value.trim();if(!(h>0)||!desc){toast("Enter the extra hours and the reason.");return true}
    if(S.voedit){var eid=S.voedit;S.voedit=null;saveVOs(pr,function(a){var x=a.filter(function(y){return y.id===eid})[0];if(!x||x.status!=="Pending")return false;x.no=$("#vo-no").value.trim();x.date=$("#vo-date").value||x.date;x.dept=$("#vo-dept").value;x.hours=h;x.desc=desc.slice(0,1000)},"VO updated.");return true}
    var v={id:newId(),no:$("#vo-no").value.trim(),date:$("#vo-date").value||iso(new Date()),dept:$("#vo-dept").value,hours:h,desc:desc.slice(0,1000),status:"Pending",by:ctx().mine||"",at:new Date().toISOString()};
    saveVOs(pr,function(a){a.push(v)},"VO submitted.");return true}
  if(d.vodec){var id=d.vo;saveVOs(pr,function(a){var v=a.filter(function(x){return x.id===id})[0];if(!v)return false;v.status=d.vodec;v.decidedBy=ctx().mine||"";v.decidedAt=new Date().toISOString()},d.vodec==="Approved"?"VO approved: hours added to the budget.":"VO rejected.");return true}
  if(d.just){saveJust(pr,d.just,d.role);return true}
  return false}
function formClick(t,d){
  if(d.tmadd){collectForm();var tr=d.tmadd.split("|"),v=$("#pf-"+tr[0]+"-"+tr[1]).value;if(!v){toast("Choose a person from the list.");return true}if(S.pedit.members.indexOf(v)<0)S.pedit.members.push(v);S.pedit.roles=S.pedit.roles||{};S.pedit.roles[v]=tr[0];render();return true}
  if(d.tmrem){collectForm();S.pedit.members=S.pedit.members.filter(function(x){return x!==d.tmrem});if(S.pedit.roles)delete S.pedit.roles[d.tmrem];render();return true}
  return false}


/* ----- deliverables from an Excel (.xlsx) or CSV sheet ----- */
function importBox(k,pre){return '<div class="addrow pad imp"><span class="lbl" style="flex-basis:100%">Upload deliverables or a submittal register (Excel)</span>'+(pre||"")+'<input type="file" id="dimp-'+k+'" accept=".xlsx,.xlsm,.csv,.xls" aria-label="Deliverables sheet"><button class="btn sm pri" data-dimp="'+k+'">Import sheet</button><button class="btn sm" data-dtpl="1">Download template</button><span class="hint0">Simple list: Deliverable, Department, Due date. Submittal register: one row per drawing or document with its Submittal No. Re-uploading updates existing rows.</span></div>'}
function xDate(v){var d=xDay(v),m=d&&new Date(d+"T00:00:00Z");return m&&!isNaN(m)&&m.toISOString().slice(0,10)===d?d:""}
function xDay(v){v=String(v==null?"":v).trim();if(!v)return "";
  var mo=v.match(/^(\d{1,2})[\s\-\/.]([A-Za-z]{3,})[\s\-\/.,]+(\d{2,4})$/),MM={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
  if(mo&&MM[mo[2].slice(0,3).toLowerCase()])return (mo[3].length===2?"20"+mo[3]:mo[3])+"-"+("0"+MM[mo[2].slice(0,3).toLowerCase()]).slice(-2)+"-"+("0"+mo[1]).slice(-2);
  mo=v.match(/^([A-Za-z]{3,})[\s\-\/.]+(\d{1,2}),?[\s\-\/.]+(\d{4})$/);if(mo&&MM[mo[1].slice(0,3).toLowerCase()])return mo[3]+"-"+("0"+MM[mo[1].slice(0,3).toLowerCase()]).slice(-2)+"-"+("0"+mo[2]).slice(-2);
  if(/^\d+(\.\d+)?$/.test(v)){var n=+v;if(n>20000&&n<80000){var d=new Date(Date.UTC(1899,11,30)+Math.round(n)*864e5);return d.toISOString().slice(0,10)}return ""}
  var m=v.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/);if(m)return m[1]+"-"+("0"+m[2]).slice(-2)+"-"+("0"+m[3]).slice(-2);
  m=v.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})$/);if(m){var y=m[3].length===2?"20"+m[3]:m[3];return y+"-"+("0"+m[2]).slice(-2)+"-"+("0"+m[1]).slice(-2)}
  var t=new Date(v);return isNaN(t)?"":iso(t)}
var DEPT_ABBR={a:"Architecture",ar:"Architecture",arc:"Architecture",arch:"Architecture",architectural:"Architecture",s:"Structural",st:"Structural",str:"Structural",stru:"Structural",structure:"Structural",
  m:"MEP",me:"MEP",mep:"MEP",mech:"MEP",mechanical:"MEP",e:"MEP",el:"MEP",elec:"MEP",electrical:"MEP",p:"MEP",pl:"MEP",plumbing:"MEP",fire:"MEP",ff:"MEP",hvac:"MEP"};
function xDept(v,list){v=String(v||"").trim().toLowerCase();if(!v)return "";var tn=teamNames();var ab=DEPT_ABBR[v.replace(/[^a-z]/g,"")];if(ab&&tn.indexOf(ab)>=0)return ab;
  var hit=tn.filter(function(t){return t.toLowerCase()===v})[0]||tn.filter(function(t){return t.toLowerCase().indexOf(v)===0||v.indexOf(t.toLowerCase())===0})[0]||tn.filter(function(t){return t.toLowerCase().slice(0,3)===v.slice(0,3)})[0];
  return hit||""}
function sheetDeliverables(rows){
  var hi=-1,col={};
  for(var i=0;i<Math.min(rows.length,40)&&hi<0;i++){var r=(rows[i]||[]).map(function(x){return String(x==null?"":x).replace(/\s+/g," ").trim().toLowerCase()});
    /* a "title" or "description" column is the name; a "No." / "number" / "ref" column next to it is put in front of the name */
    r.forEach(function(x,j){if(col.title==null&&/title|description/.test(x))col.title=j;else if(col.num==null&&/(drawing|document|doc|dwg|deliverable|sheet)\.? ?(no|number|#|ref|code)|^ref|^no\.?$|^dwg ?no/.test(x))col.num=j});
    r.forEach(function(x,j){if(j===col.title||j===col.num)return;if(col.name==null&&/deliverable|drawing|title|^name|document|description|^item/.test(x))col.name=j;else if(col.dept==null&&/department|discipline|dept/.test(x))col.dept=j;
      else if(col.codeDate==null&&/code date|review date/.test(x))col.codeDate=j;else if(col.days==null&&/duration|days/.test(x))col.days=j;else if(col.hours==null&&/hour|man-?h/.test(x))col.hours=j;else if(col.start==null&&/start/.test(x))col.start=j;else if(col.due==null&&/due|planned|target/.test(x))col.due=j;else if(col.issued==null&&/issue|sent|submi/.test(x))col.issued=j;
      else if(col.comments==null&&/comment|remark/.test(x))col.comments=j;else if(col.action==null&&/action/.test(x))col.action=j;else if(col.rev==null&&/^rev/.test(x))col.rev=j;else if(col.code==null&&/code|status code/.test(x))col.code=j;else if(col.status==null&&/status/.test(x))col.status=j});
    if(col.title!=null){if(col.name!=null&&col.num==null)col.num=col.name;col.name=col.title}else if(col.name==null&&col.num!=null){col.name=col.num;col.num=null}
    if(col.name!=null&&(col.dept!=null||col.due!=null))hi=i;else col={}}
  if(hi<0)return null;
  var out=[];rows.slice(hi+1).forEach(function(r){r=r||[];var name=String(r[col.name]==null?"":r[col.name]).replace(/\s+/g," ").trim(),no=col.num==null?"":String(r[col.num]==null?"":r[col.num]).trim();if(!name&&!no)return;if(no&&name.indexOf(no)<0)name=no+(name?" — "+name:"");
    var g=function(k){return col[k]==null?"":String(r[col[k]]==null?"":r[col[k]]).trim()};
    var code=CODES.filter(function(c){return c.toLowerCase()===g("code").toLowerCase()})[0]||"",issued=xDate(g("issued")),st=["Planned","In progress","Issued"].filter(function(s){return s.toLowerCase()===g("status").toLowerCase()})[0]||(issued?"Issued":"Planned");
    out.push({name:name.slice(0,140),dept:xDept(g("dept")),due:xDate(g("due")),status:st,issued:st==="Issued"?issued:"",rev:g("rev").slice(0,10),code:code,codeDate:code?(xDate(g("codeDate"))||iso(new Date())):"",comments:g("comments").slice(0,1500),action:ACTIONS.filter(function(x){return x.toLowerCase()===g("action").toLowerCase()})[0]||ACTION_OF[code]||"",start:xDate(g("start")),days:+g("days")>0?Math.round(+g("days")):"",hours:+g("hours")>0?Math.round(+g("hours")):""})});
  return out}
function importDeliverables(k){var inp=$("#dimp-"+k),f=inp&&inp.files&&inp.files[0];if(!f){toast("Choose the Excel or CSV file first.");return}
  if(!window.PAYX||!window.PAYX.readSheet){toast("The sheet reader is not available.");return}
  if(/\.xls$/i.test(f.name)){toast("This is an old Excel 97-2003 file (.xls). In Excel choose File → Save As → Excel Workbook (.xlsx), then import that file.");return}
  (window.PAYX.readSheets?window.PAYX.readSheets(f):window.PAYX.readSheet(f).then(function(r){return [r]})).then(function(sheets){var list=null;sheets.some(function(rows){list=sheetSubmittals(rows)||sheetDeliverables(rows);return list&&list.length});
    if(!list){toast("No header row found. The sheet needs a “Deliverable” (or “Drawing title” / “Document”) column and a “Department” or “Due date” column in its first 40 rows. Download the template to see the layout.");return}
    if(!list.length){toast("The sheet has no deliverable rows.");return}
    if(list.length>2000){toast("That sheet has "+list.length+" submittals; import up to 2,000 at a time.");return}
    var noDept=list.filter(function(d){return !d.dept}).length,msg=list.length+(list.some(function(d){return d.sub})?" submittal":" deliverable")+(list.length>1?"s":"")+" imported"+(noDept?" ("+noDept+" without a recognised department)":"")+".";
    if(k==="pf"){collectForm();S.pedit.deliverables=(S.pedit.deliverables||[]).filter(function(d){return String(d.name||"").trim()}).concat(list);render();toast(msg+" Press “Save project” at the bottom to keep them.");return}
    var pr=k==="gd"?S.projects[($("#gd-imp-p")||{}).value]:S.psel&&S.projects[S.psel];if(!pr){toast(k==="gd"?"Choose the project to upload into.":"Open the project first.");return}
    var res;saveDeliv(pr,function(a){res=mergeDeliv(a,list,ctx());if(!(res.added+res.updated))return false},"");setTimeout(function(){toast((res?res.added+" new, "+res.updated+" updated"+(res.items?" · "+res.items+" drawings and documents":"")+(res.other?" · "+res.other+" of other departments left out":"")+(res.kept?" · "+res.kept+" due date"+(res.kept>1?"s":"")+" kept as planned":""):msg)+" in "+pr.name+".")},50)})
    .catch(function(e){toast("The file could not be read ("+(e&&e.message||"unknown error")+"). Save it as .xlsx or .csv and try again.")})
  .catch(function(){toast("Could not read that file. Save it as .xlsx or .csv and try again.")})}
function delivTemplate(){if(window.MODX&&window.MODX.csv)window.MODX.csv("deliverables-template.csv",["Deliverable","Department","Start date","Duration (days)","Hours","Due date","Status","Sent date","Revision","Review code","Code date","Comments","Review action"],[["A-101 Ground floor plan","Architecture","","10","160","2027-02-15","Planned","","","","","",""],["S-201 Slab reinforcement","Structural","","","","2027-03-01","Issued","2027-02-27","R00","B","2027-03-05","Update the rebar notes","Proceed with comments"]])}
function projClick(t,d){
  if(d.dimp){importDeliverables(d.dimp);return true}
  if(d.dtpl){delivTemplate();return true}
  if(d.stpl){subTemplate();return true}
  if(d.bimadd||d.bimrem!=null){var pr0=S.psel&&S.projects[S.psel];if(!pr0)return true;var doc0=clone(pr0);doc0.issues=doc0.issues||[];
    if(d.bimadd){var nt=$("#bim-note").value.trim();if(!nt){toast("Describe the BIM issue first.");return true}doc0.issues.push({date:$("#bim-date").value||iso(new Date()),note:nt.slice(0,240)})}
    else{if(!d.sure){d.sure="1";t.textContent="Confirm remove";return true}doc0.issues.splice(+d.bimrem,1)}
    doc0.updatedBy=S.me.id;doc0.updatedAt=new Date().toISOString();write(function(){return S.db.doc("projects/"+doc0.id).set(doc0)},d.bimadd?"BIM issue recorded.":"BIM issue removed.");return true}
  if(formClick(t,d))return true;
  if(delivClick(t,d))return true;
  if(voClick(t,d))return true;
  if(d.wk){var w=wkShift(S.week,+d.wk);if(w<=wkStart(new Date())){S.week=w;S.tform=null;render()}return true}
  if(timeClick(t,d))return true;
  if(d.topen!==undefined){S.tsel=d.topen||null;render();var e=$("#tdetail");if(e)e.scrollIntoView({block:"start"});return true}
  if(d.tapp){var n=$("#tnote")?$("#tnote").value:"";if(d.tapp==="returned"&&!n.trim()){toast("Add a comment so the engineer knows what to correct.");return true}approveTime(S.tsel,d.tapp,n);return true}
  if(d.popen!==undefined){S.psel=d.popen||null;S.dedit=null;render();var e2=$("#pdetail");if(e2)e2.scrollIntoView({block:"start"});return true}
  if(d.pdel){delProject(t,d.pdel);return true}
  if(d.pnew){S.pmark=null;S.pedit={_new:true,id:"p"+Date.now().toString(36),name:"",code:"",scope:"",depts:[],hours:"",deptHours:{},pm:"",start:"",days:"",end:"",status:"active",members:[],deliverables:[],issues:[],vos:[]};render();return true}
  if(d.pedit){var pr=S.projects[d.pedit];if(pr){S.pedit=clone(pr);S.pmark=S.db.mark?S.db.mark():null;S.pedit.deliverables=S.pedit.deliverables||[];S.pedit.issues=S.pedit.issues||[];render()}return true}
  if(d.padd){collectForm();S.pedit[d.padd].push(d.padd==="issues"?{date:iso(new Date()),note:""}:{name:"",dept:"",due:"",status:"Planned"});render();return true}
  if(d.prem){collectForm();S.pedit[d.prem].splice(+d.idx,1);render();return true}
  if(d.psave){saveProject();return true}
  if(d.pcancel){S.pedit=null;render();return true}
  if(d.csave){var cc=Math.max(0,+$("#cf-c").value||0),bb=Math.max(0,+$("#cf-b").value||0),ww=Math.max(1,+$("#cf-w").value||40);
    var ct=$("#cf-cat").value.split(",").map(function(x){return x.trim()}).filter(Boolean).slice(0,30);
    write(function(){return S.db.doc("config/main").set({cPenalty:cc,bimPenalty:bb,weekHours:ww,categories:ct,penaltyCodes:$("#cf-codes").value.split(",").map(function(x){x=x.trim();return CODES.filter(function(c){return c.toLowerCase()===x.toLowerCase()})[0]}).filter(Boolean)})},"Rules saved.");return true}
  return false}
function projInput(t){
  if(timeInput(t))return true;
  if(t.closest&&t.closest("#pform")){collectForm();return true}
  return false}


/* ----- project tabs: deliverables and code tracker, hours breakdown ----- */
var CODES=["A","B","C","D","Rejected"];
/* Review codes that take KPI points off; set under Projects, Rules. */
function badCodes(){var c=S.config.main&&S.config.main.penaltyCodes;return c&&c.length?c:["C"]}
function isBad(code){return badCodes().indexOf(code)>=0}
function ptabs(pr){var cur=S.ptab||"overview";return '<nav class="ptabs" aria-label="Project sections">'+[["overview","Overview"],["deliv","Deliverable tracker"],["hours","Hours and budget"],["vo","Variation orders"],["rfi","RFIs"+(window.RFIX.open(pr.id)?" ("+window.RFIX.open(pr.id)+")":"")]].map(function(x){return '<a href="#projects" data-ptab="'+x[0]+'"'+(x[0]===cur?' aria-current="page"':"")+'>'+x[1]+'</a>'}).join("")+'</nav>'}
/* Who a C code on this deliverable counts against: the department's team leader and that department's members on the project. */
function hitBy(pr,d){return seats().filter(function(s){return !s.vacant&&s.team===d.dept&&((pr.members||[]).indexOf(s.id)>=0||s.role==="leader")})}
/* Figures the KPI cards can use: first-time-right = reviewed drawings coded A or B; on time = issued on or before the due date. */
function delivKpi(team,period,onlyProject){var r={coded:0,ok:0,c:0,issued:0,ontime:0};
  projects().forEach(function(pr){if(onlyProject&&pr.id!==onlyProject)return;(pr.deliverables||[]).forEach(function(d){if(team&&d.dept!==team)return;
    if(d.code&&(!period||String(d.codeDate||"").slice(0,7)===period)){var its=itemsOf(d).filter(function(x){return x.code});
      if(its.length)its.forEach(function(x){r.coded++;if(x.code==="A"||x.code==="B")r.ok++;if(isBad(x.code))r.c++});else{r.coded++;if(d.code==="A"||d.code==="B")r.ok++;if(isBad(d.code))r.c++}}
    if(d.status==="Issued"&&d.issued&&(!period||String(d.issued).slice(0,7)===period)){r.issued++;if(!d.due||d.issued<=d.due)r.ontime++}})});
  r.ftr=r.coded?Math.round(r.ok/r.coded*100):null;r.ot=r.issued?Math.round(r.ontime/r.issued*100):null;return r}
/* engineers receive only the projects they are on, so a department figure from them is partial */
function allProjects(){return S.me.role!=="engineer"}
function kpiHint(seat,k){var n=String(k.name||"").toLowerCase(),s;
  if(n.indexOf("first-time-right")>=0){s=delivKpi(seat.team,S.period);if(s.coded)return '<p><b>'+(allProjects()?"From project deliverables":"From the projects you are on")+':</b> '+s.ftr+'% first-time-right ('+s.ok+' of '+s.coded+' drawings and documents reviewed in '+esc(plabel(S.period))+' coded A or B'+(s.c?", "+s.c+" coded C":"")+').</p>'}
  if(n.indexOf("on time")>=0){s=delivKpi(seat.team,S.period);if(s.issued)return '<p><b>'+(allProjects()?"From project deliverables":"From the projects you are on")+':</b> '+s.ot+'% on time ('+s.ontime+' of '+s.issued+' deliverables issued in '+esc(plabel(S.period))+' met their due date).</p>'}
  return ""}
function codeChip(d){return d.code?'<span class="chip '+(isBad(d.code)||d.code==="D"||d.code==="Rejected"?"bad":d.code==="A"?"good":"warn")+'">'+esc(d.code)+'</span>':'<span class="chip">Not reviewed</span>'}
function delivTab(c,pr){
  var ds=pr.deliverables||[],add=canSub(c,pr),mine=leadDept(c),today=iso(new Date()),g=cfg(),tn=teamNames();
  var late=ds.filter(function(d){return d.status!=="Issued"&&d.due&&d.due<today}).length,issued=ds.filter(function(d){return d.status==="Issued"}).length;
  var h='<div class="tiles"><div><span class="lbl">Issued</span><div class="big">'+issued+' / '+ds.length+'</div></div><div><span class="lbl">Issued on time</span><div class="big">'+ds.filter(function(d){return d.status==="Issued"&&(!d.due||!d.issued||d.issued<=d.due)}).length+' / '+issued+'</div></div><div><span class="lbl">Overdue or issued late</span><div class="big" style="color:var(--'+(late?"bad":"ink")+')">'+(late+ds.filter(function(d){return d.status==="Issued"&&d.due&&d.issued&&d.issued>d.due}).length)+'</div></div><div><span class="lbl">Review codes</span><div class="chips">'
    +CODES.map(function(x){var n=ds.filter(function(d){return d.code===x}).length;return '<span class="chip '+(n&&(isBad(x)||x==="D"||x==="Rejected")?"bad":"")+'">'+x+' · '+n+'</span>'}).join("")+'<span class="chip">None · '+ds.filter(function(d){return !d.code}).length+'</span></div></div></div>';
  function sel(v,opts){return opts.map(function(o){return '<option'+(o===(v||"")?" selected":"")+'>'+esc(o)+'</option>'}).join("")}
  h+='<div class="scroll"><table><thead><tr><th>Deliverable / drawing</th><th>Department</th><th>Due</th><th>Issued</th><th>Status</th><th>Code</th><th>KPI effect</th><th></th></tr></thead><tbody>';
  if(!ds.length)h+='<tr><td colspan="8" style="color:var(--muted)">No deliverables yet.'+(add?" Add the first one below.":"")+'</td></tr>';
  ds.forEach(function(d){var can=canSub(c,pr,d),lk=function(k){return subLock(c,d,k)};
    if(S.dedit===d.id&&can){h+='<tr class="sel"><td colspan="8"><div class="form" style="padding:6px 0">'
      +'<label class="f"><span class="lbl">Deliverable / drawing</span><input type="text" id="de-name" maxlength="140" value="'+esc(d.name||"")+'"'+lk("name")+'></label>'
      +'<label class="f"><span class="lbl">Department</span><select id="de-dept"'+lk("dept")+'>'+sel(d.dept,[""].concat(tn))+'</select></label>'
      +'<label class="f"><span class="lbl">Due date</span><input type="date" id="de-due" value="'+esc(d.due||"")+'"'+lk("due")+'></label>'
      +'<label class="f"><span class="lbl">Duration (working days)</span><input type="number" min="1" step="1" id="de-days" placeholder="auto" value="'+esc(d.days||"")+'"'+lk("days")+'></label>'
      +'<label class="f"><span class="lbl">Hours</span><input type="number" min="0" step="1" id="de-hours" placeholder="auto" value="'+esc(d.hours||"")+'"'+lk("hours")+'></label>'
      +'<label class="f"><span class="lbl">Status</span><select id="de-status">'+sel(d.status||"Planned",["Planned","In progress","Issued"])+'</select></label>'
      +'<label class="f"><span class="lbl">Issued date</span><input type="date" id="de-issued" value="'+esc(d.issued||"")+'"></label>'
      +'<label class="f"><span class="lbl">Revision</span><input type="text" id="de-rev" maxlength="10" placeholder="R00" value="'+esc(d.rev||"")+'"></label>'
      +'<label class="f"><span class="lbl">Review code</span><select id="de-code">'+sel(d.code,[""].concat(CODES))+'</select></label>'
      +'<label class="f"><span class="lbl">Code date</span><input type="date" id="de-codeDate" value="'+esc(d.codeDate||"")+'"></label>'
      +'<label class="f"><span class="lbl">Review action</span><select id="de-action">'+sel(d.action,[""].concat(ACTIONS))+'</select></label>'
      +'<label class="f full"><span class="lbl">Reviewer comments</span><textarea id="de-comments" rows="2" maxlength="1500">'+esc(d.comments||"")+'</textarea></label>'
      +'<div class="full"><button class="btn pri" data-dsave="'+esc(d.id)+'">Save</button> <button class="btn" data-dedit="">Cancel</button> '+(subOpen(c,d)?'<button class="btn" data-drem="'+esc(d.id)+'">Remove</button> ':lockNote(d))+'<span style="color:var(--muted);font-size:13px">Code '+esc(badCodes().join(" or "))+' takes '+g.c+' points off the department’s team leader and team for the month of the code date.</span></div></div></td></tr>';return}
    var lateRow=d.status!=="Issued"&&d.due&&d.due<today,missed=d.status==="Issued"&&d.due&&d.issued&&d.issued>d.due,hit=isBad(d.code)?hitBy(pr,d):[];
    h+='<tr><td><b>'+esc(d.name)+'</b>'+(d.rev?'<span class="t2 mono">'+esc(d.rev)+'</span>':"")+'</td><td>'+esc(d.dept||"—")+'</td><td class="mono"'+(lateRow?' style="color:var(--bad)"':"")+'>'+esc(d.due||"—")+(lateRow?" · late":"")+'</td><td class="mono"'+(missed?' style="color:var(--bad)"':"")+'>'+esc(d.issued||"—")+(missed?" · after due":"")+'</td><td>'+esc(d.status||"Planned")+'</td><td>'+codeChip(d)+(d.codeDate?'<span class="t2 mono">'+esc(d.codeDate)+'</span>':"")+'</td>'
      +'<td>'+(hit.length?'<span style="color:var(--bad)">−'+g.c+' pts each</span><span class="t2">'+esc(hit.map(function(s){return s.name}).join(", "))+' · '+esc(plabel(String(d.codeDate).slice(0,7)))+'</span>':isBad(d.code)?'<span class="t2">No one in '+esc(d.dept||"this department")+' is on the project</span>':"—")+'</td><td>'+(can?'<button class="btn sm" data-dedit="'+esc(d.id)+'">Update</button>':"")+'</td></tr>'});
  h+='</tbody></table></div>';
  if(add&&S.dedit==null)h+='<div class="actions"><button class="btn pri" data-dadd="1">Add deliverable</button><span class="hint">Record each drawing’s due date, issue date and the reviewer’s code here.'+(mine?" You can add and update "+esc(mine)+" only.":"")+'</span></div>'+importBox("tr");
  var depts=[];ds.forEach(function(d){if(d.dept&&depts.indexOf(d.dept)<0)depts.push(d.dept)});
  if(depts.length)h+='<h2 style="font:600 13px var(--cond);letter-spacing:.08em;text-transform:uppercase;margin:0;padding:10px 16px;border-block:1px solid var(--line);color:var(--muted)">Link to KPIs · this project, all dates</h2><div class="scroll"><table><thead><tr><th>Department</th><th class="num">Reviewed</th><th>First-time-right (A or B)</th><th class="num">Issued</th><th>Issued on time</th><th class="num">C codes</th><th class="num">Points off per person</th></tr></thead><tbody>'+depts.map(function(t){var s=delivKpi(t,null,pr.id);
    return '<tr><td><b>'+esc(t)+'</b></td><td class="num">'+s.coded+'</td><td>'+meter(s.ftr)+'</td><td class="num">'+s.issued+'</td><td>'+meter(s.ot)+'</td><td class="num">'+s.c+'</td><td class="num">'+(s.c?"−"+hrs(s.c*g.c):"0")+'</td></tr>'}).join("")+'</tbody></table></div><div class="pad" style="color:var(--muted);font-size:13px">These figures also appear on the KPI cards: “First-time-right” and “on time” KPIs show the month’s result from all projects, and each C code is deducted from the monthly score automatically.</div>';
  return h}
function hoursTab(c,pr){
  var rows=[],ds={},ts={},ppl={},n=0;
  Object.keys(S.time).forEach(function(u){var seat=S.roster[(S.links[u]||{}).seat||u],t=S.time[u]||{};Object.keys(t.weeks||{}).forEach(function(w){var wk=t.weeks[w],st=tStatus(u,w);if(st==="draft"||st==="returned")return;
    (wk.entries||[]).forEach(function(e){if(e.p!==pr.id)return;var h=+e.h||0,dep=seat?seat.team:"Unassigned",key=e.cat+"|"+e.task;n+=h;ppl[u]=1;
      if(!ds[dep])ds[dep]={n:0,o:0,p:{}};ds[dep].n+=h;ds[dep].p[u]=1;
      if(!ts[key])ts[key]={cat:e.cat,task:e.task,n:0,p:{}};ts[key].n+=h;ts[key].p[u]=1})})});
  var u2=used(pr.id),ot=0;
  Object.keys(S.approvals).forEach(function(u){var a=S.approvals[u]||{},seat=S.roster[(S.links[u]||{}).seat||u],dep=seat?seat.team:"Unassigned";Object.keys(a.ot||{}).forEach(function(id){var x=a.ot[id];if(x.status==="approved"&&x.p===pr.id){ot+=+x.h||0;if(!ds[dep])ds[dep]={n:0,o:0,p:{}};ds[dep].o+=+x.h||0;ds[dep].p[u]=1;ppl[u]=1}})});
  var h='<div class="tiles"><div><span class="lbl">Total hours</span><div class="big">'+hrs(n+ot)+'h</div></div><div><span class="lbl">Working hours</span><div class="big">'+hrs(n)+'h</div></div><div><span class="lbl">Overtime hours</span><div class="big">'+hrs(ot)+'h</div></div><div><span class="lbl">Team size</span><div class="big">'+Object.keys(ppl).length+'</div></div></div>';
  var dk=Object.keys(ds),tk=Object.keys(ts).sort(function(a,b){return ts[b].n-ts[a].n});
  if(!dk.length)return h+'<div class="empty">No submitted hours on this project yet.</div>';
  h+='<div class="scroll"><table><thead><tr><th>Department</th><th class="num">Engineers</th><th class="num">Total hours</th><th class="num">Working hours</th><th class="num">Overtime hours</th><th class="num">OT %</th></tr></thead><tbody>'+dk.map(function(d){var x=ds[d],tt=x.n+x.o;return '<tr><td><b>'+esc(d)+'</b></td><td class="num">'+Object.keys(x.p).length+'</td><td class="num">'+hrs(tt)+'h</td><td class="num">'+hrs(x.n)+'h</td><td class="num">'+hrs(x.o)+'h</td><td class="num">'+(tt?Math.round(x.o/tt*100):0)+'%</td></tr>'}).join("")+'</tbody></table></div>';
  h+='<div class="scroll" style="border-top:1px solid var(--line)"><table><thead><tr><th>Task</th><th>Category</th><th class="num">Engineers</th><th class="num">Working hours</th></tr></thead><tbody>'+tk.map(function(k){var x=ts[k];return '<tr><td>'+esc(x.task)+'</td><td>'+esc(x.cat)+'</td><td class="num">'+Object.keys(x.p).length+'</td><td class="num">'+hrs(x.n)+'h</td></tr>'}).join("")+'</tbody></table></div>';
  return h+'<div class="pad" style="color:var(--muted);font-size:13px">Counts submitted and approved timesheets and approved overtime that your role can see. Charged to the project so far (approved only, overtime at double): '+hrs(u2.charged)+' h.</div>'}
function saveDeliv(pr,mut,msg){var doc=clone(pr);doc.deliverables=doc.deliverables||[];if(mut(doc.deliverables)===false)return;doc.updatedBy=S.me.id;doc.updatedAt=new Date().toISOString();S.dedit=null;
  write(function(){return S.db.doc("projects/"+doc.id).set(doc)},msg)}
function dropDeliv(pr,id,msg){saveDeliv(pr,function(a){var x=byId(a,id);if(!x)return false;a.splice(a.indexOf(x),1)},msg)}
function delivClick(t,d){
  var pr=S.psel&&S.projects[S.psel];
  if(d.ptab){S.ptab=d.ptab;S.dedit=null;render();return true}
  if(!pr)return false;
  if(d.dedit!==undefined){S.dedit=d.dedit||null;S.dorig=clone(byId(pr.deliverables,S.dedit)||null);render();return true}
  if(d.dadd){var cd=ctx(),mt=leadDept(cd),nd={id:subId(),name:"New deliverable",dept:mt||(pr.depts||[])[0]||"",due:"",status:"Planned",issued:"",rev:"",code:"",codeDate:""};if(mt)nd.by=cd.mine;
    saveDeliv(pr,function(a){a.push(nd)},"Deliverable added. Update its details.");S.dedit=nd.id;S.dorig=clone(nd);return true}
  if(d.drem){if(!d.sure){d.sure="1";t.textContent="Confirm remove";return true}dropDeliv(pr,d.drem,"Deliverable removed.");return true}
  if(d.dsave){var i=d.dsave,o0=byId(pr.deliverables,i),name=$("#de-name").value.trim();if(!name){toast("Name the deliverable.");return true}
    var today=iso(new Date()),v={name:name,dept:$("#de-dept").value,due:$("#de-due").value,status:$("#de-status").value,issued:$("#de-issued").value,rev:$("#de-rev").value.trim(),code:$("#de-code").value,codeDate:$("#de-codeDate").value,comments:$("#de-comments").value.trim().slice(0,1500),action:$("#de-action").value||ACTION_OF[$("#de-code").value]||"",days:+$("#de-days").value>0?Math.round(+$("#de-days").value):"",hours:+$("#de-hours").value>0?Math.round(+$("#de-hours").value):""};
    if(!o0){toast("Someone else removed this deliverable.");S.dedit=null;render();return true}
    if(v.status==="Issued"&&!v.issued)v.issued=today;if(v.status!=="Issued")v.issued="";
    if(v.code&&!v.codeDate)v.codeDate=today;if(!v.code)v.codeDate="";
    v=onTop(o0,S.dorig,v);saveDeliv(pr,function(a){a[a.indexOf(byId(a,i))]=v},isBad(v.code)?"Saved. Code "+v.code+" is deducted from "+(v.dept||"the department")+"’s KPI scores for "+plabel(v.codeDate.slice(0,7))+".":"Deliverable saved.");return true}
  return false}



/* ---------- Fill KPIs: a guided, one-person-at-a-time way for managers to enter results ---------- */
/* Who I fill KPIs for, from the organization chart: my direct reports, plus the direct reports of anyone
   who delegated their approvals to me for today. The top seat also records its own results. */
function delegFrom(c){if(!c.mine)return [];var today=iso(new Date());return Object.keys(S.delegations||{}).filter(function(f){var d=S.delegations[f]||{};return d.to===c.mine&&(d.start||"")<=today&&today<=(d.end||"9999")&&S.roster[f]})}
function respSeats(c){var out=[],seen={};function add(s,via){if(s&&!seen[s.id]&&s.id!==c.mine){seen[s.id]=1;out.push({s:s,via:via})}}
  if(!c.mine)return out;
  var ord=seats().filter(function(s){return !s.vacant}).concat(seats().filter(function(s){return s.vacant}));
  ord.forEach(function(s){var m=lineMgr(s);if(m&&m.id===c.mine)add(s,"")});
  delegFrom(c).forEach(function(f){ord.forEach(function(s){var m=lineMgr(s);if(m&&m.id===f)add(s,f)})});
  return out}
function hasDue(s){return kpisOf(s).some(function(k){return isDue(k,S.period)})}
function fillQueue(c){var list=respSeats(c).map(function(x){return x.s}).filter(function(s){return !s.vacant&&canFill(c,s.id)&&hasDue(s)});
  if(c.mine&&canFill(c,c.mine)&&!S.roster[c.mine].manager&&hasDue(S.roster[c.mine]))list=[S.roster[c.mine]].concat(list);
  return list}
/* a small summary of a team leader's own team: who they fill for, and how far they got */
function subTeam(s){var kids=reportsOf(s.id).filter(function(x){return !x.vacant&&hasDue(x)});if(!kids.length)return null;
  var n={final:0,draft:0,none:0};kids.forEach(function(k){var st=statusOf(k.id,S.period);n[st==="final"?"final":st==="draft"?"draft":"none"]++});return {kids:kids,n:n}}
function orgPanel(c,q){
  var me=c.mine&&S.roster[c.mine],resp=respSeats(c),qi={};q.forEach(function(s){qi[s.id]=1});
  function node(s,via){var st=statusOf(s.id,S.period),due=hasDue(s),click=qi[s.id],sub=s.vacant?null:subTeam(s);
    var cls="on-"+(s.vacant?"vac":!due?"nodue":st==="final"?"final":st==="draft"?"draft":"none")+(s.id===S.fq?" cur":"");
    var badge=s.vacant?'<span class="chip">Vacant</span>':!due?'<span class="chip">Nothing due</span>':statChip(st);
    var inner='<span class="av '+(st==="final"&&due?"good":st==="draft"?"warn":"")+'">'+(s.vacant?"–":st==="final"&&due?"✓":esc(initials(s.name)))+'</span><span class="on-t"><b>'+esc(s.vacant?"Vacant seat":s.name)+'</b><span class="t2">'+esc(s.title)+'</span>'+badge+(via?'<span class="t2">for '+esc(S.roster[via].name)+' (delegated)</span>':s.manager&&s.manager!==c.mine&&S.roster[s.manager]&&S.roster[s.manager].vacant?'<span class="t2">you cover: '+esc(S.roster[s.manager].title)+' is vacant</span>':"")+'</span>';
    var h='<li class="on '+cls+'">'+(click?'<button type="button" data-fq="'+esc(s.id)+'">'+inner+'</button>':'<div>'+inner+'</div>');
    if(sub)h+='<details class="on-sub"><summary>Fills for '+sub.kids.length+' · <span class="ok">'+sub.n.final+' final</span>'+(sub.n.draft?' · '+sub.n.draft+' draft':"")+(sub.n.none?' · <span class="bad">'+sub.n.none+' not started</span>':"")+'</summary><ul>'+sub.kids.map(function(k){return '<li>'+esc(k.name)+' '+statChip(statusOf(k.id,S.period))+'</li>'}).join("")+'</ul></details>';
    return h+'</li>'}
  var fin=q.filter(function(s){return statusOf(s.id,S.period)==="final"}).length,pct=q.length?Math.round(fin/q.length*100):0;
  var h='<section class="sheet fillhead"><h2>Fill KPIs · '+esc(plabel(S.period))+'<span class="sp"></span><span class="hint0">'+fin+' of '+q.length+' done</span></h2><div class="pad"><div class="gauge '+(pct>=100?"good":"acc")+'"><i style="width:'+pct+'%"></i></div>';
  h+='<div class="org">';
  if(me)h+='<div class="org-me"><span class="av big">'+esc(initials(me.name))+'</span><div><b>'+esc(me.name)+'</b><span class="t2">'+esc(me.title)+' · '+esc(me.team)+'</span>'
    +(qi[me.id]?'<button class="btn sm" data-fq="'+esc(me.id)+'">Record my own results</button>':"")+'</div></div>';
  h+=resp.length?'<ul class="org-kids">'+resp.map(function(x){return node(x.s,x.via)}).join("")+'</ul>':'<p class="hint0">Nobody reports to you on the organization chart, so there are no KPIs for you to fill. If that is wrong, ask HR to correct the reporting line under Setup and organisation.</p>';
  h+='</div><p class="hint0">You fill the KPIs of the people who report <b>directly</b> to you on the organization chart. Each team leader below you fills their own team’s KPIs; open “Fills for …” to see how far they are. Your typing is saved as a draft automatically, and nobody sees the result until you press Finalise.</p></div></section>';
  return h}
function initials(n){return String(n||"").replace(/^(Eng\.|Dr\.|Arch\.)\s*/,"").split(/\s+/).slice(0,2).map(function(x){return x.charAt(0)}).join("").toUpperCase()}
function suggest(seat,k){var out=[],prev=entryOf(seat.id,shift(S.period,-1)),pv=prev&&prev.vals&&prev.vals[k.k];
  var n=String(k.name||"").toLowerCase(),s;
  if(n.indexOf("first-time-right")>=0){s=delivKpi(seat.team,S.period);if(s.coded)out.push(["From projects",s.ftr])}
  if(n.indexOf("on time")>=0){s=delivKpi(seat.team,S.period);if(s.issued)out.push(["From projects",s.ot])}
  if(pv&&pv.a!=null)out.push(["Last month",pv.a]);
  return out}
function viewFill(c){
  if(!S.fillInit){S.fillInit=true;if(new Date().getDate()<=10&&S.period===curPeriod()&&shift(S.period,-1)>=FIRST)S.period=shift(S.period,-1)}
  var q=fillQueue(c);
  if(!q.length)return orgPanel(c,q)+(respSeats(c).length?'<section class="sheet"><div class="empty">No KPIs are due for your direct reports in '+esc(plabel(S.period))+'. Use the arrows at the top to change the month.</div></section>':"");
  if(!S.fq||!q.some(function(s){return s.id===S.fq})){var first=q.filter(function(s){return statusOf(s.id,S.period)!=="final"})[0]||q[0];S.fq=first.id}
  var h=orgPanel(c,q);
  var s=S.roster[S.fq],st=statusOf(s.id,S.period),e=entryOf(s.id,S.period),editable=st!=="final",key=s.id+"|"+S.period;
  if(S.draftKey!==key||!S.dirty){S.draft=clone(e&&e.vals);S.draftKey=key;S.dirty=false;S.draftMark=S.db&&S.db.draftMark?S.db.draftMark():null}
  var vals=editable?S.draft:((e&&e.vals)||{}),sc=score(s,vals,S.period),due=kpisOf(s).filter(function(k){return isDue(k,S.period)}),
    done=due.filter(function(k){var v=vals[k.k];return v&&v.a!=null&&!isNaN(v.a)}).length,idx=q.indexOf(s);
  h+='<section class="sheet fillcard"><div class="fc-top"><span class="av big">'+esc(initials(s.name))+'</span><div class="fc-who"><b>'+esc(s.name)+'</b><span class="t2">'+esc(s.title)+' · '+esc(s.team)+'</span><span class="t2">'+statChip(st)+' '+done+' of '+due.length+' KPIs filled</span></div>'
    +'<div class="fc-score"><span class="lbl">Score so far</span><b class="'+(sc==null?"":sc>=90?"good":sc>=70?"warn":"bad")+'">'+(sc==null?"—":Math.round(sc)+"%")+'</b></div></div>';
  h+=due.map(function(k,i){var v=vals[k.k]||{},a=v.a==null?null:+v.a,stt=kstat(k,a),sg=editable?suggest(s,k):[],w=wOf(k,S.period);
    var inp;
    if(!editable)inp='<b class="fk-val">'+(k.op==="yn"?gradeText(a):a==null?"—":esc(a)+" "+esc(k.unit||""))+'</b>';
    else if(k.op==="yn")inp=gradeInput(k,a);
    else inp='<div class="fk-in"><input type="number" step="any" inputmode="decimal" data-k="'+esc(k.k)+'" data-f="a" value="'+(a==null?"":esc(a))+'" placeholder="Result" aria-label="Result for '+esc(k.name)+'"><span class="mono">'+esc(k.unit||"")+'</span></div>';
    return '<div class="fk'+(a!=null?" filled":"")+'"><div class="fk-n"><span class="fk-i">'+(i+1)+'</span><div><b>'+esc(k.name)+'</b><span class="t2">Target '+tgt(k)+(w&&(k.w!=null||k.w0!=null)?' · weight '+w+'%':"")+(k.freq&&!/month/i.test(k.freq)?' · '+esc(k.freq):"")+'</span></div></div>'
      +'<div class="fk-a">'+inp+(a!=null&&stt[0]!=="—"?'<span class="chip '+stt[1]+'">'+stt[0]+'</span>':"")+'</div>'
      +(sg.length?'<div class="fk-s">'+sg.map(function(x){return '<button class="btn sm" data-sug="'+esc(k.k)+'" data-v="'+esc(x[1])+'">'+esc(x[0])+': '+esc(x[1])+(k.op==="yn"?" / 10":" "+esc(k.unit||""))+'</button>'}).join("")+'</div>':"")
      +'<details class="fk-d"'+(v.n?" open":"")+'><summary>'+(v.n?"Note":"Add a note")+(k.meaning||k.measure?" · what this means":"")+'</summary>'+(k.meaning?'<p>'+esc(k.meaning)+'</p>':"")+(k.measure?'<p><b>Measured:</b> '+esc(k.measure)+'</p>':"")
      +(editable?'<input type="text" maxlength="400" data-k="'+esc(k.k)+'" data-f="n" value="'+esc(v.n||"")+'" placeholder="Evidence or note (optional)" aria-label="Note for '+esc(k.name)+'">':(v.n?'<p>'+esc(v.n)+'</p>':""))+'</details></div>'}).join("");
  var pen=penalties(s,S.period);if(pen.length)h+='<div class="pad hint0">Quality deductions this month: '+pen.map(function(x){return '−'+x.pts+' pts · '+esc(x.t)+' · '+esc(x.what||"")}).join("; ")+'.</div>';
  h+='<div class="actions fill-act">'+(idx>0?'<button class="btn" data-fq="'+esc(q[idx-1].id)+'">← Previous</button>':"")
    +(editable?'<button class="btn pri" data-ffin="1"'+(done<due.length?' title="Fill every KPI first"':"")+'>Finalise'+(idx<q.length-1?" & next person →":"")+'</button>':'<button class="btn" data-freopen="1">Reopen to correct</button>')
    +(idx<q.length-1?'<button class="btn" data-fq="'+esc(q[idx+1].id)+'">Skip →</button>':"")
    +'<span class="hint">'+(editable?(done<due.length?(due.length-done)+" left to fill":"All filled — ready to finalise")+(S.dirty?" · saving…":" · draft saved"):"Final · "+esc(s.name)+" can see this")+'</span></div></section>';
  return h}
var fillT;
function fillAutosave(){clearTimeout(fillT);fillT=setTimeout(function(){if(S.tab==="fill"&&S.fq&&S.dirty){saveEntry(S.fq,"draft",true);render()}},1200)}
function fillClick(t,d){if(S.tab!=="fill")return false;
  if(d.fq){if(S.dirty)saveEntry(S.fq,"draft",true);S.fq=d.fq;S.dirty=false;render();window.scrollTo(0,0);return true}
  if(d.yn||d.sug){var k=d.yn||d.sug,x=S.draft[k]||(S.draft[k]={a:null,n:""});x.a=+d.v;S.dirty=true;saveEntry(S.fq,"draft",true);render();return true}
  if(d.ffin){var id=S.fq,q=fillQueue(ctx()),i=q.map(function(s){return s.id}).indexOf(id);
    var p=saveEntry(id,"final");if(!p)return true;
    p.then(function(){if(statusOf(id,S.period)==="final"){var nx=q.slice(i+1).concat(q.slice(0,i)).filter(function(s){return statusOf(s.id,S.period)!=="final"})[0];if(nx){S.fq=nx.id;window.scrollTo(0,0)}else toast("Everyone is done for "+plabel(S.period)+". Thank you!")}render()});return true}
  if(d.freopen){saveEntry(S.fq,"reopen");return true}
  return false}
/* ---------- Year plan: each department's project loading month by month, engineers needed, and deliverables on the months ---------- */
var HPD=8;/* working hours per engineer per day, Sunday to Thursday */
/* public holidays are entered under Resource plan and kept in config/holidays */
function isHoliday(day){return ((S.config.holidays||{}).list||[]).some(function(h){return h.from<=day&&day<=h.to})}
function workday(d){return WEEKEND.indexOf(d.getDay())<0&&!(S.config.holidays&&isHoliday(iso(d)))}
function isWorkday(day){return workday(new Date(day+"T00:00:00"))}
function workdays(from,to){if(!from||!to||to<from)return 0;var n=0,d=new Date(from+"T00:00:00"),e=new Date(to+"T00:00:00");while(d<=e){if(workday(d))n++;d.setDate(d.getDate()+1)}return n}
function monthSpan(y,m){var f=y+"-"+String(m+1).padStart(2,"0")+"-01",l=iso(new Date(y,m+1,0));return [f,l]}
/* back from a date by n working days (the day itself counts as the first) */
function wdBack(day,n){var d=new Date(day+"T00:00:00"),k=0;while(true){if(workday(d)){k++;if(k>=n)break}d.setDate(d.getDate()-1)}return iso(d)}
/* The department's work on a project, as windows of time with hours, taken from the deliverables schedule:
   each deliverable is worked on from its start (or its due date minus its duration, or the day after the previous due date) up to its due date.
   Hours entered on a deliverable are used as they are; the rest of the department's budget is shared equally by the deliverables without hours.
   With no dated deliverables, the hours are spread evenly over the whole project. */
function deptSchedule(pr,dept){var st=pr.start,en=pr.end||finishOf(pr.start,pr.days),B=budgetDept(pr,dept),out=[];
  var ds=(pr.deliverables||[]).filter(function(d){return d.dept===dept&&d.due}).sort(function(a,b){return a.due.localeCompare(b.due)});
  if(!ds.length){if(st&&en&&B)out.push({from:st,to:en,h:B,name:"",auto:true});return out}
  var fixed=0,auto=0;ds.forEach(function(d){if(+d.hours>0)fixed+=+d.hours;else auto++});var each=auto?Math.max(0,B-fixed)/auto:0,prev="";
  ds.forEach(function(d){var from=d.start||(+d.days>0?wdBack(d.due,+d.days):prev?iso(new Date(new Date(prev+"T00:00:00").getTime()+864e5)):(st||d.due));
    if(from>d.due)from=d.due;out.push({from:from,to:d.due,h:+d.hours>0?+d.hours:each,name:d.name,d:d});if(d.due!==prev)prev=d.due});
  if(!auto&&B>fixed&&st&&en)out.push({from:st,to:en,h:B-fixed,name:"",auto:true});
  return out}
/* engineers needed = hours that month / one engineer's hours that month */
function loadOf(pr,dept,y,m){var sp=monthSpan(y,m),cap=workdays(sp[0],sp[1])*HPD,h=0,on=[];if(!cap)return null;
  deptSchedule(pr,dept).forEach(function(w){var a=w.from>sp[0]?w.from:sp[0],b=w.to<sp[1]?w.to:sp[1];if(a>b)return;var tot=workdays(w.from,w.to)||1,inm=workdays(a,b)||(w.from===w.to?1:0);if(!inm)return;h+=w.h*inm/tot;if(w.name)on.push(w.name)});
  return h||on.length?{h:h,fte:h/cap,on:on}:null}
function assigned(pr,dept){return (pr.members||[]).map(function(id){return S.roster[id]}).filter(function(s){return s&&s.team===dept&&!s.vacant})}
function ypDepts(){var t=[];projects().forEach(function(pr){(pr.depts||[]).forEach(function(d){if(t.indexOf(d)<0)t.push(d)});(pr.deliverables||[]).forEach(function(d){if(d.dept&&t.indexOf(d.dept)<0)t.push(d.dept)})});
  var ord=teamNames();return t.sort(function(a,b){var i=ord.indexOf(a),j=ord.indexOf(b);return (i<0?99:i)-(j<0?99:j)||a.localeCompare(b)})}
function delivIn(pr,dept,ym){return (pr.deliverables||[]).map(function(d,i){return {pr:pr,d:d,i:i}}).filter(function(x){return (!dept||x.d.dept===dept)&&String(x.d.due||"").slice(0,7)===ym})}
function dots(list){if(!list.length)return "";var g={bad:0,warn:0,good:0,"":0};list.forEach(function(x){g[timing(x.d)[1]]++});
  return '<span class="ydots">'+["bad","warn","good",""].filter(function(k){return g[k]}).map(function(k){return '<i class="'+(k||"plan")+'">'+g[k]+'</i>'}).join("")+'</span>'}
/* the columns of the plan: 12 months of a year, or the working weeks (Sunday to Thursday) of one quarter */
function addDays(day,n){var d=new Date(day+"T00:00:00");d.setDate(d.getDate()+n);return iso(d)}
function weekStart(day){var d=new Date(day+"T00:00:00");d.setDate(d.getDate()-d.getDay());return iso(d)}
function weekNo(day){var d=new Date(day+"T00:00:00"),j=new Date(d.getFullYear(),0,1);return Math.floor(((d-j)/864e5+j.getDay())/7)+1}
function ypPeriods(){var y=S.yy,out=[],today=iso(new Date());
  if(S.yview!=="week"){for(var m=0;m<12;m++){var sp=monthSpan(y,m);out.push({key:sp[0].slice(0,7),from:sp[0],to:sp[1],label:MON[m],long:MON[m]+" "+y,now:today>=sp[0]&&today<=sp[1]})}return out}
  var q=S.yq,qs=monthSpan(y,q*3)[0],qe=monthSpan(y,q*3+2)[1],w=weekStart(qs);
  while(w<=qe){var e=addDays(w,4),d=new Date(w+"T00:00:00");if(addDays(w,6)>=qs)out.push({key:"w"+w,from:w,to:e,label:"W"+weekNo(e),sub:d.getDate()+" "+MON[d.getMonth()],long:"week "+weekNo(e)+" · "+w.slice(8)+" "+MON[d.getMonth()]+" – "+e.slice(8)+" "+MON[+e.slice(5,7)-1]+" "+e.slice(0,4),now:today>=w&&today<=addDays(w,6)});w=addDays(w,7)}
  return out}
/* engineers needed in a period = hours worked in it / one engineer's hours in it */
function loadSpan(pr,dept,from,to){var cap=workdays(from,to)*HPD,h=0,on=[];if(!cap)return null;
  deptSchedule(pr,dept).forEach(function(w){var a=w.from>from?w.from:from,b=w.to<to?w.to:to;if(a>b)return;var tot=workdays(w.from,w.to)||1,inm=workdays(a,b)||(w.from===w.to?1:0);if(!inm)return;h+=w.h*inm/tot;if(w.name)on.push(w.name)});
  return h||on.length?{h:h,fte:h/cap,on:on}:null}
/* hours a department still has to work on a project between two dates; deliverables already sent need no more work */
function needHours(pr,dept,from,to){var h=0;deptSchedule(pr,dept).forEach(function(w){if(w.d&&w.d.status==="Issued")return;var a=w.from>from?w.from:from,b=w.to<to?w.to:to;if(a>b)return;var inm=workdays(a,b)||(w.from===w.to?1:0);if(inm)h+=w.h*inm/(workdays(w.from,w.to)||1)});return h}
function delivSpan(pr,dept,from,to){return (pr.deliverables||[]).map(function(d,i){return {pr:pr,d:d,i:i}}).filter(function(x){var u=String(x.d.due||"");return (!dept||x.d.dept===dept)&&u>=from&&u<=to})}
function viewYear(c){
  var now=new Date(),wk=S.yview==="week";if(!S.yy)S.yy=now.getFullYear();if(S.yq==null)S.yq=Math.floor(now.getMonth()/3);
  var y=S.yy,f=S.ydept||"",deps=ypDepts().filter(function(d){return !f||d===f}),per=ypPeriods(),pf=per[0].from,pt=per[per.length-1].to;
  var cur=per.filter(function(p){return p.now})[0],sel=per.filter(function(p){return p.key===S.ysel})[0]||cur||per[0];S.ysel=sel.key;
  var live=projects().filter(function(pr){var en=pr.end||finishOf(pr.start,pr.days);return pr.start&&pr.start<=pt&&(!en||en>=pf)});
  var yd=allDeliverables().filter(function(x){var u=String(x.d.due||"");return u>=pf&&u<=pt&&(!f||x.d.dept===f)}),cnt=function(k){return yd.filter(function(x){return timing(x.d)[0]===k}).length};
  var span=wk?"Q"+(S.yq+1)+" "+y:String(y);
  var h='<section class="sheet"><h2>Year plan · project loading and deliverables<span class="sp"></span><nav class="seg2" aria-label="View"><button class="btn sm'+(wk?"":" pri")+'" data-yview="month">Monthly</button><button class="btn sm'+(wk?" pri":"")+'" data-yview="week">Weekly</button></nav> '
    +'<button class="btn sm" data-yy="-1" aria-label="Previous">‹</button> <b class="mono">'+span+'</b> <button class="btn sm" data-yy="1" aria-label="Next">›</button>'+(cur?"":' <button class="btn sm" data-ytoday="1">Today</button>')+'</h2>'
    +'<div class="tiles"><div><span class="lbl">Projects running in '+span+'</span><div class="big">'+live.length+'</div></div><div><span class="lbl">Deliverables due in '+span+'</span><div class="big">'+yd.length+'</div></div>'
    +'<div><span class="lbl">Sent on time</span><div class="big">'+cnt("On time")+'</div></div><div><span class="lbl">Late or overdue</span><div class="big" style="color:var(--bad)">'+(cnt("Late")+cnt("Overdue"))+'</div></div><div><span class="lbl">Coming up (7 days)</span><div class="big">'+cnt("Due soon")+'</div></div></div>'
    +'<div class="filters"><select id="yp-dept" aria-label="Department"><option value="">All departments</option>'+ypDepts().map(function(d){return '<option'+(f===d?" selected":"")+'>'+esc(d)+'</option>'}).join("")+'</select>'
    +'<span class="hint0">Numbers = engineers needed that '+(wk?"week":"month")+', worked out automatically from each project’s deliverables: every deliverable is worked on in the days before its due date (its own start date or duration if you entered one, otherwise from the previous due date), with its hours or an equal share of the department’s budget plus approved VOs. One engineer = '+HPD+' h × working days of the '+(wk?"week (Sunday to Thursday, 5 days)":"month (Sunday to Thursday)")+'. Projects without dated deliverables are spread evenly from start to finish. Dots = deliverables due that '+(wk?"week":"month")+': <span class="ydots"><i class="bad">late / overdue</i><i class="warn">due soon</i><i class="good">sent on time</i><i class="plan">planned</i></span>. Click a '+(wk?"week":"month")+' to see its deliverables.</span></div></section>';
  if(!deps.length)h+='<section class="sheet"><div class="empty">No projects with departments yet. Create a project under Projects.</div></section>';
  deps.forEach(function(dept){var prs=live.filter(function(pr){return (pr.depts||[]).indexOf(dept)>=0||(pr.deliverables||[]).some(function(d){var u=String(d.due||"");return d.dept===dept&&u>=pf&&u<=pt})});if(!prs.length)return;
    var avail=seats().filter(function(s){return s.team===dept&&!s.vacant&&s.role!=="management"}).length,need=per.map(function(){return 0}),mh=per.map(function(){return 0});
    var body=prs.map(function(pr){var as=assigned(pr,dept),peak=0,cells="";
      per.forEach(function(p,m){var l=loadSpan(pr,dept,p.from,p.to),dl=delivSpan(pr,dept,p.from,p.to);if(l){need[m]+=l.fte;mh[m]+=l.h;peak=Math.max(peak,l.fte)}
        cells+='<td class="ym'+(l?" on":"")+(p.now?" now":"")+(p.key===sel.key?" pick":"")+'" data-ym="'+p.key+'" title="'+esc(p.long+(l?": "+Math.round(l.h)+" h ≈ "+l.fte.toFixed(1)+" engineers"+(l.on.length?" · working on "+l.on.join(", "):""):"")+(dl.length?" · "+dl.map(function(x){return x.d.name+" ("+timing(x.d)[0]+")"}).join(", "):""))+'">'+(l?'<b>'+(l.fte<0.05?"<0.1":l.fte.toFixed(1))+'</b>':"")+dots(dl)+'</td>'});
      return '<tr><td><b>'+esc((pr.code?pr.code+" · ":"")+pr.name)+'</b><span class="t2 mono">'+esc((pr.start||"")+" → "+(pr.end||finishOf(pr.start,pr.days)||""))+' · '+Math.round(budgetDept(pr,dept))+' h</span></td>'
        +'<td><span class="'+(as.length>=Math.ceil(peak-0.05)?"":"warnt")+'">'+as.length+' of '+Math.max(1,Math.ceil(peak-0.05))+'</span><span class="t2">'+esc(as.map(shortName).join(", ")||"nobody assigned yet")+'</span></td>'+cells+'</tr>'}).join("");
    var tot='<tr class="ytot"><td><b>Engineers needed</b><span class="t2">'+avail+' in the department</span></td><td></td>'+need.map(function(n,m){var pc=avail?n/avail*100:(n?999:0);
      return '<td class="ym'+(per[m].now?" now":"")+'" data-ym="'+per[m].key+'" title="'+esc(per[m].long+": "+Math.round(mh[m])+" h · "+Math.round(pc)+"% of "+avail+" engineers")+'">'+(n?'<span class="chip '+(pc>100?"bad":pc>=85?"warn":"good")+'">'+n.toFixed(1)+'</span>':"")+'</td>'}).join("")+'</tr>';
    h+='<section class="sheet"><h2>'+esc(dept)+'<span class="sp"></span><span class="hint0">peak '+Math.max.apply(null,need).toFixed(1)+' of '+avail+' engineers'+(wk?" in a week":"")+'</span></h2><div class="scroll"><table class="yplan'+(wk?" wk":"")+'"><thead><tr><th>Project</th><th>Engineers assigned / needed</th>'
      +per.map(function(p){return '<th class="ym'+(p.now?" now":"")+(p.key===sel.key?" pick":"")+'" data-ym="'+p.key+'">'+p.label+(p.sub?'<span class="t2">'+p.sub+'</span>':"")+'</th>'}).join("")+'</tr></thead><tbody>'+body+tot+'</tbody></table></div></section>'});
  /* deliverables of the chosen month or week, with a link to the Deliverables tracker */
  var ml=[];projects().forEach(function(pr){ml=ml.concat(delivSpan(pr,f,sel.from,wk?addDays(sel.from,6):sel.to))});ml.sort(function(a,b){return String(a.d.due).localeCompare(String(b.d.due))});
  h+='<section class="sheet" id="yp-month"><h2>Deliverables due in '+esc(sel.long)+(f?" · "+esc(f):"")+'<span class="sp"></span><button class="btn sm" data-ymove="-1">‹ Previous '+(wk?"week":"month")+'</button> <button class="btn sm" data-ymove="1">Next '+(wk?"week":"month")+' ›</button></h2>'
    +(ml.length?'<div class="scroll"><table class="gd"><thead><tr><th>Due</th><th>Project</th><th>Deliverable</th><th>Work window</th><th>Status</th><th>On time?</th><th>Code</th><th>Review action</th><th></th></tr></thead><tbody>'+ml.map(function(x){var d=x.d,tm=timing(d);
      return '<tr><td class="mono">'+esc(d.due)+'</td><td><span class="mono">'+esc(x.pr.code||"")+'</span><span class="t2">'+esc(x.pr.name)+'</span></td><td>'+(d.sub?'<span class="mono">'+esc(d.sub)+'</span> ':"")+'<b>'+esc(d.name)+'</b><span class="t2">'+esc(d.dept||"—")+(d.rev?' · <span class="mono">'+esc(d.rev)+'</span>':"")+(itemsOf(d).length?" · "+esc(itemCount(d)):"")+'</span></td><td>'+winText(x.pr,d)+'</td><td>'+esc(d.status||"Planned")+(d.issued?'<span class="t2 mono">sent '+esc(d.issued)+'</span>':"")+'</td>'
        +'<td><span class="chip '+tm[1]+'">'+tm[0]+'</span>'+(tm[2]?'<span class="t2">'+esc(tm[2])+'</span>':"")+'</td><td>'+(d.code?codeChip(d):d.status==="Issued"?'<span class="chip warn">Awaiting</span>':"—")+'</td><td>'+(d.action?esc(d.action):"—")+'</td>'
        +'<td><button class="btn sm" data-ytrack="'+esc(x.pr.id+"|"+(d.dept||""))+'">Open in tracker</button></td></tr>'}).join("")+'</tbody></table></div>':'<div class="empty">No deliverables due in '+esc(sel.long)+'.</div>')
    +'<p class="pad hint0">Sent dates, review codes and comments are updated in the Deliverables tracker; this plan picks them up straight away.</p></section>';
  return h}
function winText(pr,d){var w=deptSchedule(pr,d.dept).filter(function(x){return x.d===d})[0];if(!w)return "—";var n=workdays(w.from,w.to)||1;
  return '<span class="mono">'+esc(w.from.slice(5))+' → '+esc(w.to.slice(5))+'</span><span class="t2">'+n+' working day'+(n>1?"s":"")+' · '+Math.round(w.h)+' h ≈ '+(w.h/(n*HPD)).toFixed(1)+' eng.'+(+d.hours>0||+d.days>0||d.start?"":" (auto)")+'</span>'}
function ypClick(t,d){
  if(d.yview){if(d.yview==="week"&&S.yview!=="week"){var sk=S.ysel&&S.ysel.length===7?S.ysel:null;if(sk)S.yq=Math.floor((+sk.slice(5)-1)/3)}S.yview=d.yview;S.ysel=null;render();return true}
  if(d.ytoday){var n=new Date();S.yy=n.getFullYear();S.yq=Math.floor(n.getMonth()/3);S.ysel=null;render();return true}
  if(d.yy){if(S.yview==="week"){S.yq+=(+d.yy);if(S.yq<0){S.yq=3;S.yy--}if(S.yq>3){S.yq=0;S.yy++}}else S.yy+=(+d.yy);S.ysel=null;render();return true}
  if(d.ym){S.ysel=d.ym;render();var el=$("#yp-month");if(el)el.scrollIntoView({block:"start",behavior:"smooth"});return true}
  if(d.ymove){var p=ypPeriods(),i=p.map(function(x){return x.key}).indexOf(S.ysel)+(+d.ymove);
    if(i<0||i>=p.length){if(S.yview==="week"){S.yq+=(+d.ymove);if(S.yq<0){S.yq=3;S.yy--}if(S.yq>3){S.yq=0;S.yy++}}else S.yy+=(+d.ymove);p=ypPeriods();i=i<0?p.length-1:0;
      if(S.yview==="week"&&p[i].key===S.ysel)i+=(+d.ymove>0?1:-1)}
    S.ysel=p[Math.max(0,Math.min(p.length-1,i))].key;render();return true}
  if(d.ytrack){var k=d.ytrack.split("|");S.gdf={p:k[0],dept:k[1]||"",st:"",q:""};location.hash="deliverables";return true}
  return false}

/* ---------- alarms for heads: KPIs to fill, timesheets to approve, daily logging, performance, leave, projects ---------- */
var WEEKEND=[5,6];/* Friday and Saturday */
function lastWorkday(){var d=new Date();d.setDate(d.getDate()-1);while(!workday(d))d.setDate(d.getDate()-1);return d}
function dueIn(s,p){return kpisOf(s).some(function(k){return isDue(k,p)})}
function onLeave(seat,day){return ((S.leave[seat]||{}).requests||[]).some(function(r){var d=((S.leaveapp[seat]||{}).items||{})[r.id];return d&&d.status==="approved"&&r.from<=day&&day<=(r.to||r.from)})}
function heads(){return seats().filter(function(s){return !s.vacant&&reportsOf(s.id).some(function(k){return !k.vacant})})}
function shortName(s){return s.name.replace(/^(Eng\.|Dr\.|Arch\.)\s*/,"")}
function alarmsFor(sid){var out=[],me=S.roster[sid];if(!me)return out;
  var team=reportsOf(sid).filter(function(s){return !s.vacant}),now=new Date(),dom=now.getDate(),cur=curPeriod(),prev=shift(cur,-1);
  function add(sev,cat,text,tab,names){out.push({sev:sev,cat:cat,text:text,tab:tab,names:names||[]})}
  /* 1. KPIs of last month: enter by the 5th, sign-off by the 8th */
  if(prev>=FIRST&&team.length){var nf=team.filter(function(s){return dueIn(s,prev)&&statusOf(s.id,prev)!=="final"});
    if(nf.length)add(dom>5?"bad":"warn","KPIs",(dom>5?"Overdue: fill ":"Fill ")+plabel(prev)+" KPIs for "+nf.length+" "+(nf.length>1?"people":"person")+(dom<=5?" — due by 5 "+MON[now.getMonth()]:dom<=8?" — sign-off by 8 "+MON[now.getMonth()]:" — was due on 5 "+MON[now.getMonth()]),"fill",nf.map(shortName))}
  /* 2. timesheets and overtime waiting for approval */
  var wk=wkStart(now),wait=[],old=0,ot=[];
  team.forEach(function(s){var u=uidOfSeat(s.id);if(!u)return;for(var i=0;i<5;i++){var w=wkShift(wk,-i);if(tStatus(u,w)==="submitted"){wait.push(shortName(s));if(i>=2)old++}}
    otList(u).forEach(function(o){if(!otApp(u,o.id))ot.push(shortName(s))})});
  if(wait.length)add(old?"bad":"warn","Timesheets",wait.length+" timesheet"+(wait.length>1?"s":"")+" waiting for your approval"+(old?" ("+old+" older than last week)":""),"hours",wait);
  if(ot.length)add("warn","Timesheets",ot.length+" overtime request"+(ot.length>1?"s":"")+" to decide","hours",ot);
  /* 3. daily performance: who did not log hours on the last working day */
  var day=iso(lastWorkday()),dwk=wkStart(lastWorkday()),miss=team.filter(function(s){if(!uidOfSeat(s.id)||onLeave(s.id,day))return false;var t=tWeek(uidOfSeat(s.id),dwk),h=0;((t&&t.entries)||[]).forEach(function(e){if(e.date===day)h+=+e.h||0});return h===0});
  var withAcc=team.filter(function(s){return uidOfSeat(s.id)}).length;
  if(miss.length)add(miss.length>=Math.max(2,withAcc/2)?"bad":"warn","Daily performance",miss.length+" of "+withAcc+" did not log any hours on "+["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][lastWorkday().getDay()]+" "+day.slice(8)+" "+MON[+day.slice(5,7)-1],"team",miss.map(shortName));
  /* 4. results off track on the job card (last final month) */
  var low=team.filter(function(s){var e=entryOf(s.id,prev),x=e&&statusOf(s.id,prev)==="final"?score(s,e.vals,prev):null;return x!=null&&x<70});
  if(low.length)add("bad","Performance",low.length+" "+(low.length>1?"people are":"person is")+" off track (under 70%) in "+plabel(prev)+" — agree an action plan by the 10th","team",low.map(shortName));
  /* 5. leave requests */
  var lv=[];team.forEach(function(s){((S.leave[s.id]||{}).requests||[]).forEach(function(r){if(!((S.leaveapp[s.id]||{}).items||{})[r.id])lv.push(shortName(s))})});
  if(lv.length)add("warn","Leave",lv.length+" leave request"+(lv.length>1?"s":"")+" to decide","teamreq",lv);
  /* 6. projects: hours budget alarms, justifications, late deliverables of my department */
  projAlerts(sid).forEach(function(x){add(x.level>=100?"bad":x.level>=85?"warn":"info","Projects",alertText(x),"projects")});
  if(me.role==="leader"||me.role==="management"){var today=iso(now),late=[];projects().forEach(function(pr){if(pr.status==="closed")return;(pr.deliverables||[]).forEach(function(d){if(d.dept===me.team&&d.status!=="Issued"&&d.due&&d.due<today)late.push(d.name)})});
    if(late.length)add("bad","Deliverables",late.length+" "+me.team+" deliverable"+(late.length>1?"s are":" is")+" overdue","deliverables",late)}
  return out.concat(window.RFIX.alarms(sid),window.RESX.alarms(sid))}
function alarmCount(list){return list.filter(function(x){return x.sev!=="info"}).length}
var SEVL={bad:"Urgent",warn:"To do",info:"For information"};
function alarmList(list){if(!list.length)return '<div class="empty">No alarms — everything is up to date.</div>';
  return '<ul class="alarms">'+list.map(function(x){return '<li class="'+x.sev+'"><span class="chip '+(x.sev==="info"?"":x.sev)+'">'+esc(x.cat)+'</span><div><b>'+esc(x.text)+'</b>'+(x.names.length?'<span class="t2">'+esc(x.names.slice(0,8).join(", ")+(x.names.length>8?" and "+(x.names.length-8)+" more":""))+'</span>':"")+'</div>'+(x.tab?'<a class="btn sm" href="#'+x.tab+'">Open</a>':"")+'</li>'}).join("")+'</ul>'}
function finAlarms(c){return window.FINX.alerts(c).map(function(a){return {sev:a.sev,cat:"Finance",text:a.text,tab:a.tab,names:[]}})}
function viewNotify(c){var sid=c.seatId,mine=finAlarms(c).concat(alarmsFor(sid)),h='<section class="sheet"><h2>My alarms<span class="sp"></span><span class="hint0">'+alarmCount(mine)+' to act on</span></h2>'+alarmList(mine)+'</section>';
  if(c.eff==="management"){var hs=heads().filter(function(s){return s.id!==sid}).map(function(s){var l=alarmsFor(s.id);return {s:s,l:l,bad:l.filter(function(x){return x.sev==="bad"}).length,warn:l.filter(function(x){return x.sev==="warn"}).length}}).sort(function(a,b){return b.bad-a.bad||b.warn-a.warn});
    var cats=["KPIs","Timesheets","Daily performance","Performance","Leave","Projects","Deliverables","RFIs","Resources"];
    h+='<section class="sheet"><h2>All heads · alarms<span class="sp"></span><span class="hint0">'+hs.filter(function(x){return x.bad}).length+' of '+hs.length+' heads have urgent items</span></h2><div class="scroll"><table><thead><tr><th>Head</th>'+cats.map(function(t){return '<th>'+t+'</th>'}).join("")+'<th></th></tr></thead><tbody>'
      +hs.map(function(x){return '<tr class="'+(S.nhead===x.s.id?"sel":"")+'"><td><b>'+esc(x.s.name)+'</b><span class="t2">'+esc(x.s.title)+'</span></td>'+cats.map(function(t){var it=x.l.filter(function(y){return y.cat===t});if(!it.length)return '<td><span class="ok-dot" title="Nothing">✓</span></td>';var sev=it.some(function(y){return y.sev==="bad"})?"bad":it.some(function(y){return y.sev==="warn"})?"warn":"";return '<td><span class="chip '+sev+'" title="'+esc(it.map(function(y){return y.text}).join(" · "))+'">'+it.length+'</span></td>'}).join("")
        +'<td><button class="btn sm" data-nhead="'+esc(x.s.id)+'">'+(S.nhead===x.s.id?"Hide":"Details")+'</button></td></tr>'+(S.nhead===x.s.id?'<tr class="sel"><td colspan="'+(cats.length+2)+'">'+alarmList(x.l)+'</td></tr>':"")}).join("")+'</tbody></table></div><p class="pad hint0">Each head sees their own alarms in Notifications and on Home. Rules: KPIs entered by the 5th and signed off by the 8th; timesheets approved weekly; every working day (Sunday to Thursday) each person logs their hours; an off-track result needs an action plan by the 10th.</p></section>'}
  return h}
function notifyBadge(c){var n=alarmCount(finAlarms(c).concat(alarmsFor(c.seatId)));return n}

/* ---------- deliverables tracker: every project's deliverables in one place ---------- */
var ACTIONS=["Proceed","Proceed with comments","Revise and resubmit","Resubmit for record","Rejected — redo","Awaiting review","Closed"];
var ACTION_OF={A:"Proceed",B:"Proceed with comments",C:"Revise and resubmit",D:"Rejected — redo",Rejected:"Rejected — redo"};
function dayDiff(a,b){var x=a.split("-"),y=b.split("-");return Math.round((Date.UTC(+x[0],+x[1]-1,+x[2])-Date.UTC(+y[0],+y[1]-1,+y[2]))/864e5)}
/* on time: sent on or before the due date; late: sent after it; overdue: not sent and past due */
function timing(d){var today=iso(new Date());
  if(d.status==="Issued"&&d.issued){if(!d.due)return ["Sent","",""];var n=dayDiff(d.issued,d.due);return n<=0?["On time","good",n<0?(-n)+" day"+(n<-1?"s":"")+" early":"on the due date"]:["Late","bad",n+" day"+(n>1?"s":"")+" after due"]}
  if(!d.due)return ["No due date","",""];var m=dayDiff(d.due,today);
  return m<0?["Overdue","bad",(-m)+" day"+(m<-1?"s":"")+" past due"]:m<=7?["Due soon","warn","in "+m+" day"+(m!==1?"s":"")]:["Not due yet","","in "+m+" days"]}
function allDeliverables(){var out=[];projects().forEach(function(pr){(pr.deliverables||[]).forEach(function(d){out.push({pr:pr,d:d})})});return out}
/* ---------- submittals: one deliverable can carry many drawings and documents (items), each with its own revision, code and comments ---------- */
var KINDS=["Drawing","Document"],CODE_RANK={"":0,A:1,B:2,C:3,D:4,Rejected:5};
function itemsOf(d){return d.items||[]}
function itemCount(d){var it=itemsOf(d),dw=it.filter(function(x){return x.kind!=="Document"}).length;return it.length?dw+" drawing"+(dw!==1?"s":"")+" · "+(it.length-dw)+" document"+(it.length-dw!==1?"s":""):""}
function worstCode(it){var w="";it.forEach(function(x){if((CODE_RANK[x.code]||0)>(CODE_RANK[w]||0))w=x.code});return w}
function itemCodes(d){var n={A:0,B:0,C:0,D:0,Rejected:0,none:0};itemsOf(d).forEach(function(x){if(n[x.code]!=null)n[x.code]++;else n.none++});return n}
/* read a submittal register: one row per drawing or document, grouped by its submittal number */
function sheetSubmittals(rows){
  var hi=-1,col={};
  for(var i=0;i<Math.min(rows.length,40)&&hi<0;i++){var r=(rows[i]||[]).map(function(x){return String(x==null?"":x).replace(/\s+/g," ").trim().toLowerCase()}),c={};
    r.forEach(function(x,j){var sub=/submittal|transmittal|^sub\b|package/.test(x),item=/drawing|document|doc\b|dwg|sheet|item/.test(x);
      if(sub&&/no|number|ref|#|code$/.test(x)&&!/review|status/.test(x)){if(c.sub==null)c.sub=j}
      else if(sub&&/title|subject|description|name/.test(x)){if(c.subTitle==null)c.subTitle=j}
      else if(sub&&/type|category/.test(x)){if(c.subType==null)c.subType=j}
      else if(item&&/no|number|ref|#/.test(x)&&!/review|code/.test(x)){if(c.no==null)c.no=j}
      else if(item&&/title|name|description/.test(x)){if(c.title==null)c.title=j}
      else if(/^type$|doc(ument)? type|^kind|category/.test(x)){if(c.kind==null)c.kind=j}
      else if(/department|discipline|dept/.test(x)){if(c.dept==null)c.dept=j}
      else if(/code date|review date|reply date|returned/.test(x)){if(c.codeDate==null)c.codeDate=j}
      else if(/due|planned|target/.test(x)){if(c.due==null)c.due=j}
      else if(/sent|issue|submi(t|ssion) date|date submitted/.test(x)&&!/no|number/.test(x)){if(c.sent==null)c.sent=j}
      else if(/^rev(ision|\.)?(\s*no\.?)?$/.test(x)||/^(drawing |document |doc )?rev(ision)?$/.test(x)){if(c.rev==null)c.rev=j}
      else if(/code|status/.test(x)){if(item){if(c.icode==null)c.icode=j}else if(c.code==null)c.code=j}
      else if(/action/.test(x)){if(c.action==null)c.action=j}
      else if(/comment|remark/.test(x)){if(item){if(c.icom==null)c.icom=j}else if(c.com==null)c.com=j}
      else if(/link|url|file|path/.test(x)){if(c.link==null)c.link=j}});
    if(c.sub!=null&&(c.no!=null||c.title!=null)){hi=i;col=c}}
  if(hi<0)return null;
  var by={},order=[],g=function(r,k){return col[k]==null?"":String(r[col[k]]==null?"":r[col[k]]).replace(/\s+/g," ").trim()};
  var codeOf=function(v){v=v.trim();return CODES.filter(function(c){return c.toLowerCase()===v.toLowerCase()})[0]||(/^rej/i.test(v)?"Rejected":"")};
  rows.slice(hi+1).forEach(function(r){r=r||[];var sn=g(r,"sub");if(!sn)return;var no=g(r,"no"),ti=g(r,"title");
    var s=by[sn];if(!s){s=by[sn]={sub:sn.slice(0,60),name:(g(r,"subTitle")||sn).slice(0,140),type:g(r,"subType").slice(0,60),dept:xDept(g(r,"dept")),due:xDate(g(r,"due")),issued:xDate(g(r,"sent")),code:codeOf(g(r,"code")),codeDate:xDate(g(r,"codeDate")),action:"",comments:g(r,"com").slice(0,1500),items:[]};order.push(sn)}
    ["dept","due","issued","code","codeDate","type"].forEach(function(k){if(!s[k]){var v=k==="dept"?xDept(g(r,"dept")):k==="due"?xDate(g(r,"due")):k==="issued"?xDate(g(r,"sent")):k==="code"?codeOf(g(r,"code")):k==="codeDate"?xDate(g(r,"codeDate")):g(r,"subType");if(v)s[k]=v}});
    var act=g(r,"action");if(act&&!s.action)s.action=ACTIONS.filter(function(x){return x.toLowerCase()===act.toLowerCase()})[0]||"";
    if(no||ti){var kd=g(r,"kind").toLowerCase();s.items.push({no:no.slice(0,80),title:ti.slice(0,200),kind:/doc|report|calc|spec|method|schedule|list|letter|sheet$/.test(kd)&&!/draw|dwg/.test(kd)?"Document":kd?"Drawing":(/calc|spec|report|ms-|mtd|boq/i.test(no+" "+ti)?"Document":"Drawing"),rev:g(r,"rev").slice(0,10),code:codeOf(g(r,"icode")),comments:g(r,"icom").slice(0,800),link:/^https?:\/\//i.test(g(r,"link"))?g(r,"link").slice(0,500):""})}});
  return order.map(function(sn){var s=by[sn];if(!s.code){var w=worstCode(s.items);if(w)s.code=w}
    s.status=s.issued?"Issued":"Planned";if(s.code&&!s.codeDate)s.codeDate=s.issued||iso(new Date());if(!s.action)s.action=ACTION_OF[s.code]||"";return s})}
/* add or update: a submittal already in the project (same number) is updated, its drawings matched by number, new ones added */
function mergeDeliv(a,list,c){var added=0,updated=0,items=0,other=0,kept=0,team=c&&!canManage(c,null)?leadDept(c):"";
  list.forEach(function(n){var i=-1;for(var j=0;j<a.length;j++){if((n.sub&&a[j].sub===n.sub)||(!n.sub&&!a[j].sub&&a[j].name===n.name)){i=j;break}}
    var o=a[i];if(team&&(o?o.dept!==team:n.dept&&n.dept!==team)){other++;return}
    items+=itemsOf(n).length;if(!o){n.id=subId();itemsOf(n).forEach(function(x){x.id=subId()});if(team){n.dept=team;n.by=c.mine}a.push(n);added++;return}updated++;
    var lock=team&&!subOpen(c,o);if(team)n.dept="";if(lock&&o.due&&n.due&&n.due!==o.due)kept++;
    ["name","type","dept","due","issued","status","code","codeDate","action","comments","days","hours","start"].forEach(function(k){
      if(!n[k]||(k==="name"&&n.name===n.sub)||(lock&&o[k]&&/^(name|type|due|days|hours|start)$/.test(k)))return;if(k==="status"&&o.status==="Issued"&&!n.issued)return;o[k]=n[k]});
    var oi=o.items=o.items||[];itemsOf(n).forEach(function(x){var m=oi.filter(function(y){return (x.no&&y.no===x.no)||(!x.no&&y.title===x.title)})[0];if(!m){x.id=subId();oi.push(x);return}Object.keys(x).forEach(function(k){if(x[k])m[k]=x[k]})})});
  if(added+updated)for(var j=a.length-1;j>=0;j--)if(a[j].name==="New deliverable"&&!a[j].due&&!itemsOf(a[j]).length&&(!team||a[j].dept===team&&subOpen(c,a[j])))a.splice(j,1);
  return {added:added,updated:updated,items:items,other:other,kept:kept}}
function subTemplate(){if(window.MODX&&window.MODX.csv)window.MODX.csv("submittal-register-template.csv",["Submittal No","Submittal title","Submittal type","Discipline","Due date","Sent date","Review code","Code date","Review action","Submittal comments","Drawing/Document No","Drawing/Document title","Type","Rev","Drawing code","Drawing comments","Link"],
  [["BRK-ARC-SD-001","Ground floor shop drawings","Shop drawings","Architecture","2027-02-15","2027-02-12","B","2027-02-20","Proceed with comments","Update door schedule","BRK-A-101","Ground floor plan","Drawing","R01","B","Door tags missing","https://sharepoint/…/BRK-A-101.pdf"],
   ["BRK-ARC-SD-001","","","","","","","","","","BRK-A-102","Ground floor ceiling plan","Drawing","R01","A","",""],
   ["BRK-ARC-SD-001","","","","","","","","","","BRK-A-SPEC-01","Finishes specification","Document","R00","A","",""],
   ["BRK-STR-SD-002","Raft foundation","Shop drawings","Structural","2027-03-01","","","","","","BRK-S-201","Raft reinforcement","Drawing","R00","","",""]])}
function viewDeliverables(c){
  var f=S.gdf||(S.gdf={p:"",dept:"",st:"",q:""}),all=allDeliverables(),tn=teamNames();
  var rows=all.filter(function(x){var t=timing(x.d)[0];
    if(f.p&&x.pr.id!==f.p)return false;if(f.dept&&x.d.dept!==f.dept)return false;
    if(f.st==="late"&&t!=="Late"&&t!=="Overdue")return false;if(f.st==="ontime"&&t!=="On time")return false;if(f.st==="soon"&&t!=="Due soon")return false;
    if(f.st==="nocode"&&!(x.d.status==="Issued"&&!x.d.code))return false;if(f.st==="bad"&&!(isBad(x.d.code)||x.d.code==="D"||x.d.code==="Rejected"))return false;
    if(f.st==="open"&&!(x.d.action==="Revise and resubmit"||x.d.action==="Rejected — redo"||x.d.action==="Resubmit for record"))return false;
    if(f.q&&(x.d.name+" "+(x.d.sub||"")+" "+(x.d.comments||"")+" "+x.pr.name+" "+itemsOf(x.d).map(function(y){return y.no+" "+y.title+" "+(y.comments||"")}).join(" ")).toLowerCase().indexOf(f.q.toLowerCase())<0)return false;return true})
    .sort(function(a,b){return String(a.d.due||"9999").localeCompare(String(b.d.due||"9999"))});
  var cnt=function(fn){return all.filter(fn).length},sent=cnt(function(x){return x.d.status==="Issued"}),ontime=cnt(function(x){return timing(x.d)[0]==="On time"}),
    late=cnt(function(x){var t=timing(x.d)[0];return t==="Late"||t==="Overdue"}),wait=cnt(function(x){return x.d.status==="Issued"&&!x.d.code}),resub=cnt(function(x){return /resubmit|redo/i.test(x.d.action||"")});
  var h='<section class="sheet"><h2>Deliverables and submittals · all projects<span class="sp"></span><nav class="seg2" aria-label="View"><button class="btn sm'+(S.gdview!=="docs"?" pri":"")+'" data-gdview="subs">Submittals</button><button class="btn sm'+(S.gdview==="docs"?" pri":"")+'" data-gdview="docs">Drawing and document register</button></nav> <a class="btn sm" href="#yearplan">Year plan</a></h2><div class="tiles"><div><span class="lbl">Sent</span><div class="big">'+sent+' / '+all.length+'</div></div><div><span class="lbl">Sent on time</span><div class="big">'+(sent?Math.round(ontime/sent*100):0)+'%</div><p class="hint0">'+ontime+' of '+sent+'</p></div><div><span class="lbl">Late or overdue</span><div class="big" style="color:var(--'+(late?"bad":"ink")+')">'+late+'</div></div><div><span class="lbl">Waiting for a code</span><div class="big">'+wait+'</div></div><div><span class="lbl">To resubmit</span><div class="big" style="color:var(--'+(resub?"warn":"ink")+')">'+resub+'</div></div>'+(function(){var it=0,ok=0,cd=0;all.forEach(function(x){itemsOf(x.d).forEach(function(y){it++;if(y.code){cd++;if(y.code==="A"||y.code==="B")ok++}})});return it?'<div><span class="lbl">Drawings and documents</span><div class="big">'+it+'</div><p class="hint0">'+cd+' reviewed · '+(cd?Math.round(ok/cd*100):0)+'% first-time-right (A/B)</p></div>':""})()+'</div>';
  var mine=leadDept(c);
  if(canSub(c,null))h+=importBox("gd",'<select id="gd-imp-p" aria-label="Project to upload into"><option value="">Upload into project…</option>'+projects().map(function(p){return '<option value="'+esc(p.id)+'"'+(f.p===p.id?" selected":"")+'>'+esc((p.code?p.code+" ":"")+p.name)+'</option>'}).join("")+'</select>')
+'<p class="pad hint0" style="padding-top:0"><button class="btn sm" data-stpl="1">Download submittal register template</button>'+(mine?' You can add and update '+esc(mine)+' submittals only. Rows of other departments in the sheet are left out.':"")+'</p>';
  if(S.gdview==="docs")return h+docRegister(c,all,f)+'</section>';
  h+='<div class="filters"><select id="gd-p" aria-label="Project"><option value="">All projects</option>'+projects().map(function(p){return '<option value="'+esc(p.id)+'"'+(f.p===p.id?" selected":"")+'>'+esc((p.code?p.code+" ":"")+p.name)+'</option>'}).join("")+'</select>'
    +'<select id="gd-dept" aria-label="Department"><option value="">All departments</option>'+tn.map(function(t){return '<option'+(f.dept===t?" selected":"")+'>'+esc(t)+'</option>'}).join("")+'</select>'
    +'<select id="gd-st" aria-label="Show">'+[["","Everything"],["late","Late or overdue"],["soon","Due in the next 7 days"],["ontime","Sent on time"],["nocode","Sent, waiting for a code"],["bad","Coded "+badCodes().concat(["D","Rejected"]).filter(function(x,i,arr){return arr.indexOf(x)===i}).join(", ")],["open","Need resubmission"]].map(function(o){return '<option value="'+o[0]+'"'+(f.st===o[0]?" selected":"")+'>'+o[1]+'</option>'}).join("")+'</select>'
    +'<input type="search" id="gd-q" placeholder="Search submittal, drawing no., title or comment" value="'+esc(f.q)+'" aria-label="Search"></div>';
  h+='<div class="scroll"><table class="gd"><thead><tr><th>Project</th><th>Submittal / deliverable</th><th>Due</th><th>Sent</th><th>On time?</th><th>Code</th><th>Comments</th><th>Review action</th><th></th></tr></thead><tbody>';
  if(!rows.length)h+='<tr><td colspan="9" style="color:var(--muted)">'+(all.length?"Nothing matches these filters.":"No deliverables yet. Add them in a project, or import an Excel sheet from the project’s Deliverable tracker tab.")+'</td></tr>';
  rows.forEach(function(x){var d=x.d,pr=x.pr,key=pr.id+"|"+d.id,tm=timing(d),can=canSub(c,pr,d),lk=function(k){return subLock(c,d,k)};
    if(S.gdedit===key&&can){h+='<tr class="sel"><td colspan="9"><div class="form" style="padding:6px 0"><div class="full"><span class="t2" style="display:inline">'+esc(pr.name)+'</span></div>'
      +'<label class="f full"><span class="lbl">Deliverable / drawing</span><input type="text" id="gd-name" maxlength="140" value="'+esc(d.name||"")+'"'+lk("name")+'></label>'
      +'<label class="f"><span class="lbl">Department</span><select id="gd-dept2"'+lk("dept")+'>'+[""].concat(tn).map(function(o){return '<option'+(o===(d.dept||"")?" selected":"")+'>'+esc(o)+'</option>'}).join("")+'</select></label>'
      +'<label class="f"><span class="lbl">Due date</span><input type="date" id="gd-due" value="'+esc(d.due||"")+'"'+lk("due")+'></label>'
      +'<label class="f"><span class="lbl">Duration (working days)</span><input type="number" min="1" step="1" id="gd-days" placeholder="auto" value="'+esc(d.days||"")+'"'+lk("days")+'></label>'
      +'<label class="f"><span class="lbl">Hours</span><input type="number" min="0" step="1" id="gd-hours" placeholder="auto" value="'+esc(d.hours||"")+'"'+lk("hours")+'></label>'
      +'<label class="f"><span class="lbl">Sent date</span><input type="date" id="gd-issued" value="'+esc(d.issued||"")+'"></label>'
      +'<label class="f"><span class="lbl">Revision</span><input type="text" id="gd-rev" maxlength="10" placeholder="R00" value="'+esc(d.rev||"")+'"></label>'
      +'<label class="f"><span class="lbl">Review code</span><select id="gd-code">'+[""].concat(CODES).map(function(o){return '<option'+(o===(d.code||"")?" selected":"")+'>'+esc(o)+'</option>'}).join("")+'</select></label>'
      +'<label class="f"><span class="lbl">Code date</span><input type="date" id="gd-codeDate" value="'+esc(d.codeDate||"")+'"></label>'
      +'<label class="f"><span class="lbl">Review action</span><select id="gd-action"><option value="">Pick, or set from the code</option>'+ACTIONS.map(function(o){return '<option'+(o===d.action?" selected":"")+'>'+esc(o)+'</option>'}).join("")+'</select></label>'
      +'<label class="f full"><span class="lbl">Reviewer comments</span><textarea id="gd-comments" rows="3" maxlength="1500">'+esc(d.comments||"")+'</textarea></label>'
      +'<div class="full"><button class="btn pri" data-gdsave="'+esc(key)+'">Save</button> <button class="btn" data-gdedit="">Cancel</button> '+(subOpen(c,d)?'<button class="btn danger" data-gddel="'+esc(key)+'">Delete</button> ':lockNote(d))+'<span class="hint0">A sent date marks the deliverable as sent. Leave it empty if it has not gone out yet.</span></div></div></td></tr>';return}
    h+='<tr><td><span class="mono">'+esc(pr.code||"")+'</span><span class="t2">'+esc(pr.name)+'</span></td><td>'+(d.sub?'<span class="mono">'+esc(d.sub)+'</span> ':"")+'<b>'+esc(d.name)+'</b><span class="t2">'+esc(d.dept||"—")+(d.type?" · "+esc(d.type):"")+(d.rev?' · <span class="mono">'+esc(d.rev)+'</span>':"")+'</span>'+'<button class="btn sm linkish" data-gdopen="'+esc(key)+'" aria-expanded="'+(S.gdopen===key)+'">'+(S.gdopen===key?"▾ ":"▸ ")+(itemsOf(d).length?esc(itemCount(d)):"Drawings and documents")+'</button></td>'
      +'<td class="mono">'+esc(d.due||"—")+'</td><td class="mono">'+esc(d.status==="Issued"?d.issued||"—":"—")+'</td>'
      +'<td><span class="chip '+tm[1]+'">'+tm[0]+'</span>'+(tm[2]?'<span class="t2">'+esc(tm[2])+'</span>':"")+'</td>'
      +'<td>'+(d.code?codeChip(d)+'<span class="t2 mono">'+esc(d.codeDate||"")+'</span>':d.status==="Issued"?'<span class="chip warn">Awaiting</span>':"—")+'</td>'
      +'<td class="cmt">'+(d.comments?esc(d.comments):'<span class="t2">—</span>')+'</td>'
      +'<td>'+(d.action?'<span class="chip '+(/resubmit|redo/i.test(d.action)?"bad":d.action==="Closed"||d.action==="Proceed"?"good":"warn")+'">'+esc(d.action)+'</span>':"—")+'</td>'
      +'<td>'+(can?'<button class="btn sm" data-gdedit="'+esc(key)+'">Update</button>':"")+'</td></tr>';
    if(S.gdopen===key)h+='<tr class="sel"><td colspan="9">'+itemsTable(c,pr,d,can)+'</td></tr>'});
  return h+'</tbody></table></div><div class="pad hint0">On time means sent on or before the due date. Review codes '+esc(badCodes().join(", "))+' also take points off the department’s KPIs, as set under Projects → Rules.</div></section>'}
/* the drawings and documents inside one submittal, each with its own revision, code, comments and file link */
function itemsTable(c,pr,d,can){var it=itemsOf(d),key=pr.id+"|"+d.id,n=itemCodes(d);
  var h='<div class="items"><div class="chips">'+["A","B","C","D","Rejected"].filter(function(k){return n[k]}).map(function(k){return codeChip({code:k}).replace(">"+k+"<",">"+k+" · "+n[k]+"<")}).join(" ")+(n.none?' <span class="chip">Not coded · '+n.none+'</span>':"")+'</div>'
    +'<table class="gd"><thead><tr><th>No.</th><th>Title</th><th>Type</th><th>Rev</th><th>Code</th><th>Comments</th><th>File</th><th></th></tr></thead><tbody>';
  if(!it.length)h+='<tr><td colspan="8" style="color:var(--muted)">No drawings or documents yet. Add them below or upload a submittal register.</td></tr>';
  it.forEach(function(x){var ik=key+"|"+x.id;
    if(S.gditem===ik&&can){h+='<tr class="sel"><td><input type="text" id="gi-no" maxlength="80" value="'+esc(x.no||"")+'" aria-label="Number"></td><td><input type="text" id="gi-title" maxlength="200" value="'+esc(x.title||"")+'" aria-label="Title"></td>'
      +'<td><select id="gi-kind">'+KINDS.map(function(o){return '<option'+(o===(x.kind||"Drawing")?" selected":"")+'>'+o+'</option>'}).join("")+'</select></td><td><input type="text" id="gi-rev" maxlength="10" class="num6" value="'+esc(x.rev||"")+'" aria-label="Revision"></td>'
      +'<td><select id="gi-code">'+[""].concat(CODES).map(function(o){return '<option'+(o===(x.code||"")?" selected":"")+'>'+esc(o)+'</option>'}).join("")+'</select></td><td><input type="text" id="gi-com" maxlength="800" value="'+esc(x.comments||"")+'" aria-label="Comments"></td>'
      +'<td><input type="url" id="gi-link" maxlength="500" placeholder="https://…" value="'+esc(x.link||"")+'" aria-label="File link"></td><td><button class="btn sm pri" data-gisave="'+esc(ik)+'">Save</button> <button class="btn sm" data-giedit="">Cancel</button> <button class="btn sm danger" data-gidel="'+esc(ik)+'">Delete</button></td></tr>';return}
    h+='<tr><td class="mono">'+esc(x.no||"—")+'</td><td>'+esc(x.title||"")+'</td><td>'+esc(x.kind||"Drawing")+'</td><td class="mono">'+esc(x.rev||"")+'</td><td>'+(x.code?codeChip(x):"—")+'</td><td class="cmt">'+(x.comments?esc(x.comments):'<span class="t2">—</span>')+'</td>'
      +'<td>'+(/^https?:/i.test(x.link||"")?'<a href="'+esc(x.link)+'" target="_blank" rel="noopener noreferrer">Open</a>':"—")+'</td><td>'+(can?'<button class="btn sm" data-giedit="'+esc(ik)+'">Edit</button>':"")+'</td></tr>'});
  h+='</tbody></table>';
  if(can)h+='<div class="addrow" style="margin-top:8px"><input type="text" id="gn-no" maxlength="80" placeholder="Drawing / document no." aria-label="New number"><input type="text" id="gn-title" maxlength="200" placeholder="Title" aria-label="New title"><select id="gn-kind" aria-label="Type">'+KINDS.map(function(o){return '<option>'+o+'</option>'}).join("")+'</select><input type="text" id="gn-rev" maxlength="10" class="num6" placeholder="Rev" aria-label="New revision"><button class="btn sm" data-giadd="'+esc(key)+'">Add</button></div>';
  return h+'<p class="hint0">Each drawing’s code counts in the department’s first-time-right KPI (A or B = right first time). The submittal’s own code and sent date drive the on-time KPI and the code '+esc(badCodes().join(", "))+' deductions.</p></div>'}
/* every drawing and document across all submittals, searchable by number or title */
function docRegister(c,all,f){var rows=[];all.forEach(function(x){itemsOf(x.d).forEach(function(y,j){rows.push({pr:x.pr,d:x.d,i:x.i,y:y,j:j})})});
  var q=(f.q||"").toLowerCase(),kd=S.gdkind||"";
  rows=rows.filter(function(r){if(f.p&&r.pr.id!==f.p)return false;if(f.dept&&r.d.dept!==f.dept)return false;if(kd&&r.y.kind!==kd&&!(kd==="Drawing"&&!r.y.kind))return false;
    if(f.st==="bad"&&!(isBad(r.y.code)||r.y.code==="D"||r.y.code==="Rejected"))return false;if(f.st==="nocode"&&r.y.code)return false;
    return !q||(r.y.no+" "+r.y.title+" "+(r.y.comments||"")+" "+(r.d.sub||"")+" "+r.d.name+" "+r.pr.name).toLowerCase().indexOf(q)>=0}).sort(function(a,b){return String(a.y.no).localeCompare(String(b.y.no))||String(a.d.issued||"").localeCompare(String(b.d.issued||""))});
  var h='<div class="filters"><select id="gd-kind" aria-label="Type"><option value="">Drawings and documents</option>'+KINDS.map(function(k){return '<option'+(kd===k?" selected":"")+'>'+k+'</option>'}).join("")+'</select><span class="hint0">'+rows.length+' shown. Use the filters and search above; open a submittal from the Submittals view to edit.</span></div>';
  h+='<div class="scroll"><table class="gd"><thead><tr><th>No.</th><th>Title</th><th>Type</th><th>Rev</th><th>Code</th><th>Project</th><th>Submittal</th><th>Sent</th><th>Comments</th><th>File</th></tr></thead><tbody>'
    +(rows.length?rows.slice(0,800).map(function(r){return '<tr><td class="mono">'+esc(r.y.no||"—")+'</td><td>'+esc(r.y.title||"")+'</td><td>'+esc(r.y.kind||"Drawing")+'</td><td class="mono">'+esc(r.y.rev||"")+'</td><td>'+(r.y.code?codeChip(r.y):"—")+'</td><td><span class="mono">'+esc(r.pr.code||"")+'</span></td><td><span class="mono">'+esc(r.d.sub||"")+'</span><span class="t2">'+esc(r.d.name)+' · '+esc(r.d.dept||"")+'</span></td><td class="mono">'+esc(r.d.issued||"—")+'</td><td class="cmt">'+esc(r.y.comments||"")+'</td><td>'+(/^https?:/i.test(r.y.link||"")?'<a href="'+esc(r.y.link)+'" target="_blank" rel="noopener noreferrer">Open</a>':"—")+'</td></tr>'}).join("")
      :'<tr><td colspan="10" style="color:var(--muted)">No drawings or documents yet. Upload a submittal register above.</td></tr>')+'</tbody></table></div>'+(rows.length>800?'<p class="pad hint0">Showing the first 800; narrow the search to see the rest.</p>':"");
  return h}
function gdClick(t,d){
  if(d.gdview){S.gdview=d.gdview;render();return true}
  if(d.gdopen!==undefined){S.gdopen=S.gdopen===d.gdopen?null:d.gdopen;S.gditem=null;render();return true}
  if(d.giedit!==undefined){S.gditem=d.giedit||null;if(S.gditem){var gk=S.gditem.split("|");S.iorig=clone(byId((byId((S.projects[gk[0]]||{}).deliverables,gk[1])||{}).items,gk[2])||null)}render();return true}
  if(d.giadd){var kk=d.giadd.split("|"),pa=S.projects[kk[0]],no=$("#gn-no").value.trim(),ti=$("#gn-title").value.trim();if(!pa)return true;if(!no&&!ti){toast("Enter the number or title.");return true}
    var nw={id:subId(),no:no.slice(0,80),title:ti.slice(0,200),kind:$("#gn-kind").value,rev:$("#gn-rev").value.trim().slice(0,10),code:"",comments:"",link:""};saveDeliv(pa,function(a){var x=byId(a,kk[1]);if(!x)return false;(x.items=x.items||[]).push(nw)},"Added.");return true}
  if(d.gisave||d.gidel){var kg=(d.gisave||d.gidel).split("|"),pg=S.projects[kg[0]];if(!pg)return true;
    if(d.gidel){if(t.dataset.sure!=="1"){t.dataset.sure="1";t.textContent="Confirm delete";return true}S.gditem=null;saveDeliv(pg,function(a){var x=byId(a,kg[1]),y=x&&byId(x.items,kg[2]);if(!y)return false;x.items.splice(x.items.indexOf(y),1)},"Deleted.");return true}
    var lk=$("#gi-link").value.trim(),nv={no:$("#gi-no").value.trim().slice(0,80),title:$("#gi-title").value.trim().slice(0,200),kind:$("#gi-kind").value,rev:$("#gi-rev").value.trim().slice(0,10),code:$("#gi-code").value,comments:$("#gi-com").value.trim().slice(0,800),link:/^https?:\/\//i.test(lk)?lk.slice(0,500):""};
    if(lk&&!nv.link){toast("The file link must start with https://");return true}
    S.gditem=null;saveDeliv(pg,function(a){var x=byId(a,kg[1]),y=x&&byId(x.items,kg[2]);if(!y)return false;x.items[x.items.indexOf(y)]=onTop(y,S.iorig,nv);var w=worstCode(x.items);if(!x.code&&w){x.code=w;x.codeDate=x.codeDate||iso(new Date());x.action=x.action||ACTION_OF[w]||""}},"Saved.");return true}
  if(d.gdedit!==undefined){S.gdedit=d.gdedit||null;if(S.gdedit){var ge=S.gdedit.split("|");S.dorig=clone(byId((S.projects[ge[0]]||{}).deliverables,ge[1])||null)}render();return true}
  if(d.gddel){if(t.dataset.sure!=="1"){t.dataset.sure="1";t.textContent="Confirm delete";return true}var kk=d.gddel.split("|"),pd=S.projects[kk[0]];if(!pd)return true;
    S.gdedit=null;dropDeliv(pd,kk[1],"Deliverable deleted.");return true}
  if(d.gdsave){var k=d.gdsave.split("|"),pr=S.projects[k[0]],i=k[1];if(!pr)return true;var old=byId(pr.deliverables,i);if(!old){toast("Someone else deleted this submittal.");S.gdedit=null;render();return true}
    var today=iso(new Date()),v=clone(old),code=$("#gd-code").value,nm=$("#gd-name").value.trim();if(!nm){toast("Name the deliverable.");return true}
    v.name=nm.slice(0,140);v.dept=$("#gd-dept2").value;v.due=$("#gd-due").value;v.days=+$("#gd-days").value>0?Math.round(+$("#gd-days").value):"";v.hours=+$("#gd-hours").value>0?Math.round(+$("#gd-hours").value):"";v.issued=$("#gd-issued").value;v.status=v.issued?"Issued":(old.status==="Issued"?"In progress":old.status||"Planned");
    v.rev=$("#gd-rev").value.trim().slice(0,10);v.code=code;v.codeDate=code?($("#gd-codeDate").value||today):"";v.comments=$("#gd-comments").value.trim().slice(0,1500);v.action=$("#gd-action").value||ACTION_OF[code]||"";
    if(code&&!v.issued){toast("Enter the sent date before the review code.");return true}
    v=onTop(old,S.dorig,v);S.gdedit=null;saveDeliv(pr,function(a){a[a.indexOf(byId(a,i))]=v},isBad(code)?"Saved. Code "+code+" is deducted from "+(v.dept||"the department")+"’s KPI scores for "+plabel(v.codeDate.slice(0,7))+".":"Deliverable updated.");return true}
  return false}
function gdFilter(t){if(t.id==="yp-dept"){S.ydept=t.value;return true}if(t.id==="gd-kind"){S.gdkind=t.value;return true}if(t.id==="gd-imp-p")return false;if(!/^gd-(p|dept|st|q)$/.test(t.id||""))return false;var f=S.gdf||(S.gdf={});if(t.id==="gd-q"&&(f.q||"")===t.value)return false;f[t.id.slice(3)]=t.value;return true}
/* ---------- company objectives (annual operating plan) ---------- */
var OSTAT={"Not started":"","On track":"good","At risk":"warn","Off track":"bad","Done":"good"};
function canObj(c,k){return !c.preview&&!!S.db&&(S.me.role==="admin"||S.me.role==="executive"||(!!c.mine&&k.owner===c.mine))}
function viewObjectives(c){
  var objs=Object.keys(S.objectives).map(function(k){return S.objectives[k]}).filter(Boolean).sort(function(a,b){return a.n-b.n});
  if(!objs.length)return '<section class="sheet"><h2>Objectives</h2><div class="empty">No objectives have been loaded yet.</div></section>';
  var ks=Object.keys(S.okpis).map(function(id){var x=clone(S.okpis[id]);x.id=id;return x}).sort(function(a,b){return (a.order||0)-(b.order||0)});
  var mgmt=!c.preview&&!!S.db&&(S.me.role==="admin"||S.me.role==="executive");
  var set=ks.filter(function(k){return k.target}).length,rep=ks.filter(function(k){return k.actual}).length,ok=ks.filter(function(k){return k.status==="On track"||k.status==="Done"}).length;
  var h='<section class="sheet"><h2>2027 objectives · WIDEVUES annual operating plan (draft)</h2><div class="tiles"><div><span class="lbl">Objectives</span><div class="big">'+objs.length+'</div></div><div><span class="lbl">Targets set</span><div class="big">'+set+' / '+ks.length+'</div></div><div><span class="lbl">Results reported</span><div class="big">'+rep+' / '+ks.length+'</div></div><div><span class="lbl">On track or done</span><div class="big">'+ok+'</div></div></div></section>';
  objs.forEach(function(o){
    var list=ks.filter(function(k){return k.obj===o.n});
    h+='<section class="sheet"><h2><span class="grade" style="margin:0">'+esc(o.n)+'</span> '+esc(o.title)+'</h2><div class="pad" style="border-bottom:1px solid var(--line);color:var(--muted);font-size:14px;max-width:80ch">'+esc(o.text)+'</div>';
    if(!list.length){h+='<div class="empty">No department KPI proposed for this objective yet.</div></section>';return}
    h+='<div class="scroll"><table><thead><tr><th>Department</th><th>KPI</th><th>Baseline</th><th>2027 target</th><th>Latest result</th><th>Status</th><th></th></tr></thead><tbody>';
    list.forEach(function(k){var ow=S.roster[k.owner],mine=c.seatId&&k.owner===c.seatId,ed=canObj(c,k);
      h+='<tr class="'+(S.oedit===k.id?"sel":"")+'"><td><b>'+esc(k.dept)+'</b><span class="t2">'+esc(ow?ow.name:"")+(mine?" · you":"")+'</span></td><td>'+esc(k.kpi)+'<span class="t2">'+esc(k.contribution)+'</span></td><td>'+esc(k.baseline||"—")+'</td><td>'+(k.target?'<span class="mono">'+esc(k.target)+'</span>':'<span class="chip warn">Not set</span>')+'</td><td>'+(k.actual?'<span class="mono">'+esc(k.actual)+'</span>':"—")+(k.note?'<span class="t2">'+esc(k.note)+'</span>':"")+'</td><td><span class="chip '+(OSTAT[k.status]||"")+'">'+esc(k.status||"Not started")+'</span></td><td>'+(ed?'<button class="btn sm" data-oedit="'+esc(S.oedit===k.id?"":k.id)+'">'+(S.oedit===k.id?"Cancel":"Update")+'</button>':"")+'</td></tr>';
      if(S.oedit===k.id&&ed){h+='<tr><td colspan="7" style="background:var(--sunk)"><div class="form" style="padding:8px 0">'
        +(mgmt?'<label class="f"><span class="lbl">Baseline / period</span><input type="text" id="oe-baseline" maxlength="80" value="'+esc(k.baseline||"")+'"></label><label class="f"><span class="lbl">2027 target</span><input type="text" id="oe-target" maxlength="80" value="'+esc(k.target||"")+'"></label>':"")
        +'<label class="f"><span class="lbl">Latest result</span><input type="text" id="oe-actual" maxlength="80" value="'+esc(k.actual||"")+'"></label><label class="f"><span class="lbl">Status</span><select id="oe-status">'+Object.keys(OSTAT).map(function(s){return '<option'+(s===(k.status||"Not started")?" selected":"")+'>'+s+'</option>'}).join("")+'</select></label>'
        +'<label class="f full"><span class="lbl">Note</span><input type="text" id="oe-note" maxlength="300" value="'+esc(k.note||"")+'"></label><div class="full"><button class="btn pri" data-osave="'+esc(k.id)+'">Save</button>'+(mgmt?"":' <span style="color:var(--muted);font-size:13px">Baseline and target are set by management.</span>')+'</div></div></td></tr>'}});
    h+='</tbody></table></div></section>'});
  return h}
function objClick(t,d){
  if(d.oedit!==undefined){S.oedit=d.oedit||null;render();return true}
  if(d.osave){var id=d.osave,k=clone(S.okpis[id]),c=ctx();if(!S.okpis[id]||!canObj(c,k))return true;
    if($("#oe-baseline"))k.baseline=$("#oe-baseline").value.trim();if($("#oe-target"))k.target=$("#oe-target").value.trim();
    k.actual=$("#oe-actual").value.trim();k.status=$("#oe-status").value;k.note=$("#oe-note").value.trim();k.updatedBy=S.me.id;k.updatedAt=new Date().toISOString();
    S.oedit=null;write(function(){return S.db.doc("okpis/"+id).set(k)},"Objective KPI updated.");return true}
  return false}

/* ---------- events ---------- */
document.addEventListener("click",function(ev){
  var t=ev.target.closest("button,a,[data-ym]");if(!t)return;var d=t.dataset;
  if(t.tagName==="A"&&t.parentNode&&t.parentNode.id==="tabs"){var hh=t.getAttribute("href").slice(1);S.want=hh;if(S.tab!==hh){S.tab=hh;S.sel=null;S.assign=null;S.pedit=null;S.oedit=null;render()}return}
  if(d.nhead){S.nhead=S.nhead===d.nhead?null:d.nhead;render();return}
  if(d.vhead!==undefined){S.vhead=d.vhead||null;S.sel=null;render();var vh=$("#vhead");if(vh)vh.scrollIntoView({block:"start"});return}
  if(ypClick(t,d))return;
  if(fillClick(t,d)||gdClick(t,d)||projClick(t,d)||objClick(t,d))return;
  if(t.id==="p-prev"&&S.period>FIRST){S.period=shift(S.period,-1);S.dirty=false;render()}
  else if(t.id==="p-next"&&S.period<curPeriod()){S.period=shift(S.period,1);S.dirty=false;render()}
  else if(d.save){saveEntry(S.sel,d.save)}
  else if(t.id==="claim-go"){var v=$("#claim-sel").value;if(!v){toast("Choose your name first.");return}
    if(S.me.isOwner){link(S.me.id,v,"Signed in to your job card.");return}
    chain=chain.then(function(){return S.db.doc("claims/"+S.me.id).set({seat:v,at:new Date().toISOString()})}).then(function(){toast("Request sent.")},function(){toast("Your access level cannot send a request. Ask your team leader to assign your account to your seat.")})}
  else if(t.id==="unclaim"){write(function(){return S.db.doc("claims/"+S.me.id).delete()},"Request cancelled.")}
  else if(d.confirm&&!d.m){link(d.confirm,d.seat,"Account confirmed.")}
  else if(d.reject){var r=d.reject;write(function(){return S.db.doc("claims/"+r).delete()},"Request rejected.")}
  else if(d.pick){S.assign=null;link(d.pick,d.seat,"Account assigned.")}
  else if(d.assign!==undefined){S.assign=d.assign||null;render();var q=$("#asg-q");if(q)q.focus()}
  else if(d.unlink){var u=d.unlink;if(d.sure){write(function(){return S.db.doc("links/"+u).delete().then(function(){return S.db.doc("claims/"+u).delete()})},"Account removed from the seat.")}else{d.sure="1";t.textContent="Confirm remove"}}
  else if(d.open!==undefined){S.sel=d.open||null;S.dirty=false;if(d.goto){S.tab=d.goto;location.hash=d.goto}render();var el=$("#detail");if(el)el.scrollIntoView({block:"start",behavior:"auto"})}
  else if(d.filter!==undefined){S.filter=d.filter;render()}
});
document.addEventListener("input",function(ev){var t=ev.target;
  if(projInput(t))return;
  if(t.id==="asg-q"){var seat=S.assign,box=$("#asg-res");if(!S.user||!box)return;
    S.user.search(t.value.trim()).then(function(hits){if(S.assign!==seat||!$("#asg-res"))return;box=$("#asg-res");box.textContent="";
      hits=hits.filter(function(h){return h.id&&!S.links[h.id]});
      if(!hits.length){var sp=document.createElement("span");sp.className="t2";sp.textContent=t.value.trim()?"No matching colleague without a seat. People outside your Claude organization cannot be found here.":"";box.appendChild(sp);return}
      hits.forEach(function(h){var b=document.createElement("button");b.className="btn sm";b.dataset.pick=h.id;b.dataset.seat=seat;b.textContent=h.name||"Unnamed account";box.appendChild(b)})});return}
  if(!t.dataset||!t.dataset.k)return;
  var k=t.dataset.k,d=S.draft[k]||(S.draft[k]={a:null,n:""});
  if(t.dataset.f==="a")d.a=t.value===""||isNaN(+t.value)?null:+t.value;else d.n=t.value;
  if(t.type==="range"){var o=t.parentNode.querySelector("output");if(o)o.textContent=t.value+" / 10";t.parentNode.classList.remove("unset")}S.dirty=true;if(S.tab==="fill")fillAutosave()});
/* render waits while a field has the cursor; a search box filters as you type, so leave it, draw, and put the cursor back */
function renderKeep(q){var e=document.activeElement,on=!!(e&&e.matches&&e.matches(q)),pos=on?e.selectionStart:0;if(on)e.blur();render();if(on){var n=$(q);if(n){n.focus();try{n.setSelectionRange(pos,pos)}catch(x){}}}}
/* live search in the deliverables tracker: filters as you type and keeps the cursor in the box */
var gdqT=null;document.addEventListener("input",function(ev){var t=ev.target;if(t.id!=="gd-q")return;clearTimeout(gdqT);gdqT=setTimeout(function(){var f=S.gdf||(S.gdf={});if((f.q||"")===t.value)return;f.q=t.value;renderKeep("#gd-q")},350)});
document.addEventListener("change",function(ev){var t=ev.target;
  if(t.id==="viewas"){S.viewAs=t.value||null;S.sel=null;S.dirty=false;S.assign=null;render();return}
  if(t.dataset&&(t.dataset.k||t.dataset.tp)){S.pending=true;if(t.type==="range"){render();return}}
  if(gdFilter(t)){render();return}
  if(t.closest&&t.closest("#pform")&&(t.dataset.pd||t.dataset.ph!=null||/^pf-(start|days|hours)$/.test(t.id))){collectForm();render()}});
/* a field on the page was changed and not saved yet: background refreshes wait (api.js), so nothing typed is lost */
["input","change"].forEach(function(k){document.addEventListener(k,function(ev){var t=ev.target;if(t&&t.closest&&t.closest("#view"))S.typing=true},true)});
document.addEventListener("focusout",function(ev){if(ev.target&&ev.target.id==="asg-q")return;setTimeout(function(){if(S.pending)render()},0)});
function route(){var h=location.hash.replace("#","");if(/^[a-z0-9]{2,20}$/.test(h)&&h!==S.tab){S.want=h;S.tab=h;S.sel=null;S.assign=null;S.pedit=null;S.oedit=null}render()}
window.addEventListener("hashchange",route);

/* ---------- boot ---------- */
var slowT;
function sub(name){S.db.collection(name).onSnapshot(function(snap){var o={};snap.docs.forEach(function(d){var x=d.data();if(x)o[d.id]=x});S[name]=o;S.loaded[name]=true;
    if(!snap.metadata.fromCache){S.fresh++;if(S.fresh>=COLS.length){clearTimeout(slowT);S.slow=false}}
    if(allLoaded())moveStaged();render()},
  function(e){S.err=(e&&e.code)||"error";S.loaded[name]=true;clearTimeout(slowT);S.slow=false;render()})}
function boot(){
  route();
  if(!window.TRlink||!window.TRlink.use){S.ready=true;render();return}
  Promise.all([window.TRlink.use("db"),window.TRlink.use("user")]).then(function(r){
    S.db=r[0];S.user=r[1];S.ready=true;
    var p=S.user?S.user.me():Promise.resolve({id:null,isOwner:false,canEdit:false,name:""});
    return p.then(function(x){S.me=x;
      if(!S.db){render();return}
      slowT=setTimeout(function(){S.slow=true;COLS.forEach(function(k){S.loaded[k]=true});render()},10000);
      COLS.forEach(sub)})
  }).catch(function(){S.ready=true;render()});
}
window.TRrender=render;window.TRstate=S;
window.TRapp={budgetTotal:budgetTotal,editing:function(){/* a button waiting for its second, confirming click also holds a refresh, for up to a minute */
  S.armed=$('#view [data-sure="1"]')?(S.armed||0)+1:0;return S.typing||!!S.pedit||(S.armed>0&&S.armed<4)},projName:pname,uidOfSeat:uidOfSeat,alarmsFor:alarmsFor,alarmCount:alarmCount,reportsOf:reportsOf,lineMgr:lineMgr,projAlerts:projAlerts,alertText:alertText,readAlerts:readAlerts,markAlerts:markAlerts,needsJust:needsJust,esc:esc,ctx:ctx,seats:seats,descendants:descendants,write:write,toast:toast,score:score,entryOf:entryOf,used:used,tStatus:tStatus,tWeek:tWeek,otList:otList,otApp:otApp,iso:iso,wkStart:wkStart,wkShift:wkShift,plabel:plabel,shift:shift,cfg:cfg,projects:projects,meter:meter,hrs:hrs,inScope:inScope,cat:cat,teamNames:teamNames,kpisOf:kpisOf,penalties:penalties,newId:newId,onProject:onProject,plannedOn:plannedOn,needHours:needHours,ypDepts:ypDepts,finishOf:finishOf,workdays:workdays,isWorkday:isWorkday,shortName:shortName,statusOf:statusOf,isBad:isBad,MON:MON,xDate:xDate,xDept:xDept,renderKeep:renderKeep};
/* the screens live in the files loaded after this one: start only when all of them are in, however slow the connection */
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",boot);else boot();
})();
