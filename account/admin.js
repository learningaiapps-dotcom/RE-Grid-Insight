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
function show(tab){document.querySelectorAll('.adm-tabs button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===tab)));
  for(const t of ['overview','users','queries','billing','operator'])el('tab-'+t).classList.toggle('hide',t!==tab);history.replaceState(null,'','#'+tab)}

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
    ['Billing',D.billing?'ON':'OFF',D.billing?'users pay credits per use':'everything is free','billing','']];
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
  overview();users();due();queries();billing();operators().catch(e=>msg(e.message,true));
}
el('refresh').onclick=()=>load();
show(['overview','users','queries','billing','operator'].includes(location.hash.slice(1))?location.hash.slice(1):'overview');
load();setInterval(()=>{if(!document.hidden)load()},60000);
