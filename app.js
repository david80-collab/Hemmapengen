const root=document.querySelector('#app'),msg=document.querySelector('#msg');
// Använd endast den konfiguration som redan finns i produktionsappen.
const productionHome='https://david80-collab.github.io/Hemmapengen/';
if (new URL('./',location.href).href!==productionHome ||
    typeof PROJECT_URL!=='string' || !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(PROJECT_URL) ||
    PROJECT_URL.includes('uwimvhvtzxdrdnrbritp') ||
    typeof PUBLIC_KEY!=='string' || !/^(sb_publishable_|eyJ)/.test(PUBLIC_KEY)){
  msg.textContent='Hemmapengen 4.0.5 · ⚠ config.js';
  throw Error('Invalid production configuration');
}
const db=supabase.createClient(PROJECT_URL,PUBLIC_KEY);let page='Hem',data,channel,uid,loading=false,again=false,timer,editing=false,filter='',recovering=false;
const el=(tag,text,p=root,cls='')=>{const x=document.createElement(tag);if(text!=null)x.textContent=text;if(cls)x.className=cls;p.append(x);return x};
const check=r=>{if(r.error)throw Object.assign(Error(r.error.message),{code:r.error.code});return r.data};
const error = e => {
  const translations = {
    'Invalid login credentials': tr('Fel e-postadress eller lösenord.'),
    'Email not confirmed': tr('Bekräfta din e-postadress först.'),
    'User already registered': tr('Kontot finns redan.'),
    'Failed to fetch': tr('Anslutningen bröts. Försök igen.'),
  };
  const fallback = tr('Åtgärden kunde inte genomföras. Försök igen.');
  msg.textContent = translations[e.message] || (Object.hasOwn(hpWords,e.message) ? tr(e.message) : fallback);
};
const btn=(p,t,fn,cls='')=>{let b=el('button',t,p,cls);b.onclick=async()=>{b.disabled=true;msg.textContent='';try{await fn()}catch(e){error(e)}finally{b.disabled=false}};return b};
const section=(t,p=root)=>{let s=el('section',null,p);el('h2',t,s);return s};
const field=(p,t,type='text',v='')=>{let l=el('label',t,p),x=el('input',null,l);x.type=type;if(type==='text')x.dir='auto';x.value=v??'';if(type==='number'){x.inputMode='numeric';x.step='1';x.min='0'}return x};
const select=(p,t,opts,v)=>{let l=el('label',t,p),s=el('select',null,l);for(let [k,n] of opts){let o=el('option',n,s);o.value=k}if(v!=null)s.value=v;return s};
const num=(x,min=1)=>{let n=Number(x.value);if(!x.value.trim()||!Number.isSafeInteger(n)||n<min||n>2147483647)throw Error('Ange ett giltigt heltal.');return n};
const day=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Stockholm',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const money=n=>`${Number(n).toLocaleString(hpLang)} ${unit()}`;const balance=id=>data.entries.filter(e=>e.child===id&&(e.status==='approved'||e.kind==='swish'&&e.status==='pending')).reduce((a,e)=>a+e.amount,0);const name=id=>data.people.find(p=>p.id===id)?.name||tr('Barn');
async function rpc(n,p={}){check(await db.rpc(n,p));editing=false;await refresh(true)}
function schedule(){clearTimeout(timer);timer=setTimeout(()=>refresh(),350)}
function subscribe(id) {
  if (uid === id) return;
  if (channel) db.removeChannel(channel);
  uid = id;
  channel = db.channel('hp4-' + id);
  for (const table of ['profiles', 'tasks', 'entries', 'rules', 'dispensations', 'families']) {
    channel.on('postgres_changes', { event: '*', schema: 'public', table }, schedule);
  }
  channel.subscribe(status => {
    document.querySelector('#connection').textContent = status === 'SUBSCRIBED' ? '● '+tr('Realtid') : '● '+tr('Automatisk synk');
    if (status === 'SUBSCRIBED') schedule();
  });
}

async function allRows(table) {
  const keys = table === 'dispensations' ? ['child', 'day'] : table === 'rules' ? ['child'] : ['id'];
  const rows = [];
  while (true) {
    let query = db.from(table).select('*');
    for (const key of keys) query = query.order(key, { ascending: true });
    const batch = check(await query.range(rows.length, rows.length + 499));
    if (!batch.length) return table === 'entries' ? rows.reverse() : rows;
    rows.push(...batch);
  }
}

let lastRendered = null;
let blockedState = null;
let forceAgain = false;
function busyWithInput() {
  const target = document.activeElement;
  return editing || (root.contains(target) && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName));
}

async function refresh(force = false) {
  if (recovering || switching) return;
  if (loading) {
    again = true;
    forceAgain ||= force;
    return;
  }
  loading = true;
  try {
    const session = check(await db.auth.getSession()).session;
    if (recovering || switching) return;
    if (!session) {
      if (data || uid || !root.children.length) resetView();
      return;
    }
    const user = session.user.id;
    if(uid && uid!==user)resetView();
    activeAlias=session.user.email;
    accountLanguage(session.user);subscribe(user);
    const account = check(await db.rpc('hp_account'));
    if(uid!==user||switching||recovering)return;
    if (account && account.state !== 'active') {
      if (blockedState !== account.state) blocked(account.state);
      return;
    }
    const me = check(await db.from('profiles').select('*').eq('id', user).maybeSingle());
    if (recovering || switching || uid !== user) return;
    if (!me) {
      data = null;
      lastRendered = null;
      if (!root.querySelector('input') || force) setup();
      return;
    }
    const [tasks, entries, people, rules, disps] = await Promise.all(
      ['tasks', 'entries', 'profiles', 'rules', 'dispensations'].map(allRows)
    );
    const [currency,cycles]=await Promise.all(['hp7_currency','hp405_cycles'].map(async fn=>check(await db.rpc(fn))));
    if(!Object.hasOwn(units,currency))throw Error('Åtgärden kunde inte genomföras. Försök igen.');
    if(me.id!==user||[...people,...tasks,...entries].some(row=>row.family!=null&&row.family!==me.family)) {
      resetView();
      throw Error('Logga in igen.');
    }
    const ready = me.adult ? false : check(await db.rpc('swish_ready', { u: me.id }));
    if (recovering || switching || uid !== user) return;
    const latestAccount = check(await db.rpc('hp_account'));
    if(uid!==user||switching||recovering)return;
    if (!latestAccount || latestAccount.state !== 'active') {
      blocked(latestAccount?.state || 'closed');
      return;
    }
    const roleChanged = !!data && (data.admin !== latestAccount.admin || data.currency!==currency);
    if(uid!==user||switching||recovering)return;
    data = { cycles, currency, me, tasks, entries, people, rules, disps, ready, admin: latestAccount.admin };
    blockedState = null;
    const serialized = day()+JSON.stringify(data);
    if (force || roleChanged || (serialized !== lastRendered && !busyWithInput())) {
      lastRendered = serialized;
      draw();
    }
    document.querySelector('#connection').textContent = navigator.onLine ? '● '+tr('Synkroniserad') : '● '+tr('Offline');
  } catch (e) {
    error(e);
  } finally {
    loading = false;
    if (again) {
      again = false;
      const nextForce = forceAgain;
      forceAgain = false;
      setTimeout(() => refresh(nextForce), 0);
    }
  }
}

