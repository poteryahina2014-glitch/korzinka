(function(){
const EMOJIS=["🛒","🥛","🍞","🧀","🥚","🍗","🥩","🐟","🍎","🍌","🥕","🥔","🍅","🧅","🍝","🍚","☕","🍵","🍫","🍪","🧃","🍷","🧈","🫒","🧂","🍯","🐱","🐶","🦴","🧻","🧼","🧽","🧴","🪥","🧹","🧺","🔋","💊","🍼","📦"];
const $=s=>document.querySelector(s);
const main=$("#main");
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const ls={get(k,d){try{const v=localStorage.getItem("korzinka:"+k);return v==null?d:JSON.parse(v)}catch(e){return d}},set(k,v){try{localStorage.setItem("korzinka:"+k,JSON.stringify(v))}catch(e){}}};

// украшения не догрузились (motion.js, themes.js, vid.js) — список работает без них
if(!window.MO){const no=()=>{};window.MO={before:no,after:no,opened:no,closed:no,asked:no,toastIn:no,toastOut:el=>el.remove(),placeSliders:no};document.documentElement.classList.add("nomo")}
if(!window.Themes)window.Themes={fromUser(){},picker:()=>"",wire(){}};
if(!window.VID)window.VID={bar:()=>"#ffdc1f"};

// обёртка offline.js: без интернета отвечает из снимка на устройстве и копит правки
const sb=OFF.client(o=>supabase.createClient(CONFIG.url,CONFIG.key,o),Object.assign(OFF_KORZ,{uid:()=>user?user.id:null,say:t=>toast(t,4000),reload:()=>load()}));
const COLS=["groups","items","stores"];
const TBL={groups:"k_groups",stores:"k_stores",items:"k_items",ny:"k_ny"};   // ny — новогодняя страничка (ny.js), не в COLS: нет таблицы — остальное работает
// columns each table accepts; the app keeps camelCase names, the base uses snake_case
const FIELDS={
  groups:["name","emoji","order"],
  stores:["name","emoji","url","searchUrl","order"],
  items:["name","note","groupId","storeId","emoji","image","price","need","inCart","oneOff","history","norm","checkEvery","stock","checkedAt","qty"],
  ny:["year","kind","name","emoji","section","list","order"],
};
// qty = how many units to buy; the column comes from 002_qty.sql — until it is run, the app just doesn't send it
let noQty=false;
const MAP={groupId:"group_id",storeId:"store_id",inCart:"in_cart",oneOff:"one_off",checkEvery:"check_every",checkedAt:"checked_at",searchUrl:"search_url",order:"ord"};
const UNMAP=Object.fromEntries(Object.entries(MAP).map(([a,b])=>[b,a]));
function fromRow(r){
  const o={};
  for(const [k,v] of Object.entries(r)){
    if(k==="id"||k==="user_id"||k==="created_at"||k==="updated_at")continue;
    const kk=UNMAP[k]||k;
    o[kk]=kk==="checkedAt"?(v?Date.parse(v):null):kk==="price"?+v:(kk==="groupId"||kk==="storeId")?(v||""):v;
  }
  return o;
}
function toRow(col,o){
  const r={};
  for(const k of FIELDS[col]){
    if(!(k in o)||(k==="qty"&&noQty))continue;const v=o[k];
    if(k==="checkedAt")r.checked_at=v?new Date(v).toISOString():null;
    else if(k==="groupId"||k==="storeId")r[MAP[k]]=v||null;
    else r[MAP[k]||k]=v;
  }
  return r;
}

let S={groups:{},items:{},stores:{},ny:{}};let nyOk=false;
const mode="remote";
let user=null;
let loaded={groups:false,items:false,stores:false};
// photos are stored right in the item row as a small jpeg
const assets={upload:async blob=>({id:await new Promise((res,rej)=>{const fr=new FileReader();fr.onload=()=>res(fr.result);fr.onerror=rej;fr.readAsDataURL(blob)})}),delete:async()=>{}};
const imgSrc=v=>String(v||"").startsWith("data:")?v:"";
let storeFilter=ls.get("storeFilter","all");
let groupBy=ls.get("groupBy","cat");
const DAY=864e5;
let tab=["buy","cat","stock"].includes(ls.get("tab","buy"))?ls.get("tab","buy"):"buy", view=ls.get("view","list"), query="";
let collapsed=new Set(ls.get("collapsed",[]));
let quickGroup=ls.get("quickGroup",null);

/* ---------- storage: the screen first, then the queue on the device, then Supabase (порядок записей держит offline.js) ---------- */
function fail(e){if(e&&e.offline)return toast(e.message,4000);console.error(e);toast("Не удалось сохранить"+(e&&e.message?": "+e.message:" — проверьте интернет"));load()}
const newId=()=>crypto.randomUUID();
const done=r=>{if(r.error)throw r.error};

function put(col,id,data){
  S[col][id]=data;render();
  return sb.from(TBL[col]).insert({id,...toRow(col,data)}).then(done).catch(fail);
}
function patch(col,id,p){
  const cur=S[col][id];if(!cur)return Promise.resolve();
  // ушёл из списка или только встал в него — прежнее количество с 🎄 уже ни при чём
  if(col==="items"&&"need" in p&&!("note" in p)&&!(p.need&&cur.need)&&KOL.amt(cur))p={...p,note:KOL.own(cur.note)};
  S[col][id]=Object.assign({},cur,p);render();
  return sb.from(TBL[col]).update(toRow(col,p)).eq("id",id).then(done).catch(fail);
}
function del(col,id){
  delete S[col][id];render();
  return sb.from(TBL[col]).delete().eq("id",id).then(done).catch(fail);
}

// Показать таблицы (строки базы: с сервера или из снимка на устройстве, поверх — ещё не отправленное)
let settled=0;     // купленное вниз — при открытии (снимок, потом свежее из базы), дальше — как раньше, при смене вкладки
function show(t,net){
  const ir=t.k_items;noQty=!!ir.length&&!("qty" in ir[0]);
  COLS.forEach(c=>{const o={};t[TBL[c]].forEach(r=>o[r.id]=fromRow(r));S[c]=o;loaded[c]=true});
  Object.keys(S.ny).forEach(k=>delete S.ny[k]);if(nyOk)t.k_ny.forEach(r=>S.ny[r.id]=fromRow(r));
  if(!settled||(net&&settled<2&&!OFF.made()))settle();
  settled=Math.max(settled,net?2:1);
  render();
}
async function fromDevice(){
  if(!await OFF.has(TBL.items))return false;
  for(let m;;){
    m=OFF.made();const t=await OFF.overlay(),ny=await OFF.has(TBL.ny);
    if(m!==OFF.made())continue; // пока читали, что-то нажали — перечитать
    if(!user)return true;
    nyOk=ny;show(t);return true;
  }
}
// одновременно — только одна загрузка; попросили ещё раз — повторим после неё
let running=null,again=false;
function load(){
  if(running){again=true;return running}
  running=(async()=>{do{again=false;await loadOnce()}while(again&&user)})().finally(()=>{running=null;unsentMark()});
  return running;
}
async function loadOnce(){
  if(!user)return;
  // сразу — то, что запомнено на устройстве: в магазине со слабой связью не ждать
  if(!loaded.items)await fromDevice();
  await OFF.sync();
  for(let n=0;n<4&&user&&!OFF.off;n++){
    const v=OFF.ver(),m=OFF.made();
    const rs=await Promise.all([...COLS,"ny"].map(c=>OFF.plain(TBL[c]).select("*")));
    if(OFF.off)break;
    const bad=rs.slice(0,COLS.length).find(r=>r.error);
    if(bad)return loadBad(bad.error);
    const t={};COLS.forEach((c,i)=>t[TBL[c]]=rs[i].data);
    const ny=rs[COLS.length];t.k_ny=ny.error?null:ny.data;
    OFF.put(t,v);
    const all=await OFF.overlay(t);
    if((v!==OFF.ver()||m!==OFF.made())&&n<3)continue; // пока грузили, что-то нажали или отправили — это уже старое
    if(!user)return;
    if(!ny.error)nyOk=true;else if(noTable(ny.error)||!nyOk){nyOk=false;if(tab==="ny")tab="buy"}
    show(all,true);return;
  }
  if(!user)return;
  if(!loaded.items&&!await fromDevice()){
    main.innerHTML=`<div class="empty"><b>Нет связи</b><p>Первый раз нужен интернет, потом откроется и без него.</p><button class="btn" id="retry">Повторить</button></div>`;
    $("#retry").onclick=()=>load();
  }
}
const noTable=e=>/42P01|PGRST205/.test(e&&e.code||"")||/does not exist|schema cache/i.test(e&&e.message||"");
function loadBad(e){
  const why=e&&e.message||"";console.error(e);
  // уже загружено — экран не трогать (сообщение «Не удалось сохранить» не перебивать), перечитаем при возвращении в приложение
  if(loaded.items){if(!$(".toast"))toast("Не удалось обновить: "+why);return}
  // совет про SQL — только если таблиц правда нет
  main.innerHTML=noTable(e)?`<div class="empty"><b>База ещё не готова</b>Нужно один раз запустить файл 001_korzinka.sql в Supabase → SQL Editor.</div>`
    :`<div class="empty"><b>Не удалось загрузить</b><p>${esc(why)}</p><button class="btn" id="retry">Повторить</button></div>`;
  const r=$("#retry");if(r)r.onclick=()=>load();
}
let channel=null;
function listen(){
  if(channel)return;
  channel=sb.channel("korzinka");
  // изменение с другого устройства — в снимок, а экран — из снимка вместе с ещё не отправленным: свои нажатия не откатываются
  let t=0;
  [...COLS,...(nyOk?["ny"]:[])].forEach(c=>channel.on("postgres_changes",{event:"*",schema:"public",table:TBL[c]},async p=>{
    const gone=p.eventType==="DELETE";
    await OFF.got(TBL[c],(gone?p.old:p.new).id,gone?null:p.new);
    clearTimeout(t);t=setTimeout(()=>user&&fromDevice(),60);
  }));
  channel.subscribe();
}
// у кнопки-значка при наведении — подсказка с её названием (из aria-label)
document.addEventListener("mouseover",e=>{const b=e.target.closest&&e.target.closest("button[aria-label],a[aria-label]");if(b&&!b.title)b.title=b.getAttribute("aria-label")});
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&user)load()});

/* ---------- sign-in: the same account as in «Задачи» ---------- */
function renderLogin(msg="",err=false){
  $("#top").hidden=true;$("#share").hidden=true;
  main.innerHTML=`<form class="acard" id="login" style="margin-top:40px;align-items:stretch;text-align:left">
    <h2 style="text-align:center">🧺 Корзинка</h2>
    <p class="qty" style="margin:0;text-align:center">Вход тот же, что в приложении «Задачи».</p>
    <div class="fld"><label for="email">Почта</label><input id="email" type="email" autocomplete="email" required></div>
    <div class="fld"><label for="pass">Пароль</label><input id="pass" type="password" autocomplete="current-password" required></div>
    <button class="btn pri" type="submit" style="justify-content:center">Войти</button>
    ${msg?`<p class="qty" style="margin:0;${err?"color:var(--danger)":""}">${esc(msg)}</p>`:""}
  </form>`;
  $("#login").addEventListener("submit",async e=>{
    e.preventDefault();
    const {error}=await sb.auth.signInWithPassword({email:$("#email").value.trim(),password:$("#pass").value});
    if(error)renderLogin(/invalid login/i.test(error.message)?"Неверная почта или пароль":error.message,true);
  });
}
sb.auth.onAuthStateChange((ev,session)=>{
  if(ev==="SIGNED_OUT"){OFF.signedOut();return setUser(null)}
  // вход истёк, а связи нет: supabase отвечает «никого» — остаёмся с тем, кто вошёл на этом устройстве
  setUser(session?session.user:OFF.savedUser());
});
function setUser(u){
  const was=user&&user.id;user=u||null;
  if(!user){tab=tab==="ny"?"buy":tab;NY.show(false);Object.keys(S.ny).forEach(k=>delete S.ny[k]);nyOk=false;loaded={groups:false,items:false,stores:false};renderLogin();return}
  $("#top").hidden=false;Themes.fromUser(user);
  if(was!==user.id)setTimeout(()=>load().finally(listen),0);
}

