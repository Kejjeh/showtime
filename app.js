'use strict'
const $=id=>document.getElementById(id),enc=new TextEncoder(),dec=new TextDecoder()
const keyName='showtime-pair-v1',pendingName='showtime-pending-v1'
let key,secret,view={},p,tab=0,filter=0,dirty=false,pending=null,busy=false,tick=0
const nav=['Available','Movies','Schedule','Settings','Tickets','Discover','Alerts']
const paths=['M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4z M15 5v2m0 4v2m0 4v2','M3 4h18v16H3z M7 4v16m10-16v16M3 9h4m10 0h4M3 15h4m10 0h4','M3 5h18v16H3z M7 3v4m10-4v4M3 10h18m-13 5h2m4 0h2','M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0m6 10a2 2 0 1 0 4 0a2 2 0 1 0-4 0']
paths.push('M4 5h16v14H4z M8 10h8m-8 4h5','M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20 M8 16l2-6 6-2-2 6z','M5 17h14l-2-4V9a5 5 0 0 0-10 0v4z M10 20h4')
const clean=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const panel=s=>$('view').innerHTML=s
const note=s=>$('banner').textContent=s
const clock=n=>((Math.floor(n/60)+11)%12+1)+(n%60?':'+String(n%60).padStart(2,'0'):'')+(n<720?' AM':' PM')
const tm=s=>+s.slice(11,13)*60 + +s.slice(14,16)
const midday=s=>new Date(s.slice(0,10)+'T12:00:00Z')
const dateLabel=(s,opts)=>midday(s).toLocaleDateString('en-US',{...opts,timeZone:'UTC'})
const pad=v=>String(v).padStart(2,'0')
const inputTime=n=>pad(Math.floor(n/60))+':'+pad(n%60)
const today=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'America/New_York'})
const hero=(label,heading,sub)=>'<section class="hero"><div class="kicker">'+clean(label)+'</div><h1>'+clean(heading)+'</h1><small>'+clean(sub)+'</small></section>'
const bytes=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0))
async function init(s){
 if(!/^[\w-]{43}$/.test(s))throw Error()
 const raw=bytes(s)
 key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt'])
 secret=s
}
async function endpoint(c){
 const raw=bytes(secret)
 const h=new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array([...enc.encode(c),...raw])))
 return (c.startsWith('edit')?'https://ntfy.envs.net/st':'https://ntfy.sh/st')+Array.from(h,x=>x.toString(16).padStart(2,'0')).join('').slice(0,42)
}
async function readRelay(c){
 const r=await fetch((await endpoint(c))+'/json?poll=1&since=latest',{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(12000)})
 if(!r.ok)throw Error()
 return (await r.json()).message
}
async function unpack(body){
 const data=bytes(body)
 const buf=await crypto.subtle.decrypt({name:'AES-GCM',iv:data.slice(0,12),additionalData:enc.encode('view')},key,data.slice(12))
 return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).json()
}
const cacheParts=new Map()
async function pull(){
 const obj=await unpack(await readRelay('view'))
 await Promise.all(['prefs','plus','rows','mail'].map(async field=>{
  const part=obj[field]
  if(!part?.ref)return
  if(!/^[0-9a-f]{24}$/.test(part.ref)||!Number.isInteger(part.n)||part.n>12||part.n<1)throw Error()
  if(!cacheParts.has(part.ref)){
   const values=await Promise.all(Array.from({length:part.n},(_,i)=>readRelay('view'+part.ref+i)))
   const expanded=await unpack(values.join(''))
   if(expanded.field!==field)throw Error()
   if(cacheParts.size>=10)cacheParts.delete(cacheParts.keys().next().value)
   cacheParts.set(part.ref,expanded.data)
  }
  obj[field]=cacheParts.get(part.ref)
 }))
 if(obj.sent<(view.sent||0)||obj.prefs.rev<(view.prefs?.rev||0))throw Error()
 obj.prefs.plus??={}
 obj.plus??={}
 if(obj.plus.assistant&&!obj.plus.assistant.finished)obj.plus.assistant.finished=obj.finished
 if(obj.mail)obj.mail.last=obj.lastMail
 return obj
}
async function wrapEdit(obj){
 const iv=crypto.getRandomValues(new Uint8Array(12))
 const raw=enc.encode(JSON.stringify(obj))
 const packed=await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
 const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode('edit')},key,packed)
 return btoa(String.fromCharCode(...iv,...new Uint8Array(data)))
}
async function postRelay(channel,body){
 const r=await fetch(await endpoint(channel),{method:'POST',credentials:'omit',body,signal:AbortSignal.timeout(12000)})
 if(!r.ok||(await r.json()).message!==body)throw Error()
}
async function postEdit(msg){
 const body=await wrapEdit(msg)
 if(body.length<=3900)return postRelay('edit',body)
 const parts=body.match(/.{1,3800}/g)
 if(parts.length>12)throw Error()
 for(let i=0;i<parts.length;i+=3)await Promise.all(parts.slice(i,i+3).map((s,k)=>postRelay('edit'+msg.id+(i+k),s)))
 await postRelay('edit',await wrapEdit({id:msg.id,at:msg.at,chunks:parts.length}))
}
async function send(save){
 if(pending||busy||!p)return
 busy=true;$('view').inert=true;$('savebar').inert=true
 try{
 const msg={id:crypto.randomUUID(),at:Math.floor(Date.now()/1000)}
 if(save){msg.prefs=p;msg.base=view.prefs.rev}
 await postEdit(msg)
 pending={id:msg.id,at:msg.at,save};localStorage.setItem(pendingName,JSON.stringify(pending))
 note(save?'Sent securely. Waiting for the monitor to confirm…':'Requesting the latest scan…')
 $('savebar').hidden=true
 }catch{note('Request unconfirmed. Check your connection and refresh.')}
 finally{busy=false;$('savebar').inert=false;$('view').inert=!!pending&&tab!==0}
}
async function refresh(){
 if(busy||!secret||!pending&&(dirty||window.plus.editing()))return
 busy=true
 try{
 const data=await pull()
 if(!pending&&(dirty||window.plus.editing()))return
 if(!p){
   await window.plus.unlock()
   if(localStorage.getItem(keyName)!==secret)localStorage.removeItem(pendingName)
   localStorage.setItem(keyName,secret)
   pending=JSON.parse(localStorage.getItem(pendingName)||'null')
   $('pair').hidden=true;$('dock').hidden=false;$('refresh').hidden=false
   $('install').hidden=!!(navigator.standalone||matchMedia('(display-mode: standalone)').matches)
 }
 let message=''
 if(pending){
   if(data.ack===pending.id){
     message=({saved:'Saved. The next full scan will use your settings.',updated:'Latest scan received.',conflict:'Settings changed elsewhere. Review and save again.',invalid:'Changes rejected. Review your settings.'})[data.result]
     pending=null;dirty=false;localStorage.removeItem(pendingName)
   }else if(Date.now()/1000-pending.at>130){
     pending=null;dirty=false;localStorage.removeItem(pendingName);message='No confirmation. Check the displayed settings before retrying.'
   }else if(p)return
   else message='Waiting for the monitor to confirm…'
 }
 const redraw=!p||tab===4&&data.lastMail!==view.lastMail||data.prefs.rev!==view.prefs.rev||!!message||(tab===0||tab===5)&&data.sent!==view.sent
 const opened=redraw&&tab===0?[...document.querySelectorAll('.xp-preview[open]')].map(el=>el.parentElement.id):[]
 view=data;p=structuredClone(view.prefs)
 if(redraw){
  render()
  for(const id of opened){const d=$(id)?.querySelector('details');if(d)d.open=true}
 }
 note(message||(Date.now()/1000-data.sent>2400?'Sync delayed. Check the monitor before relying on this view.':''))
 }catch{note(p?'Offline or sync unavailable. Showing the last snapshot.':'Could not connect. Check your code and connection, then try again.')}
 finally{busy=false}
}
function bookingCard(){
 const a=view.plus?.assistant
 if(!a)return ''
 const age=Date.now()-Date.parse(a.finished)
 const ready=a.status==='Watching'&&age>=0&&age<600000&&!dirty&&!pending&&!view.waiting
 const picks=ready?a.picks.filter(x=>Date.parse(x.time)>Date.now()):[]
 const status=dirty||pending?'Save and sync changes to update picks':a.status!=='Watching'?a.status:!ready?'Refresh for the latest scan':picks.length?'Confirm A-List, seats and total at AMC. Check Tickets after purchase.':'No matching seats in your hours'
 return '<section id="booking" class="xp"><div class="kicker">Lincoln Square IMAX · '+Number(a.count??0)+' approved</div><h2>Booking Assistant</h2><small>'+clean(status)+'</small>'+picks.map(x=>{
  const exact=/^https:\/\/www\.amctheatres\.com\/showtimes\/\d{7,12}\/seats$/.test(x.url)
  const link=exact?x.url:'https://www.amctheatres.com/movie-theatres/new-york-city/amc-lincoln-square-13/showtimes?date='+encodeURIComponent(x.day)
  const price=x.pair?'A-List + friend · PayPal up to $'+Number(p.app.cap)+' all in':'A-List solo · Verify $0'
  return '<article><h3>'+clean(x.title)+'</h3><strong>'+dateLabel(x.time,{weekday:'short',month:'short',day:'numeric'})+' · '+clock(tm(x.time))+' ET</strong><div class="line"><b>'+clean(x.label)+'</b><a target="_blank" rel="noopener noreferrer" href="'+link+'">'+(exact?'AMC seats':'AMC times')+' ↗</a></div><small>'+clean(x.detail)+'</small><small>'+price+'</small>'+window.plus.preview(x.raw,x.time,x.pair?[x.label]:[],x.pair?[]:[x.label],x.day,false,x.points,link)+'</article>'
 }).join('')+'</section>'
}
function available(){
 const rows=view.rows.filter(r=>new Date(r[1])>new Date()),pairs=rows.filter(r=>r[2].length)
 const updated=view.finished?new Date(view.finished).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/New_York'})+' ET':'No complete scan yet'
 const old=!view.finished||Date.now()-Date.parse(view.finished)>1200000
 const shown=rows.filter(r=>!filter||(filter===1?r[2].length:r[3].length))
 let html=hero('Lincoln Square 13 · IMAX',view.waiting?'Scanning…':rows.length+' show'+(rows.length===1?'':'s')+' with seats',view.waiting?'Waiting for a full scan with your preferences.':pairs.length+' with pairs · '+updated)
 html+=bookingCard()
 html+='<div class="segment">'+['All','Pairs','Singles'].map((v,i)=>'<button class="'+(i===filter?'selected':'')+'" data-filter="'+i+'">'+v+'</button>').join('')+'</div>'
 if(old&&!view.waiting)html+='<p class="warn">Older snapshot. Refresh before making plans.</p>'
 if(view.total>view.rows.length)html+='<p>Showing the first '+view.rows.length+' of '+view.total+' showtimes, pairs first.</p>'
 if(!shown.length&&!view.waiting)html+='<section><h2>No matches right now</h2><small>Check a different seat type or change your hours.</small></section>'
 for(const [title,t,duos,solos,day,extra,points,showId] of shown){
  const link=/^[0-9]{7,12}$/.test(showId)?'https://www.amctheatres.com/showtimes/'+showId+'/seats':'https://www.amctheatres.com/movie-theatres/new-york-city/amc-lincoln-square-13/showtimes?date='+encodeURIComponent(day)
  const seats=[filter!==2&&duos.length?'Pair · '+duos[0]:'',filter!==1&&solos.length?'Solo · '+solos.join(', '):''].filter(Boolean)
  html+='<div id="show-'+Math.floor(Date.parse(t)/1000)+'"><article class="ticket"><div class="stub">'+dateLabel(t,{weekday:'short'})+'<b>'+t.slice(8,10)+'</b>'+dateLabel(t,{month:'short'})+'</div><div class="info"><h3>'+clean(title)+'</h3>'+(extra?'<small class="warn">Off hours · alert only</small>':'')+'<div class="line"><strong>'+clock(tm(t))+' ET</strong><a target="_blank" rel="noopener noreferrer" href="'+link+'">AMC ↗</a></div>'+seats.map(s=>'<small>'+clean(s)+'</small>').join('')+'</div></article>'+window.plus.preview(title,t,duos,solos,day,extra,points||[],link)+'</div>'
 }
 panel(html+'<p>Latest complete scan · pairs first. Confirm seats and dates at AMC. Refresh requests a snapshot, not an extra theater scan.</p>')
 window.plus.bind()
 if(jump){
  const dest=$(jump)
  if(dest){dest.scrollIntoView();dest.classList.add('focused');const d=dest.querySelector('details');if(d)d.open=true}
  else if(!view.waiting)$('view').insertAdjacentHTML('afterbegin','<p class="warn">That time is missing from this scan. Check AMC for current availability.</p>')
  if(!view.waiting)jump=''
 }
 document.querySelectorAll('[data-filter]').forEach(b=>b.onclick=()=>{filter=+b.dataset.filter;available()})
}
function movies(){
 const a=p.app
 let html=hero('2027 watchlist','Movies',(14-a.disabled.length)+' approved · '+(a.auto?'Assistant on':'Assistant paused'))
 html+='<p>Pause or restore approved titles. New approvals require a conversation. Release dates are from your original watchlist and may change.</p>'
 for(const [name,id,d,label,i] of view.films){
 const toggle=i<0?'<small>Alerts only</small>':'<button data-film="'+i+'" class="'+(a.disabled.includes(i)?'':'selected')+'">'+(a.disabled.includes(i)?'Paused':'Approved')+'</button>'
 html+='<section class="movie"><div class="kicker">'+clean(d)+' · 2027</div><h3>'+clean(name)+'</h3><div class="actions">'+(/^[\w-]{11}$/.test(id)?'<a href="https://www.youtube.com/watch?v='+id+'" target="_blank" rel="noopener noreferrer">▶ '+clean(label)+'</a>':'<small>Trailer pending</small>')+toggle+'</div>'+window.plus.mode(name)+'</section>'
 }
 panel(html)
 window.plus.bind()
 document.querySelectorAll('[data-film]').forEach(b=>b.onclick=()=>{
 const i=+b.dataset.film;a.disabled=a.disabled.includes(i)?a.disabled.filter(x=>x!==i):[...a.disabled,i];movies();changed()
 })
}