function blocked(state) {
  blockedState = state;
  data = null;
  lastRendered = null;
  editing = false;
  document.querySelectorAll('dialog').forEach(dialog => dialog.close());
  root.replaceChildren();
  document.querySelector('#nav').replaceChildren();
  const panel = section(tr('Familjen är inte tillgänglig'));
  el('p', state === 'inactive'
    ? tr('Ditt konto är tillfälligt inaktiverat. Be en förälder att återaktivera det.')
    : tr('Ditt konto har avslutats.'), panel);
  btn(panel, tr('Logga ut'), logout, 'secondary');
}

function resetView() {
  accountLanguage(null);msg.textContent='';document.querySelector('#connection').textContent='';activeAlias=null; selectedChild=null; page='Hem'; filter=''; clearTimeout(timer);
  if (channel) db.removeChannel(channel);
  channel = null;
  uid = null;
  data = null;
  lastRendered = null;
  blockedState = null;
  editing = false;
  registrations.clear();
  document.querySelectorAll('dialog').forEach(dialog => dialog.close());
  login(nextLogin);
}
function setup(){root.replaceChildren();let s=section(tr('Skapa eller gå med i familj')),n=field(s,tr('Ditt namn')),c=field(s,tr('Familjekod (lämna tom för egen familj)'));btn(s,tr('Fortsätt'),()=>rpc('setup',{n:n.value.trim(),c:c.value.trim()}));btn(s,tr('Logga ut'),logout,'secondary')}
async function logout(){localStorage.removeItem(sessionKey);nextLogin=null;switching=false;check(await db.auth.signOut({scope:'local'}));resetView()}
const sessionKey='hp-child-sessions:'+PROJECT_URL;
let switching=false;
function sessionRows(){try{return JSON.parse(localStorage.getItem(sessionKey)||'{}')}catch{return {}}}
function saveSession(session,enable=false){if(!session?.user?.id)return;const rows=sessionRows(),id=session.user.id;if(enable||rows[id]){rows[id]={expires_at:session.expires_at,access_token:session.access_token,refresh_token:session.refresh_token};localStorage.setItem(sessionKey,JSON.stringify(rows))}}
function forgetSession(id){const rows=sessionRows();delete rows[id];localStorage.setItem(sessionKey,JSON.stringify(rows))}
// Äldre sparade sessioner har utgångstiden enbart i JWT.
// Tiden används bara för att avvisa gamla sessioner. Supabase validerar token.
function sessionExpiry(token){
  if(token.expires_at)return Number(token.expires_at);
  try{
    const part=token.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
    return Number(JSON.parse(atob(part)).exp);
  }catch{return 0}
}
async function switchHousehold(a){
 if(switching)return; switching=true;
 try{
  while(loading)await new Promise(r=>setTimeout(r,30));
  const current=check(await db.auth.getSession()).session;saveSession(current);
  resetView();
  let token=a?.id&&sessionRows()[a.id];if(token&&!(sessionExpiry(token)>Date.now()/1000)){forgetSession(a.id);token=null}
  if(token){
   try{const result=check(await db.auth.setSession(token));if(result.user?.id!==a.id)throw Error('Fel e-postadress eller lösenord.');saveSession(result.session);nextLogin=null;switching=false;await refresh(true);return}
   catch(e){forgetSession(a.id)}
  }
  nextLogin=a||null;accountLanguage(a);login(nextLogin);msg.textContent=a?tr('Logga in på detta konto för att fortsätta.'):'';
 }catch(e){switching=false;await refresh(true);throw e}
}
async function hpAlias(email,code){const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(email.trim().toLowerCase()+':'+code.trim().toLowerCase()));return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')+'@accounts.invalid'}
let selectedChild=null, activeAlias=null, nextLogin=null;
const savedKey='hp-saved-accounts:'+PROJECT_URL;
function savedAccounts(){try{return JSON.parse(localStorage.getItem(savedKey)||'[]')}catch{return []}}
function storeAccounts(rows){localStorage.setItem(savedKey,JSON.stringify(rows))}
function login(preselected=null){
  root.replaceChildren();
  document.querySelector('#nav').replaceChildren();
  let s=section(tr('Välkommen!'));
  languagePicker(s,()=>login(preselected));
  el('p',tr('Fyll i dina uppgifter och klicka på Skapa konto, eller välj Logga in om du redan har ett konto.'),s);
  let email=field(s,tr('E-post'),'email'),pw=field(s,tr('Lösenord'),'password');
  let code=field(s,tr('Kontokod (endast nya separata barnkonton)'));
  code.dir='ltr';
  let accounts=savedAccounts();
  if(accounts.length){
    let chooser=section(tr('Välj ditt konto'),s);
    accounts.forEach((account,i)=>{
      let row=el('article',null,chooser);
        btn(row,tr('Förälder')+' '+(i+1)+(account.label?' – '+account.label:''),()=>{email.value=account.email;
        code.value=account.code;
        pw.value='';
      pw.focus()});
      btn(row,tr('Ändra tilläggsnamn'),()=>{
        let label=prompt(tr('Tilläggsnamn (valfritt)'),account.label||'');
          if(label!==null){account.label=label.trim().slice(0,60);
          storeAccounts(accounts);
      login()}},'secondary');
      btn(row,tr('Glöm på denna enhet'),()=>{
          if(confirm(tr('Ta bort sparad inloggning från denna enhet?'))){forgetSession(account.id);
          storeAccounts(accounts.filter(x=>x!==account));
    login()}},'secondary')});
      btn(chooser,tr('+ Lägg till konto'),()=>{email.value='';
      code.value='';
      pw.value='';
    email.focus()},'secondary')}if(preselected){email.value=preselected.email;
    code.value=preselected.code;
  pw.focus()}let remember=field(s,tr('Kom ihåg barnkontot på denna enhet'),'checkbox');
  remember.checked=true;
  let keep=field(s,tr('Kom ihåg inloggningen på denna privata enhet (byt utan lösenord)'),'checkbox');
  keep.checked=false;
  btn(s,tr('Visa / dölj lösenord') ,()=>{pw.type=pw.type==='password'?'text':'password'},'secondary');
  const validate=()=>{
  if(!email.value.includes('@')||!pw.value)throw Error('Fyll i e-post och lösenord.')};
    btn(s,tr('Logga in'),async()=>{validate();
    nextLogin=null;
    const signed=check(await db.auth.signInWithPassword({email:code.value.trim()?await hpAlias(email.value,code.value):email.value.trim(),password:pw.value}));
    if(code.value.trim()&&remember.checked){
      let rows=savedAccounts(),e=email.value.trim().toLowerCase(),c=code.value.trim().toLowerCase();
      if(!rows.some(x=>x.email===e&&x.code===c)){
        const old=rows.find(x=>x.id===signed.user.id);
          if(old){old.email=e;
          old.code=c;
        old.alias=signed.user.email}else rows.push({email:e,code:c,label:'',id:signed.user.id,alias:signed.user.email});
    storeAccounts(rows)}}if(code.value.trim()&&remember.checked){
      let rows=savedAccounts();
      let row=rows.find(x=>x.email===email.value.trim().toLowerCase()&&x.code===code.value.trim().toLowerCase());
        if(row){row.id=signed.user.id;
        row.alias=signed.user.email;
    storeAccounts(rows)}}if(code.value.trim()&&remember.checked&&keep.checked)saveSession(signed.session,true);
    else forgetSession(signed.user.id);
    pw.value='';
    await applyLoginLanguage(signed.user);
    switching=false;
  await refresh(true)});
    btn(s,tr('Skapa konto'),async()=>{validate();
    if(pw.value.length<6)throw Error('Välj minst sex tecken.');
    let r=check(await db.auth.signUp({email:email.value.trim(),password:pw.value,options:{data:{hp_lang:hpLang},emailRedirectTo:productionHome}}));
    if(r.session){
      await applyLoginLanguage(r.user);
      switching=false;
      await refresh(true);
  }else msg.textContent=tr('Bekräfta din e-postadress och logga sedan in.')},'secondary');
  btn(s,tr('Glömt lösenord?'),async()=>{
    if(code.value.trim()||preselected?.code)throw Error('Kontakta föräldern för detta konto. Föräldern kan byta ditt lösenord under Familj.');
    if(!email.value.includes('@'))throw Error('Ange din e-postadress.');
    check(await db.auth.resetPasswordForEmail(email.value.trim(),{redirectTo:productionHome}));
msg.textContent=tr('Om kontot finns skickas en återställningslänk.')+' '+tr('Barn')+' · '+tr('Kontakta föräldern för detta konto. Föräldern kan byta ditt lösenord under Familj.')},'secondary')}
// Svenska kalenderdatum. UTC används bara som löpnummer för dagar så att sommartid inte påverkar fasen.
const dateNumber=d=>Date.parse(d+'T00:00:00Z')/86400000;
const offsetDay=(d,n)=>new Date((dateNumber(d)+n)*86400000).toISOString().slice(0,10);
const phase=(d,start)=>((dateNumber(d)-dateNumber(start))%14+14)%14;
const cycleAt=(id,d)=>(data?.cycles||[]).filter(r=>r.child===id&&r.since<=d).sort((a,b)=>b.since.localeCompare(a.since))[0];
function homeDay(id,d){
  const cycle=cycleAt(id,d);
  return !cycle||cycle.mask[phase(d,cycle.anchor)]==='1';
}
function pattern(kind,start){
  return Array.from({length:14},(_,i)=>{
    const dow=new Date(offsetDay(start,i)+'T12:00:00Z').getUTCDay();
    const weekend=dow===6||dow===0;
    return (kind==='alternate'?i<7:kind==='weekend'?weekend:kind==='weekday'?!weekend:true)?'1':'0';
  }).join('');
}
function cycleEditor(panel,id){
  const today=day(), prior=cycleAt(id,today);
  const box=section(tr('Schema för grundsysslor'),panel);
  let mask=prior?.mask||'11111111111111';
  const monday=offsetDay(today,-((new Date(today+'T12:00Z').getUTCDay()+6)%7));
  let anchor=prior?offsetDay(today,-phase(today,prior.anchor)):monday;
  const alignWeekly=()=>{
    const shift=phase(monday,anchor);
    mask=mask.slice(shift)+mask.slice(0,shift);
    anchor=monday;
  };
  if(mask.slice(0,7)===mask.slice(7))alignWeekly();
  const kinds=['all','weekday','weekend','alternate','weekly','custom'];
  const labels=['Alla dagar','Måndag–fredag','Bara helger','Varannan vecka','Valfria veckodagar','Eget schema'];
  const mode=select(box,tr('Schema'),kinds.map((k,i)=>[k,tr(labels[i])]),kinds.slice(0,4).find(k=>pattern(k,anchor)===mask)||(mask.slice(0,7)===mask.slice(7)?'weekly':'custom'));
  const start=field(box,tr('Första dagen i perioden'),'date',anchor);
  start.min='2000-01-01';start.max='2100-12-31';
  const hint=el('small','',box);
  const longHint=tr('Markera hemmadagar. Schemat upprepas var 14:e dag och gäller från idag. Tidigare dagar ändras inte.');
  const preview=el('div',null,box);
  const status=el('p','',box);
  const describe=()=>{
    hint.textContent=start.parentElement.hidden?tr('Dagarna upprepas varje vecka. Ändringen gäller från idag.'):(mode.value==='alternate'?tr('Välj första hemmadagen. Sju dagar hemma följs av sju lediga dagar.')+' ':'')+longHint;
    status.textContent=tr('Idag')+' · '+tr(mask[phase(today,anchor)]==='1'?'Hemma':'Ledig enligt schema');
  };
  const paint=()=>{
    preview.replaceChildren();
    start.parentElement.hidden=!['alternate','custom'].includes(mode.value);
    describe();
    const weekly=['all','weekday','weekend','weekly'].includes(mode.value);
    for(let w=0;w<(weekly?1:2);w++){
      const group=el('div',null,preview,'task-days cycle-days');
      for(let j=0;j<7;j++){
        const i=w*7+j, iso=offsetDay(anchor,i);
        const label=new Date(iso+'T12:00:00Z').toLocaleDateString(hpLang,{timeZone:'UTC',weekday:'short',day:'numeric',month:'numeric'});
        const c=field(group,label,'checkbox');
        c.checked=mask[i]==='1';
        c.onchange=()=>{
          mode.value=weekly?'weekly':'custom';start.parentElement.hidden=weekly;
          mask=mask.slice(0,i)+(c.checked?'1':'0')+mask.slice(i+1);
          if(weekly)mask=mask.slice(0,7).repeat(2);
          describe();
        };
      }
    }
  };
  mode.onchange=()=>{
    if(mode.value==='weekly'){mask=mask.slice(0,7).repeat(2);alignWeekly();start.value=anchor;}else if(mode.value!=='custom'){
      anchor=mode.value==='alternate'?today:monday;start.value=anchor;mask=pattern(mode.value,anchor);
    }
    paint();
  };
  start.onchange=()=>{
    if(!start.value||start.value<start.min||start.value>start.max)return;
    anchor=start.value;
    if(mode.value!=='custom')mask=pattern(mode.value,anchor);
    paint();
  };
  paint();
  btn(box,tr('Spara schema'),async()=>{
    if(start.value!==anchor||!mask.includes('1'))throw Error('Kontrollera datum och välj minst en hemmadag.');
    await rpc('hp405_set_cycle',{u:id,first_day:anchor,home_mask:mask});
    msg.textContent=tr('Klart');
  });
}

