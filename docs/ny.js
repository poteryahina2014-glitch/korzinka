// Новогодняя страничка: подарки, меню, продукты из меню → «Купить». Эскиз — «Эскизы\Новый год.html», её «да» 20.12.2026.
// Таблица k_ny (003_novyi_god.sql). Инструменты приложения приходят из app.js через NY.init.
window.NY=(()=>{
let A,S;
const SECT=[["salad","🥗","Салаты"],["hot","🍗","Горячее"],["snack","🧀","Закуски"],["sweet","🍰","Сладкое"],["drink","🥂","Напитки"]];
const ST=["Идея","Куплено","Упаковано"];
const FACES=["👩","👨","👵","👴","👧","👦","💃","🧑","👫","🐱","🐶","🎁"];
let sec="g",open=null,year=null;
// с июля готовимся к следующему году
const curYear=(d=new Date())=>d.getFullYear()+(d.getMonth()>=6?1:0);
// 🎄 в шапке — с 1 декабря по 15 января, в остальное время — в настройках
const season=(d=new Date())=>d.getMonth()===11||(d.getMonth()===0&&d.getDate()<=15);
const Y=()=>year||curYear();
const rows=(kind,y=Y())=>Object.entries(S.ny).map(([id,v])=>({id,...v})).filter(r=>r.year===y&&r.kind===kind).sort((a,b)=>a.order-b.order||String(a.name).localeCompare(b.name,"ru"));
const list=r=>Array.isArray(r.list)?r.list:[];
const years=()=>[...new Set([curYear(),...Object.values(S.ny).map(r=>r.year)])].sort((a,b)=>a-b);
let lastOrd=0;
const nextOrd=()=>lastOrd=Math.max(lastOrd+1,Date.now());
const row0=(id,k,n)=>{const l=list(S.ny[id]||{});return l[k]!=null&&KOL.parse(l[k]).n===n?k:l.findIndex(x=>KOL.parse(x).n===n)};
const add=(kind,name,o={})=>{const id=A.newId();A.put("ny",id,{year:Y(),kind,name,emoji:"",section:"",list:[],order:nextOrd(),...o});return id};

// продукты всех блюд без повторов: название, в каких блюдах, отметка (home / sent / "")
function products(){
  const m=new Map(),marks=new Map(rows("prod").reverse().map(r=>[KOL.like(r.name),r]));
  rows("dish").forEach(d=>list(d).forEach(s=>{
    const x=KOL.parse(s),k=KOL.like(x.n),r=marks.get(k),p=m.get(k)||{key:k,name:x.n,parts:[],mark:r?r.section:"",was:r&&list(r)[0]||""};
    p.parts.push({...x,dish:d.name});
    m.set(k,p);
  }));
  return [...m.values()].map(p=>{
    const sum=KOL.on()?KOL.total(p.parts):"",item=inBuy(p.name);
    // уже в «Купить», но количество с тех пор поменялось — предложить исправить
    const upd=KOL.on()&&p.mark==="sent"&&!!item&&(sum!==p.was||(!!sum&&!KOL.amt(item)));
    return {...p,sum,item,upd,dishes:[...new Set(p.parts.map(x=>x.dish))]};
  }).sort((a,b)=>a.name.localeCompare(b.name,"ru"));
}
// товар с таким же названием, нет — с похожим
const same=(name,ok)=>{const its=A.allItems().filter(ok);return its.find(x=>A.nameKey(x.name)===A.nameKey(name))||its.find(x=>KOL.like(x.name)===KOL.like(name))};
// новый продукт — сразу в «Справочник» (в «Без группы»), чтобы название подсказывалось дальше
const NEW={groupId:"",storeId:"",emoji:"🎄",need:false,inCart:false,oneOff:false};
function learn(name){
  const it=same(name,()=>true);
  if(!it)A.put("items",A.newId(),{name,...NEW});
  else if(it.oneOff)A.patch("items",it.id,{oneOff:false});
}
// убрали продукт из блюда (опечатка) — и из «Справочника», если он попал туда только отсюда и ничем не занят; вернёт, как было
function forget(name){
  const it=A.allItems().find(x=>A.nameKey(x.name)===A.nameKey(name)),used=Object.values(S.ny).some(r=>r.kind==="dish"&&list(r).some(x=>KOL.like(KOL.parse(x).n)===KOL.like(name)));
  if(!it||used||it.need||it.oneOff||it.emoji!=="🎄"||it.groupId||it.storeId||it.note||it.image||+it.norm>0||(it.history||[]).length)return ()=>{};
  const back=A.snapshot([it.id]);A.del("items",it.id);return back;
}
const inBuy=name=>same(name,x=>x.need);
const toBuy=()=>products().filter(p=>!p.mark||p.upd);
function mark(p,v,was=""){
  const had=rows("prod").filter(r=>KOL.like(r.name)===p.key),l=was?[was]:[];
  if(v&&had.length)A.patch("ny",had[0].id,{section:v,list:l});
  else if(v)add("prod",p.name,{section:v,list:l});
  else had.forEach(r=>A.del("ny",r.id));
}
// «яйца, майонез» — сразу несколько; запятая в скобках («Консервы (горошек, кукуруза)») и между цифрами («молоко 2,5%») — часть названия
const split=s=>s.split(/,(?![^(]*\))(?!(?<=\d,)\d)/).map(x=>x.trim()).filter(Boolean);

function addForm(key,ph,listId=""){
  return `<form class="nyadd" data-nyadd="${A.esc(key)}" autocomplete="off"><input id="ny-${A.esc(key)}" placeholder="${ph}" aria-label="${ph}"${listId?` list="${listId}"`:""}><button aria-label="Добавить">＋</button></form>`;
}
// продукты раскрытого блюда: с количеством — строками, без — как раньше, ярлычками
const units=new Map(); // единицу выбрали, а число ещё не вписали
function ings(id,ing){
  if(!ing.length)return "";
  const esc=A.esc,ps=ing.map(KOL.parse),del=(x,j)=>`<button data-ny="ingdel" data-id="${esc(id)}" data-k="${j}" aria-label="Убрать: ${esc(x.n)}">✕</button>`;
  if(!KOL.on())return `<div class="nychips">${ps.map((x,j)=>`<span>${esc(x.n)}${del(x,j)}</span>`).join("")}</div>`;
  return ps.map((x,j)=>{const u=x.u||units.get(id+x.n)||"г";
    return `<div class="nyq" data-id="${esc(id)}" data-k="${j}" data-n="${esc(x.n)}"><b>${esc(x.n)}</b><input inputmode="decimal" maxlength="7" value="${x.q?KOL.num(x.q):""}" aria-label="Сколько: ${esc(x.n)}"><select aria-label="Единица: ${esc(x.n)}">${KOL.UNITS.map(v=>`<option${v===u?" selected":""}>${v}</option>`).join("")}</select>${del(x,j)}</div>`}).join("");
}
// подсказки в поле «Продукт»: «Справочник» и всё, что уже вписано в меню
function hints(){
  const m=new Map(A.allItems().filter(x=>!x.oneOff).map(x=>[A.nameKey(x.name),x.name]));
  products().forEach(p=>p.parts.forEach(x=>{const k=A.nameKey(x.n);if(!m.has(k))m.set(k,x.n)}));
  return [...m.values()].sort((a,b)=>a.localeCompare(b,"ru"));
}
function html(){
  const esc=A.esc,ps=rows("person"),ds=rows("dish"),pr=products(),buy=pr.filter(p=>!p.mark||p.upd);
  const gifts=ps.flatMap(list),got=gifts.filter(g=>g.s>0).length;
  const ys=years(),i=ys.indexOf(Y()),days=Math.ceil((new Date(Y(),0,1)-Date.now())/864e5);
  const prev=ys.filter(y=>y<Y()).reverse().find(y=>rows("person",y).length||rows("dish",y).length);
  const nav=(y,t,n)=>ys.length>1?`<button class="nyyr" data-ny="year" data-y="${y||""}" aria-label="${n}"${y?"":" disabled"}>${t}</button>`:"";
  let h=`<div class="ny s-${sec}"><div class="nyhero"><h1>${nav(ys[i-1],"‹","Прошлый год")}Новый год <b>${Y()}</b>${nav(ys[i+1],"›","Следующий год")}</h1><span>${days>0?`через ${days} дн.`:""}</span></div>`;
  h+=`<div class="nytabs" role="group" aria-label="Раздел">${[["g","🎁","Подарки"],["m","🍽️","Меню"],["p","🛒","Продукты"]].map(([k,e,t])=>`<button data-ny="sec" data-s="${k}" aria-pressed="${k===sec}"><i aria-hidden="true">${e}</i>${t}</button>`).join("")}</div>`;
  if(prev&&Y()===curYear()&&!ps.length&&!ds.length)h+=`<button class="btn pri nycopy" data-ny="copy" data-y="${prev}">Взять людей и меню из ${prev}</button>`;
  h+=`<button class="nysw" data-ny="kol" role="switch" aria-checked="${KOL.on()}">Количество<i aria-hidden="true"></i></button>`;
  h+=`<div class="nycols"><section class="nysec" data-s="g"><h2>Подарки <small>${gifts.length?`куплено ${got} из ${gifts.length}`:""}</small></h2>`;
  ps.forEach(p=>{
    h+=`<div class="nycard"><button class="nyhd" data-ny="person" data-id="${esc(p.id)}" aria-label="Изменить: ${esc(p.name)}"><i aria-hidden="true">${esc(p.emoji||"🎁")}</i><span>${esc(p.name)}</span><em aria-hidden="true">✎</em></button>`;
    list(p).forEach((g,k)=>h+=`<div class="nyrow"><button class="nyt" data-ny="gift" data-id="${esc(p.id)}" data-k="${k}">${esc(g.n)}</button><button class="nyst s${+g.s||0}" data-ny="st" data-id="${esc(p.id)}" data-k="${k}">${ST[+g.s||0]}</button></div>`);
    h+=addForm("g"+p.id,"Подарок")+`</div>`;
  });
  h+=`<div class="nycard solo">${addForm("who","Кому")}</div></section>`;
  h+=`<section class="nysec" data-s="m"><h2>Меню <small>${ds.length?`блюд: ${ds.length}`:""}</small></h2>`;
  SECT.forEach(([k,e,t],n)=>{
    h+=`<div class="nycard"><div class="nyhd"><i aria-hidden="true">${e}</i><span>${t}</span></div>`;
    // блюдо с незнакомым разделом — в первом, чтобы не пропало с экрана
    ds.filter(d=>d.section===k||(!n&&!SECT.some(x=>x[0]===d.section))).forEach(d=>{
      const on=open===d.id,ing=list(d);
      h+=`<div class="nyrow"><button class="nyt" data-ny="open" data-id="${esc(d.id)}" aria-expanded="${on}">${esc(d.name)}<small>${ing.length} ${on?"▴":"▾"}</small></button><button class="edit" data-ny="dish" data-id="${esc(d.id)}" aria-label="Изменить блюдо">✎</button></div>`;
      if(on)h+=`<div class="nying">${ings(d.id,ing)}${addForm("i"+d.id,"Продукт","nyItems")}</div>`;
    });
    h+=addForm("d"+k,"Блюдо")+`</div>`;
  });
  h+=`</section><section class="nysec" data-s="p"><h2>Продукты <small>${pr.length?`купить: ${buy.length}`:""}</small></h2>`;
  if(pr.length){
    h+=`<div class="nycard">`;
    pr.forEach(p=>{
      const note=p.upd?`в «Купить» ${KOL.amt(p.item)||"без количества"}`:p.mark==="home"?"дома":p.mark==="sent"?(p.item?"в списке «Купить»":"уже не в списке"):"";
      // сложено из нескольких блюд или написано по-разному — видно, из чего
      const many=KOL.on()&&p.parts.length>1&&!!p.sum,names=new Set(p.parts.map(x=>A.nameKey(x.n))).size>1;
      const from=many||names?p.parts.map(x=>x.dish+(names?` («${x.n}»)`:"")+(KOL.on()?" "+(x.q?KOL.num(x.q)+" "+x.u:"—"):"")).join(" · "):"";
      const sum=p.sum&&p.parts.some(x=>!x.q)?p.sum+" + ?":p.sum;
      h+=`<button class="nyrow nyprod ${p.upd?"upd":p.mark}" data-ny="prod" data-key="${esc(p.key)}" aria-pressed="${!!p.mark}"><i class="nyck" aria-hidden="true">${p.mark==="sent"&&!p.upd?"🛒":"✓"}</i><span class="nyt">${esc(p.name)}<small>${esc([note,from?`блюд: ${p.dishes.length}`:p.dishes.join(", ")].filter(Boolean).join(" · "))}</small>${from?`<small class="nyfrom">${esc(from)}</small>`:""}</span>${sum?`<span class="nysum">${esc(sum)}</span>`:""}</button>`;
    });
    h+=`</div>`;
    if(Y()===curYear())h+=`<div class="nygo"><button class="btn pri" data-ny="send"${buy.length?"":" disabled"}>${buy.length?`В «Купить»: ${buy.length}`:"Всё отмечено"}</button></div>`;
  }else h+=`<div class="empty"><b>В меню пока нет продуктов</b></div>`;
  h+=`</section></div><datalist id="nyItems">${hints().map(n=>`<option value="${esc(n)}">`).join("")}</datalist></div>`;
  return h;
}

// в «Купить»: товар из справочника отмечается, нового нет — добавляется и туда, и в «Справочник»
function send(){
  const buy=toBuy();if(!buy.length)return;
  const back=[];let n=0,m=0; // n — сколько списку прибавилось: то, что уже там, не считаем
  buy.forEach(p=>{
    const it=same(p.name,x=>x.need||!x.oneOff);
    if(it){
      back.push(A.snapshot([it.id]));
      if(!it.need){n++;A.markNeed(it)}
      // количество ставится заново, а не прибавляется: второе нажатие ничего не удваивает
      const note=KOL.note(S.items[it.id].note,p.sum);
      if(KOL.on()&&note!==(S.items[it.id].note||"")&&(p.sum||p.upd)){if(it.need)m++;A.patch("items",it.id,it.need&&p.sum?{note,inCart:false}:{note})}
    }
    else{n++;const id=A.newId();A.put("items",id,{name:p.name,...NEW,note:KOL.note("",p.sum),need:true,inCart:false});back.push(()=>S.items[id]&&A.del("items",id))}
    mark(p,"sent",p.sum);
  });
  A.toast([n&&`В «Купить» добавлено: ${n}`,m&&`${n?"к":"К"}оличество исправлено: ${m}`].filter(Boolean).join(", ")||"Уже в списке «Купить»",6000,{label:"Вернуть",fn:()=>{back.forEach(f=>f());buy.forEach(p=>mark(p,p.mark,p.was))}});
}
function copyFrom(y){
  if(rows("person").length||rows("dish").length)return;
  rows("person",y).forEach(p=>add("person",p.name,{emoji:p.emoji}));
  rows("dish",y).forEach(d=>add("dish",d.name,{section:d.section,list:[...list(d)]}));
}
const setList=(id,f)=>{const r=S.ny[id];if(!r)return;const l=[...list(r)];f(l);A.patch("ny",id,{list:l})};

// окно правки: название + свои поля; удаление — с вопросом
function edit(title,name,extra,onSave,delText,onDel){
  A.openPanel(`<h2>${title}</h2><form id="nyf" class="fld" style="gap:12px"><div class="fld"><label for="nyName">Название</label><input id="nyName" required value="${A.esc(name)}"></div>${extra||""}
    <div class="mact"><button type="button" class="btn danger left" id="nyDel" aria-label="Удалить">🗑</button><button type="button" class="btn" data-close>Отмена</button><button class="btn pri" type="submit">Сохранить</button></div></form>`,m=>{
    if(m.querySelector(".emojis"))A.wireEmoji(m,m.querySelector("#nyEm"));
    A.wireForm(m,m.querySelector("#nyf"),m.querySelector("#nyName"),v=>{onSave(v,m);A.closeModal()});
    m.querySelector("#nyDel").onclick=async()=>{if(await A.confirmDel(delText)){A.closeModal();onDel()}};
  });
}
function editPerson(id){
  const p=S.ny[id],n=list(p).length;
  edit("Кому",p.name,`<div class="fld"><label for="nyEm">Значок</label><input id="nyEm" value="${A.esc(p.emoji||"")}" maxlength="8"><div class="emojis">${FACES.map(x=>`<button type="button" data-em="${x}" aria-pressed="${x===p.emoji}">${x}</button>`).join("")}</div></div>`,
    (v,m)=>A.patch("ny",id,{name:v,emoji:m.querySelector("#nyEm").value.trim()}),`Удалить «${p.name}»${n?` и подарки (${n})`:""}?`,()=>A.del("ny",id));
}
function editGift(id,k){
  const g=list(S.ny[id])[k];if(!g)return;
  // пока окно открыто, с другого устройства список мог поменяться — ищем тот же подарок, а не номер строки
  const at=l=>l.findIndex(x=>x.n===g.n&&x.s===g.s);
  edit("Подарок",g.n,"",v=>setList(id,l=>{const i=at(l);if(i>=0)l[i]={...l[i],n:v}}),`Удалить подарок «${g.n}»?`,()=>setList(id,l=>{const i=at(l);if(i>=0)l.splice(i,1)}));
}
function editDish(id){
  const d=S.ny[id];
  edit("Блюдо",d.name,`<div class="fld"><label for="nySect">Раздел</label><select id="nySect">${SECT.map(([k,e,t])=>`<option value="${k}"${k===d.section?" selected":""}>${e} ${t}</option>`).join("")}</select></div>`,
    (v,m)=>A.patch("ny",id,{name:v,section:m.querySelector("#nySect").value}),`Удалить блюдо «${d.name}»?`,()=>A.del("ny",id));
}

// --- количество рядом с продуктом
const field=()=>{const x=document.activeElement;return x&&x.matches&&x.matches(".nyq input,.nyq select")?x:null};
// пока поле открыто, экран не перерисовываем: иначе пропал бы открытый выбор единицы или недописанное число
// busy: пока браузер переводит взгляд с поля на поле, открытым не числится ни одно
let busy=false;
const typing=()=>busy||!!field();
let down=false,late=false,tm=0;
// поле открыто, а «Продукты» рядом (широкий экран) — суммы обновить сразу; под пальцем ничего не меняем
function side(){
  if(down)return;
  const t=document.createElement("template"),q='.nysec[data-s="p"]';t.innerHTML=html();
  const a=A.main.querySelector(q),b=t.content.querySelector(q);if(a&&b)a.replaceWith(b);
}
function saveQ(f,loud){
  const w=f.closest(".nyq"),id=w.dataset.id,n=w.dataset.n,inp=w.querySelector("input"),u=w.querySelector("select").value,v=inp.value.trim();
  if(!S.ny[id])return;
  const k=row0(id,+w.dataset.k,n);if(k<0)return;
  if(v&&!/^\d+([.,]\d*)?$/.test(v)){if(loud){const x=KOL.parse(list(S.ny[id])[k]);inp.value=x.q?KOL.num(x.q):"";A.toast("Количество — числом, например 1,5")}return}
  units.set(id+n,u);
  const s=KOL.join(n,KOL.val(v||0),u);
  if(s!==list(S.ny[id])[k])setList(id,l=>{l[k]=s});
}
function wire(){
  A.main.addEventListener("input",e=>{if(e.target.matches(".nyq input")){clearTimeout(tm);const f=e.target;tm=setTimeout(()=>f.isConnected&&saveQ(f),600)}});
  A.main.addEventListener("change",e=>{if(e.target.closest(".nyq")){clearTimeout(tm);busy=true;try{saveQ(e.target,true)}finally{busy=false}}});
  A.main.addEventListener("keydown",e=>{if(e.key==="Enter"&&e.target.matches(".nyq input")){e.preventDefault();e.target.blur()}});
  // вышли из полей — перерисовать, но не под пальцем: иначе нажатие на кнопку рядом потерялось бы
  const fresh=()=>setTimeout(()=>{if(late&&!down&&!typing()){late=false;A.render()}},60);
  A.main.addEventListener("focusout",e=>{if(e.target.closest(".nyq")){late=true;fresh()}});
  addEventListener("pointerdown",()=>{down=true},true);
  for(const t of ["pointerup","pointercancel"])addEventListener(t,()=>{down=false;if(late)fresh()},true);
}

function click(e){
  const t=e.target.closest("[data-ny]");if(!t)return;
  const f=field();if(f)f.blur(); // дописать число до того, как экран сменится
  const a=t.dataset.ny,id=t.dataset.id,k=+t.dataset.k;
  if(id&&!S.ny[id])return;
  if(a==="sec"){sec=t.dataset.s;A.render();scrollTo(0,0)}
  else if(a==="year"){year=+t.dataset.y||null;open=null;A.render()}
  else if(a==="kol"){KOL.flip();A.render()}
  else if(a==="copy")copyFrom(+t.dataset.y);
  else if(a==="st")setList(id,l=>{if(l[k])l[k]={...l[k],s:((+l[k].s||0)+1)%3}});
  else if(a==="open"){open=open===id?null:id;A.render()}
  else if(a==="ingdel"){const x=list(S.ny[id])[k];if(x==null)return;setList(id,l=>l.splice(k,1));const back=forget(KOL.parse(x).n);
    // возвращаем один продукт, а не весь прежний список: вписанное после удаления остаётся
    A.toast(`Убрано: ${KOL.parse(x).n}`,5000,{label:"Вернуть",fn:()=>{back();setList(id,l=>{if(!l.some(y=>A.nameKey(KOL.parse(y).n)===A.nameKey(KOL.parse(x).n)))l.splice(k,0,x)})}})}
  else if(a==="prod"){const p=products().find(x=>x.key===t.dataset.key);if(p)mark(p,p.mark?"":"home")}
  else if(a==="send"){if(e.detail)A.shifted();send()}
  else if(a==="person")A.guard(()=>S.ny[id]&&editPerson(id));
  else if(a==="gift")A.guard(()=>S.ny[id]&&editGift(id,k));
  else if(a==="dish")A.guard(()=>S.ny[id]&&editDish(id));
}
const focusOn=id=>{A.render();const x=document.getElementById(id);if(x)x.focus()};
function submit(e){
  const key=e.target.dataset.nyadd;if(!key)return;e.preventDefault();
  const inp=e.target.querySelector("input"),v=inp.value.trim();if(!v)return;
  inp.value="";const rest=key.slice(1);
  if(key==="who"){focusOn("ny-g"+add("person",v,{emoji:"🎁"}))}
  else if(key[0]==="g")setList(rest,l=>l.push({n:v,s:0}));
  else if(key[0]==="d")open=add("dish",v,{section:rest});
  else if(key[0]==="i"){setList(rest,l=>split(v).map(KOL.typed).forEach(x=>{
    const p=KOL.parse(x),i=l.findIndex(y=>A.nameKey(KOL.parse(y).n)===A.nameKey(p.n));
    if(i<0)l.push(x);else if(p.q)l[i]=KOL.join(KOL.parse(l[i]).n,p.q,p.u); // уже есть — обновить количество
  }));split(v).map(KOL.typed).forEach(x=>learn(KOL.parse(x).n))}
  // новое блюдо раскрыто — сразу к его продуктам, новый человек — к его подаркам
  if(key[0]==="d")focusOn("ny-i"+open);
}

/* снег: только на этой вкладке, за карточками; отключён при «меньше движения» */
let cv=null,flakes=[],raf=0;
function snow(on){
  if(on&&!cv&&!matchMedia("(prefers-reduced-motion:reduce)").matches){
    cv=document.createElement("canvas");cv.className="nysnow";cv.setAttribute("aria-hidden","true");document.body.prepend(cv);
    const c=cv.getContext("2d");
    const size=()=>{if(!cv)return;cv.width=innerWidth;cv.height=innerHeight;flakes=Array.from({length:Math.min(80,Math.round(innerWidth/12))},()=>({x:Math.random()*innerWidth,y:Math.random()*innerHeight,r:1+Math.random()*2.2,v:.25+Math.random()*.55}))};
    size();addEventListener("resize",size);
    const tick=()=>{if(!cv)return;c.clearRect(0,0,cv.width,cv.height);c.fillStyle="rgba(255,255,255,.5)";
      for(const f of flakes){f.y=(f.y+f.v)%cv.height;c.beginPath();c.arc(f.x+Math.sin(f.y/45)*10,f.y,f.r,0,7);c.fill()}
      raf=requestAnimationFrame(tick)};
    tick();cv.off=()=>removeEventListener("resize",size);
  }else if(!on&&cv){cancelAnimationFrame(raf);cv.off();cv.remove();cv=null}
}
let shown=false;
function show(on){
  if(on===shown)return;shown=on;
  document.body.classList.toggle("ny-on",on);snow(on);
  const m=document.querySelector('meta[name="theme-color"]');if(m)m.content=on?"#17302a":VID.bar();
}
return {init(api){A=api;S=api.S;A.main.addEventListener("click",click);A.main.addEventListener("submit",submit);wire()},html,show,typing,side,season,curYear};
})();
