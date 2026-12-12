const root=document.querySelector('#app'),msg=document.querySelector('#msg');
const db=supabase.createClient(PROJECT_URL,PUBLIC_KEY);let page='Hem',data,channel,uid,loading=false,again=false,timer,editing=false,filter='',recovering=false;
const el=(tag,text,p=root,cls='')=>{const x=document.createElement(tag);if(text!=null)x.textContent=text;if(cls)x.className=cls;p.append(x);return x};
const check=r=>{if(r.error)throw Object.assign(Error(r.error.message),{code:r.error.code});return r.data};
const error = e => {
  const translations = {
    'Invalid login credentials': 'Fel e-postadress eller lösenord.',
    'Email not confirmed': 'Bekräfta din e-postadress först.',
    'User already registered': 'Kontot finns redan.',
    'Failed to fetch': 'Anslutningen bröts. Försök igen.',
  };
  const fallback = 'Åtgärden kunde inte genomföras. Försök igen.';
  msg.textContent = translations[e.message] ||
    (e.code === 'P0001' || (!e.code && /[åäö]/i.test(e.message)) ? e.message : fallback);
};
const btn=(p,t,fn,cls='')=>{let b=el('button',t,p,cls);b.onclick=async()=>{b.disabled=true;msg.textContent='';try{await fn()}catch(e){error(e)}finally{b.disabled=false}};return b};
const section=(t,p=root)=>{let s=el('section',null,p);el('h2',t,s);return s};
const field=(p,t,type='text',v='')=>{let l=el('label',t,p),x=el('input',null,l);x.type=type;x.value=v??'';if(type==='number'){x.inputMode='numeric';x.step='1';x.min='0'}return x};
const select=(p,t,opts,v)=>{let l=el('label',t,p),s=el('select',null,l);for(let [k,n] of opts){let o=el('option',n,s);o.value=k}if(v!=null)s.value=v;return s};
const num=(x,min=1)=>{let n=Number(x.value);if(!x.value.trim()||!Number.isSafeInteger(n)||n<min||n>2147483647)throw Error('Ange ett giltigt heltal i kronor.');return n};
const day=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Stockholm',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const money=n=>`${n.toLocaleString('sv-SE')} kr`;const balance=id=>data.entries.filter(e=>e.child===id&&(e.status==='approved'||e.kind==='swish'&&e.status==='pending')).reduce((a,e)=>a+e.amount,0);const name=id=>data.people.find(p=>p.id===id)?.name||'Barn';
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
    document.querySelector('#connection').textContent = status === 'SUBSCRIBED' ? '● Realtid' : '● Automatisk synk';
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
  if (recovering) return;
  if (loading) {
    again = true;
    forceAgain ||= force;
    return;
  }
  loading = true;
  try {
    const session = check(await db.auth.getSession()).session;
    if (recovering) return;
    if (!session) {
      if (data || uid || !root.children.length) resetView();
      return;
    }
    const user = session.user.id;
    subscribe(user);
    const account = check(await db.rpc('hp_account'));
    if (account && account.state !== 'active') {
      if (blockedState !== account.state) blocked(account.state);
      return;
    }
    const me = check(await db.from('profiles').select('*').eq('id', user).maybeSingle());
    if (recovering || uid !== user) return;
    if (!me) {
      data = null;
      lastRendered = null;
      if (!root.querySelector('input') || force) setup();
      return;
    }
    const [tasks, entries, people, rules, disps] = await Promise.all(
      ['tasks', 'entries', 'profiles', 'rules', 'dispensations'].map(allRows)
    );
    const ready = me.adult ? false : check(await db.rpc('swish_ready', { u: me.id }));
    if (recovering || uid !== user) return;
    const latestAccount = check(await db.rpc('hp_account'));
    if (!latestAccount || latestAccount.state !== 'active') {
      blocked(latestAccount?.state || 'closed');
      return;
    }
    const roleChanged = !!data && data.admin !== latestAccount.admin;
    data = { me, tasks, entries, people, rules, disps, ready, admin: latestAccount.admin };
    blockedState = null;
    const serialized = JSON.stringify(data);
    if (force || roleChanged || (serialized !== lastRendered && !busyWithInput())) {
      lastRendered = serialized;
      draw();
    }
    document.querySelector('#connection').textContent = navigator.onLine ? '● Synkroniserad' : '● Offline';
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
  const panel = section('Familjen är inte tillgänglig');
  el('p', state === 'inactive'
    ? 'Ditt konto är tillfälligt inaktiverat. Be en förälder att återaktivera det.'
    : 'Ditt konto har avslutats.', panel);
  btn(panel, 'Logga ut', logout, 'secondary');
}