const applies=(t,id)=>Array.isArray(t.child_ids)?t.child_ids.includes(id):(!t.assigned_child||t.assigned_child===id);
function draw(){
  if(!data)return;
  root.replaceChildren();
  let {me,tasks,entries,people,rules,disps,ready,admin}=data,children=people.filter(p=>!p.adult&&p.state!=='closed'),pending=entries.filter(e=>e.status==='pending');
  let nav=document.querySelector('#nav');
  nav.replaceChildren();
  let pages=me.adult?['Hem','Sysslor','Familj','Ekonomi','Mer']:['Hem','Sysslor','Pengar','Mer'];
  if(!pages.includes(page))page='Hem';
    for(let p of pages)btn(nav,({Hem:'⌂',Sysslor:'☑',Familj:'♟',Ekonomi:'▤',Pengar:'▤',Mer:'⚙'})[p]+' '+tr(p==='Mer'?'Inställningar':p),()=>{page=p;
    editing=false;
  draw()},p===page?'active':'');
const history=()=>{
  let s=section(tr('Historik'));
  let f=select(s,tr('Visa'),[['',tr('Alla händelser')],['task',tr('Sysslor')],['basic',tr('Grundsysslor')],['swish',tr('Utbetalning')],['bonus',tr('Bonus')],['deduction',tr('Avdrag')],['correction',tr('Korrigeringar')]],filter);
    f.onchange=()=>{filter=f.value;
  draw()};
  for(let e of entries.filter(e=>!filter||e.kind===filter)){
    let p=el('article',null,s);
    el('strong',(me.adult?name(e.child)+' · ':'')+entryTitle(e),p);
    el('p',money(e.amount)+' · '+(e.cancelled_at?tr('Ångrad av barnet'):({pending:tr('Väntar'),approved:tr('Godkänd'),rejected:tr('Nekad')})[e.status]),p,e.amount<0?'negative':'');
    if(e.requested_amount!=null&&e.requested_amount!==e.amount)el('small',tr('Begärt')+ ' '+money(e.requested_amount)+' · '+tr('Godkänd')+' '+money(e.amount),p);
    if(e.review_note)el('small',e.review_note,p);
    if(e.reversed_at)el('small',tr('Återförd')+ ' '+localTime(e.reversed_at),p);
    el('small',localTime(e.created_at),p);
    if(me.adult&&['task','basic','bonus','swish'].includes(e.kind)&&e.status!=='pending'&&!e.reversed_at&&!e.cancelled_at&&!(e.kind==='swish'&&(e.status==='rejected')))btn(p,tr('Ångra beslut'),async()=>{
if(confirm(e.kind==='swish'?e.hp7_manual_currency?tr('Återför endast om beloppet inte betalats ut eller har återbetalats. Fortsätta?'):tr('Återför endast om Swish inte skickats eller har återbetalats. Fortsätta?'):tr('Ångra beslutet och korrigera saldot?')))await rpc('hp4_undo',{eid:e.id})},'secondary')}};
const displayNote=s=>systemNote(s);
const disp=(id,p=root)=>{
 let r=rules.find(x=>x.child===id),s=section(tr('Missade dagar och dispenser'),p);
 el('strong',`${r?.counter??0} / ${r?.threshold??5} ${tr('missade dagar')}`,s);
 el('p',`${tr('Avdrag')} · ${money(r?.fee??50)}`,s);
 if((r?.counter??0)+1>=(r?.threshold??5))el('p',tr('Nästa missade dag kan ge avdrag.'),s,'warning');
 let today=new Date(day()+'T12:00:00Z');let monday=new Date(today);monday.setUTCDate(today.getUTCDate()-((today.getUTCDay()+6)%7));
 let w=section(tr('Veckans grundsysslor'),p);
 for(let i=0;i<7;i++){
  let date=new Date(monday);date.setUTCDate(monday.getUTCDate()+i);let d=date.toISOString().slice(0,10);
  let z=disps.find(x=>x.child===id&&x.day===d);let rows=entries.filter(x=>x.child===id&&!x.cancelled_at&&x.day===d&&x.kind==='basic'&&['pending','approved'].includes(x.status));
  let card=el('article',null,w);el('strong',date.toLocaleDateString(hpLang,{weekday:'long',month:'short',day:'numeric',timeZone:'UTC'}),card);
  el('p',!z&&!homeDay(id,d)?tr('Ledig enligt schema'):z?(z.special?tr('Särskild dispens – ingen missad dag'):'● '+tr('Missad dag')+' · '+displayNote(z.note||tr('Vanlig dispens'))):d>day()?tr('Kommande'):rows.length?rows.length+' '+tr('klarmarkerade sysslor'): tr('Inga klarmarkeringar'),card,z&&!z.special?'warning':'');
  for(let row of rows)el('small','✓ '+row.label,card);
 }
 for(let z of disps.filter(z=>z.child===id).sort((a,b)=>b.day.localeCompare(a.day)).slice(0,7))el('small',`${localDate(z.day)} · ${z.special?tr('Särskild dispens'):tr('Missad dag')} ${displayNote(z.note||'')}`,s);
};
const chores = basic => {
  const panel = section(basic ? tr('Dagens grundsysslor') : tr('Tjäna extra pengar'));
  const grid = el('div', null, panel, 'tiles');
  const waiting = pending.filter(entry => !entry.cancelled_at && entry.child === me.id && entry.kind === (basic ? 'basic' : 'task'));
  const atHome=!basic||homeDay(me.id,day());
  if(!atHome)el('p',tr('Ledig enligt schema'),panel);
  const list = tasks.filter(task => (atHome && task.active && !!task.basic === basic && applies(task,me.id) && (!basic || (task.weekdays || [1,2,3,4,5,6,7]).includes(((new Date(day()+'T12:00:00Z').getUTCDay()+6)%7)+1)))
    || waiting.some(entry => entry.task_id === task.id));
  const missing = waiting.filter(entry => !tasks.some(task => task.id === entry.task_id));
  if (missing.length) list.push({ name: tr('Tidigare sysslor'), emoji: '⏳', active: false });
  if (atHome && !list.length) el('p', tr('Inga sysslor ännu.'), panel);
  if (!basic) {
    el('p', `${tr('Väntar')} · ${money(waiting.reduce((sum, entry) => sum + entry.amount, 0))} · ×${waiting.length}`, panel);
  }
  for (const task of list) {
    const rows = task.id ? waiting.filter(entry => entry.task_id === task.id) : missing;
    const card = el('article', null, grid);
    el('strong', task.emoji + ' ' + task.name, card);
    if (task.active && !basic) el('h3', money(task.child_amounts?.[me.id] ?? task.amount) + ' '+tr('per gång'), card, 'accent');
    const done = basic && entries.some(entry => entry.child===me.id && !entry.cancelled_at && entry.task_id === task.id && entry.day === day()
      && entry.kind === 'basic' && ['pending', 'approved'].includes(entry.status));
    if (atHome && task.active && !!task.basic === basic && applies(task,me.id) && (!basic || (task.weekdays || [1,2,3,4,5,6,7]).includes(((new Date(day()+'T12:00:00Z').getUTCDay()+6)%7)+1)) && (!done || registrations.get(task.id)?.until > Date.now())) {
      registrationButton(card, task, done);
    } else if (done && !rows.length) {
      el('p', tr('✓ Klar'), card);
    }
    for (const row of rows) {
      const item = el('div', null, card, 'pending-item');
      el('small', '⏳ ' + money(row.amount) + ' '+tr('väntar på godkännande.'), item);
      btn(item, tr('Ångra registrering'), () => rpc('hp_cancel_task', { e: row.id }), 'secondary');
    }
    if (rows.length) {
      const total = rows.reduce((sum, row) => sum + row.amount, 0);
      el('small', `${rows.length}× · ${money(total)} · ${tr('Väntar')}`, card);
    }
  }
};
const payout=()=>{
  const currency=data.currency, manual=currency!=='SEK';
  const title=tr(manual?'Begär utbetalning':'Begär Swish');
  const panel=section(title);
  if(manual){
    const waiting=pending.find(e=>e.child===me.id&&e.kind==='swish');
    if(waiting){
      el('p',tr('Väntar')+' · '+money(Math.abs(waiting.amount)),panel);
      return;
    }
    el('small',tr('Föräldern betalar utanför appen. Beloppet reserveras när du skickar begäran.'),panel);
  }
  if(!ready){el('p',tr('🔒 Grundsysslorna måste godkännas först.'),panel);return}
  const amount=field(panel,tr('Belopp')+' ('+unit()+')','number');
  btn(panel,title,async()=>{
    const a=num(amount);
    if(a>balance(me.id))throw Error('Beloppet överstiger ditt saldo.');
    if(!manual)return rpc('withdraw',{a});
    if(!confirm(title+' · '+money(a)+'?'))return;
    await rpc('hp7_request_payout',{a,expected:currency});
  });
};
  if(page==='Hem'){el('h1',tr('Hej')+' '+me.name+'! 👋');
  if(!me.adult)householdChooser(me);
  let s=section(me.adult?tr('Familjens tillgängliga saldo'):tr('Dina pengar'));
  el('div',money(me.adult?children.reduce((a,p)=>a+balance(p.id),0):balance(me.id)),s,'balance');
    if(me.adult){el('p',pending.length+' '+tr('väntar på dig'),s);
    let q=section(tr('Att hantera'));
    if(!pending.length)el('p',tr('Allt är klart!'),q);
    for(let e of pending){
      let p=el('article',null,q,'review-card');
      el('strong',name(e.child)+' · '+entryTitle(e)+' · '+money(Math.abs(e.amount)),p);
      if(e.kind==='swish'){payoutControls(p,e,me,admin)}else{
        if(e.kind==='task'){
          let amount=field(p,tr('Godkänt belopp')+ ' ('+unit()+')','number',e.amount),note=field(p,tr('Motivering (valfri)'));
          btn(p,tr('Godkänn'),()=>rpc('hp_review_amount',{e:e.id,a:num(amount,0),n:note.value}));
        }else btn(p,tr('Godkänn'),()=>rpc('review',{e:e.id,ok:true}));
    btn(p,tr('Neka'),()=>rpc('review',{e:e.id,ok:false}),'secondary')}}let f=section(tr('Mina barn'));
    for(let p of children){
      let a=el('article',null,f,'review-card');
      el('strong',p.name+' · '+money(balance(p.id)),a);
        btn(a,tr('Visa inställningar'),()=>{selectedChild=p.id;
        page='Familj';
    draw()},'secondary')}}else{payout();
    chores(true);
    chores(false);
disp(me.id)}}
if(page==='Sysslor'){
    if(!me.adult){chores(true);
  chores(false)}else{
    let s=section(tr('Hantera sysslor'));
    for(let t of [...tasks,{name:'',emoji:'⭐',amount:'',active:true}]){
      let p=el('article',null,s,'task-editor');
      el('h3',t.id?t.name:tr('Ny syssla'),p);
      let emoji=field(p,tr('Emoji'),'text',t.emoji),n=field(p,tr('Namn'),'text',t.name),a=field(p,tr('Standardersättning')+ ' ('+unit()+')','number',t.amount),b=field(p,tr('Grundsyssla'),'checkbox');
      b.checked=!!t.basic;
      b.parentElement.classList.add('task-check');
      let group=el('div',null,p,'task-children');
      el('h4',tr('Vilka barn gäller sysslan?'),group);
      let all=field(group,tr('Alla barn (även framtida)'),'checkbox');
      all.parentElement.classList.add('task-check');
      all.checked=t.child_ids==null&&!t.assigned_child;
      let rows=children.filter(x=>x.state==='active').map(x=>{
        let r=el('div',null,group,'task-child-row');
        let c=field(r,x.name,'checkbox');
        c.parentElement.classList.add('task-check');
        c.checked=applies(t,x.id);
        let price=field(r,'','number',t.child_amounts?.[x.id]??'');
        price.setAttribute('aria-label',tr('Ersättning')+ ' ('+unit()+')'+ ' '+x.name);
        price.parentElement.classList.add('task-price');
        el('span',unit(),r);
      return {x,c,price}});
      let hint=el('small',tr('Tomt belopp = standardersättning.'),group);
      let dayBox=el('div',null,p,'task-days-box');
      el('h4',tr('Veckodagar'),dayBox);
      let dayGrid=el('div',null,dayBox,'task-days');
        let sync=()=>{a.disabled=b.checked;
        dayBox.hidden=!b.checked;
        hint.hidden=b.checked;
        group.classList.toggle('is-basic',b.checked);
          for(let r of rows){r.c.disabled=all.checked;
          r.price.disabled=b.checked||(!all.checked&&!r.c.checked);
          r.price.placeholder=a.value||'0';
      }};
      all.onchange=sync;
      b.onchange=sync;
      a.addEventListener('input',sync);
      for(let r of rows)r.c.onchange=sync;
      let weekdays=[1,2,3,4,5,6,7].map((d,i)=>{
        let c=field(dayGrid,new Date(Date.UTC(2024,0,d)).toLocaleDateString(hpLang,{weekday:'short',timeZone:'UTC'}),'checkbox');
        c.checked=(t.weekdays||[1,2,3,4,5,6,7]).includes(d);
      return c});
      sync();
      btn(p,t.id?tr('Spara'):tr('Lägg till'),async()=>{
        if(!n.value.trim())throw Error('Ange namn.');
        let v={family:me.family,name:n.value.trim(),emoji:emoji.value,amount:b.checked?0:num(a,0),basic:b.checked,assigned_child:null,child_ids:all.checked?null:rows.filter(r=>r.c.checked).map(r=>r.x.id),child_amounts:b.checked?{}:Object.fromEntries(rows.filter(r=>(all.checked||r.c.checked)&&r.price.value.trim()).map(r=>[r.x.id,num(r.price,0)])),weekdays:weekdays.flatMap((c,i)=>c.checked?[i+1]:[])};
        if(b.checked&&!v.weekdays.length)throw Error('Välj minst en veckodag.');
        check(await(t.id?db.from('tasks').update(v).eq('id',t.id):db.from('tasks').insert(v)));
        editing=false;
      await refresh(true)});
      if(t.id)btn(p,t.active?tr('Dölj'):tr('Visa'),async()=>{
        check(await db.from('tasks').update({active:!t.active}).eq('id',t.id));
await refresh(true)},'secondary')}}}
if(page==='Familj'&&me.adult){
  let s=section(tr('Familj'));
  btn(s,tr('Skapa barnkonto'),createChildDialog);
  if(admin)btn(s,tr('Bjud in förälder'),async()=>{
    const code=check(await db.rpc('hp_invite_parent'));
    const d=showDialog(tr('Engångskod för förälder'));
    const x=field(d,tr('Föräldrakod'),'text',code);
    x.readOnly=true;
  btn(d,tr('Stäng'),()=>d.close(),'secondary')},'secondary');
  btn(s,tr('Skapa engångskod för barn'),async()=>{
    let c=check(await db.rpc('invite'));
    let x=field(s,tr('Kopiera familjekoden'),'text',c);
  x.readOnly=true});
  let familyChildren=people.filter(p=>!p.adult);
  if(!familyChildren.some(p=>p.id===selectedChild))selectedChild=children.find(p=>p.state==='active')?.id||children[0]?.id||familyChildren[0]?.id;
  let picker=el('div',null,s,'child-picker');
    for(let p of familyChildren)btn(picker,p.name+(p.state==='closed'?' · '+tr('Avslutat'):''),()=>{selectedChild=p.id;
  draw()},p.id===selectedChild?'active':'secondary');
  for(let p of familyChildren.filter(p=>p.id===selectedChild)){
    let a=section(p.name+' · '+money(balance(p.id)));
    childControls(a,p);
    if(p.state==='closed')continue;
    cycleEditor(a,p.id);
    let r=rules.find(x=>x.child===p.id);
    {
      let m=select(a,tr(sek()?'Villkor för Swish-utbetalning':'Villkor för utbetalning'),[['daily',tr('Dagens grundsysslor')],['weekly',tr('Veckans grundsysslor')],['percent',tr('80 % av veckan')],['off',tr('Inget krav')]],r?.mode||'daily');
      if(sek())el('small',tr('Bestämmer vilka grundsysslor som måste vara godkända innan barnet kan begära Swish.'),a);
      btn(a,tr('Spara regel'),()=>rpc('set_rule',{u:p.id,m:m.value,skip:false}));
    }let l=field(a,tr('Gräns för missade dagar'),'number',r?.threshold??5),f=field(a,tr('Avdrag')+' ('+unit()+')','number',r?.fee??50),n=field(a,tr('Motivering (valfri)'));
    btn(a,tr('Spara gräns och avdrag'),()=>rpc('disp_settings',{u:p.id,l:num(l),a:num(f,0)}));
    if(homeDay(p.id,day())){
    btn(a,tr('Vanlig dispens idag'),()=>rpc('dispense',{u:p.id,s:false,n:n.value}));
    btn(a,tr('Särskild dispens idag'),()=>rpc('dispense',{u:p.id,s:true,n:n.value}),'secondary');
    }
    btn(a,tr('Ta bort senaste missade dag eller dispens'),()=>rpc('undo_dispense',{u:p.id}),'secondary');
disp(p.id,a)}}
if(page==='Ekonomi'||page==='Pengar'){
  if(me.adult){
    let s=section(tr('Ge bonus'));
    let active=children.filter(p=>p.state==='active');
    if(!active.length)el('p',tr('Lägg till ett aktivt barn först.'),s);
    else{
      let u=select(s,tr('Välj barn'),[['',tr('Välj barn')],...active.map(p=>[p.id,p.name])],active.length===1?active[0].id:''),a=field(s,tr('Belopp')+ ' ('+unit()+')','number'),n=field(s,tr('Anledning'));
      btn(s,tr('Ge bonus'),()=>{
        if(!u.value)throw Error('Välj barn');
  return rpc('bonus',{u:u.value,a:num(a),n:n.value||'Bonus 🎁'})})}}else payout();
history()}
if(page==='Mer'){
  let s=section(tr('Inställningar'));
  languagePicker(s,draw);
  currencyPicker(s,me);
  let t=select(s,tr('Tema'),[['dark',tr('Mörkt')],['light',tr('Ljust')],['auto',tr('Automatiskt')]],(localStorage.getItem('hp-theme:'+PROJECT_URL)||localStorage.getItem('hp-theme'))||'dark');
    t.onchange=()=>{localStorage.setItem('hp-theme:'+PROJECT_URL,t.value);
  theme()};
  if(!me.adult)btn(s,tr('Byt konto'),async()=>{
  await switchHousehold(null)},'secondary');
  btn(s,tr('Logga ut'),logout,'secondary');
  el('small','Hemmapengen 4.0.5',s);
if(me.adult)familyControls(me,people,admin)}}
const registrations = new Map();

