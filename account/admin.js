// Admin dashboard: users & rights, online now, queries, credits & payments. All data comes from /admin-data (administrator only).
const el=id=>document.getElementById(id);
const SITES={dsm:'DSM',forecast:'Forecast',maps:'Grid Map & RE Location',bess:'BESS Operations'};
const WHERE={...SITES,portal:'Portal'};
const ONLINE_MIN=5;
let D=null;
const ist=t=>t?new Date(t).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'}):'–';
const num=(v,d=0)=>Number(v||0).toLocaleString('en-IN',{maximumFractionDigits:d});
const ago=t=>{if(!t)return 'never';const m=Math.round((Date.parse(D.now)-Date.parse(t))/6e4);
  return m<1?'just now':m<60?m+' min ago':m<1440?Math.round(m/60)+' h ago':Math.round(m/1440)+' day(s) ago'};
const online=u=>u.last_seen&&Date.parse(D.now)-Date.parse(u.last_seen)<ONLINE_MIN*6e4;
const h=(tag,props={},kids=[])=>{const e=document.createElement(tag);for(const [k,v] of Object.entries(props)){if(k==='text')e.textContent=v;else if(k==='class')e.className=v;else if(k.startsWith('on'))e[k]=v;else e.setAttribute(k,v)}
  for(const c of [].concat(kids))if(c!=null)e.append(c);return e};
const msg=(t,bad)=>{el('message').textContent=t;el('message').style.background=bad?'#fee2e2':'#e6efe9'};
async function post(path,body){
  const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!r.ok)throw Error((await r.text()).slice(0,200)||'Request failed.');
  return r.json().catch(()=>({}));
}
async function act(fn,done){try{msg('');await fn();if(done)msg(done);await load()}catch(e){msg(e.message,true)}}

