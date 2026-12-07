const el=id=>document.getElementById(id);
async function post(action,body){
  const res=await fetch('/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!res.ok){
    const error=await res.json().catch(()=>({}));
    throw Error(error.message || 'Request failed. Check your details or try again.');
  }
  return res.json();
}
function button(text,action){
  const b=document.createElement('button');b.textContent=text;b.onclick=()=>run(action);return b;
}
async function run(fn){try{el('message').textContent='';await fn()}catch(e){el('message').textContent=e.message}}
const ist=t=>new Date(t).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'});
const cr=v=>Number(v||0).toLocaleString('en-IN',{maximumFractionDigits:2});
async function renderBilling(){
  const r=await fetch('/billing');if(!r.ok)return;
  const b=await r.json(),label=new Map(b.prices.map(p=>[p.action,p.label]));
  el('credits').hidden=false;
  el('credits-balance').textContent=b.billing?`Balance: ${cr(b.balance)} credits.`:`Balance: ${cr(b.balance)} credits. Everything is free at the moment.`;
  el('credits-usage').replaceChildren(...b.usage.map(u=>{const tr=document.createElement('tr');for(const v of [ist(u.at),label.get(u.action)||u.action,cr(u.credits)])tr.insertCell().textContent=v;return tr}));
}
async function renderHelp(){
  const r=await fetch('/my-queries');if(!r.ok)return;
  const list=await r.json(),box=el('my-queries');box.replaceChildren();
  if(list.length){const h=document.createElement('h3');h.textContent='My questions';box.append(h)}
  for(const q of list){const d=document.createElement('div');d.style.cssText='border:1px solid #cbdcd1;border-radius:.6rem;padding:.6rem .8rem;margin:.5rem 0;background:#fff';
    const t=document.createElement('b');t.textContent=q.subject;const st=document.createElement('span');st.textContent=' · '+({open:'Waiting for reply',answered:'Answered',closed:'Closed'}[q.status])+' · '+ist(q.created_at);st.style.cssText='font-size:.85rem;color:#4c6059';
    const m=document.createElement('p');m.textContent=q.message;m.style.cssText='white-space:pre-wrap;margin:.3rem 0';d.append(t,st,m);
    if(q.reply){const rp=document.createElement('p');rp.textContent='Reply: '+q.reply;rp.style.cssText='white-space:pre-wrap;margin:.3rem 0;background:#e6efe9;padding:.5rem;border-radius:.5rem';d.append(rp)}
    box.append(d)}
  el('ask').onsubmit=e=>{e.preventDefault();run(async()=>{await post('query',{subject:el('ask-subject').value.trim(),message:el('ask-message').value.trim()});el('ask').reset();el('message').textContent='Your question was sent. The reply will appear under My questions.';await renderHelp()})};
}
const SITE_INFO=[
  {id:'dsm',title:'DSM',color:'#6d3a6e',icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/></svg>',
   about:'Deviation Settlement Mechanism charges for solar, wind and hybrid plants: before the RPC publishes, and on published RPC data.',
   uses:['Calculate DSM on your own schedule and actual data (QCA DSM engine)','Deviation analysis and likely causes (RCA) on published NRPC, WRPC and SRPC data','Compare plants, QCAs and DSM methods; standalone BESS DSM']},
  {id:'forecast',title:'Forecast',color:'#b45309',icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
   about:'15-minute (96-block) solar and wind forecasts from weather models for any location.',
   uses:['Compare weather models for your site','Estimate solar and wind generation','Correct the forecast with your plant data']},
  {id:'maps',title:'Grid Map & RE Location',color:'#0f766e',icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>',
   about:'Where the grid and renewable plants are in India.',
   uses:['ISTS pooling stations on a map','RE plants by state, district and site','Search plants by name or reporting group (QCA)']},
  {id:'bess',title:'BESS Operations',color:'#1d4ed8',icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="7" width="16" height="10" rx="2"/><path d="M21 11v2"/><path d="M11 9l-2 3h4l-2 3"/></svg>',
   about:'Day-to-day operation of battery energy storage (BESS) plants.',
   uses:['Plan and issue charge / discharge schedules','Live operation and daily generation report (DGR)','Share schedules with plant operators (read-only links)']}
];
async function render(){
  const r=await fetch('/me');el('login').hidden=r.ok;el('home').hidden=!r.ok;document.body.classList.toggle('signed-in',r.ok);
  if(!r.ok){
    // sign-in switched off by the Admin: show the open tools straight away
    const pa=await fetch('/public-access').then(x=>x.ok?x.json():null).catch(()=>null);
    const open=pa&&!pa.auth?SITE_INFO.filter(S=>pa.open.includes(S.id)):[];
    el('guest').hidden=!open.length;
    el('guest-sites').replaceChildren(...open.map(S=>{const a=document.createElement('a');a.href='/'+S.id+'/';a.style.background=S.color;a.innerHTML=S.icon;a.append(S.title);return a}));
    if(open.length){el('login-title').textContent='Sign in (optional)'}
    return;
  }
  el('guest').hidden=true;
  const u=await r.json();el('sites').replaceChildren();el('admin').replaceChildren();
  document.body.classList.add('signed-in');el('who').textContent=u.email;
  for(const S of SITE_INFO){
    const mine=u.access.find(a=>a.site===S.id)?.status,isOpen=(u.open||[]).includes(S.id)&&mine!=='revoked';
    const status=u.admin||isOpen?'approved':mine;
    const card=document.createElement('article');card.className='site-card';
    const st=isOpen&&!u.admin&&mine!=='approved'?['ok','Open to all users']:{approved:['ok','Access'],pending:['wait','Waiting for approval'],revoked:['no','Access removed']}[status]||['none','No access yet'];
    card.innerHTML=`<div class="head"><span class="icon" style="background:${S.color}">${S.icon}</span><span class="title"><h3></h3><span class="state ${st[0]}"></span></span></div><p></p><ul></ul><div class="go"></div>`;
    card.querySelector('h3').textContent=S.title;card.querySelector('.state').textContent=st[1];card.querySelector('p').textContent=S.about;
    card.querySelector('ul').replaceChildren(...S.uses.map(t=>{const li=document.createElement('li');li.textContent=t;return li}));
    const go=card.querySelector('.go');
    if(status==='approved'){const a=document.createElement('a');a.href='/'+S.id+'/'+(S.id==='bess'?'#live':'');a.textContent='Open '+S.title+' →';go.append(a)}
    else if(status==='pending'){const n=document.createElement('span');n.className='note';n.textContent='Your request is with the Admin.';go.append(n)}
    else go.append(button(status==='revoked'?'Request access again':'Request access',async()=>{await post('request',{site:S.id});await render()}));
    el('sites').append(card);
  }
  await renderBilling().catch(()=>{});
  await renderHelp().catch(()=>{});
  fetch('/seen',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({site:'portal'})}).catch(()=>{});
  if(u.admin){
    const waiting=u.requests.filter(r=>r.status==='pending').length;
    const card=document.createElement('div');card.className='admin-card';
    card.innerHTML='<div><h3>Admin</h3><p></p></div><a href="/admin">Open Admin dashboard →</a>';
    card.querySelector('p').textContent='Users & rights, who is online, queries, credits, payments and BESS operator access.'+(waiting?` ${waiting} access request(s) waiting.`:'');
    el('admin').append(card);
  }
}
const TERMS_VERSION = '2026-11-29';
// Sign-in without a password: email -> one-time code by email -> code
const terms = () => ({accepted: el('agree').checked, version: TERMS_VERSION});
function codeStep(on) {
  el('code-step').hidden = !on; el('submit').hidden = on; el('email').readOnly = on;
  if (on) el('code').focus(); else el('code').value = '';
}
async function sendCode() {
  await post('otp-send', {email: el('email').value.trim(), ...terms()});
  codeStep(true);
  el('message').textContent = `We emailed a sign-in code to ${el('email').value.trim()}. It can take a minute; check Spam too.`;
}
el('credentials').onsubmit = async event => {
  event.preventDefault();
  const b = el('submit'); b.disabled = true;
  try { await run(sendCode); } finally { b.disabled = false; }
};
el('verify').onclick = () => run(async () => {
  if (!el('agree').checked) { el('agree').reportValidity(); return; }
  await post('otp-verify', {email: el('email').value.trim(), code: el('code').value.trim(), ...terms()});
  codeStep(false); await render();
});
el('code').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); el('verify').click(); } });
el('resend').onclick = () => run(sendCode);
el('change-email').onclick = () => { codeStep(false); el('message').textContent = ''; el('email').focus(); };
for (const b of document.querySelectorAll('[data-action="logout"]')) b.onclick = () => run(async () => { await post('logout', {}); await render(); });
// Links from the emails come back with details after "#": a sign-in, confirmation or recovery link signs the user in
// on this device; an expired link explains what to do.
function emailLink() {
  const h = new URLSearchParams(location.hash.slice(1));
  if (!h.get('access_token') && !h.get('error') && !h.get('error_description')) return;
  history.replaceState(null, '', location.pathname + location.search);
  const msg = t => { el('message').textContent = t; };
  if (h.get('error') || h.get('error_description')) {
    msg((h.get('error_description') || 'This email link did not work').replace(/\+/g, ' ') + '. Links and codes work once and expire after a while: ask for a new sign-in code and use the newest email.');
    return;
  }
  const token = h.get('access_token'), type = h.get('type');
  // sign-in or confirmation link: sign in on this device
  run(async () => { await post('link-login', {token, refresh: h.get('refresh_token') || undefined}); await render(); });
}
run(async () => { await render(); emailLink(); });