function registrationButton(card, task, done) {
  let state = registrations.get(task.id);
  if (!state) {
    state = { saving: false, until: 0, request: null };
    registrations.set(task.id, state);
  }
  const button = el('button', '', card);
  const paint = () => {
    const registered = state.until > Date.now();
    button.textContent = state.saving ? tr('Sparar…') : registered ? tr('✓ Registrerat!') : tr('Jag har gjort det');
    button.classList.toggle('registered', registered);
    button.disabled = state.saving || done;
  };
  paint();
  button.onclick = async () => {
    if (state.saving || done) return;
    state.saving = true;
    state.request ||= crypto.randomUUID();
    paint();
    try {
      check(await db.rpc('hp_submit_task', { t: task.id, request: state.request }));
      state.request = null;
      state.until = Date.now() + 1800;
      msg.textContent = tr('✓ Registrerat!');
      setTimeout(() => {
        if (state.until > Date.now()) return;
        if (msg.textContent === tr('✓ Registrerat!')) msg.textContent = '';
        if (data?.me && ['Hem','Sysslor'].includes(page) && !busyWithInput()) draw();
      }, 1850);
      await refresh(true);
    } catch (e) {
      if (e.code) state.request = null;
      error(e);
    } finally {
      state.saving = false;
      paint();
      const visible = root.querySelector(`button[data-task="${task.id}"]`);
      if (visible && visible !== button) visible.dispatchEvent(new Event('hp-repaint'));
    }
  };
  button.dataset.task = task.id;
  button.addEventListener('hp-repaint', paint);
}

