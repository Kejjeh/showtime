'use strict'
window.plus = (() => {

  const zone='America/New_York', home='Lincoln Square IMAX'
  // Old snapshots omit unused settings. Reading a view must not create a draft.
  const empty=Object.freeze([])
  const defaults={tickets:empty,watches:empty,skip:empty,venues:Object.freeze(['filmforum','anthology','lincoln-dolby']),snooze:Object.freeze({}),member:true,remind:120}
  const cfg=()=>p?.plus&&new Proxy(p.plus,{get:(obj,k)=>obj[k]??defaults[k]})
  const snapshot=()=>view.plus||{}
  const now=()=>Math.floor(Date.now()/1000)
  const dateText=s=>dateLabel(s,{weekday:'short',month:'short',day:'numeric'})
  const when=s=>`${dateText(s)} · ${clock(tm(s))} ET`
  const valueTime=s=>Number(s.slice(0,2))*60+Number(s.slice(3,5))
  const money=n=>n.toLocaleString('en-US',{style:'currency',currency:'USD',minimumFractionDigits:Number.isInteger(n)?0:2,maximumFractionDigits:2})
  const number=n=>Number.isFinite(+n)?+n:0
  const seatsIn=s=>(String(s).toUpperCase().match(/[A-Z]{1,2}[1-9][0-9]{0,2}/g)||[])
  const safeLink=s=>{try{const u=new URL(s);if(u.protocol==='https:'&&!u.username&&!u.password)return u.href}catch{}return ''}
  const link=(url,label)=>safeLink(url)?`<a href="${clean(safeLink(url))}" target="_blank" rel="noopener noreferrer">${clean(label)} ↗</a>`:''
  const el=(id,fn)=>{const x=$(id);if(x)x.onclick=fn}
  const each=(attr,fn)=>$('view').querySelectorAll(`[data-${attr}]`).forEach(b=>fn(b,b.getAttribute('data-'+attr)))
  const check=(id,label,value)=>`<label class="line"><span>${clean(label)}</span><input type="checkbox" id="${id}" ${value?'checked':''}></label>`
  const input=(id,label,value,type='text',attrs='')=>`<label class="xp-field"><span>${clean(label)}</span><input id="${id}" type="${type}" value="${clean(value??'')}" ${attrs}></label>`
  const amount=(id,label,value,max=9999)=>input(id,label,value,'number',`inputmode="decimal" min="0" max="${max}" step=".01" placeholder="0"`)
  const opts=(items,value)=>Object.entries(items).map(([k,text])=>`<option value="${clean(k)}" ${String(value)===k?'selected':''}>${clean(text)}</option>`).join('')
  const pick=(id,label,items,value)=>`<label class="xp-field"><span>${clean(label)}</span><select id="${id}">${opts(items,value)}</select></label>`
  const split=(a,b)=>`<div class="xp-grid">${a+b}</div>`
  const score=(label,value)=>`<div class="xp-score"><b>${clean(value)}</b><small>${clean(label)}</small></div>`
  
  // Anchor input to the theater's clock, including iPhones in other time zones.
  function eastern(local){
    const fmt=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
    for(const offset of ['-04:00','-05:00']){
      const iso=local+':00'+offset
      if(isNaN(Date.parse(iso)))continue
      const {year,month,day,hour,minute}=Object.fromEntries(fmt.formatToParts(new Date(iso)).map(x=>[x.type,x.value]))
      if(`${year}-${month}-${day}T${hour}:${minute}`===local)return iso
    }
    return null
  }
  function editing(){return !!$('xp-editor')}
  function edit(label,content,commit,submit='Done'){
    if(pending||busy||editing()){note('Wait for sync to finish, then try again.');return}
    const dialog=document.createElement('dialog')
    dialog.id='xp-editor'
    dialog.setAttribute('aria-labelledby','xp-title')
    dialog.innerHTML=`<form autocomplete="off"><div class="xp-row"><h2 id="xp-title">${clean(label)}</h2><button type="button" class="xp-flat">Cancel</button></div>${content}<p role="alert" class="warn" id="xp-error"></p><button type="submit" class="green xp-wide">${clean(submit)}</button></form>`
    document.body.append(dialog)
    dialog.querySelector('button').onclick=()=>dialog.close()
    dialog.onclose=()=>dialog.remove()
    dialog.querySelector('form').onsubmit=async e=>{
      e.preventDefault()
      dialog.inert=true
      let err
      try{err=await commit()}catch{err='Could not save on this device. Check storage and try again.'}
      dialog.inert=false
      if(err){$('xp-error').textContent=err;return}
      dialog.close()
      changed()
      render()
    }
    dialog.showModal()
  }
  const states={booked:'Booked',attended:'Attended',cancelled:'Cancelled'}
  const modes={inherit:'General settings',all:'All openings',pairs:'Pairs only',upgrades:'Better seats',times:'Better times',adjacent:'Adjacent seats',off:'Pause alerts'}
  // Use the same title aliases as the monitor, including provider year suffixes.
  function filmKey(title){
    const k=title.toLowerCase().replace(/\s+\(\d{4}\)$/,'').replace(/[^a-z0-9]/g,'')
    return ['dunepartthree','dunepart3','duneiii','dunethree'].includes(k)?'dune3':k||title
  }
  const filmMatch=(a,b)=>filmKey(a)===filmKey(b)
  const filmOption=(obj,name)=>Object.entries(obj||{}).find(([k])=>filmMatch(k,name))?.[1]
  function setFilm(field,title,value){
    const c=cfg(),items=Object.entries(c[field]||{}).filter(([k,v])=>!filmMatch(k,title)&&(field!=='snooze'||v>now()))
    if(value)items.push([title,value])
    if(items.length)c[field]=Object.fromEntries(items)
    else c[field]={}
  }
  function mode(title){
    const c=cfg()
    if(!c)return ''
    const key=clean(title),snooze=filmOption(c.snooze,title)||0
    return `<div class="xp-mode"><label class="xp-field"><span>Seat alerts</span><select data-xmode="${key}">${opts(modes,filmOption(c.modes,title)||'inherit')}</select></label>${snooze>now()?`<button data-xwake="${key}">Resume · paused until ${clean(new Date(snooze*1000).toLocaleString('en-US',{timeZone:zone,month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}))}</button>`:''}</div>`
  }


  // Money stays on this device, encrypted with the existing pairing key.
  const vaultId='showtime-ticket-costs-v1'
  let costs={},storageOK=true
  const costKey=t=>JSON.stringify([t.title,Date.parse(t.time),t.venue||home])
  const local=t=>costs.rows?.[costKey(t)]||{}
  async function unlock(){
    costs={};storageOK=false
    try{
      const raw=localStorage.getItem(vaultId)
      if(raw){
        const data=bytes(raw)
        const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:data.slice(0,12),additionalData:enc.encode(vaultId)},key,data.slice(12))
        costs=JSON.parse(dec.decode(plain))
      }
      storageOK=true
    }catch{}
  }
  async function storeCosts(changes){
    if(!storageOK)throw Error()
    const next={...costs,...changes}
    const iv=crypto.getRandomValues(new Uint8Array(12))
    const raw=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(vaultId)},key,enc.encode(JSON.stringify(next)))
    const data=new Uint8Array(12+raw.byteLength)
    data.set(iv);data.set(new Uint8Array(raw),12)
    let base64=''
    for(const b of data)base64+=String.fromCharCode(b)
    localStorage.setItem(vaultId,btoa(base64))
    costs=next
  }
  function forget(){localStorage.removeItem(vaultId);costs={};storageOK=true}
  const seatText=(t,sep=', ')=>t.remaining?String(t.remaining)+' remaining (check AMC for seats)':t.seats.join(sep)
  function ticketForm(ticket={},index=-1){
    const c=cfg(), editingTicket=index>=0
    if(!editingTicket&&c.tickets.length>=60){note('Ticket limit reached. Remove an old record before adding another.');return}
    const price=local(ticket)
    const options=[...new Set(view.films.map(f=>f[0]).concat(view.rows.map(r=>r[0])))]
    const fields=input('xp-film','Movie',ticket.title,'text','list="xp-titles" maxlength="120" required placeholder="Choose or type a title"')+
      `<datalist id="xp-titles">${options.map(v=>`<option value="${clean(v)}"></option>`).join('')}</datalist>`+
      input('xp-theater','Theater',ticket.venue||home,'text','maxlength="80" required')+
      split(input('xp-date','Date',ticket.time?.slice(0,10)||today(),'date','required min="2000-01-01" max="2099-12-31"'),input('xp-time','Start · ET',ticket.time?.slice(11,16),'time','required'))+
      split(input('xp-seats',ticket.remaining?'Seats ('+ticket.remaining+' left, optional)':'Seats',ticket.seats?.join(', '),'text','maxlength="48" '+(ticket.remaining?'':'required ')+'placeholder="H21, H22"'),pick('xp-status','Status',states,ticket.status||'booked'))+
      check('xp-remind','Show reminder',ticket.remind!==false)+
      (storageOK?`<details class="xp-details"><summary>Cost & reimbursement</summary>
        <p>These amounts save on this device when you tap Done, independently of sync. Enter the entire order, including fees.</p>
        ${pick('xp-alist','Used A-List?',{'':'Unknown',yes:'Yes',no:'No'},price.alist==null?'':price.alist?'yes':'no')}
        ${split(amount('xp-cost','Paid at AMC',price.cost),amount('xp-friend','Friend owes',price.friend))}
        ${amount('xp-paid','Received from friend',price.reimbursed)}
        <p>For extra seats, enter $0 if nobody owes or has paid. Below, compare what you would have paid for your seat alone.</p>
        ${split(amount('xp-retail','Same seat',price.retail),amount('xp-alt','Likely alternative',price.alternative))}
        <small>Use $0 if you would have skipped it. Leave an unknown price blank.</small>
      </details>`:'<p class="warn">Device costs unavailable. You can still record tickets.</p>')+
      '<small>Save changes to sync your ticket. Seat alerts and reminders apply to Lincoln Square IMAX. Only AMC can change a reservation.</small>'
    edit(editingTicket?'Edit ticket':'Log ticket',fields,async()=>{
      const title=$('xp-film').value.trim(),venue=$('xp-theater').value.trim()
      const seats=ticket.remaining&&!$('xp-seats').value.trim()?[]:$('xp-seats').value.trim().toUpperCase().split(/[\s,;+]+/)
      const time=eastern($('xp-date').value+'T'+$('xp-time').value)
      if(!title||!venue)return 'Enter the movie and theater.'
      if(!time)return 'Choose a valid start time in New York.'
      if(seats.length>8||new Set(seats).size!==seats.length||seats.some(v=>!/^[A-Z]{1,2}[1-9][0-9]{0,2}$/.test(v)))return 'Enter up to 8 unique seats, like J22, J23.'
      const next={title,time,seats,status:$('xp-status').value,venue,remind:$('xp-remind').checked}
      if(ticket.remaining&&!seats.length)next.remaining=ticket.remaining
      if(c.tickets.some((t,i)=>i!==index&&costKey(t)===costKey(next)))return 'This show is already logged. Edit its existing seats.'
      if(storageOK){
        const val=id=>$(id).value===''?null:Number($(id).value)
        const rows={...costs.rows,[costKey(next)]:{cost:val('xp-cost'),friend:val('xp-friend'),reimbursed:val('xp-paid'),retail:val('xp-retail'),alternative:val('xp-alt'),alist:$('xp-alist').value===''?null:$('xp-alist').value==='yes'}}
        await storeCosts({rows})
      }
      if(editingTicket)c.tickets.splice(index,1,next)
      else c.tickets=[...c.tickets,next]
    })
  }



  const monthIndex=s=>Number(s.slice(0,4))*12+Number(s.slice(5,7))
  const cents=n=>n==null?null:Math.round(n*100)
  const dollars=n=>n==null?'—':money(n/100)
  function paidOrder(t){
    const a=local(t),friends=(t.remaining||t.seats.length)-1
    const received=cents(a.reimbursed)??(friends?null:0)
    const spend=a.cost==null||received==null?null:cents(a.cost)-received
    const owed=!friends?0:a.friend==null||received==null?null:Math.max(0,cents(a.friend)-received)
    return {...a,retail:cents(a.retail),alternative:cents(a.alternative),spend,owed,friends}
  }
  function savings(){
    if(!storageOK)return '<section><h2>A-List value</h2><small>Local costs unavailable. Open this device with its original pairing code.</small></section>'
    const start=costs.monthlyStart||today().slice(0,7),end=costs.monthlyEnd||today().slice(0,7)
    const months=monthIndex(end)-monthIndex(start)+1
    const records=cfg().tickets.filter(t=>t.time.slice(0,7)>=start&&t.time.slice(0,7)<=end&&Date.parse(t.time)<=Date.now())
    const unconfirmed=records.filter(t=>t.status==='booked').length
    const visits=records.filter(t=>t.status==='attended').map(paidOrder)
    const unknown=visits.filter(r=>r.alist==null).length
    const used=visits.filter(r=>r.alist===true)
    const charges=costs.monthly==null?null:cents(costs.monthly)*months
    const sum=k=>!used.length||unknown||used.some(r=>r[k]==null)?null:used.reduce((n,r)=>n+r[k],0)
    const spend=sum('spend'),owed=sum('owed')
    const perVisit=!used.length||charges==null||unknown?null:charges/used.length
    function estimate(key,label){
      const base=sum(key)
      const net=base==null||charges==null||spend==null?null:base-spend-charges
      return score(label,net==null?'—':(net<0?'−':'')+dollars(Math.abs(net)))
    }
    return `<section class="xp"><div class="xp-row"><h2>A-List value</h2><button id="xp-fees" class="xp-flat">Edit cost</button></div>
      <small>${clean(start)} to ${clean(end)} · ${used.length} confirmed A-List visits</small>
      ${unconfirmed?`<p class="warn">${unconfirmed} past reservations awaiting attendance. Excluded until marked attended.</p>`:''}
      ${unknown?`<p class="warn">${unknown} attended with A-List use unknown on this device. Edit under History to complete totals.</p>`:''}
      ${split(estimate('retail','Saved vs same seat'),estimate('alternative','Saved vs alternative'))}
      ${split(score('Dues per visit',dollars(perVisit)),score('Friend tickets',sum('friends')??'—'))}
      <p>Same seats ${dollars(sum('retail'))} · Alternatives ${dollars(sum('alternative'))}</p>
      <p>${dollars(charges)} dues · ${dollars(spend)} net ticket costs · ${dollars(owed)} still owed</p>
      ${costs.monthly==null?'<p>Set your membership cost to calculate savings.</p>':''}
      <details class="xp-details"><summary>How we count</summary>
        <p>Only logged, attended A-List movies count. We exclude future, unconfirmed, cancelled and nonmember visits. Each extra seat counts as a friend ticket.</p>
        <p>We subtract ${months} calendar month${months===1?'':'s'} of dues at one rate plus order costs less repayments from the comparison prices for your seat alone. Dues per visit divide total dues by confirmed A-List visits.</p>
        <p>A dash means incomplete data or no visits. Enter $0 for free tickets or unpaid repayments. Amounts stay encrypted on this device and are erased when you forget it.</p>
      </details></section>`
  }
  function setFees(){
    const month=`max="${today().slice(0,7)}"`
    edit('Membership cost',amount('xp-monthly','Monthly fee including tax',costs.monthly)+input('xp-start','First month to count',costs.monthlyStart||today().slice(0,7),'month',month+' required')+input('xp-stop','Last month (optional)',costs.monthlyEnd,'month',month)+
      '<small>Leave the last month empty to include the current month. Saves only on this device.</small>',async()=>{
      const start=$('xp-start').value,end=$('xp-stop').value
      if([start,end||start].some(s=>!/^\d{4}-(0[1-9]|1[0-2])$/.test(s)||s>today().slice(0,7))||(end&&end<start))return 'Check the month range through this month.'
      await storeCosts({monthly:$('xp-monthly').value===''?null:+$('xp-monthly').value,monthlyStart:start,monthlyEnd:end})
    })
  }

  function calendar(t){
    const date=d=>new Date(d).toISOString().replace(/[-:]/g,'').slice(0,15)+'Z'
    const safe=s=>String(s).replace(/[\r\n]+/g,' ').replace(/[\\,;]/g,'\\$&')
    const text=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Showtime//Tickets//EN','BEGIN:VEVENT',
      `UID:${crypto.randomUUID()}@showtime.local`,`DTSTAMP:${date(Date.now())}`,`DTSTART:${date(t.time)}`,
      `SUMMARY:${safe(t.title)}`,`LOCATION:${safe(t.venue||home)}`,`DESCRIPTION:Seats ${safe(seatText(t))}`]
    if(t.remind!==false&&cfg().remind>0)text.push('BEGIN:VALARM',`TRIGGER:-PT${cfg().remind}M`,'ACTION:DISPLAY','DESCRIPTION:Movie reminder','END:VALARM')
    text.push('END:VEVENT','END:VCALENDAR','')
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([text.join('\r\n')],{type:'text/calendar;charset=utf-8'}))
    a.download='Showtime-'+t.time.slice(0,10)+'.ics'
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  }
  function ticketCard(t,i){
    const {spend,owed,alist}=paidOrder(t),past=t.status==='booked'&&Date.parse(t.time)<=Date.now()
    const buttons=`<button data-xedit="${i}">Edit</button>${t.status==='booked'?`<button data-xcal="${i}">Calendar</button>`:''}<button class="xp-danger" data-xdel="${i}">Remove</button>`
    return `<section class="xp"><div class="kicker">${clean(states[t.status])} · ${when(t.time)}</div>
      <h2>${clean(t.title)}</h2><small>${clean(t.venue||home)} · ${clean(seatText(t))}</small>
      ${past?'<small class="warn">Confirm attendance in Edit</small>':''}
      ${t.status==='attended'&&alist==null?'<small>A-List use unknown</small>':''}
      ${spend!=null||owed>0?`<small>${dollars(spend)} net${owed>0?` · ${dollars(owed)} still owed`:''}</small>`:''}
      ${t.status==='booked'&&!past?mode(t.title):''}
      <div class="xp-buttons">${buttons}</div></section>`
  }
  function unavailable(){
    if(cfg())return false
    panel(hero('Showtime','Waiting for sync','Refresh when the updated monitor has checked in.'))
    return true
  }
  let ticketPage='next'
  function mailPanel(){
    const m=view.mail
    if(!Array.isArray(m?.rows))return ''
    const on=cfg().mailSync!==false
    const stamp=m.last?new Date(m.last*1000).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'No automatic check yet'
    const section=(rows,label)=>rows.length?'<details><summary>'+clean(label)+' · '+rows.length+'</summary>'+rows.map(([t,title,v,seats,state,al])=>'<article><h3>'+clean(title)+'</h3><small>'+clean(when(t))+' · '+t.slice(0,4)+'</small><small>'+clean(v)+'</small><strong>'+clean(seats)+'</strong><small>'+clean(state)+(al?' · A-List savings':'')+'</small></article>').join('')+'</details>':''
    return '<section class="xp" id="xp-mail"><div class="kicker">AMC receipts · '+m.rows.length+' orders</div><h2>'+clean(on?m.state:'Import paused')+'</h2><small>'+clean(stamp)+'</small>'+check('xp-mail-on','Import new receipts',on)+'<small>Pausing leaves Gmail forwarding on. Orders do not confirm attendance. Refund counts update automatically. Check AMC for missing seat numbers. Orders under review show original seats.</small>'+(m.unmatched?'<p>'+m.unmatched+' messages need review in the ticket inbox.</p>':'')+section(m.rows.filter(x=>x[4].startsWith('Review')),'Review')+'<details><summary>Order history</summary>'+[...new Set(m.rows.map(x=>x[0].slice(0,4)))].map(y=>section(m.rows.filter(x=>x[0].startsWith(y)),y)).join('')+'</details></section>'
  }
  function tickets(){
    if(unavailable())return
    const c=cfg(),list=c.tickets.map((t,i)=>({t,i})).sort((a,b)=>Date.parse(a.t.time)-Date.parse(b.t.time))
    const upcoming=({t})=>t.status==='booked'&&Date.parse(t.time)>Date.now()
    const active=list.filter(upcoming),past=list.filter(x=>!upcoming(x)).reverse()
    const cards=ticketPage==='next'?active:past
    const head=hero('Ticket wallet','My tickets',active.length?`Next up · ${when(active[0].t.time)}`:'Log your seats to watch for upgrades.')
    panel(head+mailPanel()+`<button class="green xp-wide" id="xp-add">+ Log ticket</button>
      <div class="segment"><button id="xp-next" class="${ticketPage==='next'?'selected':''}">Upcoming · ${active.length}</button><button id="xp-history" class="${ticketPage==='past'?'selected':''}">History · ${past.length}</button></div>`+
      (cards.map(({t,i})=>ticketCard(t,i)).join('')||`<p>No ${ticketPage==='next'?'upcoming':'past or cancelled'} tickets logged.</p>`)+savings()+`<p>Only logged tickets appear here. Change or cancel reservations through AMC.</p>`)
    if($('xp-mail-on'))$('xp-mail-on').onchange=e=>{p.plus.mailSync=e.target.checked;changed();tickets()}
    el('xp-add',()=>ticketForm());el('xp-fees',setFees)
    el('xp-next',()=>{ticketPage='next';tickets()});el('xp-history',()=>{ticketPage='past';tickets()})
    each('xedit',(b,i)=>b.onclick=()=>ticketForm(cfg().tickets[i],+i))
    each('xcal',(b,i)=>b.onclick=()=>calendar(cfg().tickets[i]))
    each('xdel',(b,i)=>b.onclick=async()=>{
      if(!confirm('Remove this ticket from Showtime and erase its device costs now? The AMC reservation stays in place.'))return
      const c=cfg(),t=c.tickets[i]
      if(storageOK&&costs.rows?.[costKey(t)]){
        const rows={...costs.rows};delete rows[costKey(t)]
        try{await storeCosts({rows})}catch{note('Could not remove device costs.');return}
      }
      c.tickets.splice(+i,1);changed();tickets()
    })
    bind()
  }


  function seatMap(points,recommended){
    const seats=(Array.isArray(points)?points:[]).filter(s=>Array.isArray(s)&&/^[A-Z]\d{1,3}$/.test(s[0])&&Number.isFinite(s[1]))
    if(!seats.length)return '<small>Map unavailable for this scan.</small>'
    const rows=[...new Set([...'DEFGHJKLM',...seats.map(s=>s[0][0])])].sort()
    const dots=seats.map(([id,d])=>{
      const x=158-Math.max(-23,Math.min(d,23))*5.6,y=51+rows.indexOf(id[0])*20
      return `<circle cx="${x}" cy="${y}" r="2.5" class="${recommended.includes(id)?'xp-choice':'xp-spot'}"><title>${id}</title></circle>`
    }).join('')
    const summary=seats.filter(s=>recommended.includes(s[0]))
    const offset=summary.reduce((n,s)=>n+s[1],0)/summary.length
    const facing=!summary.length?'':Math.abs(offset)<=.5?'Centered':offset>0?'Look right':'Look left'
    const axis=rows.map((r,i)=>`<path class="xp-axis" d="M24 ${51+i*20}H291"/><text x="5" y="${56+i*20}">${r}</text>`).join('')
    return `<svg class="xp-map" viewBox="0 0 310 ${45+rows.length*20}" role="img" aria-label="Screen at top. Suggested seat positions in rows D through M.">
      <path d="M25 27 Q158 7 291 27"/><text x="158" y="35" text-anchor="middle">Screen</text>
      <path d="M158 40 V${43+rows.length*20}" stroke-dasharray="3 4"/>${axis}${dots}</svg>
      <small><b>${clean(recommended.join(' + '))}</b> · ${facing}</small><small>Rows D–M · suggested seats only</small>`
  }
  function preview(title,time,duos,solos,day,extra,points,url){
    if(!cfg())return ''
    const selected=seatsIn((filter!==2&&duos[0])||solos[0]||duos[0])
    const held=cfg().tickets.find(t=>t.title===title&&Date.parse(time)===Date.parse(t.time)&&t.status==='booked')
    const paused=filmOption(cfg().snooze,title)>now(),skip=cfg().skip.includes(time)
    const obj=clean(JSON.stringify({title,time,seats:selected,day,url}))
    return `<details class="xp-preview" data-xshow="${obj}"><summary>Seats & actions</summary>
      ${seatMap(points,selected)}
      ${url?link(url,'Book at AMC'):''}
      ${held?`<small>Already logged · ${clean(seatText(held))}</small>`:''}
      <div class="xp-buttons">
        <button data-act="add">${held?'Edit ticket':'Log ticket'}</button><button data-act="copy">Copy</button>
        <button data-act="invite">Invite</button><button data-act="cal">Calendar</button>
        <button data-act="snooze">${paused?'Resume film':'Mute film 1h'}</button>
        <button data-act="skip">${skip?'Restore time':'Pass time'}</button>
      </div><small role="status" class="xp-result"></small>${mode(title)}
    </details>`
  }
  async function share(t,invite,output){
    const url=safeLink(t.url)||'https://www.amctheatres.com/movie-theatres/new-york-city/amc-lincoln-square-13/showtimes?date='+encodeURIComponent(t.day||t.time.slice(0,10))
    const detail=`${t.title} · ${when(t.time)} · ${seatText(t,' + ')} · ${home}`
    const text=invite?`${t.title} at Lincoln Square IMAX ${when(t.time)}. In?`:detail
    try{
      if(invite&&navigator.share){await navigator.share({text,url});return}
      await navigator.clipboard.writeText(text+'\n'+url)
      output.textContent=invite?'Invite copied.':'Show details copied.'
    }catch(e){if(e.name!=='AbortError')output.textContent=text+' '+url}
  }
  function bind(){
    each('xmode',(b,title)=>b.onchange=()=>{
      setFilm('modes',title,b.value==='inherit'?null:b.value)
      each('xmode',(x,name)=>{if(filmMatch(title,name))x.value=b.value})
      changed()
    })
    each('xwake',(b,title)=>b.onclick=()=>{setFilm('snooze',title,null);render();changed()})
    each('xshow',(card,json)=>{
      const t=JSON.parse(json),out=card.querySelector('.xp-result')
      card.querySelectorAll('[data-act]').forEach(b=>b.onclick=()=>{
        const act=b.dataset.act,c=cfg()
        if(act==='cal')return calendar(t)
        if(act==='invite'||act==='copy')return share(t,act==='invite',out)
        if(pending){out.textContent='Waiting for sync.';return}
        if(act==='add'){
          const i=c.tickets.findIndex(x=>x.title===t.title&&Date.parse(x.time)===Date.parse(t.time)&&x.status!=='cancelled')
          return i<0?ticketForm(t):ticketForm(c.tickets[i],i)
        }
        if(act==='snooze'){
          const pause=!(filmOption(c.snooze,t.title)>now())
          setFilm('snooze',t.title,pause?now()+3600:null)
          each('xshow',(x,v)=>{if(filmMatch(JSON.parse(v).title,t.title))x.querySelector('[data-act="snooze"]').textContent=pause?'Resume film':'Mute film 1h'})
          out.textContent=pause?'Save to mute this movie for one hour.':'Save to resume alerts.'
        }else if(act==='skip'){
          const skipped=c.skip.includes(t.time)
          c.skip=c.skip.filter(s=>Date.parse(s)>Date.now()&&s!==t.time)
          if(!skipped){if(c.skip.length>=240){out.textContent='Restore another time first.';return}c.skip.push(t.time)}
          b.textContent=skipped?'Pass time':'Restore time'
          out.textContent=skipped?'Save to resume alerts.':'Save to skip alerts at this time.'
        }
        changed()
      })
    })
  }


  const channels={showtime:'IMAX seats',cinema:'More theaters',streaming:'Streaming',travel:'Travel',dining:'Dining',events:'NYC events',shopping:'Shopping',fantasy:'Fantasy',systems:'Automations',research:'Research'}
  const venues={'lincoln-dolby':'Lincoln Square · Dolby','empire-dolby':'Empire 25 · Dolby','premium':'Other premium screens','filmforum':'Film Forum','anthology':'Anthology Film Archives'}
  function bars(title,labels,values){
    if(!values?.length||!values.some(Number))return ''
    const top=Math.max(...values)
    const rows=labels.map((label,i)=>`<div class="xp-bar"><small>${clean(label)}</small><progress aria-label="${clean(label)}" max="${top}" value="${number(values[i])}"></progress><b>${number(values[i])}</b></div>`).join('')
    return `<div class="xp-chart"><h3>${clean(title)}</h3>${rows}</div>`
  }
  function analytics(){
    const h=snapshot().history
    if(!h?.scans)return '<section><h2>Waiting for history</h2><small>Opening patterns appear after the monitor logs scans.</small></section>'
    const day=h.since?new Date(h.since*1000).toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:zone}):''
    const peak=h.byHour?.length===24&&h.byHour.some(Number)?clock(h.byHour.indexOf(Math.max(...h.byHour))):'—'
    const observed=n=>n==null?'—':`${Math.round(n*10)/10}m`
    const hours=Array.from({length:8},(_,i)=>(h.byHour||[]).slice(3*i,3*i+3).reduce((a,b)=>a+b,0))
    return `<section class="xp"><div class="kicker">Lincoln Square · IMAX</div><h2>When seats open</h2>
      <small>${number(h.scans)} scans${day?' since '+day:''} · New York time</small>
      ${split(score('Openings',number(h.openings)),score('Pairs',number(h.pairs)))}
      ${split(score('Excellent',number(h.excellent)),score('Busiest hour',peak))}
      ${h.peakWindow?`<p>Peak window · ${clean(h.peakWindow)}</p>`:''}
      ${bars('Time before the show',['Under 2h','2–6h','6–24h','1–3 days','3+ days'],h.byLead)}
      ${bars('First seen · 3-hour windows',Array.from({length:8},(_,i)=>clock(i*180)),hours)}
      ${bars('Weekday',['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],h.byDay)}
      <small>Observed openings can include new inventory as well as cancellations. Past patterns cannot guarantee availability.</small></section>
      <section class="xp"><h2>How quickly they go</h2>
      ${split(score('Seat median',observed(h.medianMinutes)),score('Center pair median',observed(h.pairMedianMinutes)))}
      <p>${number(h.closed)} closed seats · ${number(h.pairClosed)} closed center pairs · ${number(h.censored)} incomplete observations</p>
      ${bars('Observed seat duration',['Under 5m','5–15m','15–60m','60m+'],h.durations)}
      <small>Times are lower bounds from scans. Zero means seen on one scan only.</small></section>
      <section class="xp"><h2>Worth waiting?</h2><p>${h.upgradeShows?`${number(h.improvedShows)} of ${number(h.upgradeShows)} tracked shows later had a higher seat grade.`:'Waiting for completed shows with follow-up scans.'}</p>
      ${bars('Seat quality',['Poor','Marginal','Decent','Good','Great','Excellent'],h.grades)}
      ${bars('Together',['1 seat','2 seats','3 seats','4+ seats'],h.groups)}
      ${bars('Since earliest observed screening',['Day 0','Days 1–3','Days 4–7','Day 8+'],h.runDays)}
      </section>`
  }
  let discoverPage=0,source=''
  function discover(){
    if(unavailable())return
    const data=snapshot(), c=cfg(), items=data.items||[]
    const nav=`<div class="segment">${['Inbox','Theaters','Patterns'].map((text,i)=>`<button class="${discoverPage===i?'selected':''}" data-xdiscover="${i}">${text}</button>`).join('')}</div>`
    const head=hero('Beyond the screen','Discover','See recent finds, choose theaters and explore openings.')
    const enabled=Object.fromEntries(Object.entries(channels).filter(([id])=>items.some(s=>s.channel===id)))
    if(!Object.hasOwn(enabled,source))source=''
    const recent=items.filter(item=>!source||item.channel===source)
    const inbox=()=>`${items.length?pick('xp-source','Filter inbox',{'':'All channels',...enabled},source):''}
      ${recent.map(item=>`<section class="xp"><div class="kicker">${clean(channels[item.channel]||item.channel)}${item.priority>=3?' · Priority':''}</div><h2>${clean(item.title)}</h2><p class="xp-body">${clean(item.body||'')}</p>${link(item.url,'Open listing')}</section>`).join('')||'<section><h2>No recent finds</h2><p>Choose your alerts and add watches to follow new listings.</p></section>'}
      <section class="xp"><h2>Source status</h2>${Object.entries(data.health||{}).map(([k,v])=>`<div class="line"><b>${clean(channels[k]||k)}</b><small>${clean(v)}</small></div>`).join('')||'<small>Waiting for the first source report.</small>'}</section>`
    const theater=()=>`<section class="xp"><div class="kicker">Primary</div><h2>Lincoln Square IMAX</h2><small>Booking Assistant only recommends this screen.</small></section>
      <section class="xp"><h2>Additional screens</h2><p>Alerts only. For other premium screens, pick a specific seat alert mode under Movies.</p>
      ${Object.entries(venues).map(([k,v])=>check('xp-venue-'+k,v,c.venues.includes(k))).join('')}</section>`
    panel(head+nav+[inbox,theater,analytics][discoverPage]())
    each('xdiscover',(b,i)=>b.onclick=()=>{discoverPage=+i;discover()})
    if($('xp-source'))$('xp-source').onchange=e=>{source=e.target.value;discover()}
    for(const id of Object.keys(venues)){
      const field=$('xp-venue-'+id)
      if(field)field.onchange=()=>{
        const c=cfg()
        c.venues=c.venues.filter(x=>x!==id)
        if(field.checked)c.venues.push(id)
        changed()
      }
    }
  }


  const levels={0:'In app only',1:'Daily digest',2:'Normal alert',3:'High priority',4:'Use source priority'}
  function delivery(id){
    const c=cfg(), d=c.delivery?.[id]||{}
    const quiet=d.quiet||(id==='showtime'?[0,0]:c.quiet||[1320,480])
    const times=split(input('xp-from','Quiet from',inputTime(quiet[0]),'time','required'),input('xp-to','Quiet until',inputTime(quiet[1]),'time','required'))
    edit(channels[id],check('xp-enabled','Subscribe',c.channels?.[id]!==false)+pick('xp-level','Delivery',levels,d.level??4)+
      check('xp-inherit',id==='showtime'?'Allow alerts all day':'Use global quiet hours',!d.quiet)+
      `<div id="xp-custom" ${d.quiet?'':'hidden'}>${times}<small>Equal times turn quiet hours off.</small></div>
      <p>Time-sensitive decisions can still come through during quiet hours.</p>`,()=>{
      c.channels={...c.channels,[id]:$('xp-enabled').checked}
      c.delivery={...c.delivery,[id]:{level:+$('xp-level').value,quiet:$('xp-inherit').checked?null:[valueTime($('xp-from').value),valueTime($('xp-to').value)]}}
    })
    if($('xp-inherit'))$('xp-inherit').onchange=e=>$('xp-custom').hidden=e.target.checked
  }
  const presets=[
    {title:'Anker MagGo 360 Qi2 15W with adapter',max:37.99,condition:'new'},
    {title:'Ninja BN601',max:70,condition:'new'},
    {title:'Made In 3-quart saucier 1153091',max:150,condition:'new',seller:'Williams Sonoma'}
  ]

  const providers={resy:'Resy',opentable:'OpenTable'}
  function providerLink(provider,url){
    if(!Object.hasOwn(providers,provider))return ''
    const root=provider+'.com',href=safeLink(url||'https://'+(provider==='resy'?'':'www.')+root+'/')
    return href&&[root,'www.'+root].includes(new URL(href).host)?href:''
  }
  function diningFields(w){
    return `<div id="xp-dining">
      ${pick('xp-provider','Dining watch',{'':'Dining deals',...providers},w.provider||'')}
      <div id="xp-reservation">
        ${split(input('xp-party','Party size',w.party??2,'number','required min="1" max="20" step="1"'),input('xp-dine-date','Date · ET',w.date||today(),'date','required'))}
        ${split(input('xp-dine-start','From · ET',inputTime(w.from??1080),'time','required'),input('xp-dine-end','Until · ET',inputTime(w.until??1200),'time','required'))}
        <p>Save a plan here, then open the provider to set its alert. Showtime cannot enroll or book on your behalf.</p>
      </div></div>`
  }
  function diningPlan(w,i){
    if(!w.provider)return ''
    const label=providers[w.provider],url=providerLink(w.provider,w.url)
    if(!label||!url)return '<p>Check the provider and listing URL.</p>'
    const tap=w.provider==='resy'?'Notify':'Notify Me'
    const expired=w.date<today()
    return `<p>${label} · Party of ${number(w.party)} · ${dateText(w.date)}<br>${clock(w.from)}–${clock(w.until)} ET</p>
      <small>${expired?'Past date. Edit for a new plan.':w.enrolled?'Marked enrolled by you. Manage or cancel in '+label+'.':`Open ${label}, find the restaurant and choose this date, time and party. Tap ${tap} if available. Return here and mark enrolled.`}</small>
      <small>Showtime only records your plan. Enrollment and booking stay with ${label}.</small>
      ${expired?'':`<div class="xp-buttons">${link(url,label)}<button data-xenroll="${i}">${w.enrolled?'Clear mark':'Mark enrolled'}</button><button data-xinvite="${i}">Copy invite</button></div><small id="xp-invite-${i}" role="status"></small>`}`
  }
  function bindDining(){
    each('xenroll',(b,i)=>b.onclick=()=>{
      const watch=cfg().watches[i]
      watch.enrolled=!watch.enrolled
      changed();preferences()
    })
    each('xinvite',(b,i)=>b.onclick=async()=>{
      const w=cfg().watches[i],out=$('xp-invite-'+i)
      const text=`${w.title} on ${dateText(w.date)}, ${clock(w.from)}–${clock(w.until)} ET? Trying for ${w.party}.`
      try{await navigator.clipboard.writeText(text);out.textContent='Invite copied.'}
      catch{out.textContent=text}
    })
  }

  function watchForm(i=-1,preset={}){
    const c=cfg(),w=c.watches[i]||preset
    if(i<0&&c.watches.length>=20){note('You can track up to 20 watches.');return}
    const fields=pick('xp-kind','Channel',{shopping:'Shopping',travel:'Travel',dining:'Dining',events:'NYC events',streaming:'Streaming',cinema:'Cinema',fantasy:'Fantasy',systems:'Automations',research:'Research'},w.channel||'shopping')+
      input('xp-name','Title or search terms',w.title,'text','required maxlength="80"')+
      input('xp-url','Listing URL (optional)',w.url,'url','maxlength="400" placeholder="https://"')+
      '<small>Public listings only. Never use a private confirmation link. Alerts need a connected source.</small>'+
      diningFields(w)+
      `<div id="xp-prices">${split(amount('xp-max','Maximum $',w.max),amount('xp-price','Original $',w.price))}</div>`+
      `<div id="xp-shop">${split(input('xp-seller','Seller',w.seller,'text','maxlength="80"'),input('xp-condition','Condition',w.condition,'text','maxlength="80"'))}
        ${amount('xp-cashback','Cash back %',w.cashback,100)}<small id="xp-net"></small></div>`+
      `<div id="xp-travel">${input('xp-policy','Room & cancellation terms',w.policy,'text','maxlength="80"')}
        ${check('xp-review','Compare flight trade-offs',w.review===true)}
        <small>When verified quotes are available, compare price, travel time and stops using fixed rules. No tokens or bookings.</small></div>`
    edit(i<0?'New watch':'Edit watch',fields,()=>{
      const title=$('xp-name').value.trim(),url=$('xp-url').value.trim(),channel=$('xp-kind').value
      if(!title)return 'Enter a title.'
      if(url&&(!safeLink(url)||url.includes('\\')))return 'Use an HTTPS listing URL without a username or password.'
      const data={channel,title,url}

      if(channel==='dining'&&$('xp-provider').value){
        const provider=$('xp-provider').value,date=$('xp-dine-date').value
        const party=+$('xp-party').value,from=valueTime($('xp-dine-start').value),until=valueTime($('xp-dine-end').value)
        if(!providerLink(provider,url))return `Use a public ${providers[provider]} link or leave it blank.`
        if(date<today()||until<=from)return 'Choose today or later with a start before the end time.'
        if(!eastern(date+'T'+inputTime(from))||!eastern(date+'T'+inputTime(until)))return 'Choose valid New York times.'
        Object.assign(data,{provider,date,party,from,until})
        data.enrolled=w.enrolled===true&&Object.keys(data).every(k=>data[k]===w[k])
      }

      if(!data.provider)for(const k of ['max','price'])if($('xp-'+k).value!=='')data[k]=+$('xp-'+k).value
      if(channel==='shopping'){
        for(const k of ['seller','condition'])data[k]=$('xp-'+k).value.trim()
        if($('xp-cashback').value!=='')data.cashback=+$('xp-cashback').value
      }
      if(channel==='travel'){
        data.policy=$('xp-policy').value.trim()
        data.review=$('xp-review').checked
      }
      if(i<0)c.watches=[...c.watches,data]
      else c.watches[i]=data
    })
    if(!$('xp-kind'))return
    function update(){
      const shop=$('xp-kind').value==='shopping',dining=$('xp-kind').value==='dining'
      const reservation=dining&&!!$('xp-provider').value
      $('xp-dining').hidden=!dining
      $('xp-reservation').hidden=!reservation
      $('xp-prices').hidden=reservation
      $('xp-prices').querySelectorAll('input').forEach(field=>field.disabled=reservation)
      $('xp-reservation').querySelectorAll('input').forEach(field=>field.disabled=!reservation)
      $('xp-name').previousElementSibling.textContent=reservation?'Restaurant':'Title or search terms'
      $('xp-shop').hidden=!shop
      $('xp-shop').querySelectorAll('input').forEach(field=>field.disabled=!shop)
      $('xp-travel').hidden=$('xp-kind').value!=='travel'
      const cost=$('xp-price').value
      $('xp-net').textContent=cost!==''?`Estimated net · ${money(cost*(1-$('xp-cashback').value/100))}`:''
    }
    for(const id of ['xp-kind','xp-price','xp-cashback','xp-provider'])$(id).oninput=update
    update()
  }
  let prefPage=0
  function preferences(){
    if(unavailable())return
    const c=cfg(), quiet=c.quiet||[1320,480]
    const head=hero('Notifications','Alerts','Delivery, price limits and watches · New York time')
    const nav=`<div class="segment">${['Channels','Watches','Rules'].map((v,i)=>`<button class="${i===prefPage?'selected':''}" data-xpref="${i}">${v}</button>`).join('')}</div>`
    function channelList(){
      return `<section class="xp"><h2>Daily digest</h2>
      ${input('xp-digest','Deliver at',inputTime(c.digest??480),'time','required')}
      ${split(input('xp-start','Quiet from',inputTime(quiet[0]),'time','required'),input('xp-end','Quiet until',inputTime(quiet[1]),'time','required'))}
      <small>Use the same time for both to disable quiet hours. IMAX seats default to all day. Digest counts reflect current matches.</small></section>
      <section class="xp"><h2>Subscriptions</h2>
      ${Object.entries(channels).map(([id,title])=>{
        const d=c.delivery?.[id],enabled=c.channels?.[id]!==false
        return `<button class="xp-channel" data-xchannel="${id}"><span>${title}<small>${enabled?levels[d?.level??4]+(d?.quiet?' · custom hours':''):'Off'}</small></span><span aria-hidden="true">›</span></button>`
      }).join('')}</section>`
    }
    function watches(){
      return `<button class="xp-wide green" id="xp-new">+ New watch</button>
      ${c.watches.map((w,i)=>`<section class="xp"><div class="kicker">${clean(channels[w.channel])}</div><h2>${clean(w.title)}</h2>
        ${diningPlan(w,i)}<small>${[w.max!=null?'Up to '+money(w.max):'',w.price!=null?'Original '+money(w.price):'',w.condition,w.seller,w.policy,w.channel==='travel'&&w.review?'Flight comparison on':'',w.cashback?w.cashback+'% back':''].filter(Boolean).map(clean).join(' · ')}</small>
        <div class="xp-buttons">${w.provider?'':link(w.url,'Listing')}<button data-xwatch="${i}">Edit</button><button data-xremove="${i}" class="xp-danger">Remove</button></div></section>`).join('')||'<section><h2>Nothing tracked yet</h2><p>Add a watch to follow a product, a fare or a listing. Check Discover for source status.</p></section>'}
        <details class="xp"><summary>Shopping presets</summary>
          <small>Pick a starting point to edit before saving.</small>
          ${presets.map((w,i)=>`<button class="xp-channel" data-xpreset="${i}"><span>${clean(w.title)}<small>${money(w.max)} · New${w.seller?' · '+clean(w.seller):''}</small></span><span aria-hidden="true">+</span></button>`).join('')}</details>
        <p>Watches stay active until removed. See matched offers in Discover.</p>`
    }
    function rules(){
      return `<section class="xp"><h2>Price limits</h2><p>Use $0 for free events only.</p>
        ${split(amount('xp-travel_max','Amtrak $',c.travel_max??80),amount('xp-dining_max','Dining $',c.dining_max??45))}
        ${split(amount('xp-event_max','NYC events $',c.event_max??30),input('xp-event_days','Days ahead',c.event_days??7,'number','inputmode="numeric" required min="1" max="30" step="1"'))}
        ${input('xp-event_search','Event keywords (comma-separated)',c.event_search,'text','maxlength="80"')}
        ${pick('xp-event_borough','Borough',{'':'All boroughs',Manhattan:'Manhattan',Brooklyn:'Brooklyn',Queens:'Queens',Bronx:'Bronx','Staten Island':'Staten Island'},c.event_borough||'')}</section>
        <section class="xp"><h2>My tickets</h2>
        ${pick('xp-lead','Remind before showtime',{0:'Off',30:'30 minutes',60:'1 hour',90:'90 minutes',120:'2 hours',180:'3 hours',240:'4 hours',360:'6 hours',720:'12 hours'},c.remind??120)}
        ${check('xp-member','A-List membership active',c.member!==false)}
        <p>Turning this off pauses the assistant. Turning it back on leaves the assistant paused until you enable it in Settings.</p></section>
        ${c.skip.length?`<section class="xp"><h2>Passed times</h2>${c.skip.map((s,i)=>`<div class="line"><small>${when(s)}</small><button data-xrestore="${i}">Restore</button></div>`).join('')}</section>`:''}`
    }
    panel(head+nav+[channelList,watches,rules][prefPage]())
    each('xpref',(b,i)=>b.onclick=()=>{prefPage=+i;preferences()})
    each('xchannel',(b,id)=>b.onclick=()=>delivery(id))
    each('xwatch',(b,i)=>b.onclick=()=>watchForm(+i))
    each('xremove',(b,i)=>b.onclick=()=>{if(confirm('Remove this watch?')){cfg().watches.splice(+i,1);preferences();changed()}})
    each('xrestore',(b,i)=>b.onclick=()=>{cfg().skip.splice(+i,1);preferences();changed()})
    each('xpreset',(b,i)=>b.onclick=()=>watchForm(-1,presets[i]))
    bindDining()
    el('xp-new',()=>watchForm())
    for(const id of ['digest','start','end','travel_max','dining_max','event_max','event_days','event_search','event_borough','lead','member']){
      const field=$('xp-'+id)
      if(!field)continue
      if(field.type==='number')field.required=true
      field.onchange=()=>{
        const c=cfg()
        if(!field.checkValidity()){field.reportValidity();field.value=field.defaultValue;return}
        if(id==='member'){
          c.member=field.checked
          if(!c.member)p.app.auto=false
        }else if(id==='lead')c.remind=+field.value
        else if(id==='digest')c.digest=valueTime(field.value)
        else if(id==='start'||id==='end')c.quiet=[valueTime($('xp-start').value),valueTime($('xp-end').value)]
        else c[id]=field.type==='number'?+field.value:field.value.trim()
        changed()
      }
    }
  }
  return {tickets,discover,preferences,mode,preview,bind,editing,unlock,forget}

})()