/* ---------- tabs ---------- */
document.querySelectorAll('.adm-tabs button').forEach(b=>b.onclick=()=>show(b.dataset.tab));
function show(tab){if(tab==='data')setTimeout(()=>coverage().catch(e=>msg('Could not read the data list: '+e.message,true)));document.querySelectorAll('.adm-tabs button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===tab)));
  for(const t of ['overview','users','queries','billing','operator','data'])el('tab-'+t).classList.toggle('hide',t!==tab);history.replaceState(null,'','#'+tab)}

/* ---------- overview ---------- */
function overview(){
  const U=D.users,now=Date.parse(D.now),day=864e5;
  const on=U.filter(online),today=U.filter(u=>u.last_seen&&now-Date.parse(u.last_seen)<day);
  const newMonth=U.filter(u=>now-Date.parse(u.created_at)<30*day);
  const waiting=U.reduce((n,u)=>n+Object.values(u.access||{}).filter(s=>s==='pending').length,0);
  const openQ=D.queries.filter(q=>q.status==='open').length;
  const used=U.reduce((a,u)=>a+Number(u.used_30d||0),0),uses=U.reduce((a,u)=>a+Number(u.uses_30d||0),0);
  const paid=D.credits.filter(c=>c.source==='payment').reduce((a,c)=>a+Number(c.amount_inr||0),0);
  const paid30=D.credits.filter(c=>c.source==='payment'&&now-Date.parse(c.at)<30*day).reduce((a,c)=>a+Number(c.amount_inr||0),0);
  const bal=U.reduce((a,u)=>a+Number(u.balance||0),0);
  const T=[['Registered users',num(U.length),`${num(newMonth.length)} joined in the last 30 days`,'users',''],
    ['Online now',num(on.length),`active in the last ${ONLINE_MIN} minutes`,'users','online'],
    ['Active today',num(today.length),'used a site in the last 24 hours','users',''],
    ['Waiting for approval',num(waiting),'site access requests','users','waiting'],
    ['Open queries',num(openQ),'questions waiting for your reply','queries',''],
    ['Uses (30 days)',num(uses),'paid features used','billing',''],
    ['Credits used (30 days)',num(used,2),D.billing?'charged to users':'billing is off: nothing charged','billing',''],
    ['Credits left with users',num(bal,2),'total of all balances','billing',''],
    ['Amount collected',`₹ ${num(paid,2)}`,paid?`₹ ${num(paid30,2)} in the last 30 days`:'online payments not connected yet','billing',''],
    ['Due for erasing',num((D.due||[]).length),'unused accounts (Privacy Notice)','users',''],
    ['Billing',D.billing?'ON':'OFF',D.billing?'users pay credits per use':'everything is free','billing',''],
    ['Data uploaded','Calendar','RPC, TRAS down, frequency and IEX dates','data','']];
  el('tiles').replaceChildren(...T.map(([k,v,s,tab,f])=>h('div',{class:'tile click',title:'Open',onclick:()=>{show(tab);if(f){el('u_f').value=f;users()}}},[h('div',{class:'k',text:k}),h('div',{class:'v',text:v}),h('div',{class:'s',text:s})])));
  el('online').replaceChildren(on.length?h('table',{class:'t'},[h('thead',{},h('tr',{},['User','Where','Last signal'].map(x=>h('th',{text:x})))),
    h('tbody',{},on.map(u=>h('tr',{},[h('td',{},[h('span',{class:'dot'}),u.email]),h('td',{text:WHERE[u.last_site]||u.last_site||'Portal'}),h('td',{text:ago(u.last_seen)})])))]):h('p',{class:'muted',text:'Nobody is online right now.'}));
  const by=new Map();for(const s of D.summary){const e=by.get(s.action)||{n:0,c:0};e.n+=Number(s.uses);e.c+=Number(s.credits);by.set(s.action,e)}
  const label=new Map(D.prices.map(p=>[p.action,p.label]));
  const rows=[...by].sort((a,b)=>b[1].n-a[1].n);
  el('topuse').replaceChildren(rows.length?h('table',{class:'t'},[h('thead',{},h('tr',{},[h('th',{text:'Feature'}),h('th',{class:'right',text:'Uses'}),h('th',{class:'right',text:'Credits'})])),
    h('tbody',{},rows.map(([a,e])=>h('tr',{},[h('td',{text:label.get(a)||a}),h('td',{class:'right',text:num(e.n)}),h('td',{class:'right',text:num(e.c,2)})])))]):h('p',{class:'muted',text:'No use recorded yet.'}));
  const openBtn=document.querySelector('[data-tab="queries"]');openBtn.querySelector('.count')?.remove();if(openQ)openBtn.append(h('span',{class:'count',text:String(openQ)}));
}

/* ---------- users & rights ---------- */
function chip(s){return h('span',{class:'chip '+({approved:'ok',pending:'wait',revoked:'no'}[s]||'none'),text:{approved:'Approved',pending:'Waiting',revoked:'Revoked'}[s]||'No access'})}
function openSites(){
  const au=el('auth-on');if(au){au.checked=D.authRequired!==false;
    au.onchange=()=>act(()=>post('/admin-action',{op:'auth',on:au.checked}),au.checked?'Sign-in is required again.':'Sign-in is switched off: anyone can open the ticked sites.')}
  const box=el('open-list');if(!box)return;const cur=new Set(D.open||[]);
  box.replaceChildren(...Object.entries(SITES).map(([site,name])=>{
    const c=h('input',{type:'checkbox'});c.checked=cur.has(site);
    c.onchange=()=>{const list=Object.keys(SITES).filter(k=>k===site?c.checked:cur.has(k));
      act(()=>post('/admin-action',{op:'open',sites:list}),`${name}: ${c.checked?'open to all users':'approval needed again'}.`)};
    const l=h('label',{style:'display:inline-flex;gap:6px;align-items:center;margin-right:18px'},[c,h('span',{text:name})]);return l}));
}
function users(){
  const q=el('u_q').value.trim().toLowerCase(),f=el('u_f').value;
  const list=D.users.filter(u=>(!q||u.email.toLowerCase().includes(q))&&(!f||(f==='online'&&online(u))||(f==='waiting'&&Object.values(u.access||{}).includes('pending'))
    ||(f==='queries'&&u.open_queries>0)||(f==='unconfirmed'&&!u.confirmed)));
  el('u_n').textContent=`${list.length} of ${D.users.length} user(s)`;
  el('u_rows').replaceChildren(...list.map(u=>{
    const rights=h('div',{class:'rights'},Object.entries(SITES).flatMap(([site,name])=>{
      const cur=(u.access||{})[site]||'';
      const s=h('select',{class:'acc','aria-label':name+' access for '+u.email},[['','No access'],['pending','Waiting'],['approved','Approved'],['revoked','Revoked']].map(([v,t])=>{const o=h('option',{value:v,text:t});if(v===cur)o.selected=true;return o}));
      s.onchange=()=>{if(!s.value){s.value=cur;return msg('To remove access choose “Revoked”.',true)}act(()=>post('/admin-action',{op:'access',uid:u.uid,site,status:s.value}),`${name} access for ${u.email}: ${s.options[s.selectedIndex].text}.`)};
      return [h('span',{text:name}),s];
    }));
    const isAdmin=u.email.toLowerCase()===String(D.me).toLowerCase();
    return h('tr',{},[
      h('td',{},[h('b',{text:u.email}),isAdmin?h('span',{class:'chip ok',style:'margin-left:.35rem',text:'Admin'}):null,h('br'),
        h('span',{class:'muted',text:`ID ${u.uid.slice(0,8)} · signs in with ${u.provider==='email'?'email & password':u.provider}`}),h('br'),
        u.confirmed?h('span',{class:'muted',text:'Email confirmed'}):h('span',{class:'chip wait',text:'Email not confirmed'}),h('br'),
        u.terms_at?h('span',{class:'muted',text:'Terms & privacy accepted '+ist(u.terms_at)}):h('span',{class:'chip none',text:'Terms not accepted yet'})]),
      h('td',{text:ist(u.created_at)}),
      h('td',{text:ist(u.last_sign_in)}),
      h('td',{},[online(u)?h('span',{class:'dot'}):null,ago(u.last_seen),u.last_seen?h('br'):null,u.last_seen?h('span',{class:'muted',text:WHERE[u.last_site]||u.last_site||'Portal'}):null]),
      h('td',{},isAdmin?h('span',{class:'muted',text:'All sites (Admin)'}):rights),
      h('td',{class:'right',text:num(u.balance,2)}),
      h('td',{class:'right'},[num(u.used_30d,2)+' cr',h('br'),h('span',{class:'muted',text:num(u.uses_30d)+' use(s)'})]),
      h('td',{class:'right',text:num(u.paid_inr,2)}),
      h('td',{},u.open_queries>0?h('button',{type:'button',text:`${u.open_queries} open`,onclick:()=>{show('queries');el('q_f').value='open';queries(u.email)}}):h('span',{class:'muted',text:'–'})),
      h('td',{},[
        h('button',{type:'button',text:'Give credits',onclick:()=>{const a=prompt(`Credits to add for ${u.email} (use a minus sign to remove):`,'100');if(a==null)return;const n=Number(a);
          if(!Number.isFinite(n)||!n)return msg('Enter a number other than 0.',true);const why=prompt('Reason (optional):','')||'';
          act(()=>post('/billing-admin',{op:'grant',email:u.email,amount:n,reason:why}),`Credits saved for ${u.email}.`)}}),
        h('button',{type:'button',text:'Reset password',onclick:()=>{if(confirm(`Email a password recovery code to ${u.email}? They then set a new password under “Forgot password?” on the sign-in page.`))
          act(()=>post('/admin-action',{op:'reset',email:u.email}),`Recovery code emailed to ${u.email}.`)}})])
    ]);
  }));
}
el('u_q').addEventListener('input',users);el('u_f').addEventListener('change',users);

function due(){
  const list=D.due||[];
  el('due-list').replaceChildren(list.length?h('table',{class:'t'},[h('thead',{},h('tr',{},['User','Last active','Rule','Credits left','Paid before',''].map(t=>h('th',{text:t})))),
    h('tbody',{},list.map(d=>h('tr',{},[h('td',{text:d.email}),h('td',{text:ist(d.last_active)+' ('+ago(d.last_active)+')'}),h('td',{text:d.rule}),
      h('td',{text:num(d.balance,2)}),h('td',{text:d.paid?'Yes':'No'}),
      h('td',{},h('button',{type:'button',text:'Erase account',onclick:()=>{
        if(!confirm(`Erase ${d.email} permanently?\n\nTheir account, site rights, credits, usage and questions are deleted and cannot be restored.`+(d.paid?' Payment records are kept in the archive.':'')))return;
        if(prompt('Type ERASE to confirm.')!=='ERASE')return msg('Not erased.');
        act(()=>post('/admin-action',{op:'delete',uid:d.uid}),`${d.email} was erased.`)}}))])))]):h('p',{class:'muted',text:'No accounts are due for erasing.'}));
}
/* ---------- queries ---------- */
function queries(only){
  const f=el('q_f').value,list=D.queries.filter(q=>(!f||q.status===f)&&(!only||q.email===only));
  el('q_n').textContent=`${list.length} quer${list.length===1?'y':'ies'}`+(only?` from ${only}`:'');
  el('q_list').replaceChildren(...(list.length?list.map(q=>{
    const ta=h('textarea',{placeholder:'Write your reply…','aria-label':'Reply to '+q.email});
    return h('div',{class:'q '+q.status},[
      h('div',{},[h('b',{text:q.subject}),' ',h('span',{class:'chip '+({open:'wait',answered:'ok',closed:'none'}[q.status]),text:{open:'Open',answered:'Answered',closed:'Closed'}[q.status]})]),
      h('div',{class:'muted',text:`${q.email} · ${ist(q.created_at)}`}),
      h('div',{class:'msg',text:q.message}),
      q.reply?h('div',{class:'reply',text:'Your reply ('+ist(q.replied_at)+'): '+q.reply}):null,
      q.status!=='closed'?ta:null,
      h('div',{},[
        q.status!=='closed'?h('button',{type:'button',text:'Send reply',onclick:()=>{if(!ta.value.trim())return msg('Write a reply first.',true);act(()=>post('/admin-action',{op:'answer',id:q.id,reply:ta.value.trim(),status:'answered'}),'Reply sent.')}}):null,
        q.status!=='closed'?h('button',{type:'button',text:'Close',onclick:()=>act(()=>post('/admin-action',{op:'answer',id:q.id,reply:ta.value.trim(),status:'closed'}),'Query closed.')}):
          h('button',{type:'button',text:'Reopen',onclick:()=>act(()=>post('/admin-action',{op:'answer',id:q.id,reply:'',status:'open'}),'Query reopened.')})])
    ]);
  }):[h('p',{class:'muted',text:'No queries here.'})]));
}
el('q_f').addEventListener('change',()=>queries());

/* ---------- credits & payments ---------- */
function billing(){
  const label=new Map(D.prices.map(p=>[p.action,p.label]));
  el('b_state').textContent=D.billing?'Billing is ON: each use takes credits from the user’s balance, and users without enough credits are stopped.':'Billing is OFF: every feature is free. Use is still recorded.';
  const sw=el('b_switch');sw.textContent=D.billing?'Switch billing OFF (make everything free)':'Switch billing ON (start charging credits)';
  sw.onclick=()=>{if(confirm(D.billing?'Make everything free?':'Start charging credits for each use? Users without enough credits will be stopped.'))act(()=>post('/billing-admin',{op:'switch',on:!D.billing}),'Billing switched '+(D.billing?'OFF.':'ON.'))};
  el('b_prices').replaceChildren(...D.prices.map(p=>{const i=h('input',{type:'number',min:'0',step:'any',value:String(p.credits),style:'max-width:7rem;padding:.35rem .5rem'});
    return h('tr',{},[h('td',{text:p.label}),h('td',{},i),h('td',{},h('button',{type:'button',text:'Save',onclick:()=>act(()=>post('/billing-admin',{op:'price',action:p.action,credits:Number(i.value)}),`Price saved: ${p.label}.`)}))])}));
  el('g_emails').replaceChildren(...D.users.map(u=>h('option',{value:u.email})));
  el('b_grant').onsubmit=e=>{e.preventDefault();act(()=>post('/billing-admin',{op:'grant',email:el('g_email').value.trim(),amount:Number(el('g_amount').value),reason:el('g_reason').value}),'Credits saved.').then(()=>el('b_grant').reset())};
  el('b_log').replaceChildren(...(D.credits.length?D.credits.map(c=>h('tr',{},[h('td',{text:ist(c.at)}),h('td',{text:c.email}),h('td',{text:c.source==='payment'?'Payment':'Given by Admin'}),
    h('td',{class:'right',text:num(c.amount,2)}),h('td',{class:'right',text:c.amount_inr==null?'–':num(c.amount_inr,2)}),h('td',{text:[c.reason,c.ref].filter(Boolean).join(' · ')||'–'})])):[h('tr',{},h('td',{colspan:'6',class:'muted',text:'Nothing yet.'}))]));
  el('b_sum').replaceChildren(...(D.summary.length?D.summary.map(s=>h('tr',{},[h('td',{text:s.email}),h('td',{text:label.get(s.action)||s.action}),h('td',{class:'right',text:num(s.uses)}),
    h('td',{class:'right',text:num(s.credits,2)}),h('td',{text:ist(s.last_use)}),h('td',{class:'right',text:num(s.balance,2)})])):[h('tr',{},h('td',{colspan:'6',class:'muted',text:'No use recorded yet.'}))]));
}

/* ---------- operator access (BESS) ---------- */
async function operators(){
  const r=await fetch('/operator-admin');if(!r.ok)throw Error('Could not load operator access.');
  const {approvals,plants}=await r.json(),labels=new Map();
  for(const p of plants)if(!labels.has(p.plant))labels.set(p.plant,p.label);
  const picker=el('operator-plant'),selected=picker.value||new URLSearchParams(location.search).get('operatorPlant');
  picker.replaceChildren(...[...labels].map(([id,label])=>new Option(label,id)));
  if(labels.has(selected))picker.value=selected;
  el('operator-form').hidden=!labels.size;el('operator-empty').hidden=Boolean(labels.size);
  el('operator-approvals').replaceChildren(...(approvals.length?approvals.map(item=>{
    const exp=new Date(item.expires_at),status=item.revoked_at?'Revoked':exp<=new Date(D.now)?'Expired':'Active';
    return h('tr',{},[h('td',{text:item.email}),h('td',{text:labels.get(item.plant)||item.plant}),h('td',{text:ist(item.expires_at)}),
      h('td',{},h('span',{class:'chip '+({Active:'ok',Expired:'wait',Revoked:'no'}[status]),text:status})),
      h('td',{},[h('button',{type:'button',text:'Renew',onclick:()=>{picker.value=item.plant;el('operator-email').value=item.email;el('operator-period').focus()}}),
        status==='Active'?h('button',{type:'button',text:'Revoke',onclick:()=>{if(confirm(`Revoke ${item.email}'s link?`))act(()=>post('/operator-approval',{plant:item.plant,email:item.email,months:0}),'Link revoked.').then(()=>{el('operator-link').hidden=true})}}):null])]);
  }):[h('tr',{},h('td',{colspan:'5',class:'muted',text:'No operator links yet.'}))]));
  el('operator-form').onsubmit=e=>{e.preventDefault();const b=el('operator-grant');if(b.disabled)return;b.disabled=true;
    (async()=>{try{msg('');const d=await post('/operator-approval',{plant:picker.value,email:el('operator-email').value.trim(),months:Number(el('operator-period').value)});
      el('operator-link-value').value=location.origin+'/operator#link='+d.link;el('operator-link').hidden=false;msg('Link created. Copy it and share it privately with the operator.');await operators()}
    catch(x){msg(x.message,true)}finally{b.disabled=false}})()};
  el('operator-copy').onclick=async()=>{try{await navigator.clipboard.writeText(el('operator-link-value').value);msg('Operator link copied.')}catch(e){el('operator-link-value').select();msg('Press Ctrl+C to copy the selected link.')}};
}

/* ---------- load ---------- */
async function load(){
  const r=await fetch('/admin-data');
  if(r.status===401){location.href='/';return}
  if(!r.ok){msg(r.status===403?'This page is for the Admin only.':'Could not load the dashboard. Try Refresh.',true);return}
  D=await r.json();
  el('whoami').textContent='Signed in as '+D.me;el('updated').textContent='Updated '+ist(D.now);
  overview();openSites();users();due();queries();billing();operators().catch(e=>msg(e.message,true));
}
el('refresh').onclick=()=>{load();if(location.hash==='#data')coverage(true)};
show(['overview','users','queries','billing','operator','data'].includes(location.hash.slice(1))?location.hash.slice(1):'overview');
load();setInterval(()=>{if(!document.hidden)load()},60000);

/* ---------- data uploaded (RPC library, TRAS down, frequency, IEX prices) ---------- */
const STORE='https://oudlmrnefxlwixzmjpvq.supabase.co/storage/v1/object/public/history/';
const KINDS=[['tras','TRAS down'],['freq','Frequency'],['iex_dam','IEX DAM'],['iex_gdam','IEX GDAM'],['iex_rtm','IEX RTM']];
let COV=null,covLoading=null;
const getJSON=u=>fetch(u,{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null);
const todayIST=()=>new Date(Date.now()+5.5*36e5).toISOString().slice(0,10);
const addDay=(d,n)=>new Date(Date.parse(d)+n*864e5).toISOString().slice(0,10);
function rangesToSet(rs){const s=new Set();for(const [a,b] of rs||[])for(let d=a;d<=b;d=addDay(d,1))s.add(d);return s}
async function loadCoverage(){
  const t=Date.now(),[built,shared,market]=await Promise.all([getJSON('/dsm/data/history/coverage.json?t='+t),getJSON(STORE+'index.json?t='+t),getJSON(STORE+'market/index.json?t='+t)]);
  // one entry per plant: stored in the app, plus what the Admin added to the shared library
  const plants=new Map();
  const key=(r,n)=>r+'|'+String(n).toLowerCase().replace(/[^a-z0-9]+/g,'');
  for(const p of (built&&built.plants)||[])plants.set(key(p.region,p.plant),{region:p.region,plant:p.plant,dates:rangesToSet(p.ranges)});
  for(const p of (shared&&shared.plants)||[]){const k=key(p.region,p.plant),d=rangesToSet(p.ranges||[[p.first,p.last]]);
    const e=plants.get(k);if(e)d.forEach(x=>e.dates.add(x));else plants.set(k,{region:p.region,plant:p.plant,dates:d})}
  for(const e of plants.values()){const a=[...e.dates].sort();e.first=a[0];e.last=a[a.length-1]}
  COV={plants:[...plants.values()],market:(market&&market.kinds)||{},builtOk:!!built,at:new Date()};
  COV.mk=Object.fromEntries(KINDS.map(([k])=>[k,rangesToSet((COV.market[k]||{}).ranges)]));
}
async function coverage(force){
  if(!el('c_month').value)el('c_month').value=todayIST().slice(0,7);
  if(force||!COV){el('c_note').textContent='Loading…';covLoading=covLoading||loadCoverage();try{await covLoading}finally{covLoading=null}}
  el('c_note').textContent=COV.builtOk?'':'The stored RPC data list could not be read (open the DSM site once, then Refresh).';
  const ym=el('c_month').value,[y,m]=ym.split('-').map(Number),n=new Date(Date.UTC(y,m,0)).getUTCDate(),today=todayIST();
  const days=Array.from({length:n},(_,i)=>ym+'-'+String(i+1).padStart(2,'0'));
  const wd=d=>new Date(d+'T00:00:00Z').getUTCDay();
  const head=h('tr',{},[h('th',{class:'r',text:''}),...days.map(d=>h('th',{class:wd(d)===0?'we':'',title:new Date(d+'T00:00:00Z').toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'short',timeZone:'UTC'}),text:String(+d.slice(8))}))]);
  const rows=[],miss=[];
  for(const R of ['NRPC','WRPC','SRPC']){
    const ps=COV.plants.filter(p=>p.region===R),lost=[];
    rows.push(h('tr',{},[h('th',{class:'r',text:`${R} (${ps.length} plants)`}),...days.map(d=>{
      if(d>today)return h('td',{class:'fut'});
      const exp=ps.filter(p=>p.first<=d&&d<=p.last),have=exp.filter(p=>p.dates.has(d)).length;
      if(!have){lost.push(d);return h('td',{class:'none',title:`${d}: no ${R} data uploaded`,text:'0'})}
      const full=have===exp.length;
      return h('td',{class:full?'full':'part',title:`${d}: ${have} of ${exp.length} plants${full?'':' (click to see which are missing)'}`,text:String(have),
        onclick:full?null:()=>detail(R,d,exp.filter(p=>!p.dates.has(d)))})})]));
    miss.push([R,lost]);
  }
  for(const [k,label] of KINDS){
    const set=COV.mk[k],lost=[];
    rows.push(h('tr',{},[h('th',{class:'r',text:label}),...days.map(d=>d>today?h('td',{class:'fut'}):set.has(d)?h('td',{class:'ok',title:d+': uploaded',text:'✓'}):(lost.push(d),h('td',{class:'none',title:d+': not uploaded',text:'–'})))]));
    miss.push([label,lost]);
  }
  el('c_grid').replaceChildren(h('thead',{},head),h('tbody',{},rows));
  el('c_detail').replaceChildren();
  const fmt=ds=>{const r=[];for(const d of ds){const l=r[r.length-1];if(l&&addDay(l[1],1)===d)l[1]=d;else r.push([d,d])}return r.map(([a,b])=>a===b?+a.slice(8)+'':(+a.slice(8))+'–'+(+b.slice(8))).join(', ')};
  const mon=new Date(ym+'-01T00:00:00Z').toLocaleDateString('en-IN',{month:'short',year:'numeric',timeZone:'UTC'});
  el('c_miss').replaceChildren(...miss.map(([l,ds])=>h('p',{class:'miss'},[h('b',{text:l}),ds.length?h('span',{text:`${ds.length} day(s): ${fmt(ds)} ${mon}`,style:'color:#991b1b'}):h('span',{text:'nothing missing',style:'color:#166534'})])));
  const last=R=>COV.plants.filter(p=>p.region===R).map(p=>p.last).filter(Boolean).sort().pop()||'–';
  el('c_tot').replaceChildren(h('table',{class:'t'},[h('thead',{},h('tr',{},['Data','Latest date','Days with data','Details'].map(x=>h('th',{text:x})))),
    h('tbody',{},[...['NRPC','WRPC','SRPC'].map(R=>{const ps=COV.plants.filter(p=>p.region===R),all=new Set();ps.forEach(p=>p.dates.forEach(d=>all.add(d)));
      return h('tr',{},[h('td',{text:R}),h('td',{text:last(R),style:'white-space:nowrap'}),h('td',{text:num(all.size)}),h('td',{text:`${ps.length} plants`})])}),
      ...KINDS.map(([k,l])=>{const i=COV.market[k];return h('tr',{},[h('td',{text:l}),h('td',{text:i&&i.last||'–',style:'white-space:nowrap'}),h('td',{text:num(i?i.days:0)}),h('td',{text:i?`${num(i.rows)} ${k==='tras'?'period(s)':'row(s)'} · updated ${ist(i.at)}`:'not uploaded yet'})])})])]));
}
function detail(R,d,list){
  el('c_detail').replaceChildren(h('div',{class:'q'},[h('b',{text:`${R} · ${d}: ${list.length} plant(s) without data`}),
    h('p',{class:'muted',text:'These plants have data before and after this date, but not on it.'}),
    h('p',{class:'msg',text:list.map(p=>p.plant).sort().join('\n')})]));
}
el('c_month').onchange=()=>coverage();
el('c_prev').onclick=()=>{const [y,m]=el('c_month').value.split('-').map(Number),d=new Date(Date.UTC(y,m-2,1));el('c_month').value=d.toISOString().slice(0,7);coverage()};
el('c_next').onclick=()=>{const [y,m]=el('c_month').value.split('-').map(Number),d=new Date(Date.UTC(y,m,1));el('c_month').value=d.toISOString().slice(0,7);coverage()};
el('r_go').onclick=async()=>{
  const kind=el('r_kind').value,from=el('r_from').value||null,to=el('r_to').value||null,label=KINDS.find(k=>k[0]===kind)[1];
  if(from&&to&&to<from)return msg('The To date is before the From date.',true);
  if(!confirm(`Remove the shared ${label} data ${from||to?`from ${from||'the start'} to ${to||'the end'}`:'for ALL dates'}? Users will no longer see it.`))return;
  try{msg('');const i=await post('/market-remove',{kind,from,to});msg(`${label}: removed. ${num(i.rows)} row(s) remain.`);await coverage(true)}catch(e){msg(e.message,true)}
};