function payoutControls(panel, entry, me, admin) {
  const manual=!!entry.hp7_manual_currency;
  if((entry.hp7_manual_currency||'SEK')!==data.currency)return;
  if (!entry.swish_claimed_by) {
    btn(panel, tr(manual?'Reservera för utbetalning':'Reservera för Swish'), () => rpc('hp_claim_swish', { e: entry.id }));
    btn(panel, tr('Neka'), () => rpc('review', { e: entry.id, ok: false }), 'secondary');
    return;
  }
  const own = entry.swish_claimed_by === me.id;
  el('p', own ? tr(manual?'Betala kontant eller via valfri betaltjänst. Markera sedan som betald. Appen skickar inga pengar.':'Reserverad för dig. Skicka via Swish och markera sedan som betald.')
    : tr('Reserverad av')+ ' ' + (data.people.find(p => p.id === entry.swish_claimed_by)?.name || tr('en annan förälder')) + '.', panel);
  if (own) {
    btn(panel, tr('Markera betald'), async () => {
      if (confirm(tr(manual?'Har du redan betalat barnet?':'Har du redan skickat pengarna via Swish?')+' '+money(Math.abs(entry.amount)))) await rpc('review', { e: entry.id, ok: true });
    });
  }
  if (own || admin) {
    btn(panel, tr('Släpp reservation'), async () => {
      if (confirm(tr(manual?'Släpp endast om ingen betalning gjorts eller pågår. Fortsätta?':'Släpp reservationen endast om ingen Swish har skickats och ingen utbetalning pågår. Fortsätta?'))) {
        await rpc('hp_release_swish', { e: entry.id });
      }
    }, 'secondary');
  }
}