/* ---------- settings: notifications, import, sign out ---------- */
const pushOk=()=>"serviceWorker" in navigator&&"PushManager" in window&&"Notification" in window;
const b64key=s=>Uint8Array.from(atob((s+"=".repeat((4-s.length%4)%4)).replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
async function pushSub(){if(!pushOk())return null;const reg=await navigator.serviceWorker.getRegistration();return reg?reg.pushManager.getSubscription():null}
async function settingsModal(){
  const sub=await pushSub(),on=!!sub&&Notification.permission==="granted";
  const {data:pref}=await sb.from("prefs").select("korz_time").maybeSingle();
  if(pref&&pref.korz_time)ls.set("korzTime",pref.korz_time);
  const t=String((pref&&pref.korz_time)||ls.get("korzTime","10:00")).slice(0,5);
  openModal(`<h2>Настройки</h2>
    <p class="qty" style="margin:0">Вы вошли как <b>${esc(user&&user.email)}</b></p>
    <div class="fld"><label>Тема</label><div class="thmrow">${Themes.picker()}</div></div>
    <div class="fld"><label>Уведомления на этом устройстве</label>
      ${!pushOk()?`<p class="qty" style="margin:0">Этот браузер не умеет уведомления. На телефоне откройте установленное приложение.</p>`
        :on?`<div class="abtns" style="justify-content:flex-start"><button class="btn" id="pTest">Прислать проверочное</button><button class="btn" id="pOff">Выключить</button></div>`
        :`<button class="btn pri" id="pOn" style="align-self:flex-start">Включить уведомления</button>`}
    </div>
    <div class="fld"><label for="kTime">Во сколько напоминать</label><input id="kTime" type="time" value="${t}" style="max-width:140px"></div>
    ${nyOk?`<div class="fld"><label>Раз в год</label><button class="btn" id="nyOpen" style="align-self:flex-start">🎄 Новый год</button></div>`:""}
    <div class="fld"><label>Перенос данных</label><button class="btn" id="imp" style="align-self:flex-start">Загрузить товары из файла</button>
</div>
    <div class="mact"><button class="btn danger left" id="out">Выйти из аккаунта</button><button class="btn pri" data-close>Готово</button></div>`,m=>{
    const q=s=>m.querySelector(s);
    Themes.wire(m,sb,()=>toast("Не удалось сохранить тему в аккаунте: нет связи. На этом устройстве она останется",5000));
    if(q("#nyOpen"))q("#nyOpen").onclick=()=>{closeModal();$("#tabNy").click()};
    if(q("#pOn"))q("#pOn").onclick=pushOn;
    if(q("#pOff"))q("#pOff").onclick=pushOff;
    if(q("#pTest"))q("#pTest").onclick=pushTest;
    q("#kTime").onchange=e=>e.target.value&&savePrefs({korz_time:e.target.value});
    // with something already in Корзинка, ask whether the file replaces it or adds to it
    const pick=m=>{importMode=m;$("#import-file").click()};
    q("#imp").onclick=()=>{
      if(!Object.keys(S.items).length&&!Object.keys(S.groups).length&&!Object.keys(S.stores).length)return pick("replace");
      openModal(`<h2>Загрузить из файла</h2>
        <p class="qty" style="margin:0">Сейчас в Корзинке ${Object.keys(S.items).length} товаров и ${Object.keys(S.groups).length} групп. Что сделать с ними?</p>
        <div class="abtns" style="justify-content:flex-start;flex-wrap:wrap"><button class="btn" id="impAdd">Оставить и добавить новые</button><button class="btn danger" id="impRep">Удалить всё и загрузить файл</button></div>
        <div class="mact"><button class="btn" data-close>Отмена</button></div>`,m2=>{
        m2.querySelector("#impAdd").onclick=()=>{closeModal();pick("add")};
        m2.querySelector("#impRep").onclick=()=>{closeModal();pick("replace")};
      });
    };
    q("#out").onclick=async()=>{
      if(noNet())return;
      const n=await OFF.count();
      if(n&&!await ask(`Не отправлено изменений: ${n}. Они останутся на этом устройстве до следующего входа. Выйти?`,[{v:null,label:"Отмена"},{v:"yes",label:"Выйти"}]))return;
      closeModal();sb.auth.signOut();
    };
  });
}
// то, что без интернета не сделать: сказать честно и ничего не начинать
function noNet(){if(OFF.off)toast("Нет связи — это можно только с интернетом",4000);return OFF.off}
async function savePrefs(row){
  const r=await sb.from("prefs").upsert({user_id:user.id,tz:Intl.DateTimeFormat().resolvedOptions().timeZone,...row});
  if(r.error)fail(r.error);
}
async function pushOn(){
  if(noNet())return;
  if(await Notification.requestPermission()!=="granted"){toast("Без разрешения уведомления не придут");return settingsModal()}
  const reg=await navigator.serviceWorker.ready;
  const sub=await reg.pushManager.getSubscription()||await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64key(CONFIG.vapid)});
  const j=sub.toJSON();
  const r=await sb.from("push_subs").upsert({endpoint:j.endpoint,p256dh:j.keys.p256dh,auth:j.keys.auth,app:"korzinka"},{onConflict:"endpoint"});
  if(r.error)return fail(r.error);
  await savePrefs({});toast("Уведомления включены");settingsModal();
}
async function pushOff(){
  if(noNet())return;
  const sub=await pushSub();
  if(sub){await sb.from("push_subs").delete().eq("endpoint",sub.endpoint);await sub.unsubscribe()}
  settingsModal();
}
async function pushTest(){
  const sub=await pushSub();if(!sub)return;
  try{const r=await fetch(CONFIG.url+"/functions/v1/notify",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({test:sub.endpoint})});
    toast(r.ok?"Отправлено — придёт через пару секунд":"Сервер ответил ошибкой "+r.status)}
  catch(e){toast("Не получилось связаться с сервером")}
}

// file from the old Корзинка (claude.ai): {groups:{id:{…}}, stores:{…}, items:{…}}
let importMode="replace";
$("#import-file").addEventListener("change",async e=>{
  const f=e.target.files[0];e.target.value="";if(!f)return;
  let d;try{d=JSON.parse(await f.text())}catch(_){return toast("Это не файл Корзинки")}
  await OFF.sync();if(noNet())return;
  closeModal();toast("Загружаю…");
  const add=importMode==="add";
  const key=s=>String(s||"").trim().toLowerCase();
  // what is in the base right now — not what this page remembers
  const fromBase=async(t,cols)=>{const r=await OFF.plain(t).select(cols);done(r);return r.data};
  try{
    if(!add)for(const c of ["items","groups","stores"])done(await OFF.plain(TBL[c]).delete().not("id","is",null));
    // when adding: a group/store with the same name is reused, an item already present is skipped
    const byName=async t=>add?Object.fromEntries((await fromBase(t,"id,name")).map(x=>[key(x.name),x.id])):{};
    const have={groups:await byName(TBL.groups),stores:await byName(TBL.stores)};
    const haveItems=new Set(add?(await fromBase(TBL.items,"name")).map(x=>key(x.name)):[]);
    const ids={};
    const rows=col=>Object.entries(d[col]||{}).flatMap(([old,v])=>{
      if(col!=="items"&&have[col][key(v.name)]){ids[old]=have[col][key(v.name)];return []}
      if(col==="items"&&haveItems.has(key(v.name)))return [];
      const id=ids[old]=newId();
      // old files kept qty as text like «1 кг» — only a plain number means «how many to buy»
      if(col==="items"){const {qty,...rest}=v;v=/^\d+$/.test(String(qty??"").trim())?{...rest,qty:+qty}:rest}
      if(col==="items")v={...v,groupId:ids[v.groupId]||"",storeId:ids[v.storeId]||"",image:imgSrc(v.image),history:v.history||[]};
      return [{id,...toRow(col,v)}];
    });
    const g=rows("groups"),s=rows("stores"),it=rows("items");
    const skipped=Object.keys(d.items||{}).length-it.length;
    // defaultToNull:false — a field missing in some rows takes the column default instead of null
    const ins=(t,r)=>OFF.plain(t).insert(r,{defaultToNull:false});
    if(g.length)done(await ins(TBL.groups,g));
    if(s.length)done(await ins(TBL.stores,s));
    // an item never points to a group or store the base does not have
    const gOk=new Set((await fromBase(TBL.groups,"id")).map(x=>x.id)),sOk=new Set((await fromBase(TBL.stores,"id")).map(x=>x.id));
    it.forEach(r=>{if(r.group_id&&!gOk.has(r.group_id))r.group_id=null;if(r.store_id&&!sOk.has(r.store_id))r.store_id=null});
    for(let i=0;i<it.length;i+=200)done(await ins(TBL.items,it.slice(i,i+200)));
    toast(`Загружено: ${it.length} товаров`+(skipped?`, уже были: ${skipped}`:""));load();
  }catch(err){
    console.error(err);load();
    // keep the full reason on screen so it can be read or screenshotted
    const why=[err&&err.message,err&&err.details,err&&err.hint,err&&err.code].filter(Boolean).join("\n")||String(err);
    openModal(`<h2>Не получилось загрузить</h2><p class="qty" style="margin:0">Сделайте, пожалуйста, скриншот этого окна.</p><div class="fld"><textarea class="copy" readonly style="min-height:120px">${esc(why)}</textarea></div><div class="mact"><button class="btn pri" data-close>Закрыть</button></div>`);
  }
});

