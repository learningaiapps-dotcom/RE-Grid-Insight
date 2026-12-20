const {createHash,randomBytes}=require('node:crypto');
const http=require('node:http');
const fs=require('node:fs/promises');
const path=require('node:path');
const sites=['dsm','maps','forecast','bess'];
// sign-in switch and open sites, readable without signing in (Admin settings "auth_required", "open_sites"); kept 30 s
let PA={at:0,v:null};
async function publicAccess(){if(Date.now()-PA.at<30e3&&PA.v)return PA.v;
  try{const v=await api('/rest/v1/rpc/regrid_public_access',null,'POST',{});PA={at:Date.now(),v:{auth:v?.auth_required!==false,open:(Array.isArray(v?.open_sites)?v.open_sites:[]).filter(x=>sites.includes(x))}}}
  catch(e){if(!PA.v)return {auth:true,open:[]}}
  return PA.v}
// a site's file; stored published data (data/history, data/market) cannot be opened straight from the address bar
// (only fetched by the app for analysis), except by the Admin
async function serveSite(req,res,site,parts,admin){
  if(!parts.length){res.writeHead(302,{Location:'/'+site+'/'});return res.end()}
  const rel=decodeURIComponent(parts.join('/'));
  // Admin-only pages
  if(!admin&&/^solar-ideal\.html$/i.test(rel)){res.writeHead(403,{'Content-Type':'text/plain; charset=utf-8'});return res.end('This page is available to the Admin only.')}
  if(!admin&&/^data\/(history|market)\//.test(rel)&&/\.(gz|csv|xlsx?)$/i.test(rel)&&['document','iframe','frame','embed','object'].includes(req.headers['sec-fetch-dest'])){
    res.writeHead(403,{'Content-Type':'text/plain; charset=utf-8'});return res.end('Published data cannot be downloaded directly. Open it in the app; downloads of published data are one day at a time.')}
  const root=path.resolve(__dirname,'../dist',site),file=path.resolve(root,rel||'index.html');
  if(!file.startsWith(root+path.sep)){res.writeHead(403);return res.end()}
  const data=await fs.readFile(file);res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');res.end(data);
}
// sites open to every signed-in user (Admin setting "open_sites"); read with the user's own token
async function openSites(token){try{const r=await api('/rest/v1/regrid_settings?select=value&key=eq.open_sites',token);const v=r[0]?.value;return Array.isArray(v)?v.filter(x=>sites.includes(x)):[]}catch(e){return []}}
const TERMS_VERSION='2026-11-29'; // change together with account.js when the terms change
const base=process.env.SUPABASE_URL;
const key=process.env.SUPABASE_PUBLISHABLE_KEY;
if(!base?.startsWith('https://') || !key) throw Error('Configure Supabase project URL and publishable key');
async function api(route,token,method='GET',body,prefer){
  const headers={apikey:key,'Content-Type':'application/json'};
  if(prefer) headers.Prefer=prefer;
  if(token) headers.Authorization='Bearer '+token;
  const r=await fetch(base+route,{method,headers,body:body&&JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  if(!r.ok){
    const error=await r.json().catch(()=>({}));
    throw Object.assign(Error('Request failed'),{status:r.status,authCode:error.error_code||error.code});
  }
  const text=await r.text();return text?JSON.parse(text):null;
}
// Non-RE (conventional / state / industrial) WRPC entities the owner does not want in the database. Matched on the whole name, ignoring case, spaces and punctuation.
const NON_RE_WRPC = new Set(["AMNSIL_WR State", "APL_Raigarh TPP", "APL_Raipur TPP", "BALCO", "BALCO_LOAD_WR_State", "BARC", "CSEB_State", "DBPL", "DGEN", "DHARIWAL", "DNH&DD_State", "GMR WARORA", "GOA_State", "GSECL_ph2_RSP_S", "GSECL_RSP", "HZL_Chanderia_STATE", "JHABUA_IPP", "JPL", "JPL-2", "JPNIGRIE_JNSTPP", "JSPL_DCPP", "JSW_MAHANADI", "RILJamnagar_WR", "RKM_POWER"].map(s => s.toLowerCase().replace(/[^a-z0-9]/g, "")));
const isNonRE = (region, name) => region === "WRPC" && NON_RE_WRPC.has(String(name || "").toLowerCase().replace(/^wrpc_/, "").replace(/[^a-z0-9]/g, ""));
// ----- shared Published data library (Supabase Storage bucket "history"; public read, administrator write) -----
const zlib=require('node:zlib');
const HIST=base+'/storage/v1/object/';
function parseCSV(text){
  const rows=[];let row=[],cell='',q=false;
  for(let i=0;i<text.length;i++){const ch=text[i];
    if(q){if(ch==='"'){if(text[i+1]==='"'){cell+='"';i++}else q=false}else cell+=ch}
    else if(ch==='"')q=true;else if(ch===','){row.push(cell);cell=''}
    else if(ch==='\n'||ch==='\r'){if(ch==='\r'&&text[i+1]==='\n')i++;row.push(cell);rows.push(row);row=[];cell=''}else cell+=ch}
  if(cell!==''||row.length){row.push(cell);rows.push(row)}
  return rows.filter(r=>r.some(c=>c.trim()!==''));
}
const cellOut=v=>/[",\r\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v;
async function histGet(name){
  const r=await fetch(HIST+'public/history/'+name+'?t='+Date.now(),{signal:AbortSignal.timeout(20000)});
  if(r.status===400||r.status===404)return null;
  if(!r.ok)throw Object.assign(Error('Library read failed'),{status:503});
  return Buffer.from(await r.arrayBuffer());
}
async function histPut(name,token,body,type){
  const r=await fetch(HIST+'history/'+name,{method:'POST',headers:{apikey:key,Authorization:'Bearer '+token,'Content-Type':type,'x-upsert':'true','Cache-Control':'max-age=60'},body,signal:AbortSignal.timeout(30000)});
  if(!r.ok)throw Object.assign(Error('Library write failed'),{status:r.status===403||r.status===401?403:503});
}
async function histIndex(token,change){
  const raw=await histGet('index.json'),idx=raw?JSON.parse(raw.toString('utf8')):{plants:[]};
  change(idx);idx.updated=new Date().toISOString();
  await histPut('index.json',token,JSON.stringify(idx),'application/json');
}
// sorted YYYY-MM-DD dates -> [[first, last], ...] runs of consecutive days
function toRanges(dates){const out=[];for(const d of dates){const l=out[out.length-1];if(l&&Date.parse(d)-Date.parse(l[1])===864e5)l[1]=d;else out.push([d,d])}return out}
// Shared market data kept by the administrator (bucket "history", folder market/)
const MARKET={tras:'TRAS down',freq:'Frequency',iex_dam:'IEX DAM',iex_gdam:'IEX GDAM',iex_rtm:'IEX RTM'};
async function marketIndex(token,change){
  const raw=await histGet('market/index.json'),idx=raw?JSON.parse(raw.toString('utf8')):{kinds:{}};
  change(idx);idx.updated=new Date().toISOString();
  await histPut('market/index.json',token,JSON.stringify(idx),'application/json');
}
const isDay=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&!isNaN(Date.parse(d));
const minDay=m=>new Date(m*6e4).toISOString().slice(0,10);
function trasDays(list){const s=new Set();for(const o of list){for(let m=Math.floor(o.from/1440)*1440;m<o.to;m+=1440)s.add(minDay(m))}return [...s].sort()}
// ---- RPC websites: list the weekly DSM files and download them for the Admin (the browser cannot read these sites itself) ----
const RPC_SRC={WRPC:{host:'www.wrpc.gov.in',pages:{2026:342,2025:1105}}};
// files the Admin may fetch: WRPC weekly ZIPs, NRPC weekly Excel workbooks (their download links are pasted by the Admin)
const RPC_FILES={'www.wrpc.gov.in':/\.zip$/i,'wrpc.gov.in':/\.zip$/i,'nrpc.gov.in':/\.(xlsx|xls)$/i,'www.nrpc.gov.in':/\.(xlsx|xls)$/i};
const UA={'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36','Accept':'*/*'};
const strip=h=>h.replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
const dmy=t=>{const m=t.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/);if(!m)return null;const y=m[3].length===2?'20'+m[3]:m[3];return y+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0')};
async function rpcList(region,year){
  const src=RPC_SRC[region];if(!src)throw new Error('Unknown region.');
  const id=src.pages[year];if(!id)throw new Error('No page known for '+year+'.');
  const r=await fetch(`https://${src.host}/api/TopMenu/${id}`,{headers:UA,signal:AbortSignal.timeout(30000)});
  if(!r.ok)throw new Error(`${region} website answered ${r.status}.`);
  const html=String((await r.json()).html||''),out=[];
  for(const tr of html.split(/<tr[\s>]/i).slice(1)){
    const links=[...tr.matchAll(/<a[^>]*href\s*=\s*"([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)].map(m=>({href:m[1].trim(),text:strip(m[2])}));
    const zip=links.find(l=>/\.zip(\?|$)/i.test(l.href));if(!zip)continue;
    const cells=[...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(m=>strip(m[1]));
    const title=(cells[0]||links[0].text||'').replace(/\(\s*PDF[^)]*\)/i,'').trim();
    const d=title.match(/(\d{1,2}\.\d{1,2}\.\d{2,4})\s*(?:to|-|–)\s*(\d{1,2}\.\d{1,2}\.\d{2,4})/i);
    const from=d&&dmy(d[1]),to=d&&dmy(d[2]);
    const special=/\bof\s+[A-Z0-9_]{4,}\b/.test(title)&&!/\bweek\b/i.test(title.split(' of ')[0]);
    out.push({title,from,to,url:new URL(zip.href,`https://${src.host}/`).href,revised:/revis|rev-\d/i.test(title),special});
  }
  return out;
}
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.csv':'text/csv','.png':'image/png'};
http.createServer(async(req,res)=>{
  const url=new URL(req.url,'https://localhost'),p=url.pathname;
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','SAMEORIGIN');
  res.setHeader('Referrer-Policy','no-referrer');
  const json=x=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(x))};
  let token=(req.headers.cookie||'').match(/(?:^|; )__Host-regrid=([A-Za-z0-9_.-]+)/)?.[1];
  const refresh=(req.headers.cookie||'').match(/(?:^|; )__Host-regrid-r=([A-Za-z0-9_.-]+)/)?.[1];
  const setC=(name,v,age)=>{const prev=[].concat(res.getHeader('Set-Cookie')||[]).filter(c=>!c.startsWith(name+'='));
    res.setHeader('Set-Cookie',[...prev,name+'='+v+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+age])};
  const cookie=(t,age)=>setC('__Host-regrid',t,age);
  // a sign-in keeps the user signed in on this device for 30 days: the short-lived access token is renewed with the refresh token
  const KEEP=30*24*3600;
  const session=d=>{setC('__Host-regrid',d.access_token,KEEP);if(d.refresh_token)setC('__Host-regrid-r',d.refresh_token,KEEP)};
  const expired=t=>{try{return JSON.parse(Buffer.from(t.split('.')[1],'base64url').toString()).exp*1000<Date.now()+60e3}catch(e){return true}};
  try{
    if(refresh&&(!token||expired(token))&&p!=='/logout'){
      try{const d=await api('/auth/v1/token?grant_type=refresh_token',null,'POST',{refresh_token:refresh});session(d);token=d.access_token}
      catch(e){if(e.status>=400&&e.status<500){setC('__Host-regrid','',0);setC('__Host-regrid-r','',0);token=undefined}}
    }
    if(req.method==='POST'){
      if(req.headers.origin!=='https://'+req.headers.host || req.headers['content-type']!=='application/json'){res.writeHead(403);return res.end()}
      let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>(p==='/history-add'||p==='/market-add'?8e6:p==='/operator-share'?24000:8192)){res.writeHead(413);return res.end()}}
      const b=JSON.parse(raw);
      if(p==='/logout'){setC('__Host-regrid','',0);setC('__Host-regrid-r','',0);if(token)await api('/auth/v1/logout?scope=local',token,'POST',{}).catch(()=>{});return json({})}
      // sign-in without a password: a one-time code by email (an account is created on first sign-in)
      if(p==='/otp-send'||p==='/otp-verify'){
        if(b.accepted!==true||b.version!==TERMS_VERSION){res.statusCode=400;return json({message:'Please tick the box to accept the Terms of Use & Disclaimer and the Privacy Notice.'})}
        const email=typeof b.email==='string'?b.email.trim().toLowerCase():'';
        if(!/^[^@\s]{1,64}@[^@\s]{1,190}\.[a-z]{2,}$/i.test(email)){res.statusCode=400;return json({message:'Enter a valid email address.'})}
        if(p==='/otp-send'){await api('/auth/v1/otp',null,'POST',{email,create_user:true});return json({})}
        const code=typeof b.code==='string'?b.code.replace(/\s/g,''):'';
        if(!/^\d{6,10}$/.test(code)){res.statusCode=400;return json({message:'Enter the code from the email (numbers only).'})}
        const d=await api('/auth/v1/verify',null,'POST',{type:'email',email,token:code});
        session(d);await api('/rest/v1/rpc/regrid_consent',d.access_token,'POST',{ver:TERMS_VERSION}).catch(()=>{});return json({});
      }
      // the sign-in email's link brings a session (access + refresh token): keep it like a code sign-in
      if(p==='/link-login'){
        if(typeof b.token!=='string'||!/^[A-Za-z0-9_.-]{20,4096}$/.test(b.token)||(b.refresh!=null&&(typeof b.refresh!=='string'||!/^[A-Za-z0-9_.-]{6,512}$/.test(b.refresh)))){res.writeHead(400);return res.end()}
        await api('/auth/v1/user',b.token);session({access_token:b.token,refresh_token:b.refresh});
        await api('/rest/v1/rpc/regrid_consent',b.token,'POST',{ver:TERMS_VERSION}).catch(()=>{});return json({});
      }
      if(['/signup','/login','/recover'].includes(p)){
        // signing in or creating an account needs the Terms of Use & Disclaimer and Privacy Notice to be accepted
        if(p!=='/recover'&&(b.accepted!==true||b.version!==TERMS_VERSION)){res.statusCode=400;return json({message:'Please tick the box to accept the Terms of Use & Disclaimer and the Privacy Notice.'})}
        const route={'/signup':'signup','/login':'token?grant_type=password','/recover':'recover'}[p];
        const data=await api('/auth/v1/'+route,null,'POST',p==='/recover'?{email:b.email}:{email:b.email,password:b.password});
        if(p==='/login'){session(data);await api('/rest/v1/rpc/regrid_consent',data.access_token,'POST',{ver:TERMS_VERSION}).catch(()=>{})}
        return json({});
      }
      if(p==='/reset-link'){
        // the recovery email's link brings a one-time session token: set the new password with it
        if(typeof b.token!=='string'||!/^[A-Za-z0-9_.-]{20,4096}$/.test(b.token)||typeof b.password!=='string'||b.password.length<6||b.password.length>128){res.statusCode=400;return json({message:'Enter a new password with at least 6 characters.'})}
        await api('/auth/v1/user',b.token,'PUT',{password:b.password});return json({});
      }
      if(p==='/reset'){
        const session=await api('/auth/v1/verify',null,'POST',{type:'recovery',email:b.email,token:b.code});
        await api('/auth/v1/user',session.access_token,'PUT',{password:b.password});return json({});
      }
      if(p==='/operator-guest-data'){
        if(typeof b.link!=='string'||! /^[a-f0-9]{64}$/.test(b.link)){res.writeHead(404);return json([])}
        const digest=createHash('sha256').update(b.link).digest('hex');
        const rows=await api('/rest/v1/rpc/regrid_operator_guest_read',null,'POST',{digest});
        if(!rows.length)res.statusCode=404;
        return json(rows);
      }
      if(!token){res.writeHead(401);return res.end()}
      if(p==='/history-add'||p==='/history-remove'){
        // Administrator only: add one plant's rows to the shared library (rows for a date replace the stored rows of that date)
        if(!await api('/rest/v1/rpc/regrid_admin',token,'POST',{})){res.writeHead(403);return res.end('Administrator required.')}
        const region=b.region,stem=b.file;
        if(!['NRPC','WRPC','SRPC'].includes(region)||typeof stem!=='string'||!/^(NRPC|WRPC|SRPC)_[\w.-]{1,90}$/.test(stem)||!stem.startsWith(region+'_')){res.writeHead(400);return res.end('Invalid plant file name.')}
        const rel=region+'/'+stem+'.csv.gz';
        if(p==='/history-add'&&(isNonRE(region,b.plant)||isNonRE(region,stem))){res.writeHead(400);return res.end('Not an RE plant: excluded from the shared library.')}
        if(p==='/history-remove'){
          const r=await fetch(HIST+'history',{method:'DELETE',headers:{apikey:key,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({prefixes:[rel]})});
          if(!r.ok){res.writeHead(503);return res.end('Unable to remove.')}
          await histIndex(token,idx=>{idx.plants=idx.plants.filter(x=>x.file!==rel)});
          return json({});
        }
        if(typeof b.plant!=='string'||!b.plant.trim()||b.plant.length>160||typeof b.csv!=='string'){res.writeHead(400);return res.end('Invalid plant.')}
        let rows=parseCSV(b.csv.replace(/^﻿/,''));const header=rows.shift();
        if(!header||header[0].trim().toLowerCase()!=='date'||!rows.length||rows.some(r=>!/^\d{4}-\d{2}-\d{2}$/.test(r[0]))){res.writeHead(400);return res.end('The file has no dated 15-minute rows.')}
        const old=await histGet(rel);
        if(old){
          const prev=parseCSV(zlib.gunzipSync(old).toString('utf8')),oldHeader=prev.shift();
          if(oldHeader.join(',')!==header.join(',')){res.writeHead(400);return res.end('Column headings differ from the shared data for this plant.')}
          const dates=new Set(rows.map(r=>r[0]));rows=prev.filter(r=>!dates.has(r[0])).concat(rows);
        }
        rows=rows.map((r,i)=>[r,i]).sort((x,y)=>x[0][0].localeCompare(y[0][0])||(+x[0][1])-(+y[0][1])||x[1]-y[1]).map(x=>x[0]);
        await histPut(rel,token,zlib.gzipSync([header,...rows].map(r=>r.map(cellOut).join(',')).join('\n')+'\n',{level:9}),'application/gzip');
        const dates=[...new Set(rows.map(r=>r[0]))].sort();
        const entry={region,plant:b.plant.trim(),file:rel,first:dates[0],last:dates[dates.length-1],dates:dates.length,ranges:toRanges(dates),records:rows.length,
          status:typeof b.status==='string'?b.status.slice(0,20):'',checks:typeof b.checks==='string'?b.checks.slice(0,2000):'',at:new Date().toISOString()};
        await histIndex(token,idx=>{idx.plants=idx.plants.filter(x=>x.file!==rel);idx.plants.push(entry)});
        return json(entry);
      }
      if(p==='/market-add'||p==='/market-remove'){
        // Administrator only: TRAS down periods, frequency and IEX prices shared with every user
        if(!await api('/rest/v1/rpc/regrid_admin',token,'POST',{})){res.writeHead(403);return res.end('Administrator required.')}
        const kind=b.kind;if(!MARKET[kind]){res.writeHead(400);return res.end('Unknown data type.')}
        const file='market/'+kind+(kind==='tras'?'.json':'.csv.gz');
        const bad=t=>{res.writeHead(400);res.end(t)};
        // current stored data
        const old=await histGet(file);
        let list=kind==='tras'?(old?JSON.parse(old.toString('utf8')):[]):(old?parseCSV(zlib.gunzipSync(old).toString('utf8')).slice(1):[]);
        if(p==='/market-remove'){
          const f=b.from,t=b.to;
          if((f!=null&&!isDay(f))||(t!=null&&!isDay(t)))return bad('Invalid dates.');
          const inR=d=>(!f||d>=f)&&(!t||d<=t);
          list=kind==='tras'?list.filter(o=>!trasDays([o]).some(inR)):list.filter(r=>!inR(r[0]));
        }else{
          const rows=b.rows;if(!Array.isArray(rows)||!rows.length||rows.length>250000)return bad('No rows, or more than 250,000 rows in one upload.');
          if(kind==='tras'){
            const ok=rows.every(o=>o&&typeof o.plant==='string'&&o.plant.length<=160&&Number.isFinite(o.from)&&Number.isFinite(o.to)&&o.from<o.to&&o.to-o.from<=1440*62&&(!o.region||['NRPC','WRPC','SRPC'].includes(o.region)));
            if(!ok)return bad('Each TRAS down period needs a plant, and a start before its end.');
            const clean=rows.map(o=>({region:o.region||'',plant:o.plant.trim(),el:String(o.el||'').slice(0,200),from:o.from,to:o.to,txt:String(o.txt||'').slice(0,80),rem:String(o.rem||'').slice(0,300)}));
            const k=o=>[o.region,o.plant.toLowerCase(),o.from,o.to].join('|'),seen=new Set(clean.map(k));
            list=list.filter(o=>!seen.has(k(o))).concat(clean).sort((x,y)=>x.from-y.from);
          }else if(kind==='freq'){
            if(!rows.every(r=>Array.isArray(r)&&isDay(r[0])&&r[1]>=1&&r[1]<=96&&typeof r[3]==='string'&&r[5]>45&&r[5]<55))return bad('Frequency rows need date, block 1-96, plant and a frequency of 45-55 Hz.');
            const k=r=>r[0]+'|'+String(r[2]||'').toUpperCase()+'|'+String(r[3]).toLowerCase(),seen=new Set(rows.map(k));
            list=list.filter(r=>!seen.has(k(r))).concat(rows.map(r=>[r[0],String(+r[1]),String(r[2]||'').toUpperCase().slice(0,8),String(r[3]).slice(0,160),String(r[4]||'').slice(0,40),String(+r[5])]));
          }else{
            if(!rows.every(r=>Array.isArray(r)&&isDay(r[0])&&r[1]>=1&&r[1]<=96&&Number.isFinite(+r[2])&&+r[2]>=0&&+r[2]<=100000))return bad('Price rows need date, block 1-96 and a price of 0-100000 Rs/MWh.');
            const seen=new Set(rows.map(r=>r[0]));
            list=list.filter(r=>!seen.has(r[0])).concat(rows.map(r=>[r[0],String(+r[1]),String(+r[2]),r[3]==null||r[3]===''?'':String(+r[3])]));
          }
        }
        let dates;
        if(kind==='tras'){await histPut(file,token,JSON.stringify(list),'application/json');dates=trasDays(list)}
        else{
          list.sort((x,y)=>x[0].localeCompare(y[0])||(+x[1])-(+y[1]));
          const head=kind==='freq'?['date','block','region','plant','bay','freq']:['date','block','price','volume'];
          await histPut(file,token,zlib.gzipSync([head,...list].map(r=>r.map(v=>cellOut(String(v))).join(',')).join('\n')+'\n',{level:9}),'application/gzip');
          dates=[...new Set(list.map(r=>r[0]))].sort();
        }
        const info={rows:list.length,days:dates.length,first:dates[0]||'',last:dates[dates.length-1]||'',ranges:toRanges(dates),at:new Date().toISOString()};
        await marketIndex(token,idx=>{idx.kinds=idx.kinds||{};idx.kinds[kind]=info});
        return json(info);
      }
      if(p==='/use'){
        // one paid action (free while billing is switched off); logged in Supabase
        if(typeof b.action!=='string'||!/^[a-z_]{2,40}$/.test(b.action)){res.writeHead(400);return res.end()}
        return json(await api('/rest/v1/rpc/regrid_use',token,'POST',{act:b.action,info:typeof b.detail==='string'?b.detail.slice(0,200):null}));
      }
      if(p==='/my-plants'){
        // the signed-in user's own plant list (keys of the Published data library)
        const list=Array.isArray(b.plants)?[...new Set(b.plants)]:null;
        if(!list||list.length>500||!list.every(k=>typeof k==='string'&&/^(NRPC|WRPC|SRPC)\/[\w.-]{1,120}$/.test(k))){res.writeHead(400);return res.end('Invalid plant list.')}
        await api('/rest/v1/regrid_my_plants?on_conflict=user_id',token,'POST',{plants:list,updated_at:new Date().toISOString()},'resolution=merge-duplicates');
        return json({plants:list});
      }
      if(p==='/seen'){await api('/rest/v1/rpc/regrid_seen',token,'POST',{where_at:typeof b.site==='string'?b.site.slice(0,40):null});return json({})}
      if(p==='/query'){
        // a question from the signed-in user to the administrator
        const subject=typeof b.subject==='string'?b.subject.trim():'',message=typeof b.message==='string'?b.message.trim():'';
        if(!subject||subject.length>160||!message||message.length>4000){res.writeHead(400);return res.end('Write a subject (up to 160 characters) and a message (up to 4000).')}
        await api('/rest/v1/regrid_queries',token,'POST',{subject,message});return json({});
      }
      if(p==='/admin-action'){
        if(!await api('/rest/v1/rpc/regrid_admin',token,'POST',{})){res.writeHead(403);return res.end('Administrator required.')}
        if(b.op==='access'&&/^[a-f0-9-]{36}$/.test(b.uid)&&sites.includes(b.site)&&['approved','revoked','pending'].includes(b.status)){
          await api('/rest/v1/rpc/regrid_set_access',token,'POST',{target:b.uid,site_id:b.site,new_status:b.status});return json({});
        }
        if(b.op==='auth'&&typeof b.on==='boolean'){await api('/rest/v1/rpc/regrid_set_auth_required',token,'POST',{on_:b.on});PA.at=0;return json({})}
        if(b.op==='open'&&Array.isArray(b.sites)&&b.sites.every(x=>sites.includes(x))){
          await api('/rest/v1/rpc/regrid_set_open_sites',token,'POST',{list:[...new Set(b.sites)]});PA.at=0;return json({});
        }
        if(b.op==='delete'&&/^[a-f0-9-]{36}$/.test(b.uid)){
          // erase an account (payment records are archived first); the administrator's own account cannot be erased
          try{await api('/rest/v1/rpc/regrid_admin_delete_user',token,'POST',{target:b.uid})}
          catch(e){if(e.status===400){res.writeHead(400);return res.end('This account could not be erased.')}throw e}
          return json({});
        }
        if(b.op==='reset'&&typeof b.email==='string'&&b.email.length<=254){
          // emails the user a password recovery code; they set a new password with "Forgot password?" on the sign-in page
          await api('/auth/v1/recover',null,'POST',{email:b.email.trim()});return json({});
        }
        if(b.op==='answer'&&Number.isInteger(b.id)&&['open','answered','closed'].includes(b.status)&&(b.reply==null||(typeof b.reply==='string'&&b.reply.length<=4000))){
          await api('/rest/v1/rpc/regrid_answer',token,'POST',{qid:b.id,answer:b.reply||'',new_status:b.status});return json({});
        }
        res.writeHead(400);return res.end('Invalid request.');
      }
      if(p==='/billing-admin'){
        if(!await api('/rest/v1/rpc/regrid_admin',token,'POST',{})){res.writeHead(403);return res.end('Administrator required.')}
        try{
          if(b.op==='price'&&/^[a-z_]{2,40}$/.test(b.action)&&Number.isFinite(b.credits)&&b.credits>=0&&b.credits<=1e6)
            await api('/rest/v1/rpc/regrid_set_price',token,'POST',{act:b.action,amount:b.credits});
          else if(b.op==='switch'&&typeof b.on==='boolean')await api('/rest/v1/rpc/regrid_set_billing',token,'POST',{onoff:b.on});
          else if(b.op==='grant'&&typeof b.email==='string'&&b.email.length<=254&&Number.isFinite(b.amount)&&Math.abs(b.amount)<=1e7&&b.amount!==0)
            return json({balance:await api('/rest/v1/rpc/regrid_grant',token,'POST',{email_addr:b.email,amount:b.amount,why:typeof b.reason==='string'?b.reason.slice(0,200):null})});
          else{res.writeHead(400);return res.end('Invalid request.')}
        }catch(e){if(e.status===400){res.writeHead(400);return res.end('Not saved: check the email address or the amount.')}throw e}
        return json({});
      }
      if(p==='/operator-approval'){
        const email=typeof b.email==='string'?b.email.trim().toLowerCase():'';
        if(typeof b.plant!=='string'||!b.plant||b.plant.length>120||!email||email.length>254||![0,1,12].includes(b.months)){
          res.writeHead(400);return res.end('Invalid approval.');
        }
        const link=b.months?randomBytes(32).toString('hex'):null;
        const expiry=await api('/rest/v1/rpc/regrid_operator_approval',token,'POST',{
          plant_id:b.plant,operator_email:email,months:b.months,link_digest:link?createHash('sha256').update(link).digest('hex'):null
        });
        return json({link,expiry});
      }
      if(p==='/operator-share'){
        const {plant,day,label,schedule}=b;
        const recipients=Array.isArray(b.recipients)?[...new Set(b.recipients)]:null;
        if(typeof plant!=='string'||!plant||plant.length>120||!/^\d{4}-\d{2}-\d{2}$/.test(day)
          ||typeof label!=='string'||!label||label.length>160||!Array.isArray(schedule)||schedule.length!==96
          ||!schedule.every(row=>Array.isArray(row)&&row.length===5&&row.every(Number.isFinite))
          ||(b.recipients!==undefined&&(!recipients||recipients.length>30||!recipients.every(email=>
            typeof email==='string'&&email.length<=254&&/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email)&&email===email.toLowerCase())))){
          res.writeHead(400);return res.end('Invalid schedule or email list.');
        }
        const params=new URLSearchParams({plant:'eq.'+plant,day:'eq.'+day});
        const path='/rest/v1/regrid_operator_sheets';
        const syncNewDay=b.publish===true
          ? await api('/rest/v1/rpc/regrid_admin',token,'POST',{})
          : b.sync===true && (await api('/rest/v1/regrid_operator_approvals?select=plant&limit=1&'+
            new URLSearchParams({plant:'eq.'+plant,revoked_at:'is.null',expires_at:'gt.'+new Date().toISOString()}),token)).length>0;
        if(b.publish===true&&!syncNewDay){res.writeHead(403);return res.end('Administrator required.')}
        const changes={label,schedule,updated_at:new Date().toISOString()};
        if(recipients)changes.recipients=recipients;
        const updated=await api(path+'?'+params,token,'PATCH',changes,'return=representation');
        if(!updated.length&&(recipients||syncNewDay))await api(path,token,'POST',{plant,day,label,recipients:recipients||[],schedule});
        return json({});
      }
      if(!sites.includes(b.site)){res.writeHead(400);return res.end()}
      if(p==='/request'){await api('/rest/v1/regrid_access',token,'POST',{site:b.site});return json({})}
      if(p==='/decision'&&['approved','revoked'].includes(b.status)&&/^[a-f0-9-]{36}$/.test(b.uid)){
        if(!await api('/rest/v1/rpc/regrid_admin',token,'POST',{})){res.writeHead(403);return res.end()}
        await api('/rest/v1/regrid_access?user_id=eq.'+b.uid+'&site=eq.'+b.site,token,'PATCH',{status:b.status});return json({});
      }
    }
    if(req.method!=='GET'){res.writeHead(405);return res.end()}
    const publicAsset = {
      '/': ['index.html', 'text/html'],
      '/operator': ['operator.html', 'text/html'],
      '/operator.js': ['operator.js', 'text/javascript'],
      '/account.js': ['account.js', 'text/javascript'],
      '/account.css': ['account.css', 'text/css'],
      '/admin': ['admin.html', 'text/html'],
      '/terms': ['terms.html', 'text/html'],
      '/privacy': ['privacy.html', 'text/html'],
      '/admin.js': ['admin.js', 'text/javascript'],
      '/renewable.webp': ['renewable.webp', 'image/webp']
    };
    if (Object.hasOwn(publicAsset,p)) {
      const [filename,type] = publicAsset[p];
      res.setHeader('Content-Type',type);
      return res.end(await fs.readFile(path.join(__dirname,filename)));
    }
    if(p==='/public-access')return json(await publicAccess());
    if(!token){
      // sign-in switched off by the Admin: visitors may open the open sites without an account
      const [,site,...parts]=p.split('/'),pa=await publicAccess();
      if(sites.includes(site)&&!pa.auth&&pa.open.includes(site))return serveSite(req,res,site,parts,false);
      res.writeHead(401);return res.end('Sign in at the portal home page.')}
    const user=await api('/auth/v1/user',token);
    if(p==='/operator-data')return json(await api('/rest/v1/rpc/regrid_operator_schedule',token,'POST',{}));
    if(p==='/operator-recipients'){
      const plant=url.searchParams.get('plant'),day=url.searchParams.get('day');
      const params=new URLSearchParams({owner:'eq.'+user.id,plant:'eq.'+plant,day:'eq.'+day,select:'recipients,guest_expires'});
      const list=await api('/rest/v1/regrid_operator_sheets?'+params,token);
      const approvals=await api('/rest/v1/regrid_operator_approvals?select=plant&limit=1&'+
        new URLSearchParams({plant:'eq.'+plant,revoked_at:'is.null',expires_at:'gt.'+new Date().toISOString()}),token);
      return json({emails:list[0]?.recipients||[],spvActive:approvals.length>0,guestActive:Date.parse(list[0]?.guest_expires)>Date.now()});
    }
    const admin=await api('/rest/v1/rpc/regrid_admin',token,'POST',{});
    if(p==='/operator-admin'){
      if(!admin){res.writeHead(403);return res.end('Administrator required.')}
      const owner='&owner=eq.'+user.id;
      const [approvals,plants]=await Promise.all([
        api('/rest/v1/regrid_operator_approvals?select=plant,email,expires_at,revoked_at&order=email,plant'+owner,token),
        api('/rest/v1/regrid_operator_sheets?select=plant,label&order=updated_at.desc'+owner,token)
      ]);
      return json({approvals,plants});
    }
    if(p==='/rpc-list'||p==='/rpc-file'){
      if(!await api('/rest/v1/rpc/regrid_admin',token,'POST',{})){res.writeHead(403);return res.end('Administrator required.')}
      try{
        if(p==='/rpc-list'){const y=+url.searchParams.get('year')||new Date().getFullYear();return json({region:url.searchParams.get('region'),year:y,files:await rpcList(url.searchParams.get('region'),y)})}
        const u=new URL(url.searchParams.get('url')||'');
        const okType=RPC_FILES[u.hostname],path=decodeURIComponent(u.pathname);
        if(u.protocol!=='https:'||!okType||!okType.test(path)||!/^\/(allfile|comm)\//i.test(path)||/\.\./.test(path)){res.writeHead(400);return res.end('Only the weekly DSM files of the RPC websites (WRPC ZIP, NRPC Excel) can be fetched.')}
        const r=await fetch(u.href,{headers:UA,signal:AbortSignal.timeout(120000)});
        if(!r.ok){res.writeHead(502);return res.end(`The RPC website answered ${r.status} for this file.`)}
        const buf=Buffer.from(await r.arrayBuffer());
        if(buf.length>60e6){res.writeHead(413);return res.end('The file is larger than 60 MB.')}
        const isZip=buf[0]===0x50&&buf[1]===0x4b,isXls=buf[0]===0xd0&&buf[1]===0xcf;
        if(!isZip&&!isXls){res.writeHead(502);return res.end('The RPC website did not send the expected file (it may have sent a web page instead).')}
        res.writeHead(200,{'Content-Type':/\.zip$/i.test(path)?'application/zip':'application/octet-stream','Content-Length':buf.length,'Cache-Control':'no-store'});return res.end(buf);
      }catch(e){res.writeHead(502);return res.end(e.name==='TimeoutError'?'The RPC website did not answer in time.':e.message==='fetch failed'?'Could not reach the RPC website from the server ('+((e.cause&&e.cause.code)||'network error')+').':e.message)}
    }
    if(p==='/my-plants')return json({plants:(await api('/rest/v1/regrid_my_plants?select=plants&user_id=eq.'+user.id,token))[0]?.plants||[]});
    if(p==='/my-queries')return json(await api('/rest/v1/regrid_queries?select=id,subject,message,status,reply,created_at,replied_at&order=created_at.desc&limit=50&user_id=eq.'+user.id,token));
    if(p==='/admin-data'){
      if(!admin){res.writeHead(403);return res.end('Administrator required.')}
      const [users,queries,credits,prices,settings,summary,consents,due]=await Promise.all([
        api('/rest/v1/rpc/regrid_admin_users',token,'POST',{}),api('/rest/v1/rpc/regrid_admin_queries',token,'POST',{}),
        api('/rest/v1/rpc/regrid_admin_credit_log',token,'POST',{}),api('/rest/v1/regrid_prices?select=action,label,credits&order=action',token),
        api('/rest/v1/regrid_settings?select=value&key=eq.billing_on',token),api('/rest/v1/rpc/regrid_usage_summary',token,'POST',{days:30}),
        api('/rest/v1/rpc/regrid_admin_consents',token,'POST',{}).catch(()=>[]),
        api('/rest/v1/rpc/regrid_admin_due_delete',token,'POST',{}).catch(()=>[])]);
      const terms=new Map((consents||[]).map(c=>[c.uid,c]));
      for(const u of users){const c=terms.get(u.uid);u.terms_version=c?.version||null;u.terms_at=c?.accepted_at||null}
      return json({due:due||[],users,queries,credits,prices,billing:settings[0]?.value===true,open:await openSites(token),authRequired:(await publicAccess()).auth,summary,now:new Date().toISOString(),me:user.email});
    }
    if(p==='/billing'){
      // the signed-in user's credits and recent use; the administrator also gets prices, the switch and usage per user
      const [wallet,usage,prices,settings]=await Promise.all([
        api('/rest/v1/regrid_credits?select=balance&user_id=eq.'+user.id,token),
        api('/rest/v1/regrid_usage?select=action,detail,credits,at&order=at.desc&limit=20&user_id=eq.'+user.id,token),
        api('/rest/v1/regrid_prices?select=action,label,credits&order=action',token),
        api('/rest/v1/regrid_settings?select=value&key=eq.billing_on',token)]);
      const out={balance:wallet[0]?.balance||0,usage,prices,billing:settings[0]?.value===true,admin};
      if(admin)out.summary=await api('/rest/v1/rpc/regrid_usage_summary',token,'POST',{days:+url.searchParams.get('days')||30});
      return json(out);
    }
    if(p==='/me')return json({email:user.email,admin,open:await openSites(token),access:await api('/rest/v1/regrid_access?user_id=eq.'+user.id,token),requests:admin?await api('/rest/v1/rpc/regrid_requests',token,'POST',{}):[]});
    const [,site,...parts]=p.split('/');
    if(!sites.includes(site)){res.writeHead(404);return res.end()}
    if(!admin){
      // open sites: every signed-in user, unless the Admin revoked this user; other sites: approved users only
      const mine=(await api('/rest/v1/regrid_access?select=status&site=eq.'+site+'&user_id=eq.'+user.id,token))[0]?.status;
      const pa=await publicAccess();
      const ok=mine==='approved'||((await openSites(token)).includes(site)&&mine!=='revoked')||(!pa.auth&&pa.open.includes(site)&&mine!=='revoked');
      if(!ok){res.writeHead(403);return res.end('Site approval required.')}
    }
    return serveSite(req,res,site,parts,admin);
  }catch(e){
    const weakPassword='Use a stronger password with at least 6 characters.';
    const authErrors={
      '/signup':{
        weak_password:weakPassword,
        email_address_invalid:'Enter a valid email address.',
        email_address_not_authorized:'Confirmation email could not be sent to this address. Contact the RE Grid Insight administrator.',
        over_email_send_rate_limit:'Too many confirmation emails were requested. Try again later.'
      },
      '/otp-send':{
        email_address_invalid:'Enter a valid email address.',
        email_address_not_authorized:'A code could not be sent to this address. Contact the RE Grid Insight administrator.',
        over_email_send_rate_limit:'A code was sent a moment ago. Wait a minute, then ask for a new one (or use the newest email).',
        over_request_rate_limit:'Too many requests. Wait a few minutes and try again.',
        signup_disabled:'New accounts are not open at the moment. Contact the RE Grid Insight administrator.',
        otp_disabled:'Sign-in by email code is switched off. Contact the RE Grid Insight administrator.'
      },
      '/otp-verify':{
        otp_expired:'The code is wrong or has expired. Check the newest email, or ask for a new code.',
        invalid_credentials:'The code is wrong or has expired. Check the newest email, or ask for a new code.',
        over_request_rate_limit:'Too many tries. Wait a few minutes, then ask for a new code.'
      },
      '/login':{
        weak_password:weakPassword,
        invalid_credentials:'Email address or password is incorrect. Try again or select Forgot password.',
        email_not_confirmed:'Confirm your email using the link in your inbox, then sign in again.',
        email_address_invalid:'Enter a valid email address.',
        over_request_rate_limit:'Too many sign-in attempts. Wait a few minutes and try again.'
      }
    };
    if(req.method==='POST' && Object.hasOwn(authErrors,p)){
      const errors=authErrors[p];
      const message=Object.hasOwn(errors,e.authCode)?errors[e.authCode]
        :p==='/login' && e.status===429?errors.over_request_rate_limit
        :p==='/otp-send' && e.status===429?errors.over_email_send_rate_limit
        :p==='/otp-verify' && (e.status===400||e.status===403||e.status===401)?errors.otp_expired
        :p==='/login'||p==='/otp-send'||p==='/otp-verify'?'Sign-in is temporarily unavailable. Try again shortly.':null;
      if(message){
        res.statusCode=e.status>=400&&e.status<500?e.status:503;
        return json({message});
      }
    }
    res.writeHead(e.code==='ENOENT'?404:e.status>=400&&e.status<500?e.status:503);res.end('Unable to complete request. Check your login or try again.')}
}).listen(process.env.PORT||3000);