const states = () => ({ active: tr('Aktivt'), inactive: tr('Inaktiverat'), closed: tr('Avslutat') });

function pendingDetails(panel, pending, people) {
  for (const [title, matches] of [
    [tr('Väntande sysslor'), e => e.kind === 'task' || e.kind === 'basic'],
    [tr(sek()?'Väntande Swish-utbetalningar':'Väntande utbetalningar'), e => e.kind === 'swish'],
  ]) {
    const rows = pending.filter(matches);
    el('h3', title, panel);
    const total = rows.reduce((sum, entry) => sum + Math.abs(entry.amount), 0);
    el('p', rows.length ? `${rows.length}× · ${money(total)}` : tr('Inga väntande.'), panel);
    for (const entry of rows) {
      const person = people?.find(p => p.id === entry.child);
      const reservation = entry.swish_claimed_by ? ' · '+tr('Reserverad för utbetalning') : '';
      el('small', (person ? person.name + ' · ' : '') + entryTitle(entry) + ' · ' + money(Math.abs(entry.amount)) + reservation, panel);
    }
  }
}

function showDialog(title) {
  const dialog = el('dialog', null, document.body);
  const heading = el('h2', title, dialog);
  heading.id = 'dialog-title-' + crypto.randomUUID();
  dialog.setAttribute('aria-labelledby', heading.id);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
  return dialog;
}