/* ---------- derived data ---------- */
function groupsSorted(){
  const g=Object.entries(S.groups).map(([id,v])=>({id,...v}));
  g.sort((a,b)=>(a.order??0)-(b.order??0)||String(a.name).localeCompare(b.name,"ru"));
  const hasOrphans=Object.values(S.items).some(it=>!S.groups[it.groupId]);
  if(hasOrphans)g.push({id:"",name:"Без группы",emoji:"📦",order:9999});
  return g;
}
function itemsOf(gid){
  return Object.entries(S.items).map(([id,v])=>({id,...v}))
    .filter(it=>(S.groups[it.groupId]?it.groupId:"")===gid)
    .sort((a,b)=>String(a.name).localeCompare(b.name,"ru"));
}
function storesSorted(){
  return Object.entries(S.stores).map(([id,v])=>({id,...v}))
    .sort((a,b)=>(a.order??0)-(b.order??0)||String(a.name).localeCompare(b.name,"ru"));
}
function inFilter(it){
  if(storeFilter==="all")return true;
  const sid=S.stores[it.storeId]?it.storeId:"";
  return storeFilter==="none"?!sid:sid===storeFilter;
}
function searchUrl(st,name){
  if(!st)return "";
  if(st.searchUrl&&st.searchUrl.includes("{q}"))return st.searchUrl.replace("{q}",encodeURIComponent(name));
  return st.url||"";
}
function safeUrl(u){return /^https?:\/\//i.test(u||"")?u:""}
function allItems(){
  return Object.entries(S.items).map(([id,v])=>({id,...v})).sort((a,b)=>String(a.name).localeCompare(b.name,"ru"));
}
// split items into sections according to the chosen grouping
function buckets(its){
  if(groupBy==="none")return [{key:"none",kind:"none",id:"",name:"",emoji:"",items:its}];
  if(groupBy==="store"){
    const list=storesSorted().map(s=>({key:"s:"+s.id,kind:"store",id:s.id,name:s.name,emoji:s.emoji,url:safeUrl(s.url)}));
    list.push({key:"s:",kind:"store",id:"",name:"Где угодно",emoji:"🛍️"});
    return list.map(b=>({...b,items:its.filter(i=>(S.stores[i.storeId]?i.storeId:"")===b.id)}));
  }
  return groupsSorted().map(g=>({...g,key:"g:"+g.id,kind:"cat",items:its.filter(i=>(S.groups[i.groupId]?i.groupId:"")===g.id)}));
}
// how many units to buy (no fixed unit: packs, kg, bottles — whatever fits the item)
const qtyOf=it=>Math.max(1,Math.round(+it.qty||1));
// количество с 🎄 («300 г»): вместо счётчика; у товара со своим счётом (− 2 +, Заначка) — рядом, в подписи
const amtOf=it=>KOL.on()&&it.need?KOL.amt(it):"";
const amtOnly=it=>qtyOf(it)===1&&!(+it.norm>0)?amtOf(it):"";
function qtyHtml(it){
  const q=qtyOf(it),id=esc(it.id),am=amtOnly(it);
  if(am)return `<div class="stepper qst"><button class="btn" data-act="qty" data-id="${id}" data-d="-1" aria-label="Убрать из списка">−</button><span class="qn amt" aria-label="Сколько купить">${esc(am)}</span></div>`;
  return `<div class="stepper qst"><button class="btn" data-act="qty" data-id="${id}" data-d="-1" aria-label="${q>1?"Меньше":"Убрать из списка"}">−</button><span class="qn" aria-label="Сколько купить">${q}</span><button class="btn" data-act="qty" data-id="${id}" data-d="1" aria-label="Больше">+</button></div>`;
}
function setQty(id,d){
  const it=S.items[id];if(!it)return;
  const q=(it.need?qtyOf(it):0)+d;
  if(q<1){const back=snapshot([id]);unneed(id);toast("Убрано из списка",5000,{label:"Вернуть",fn:back})}
  else patch("items",id,{need:true,qty:q});
}
// запомнить товары как есть; вернуть — то, что изменилось, обратно, удалённый разовый — заново
function snapshot(ids){
  const was=ids.filter(id=>S.items[id]).map(id=>[id,{...S.items[id]}]);
  return ()=>was.forEach(([id,v])=>S.items[id]?patch("items",id,v):put("items",id,v));
}
const cut=s=>s.length>32?s.slice(0,31).trimEnd()+"…":s; // название в сообщении — в одну-две строки
// убрать из списка; разовый товар нигде, кроме списка, не виден — удаляется, как после покупки
function unneed(id){
  if(S.items[id].oneOff)return del("items",id);
  patch("items",id,{need:false,inCart:false,qty:null});
}
function buyText(){
  const lines=[];
  buckets(allItems().filter(it=>it.need&&!it.inCart&&inFilter(it))).forEach(b=>{
    if(!b.items.length)return;
    if(b.kind!=="none"){if(lines.length)lines.push("");lines.push((b.emoji?b.emoji+" ":"")+b.name+":")}
    b.items.forEach(it=>lines.push("• "+it.name+(qtyOf(it)>1?" × "+qtyOf(it):"")+(amtOf(it)?" — "+amtOf(it):"")+(KOL.own(it.note)?" ("+KOL.own(it.note)+")":"")));
  });
  const st=S.stores[storeFilter];
  const head=st?`Купить в ${st.name}:`:storeFilter==="none"?"Купить (где угодно):":"Купить:";
  return lines.length?head+"\n\n"+lines.join("\n"):"";
}

// выбор группы: «Без группы» — последней; sel=null — ничего не выбрано, тогда первая группа
function groupOptions(sel){
  return groupsSorted().filter(g=>g.id).map(g=>`<option value="${esc(g.id)}"${g.id===sel?" selected":""}>${esc(g.emoji||"")} ${esc(g.name)}</option>`).join("")+`<option value=""${sel===""?" selected":""}>Без группы</option>`;
}
// товар с тем же названием (регистр, ё/е и пробелы не важны)
const nameKey=s=>String(s||"").trim().toLowerCase().replace(/ё/g,"е").replace(/\s+/g," ");
// поиск в «Справочнике»: по названию и заметке, лишние пробелы не мешают, слова в любом порядке;
// набрано в английской раскладке («vjkjrj») — ищет и как по-русски («молоко»)
const KB_EN="qwertyuiop[]asdfghjkl;'zxcvbnm,.`",KB_RU="йцукенгшщзхъфывапролджэячсмитьбюе";
const fromEn=s=>[...s].map(c=>{const k=KB_EN.indexOf(c);return k<0?c:KB_RU[k]}).join("");
function found(it,q){
  q=nameKey(q);if(!q)return true;
  const hay=nameKey(it.name+" "+(it.note||""));
  return [q,fromEn(q)].some(v=>v.split(" ").every(w=>hay.includes(w)));
}
const sameName=(name,exceptId)=>allItems().find(i=>i.id!==exceptId&&(i.need||!i.oneOff)&&nameKey(i.name)===nameKey(name));
/* ---------- render ---------- */
function picHtml(it){
  const em=esc(it.emoji||"🛒");
  if(it.image)return `<div class="pic"><img src="${esc(imgSrc(it.image))}" alt="" loading="lazy" onerror="this.replaceWith(document.createTextNode('${em}'))"></div>`;
  return `<div class="pic" aria-hidden="true">${em}</div>`;
}
const editSvg=`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`;

const drafts=new Map();
function render(){
  const au=!!(audit&&audit.on);
  $("#tabBuy").setAttribute("aria-pressed",!au&&tab==="buy");
  $("#tabCat").setAttribute("aria-pressed",!au&&tab==="cat");
  $("#tabStock").setAttribute("aria-pressed",!au&&tab==="stock");
  document.querySelector(".viewsw").style.visibility=(tab==="stock"||tab==="ny"||au)?"hidden":"";
  const ny=!au&&tab==="ny";NY.show(ny);$("#tabNy").setAttribute("aria-pressed",ny);$("#tabNy").hidden=!nyOk||!(ny||NY.season());
  const od=overdue().length;$("#cntStock").hidden=false;$("#cntStock").style.visibility=od?"":"hidden";$("#cntStock").textContent=od;
  $("#vList").setAttribute("aria-pressed",view==="list");
  $("#vTiles").setAttribute("aria-pressed",view==="tiles");
  const needAll=Object.values(S.items).filter(i=>i.need);
  $("#cntBuy").textContent=needAll.filter(i=>!i.inCart).length;
  if(!user||!COLS.every(c=>loaded[c]))return;
  if(storeFilter!=="all"&&storeFilter!=="none"&&!S.stores[storeFilter])storeFilter="all";
  const text=buyText();
  $("#share").hidden=tab!=="buy"||au;
  $("#btnCopy").disabled=!text;
  $("#lnkTg").href="https://t.me/share/url?url="+encodeURIComponent(text||" ");
  $("#lnkWa").href="https://wa.me/?text="+encodeURIComponent(text);
  const left=needAll.filter(i=>!i.inCart&&inFilter(i)).length;
  $("#shareLbl").textContent=left?`Осталось купить: ${left}`:needAll.some(inFilter)?"Всё куплено":"Список пуст";
  $("#btnFinish").hidden=!phone();$("#btnFinish").disabled=!needAll.some(i=>i.inCart&&inFilter(i));
  // don't wipe a stock count the user is typing when a live update arrives
  if(document.activeElement&&document.activeElement.classList.contains("stock-in"))return;
  if(ny&&NY.typing()){NY.side();return}
  const typed=["quickName","saItem","saNorm","saEvery",...[...main.querySelectorAll("[id^=ny-]")].map(x=>x.id)].map(k=>document.getElementById(k)).filter(Boolean)
    .map(x=>({id:x.id,v:x.value,f:x===document.activeElement}));
  // недописанное ждёт, пока поле снова появится: ушла на другую вкладку, свернула блюдо
  typed.forEach(t=>{if(/^(quickName$|ny-)/.test(t.id))t.v?drafts.set(t.id,t.v):drafts.delete(t.id)});
  const mc={screen:au?"audit":tab,view,groupBy,typing:document.activeElement===$("#q")},mw=MO.before(main,mc); // плавность — motion.js
  main.innerHTML=(au?renderAudit():tab==="buy"?renderBuy():tab==="cat"?renderCat():tab==="ny"?NY.html():renderStock());
  typed.forEach(t=>{
    const x=document.getElementById(t.id);if(!x)return;
    if(x.tagName!=="SELECT"||[...x.options].some(o=>o.value===t.v))x.value=t.v;
    if(t.f)x.focus();
  });
  drafts.forEach((v,id)=>{const x=document.getElementById(id);if(x&&!x.value)x.value=v});
  if(au)auditArrow();
  chipPlace();
  MO.after(main,mw,mc);
}

/* ---------- audit: go through items one by one, «есть» / «нет» ---------- */
let audit=null; // {title, ids:[], ans:{id:true|false}, on: на экране (нет — отложена, вкладки показывают своё)}
function auditStartModal(){
  const all=allItems().filter(i=>!i.oneOff);
  const pick=new Set();
  const chip=(scope,label,n)=>n?`<button class="chip" data-pick="${esc(scope)}" aria-pressed="false">${label} <span class="cnt">${n}</span></button>`:"";
  // товар с удалённой группой или магазином — «Без группы» и «Где угодно»
  const gOf=i=>S.groups[i.groupId]?i.groupId:"",sOf=i=>S.stores[i.storeId]?i.storeId:"";
  const stores=storesSorted();
  const gs=groupsSorted().map(g=>chip("g:"+g.id,`${esc(g.emoji||"")} ${esc(g.name)}`,all.filter(i=>gOf(i)===g.id).length)).join("");
  const ss=stores.length?stores.concat({id:"",emoji:"🛍️",name:"Где угодно"}).map(s=>chip("s:"+s.id,`${esc(s.emoji||"")} ${esc(s.name)}`,all.filter(i=>sOf(i)===s.id).length)).join(""):"";
  const chosen=()=>all.filter(i=>pick.has("g:"+gOf(i))||pick.has("s:"+sOf(i)));
  const start=(its,title)=>{
    // walk in the same order as the catalog: by category, then name
    const ord={};groupsSorted().forEach((g,k)=>ord[g.id]=k);
    its=[...its].sort((a,c)=>(ord[gOf(a)]??99)-(ord[gOf(c)]??99)||String(a.name).localeCompare(c.name,"ru"));
    audit={title,ids:its.map(i=>i.id),ans:{},on:true};closeModal();render();window.scrollTo(0,0);
  };
  openModal(`<h2>Что проверяем?</h2>
    <div class="fld"><button class="btn" data-all style="justify-content:center">Все товары · ${all.length}</button></div>
    <div class="fld"><label>Категории</label><div class="chips" style="flex-wrap:wrap">${gs}</div></div>
    ${ss?`<div class="fld"><label>Магазины</label><div class="chips" style="flex-wrap:wrap">${ss}</div></div>`:""}
    <div class="mact"><button class="btn" data-close>Отмена</button><button class="btn pri" id="aGo" disabled>Начать · 0</button></div>`,m=>{
    const go=m.querySelector("#aGo");
    m.addEventListener("click",e=>{
      if(e.target.closest("[data-all]")){start(all,"Все товары");return}
      if(e.target.closest("#aGo")){const names=[...pick].map(k=>k==="g:"?"Без группы":k==="s:"?"Где угодно":(k[0]==="g"?S.groups:S.stores)[k.slice(2)].name);start(chosen(),names.join(", "));return}
      const b=e.target.closest("[data-pick]");if(!b)return;
      const k=b.dataset.pick;pick.has(k)?pick.delete(k):pick.add(k);b.setAttribute("aria-pressed",pick.has(k));
      const n=chosen().length;go.disabled=!n;go.textContent=`Начать · ${n}`;
    });
  });
}
function renderAudit(){
  const ids=audit.ids.filter(id=>S.items[id]);audit.ids=ids;
  const done=ids.filter(id=>audit.ans[id]!==undefined).length,total=ids.length,left=total-done;
  const miss=ids.filter(id=>audit.ans[id]===false).length;
  const cur=ids.find(id=>audit.ans[id]===undefined);
  let h=`<div class="ahead"><span><b>Проверка: ${esc(audit.title)}</b> · отмечено ${done} из ${total}</span><button class="btn ghost" data-act="auditStop">Прервать</button></div>
    <div class="aprog"><div style="width:${total?Math.round(done/total*100):0}%"></div></div>`;
  let last=null;
  h+=`<div class="list">`;
  ids.forEach(id=>{const it=S.items[id],a=audit.ans[id];
    const gid=S.groups[it.groupId]?it.groupId:"";
    if(gid!==last){last=gid;const g=S.groups[gid];h+=`<div class="row asec">${g?esc((g.emoji||"")+" "+g.name):"Без группы"}</div>`}
    h+=`<div class="row arow${a===true?" a-yes":a===false?" a-no":""}${id===cur?" cur":""}" data-aid="${esc(id)}">${picHtml(it)}<div class="txt"><span class="nm">${esc(it.name)}</span>${KOL.own(it.note)?`<span class="note-t">${esc(KOL.own(it.note))}</span>`:""}</div>
      <div class="ayn"><button class="btn yes${a===true?" on":""}" data-act="auditAns" data-id="${esc(id)}" data-v="1" aria-pressed="${a===true}" aria-label="Есть">✓</button><button class="btn no${a===false?" on":""}" data-act="auditAns" data-id="${esc(id)}" data-v="0" aria-pressed="${a===false}" aria-label="Нет">✕</button></div></div>`;
  });
  h+=`</div>`;
  h+=`<div class="abar">${left?`<button class="btn" data-act="auditNext">Без ответа: ${left} <span id="aArrow">↓</span></button>`:`<span>${miss?`Не хватает: <b>${miss}</b>`:"Всё есть 🎉"}</span>`}<button class="btn pri" data-act="auditSave"${left?" disabled":""}>Сохранить</button></div>`;
  return h;
}
// стрелка показывает, где пропущенный: выше или ниже середины экрана
function auditArrow(){
  const r=document.querySelector(".arow.cur"),a=$("#aArrow");
  if(r&&a)a.textContent=r.getBoundingClientRect().top<innerHeight/2?"↑":"↓";
}
window.addEventListener("scroll",auditArrow,{passive:true});
function auditScrollToCur(){
  const r=document.querySelector(".arow.cur");if(r)r.scrollIntoView({block:"center",behavior:"smooth"});
}
function auditAnswer(id,v){
  if(!audit||!id)return;
  // pressing the same answer again clears it
  if(audit.ans[id]===v)delete audit.ans[id];else audit.ans[id]=v;
  render();
}
function auditSave(){
  const ans=audit.ans;audit=null;settle();tab="buy";ls.set("tab",tab);render();window.scrollTo(0,0);
  let miss=0,added=0,removed=0;
  // «Вернуть» — только если ответы что-то поменяли
  const hit=Object.keys(ans).filter(id=>{const i=S.items[id];return i&&(!ans[id]||i.need||+i.norm>0)}),back=snapshot(hit);
  for(const [id,has] of Object.entries(ans)){const it=S.items[id];if(!it)continue;
    if(!has){
      miss++;if(!it.need)added++;
      const p={need:true,inCart:false,qty:it.need?it.qty??null:null};
      // товар Заначки: дома ноль — в список вся норма (больше, если она сама поставила больше)
      if(+it.norm>0){p.stock=0;p.checkedAt=Date.now();p.qty=Math.max(+it.norm,it.need?qtyOf(it):0)}
      patch("items",id,p);
    }else if(+it.norm>0){
      // товар Заначки: «Есть» — запас полный, «докупить» снимается (её решение 29.11.2026)
      const p={stock:Math.max(+it.stock||0,+it.norm),checkedAt:Date.now(),need:false,inCart:false,qty:null};
      if(it.inCart)p.history=[...(it.history||[]),Date.now()].slice(-200);
      if(it.need)removed++;
      patch("items",id,p);
    }else if(it.need){
      // с ✓ «Купила» — значит, купленное уже дома: то же, что «Убрать купленное»
      if(it.inCart)bought(id);else unneed(id);
      if(!S.items[id]||!S.items[id].need)removed++;
    }
  }
  const parts=[];
  if(miss)parts.push(`Не хватает: ${miss}`);
  if(added)parts.push(`добавлено в список: ${added}`);
  if(removed)parts.push(`убрано из списка: ${removed}`);
  toast(parts.length?parts.join(", "):"Всё есть",hit.length?7000:4000,hit.length&&{label:"Вернуть",fn:back});
}
async function auditStop(){
  const n=audit.ids.filter(id=>audit.ans[id]!==undefined).length;
  if(!n){audit=null;return render()}
  const v=await ask(`Отмечено ${n} из ${audit.ids.length}. Сохранить отмеченное?`,SAVE_ASK);
  if(!audit)return;
  if(v==="yes")auditSave();else if(v==="no"){audit=null;render()}
}
document.addEventListener("keydown",e=>{
  if(!audit||!audit.on||$("#modalRoot").firstChild||$(".ask")||/INPUT|TEXTAREA|SELECT/.test(e.target.tagName))return;
  if(e.key!=="1"&&e.key!=="2")return;
  const cur=document.querySelector(".arow.cur");if(!cur)return;
  auditAnswer(cur.dataset.aid,e.key==="1");auditScrollToCur();
});

/* ---------- stock ("Заначка"): norm vs. counted amount ---------- */
const tracked=()=>allItems().filter(i=>+i.norm>0);
const isOverdue=i=>!i.checkedAt||Date.now()-i.checkedAt>(+i.checkEvery||14)*DAY;
const overdue=()=>tracked().filter(isOverdue);
function setStock(id,v){
  const it=S.items[id];if(!it)return;v=Math.max(0,Math.round(v));
  const low=v<+it.norm;
  patch("items",id,{stock:v,checkedAt:Date.now(),need:low,inCart:false,qty:low?+it.norm-v:null});
  toast(low?`Меньше нормы — добавила в список: ${+it.norm-v}`:`Записала: ${v}`);
}
function renderStock(){
  const its=tracked(),od=overdue();
  let h=`<div class="toolbar"><button class="btn pri" data-act="addItem" data-norm="1">+ Новый товар в заначку</button><span class="sdue${od.length?" late":""}">Пора пересчитать: ${od.length}</span></div>`;
  if(its.length){
    h+=`<div class="list">`;
    its.forEach(it=>{
      const st=it.stock??null,low=st!=null&&st<+it.norm,late=isOverdue(it);
      const ago=it.checkedAt?Math.floor((Date.now()-it.checkedAt)/DAY):null;
      const when=ago==null?"ещё не считали":ago<=0?"проверено сегодня":ago===1?"проверено вчера":`проверено ${ago} дн. назад`;
      h+=`<div class="row srow2${low?" need":""}">${picHtml(it)}<div class="txt"><span class="nm">${esc(it.name)}</span><span class="meta"><span>норма ${+it.norm}</span><span class="${late?"late":""}">${when}</span>${low?`<span class="price">докупить ${+it.norm-st}</span>`:`<span${st==null?` style="visibility:hidden"`:""}>хватает</span>`}</span></div>
        <div class="stepper"><button class="btn" data-act="stockStep" data-id="${esc(it.id)}" data-d="-1" aria-label="Меньше">−</button><input class="stock-in" data-id="${esc(it.id)}" type="number" inputmode="numeric" min="0" value="${st??""}" placeholder="?" aria-label="Сколько есть"><button class="btn" data-act="stockStep" data-id="${esc(it.id)}" data-d="1" aria-label="Больше">+</button></div>
        <button class="edit" data-act="editItem" data-id="${esc(it.id)}" aria-label="Изменить">${editSvg}</button></div>`;
    });
    h+=`</div>`;
  }else h+=`<div class="empty"><b>Пока ничего не отслеживается</b></div>`;
  const rest=allItems().filter(i=>!i.oneOff&&!(+i.norm>0));
  h+=`<form class="toolbar" id="stockAdd"><select id="saItem" aria-label="Товар">${rest.map(i=>`<option value="${esc(i.id)}">${esc(i.name)}</option>`).join("")}</select>
    <label class="lin">Норма, шт <input id="saNorm" type="number" min="1" inputmode="numeric"></label>
    <label class="lin">Проверять раз в, дней <input id="saEvery" type="number" min="1" inputmode="numeric" value="14"></label>
    <button class="btn pri" type="submit">Добавить</button></form>`;
  return h;
}

function storeChips(walk){
  const need=Object.values(S.items).filter(i=>i.need);
  // числа — сколько осталось купить; магазин с одним купленным остаётся на месте (0)
  const has=f=>need.filter(i=>f(S.stores[i.storeId]?i.storeId:""));
  const cnt=f=>has(f).filter(i=>!i.inCart).length;
  let h=`<div class="chips" role="group" aria-label="Магазин">${walk?`<button class="chip walk${audit?" on":""}" data-act="auditStart">✓ ${walkLabel()}</button>`:""}<button class="chip" data-act="sf" data-s="all" aria-pressed="${storeFilter==="all"}">Все <span class="cnt">${need.filter(i=>!i.inCart).length}</span></button>`;
  storesSorted().forEach(s=>{const n=cnt(x=>x===s.id);if(!has(x=>x===s.id).length&&storeFilter!==s.id)return;
    h+=`<button class="chip" data-act="sf" data-s="${esc(s.id)}" aria-pressed="${storeFilter===s.id}">${esc(s.emoji||"")} ${esc(s.name)} <span class="cnt">${n}</span></button>`});
  const nn=cnt(x=>!x);if(has(x=>!x).length&&Object.keys(S.stores).length)h+=`<button class="chip" data-act="sf" data-s="none" aria-pressed="${storeFilter==="none"}">Где угодно <span class="cnt">${nn}</span></button>`;
  return h+`</div>`;
}

// телефон: шапка в одну строку, вид ≡/▦ — в строке «Группировать», нижняя полоса в одну строку (эскиз 29.11.2026)
const phoneMq=matchMedia("(max-width:599.98px)");
const phone=()=>phoneMq.matches;
phoneMq.addEventListener("change",()=>render());
function viewbar(){
  const o=[["cat","Категории"],["store","Магазины"],["none","Без групп"]];
  const vs=phone()?`<div class="viewsw vsw2" role="group" aria-label="Вид"><button data-view="list" title="Списком" aria-label="Списком" aria-pressed="${view==="list"}">${$("#vList").innerHTML}</button><button data-view="tiles" title="Плитками" aria-label="Плитками" aria-pressed="${view==="tiles"}">${$("#vTiles").innerHTML}</button></div>`:"";
  return `<div class="viewbar"><span class="vlbl">Группировать:</span><div class="seg" role="group" aria-label="Группировка">${o.map(([v,t])=>`<button data-act="gb" data-v="${v}" aria-pressed="${groupBy===v}">${t}</button>`).join("")}</div>${vs}</div>`;
}
const walkLabel=()=>audit?`Продолжить проверку · ${audit.ids.filter(id=>audit.ans[id]!==undefined).length} из ${audit.ids.length}`:"Пройтись по дому";

// купленное бледнеет на месте; вниз группы уходит, только когда она сменила вкладку, магазин или группировку
let sunk=new Set();
function settle(){sunk=new Set(Object.keys(S.items).filter(id=>S.items[id].need&&S.items[id].inCart))}
function renderBuy(){
  let h=viewbar();
  const od=overdue();
  const ph=phone(),chips=!!Object.keys(S.stores).length;
  if(od.length)h+=ph?`<button class="banner rem" data-act="gotoStock"><span class="bnames">⏰ Пересчитать: ${od.map(i=>esc(i.name)).join(", ")}</span><span aria-hidden="true">›</span></button>`
    :`<div class="banner"><b>Пора пересчитать запасы</b>${od.map(i=>esc(i.name)).join(", ")}<button class="btn pri" data-act="gotoStock">Открыть Заначку</button></div>`;
  // на телефоне «Пройтись по дому» — первой кнопкой в строке магазинов
  if(!(ph&&chips))h+=`<button class="btn acta${audit?" pri":""}" data-act="auditStart">✓ ${walkLabel()}</button>`;
  if(chips)h+=storeChips(ph);
  const st=S.stores[storeFilter],site=st&&safeUrl(st.url);
  if(site)h+=`<div class="storebar"><span class="sum"></span>${site?`<a class="btn" href="${esc(site)}" target="_blank" rel="noopener">Открыть сайт ${esc(st.name)} ↗</a>`:""}</div>`;
  h+=`<form class="toolbar" id="quick" autocomplete="off">
    <input id="quickName" placeholder="Добавить разово" aria-label="Название товара">
    <select id="quickGroup" aria-label="Группа">${groupOptions(quickGroup)}</select>
    <button class="btn pri" type="submit" aria-label="Добавить">${ph?"＋":"Добавить"}</button></form>`;
  const inCart=Object.values(S.items).filter(i=>i.need&&i.inCart&&inFilter(i)).length;
  // на телефоне «Убрать купленное» — в нижней полосе (#btnFinish)
  if(!ph&&Object.values(S.items).some(i=>i.need&&inFilter(i)))h+=`<div class="cartbar"><span>Куплено: ${inCart}</span><button class="btn pri" data-act="finish"${inCart?"":" disabled"}>Убрать купленное</button></div>`;
  let any=false;
  buckets(allItems().filter(i=>i.need&&inFilter(i))).forEach(b=>{
    const its=b.items.sort((a,c)=>sunk.has(a.id)-sunk.has(c.id));
    if(!its.length)return;any=true;
    h+=groupHtml(b,its,"buy");
  });
  if(!any){
    const empty=!Object.keys(S.items).length;
    h+=`<div class="empty"><b>${empty?"Справочник пока пуст":storeFilter!=="all"?"Здесь покупать нечего":"Всё есть, покупать нечего"}</b></div>`;
  }
  return h;
}

function renderCat(){
  let h=viewbar()+`<div class="toolbar"><input id="q" type="search" placeholder="Найти товар" value="${esc(query)}" aria-label="Поиск"><button class="btn" data-act="addItem">+ Товар</button><button class="btn" data-act="addGroup">+ Группа</button><button class="btn" data-act="stores" aria-label="Магазины">🏬</button><button class="btn${audit?" pri":""}" data-act="auditStart" aria-label="${audit?"Продолжить проверку":"Проверка: что есть, чего нет"}">✓</button></div>`;
  if(!groupsSorted().length)return h+`<div class="empty"><b>Групп пока нет</b></div>`;
  const q=nameKey(query);
  let shown=0;
  buckets(allItems().filter(i=>!i.oneOff&&found(i,q))).forEach(b=>{
    if(!b.items.length&&(q||b.kind!=="cat"))return;shown++;
    h+=groupHtml(b,b.items,"cat");
  });
  if(q&&!shown)h+=`<div class="empty"><b>Ничего не нашлось</b></div>`;
  return h;
}

function metaHtml(it){
  const st=S.stores[it.storeId],u=safeUrl(searchUrl(st,it.name));
  const parts=[];
  if(st)parts.push(u?`<a class="slink" href="${esc(u)}" target="_blank" rel="noopener" title="Найти на сайте">${esc(st.emoji||"")} ${esc(st.name)} ↗</a>`:`<span>${esc(st.emoji||"")} ${esc(st.name)}</span>`);
  const nt=[KOL.own(it.note),!amtOnly(it)&&amtOf(it)&&"🎄 "+amtOf(it)].filter(Boolean).join(" · ");
  return (nt?`<span class="note-t">${esc(nt)}</span>`:"")+(parts.length?`<span class="meta">${parts.join("")}</span>`:"");
}
function groupHtml(b,its,ctx){
  const key=ctx+":"+b.key,closed=b.kind!=="none"&&collapsed.has(key);
  const needN=its.filter(i=>i.need).length;
  const count=ctx==="cat"?`${its.length}${needN&&!phone()?` · нужно ${needN}`:""}`:`${its.filter(i=>!i.inCart).length}`;
  let h=`<section class="group${closed?" closed":""}">`;
  if(b.kind!=="none")h+=`<div class="ghead">
    <button class="gtitle" data-act="fold" data-key="${esc(key)}" aria-expanded="${!closed}"><span class="chev">▼</span><span class="em">${esc(b.emoji||"")}</span>${esc(b.name)} <span class="gcount">${count}</span></button>
    ${b.kind==="store"&&b.url?`<a class="slink" href="${esc(b.url)}" target="_blank" rel="noopener">сайт ↗</a>`:""}
    ${ctx==="cat"&&b.kind==="cat"&&b.id?`<button class="btn ghost" data-act="addItem" data-g="${esc(b.id)}" aria-label="Товар в группу «${esc(b.name)}»">${phone()?"+":"+ Товар"}</button><button class="edit" data-act="editGroup" data-g="${esc(b.id)}" aria-label="Изменить группу">${editSvg}</button>`:""}
  </div>`;
  h+=`<div class="gbody">`;
  if(view==="list"){
    h+=`<div class="list">`;
    its.forEach(it=>{
      const meta=metaHtml(it);
      if(ctx==="buy"){
        h+=`<div class="row${it.inCart?" done":""}"><button class="check" data-act="cart" data-id="${esc(it.id)}" aria-label="Купила">✓</button>${picHtml(it)}<div class="txt"><button class="txt" data-act="cart" data-id="${esc(it.id)}"><span class="nm">${esc(it.name)}</span></button>${meta}</div>${qtyHtml(it)}<button class="edit" data-act="editItem" data-id="${esc(it.id)}" aria-label="Изменить">${editSvg}</button></div>`;
      }else{
        h+=`<div class="row${it.need?" need":""}">${picHtml(it)}<div class="txt"><button class="txt" data-act="need" data-id="${esc(it.id)}"><span class="nm">${esc(it.name)}</span></button>${meta}</div>${it.need?qtyHtml(it):""}<button class="tog" data-act="need" data-id="${esc(it.id)}" aria-pressed="${!!it.need}" aria-label="Закончилось"></button><button class="edit" data-act="editItem" data-id="${esc(it.id)}" aria-label="Изменить">${editSvg}</button></div>`;
      }
    });
    if(!its.length)h+=`<div class="row"><span class="qty">В группе пока нет товаров</span></div>`;
    h+=`</div>`;
  }else{
    h+=`<div class="tiles">`;
    its.forEach(it=>{
      const cls=ctx==="buy"?(it.inCart?" done":""):(it.need?" need":"");
      h+=`<div class="tile${cls}"><button class="hit" data-act="${ctx==="buy"?"cart":"need"}" data-id="${esc(it.id)}">${picHtml(it)}<span class="cap"><span class="nm">${esc(it.name)}</span></span></button><div class="cap" style="padding-top:0">${metaHtml(it)}${it.need?qtyHtml(it):""}</div>${ctx==="cat"&&it.need?'<span class="badge">Нужно</span>':""}<button class="edit" data-act="editItem" data-id="${esc(it.id)}" aria-label="Изменить">${editSvg}</button></div>`;
    });
    if(!its.length)h+=`<span class="qty">В группе пока нет товаров</span>`;
    h+=`</div>`;
  }
  return h+`</div></section>`;
}

/* ---------- events ---------- */
// Экран сменился под пальцем (строка уехала, окно закрылось): второе нажатие двойного не должно попасть в то, что встало
// на это место. Рядом с первым нажатием ждём 0,8 с, по всей странице — 0,35 с. Клавиатура (detail 0) не ограничена.
let movedAt=0,movedAll=0,movedX=0,movedY=0,clickX=0,clickY=0;
function shifted(all=true){movedAt=Date.now();if(all)movedAll=movedAt;movedX=clickX;movedY=clickY}
document.addEventListener("click",e=>{
  if(!e.detail)return;
  const now=Date.now(),near=Math.abs(e.clientX-movedX)<40&&Math.abs(e.clientY-movedY)<40;
  if((near&&now-movedAt<800)||now-movedAll<350){e.stopPropagation();e.preventDefault();return}
  clickX=e.clientX;clickY=e.clientY;
},true);
const places={}; // вкладка → где остановилась в списке
document.addEventListener("click",e=>{
  const t=e.target.closest("[data-tab],[data-view],[data-act]");if(!t)return;
  if(t.dataset.tab){
    // у каждой вкладки своё место в списке; нажала на открытую — к началу
    const inAudit=audit&&audit.on;if(!inAudit)places[tab]=scrollY;
    const y=t.dataset.tab===tab&&!inAudit?0:places[t.dataset.tab]||0;
    if(audit)audit.on=false;settle();tab=t.dataset.tab;ls.set("tab",tab);render();window.scrollTo(0,y);return}
  if(t.dataset.view){view=t.dataset.view;ls.set("view",view);render();return}
  const a=t.dataset.act,id=t.dataset.id;
  const it0=S.items[id];
  if(e.detail&&(a==="auditSave"||a==="finish"||(tab==="buy"&&a==="qty"&&it0&&t.dataset.d==="-1"&&qtyOf(it0)===1)))shifted();
  // ✓ строки не двигает — не принять только второе нажатие двойного по тому же месту, соседний ✓ сразу
  else if(e.detail&&a==="cart")shifted(false);
  if(a==="need"){const it=S.items[id];patch("items",id,{need:!it.need,inCart:false,qty:null})}
  else if(a==="cart"){const it=S.items[id];patch("items",id,{inCart:!it.inCart})}
  else if(a==="fold"){const k=t.dataset.key;collapsed.has(k)?collapsed.delete(k):collapsed.add(k);ls.set("collapsed",[...collapsed]);render()}
  else if(a==="finish")finishShopping();
  else if(a==="gb"){settle();groupBy=t.dataset.v;ls.set("groupBy",groupBy);render()}
  else if(a==="sf"){settle();storeFilter=t.dataset.s;ls.set("storeFilter",storeFilter);render()}
  else if(a==="stores")guard(storesModal);
  else if(a==="settings")guard(settingsModal);
  else if(a==="help")guard(openHelp);
  else if(a==="auditStart"){if(audit){audit.on=true;render();window.scrollTo(0,0)}else guard(auditStartModal)}
  else if(a==="auditAns")auditAnswer(id,t.dataset.v==="1");
  else if(a==="auditNext")auditScrollToCur();
  else if(a==="auditStop")auditStop();
  else if(a==="auditSave")auditSave();
  else if(a==="qty")setQty(id,+t.dataset.d);
  else if(a==="stockStep"){const it=S.items[id];setStock(id,(+it.stock||0)+(+t.dataset.d))}
  else if(a==="gotoStock"){tab="stock";ls.set("tab",tab);render();window.scrollTo(0,0)}
  else if(a==="addGroup")guard(()=>groupModal(null));
  else if(a==="editGroup"){const g=t.dataset.g;guard(()=>S.groups[g]&&groupModal(g))}
  else if(a==="addItem"){const g=t.dataset.g,n=+t.dataset.norm||0;guard(()=>itemModal(null,g,n))}
  else if(a==="editItem")guard(()=>S.items[id]&&itemModal(id));
});
main.addEventListener("input",e=>{
  if(e.target.id==="q"){query=e.target.value;const pos=e.target.selectionStart;render();const q=$("#q");q.focus();try{q.setSelectionRange(pos,pos)}catch(_){}}
});
main.addEventListener("change",e=>{
  if(e.target.id==="quickGroup"){quickGroup=e.target.value;ls.set("quickGroup",quickGroup)}
  if(e.target.classList.contains("stock-in")&&e.target.value!==""){const v=+e.target.value;e.target.blur();setStock(e.target.dataset.id,v)}
});
main.addEventListener("submit",e=>{
  if(e.target.id==="stockAdd"){e.preventDefault();
    const id=$("#saItem").value,norm=Math.round(+$("#saNorm").value),every=Math.round(+$("#saEvery").value)||14;
    if(!id||!(norm>0)){toast("Укажите норму — сколько штук должно быть дома");$("#saNorm").focus();return}
    $("#saNorm").value="";
    patch("items",id,{norm,checkEvery:every});return}
  if(e.target.id!=="quick")return;e.preventDefault();quickAdd();
});
// в список; у товара Заначки ниже нормы — сразу столько, сколько не хватает
function markNeed(it){
  const low=+it.norm>0&&it.stock!=null&&it.stock<+it.norm;
  return patch("items",it.id,{need:true,inCart:false,qty:low?+it.norm-it.stock:null});
}
async function quickAdd(){
  if(!nameOk($("#quickName")))return;
  const name=$("#quickName").value.trim();
  const gid=$("#quickGroup").value;quickGroup=gid;ls.set("quickGroup",gid);
  const same=sameName(name);
  if(same){
    const v=await ask(`«${same.name}» уже есть ${same.need?"в списке":same.oneOff?"":"в справочнике"}`.trim(),
      [{v:null,label:"Отмена"},{v:"new",label:"Добавить второй"}].concat(same.need?[]:[{v:"mark",label:"В список",cls:"pri"}]));
    if(!v)return;
    if(v==="mark"){
      if($("#quickName"))$("#quickName").value="";
      markNeed(same);return toast("Добавлено в список");
    }
  }
  if($("#quickName"))$("#quickName").value="";
  const g=S.groups[gid];
  const sid=S.stores[storeFilter]?storeFilter:"";
  put("items",newId(),{name,groupId:gid,emoji:(g&&g.emoji)||"🛒",need:true,inCart:false,oneOff:true,storeId:sid});
  toast("Добавлено в список");
}

// купленное уходит из списка; у посчитанного товара Заначки прибавляется запас, не хватает до нормы — остаток в списке
function bought(id){
  const it=S.items[id];
  if(it.oneOff)return del("items",id);
  const p={need:false,inCart:false,qty:null,note:KOL.own(it.note),history:[...(it.history||[]),Date.now()].slice(-200)};
  if(+it.norm>0&&it.stock!=null){
    p.stock=+it.stock+qtyOf(it);
    if(p.stock<+it.norm){p.need=true;p.qty=+it.norm-p.stock}
  }
  return patch("items",id,p);
}
// без await между товарами: второе нажатие не посчитает купленное дважды
function finishShopping(){
  const ids=Object.keys(S.items).filter(id=>{const i=S.items[id];return i.need&&i.inCart&&inFilter(i)});
  if(!ids.length)return;
  const back=snapshot(ids);
  ids.forEach(id=>bought(id));
  const left=ids.filter(id=>S.items[id]&&S.items[id].need).length;
  toast(`Куплено: ${ids.length}`+(left?`, ещё докупить: ${left}`:""),5000,{label:"Вернуть",fn:back});
}

// телефон: «Убрать купленное» в нижней полосе (без data-act — на компьютере та же кнопка в списке)
$("#btnFinish").addEventListener("click",e=>{if(e.detail)shifted();finishShopping()});
$("#btnCopy").addEventListener("click",()=>{
  const text=buyText();if(!text)return;
  const fallback=()=>guard(()=>openModal(`<h2>Скопируйте список</h2><div class="fld"><textarea class="copy" id="copyTa" readonly>${esc(text)}</textarea></div><div class="mact"><button class="btn pri" data-close>Готово</button></div>`,m=>{const ta=m.querySelector("#copyTa");ta.focus();ta.select()}));
  try{navigator.clipboard.writeText(text).then(()=>toast("Список скопирован — вставьте в мессенджер"),fallback)}catch(e){fallback()}
});
// on the phone: the system «share» sheet with all messengers
if(navigator.share){$("#btnShare").hidden=false;$("#btnShare").addEventListener("click",()=>{const text=buyText();if(text)navigator.share({text}).catch(()=>{})})}

/* ---------- modals ---------- */
/* ---------- справка: все пояснения — здесь, а не на экране ---------- */
const HELP=[
  ["Купить","Когда что-то закончится, отметь это в «Справочнике» — товар сразу попадёт сюда. Список того, что надо купить, по группам или магазинам (переключатель вверху: «Категории», «Магазины», «Без групп»). Купила — отметь ✓: товар бледнеет, а вниз группы уходит, когда сменишь вкладку, магазин или группировку. «Убрать купленное» убирает отмеченное из списка и сбрасывает количество; выбран магазин — только то, что под ним видно. Числа на вкладке и у магазинов — сколько осталось купить. Кнопки − и + — сколько купить; − на единице убирает товар из списка. Убрала по ошибке — «Вернуть» в сообщении внизу (и после «Убрать купленное» тоже), пока оно видно. «Добавить разово» — для того, чего нет в справочнике (например, «свечи для торта»): после покупки исчезнет совсем. Вверху справа — вид: списком или плитками (нажатие по плитке — то же, что ✓). Внизу — отправить список: скопировать, в Telegram или WhatsApp. На телефоне внизу же «Убрать купленное», вид ≡/▦ — в строке «Категории / Магазины», «✓ Пройтись по дому» — первой кнопкой в строке магазинов, а напоминание «Пересчитать» — одной строкой (нажми — откроется Заначка)."],
  ["Справочник","Все товары по группам. Начни с группы — «Продукты», «Бытовое», «Питомцы» (кнопка «+ Группа»), потом «+ Товар». Порядок групп — ✎ у группы, стрелки ↑ и ↓. Удаление группы удаляет и её товары; удалила по ошибке (группу или товар) — «Вернуть» в сообщении внизу, пока оно видно. Переключатель справа от товара — «закончилось», товар попадает в «Купить». Заметка товара попадает в список покупок в скобках (например, «Сонечко» или «Хмаринка»). Поиск ищет по названию и заметке, слова — в любом порядке, понимает и английскую раскладку («vjkjrj» — «молоко»). Ничего не нашёл — проверь написание или добавь товар кнопкой «+ Товар». У разового товара галочка «Сохранить в справочник как постоянный товар» делает его постоянным."],
  ["Пройтись по дому","«✓ Пройтись по дому»: покажу список товаров (все или выбранных категорий — можно несколько), отмечай «Есть» или «Нет» в любом порядке. Всё, чего нет, попадёт в список покупок; у товара Заначки запас станет 0, а в списке будет вся норма. Что есть — из списка уйдёт; у товара Заначки «Есть» значит «запас полный»: запас станет равен норме. «Сохранить» — когда отмечено всё; «Прервать» спросит, сохранить ли отмеченное. Ошиблась ответом — «Вернуть» в сообщении внизу, пока оно видно: список и запасы станут как до проверки. Вкладки во время проверки работают, вернуться — «Продолжить проверку» на «Купить» или ✓ в «Справочнике». На компьютере клавиши 1 — есть, 2 — нет отмечают товар в рамке."],
  ["Заначка","Сколько чего должно быть дома (норма), например «Корм для кошки сухой — 2 пачки». Пересчитала — впиши, сколько есть сейчас: если меньше нормы, товар сам попадёт в список покупок. «Убрать купленное» прибавит купленное к запасу; если запас ещё не считали («?»), он так и останется несчитанным. «Проверять раз в, дней» — как часто напоминать пересчитать."],
  ["🎄 Новый год","Кнопка 🎄 вверху видна с 1 декабря по 15 января, в остальное время — в ⚙. «Подарки»: впиши, кому, и под именем — подарки; отметка по нажатию меняется: Идея → Куплено → Упаковано. Нажми на имя или подарок, чтобы изменить или удалить. «Меню»: впиши блюдо и его продукты (можно сразу несколько через запятую). Рядом с продуктом — сколько и чего: г, кг, мл, л, шт, уп (упаковка), бан (банка), бут (бутылка); можно и сразу словами: «сыр 300 г, яйца 6 шт». «Продукты» собираются из меню сами, по алфавиту и без повторов, количество складывается: граммы с килограммами и миллилитры с литрами — вместе, разные единицы — рядом («150 г + 1 шт»), «?» — где-то количество не вписано. Похожими считаются названия, где отличаются только окончания, большие буквы или порядок слов; из каких блюд сложено, видно под продуктом. Переключатель «Количество» прячет его и здесь, и в «Купить» (вписанное не пропадает), на каждом устройстве свой. Поменяла количество после отправки — кнопка внизу предложит его исправить, в «Купить» оно заменится, а не прибавится. Дальше: нажми на то, что есть дома, остальное кнопкой внизу уйдёт в «Купить». Новый продукт сам попадает в «Справочник» («Без группы», значок 🎄), и его название подсказывается в следующих блюдах; убрала продукт из меню сразу, например с опечаткой, — из «Справочника» он тоже уйдёт. Нажать на отправленное ещё раз — вернуть в «надо купить». Удалила блюдо — то, что уже ушло в «Купить», там останется. Каждый год хранится отдельно: стрелки ‹ › у года; в новом году людей и меню можно взять из прошлого одной кнопкой, подарки будут пустые."],
  ["Несохранённое","Закрываешь окно с изменениями (Esc, ✎ у другого товара, на телефоне — нажатие мимо окна) — спрошу: сохранить, не сохранять или остаться. «Отмена» закрывает без вопроса. Если товар с таким же названием уже есть, предупрежу."],
  ["Магазины","У магазина можно указать ссылку поиска: вместо слова поиска — {q}, например https://site.ua/search?q={q}. Тогда у каждого товара будет кнопка «найти на сайте»."],
  ["Темы","⚙ → «Тема»: светлая и тёмная Корзинки и три общие с другими приложениями — Шалфей, Синяя, Фиолетовая ночь. Пока не выбрала сама, Корзинка светлая или тёмная вслед за телефоном. Выбор запоминается в аккаунте: на телефоне и компьютере тема одна. Страничка 🎄 всегда в своих цветах."],
  ["Уведомления","⚙ → уведомления на этом устройстве: раз в день, если пора пересчитать что-то в Заначке. Ещё — «Есть неотправленные покупки», если Корзинку закрыли раньше, чем всё ушло. Аккаунт тот же, что в «Задачах»."],
  ["Без интернета","Корзинка открывается и без связи: показывает то, что загрузила в последний раз. Товары, группы, магазины и «Новый год» можно добавлять, менять, отмечать и удалять — всё хранится на устройстве и уйдёт само, когда появится связь; если Корзинка закрыта — придёт уведомление «Есть неотправленные покупки» (если уведомления разрешены: ⚙), открой её. Внизу видно «Нет связи» и сколько изменений ждёт отправки; нажать на пометку — проверить связь сразу. Если одно и то же поправили на двух устройствах, остаётся более новая правка. Настройки, уведомления и загрузка из файла — только с интернетом."],
  ["Загрузка из файла","⚙ → загрузить из файла. Группы и магазины с теми же названиями не задвоятся, а товары, которые уже есть, пропустятся."],
  ["Ошибки","Если что-то сломалось, программа сама записывает это на устройство: «Ошибки: N» внизу этой справки. Там время и место сбоя, отказы базы и когда не было связи. «Скопировать» — и прислать Claude. Названий товаров, почты и паролей в журнале нет. Хранится 30 последних ошибок за 30 дней, у каждого устройства свои; одинаковые складываются в одну строку «×2». Программа не открылась совсем — внизу пустого экрана появится полоска «Программа не запустилась» с той же кнопкой."],
  ["Версия","Номер версии — внизу этой справки (дата и время выкладки). Если приложение давно открыто, а на сайте вышла новая версия, вверху появится «Есть новая версия» — нажми «Обновить»."],
];
function openHelp(){openModal(`<h2>Справка</h2><div class="help">${HELP.map(([t,x])=>`<details><summary>${t}</summary><p>${x}</p></details>`).join("")}</div>
  <div class="mact"><span class="left ver">${verText()}</span>${window.ERRLOG?ERRLOG.button():""}<button class="btn" data-close>Закрыть</button></div>`)}
function openModal(html,init,panel){
  const root=$("#modalRoot");
  if(onClose){const f=onClose;onClose=null;f()}
  const again=!!root.firstChild;
  root.innerHTML=`<div class="ov${panel?" panel":""}"><div class="modal" role="dialog" aria-modal="${!panel}">${html}</div></div>`;
  const ov=root.firstChild,m=ov.firstChild;
  ov.addEventListener("click",e=>{if(e.target.closest("[data-close]"))closeModal();else if(e.target===ov)guard(closeModal)});
  document.addEventListener("keydown",escClose);
  init&&init(m);
  // окно с формой помнит, с чего началось: так видно, есть ли несохранённое
  if(m.save){
    const snap=()=>JSON.stringify([[...m.querySelectorAll("input:not([type=file]),select,textarea")].map(x=>x.type==="checkbox"?x.checked:x.value),m.extra?m.extra():""]);
    const s0=snap();m.isDirty=()=>snap()!==s0;
  }
  if(!again)shifted(); // второе нажатие двойного не закроет окно и не нажмёт в нём ничего, пока оно выезжает
  MO.opened(ov,m,again);toastPlace();
  return m;
}
// форма окна: Enter, кнопка и «Сохранить» из вопроса идут одним путём; fn вернула false — не сохранено
function wireForm(m,form,nameInput,fn){
  form.noValidate=true;
  m.save=async()=>{
    if(!nameOk(nameInput)||!form.reportValidity())return false;
    return await fn(nameInput.value.trim())!==false;
  };
  form.addEventListener("submit",e=>{e.preventDefault();m.save()});
}
function nameOk(inp){
  if(inp.value.trim())return true;
  inp.setCustomValidity("Нужно название");inp.reportValidity();
  inp.addEventListener("input",()=>inp.setCustomValidity(""),{once:true});
  return false;
}
// вопрос поверх всего; окно под ним не меняется. Сразу после появления нажатия не принимаются —
// второй щелчок двойного не должен ничего удалить
function ask(text,btns){return new Promise(res=>{
  const el=document.createElement("div");el.className="ov ask";
  el.innerHTML=`<div class="modal" role="alertdialog" aria-modal="true"><h2>${esc(text)}</h2><div class="mact">${btns.map((b,i)=>`<button type="button" class="btn ${b.cls||""}" data-i="${i}">${esc(b.label)}</button>`).join("")}</div></div>`;
  const t0=Date.now();
  const key=e=>{if(e.key==="Escape"){e.preventDefault();e.stopImmediatePropagation();close(null)}};
  const close=v=>{el.remove();shifted();document.removeEventListener("keydown",key,true);res(v)};
  el.addEventListener("click",e=>{
    e.stopPropagation();
    const b=e.target.closest("[data-i]"),btn=b&&btns[b.dataset.i];
    if(!btn&&e.target!==el)return;
    if(Date.now()-t0<(btn&&!/danger/.test(btn.cls||"")?350:800))return;
    close(btn?btn.v:null);
  });
  document.addEventListener("keydown",key,true);
  document.body.appendChild(el);MO.asked(el);
  el.querySelector(".btn:not(.danger)").focus();
})}
const SAVE_ASK=[{v:"no",label:"Не сохранять",cls:"danger"},{v:null,label:"Остаться"},{v:"yes",label:"Сохранить",cls:"pri"}];
const confirmDel=async text=>await ask(text,[{v:null,label:"Остаться"},{v:"yes",label:"Удалить",cls:"danger"}])==="yes";
// закрыть окно или открыть другое: набранное — только после ответа
async function guard(then){
  const m=$("#modalRoot .modal");
  if($(".ask"))return;
  if(!m||!m.isDirty||!m.isDirty())return then();
  const v=await ask("Сохранить изменения?",SAVE_ASK);
  if(v==="no"||(v==="yes"&&await m.save()))then();
}
const openPanel=(html,init)=>openModal(html,init,true);
function escClose(e){if(e.key==="Escape")guard(closeModal)}
let onClose=null;
function closeModal(){if($("#modalRoot").firstChild)shifted();MO.closed($("#modalRoot").firstChild);$("#modalRoot").innerHTML="";document.body.classList.remove("panel-open");document.removeEventListener("keydown",escClose);toastPlace();if(onClose){const f=onClose;onClose=null;f()}}

function emojiPicker(cur){return `<div class="emojis">${EMOJIS.map(x=>`<button type="button" data-em="${x}" aria-pressed="${x===cur}">${x}</button>`).join("")}</div>`}
function wireEmoji(m,input){
  m.querySelector(".emojis").addEventListener("click",e=>{const b=e.target.closest("[data-em]");if(!b)return;input.value=b.dataset.em;input.dispatchEvent(new Event("input"));m.querySelectorAll(".emojis button").forEach(x=>x.setAttribute("aria-pressed",x===b))});
}

// новая группа встаёт в самый низ — показать её
function showGroup(id){
  const b=$(`#main .gtitle[data-key="cat:g:${id}"]`);
  if(b)b.closest(".group").scrollIntoView({block:"center",behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});
}
function groupModal(gid){
  const g=gid?S.groups[gid]:{name:"",emoji:"🛒"};
  openPanel(`<h2>${gid?"Группа":"Новая группа"}</h2>
    <form id="gf" class="fld" style="gap:12px">
      <div class="fld"><label for="gName">Название</label><input id="gName" required value="${esc(g.name)}" placeholder="Например, Питомцы"></div>
      <div class="fld"><label for="gEm">Значок</label><input id="gEm" value="${esc(g.emoji||"")}" maxlength="8">${emojiPicker(g.emoji)}</div>
      ${gid?`<div class="fld"><label>Порядок</label><div style="display:flex;gap:8px"><button type="button" class="btn" id="gUp" aria-label="Выше">↑</button><button type="button" class="btn" id="gDown" aria-label="Ниже">↓</button></div></div>`:""}
      <div class="mact">${gid?`<button type="button" class="btn danger left" id="gDel" aria-label="Удалить">🗑</button>`:""}<button type="button" class="btn" data-close>Отмена</button><button class="btn pri" type="submit">Сохранить</button></div>
    </form>`,m=>{
    wireEmoji(m,m.querySelector("#gEm"));
    if(!gid)m.querySelector("#gName").focus();
    wireForm(m,m.querySelector("#gf"),m.querySelector("#gName"),name=>{
      const emoji=m.querySelector("#gEm").value.trim();
      if(gid)patch("groups",gid,{name,emoji});
      else{const max=Math.max(0,...Object.values(S.groups).map(x=>x.order||0));const nid=newId();put("groups",nid,{name,emoji,order:max+1});closeModal();showGroup(nid);return}
      closeModal();
    });
    if(gid){
      const move=async dir=>{
        const gs=groupsSorted().filter(x=>x.id);const i=gs.findIndex(x=>x.id===gid),j=i+dir;
        if(j<0||j>=gs.length)return;
        // renumber so swaps are stable even if orders were equal
        for(let k=0;k<gs.length;k++){const want=k===i?j:k===j?i:k;if((gs[k].order??-1)!==want)patch("groups",gs[k].id,{order:want})}
        toast(dir<0?"Группа выше":"Группа ниже");
      };
      m.querySelector("#gUp").onclick=()=>move(-1);
      m.querySelector("#gDown").onclick=()=>move(1);
      m.querySelector("#gDel").onclick=async()=>{
        if(!await confirmDel(`Удалить группу «${g.name}»${itemsOf(gid).length?` и её товары (${itemsOf(gid).length})`:""}?`))return;
        const its=itemsOf(gid),was={...S.groups[gid]},back=snapshot(its.map(it=>it.id));
        closeModal();
        its.forEach(it=>del("items",it.id));
        del("groups",gid);
        // сначала группа, потом товары: база не берёт товар с группой, которой нет
        toast("Удалено: "+cut(g.name),6000,{label:"Вернуть",fn:()=>{if(!S.groups[gid])put("groups",gid,was);back()}});
      };
    }
  });
}

function itemModal(id,gidDefault,normDefault){
  const it=id?S.items[id]:{name:"",groupId:gidDefault||"",emoji:(S.groups[gidDefault]||{}).emoji||"🛒",image:"",need:false,norm:normDefault||0};
  let image=it.image||"";const startImage=image;let uploaded=[];
  openPanel(`<h2>${id?"Товар":"Новый товар"}</h2>
    <form id="itf" class="fld" style="gap:12px">
      <div class="fld"><label for="iName">Название</label><input id="iName" required value="${esc(it.name)}" placeholder="Например, корм для кошки"></div>
      ${id&&it.oneOff?`<label class="keep"><input type="checkbox" id="iKeep"> Сохранить в справочник как постоянный товар</label>`:""}
      <div class="fld"><label for="iNote">Заметка</label><input id="iNote" value="${esc(it.note||"")}" placeholder="например, Сонечко или Хмаринка"></div>
      <div class="fld"><label for="iGroup">Группа</label><select id="iGroup">${groupOptions(id&&!S.groups[it.groupId]?"":it.groupId||null)}</select></div>
      <div class="grid2"><div class="fld"><label for="iNorm">Заначка: норма, шт</label><input id="iNorm" type="number" min="0" inputmode="numeric" value="${esc(it.norm||"")}" placeholder="не отслеживать"></div>
      <div class="fld"><label for="iEvery">Напоминать раз в, дней</label><input id="iEvery" type="number" min="1" inputmode="numeric" value="${esc(it.checkEvery||14)}"></div></div>
      <div class="fld"><label for="iStore">Где покупать</label><select id="iStore"><option value="">Где угодно</option>${storesSorted().map(s=>`<option value="${esc(s.id)}"${s.id===it.storeId?" selected":""}>${esc(s.emoji||"")} ${esc(s.name)}</option>`).join("")}</select></div>
      <div class="fld"><label>Картинка</label><div class="photo"><div class="pic" id="iPrev"></div>
        ${assets?`<label class="btn" for="iFile">Загрузить фото</label><input id="iFile" type="file" accept="image/*" hidden><button type="button" class="btn ghost" id="iNoPhoto"${image?"":" hidden"}>Убрать фото</button>`:`<span class="qty">Можно выбрать значок ниже</span>`}</div></div>
      <div class="fld"><label for="iEm">Значок (если нет фото)</label><input id="iEm" value="${esc(it.emoji||"")}" maxlength="8">${emojiPicker(it.emoji)}</div>
      <div class="mact">${id?`<button type="button" class="btn danger left" id="iDel" aria-label="Удалить">🗑</button>`:""}<button type="button" class="btn" data-close>Отмена</button><button class="btn pri" type="submit" id="iSave">Сохранить</button></div>
    </form>`,m=>{
    const em=m.querySelector("#iEm"),prev=m.querySelector("#iPrev");
    const paint=()=>{prev.innerHTML=image?`<img src="${esc(imgSrc(image))}" alt="">`:esc(em.value||"🛒");const nb=m.querySelector("#iNoPhoto");if(nb)nb.hidden=!image};
    paint();em.addEventListener("input",paint);wireEmoji(m,em);
    if(!id)m.querySelector("#iName").focus();
    const file=m.querySelector("#iFile");
    if(file)file.addEventListener("change",async()=>{
      const f=file.files[0];if(!f)return;
      const save=m.querySelector("#iSave");save.disabled=true;save.textContent="Загружаю фото…";
      try{const blob=await shrink(f);const r=await assets.upload(blob,{type:"image/jpeg"});image=r.id;uploaded.push(r.id);paint()}
      catch(e){console.error(e);toast(e&&e.code==="too_large"?"Фото слишком большое":"Не получилось загрузить фото")}
      save.disabled=false;save.textContent="Сохранить";file.value="";
    });
    const nb=m.querySelector("#iNoPhoto");if(nb)nb.onclick=()=>{image="";paint()};
    // a cancelled dialog leaves no orphan uploads behind
    onClose=()=>{uploaded.filter(x=>x!==image||!committed).forEach(x=>assets&&assets.delete(x).catch(()=>{}))};
    let committed=false;
    m.extra=()=>image;
    wireForm(m,m.querySelector("#itf"),m.querySelector("#iName"),async name=>{
      if(m.querySelector("#iSave").disabled){toast("Фото ещё загружается");return false}
      const data={name,note:m.querySelector("#iNote").value.trim(),groupId:m.querySelector("#iGroup").value,emoji:em.value.trim()||"🛒",image,storeId:m.querySelector("#iStore").value,
        norm:Math.max(0,Math.round(+m.querySelector("#iNorm").value||0)),checkEvery:Math.max(1,Math.round(+m.querySelector("#iEvery").value||14))};
      const keep=m.querySelector("#iKeep");if(keep&&keep.checked)data.oneOff=false;
      // новый, переименованный или ставший постоянным — нет ли такого же
      const same=(!id||nameKey(name)!==nameKey(it.name)||data.oneOff===false)&&sameName(name,id);
      if(same&&await ask(`Товар «${same.name}» уже есть`,[{v:null,label:"Остаться"},{v:"yes",label:"Всё равно сохранить"}])!=="yes")return false;
      if(id)patch("items",id,data);else put("items",newId(),Object.assign({need:false,inCart:false,oneOff:false},data));
      committed=true;
      if(startImage&&startImage!==image&&assets)assets.delete(startImage).catch(()=>{});
      closeModal();
    });
    const delB=m.querySelector("#iDel");
    if(delB){delB.onclick=async()=>{
      if(!await confirmDel(`Удалить «${it.name}»?`))return;
      committed=true;
      if(startImage&&assets)assets.delete(startImage).catch(()=>{});
      closeModal();const back=snapshot([id]);del("items",id);toast("Удалено: "+cut(it.name),6000,{label:"Вернуть",fn:back});
    }}
  });
}

function storesModal(){
  const list=storesSorted();
  openPanel(`<h2>Магазины</h2>
    <div>${list.map(s=>{const u=safeUrl(s.url);const n=Object.values(S.items).filter(i=>i.storeId===s.id).length;
      return `<div class="srow"><span style="font-size:20px">${esc(s.emoji||"🏬")}</span><span class="nm"><b>${esc(s.name)}</b><span class="meta"><span>товаров: ${n}</span>${u?`<a class="slink" href="${esc(u)}" target="_blank" rel="noopener">сайт ↗</a>`:""}</span></span><button class="edit" data-store="${esc(s.id)}" aria-label="Изменить">${editSvg}</button></div>`}).join("")||'<p class="qty">Магазинов пока нет.</p>'}</div>
    <div class="mact"><button type="button" class="btn left" data-store="">+ Магазин</button><button type="button" class="btn pri" data-close>Готово</button></div>`,m=>{
    m.addEventListener("click",e=>{const b=e.target.closest("[data-store]");if(b)storeModal(b.dataset.store||null)});
  });
}
function storeModal(sid){
  const s=sid?S.stores[sid]:{name:"",emoji:"🏬",url:"",searchUrl:""};
  const n=sid?Object.values(S.items).filter(i=>i.storeId===sid).length:0;
  openPanel(`<h2>${sid?"Магазин":"Новый магазин"}</h2>
    <form id="sf" class="fld" style="gap:12px">
      <div class="fld"><label for="sName">Название</label><input id="sName" required value="${esc(s.name)}" placeholder="Например, EVA"></div>
      <div class="fld"><label for="sEm">Значок</label><input id="sEm" value="${esc(s.emoji||"")}" maxlength="8"></div>
      <div class="fld"><label for="sUrl">Сайт</label><input id="sUrl" type="url" value="${esc(s.url||"")}" placeholder="https://..."></div>
      <div class="fld"><label for="sSearch">Ссылка поиска</label><input id="sSearch" value="${esc(s.searchUrl||"")}" placeholder="https://site.ua/search?q={q}"></div>
      <div class="mact">${sid?`<button type="button" class="btn danger left" id="sDel" aria-label="Удалить">🗑</button>`:""}<button type="button" class="btn" id="sBack">Назад</button><button class="btn pri" type="submit">Сохранить</button></div>
    </form>`,m=>{
    if(!sid)m.querySelector("#sName").focus();
    m.querySelector("#sBack").onclick=()=>guard(storesModal);
    wireForm(m,m.querySelector("#sf"),m.querySelector("#sName"),name=>{
      const data={name,emoji:m.querySelector("#sEm").value.trim(),url:m.querySelector("#sUrl").value.trim(),searchUrl:m.querySelector("#sSearch").value.trim()};
      if(sid)patch("stores",sid,data);
      else{const max=Math.max(0,...Object.values(S.stores).map(x=>x.order||0));put("stores",newId(),Object.assign({order:max+1},data))}
      storesModal();
    });
    const delB=m.querySelector("#sDel");
    if(delB){delB.onclick=async()=>{
      if(!await confirmDel(`Удалить магазин «${s.name}»?${n?` Его товары (${n}) станут «Где угодно».`:""}`))return;
      for(const [id,it] of Object.entries(S.items))if(it.storeId===sid)patch("items",id,{storeId:""});
      await del("stores",sid);storesModal();
    }}
  });
}

function shrink(file){
  return new Promise((res,rej)=>{
    const img=new Image(),url=URL.createObjectURL(file);
    img.onload=()=>{const max=480,k=Math.min(1,max/Math.max(img.width,img.height));
      const c=document.createElement("canvas");c.width=Math.round(img.width*k);c.height=Math.round(img.height*k);
      c.getContext("2d").drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(url);
      c.toBlob(b=>b?res(b):rej(new Error("encode")),"image/jpeg",.85)};
    img.onerror=()=>{URL.revokeObjectURL(url);rej(new Error("decode"))};
    img.src=url;
  });
}

// пометка «Нет связи» (offline.js) стоит над нижней полосой, какой бы высоты та ни была; ничего не сдвигает
function chipPlace(){const sh=$("#share"),ab=$(".abar")||$(".nygo"),h=sh.hidden?(ab&&ab.offsetHeight?ab.offsetHeight+12:0):sh.offsetHeight;document.body.style.setProperty("--chip",h+"px");toastPlace()}
// сообщение — над тем, что внизу сейчас: сменилась вкладка — переставить. Кнопка 🎄/проверки поднялась со дна (конец списка) — под ней место есть
function toastPlace(){const el=$(".toast");if(!el)return;const sh=$("#share"),ab=$(".abar")||$(".nygo"),r=ab&&ab.getBoundingClientRect(),chip=$("#net-chip");
  let h=!sh.hidden?sh.offsetHeight:r&&r.height&&innerHeight-r.bottom<72?Math.max(0,innerHeight-r.top):0;
  if(chip)h=Math.max(h,parseFloat(document.body.style.getPropertyValue("--chip"))||0)+32;
  el.style.bottom=h?h+10+"px":"";
  // открыто окно — не на его кнопках. Место окна — без движения (offset*): пока оно выезжает, прямоугольник ещё чужой
  const m=$("#modalRoot .modal"),act=m&&m.querySelector(".mact");if(!act)return;
  const t=el.getBoundingClientRect(),bot=m.offsetTop+m.offsetHeight,top=bot-act.offsetHeight;
  if(t.right>m.offsetLeft&&t.left<m.offsetLeft+m.offsetWidth&&t.bottom>top-12&&t.top<bot+12)el.style.bottom=innerHeight-top+10+"px"}
addEventListener("resize",chipPlace);
let tt=null;
// act — кнопка в сообщении ({label, fn}), например «Вернуть». Сообщение нажатий не ловит (кроме своей кнопки):
// под ним остаются рабочими − / + / ✎ строки; над полосой «Отправить список» — по её настоящей высоте
function toast(msg,ms,act){let el=$(".toast");const fresh=!el;if(!el){el=document.createElement("div");el.className="toast";el.setAttribute("role","status");document.body.appendChild(el)}
  el.textContent=msg;
  if(act){const b=document.createElement("button");b.type="button";b.className="tact";b.textContent=act.label;b.onclick=()=>{clearTimeout(tt);MO.toastOut(el);act.fn()};el.append(b)}
  toastPlace();
  clearTimeout(tt);MO.toastIn(el,fresh);tt=setTimeout(()=>MO.toastOut(el),ms||(/^Не удалось/.test(msg)?7000:2200))}

NY.init({S,main,esc,render,put,patch,del,newId,nameKey,sameName,allItems,snapshot,markNeed,toast,shifted,guard,openPanel,closeModal,wireForm,wireEmoji,confirmDel});
if(OFF.savedUser())setUser(OFF.savedUser()); // не ждать, пока supabase полминуты пробует обновить вход без связи
if(navigator.storage&&navigator.storage.persist)navigator.storage.persist().catch(()=>{}); // просьба браузеру не чистить данные приложения
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(e=>console.error(e));
// Закрыли раньше, чем всё ушло: браузер разбудит sw.js, когда есть связь, и придёт уведомление (sw.js, tellUnsent).
// Не умеет браузер (не Chrome) — остаётся пометка «Нет связи · отправлю позже».
function askSync(){navigator.serviceWorker?.ready.then(r=>r.sync?.register("unsent")).catch(()=>{})}
addEventListener("offline",askSync);
// связь есть, а пометка всё равно висит — база отказала в записи: открыть приложение не поможет, не напоминать
document.addEventListener("visibilitychange",async()=>{if(document.hidden&&(OFF.off||(await OFF.count().catch(()=>0)&&!document.getElementById("net-chip"))))askSync()});
// после загрузки: нет связи — попросить; всё ушло — напоминание убрать
async function unsentMark(){
  if(OFF.off)return askSync();
  if(await OFF.count().catch(()=>1))return;
  navigator.serviceWorker?.ready.then(r=>r.getNotifications({tag:"unsent"})).then(l=>l.forEach(n=>n.close())).catch(()=>{});
}
})();

// Версия на экране и сверка с сайтом (ревизия 22.11.2026). Номер — в version.js: каждая выкладка ставит новый
// (крючок перед коммитом не пустит изменение docs/ без него). На сайте новее — полоска «Есть новая версия».
const verText=()=>"Версия "+(window.APP_VERSION||"?");
async function checkVersion(){
  if(!window.APP_VERSION||document.getElementById("updBar"))return;
  try{
    const m=(await (await fetch("version.js",{cache:"no-cache"})).text()).match(/APP_VERSION\s*=\s*"([^"]+)"/);
    if(!m||m[1]===window.APP_VERSION)return;
    const b=document.createElement("div");b.id="updBar";b.className="upd-bar";
    b.innerHTML='Есть новая версия <button type="button">Обновить</button>';
    b.querySelector("button").onclick=()=>location.reload();
    document.body.appendChild(b);
  }catch(e){}
}
checkVersion();
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")checkVersion()});