function resetView() {
  if (channel) db.removeChannel(channel);
  channel = null;
  uid = null;
  data = null;
  lastRendered = null;
  blockedState = null;
  editing = false;
  registrations.clear();
  document.querySelectorAll('dialog').forEach(dialog => dialog.close());
  login();
}
function setup(){root.replaceChildren();let s=section('Skapa eller gå med i familj'),n=field(s,'Ditt namn'),c=field(s,'Familjekod (lämna tom för egen familj)');btn(s,'Fortsätt',()=>rpc('setup',{n:n.value.trim(),c:c.value.trim()}));btn(s,'Logga ut',logout,'secondary')}
async function logout(){check(await db.auth.signOut({scope:'local'}));resetView()}
function login(){root.replaceChildren();document.querySelector('#nav').replaceChildren();let s=section('Välkommen!');el('p','Fyll i dina uppgifter och klicka på Skapa konto, eller välj Logga in om du redan har ett konto.',s);let email=field(s,'E-post','email'),pw=field(s,'Lösenord','password');btn(s,'Visa / dölj lösenord',()=>{pw.type=pw.type==='password'?'text':'password'},'secondary');const validate=()=>{if(!email.value.includes('@')||!pw.value)throw Error('Fyll i e-post och lösenord.')};btn(s,'Logga in',async()=>{validate();check(await db.auth.signInWithPassword({email:email.value.trim(),password:pw.value}));await refresh(true)});btn(s,'Skapa konto',async()=>{validate();if(pw.value.length<6)throw Error('Välj minst sex tecken.');let r=check(await db.auth.signUp({email:email.value.trim(),password:pw.value,options:{emailRedirectTo:location.href.split('#')[0]}}));if(r.session)await refresh(true);else msg.textContent='Bekräfta din e-postadress och logga sedan in.'},'secondary');btn(s,'Glömt lösenord?',async()=>{if(!email.value.includes('@'))throw Error('Ange din e-postadress.');check(await db.auth.resetPasswordForEmail(email.value.trim(),{redirectTo:new URL('./',location.href).href}));msg.textContent='Om kontot finns skickas en återställningslänk.'},'secondary')}
const applies=(t,id)=>Array.isArray(t.child_ids)?t.child_ids.includes(id):(!t.assigned_child||t.assigned_child===id);
function draw(){if(!data)return;root.replaceChildren();let {me,tasks,entries,people,rules,disps,ready,admin}=data,children=people.filter(p=>!p.adult),pending=entries.filter(e=>e.status==='pending');let nav=document.querySelector('#nav');nav.replaceChildren();let pages=me.adult?['Hem','Sysslor','Familj','Ekonomi','Mer']:['Hem','Sysslor','Pengar','Mer'];if(!pages.includes(page))page='Hem';for(let p of pages)btn(nav,({Hem:'⌂',Sysslor:'☑',Familj:'♟',Ekonomi:'▤',Pengar:'▤',Mer:'⚙'})[p]+' '+(p==='Mer'?'Inställningar':p),()=>{page=p;editing=false;draw()},p===page?'active':'');
const history=()=>{let s=section('Historik');let f=select(s,'Visa',[['','Alla händelser'],['task','Sysslor'],['basic','Grundsysslor'],['swish','Swish'],['bonus','Bonus'],['deduction','Avdrag'],['correction','Korrigeringar']],filter);f.onchange=()=>{filter=f.value;draw()};for(let e of entries.filter(e=>!filter||e.kind===filter)){let p=el('article',null,s);el('strong',(me.adult?name(e.child)+' · ':'')+e.label,p);el('p',money(e.amount)+' · '+(e.cancelled_at?'Ångrad av barnet':({pending:'Väntar',approved:'Godkänd',rejected:'Nekad'})[e.status]),p,e.amount<0?'negative':'');if(e.requested_amount!=null&&e.requested_amount!==e.amount)el('small','Begärt: '+money(e.requested_amount)+' · Godkänt: '+money(e.amount),p);if(e.review_note)el('small',e.review_note,p);if(e.reversed_at)el('small','Återförd '+new Date(e.reversed_at).toLocaleString('sv-SE'),p);el('small',new Date(e.created_at).toLocaleString('sv-SE'),p);if(me.adult&&['task','basic','bonus','swish'].includes(e.kind)&&e.status!=='pending'&&!e.reversed_at&&!e.cancelled_at&&!(e.kind==='swish'&&e.status==='rejected'))btn(p,'Ångra beslut',async()=>{if(confirm(e.kind==='swish'?'Återför endast om Swish inte skickats eller har återbetalats. Fortsätta?':'Ångra beslutet och korrigera saldot?'))await rpc('hp4_undo',{eid:e.id})},'secondary')}};
const disp=(id,p=root)=>{
 let r=rules.find(x=>x.child===id),s=section('Plumpar och dispenser',p);
 el('strong',`${r?.counter??0} av ${r?.threshold??5} plumpar`,s);
 el('p',`Avdrag vid gränsen: ${money(r?.fee??50)}`,s);
 if((r?.counter??0)+1>=(r?.threshold??5))el('p','Nästa plump kan ge avdrag.',s,'warning');
 let today=new Date(day()+'T12:00:00Z');let monday=new Date(today);monday.setUTCDate(today.getUTCDate()-((today.getUTCDay()+6)%7));
 let w=section('Veckans grundsysslor',p);
 for(let i=0;i<7;i++){
  let date=new Date(monday);date.setUTCDate(monday.getUTCDate()+i);let d=date.toISOString().slice(0,10);
  let z=disps.find(x=>x.child===id&&x.day===d);let rows=entries.filter(x=>x.child===id&&x.day===d&&x.kind==='basic'&&['pending','approved'].includes(x.status));
  let card=el('article',null,w);el('strong',['Måndag','Tisdag','Onsdag','Torsdag','Fredag','Lördag','Söndag'][i]+' '+d,card);
  el('p',z?(z.special?'Särskild dispens – ingen plump':'● Plump · '+(z.note||'Vanlig dispens')):d>day()?'Kommande':rows.length?rows.length+' klarmarkerade sysslor': 'Inga klarmarkeringar',card,z&&!z.special?'warning':'');
  for(let row of rows)el('small','✓ '+row.label,card);
 }
 for(let z of disps.filter(z=>z.child===id).sort((a,b)=>b.day.localeCompare(a.day)).slice(0,7))el('small',`${z.day} · ${z.special?'Särskild dispens':'Plump'} ${z.note||''}`,s);
};
const chores = basic => {
  const panel = section(basic ? 'Dagens grundsysslor' : 'Tjäna extra pengar');
  const grid = el('div', null, panel, 'tiles');
  const waiting = pending.filter(entry => entry.child === me.id && entry.kind === (basic ? 'basic' : 'task'));
  const list = tasks.filter(task => (task.active && !!task.basic === basic && applies(task,me.id) && (!basic || (task.weekdays || [1,2,3,4,5,6,7]).includes(((new Date(day()+'T12:00:00Z').getUTCDay()+6)%7)+1)))
    || waiting.some(entry => entry.task_id === task.id));
  const missing = waiting.filter(entry => !tasks.some(task => task.id === entry.task_id));
  if (missing.length) list.push({ name: 'Tidigare sysslor', emoji: '⏳', active: false });
  if (!list.length) el('p', 'Inga sysslor ännu.', panel);
  if (!basic) {
    el('p', `Totalt väntar ${money(waiting.reduce((sum, entry) => sum + entry.amount, 0))} för ${waiting.length} registreringar.`, panel);
  }
  for (const task of list) {
    const rows = task.id ? waiting.filter(entry => entry.task_id === task.id) : missing;
    const card = el('article', null, grid);
    el('strong', task.emoji + ' ' + task.name, card);
    if (task.active && !basic) el('h3', money(task.child_amounts?.[me.id] ?? task.amount) + ' per gång', card, 'accent');
    const done = basic && entries.some(entry => entry.task_id === task.id && entry.day === day()
      && entry.kind === 'basic' && ['pending', 'approved'].includes(entry.status));
    if (task.active && !!task.basic === basic && applies(task,me.id) && (!basic || (task.weekdays || [1,2,3,4,5,6,7]).includes(((new Date(day()+'T12:00:00Z').getUTCDay()+6)%7)+1)) && (!done || registrations.get(task.id)?.until > Date.now())) {
      registrationButton(card, task, done);
    } else if (done && !rows.length) {
      el('p', '✓ Klar', card);
    }
    for (const row of rows) {
      const item = el('div', null, card, 'pending-item');
      el('small', '⏳ ' + money(row.amount) + ' väntar på godkännande.', item);
      btn(item, 'Ångra registrering', () => rpc('hp_cancel_task', { e: row.id }), 'secondary');
    }
    if (rows.length) {
      const total = rows.reduce((sum, row) => sum + row.amount, 0);
      el('small', `${rows.length} ${rows.length === 1 ? 'registrering' : 'registreringar'} · ${money(total)} väntar.`, card);
    }
  }
};
const swish=()=>{let s=section('Begär Swish');if(!ready){el('p','🔒 Grundsysslorna måste godkännas först.',s);return}let a=field(s,'Belopp i kr','number');btn(s,'Begär Swish',()=>{let n=num(a);if(n>balance(me.id))throw Error('Beloppet överstiger ditt saldo.');return rpc('withdraw',{a:n})})};
if(page==='Hem'){el('h1','Hej '+me.name+'! 👋');let s=section(me.adult?'Familjens tillgängliga saldo':'Dina pengar');el('div',money(me.adult?children.reduce((a,p)=>a+balance(p.id),0):balance(me.id)),s,'balance');if(me.adult){el('p',pending.length+' väntar på dig',s);let q=section('Att hantera');if(!pending.length)el('p','Allt är klart!',q);for(let e of pending){let p=el('article',null,q);el('strong',name(e.child)+' · '+e.label+' · '+money(Math.abs(e.amount)),p);if(e.kind==='swish'){swishControls(p,e,me,admin)}else{if(e.kind==='task'){let amount=field(p,'Godkänt belopp i kr','number',e.amount),note=field(p,'Motivering (valfri)');btn(p,'Godkänn',()=>rpc('hp_review_amount',{e:e.id,a:num(amount,0),n:note.value}));}else btn(p,'Godkänn',()=>rpc('review',{e:e.id,ok:true}));btn(p,'Neka',()=>rpc('review',{e:e.id,ok:false}),'secondary')}}let f=section('Mina barn');for(let p of children){let a=el('article',null,f);el('strong',p.name+' · '+money(balance(p.id)),a);btn(a,'Visa inställningar',()=>{page='Familj';draw()},'secondary')}}else{swish();chores(true);chores(false);disp(me.id)}}
if(page==='Sysslor'){if(!me.adult){chores(true);chores(false)}else{let s=section('Hantera sysslor');for(let t of [...tasks,{name:'',emoji:'⭐',amount:'',active:true}]){let p=el('article',null,s,'task-editor');el('h3',t.id?t.name:'Ny syssla',p);let emoji=field(p,'Emoji','text',t.emoji),n=field(p,'Namn','text',t.name),a=field(p,'Standardersättning i kr','number',t.amount),b=field(p,'Grundsyssla','checkbox');b.checked=!!t.basic;b.parentElement.classList.add('task-check');let group=el('div',null,p,'task-children');el('h4','Vilka barn gäller sysslan?',group);let all=field(group,'Alla barn (även framtida)','checkbox');all.parentElement.classList.add('task-check');all.checked=t.child_ids==null&&!t.assigned_child;let rows=children.filter(x=>x.state==='active').map(x=>{let r=el('div',null,group,'task-child-row');let c=field(r,x.name,'checkbox');c.parentElement.classList.add('task-check');c.checked=applies(t,x.id);let price=field(r,'','number',t.child_amounts?.[x.id]??'');price.setAttribute('aria-label','Ersättning i kronor för '+x.name);price.parentElement.classList.add('task-price');el('span','kr',r);return {x,c,price}});let hint=el('small','Tomt belopp = standardersättning.',group);let dayBox=el('div',null,p,'task-days-box');el('h4','Veckodagar',dayBox);let dayGrid=el('div',null,dayBox,'task-days');let sync=()=>{a.disabled=b.checked;dayBox.hidden=!b.checked;hint.hidden=b.checked;group.classList.toggle('is-basic',b.checked);for(let r of rows){r.c.disabled=all.checked;r.price.disabled=b.checked||(!all.checked&&!r.c.checked);r.price.placeholder=a.value||'0';}};all.onchange=sync;b.onchange=sync;a.addEventListener('input',sync);for(let r of rows)r.c.onchange=sync;let weekdays=[1,2,3,4,5,6,7].map((d,i)=>{let c=field(dayGrid,['Mån','Tis','Ons','Tor','Fre','Lör','Sön'][i],'checkbox');c.checked=(t.weekdays||[1,2,3,4,5,6,7]).includes(d);return c});sync();btn(p,t.id?'Spara':'Lägg till',async()=>{if(!n.value.trim())throw Error('Ange namn.');let v={family:me.family,name:n.value.trim(),emoji:emoji.value,amount:b.checked?0:num(a,0),basic:b.checked,assigned_child:null,child_ids:all.checked?null:rows.filter(r=>r.c.checked).map(r=>r.x.id),child_amounts:b.checked?{}:Object.fromEntries(rows.filter(r=>(all.checked||r.c.checked)&&r.price.value.trim()).map(r=>[r.x.id,num(r.price,0)])),weekdays:weekdays.flatMap((c,i)=>c.checked?[i+1]:[])};if(b.checked&&!v.weekdays.length)throw Error('Välj minst en veckodag.');check(await(t.id?db.from('tasks').update(v).eq('id',t.id):db.from('tasks').insert(v)));editing=false;await refresh(true)});if(t.id)btn(p,t.active?'Dölj':'Visa',async()=>{check(await db.from('tasks').update({active:!t.active}).eq('id',t.id));await refresh(true)},'secondary')}}}
if(page==='Familj'&&me.adult){let s=section('Familj');btn(s,'+ Skapa barnkonto',createChildDialog);if(admin)btn(s,'Bjud in ytterligare förälder',async()=>{const code=check(await db.rpc('hp_invite_parent'));const d=showDialog('Engångskod för förälder');const x=field(d,'Föräldrakod','text',code);x.readOnly=true;btn(d,'Stäng',()=>d.close(),'secondary')},'secondary');btn(s,'Skapa engångskod för barn',async()=>{let c=check(await db.rpc('invite'));let x=field(s,'Kopiera familjekoden','text',c);x.readOnly=true});for(let p of children){let a=section(p.name+' · '+money(balance(p.id)));childControls(a,p);let r=rules.find(x=>x.child===p.id),m=select(a,'Villkor för Swish-utbetalning',[['daily','Dagens grundsysslor'],['weekly','Veckans grundsysslor'],['percent','80 % av veckan'],['off','Inget krav']],r?.mode||'daily');el('small','Bestämmer vilka grundsysslor som måste vara godkända innan barnet kan begära Swish.',a);btn(a,'Spara regel',()=>rpc('set_rule',{u:p.id,m:m.value,skip:false}));let l=field(a,'Dispensgräns i dagar','number',r?.threshold??5),f=field(a,'Avdrag i kr','number',r?.fee??50),n=field(a,'Anledning (valfri)');btn(a,'Spara dispensgräns',()=>rpc('disp_settings',{u:p.id,l:num(l),a:num(f,0)}));btn(a,'Vanlig dispens idag',()=>rpc('dispense',{u:p.id,s:false,n:n.value}));btn(a,'Särskild dispens idag',()=>rpc('dispense',{u:p.id,s:true,n:n.value}),'secondary');btn(a,'Ångra senaste dispens',()=>rpc('undo_dispense',{u:p.id}),'secondary');disp(p.id,a)}}
if(page==='Ekonomi'||page==='Pengar'){if(me.adult){let s=section('Ge bonus');if(!children.length)el('p','Lägg till ett barn först.',s);else{let u=select(s,'Välj barn',[['','Välj barn'],...children.map(p=>[p.id,p.name])]),a=field(s,'Belopp i kr','number'),n=field(s,'Anledning');btn(s,'Ge bonus',()=>{if(!u.value)throw Error('Välj barn.');return rpc('bonus',{u:u.value,a:num(a),n:n.value||'Bonus 🎁'})})}}else swish();history()}
if(page==='Mer'){let s=section('Inställningar');let t=select(s,'Tema',[['dark','Mörkt'],['light','Ljust'],['auto','Automatiskt']],localStorage.getItem('hp-theme')||'dark');t.onchange=()=>{localStorage.setItem('hp-theme',t.value);theme()};btn(s,'Logga ut',logout,'secondary');el('small','Hemmapengen 4.0.3 · Dark Orange (test)',s);if(me.adult)familyControls(me,people,admin)}}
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
    button.textContent = state.saving ? 'Sparar…' : registered ? '✓ Registrerat!' : 'Jag har gjort det';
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
      msg.textContent = '✓ Registrerat!';
      setTimeout(() => {
        if (state.until > Date.now()) return;
        if (msg.textContent === '✓ Registrerat!') msg.textContent = '';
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

function swishControls(panel, entry, me, admin) {
  if (!entry.swish_claimed_by) {
    btn(panel, 'Reservera för Swish', () => rpc('hp_claim_swish', { e: entry.id }));
    btn(panel, 'Neka', () => rpc('review', { e: entry.id, ok: false }), 'secondary');
    return;
  }
  const own = entry.swish_claimed_by === me.id;
  el('p', own ? 'Reserverad för dig. Skicka via Swish och markera sedan som betald.'
    : 'Reserverad av ' + (data.people.find(p => p.id === entry.swish_claimed_by)?.name || 'en annan förälder') + '.', panel);
  if (own) {
    btn(panel, 'Markera betald', async () => {
      if (confirm('Har du redan skickat pengarna via Swish?')) await rpc('review', { e: entry.id, ok: true });
    });
  }
  if (own || admin) {
    btn(panel, 'Släpp reservation', async () => {
      if (confirm('Släpp reservationen endast om ingen Swish har skickats och ingen utbetalning pågår. Fortsätta?')) {
        await rpc('hp_release_swish', { e: entry.id });
      }
    }, 'secondary');
  }
}

const stateLabel = { active: 'Aktivt', inactive: 'Inaktiverat', closed: 'Avslutat' };

function pendingDetails(panel, pending, people) {
  for (const [title, matches] of [
    ['Väntande sysslor', e => e.kind === 'task' || e.kind === 'basic'],
    ['Väntande Swish-utbetalningar', e => e.kind === 'swish'],
  ]) {
    const rows = pending.filter(matches);
    el('h3', title, panel);
    const total = rows.reduce((sum, entry) => sum + Math.abs(entry.amount), 0);
    el('p', rows.length ? `${rows.length} st · ${money(total)}` : 'Inga väntande.', panel);
    for (const entry of rows) {
      const person = people?.find(p => p.id === entry.child);
      const reservation = entry.swish_claimed_by ? ' · Reserverad för utbetalning' : '';
      el('small', (person ? person.name + ' · ' : '') + entry.label + ' · ' + money(Math.abs(entry.amount)) + reservation, panel);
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
  el('p', stateLabel[child.state], panel);
  const pending = data.entries.filter(e => e.child === child.id && e.status === 'pending');
  pendingDetails(panel, pending);
  const input = field(panel, 'Barnets namn', 'text', child.name);
  btn(panel, 'Spara namn', () => {
    if (!input.value.trim()) throw Error('Ange barnets namn.');
    return rpc('hp_edit_child', { u: child.id, n: input.value.trim() });
  });
  if (child.state === 'closed') return;
  btn(panel, child.state === 'active' ? 'Inaktivera konto' : 'Återaktivera konto', async () => {
    const target = child.state === 'active' ? 'inactive' : 'active';
    if (target === 'inactive' && !confirm('Inaktivera ' + child.name + '? Saldo och historik sparas.')) return;
    await rpc('hp_edit_child', { u: child.id, target_state: target });
  }, 'secondary');
  btn(panel, 'Avsluta konto', () => {
    const dialog = showDialog('Avsluta ' + child.name + 's konto');
    const booked = data.entries.filter(e => e.child === child.id && e.status === 'approved').reduce((sum, e) => sum + e.amount, 0);
    el('p', 'Saldo: ' + money(booked) + ' · Tillgängligt: ' + money(balance(child.id)), dialog);
    pendingDetails(dialog, data.entries.filter(e => e.child === child.id && e.status === 'pending'));
    el('p', 'Barnet förlorar tillgången till familjen permanent. Saldo och historik sparas. E-postadressen kan användas för ett nytt konto med nytt saldo. Föräldrar kan fortsätta hantera väntande ärenden.', dialog);
    btn(dialog, 'Avbryt', () => dialog.close(), 'secondary').focus();
    dialogButton(dialog, 'Avsluta permanent', async () => {
      await rpc('hp_edit_child', { u: child.id, target_state: 'closed' });
      dialog.close();
    }, 'danger');
  }, 'danger');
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
  const panel = section('Hantera familjen');
  for (const person of people.filter(person => person.adult)) {
    const card = el('article', null, panel);
    el('strong', person.name + ' · ' + stateLabel[person.state], card);
    if (person.id === me.id && admin) el('small', 'Huvudadministratör', card);
    if (!admin || person.id === me.id || person.state !== 'active') continue;
    btn(card, 'Överför huvudadministratörsrollen', async () => {
      if (confirm('Överför huvudadministratörsrollen till ' + person.name + '?')) {
        await rpc('hp_manage_parent', { u: person.id, action: 'transfer' });
      }
    }, 'secondary');
    btn(card, 'Avsluta föräldrakonto', async () => {
      if (confirm('Avsluta ' + person.name + 's tillgång till familjen permanent?')) {
        await rpc('hp_manage_parent', { u: person.id, action: 'close' });
      }
    }, 'danger');
  }
  if (!admin) return;
  btn(panel, 'Bjud in förälder', async () => {
    const code = check(await db.rpc('hp_invite_parent'));
    const dialog = showDialog('Engångskod för förälder');
    el('p', 'Ge koden till den person du vill bjuda in. Koden gäller i 24 timmar. Föräldern skapar en egen inloggning och anger koden vid anslutning.', dialog);
    const input = field(dialog, 'Föräldrakod', 'text', code);
    input.readOnly = true;
    input.select();
    btn(dialog, 'Stäng', () => dialog.close(), 'secondary');
  });
  btn(panel, 'Exportera familjens historik', exportFamily, 'secondary');
  btn(panel, 'Radera hela familjekontot', async () => {
    const summary = check(await db.rpc('hp_family_summary'));
    const dialog = showDialog('Radera hela familjekontot');
    el('p', 'Åtgärden kan inte ångras. Alla familjens uppgifter och inloggningar raderas. Verkliga pengar och redan genomförda Swish-betalningar påverkas inte.', dialog, 'warning');
    el('h3', 'Saldon', dialog);
    for (const person of summary.members) {
      el('p', person.name + ' · ' + money(person.balance) + ' · ' + money(person.available) + ' tillgängligt', dialog);
    }
    pendingDetails(dialog, summary.pending, summary.members);
    dialogButton(dialog, 'Exportera historik', exportFamily, 'secondary');
    const password = field(dialog, 'Bekräfta ditt lösenord', 'password');
    password.autocomplete = 'current-password';
    const word = field(dialog, 'Skriv RADERA för att bekräfta');
    btn(dialog, 'Avbryt', () => dialog.close(), 'secondary').focus();
    dialogButton(dialog, 'Radera permanent', async () => {
      if (!password.value || word.value !== 'RADERA') throw Error('Ange lösenordet och skriv RADERA.');
      const session = check(await db.auth.getSession()).session;
      if (!session) throw Error('Logga in igen.');
      const response = await fetch(PROJECT_URL + '/functions/v1/hp-delete-family', {
        method: 'POST',
        headers: { apikey: PUBLIC_KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: password.value, confirmation: word.value, summary }),
      });
      password.value = '';
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.deleted) throw Error(result?.message || 'Familjen kunde inte raderas.');
      dialog.close();
      await db.auth.signOut({ scope: 'local' });
      resetView();
      msg.textContent = 'Familjen har raderats.';
    }, 'danger');
  }, 'danger');
}

function theme(){let t=localStorage.getItem('hp-theme')||'dark';document.documentElement.dataset.theme=t==='auto'?(matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):t}theme();matchMedia('(prefers-color-scheme: light)').addEventListener('change',theme);root.addEventListener('input',()=>{editing=true});root.addEventListener('focusout',()=>{setTimeout(()=>{if(!root.contains(document.activeElement)||!['INPUT','SELECT','TEXTAREA'].includes(document.activeElement.tagName)){editing=false;schedule()}},150)});document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});window.addEventListener('online',()=>refresh());window.addEventListener('offline',()=>{document.querySelector('#connection').textContent='● Offline'});setInterval(()=>{if(!document.hidden&&(data||uid))refresh()},8000);db.auth.onAuthStateChange((event)=>{if(event==='PASSWORD_RECOVERY'){recovering=true;setTimeout(()=>{root.replaceChildren();document.querySelector('#nav').replaceChildren();let s=section('Nytt lösenord'),p=field(s,'Nytt lösenord','password');btn(s,'Spara lösenord',async()=>{if(p.value.length<6)throw Error('Minst sex tecken.');check(await db.auth.updateUser({password:p.value}));recovering=false;editing=false;await refresh(true)})},0)}else if(event==='SIGNED_OUT'){recovering=false;setTimeout(resetView,0)}});refresh(true);if ('serviceWorker' in navigator) {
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
 const d=showDialog('Skapa barnkonto');
 el('p','Använd barnets egen e-postadress med tillåtelse. Kontot aktiveras direkt. Barnet kan sedan ändra lösenordet.',d);
 const n=field(d,'Barnets namn'),e=field(d,'E-post','email'),p=field(d,'Tillfälligt lösenord','password');p.autocomplete='new-password';
 btn(d,'Avbryt',()=>d.close(),'secondary');
 dialogButton(d,'Skapa barnkonto',async()=>{
 if(!n.value.trim()||!e.value.includes('@')||p.value.length<8)throw Error('Ange namn, e-post och minst åtta tecken i lösenordet.');
 const session=check(await db.auth.getSession()).session;if(!session)throw Error('Logga in igen.');
 const r=await fetch(PROJECT_URL+'/functions/v1/hp-create-child',{method:'POST',headers:{Authorization:'Bearer '+session.access_token,apikey:PUBLIC_KEY,'Content-Type':'application/json'},body:JSON.stringify({name:n.value.trim(),email:e.value.trim(),password:p.value})});
 const result=await r.json();if(!r.ok)throw Error(result.message||'Kontot kunde inte skapas.');
 p.value='';d.close();await refresh(true);msg.textContent='Barnkontot är skapat.';
 });
}