function childControls(panel, child) {
  el('p', states()[child.state], panel);
  const pending = data.entries.filter(e => e.child === child.id && e.status === 'pending');
  pendingDetails(panel, pending);
  const input = field(panel, tr('Barnets namn'), 'text', child.name);
  btn(panel, tr('Spara namn'), () => {
    if (!input.value.trim()) throw Error('Ange namn.');
    return rpc('hp_edit_child', { u: child.id, n: input.value.trim() });
  });
  if (child.state === 'closed') { btn(panel, tr('Radera barnkonto'), () => manageChildDialog(child, 'delete'), 'danger'); return; }
  btn(panel, child.state === 'active' ? tr('Inaktivera konto') : tr('Återaktivera konto'), async () => {
    const target = child.state === 'active' ? 'inactive' : 'active';
    if (target === 'inactive' && !confirm(tr('Inaktivera konto')+' · '+child.name+'? '+tr('Saldo och historik sparas.'))) return;
    await rpc('hp_edit_child', { u: child.id, target_state: target });
  }, 'secondary');
  btn(panel, tr('Visa kontokod'), () => accountCodeDialog(child), 'secondary');
  btn(panel, tr('Byt barnets lösenord'), () => manageChildDialog(child, 'password'), 'secondary');
  btn(panel, tr('Radera barnkonto'), () => manageChildDialog(child, 'delete'), 'danger');
}

function dialogButton(dialog, title, action, style) {
  const status = el('p', '', dialog, 'warning');
  status.setAttribute('role', 'status');
  return btn(dialog, title, async () => {
    status.textContent = '';
    try {
      await action();
    } catch (e) {
      error(e);
      status.textContent = msg.textContent;
    }
  }, style);
}

async function exportFamily() {
  const history = check(await db.rpc('hp_export_family'));
  const url = URL.createObjectURL(new Blob([JSON.stringify(history, null, 2)], { type: 'application/json' }));
  const link = el('a', null, document.body);
  link.href = url;
  link.download = 'Hemmapengen-historik-' + day() + '.json';
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function familyControls(me, people, admin) {
  const panel = section(tr('Hantera familjen'));
  for (const person of people.filter(person => person.adult)) {
    const card = el('article', null, panel);
    el('strong', person.name + ' · ' + states()[person.state], card);
    if (person.id === me.id && admin) el('small', tr('Huvudadministratör'), card);
    if (!admin || person.id === me.id || person.state !== 'active') continue;
    btn(card, tr('Överför huvudadministratörsrollen'), async () => {
      if (confirm(tr('Överför huvudadministratörsrollen')+' · '+ person.name + '?')) {
        await rpc('hp_manage_parent', { u: person.id, action: 'transfer' });
      }
    }, 'secondary');
    btn(card, tr('Avsluta förälderns åtkomst permanent'), async () => {
      if (confirm(tr('Avsluta förälderns åtkomst permanent')+' · '+person.name+'?')) {
        await rpc('hp_manage_parent', { u: person.id, action: 'close' });
      }
    }, 'danger');
  }
  if (!admin) return;
  btn(panel, tr('Bjud in förälder'), async () => {
    const code = check(await db.rpc('hp_invite_parent'));
    const dialog = showDialog(tr('Engångskod för förälder'));
    el('p', tr('Ge koden till den person du vill bjuda in. Koden gäller i 24 timmar. Föräldern skapar en egen inloggning och anger koden vid anslutning.'), dialog);
    const input = field(dialog, tr('Föräldrakod'), 'text', code);
    input.readOnly = true;
    input.select();
    btn(dialog, tr('Stäng'), () => dialog.close(), 'secondary');
  });
  btn(panel, tr('Exportera familjens historik'), exportFamily, 'secondary');
  btn(panel, tr('Radera hela familjekontot'), async () => {
    const summary = check(await db.rpc('hp_family_summary'));
    const dialog = showDialog(tr('Radera hela familjekontot'));
    el('p', tr('Åtgärden kan inte ångras. Alla familjens uppgifter och inloggningar raderas. Verkliga pengar och redan genomförda Swish-betalningar påverkas inte.'), dialog, 'warning');
    el('h3', tr('Saldon'), dialog);
    for (const person of summary.members) {
      el('p', person.name + ' · ' + money(person.balance) + ' · ' + money(person.available) + ' '+tr('tillgängligt'), dialog);
    }
    pendingDetails(dialog, summary.pending, summary.members);
    dialogButton(dialog, tr('Exportera historik'), exportFamily, 'secondary');
    const password = field(dialog, tr('Bekräfta ditt lösenord'), 'password');
    password.autocomplete = 'current-password';
    const word = field(dialog, deleteLabel());
    btn(dialog, tr('Avbryt'), () => dialog.close(), 'secondary').focus();
    dialogButton(dialog, tr('Radera permanent'), async () => {
      if (!password.value || word.value !== deleteWord()) throw Error('Kontrollera bekräftelsen och lösenordet.');
      const session = check(await db.auth.getSession()).session;
      if (!session) throw Error('Logga in igen.');
      const response = await fetch(PROJECT_URL + '/functions/v1/hp-delete-family', {
        method: 'POST',
        headers: { apikey: PUBLIC_KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: password.value, confirmation: 'RADERA', summary }),
      });
      password.value = '';
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.deleted) throw Error('Åtgärden kunde inte genomföras. Försök igen.');
      dialog.close();
      await db.auth.signOut({ scope: 'local' });
      resetView();
      msg.textContent = tr('Familjen har raderats.');
    }, 'danger');
  }, 'danger');
}

function theme(){
  let t=(localStorage.getItem('hp-theme:'+PROJECT_URL)||localStorage.getItem('hp-theme'))||'dark';
document.documentElement.dataset.theme=t==='auto'?(matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):t}theme();
matchMedia('(prefers-color-scheme: light)').addEventListener('change',theme);
root.addEventListener('input',()=>{editing=true});
  root.addEventListener('focusout',()=>{setTimeout(()=>{
      if(!root.contains(document.activeElement)||!['INPUT','SELECT','TEXTAREA'].includes(document.activeElement.tagName)){editing=false;
schedule()}},150)});
document.addEventListener('visibilitychange',()=>{
if(!document.hidden)refresh()});
window.addEventListener('online',()=>refresh());
window.addEventListener('offline',()=>{document.querySelector('#connection').textContent='● '+tr('Offline')});
setInterval(()=>{
if(!document.hidden&&(data||uid))refresh()},8000);
db.auth.onAuthStateChange((event,session)=>{
    if(event==='SIGNED_IN'&&uid&&session?.user.id!==uid&&!switching&&!recovering){resetView();
  schedule()}if(event==='TOKEN_REFRESHED')saveSession(session);
    if(event==='PASSWORD_RECOVERY'){recovering=true;
    accountLanguage(session?.user);
    setTimeout(()=>{
      root.replaceChildren();
      document.querySelector('#nav').replaceChildren();
      let s=section(tr('Nytt lösenord')),p=field(s,tr('Nytt lösenord'),'password');
      btn(s,tr('Spara lösenord'),async()=>{
        if(p.value.length<6)throw Error('Välj minst sex tecken.');
        check(await db.auth.updateUser({password:p.value}));
        recovering=false;
        editing=false;
    await refresh(true)})},0)}else if(event==='SIGNED_OUT'){recovering=false;
      if(!switching){localStorage.removeItem(sessionKey);
setTimeout(resetView,0)}}});
refresh(true);
  if ('serviceWorker' in navigator) {
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) {
      const reloadWhenReady = () => {
        if (busyWithInput() || document.querySelector('dialog[open]') || [...registrations.values()].some(state => state.saving)) {
          setTimeout(reloadWhenReady, 1000);
        } else location.reload();
      };
      reloadWhenReady();
    }
    hadController = true;
  });
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(registration => {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) registration.update().catch(() => {});
    });
  }).catch(() => {});
}

