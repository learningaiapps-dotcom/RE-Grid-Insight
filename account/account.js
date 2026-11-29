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
async function renderOperatorAdmin(){
  const section=el('operator-admin');
  section.hidden=false;
  const response=await fetch('/operator-admin');
  if(!response.ok)throw Error('Could not load operator access.');
  const {approvals,plants}=await response.json();
  const labels=new Map();
  for(const plant of plants)if(!labels.has(plant.plant))labels.set(plant.plant,plant.label);
  const picker=el('operator-plant'),selected=picker.value||new URLSearchParams(location.search).get('operatorPlant');
  picker.replaceChildren(...[...labels].map(([id,label])=>new Option(label,id)));
  if(labels.has(selected))picker.value=selected;
  el('operator-form').hidden=!labels.size;
  el('operator-empty').hidden=Boolean(labels.size);
  const rows=el('operator-approvals');
  rows.replaceChildren();
  for(const item of approvals){
    const row=rows.insertRow();
    const expires=new Date(item.expires_at);
    const status=item.revoked_at?'Revoked':expires<=new Date()?'Expired':'Active';
    for(const value of [item.email,labels.get(item.plant)||item.plant,expires.toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}),status]){
      row.insertCell().textContent=value;
    }
    const actions=row.insertCell();
    actions.append(button('Renew',async()=>{
      picker.value=item.plant;el('operator-email').value=item.email;
      el('operator-period').focus();
    }));
    if(status==='Active')actions.append(button('Revoke',async()=>{
      await post('operator-approval',{plant:item.plant,email:item.email,months:0});
      el('operator-link').hidden=true;await renderOperatorAdmin();
    }));
  }
  el('operator-form').onsubmit=event=>{
    event.preventDefault();
    const submit=el('operator-grant');
    if(submit.disabled)return;
    submit.disabled=true;
    run(async()=>{
      try{
        const data=await post('operator-approval',{plant:picker.value,email:el('operator-email').value.trim(),months:Number(el('operator-period').value)});
        el('operator-link-value').value=location.origin+'/operator#link='+data.link;
        el('operator-link').hidden=false;
        await renderOperatorAdmin();
      }finally{submit.disabled=false}
    });
  };
  el('operator-copy').onclick=()=>run(async()=>{
    await navigator.clipboard.writeText(el('operator-link-value').value);
    el('message').textContent='Operator link copied.';
  });
}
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
  const r=await fetch('/me');el('login').hidden=r.ok;el('home').hidden=!r.ok;document.body.classList.toggle('signed-in',r.ok);if(!r.ok)return;
  const u=await r.json();el('sites').replaceChildren();el('admin').replaceChildren();el('operator-admin').hidden=true;el('operator-link').hidden=true;
  document.body.classList.add('signed-in');el('who').textContent=u.email;
  for(const S of SITE_INFO){
    const status=u.admin?'approved':u.access.find(a=>a.site===S.id)?.status;
    const card=document.createElement('article');card.className='site-card';
    const st={approved:['ok','Access'],pending:['wait','Waiting for approval'],revoked:['no','Access removed']}[status]||['none','No access yet'];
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
    card.querySelector('p').textContent='Users & rights, who is online, queries, credits and payments.'+(waiting?` ${waiting} access request(s) waiting.`:'');
    el('admin').append(card);
    await renderOperatorAdmin();
  }
}
const TERMS_VERSION = '2026-11-29';
let signup = false;
function setMode(register) {
  signup = register;
  el('login-title').textContent = signup ? 'Create your account' : 'Sign in';
  el('submit').textContent = signup ? 'Create account' : 'Sign in';
  el('switch-prompt').textContent = signup ? 'Already have an account?' : 'New to RE Grid Insight?';
  el('switch-mode').textContent = signup ? 'Sign in' : 'Create account';
  el('password').autocomplete = signup ? 'new-password' : 'current-password';
  el('recovery').hidden = signup;
  el('message').textContent = '';
}
async function complete(action) {
  const passwordField = action === 'reset' ? 'new-password' : 'password';
  await post(action, {
    email: el('email').value.trim(),
    password: el(passwordField).value,
    code: el('code').value.trim(),
    accepted: el('agree').checked,
    version: TERMS_VERSION
  });
  el(passwordField).value = '';
  if (action === 'reset') el('code').value = '';
  await render();
  el('message').textContent = ({
    signup: 'Check your inbox to confirm your email.',
    recover: 'Check your inbox for a recovery code.',
    reset: 'Password updated. Sign in with your new password.'
  })[action] || '';
}
el('switch-mode').onclick = () => setMode(!signup);
el('credentials').addEventListener('invalid', event => {
  if (event.target === el('password') && event.target.validity.tooShort) {
    el('message').textContent = 'Enter a password with at least 6 characters.';
  }
}, true);
el('credentials').onsubmit = async event => {
  event.preventDefault();
  const submit = el('submit');
  submit.disabled = true;
  try { await run(() => complete(signup ? 'signup' : 'login')); }
  finally { submit.disabled = false; }
};
for (const b of document.querySelectorAll('[data-action]')) b.onclick = () => run(async () => {
  if (b.dataset.action !== 'logout' && !el('email').reportValidity()) return;
  await complete(b.dataset.action);
});
run(render);