function schedule(){
 let html=hero('New York · ET','Schedule','Choose start times, including the latest minute.')
 html+='<section><h2>Show starts</h2>'+[['start','Days off from'],['work','Workdays from'],['end','Latest start']].map(([id,s])=>'<label class="line">'+s+'<input type="time" id="'+id+'" value="'+inputTime(p[id])+'"></label>').join('')+'</section>'
 html+='<section><h2>Workweek</h2><small>Highlighted days use your workday start.</small><div class="week">'+['Mo','Tu','We','Th','Fr','Sa','Su'].map((d,i)=>'<button data-week="'+i+'" class="'+(p.days.includes(i)?'selected':'')+'" aria-pressed="'+p.days.includes(i)+'">'+d+'</button>').join('')+'</div><h2>Days off</h2><div class="line"><input id="date" aria-label="Date off" type="date" min="'+today()+'"><button id="add">+ Add</button></div><div class="dates">'+p.off.filter(d=>d>=today()).map(d=>'<button data-remove="'+clean(d)+'">'+dateLabel(d,{month:'short',day:'numeric',year:'numeric'})+' ×</button>').join('')+'</div></section>'
 panel(html+'<section><h2>Off-hours alerts</h2><select id="sparse" aria-label="Off-hours alerts"><option value="1">No good shows in my hours</option><option value="2">Fewer than two good shows</option><option value="0">Never</option></select><small>One suggestion per scarce film after a complete scan. Off-hours shows stay outside the assistant. 9 AM and 2:30 AM are always excluded.</small></section>')
 $('sparse').value=p.sparse;$('sparse').onchange=e=>{p.sparse=+e.target.value;changed()}
 for(const id of ['start','work','end'])$(id).onchange=e=>{
 if(!e.target.value){e.target.value=inputTime(p[id]);return}
 const [h,m]=e.target.value.split(':').map(Number);p[id]=h*60+m;changed()}
 document.querySelectorAll('[data-week]').forEach(b=>b.onclick=()=>{
 const i=+b.dataset.week;p.days=p.days.includes(i)?p.days.filter(v=>v!==i):[...p.days,i];schedule();changed()})
 $('add').onclick=()=>{
 const d=$('date').value
 if(!d||d<today()||p.off.length>=120){note('Select today or later. Up to 120 days off.');return}
 p.off=[...new Set([...p.off,d])].filter(t=>t>=today()).sort();schedule();changed()}
 document.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{p.off=p.off.filter(d=>d!==b.dataset.remove);schedule();changed()})
}
function settings(){
 const a=p.app
 panel(hero('Lincoln Square · IMAX','Settings','Times, seats and movie choices sync to your monitors.')+
 '<section><h2>Seat preferences</h2><label>Closest row<select id="row">'+[...'DEFGHJKLM'].map(r=>'<option>'+r+'</option>').join('')+'</select></label><label>Distance from center<select id="width"><option value="24">Any eligible seat</option><option value="12">Within 12 seats</option><option value="8">Within 8 seats</option><option value="4">Within 4 seats</option></select></label><small>Center first, then looking right. Both seats in a pair must fit. Existing pair quality rules still apply.</small></section>'+
 '<section><h2>Notifications</h2><select aria-label="Seat notifications" id="notify"><option value="all">Pairs and singles</option><option value="pairs">Pairs only</option><option value="mute">Mute show alerts</option></select><small>Controls seat alerts on Windows and your existing phone subscription. Mute also silences assistant alerts.</small></section>'+
 '<section><h2>Booking Assistant</h2><label class="line">Recommend seats<input type="checkbox" id="auto"></label><label class="line">Friend ticket cap, USD<input type="number" min="0" max="45" id="cap" inputmode="numeric"></label><label>Shows per movie<select id="limit"><option value="1">One</option><option value="2">Up to two</option></select></label><small>One A-List slot per show. Pair first, up to $45 total via PayPal including fees. A $0 single only when no good pair remains. You finish checkout at AMC. No tickets are held.</small></section>'+
 '<section><h2>This device</h2><p>Settings edits are encrypted before sending via ntfy.envs.net. Snapshots use ntfy.sh. Keep your pairing code private. Removing it here leaves your alerts and other devices running.</p><button id="forget">Forget this device</button></section>')
 for(const k of ['row','width','notify','auto','cap','limit']){
 const el=$(k)
 if(k==='auto'){el.checked=a[k];el.disabled=p.plus.member===false}else el.value=a[k]
 el.onchange=()=>{if(k==='cap'&&!el.value){el.value=a.cap;return}
 a[k]=k==='auto'?el.checked:['cap','limit','width'].includes(k)?+el.value:el.value;changed()}
 }
 $('forget').onclick=()=>{if(confirm('Remove the private pairing code from this device?')){window.plus.forget();localStorage.removeItem(keyName);localStorage.removeItem(pendingName);location.reload()}}
}
function valid(){return p.start<=p.work&&p.work<=p.end&&Number.isInteger(p.app.cap)&&p.app.cap>=0&&p.app.cap<=45}
function changed(){
 dirty=JSON.stringify(p)!==JSON.stringify(view.prefs)
 $('savebar').hidden=!dirty||!!pending
 $('save').disabled=!valid()
 $('change').textContent=valid()?'Unsaved changes':p.start>p.work||p.work>p.end?'Check start times':'Use $0–45'
 note('')
}
function render(){
 document.querySelector('nav').innerHTML=nav.map((s,i)=>'<button aria-current="'+(tab===i?'page':'false')+'"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[i]+'"/></svg>'+s+'</button>').join('')
 document.querySelectorAll('nav button').forEach((b,i)=>b.onclick=()=>{tab=i;render();scrollTo(0,0)})
 ;[available,movies,schedule,settings,window.plus.tickets,window.plus.discover,window.plus.preferences][tab]()
 $('view').inert=!!pending&&tab!==0
 $('savebar').hidden=!dirty||!!pending
}
$('save').onclick=()=>{if(valid()&&dirty)send(true)}
$('undo').onclick=()=>{p=structuredClone(view.prefs);changed();render()}
$('refresh').onclick=()=>{if(dirty)note('Save or undo your changes first.');else if(!pending)send(false)}
$('copy').onclick=async()=>{try{await navigator.clipboard.writeText(secret);note('Copied. Paste only in your installed Showtime app.')}catch{note('Copy unavailable. Open this page in Safari.')}}
async function connect(code){
 try{note('Opening your encrypted dashboard…');await init(code);await refresh();$('code').value=''}
 catch{note('Check the pairing code and try again.')}
}
$('connect').onclick=()=>connect($('code').value.trim().split('#').pop())
const fragment=location.hash.slice(1)
if(fragment)history.replaceState(null,'',location.pathname)
let jump=/^(?:booking|show-\d{10})$/.test(fragment)?fragment:''
if(fragment==='tickets')tab=4
if(fragment==='discover')tab=5
if(fragment==='alerts')tab=6
const saved=/^[\w-]{43}$/.test(fragment)?fragment:localStorage.getItem(keyName)
if(saved)connect(saved)
setInterval(()=>{if(document.visibilityState==='visible'&&(pending||++tick%6===0))refresh()},10000)
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()})
window.addEventListener('hashchange',()=>{
 const action=location.hash.slice(1)
 if(!action||!p)return
 history.replaceState(null,'',location.pathname)
 if(dirty||pending||window.plus.editing()){note('Finish your pending changes before opening an alert.');return}
 if(/^(?:booking|show-\d{10})$/.test(action)){jump=action;tab=0;filter=0}
 else if(['tickets','discover','alerts'].includes(action))tab={tickets:4,discover:5,alerts:6}[action]
 else return
 render()
})
if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{})