function createChildDialog(){
 const d=showDialog(tr('Skapa barnkonto'));
 el('p',tr('Använd barnets egen e-postadress med tillåtelse. Kontot aktiveras direkt. Barnet kan sedan ändra lösenordet.'),d);
 const n=field(d,tr('Barnets namn')),e=field(d,tr('E-post'),'email'),p=field(d,tr('Tillfälligt lösenord'),'password');p.autocomplete='new-password';
 btn(d,tr('Avbryt'),()=>d.close(),'secondary');
 dialogButton(d,tr('Skapa barnkonto'),async()=>{
 if(!n.value.trim()||!e.value.includes('@')||p.value.length<8)throw Error('Ange namn, e-post och minst åtta tecken i lösenordet.');
 const session=check(await db.auth.getSession()).session;if(!session)throw Error('Logga in igen.');
 const r=await fetch(PROJECT_URL+'/functions/v1/hp-create-child',{method:'POST',headers:{Authorization:'Bearer '+session.access_token,apikey:PUBLIC_KEY,'Content-Type':'application/json'},body:JSON.stringify({name:n.value.trim(),email:e.value.trim(),password:p.value,separateAccount:true})});
 const result=await r.json();if(!r.ok)throw Error('Åtgärden kunde inte genomföras. Försök igen.');
p.value='';
d.close();
await refresh(true);
msg.textContent=tr('Barnkontot är skapat.');
if(result.code){
  const info=showDialog(tr('Barnets kontokod'));
  el('p',tr('Spara koden och ge den privat till barnet. Den behövs första gången barnet lägger till kontot.'),info);
  const codeField=field(info,tr('Kontokod'),'text',result.code);
  codeField.readOnly=true;
  const copied=el('p','',info);
    btn(info,tr('Kopiera kontokod'),async()=>{try{
      await navigator.clipboard.writeText(result.code);
      copied.textContent=tr('✓ Kontokoden kopierad!');
      copied.style.color='#36b96b'}catch{codeField.select();
  copied.textContent=tr('Markera och kopiera koden manuellt.')}},'secondary');
  btn(info,tr('Stäng'),()=>info.close());
}
 });
}

function manageChildDialog(child, action){
 const deleting=action==='delete';
 const d=showDialog((deleting?tr('Radera barnkonto'):tr('Byt lösenord'))+' · '+child.name);
 el('p',deleting?tr('Barnets saldo och historik raderas permanent. Andra hushåll påverkas inte.'):tr('Det nya lösenordet gäller endast detta barnkonto.'),d);
 const parent=field(d,tr('Ditt eget lösenord'),'password');parent.autocomplete='current-password';
 const value=field(d,deleting?deleteLabel():tr('Barnets nya lösenord'),deleting?'text':'password');
 btn(d,tr('Avbryt'),()=>d.close(),'secondary');
 dialogButton(d,deleting?tr('Radera permanent'):tr('Byt lösenord'),async()=>{
 if(!parent.value||(deleting?value.value!==deleteWord():value.value.length<8))throw Error('Kontrollera bekräftelsen och lösenordet.');
 const session=check(await db.auth.getSession()).session;if(!session)throw Error('Logga in igen.');
 const r=await fetch(PROJECT_URL+'/functions/v1/hp-manage-child',{method:'POST',headers:{Authorization:'Bearer '+session.access_token,apikey:PUBLIC_KEY,'Content-Type':'application/json'},body:JSON.stringify({action,target:child.id,parentPassword:parent.value,...(deleting?{confirmation:'RADERA'}:{password:value.value})})});
 const result=await r.json();if(!r.ok)throw Error('Åtgärden kunde inte genomföras. Försök igen.');
 parent.value='';value.value='';d.close();await refresh(true);msg.textContent=tr('Klart');
 },deleting?'danger':'');
}

function householdChooser(me){
 const panel=section(tr('Mina föräldrakonton'));
 const rows=savedAccounts();
 const remembered=!!sessionRows()[me.id];
btn(panel,remembered?tr('Glöm snabb inloggning för detta konto'):tr('Aktivera snabbt kontobyte på denna privata enhet'),async()=>{
  if(remembered)forgetSession(me.id);
  else{
    if(!confirm(tr('Alla som kan använda denna enhet kan öppna barnkontot. Fortsätt?')))return;
    const session=check(await db.auth.getSession()).session;
    if(session?.user.id!==me.id)throw Error('Logga in igen.');
saveSession(session,true)}draw()},'secondary');
 rows.forEach((a,i)=>{
  const b=btn(panel,tr('Förälder')+' '+(i+1)+(a.label?' – '+a.label:''),async()=>{if(b.dataset.current==='yes')return;await switchHousehold(a)},'secondary');
  const mark=()=>{if(a.id===me.id||a.alias===activeAlias){b.dataset.current='yes';b.className='household-current';b.textContent+=' · '+tr('Valt konto');}};
  if(a.id===me.id||a.alias===activeAlias)mark();else hpAlias(a.email,a.code).then(alias=>{if(alias===activeAlias&&b.isConnected){a.id=me.id;a.alias=alias;storeAccounts(rows);mark()}}).catch(()=>{});
 });
 if(!rows.length)el('p',tr('Inga konton sparade på denna enhet.'),panel);
 btn(panel,tr('+ Lägg till konto'),async()=>{await switchHousehold(null)},'secondary');
}
function accountCodeDialog(child){
 const d=showDialog(tr('Visa kontokod')+' · '+child.name);
 el('p',tr('Gamla koder kan inte läsas. Skapa en ny kod vid behov. Den gamla koden slutar fungera, men barnets lösenord, saldo och historik behålls.'),d);
 const pw=field(d,tr('Ditt eget lösenord'),'password');
 dialogButton(d,tr('Skapa ny kontokod'),async()=>{
 if(!pw.value)throw Error('Ange ditt lösenord.');
 if(!confirm(tr('Ersätta den gamla kontokoden? Barnet behöver lägga till kontot igen med den nya koden.')))return;
 const session=check(await db.auth.getSession()).session;if(!session)throw Error('Logga in igen.');
 const r=await fetch(PROJECT_URL+'/functions/v1/hp-manage-child',{method:'POST',headers:{Authorization:'Bearer '+session.access_token,apikey:PUBLIC_KEY,'Content-Type':'application/json'},body:JSON.stringify({action:'code',target:child.id,parentPassword:pw.value})});
 const result=await r.json();if(!r.ok)throw Error('Åtgärden kunde inte genomföras. Försök igen.');
pw.value='';
d.close();
const info=showDialog(tr('Barnets kontokod'));
el('p',tr('Spara koden och ge den privat till barnet. Den behövs första gången barnet lägger till kontot.'),info);
const f=field(info,tr('Kontokod'),'text',result.code);
f.readOnly=true;
const status=el('p','',info);
  btn(info,tr('Kopiera kontokod'),async()=>{try{
    await navigator.clipboard.writeText(result.code);
    status.textContent=tr('✓ Kontokoden kopierad!');
    status.style.color='#36b96b'}catch{f.select();
status.textContent=tr('Markera och kopiera koden manuellt.')}},'secondary');
btn(info,tr('Stäng'),()=>info.close());
 });btn(d,tr('Avbryt'),()=>d.close(),'secondary');
}
