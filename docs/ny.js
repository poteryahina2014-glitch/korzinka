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
const add=(kind,name,o={})=>{const id=A.newId();A.put("ny",id,{year:Y(),kind,name,emoji:"",section:"",list:[],order:nextOrd(),...o});return id};

// продукты всех блюд без повторов: название, в каких блюдах, отметка (home / sent / "")
function products(){
  const m=new Map(),marks=new Map(rows("prod").map(r=>[A.nameKey(r.name),r.section]));
  rows("dish").forEach(d=>list(d).forEach(n=>{
    const k=A.nameKey(n),p=m.get(k)||{key:k,name:n,dishes:[],mark:marks.get(k)||""};
    if(!p.dishes.includes(d.name))p.dishes.push(d.name);
    m.set(k,p);
  }));
  return [...m.values()];
}
const toBuy=()=>products().filter(p=>!p.mark);
function mark(p,v){
  const had=rows("prod").filter(r=>A.nameKey(r.name)===p.key);
  if(v&&had.length)A.patch("ny",had[0].id,{section:v});
  else if(v)add("prod",p.name,{section:v});
  else had.forEach(r=>A.del("ny",r.id));
}
// «яйца, майонез» — сразу несколько; запятая в скобках («Консервы (горошек, кукуруза)») и между цифрами («молоко 2,5%») — часть названия
const split=s=>s.split(/,(?![^(]*\))(?!(?<=\d,)\d)/).map(x=>x.trim()).filter(Boolean);

function addForm(key,ph,listId=""){
  return `<form class="nyadd" data-nyadd="${A.esc(key)}" autocomplete="off"><input id="ny-${A.esc(key)}" placeholder="${ph}" aria-label="${ph}"${listId?` list="${listId}"`:""}><button aria-label="Добавить">＋</button></form>`;
}
function html(){
  const esc=A.esc,ps=rows("person"),ds=rows("dish"),pr=products(),buy=pr.filter(p=>!p.mark);
  const gifts=ps.flatMap(list),got=gifts.filter(g=>g.s>0).length;
  const ys=years(),i=ys.indexOf(Y()),days=Math.ceil((new Date(Y(),0,1)-Date.now())/864e5);
  const prev=ys.filter(y=>y<Y()).reverse().find(y=>rows("person",y).length||rows("dish",y).length);
  const nav=(y,t,n)=>ys.length>1?`<button class="nyyr" data-ny="year" data-y="${y||""}" aria-label="${n}"${y?"":" disabled"}>${t}</button>`:"";
  let h=`<div class="ny s-${sec}"><div class="nyhero"><h1>${nav(ys[i-1],"‹","Прошлый год")}Новый год <b>${Y()}</b>${nav(ys[i+1],"›","Следующий год")}</h1><span>${days>0?`через ${days} дн.`:""}</span></div>`;
  h+=`<div class="nytabs" role="group" aria-label="Раздел">${[["g","🎁","Подарки"],["m","🍽️","Меню"],["p","🛒","Продукты"]].map(([k,e,t])=>`<button data-ny="sec" data-s="${k}" aria-pressed="${k===sec}"><i aria-hidden="true">${e}</i>${t}</button>`).join("")}</div>`;
  if(prev&&Y()===curYear()&&!ps.length&&!ds.length)h+=`<button class="btn pri nycopy" data-ny="copy" data-y="${prev}">Взять людей и меню из ${prev}</button>`;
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
      if(on)h+=`<div class="nying">${ing.length?`<div class="nychips">${ing.map((x,j)=>`<span>${esc(x)}<button data-ny="ingdel" data-id="${esc(d.id)}" data-k="${j}" aria-label="Убрать: ${esc(x)}">✕</button></span>`).join("")}</div>`:""}${addForm("i"+d.id,"Продукт","nyItems")}</div>`;
    });
    h+=addForm("d"+k,"Блюдо")+`</div>`;
  });
  h+=`</section><section class="nysec" data-s="p"><h2>Продукты <small>${pr.length?`купить: ${buy.length}`:""}</small></h2>`;
  if(pr.length){
    h+=`<div class="nycard">`;
    pr.forEach(p=>{
      const same=A.allItems().find(x=>x.need&&A.nameKey(x.name)===p.key);
      const note=p.mark==="home"?"дома":p.mark==="sent"?(same?"в списке «Купить»":"уже не в списке"):"";
      h+=`<button class="nyrow nyprod ${p.mark}" data-ny="prod" data-key="${esc(p.key)}" aria-pressed="${!!p.mark}"><i class="nyck" aria-hidden="true">${p.mark==="sent"?"🛒":"✓"}</i><span class="nyt">${esc(p.name)}<small>${esc([note,p.dishes.join(", ")].filter(Boolean).join(" · "))}</small></span></button>`;
    });
    h+=`</div>`;
    if(Y()===curYear())h+=`<div class="nygo"><button class="btn pri" data-ny="send"${buy.length?"":" disabled"}>${buy.length?`В «Купить»: ${buy.length}`:"Всё отмечено"}</button></div>`;
  }else h+=`<div class="empty"><b>В меню пока нет продуктов</b></div>`;
  h+=`</section></div><datalist id="nyItems">${A.allItems().filter(x=>!x.oneOff).map(x=>`<option value="${esc(x.name)}">`).join("")}</datalist></div>`;
  return h;
}

// в «Купить»: товар из справочника отмечается, нового нет — добавляется разовым (после покупки пропадёт)
function send(){
  const buy=toBuy();if(!buy.length)return;
  const back=[];let n=0; // n — сколько списку прибавилось: то, что уже там, не считаем
  buy.forEach(p=>{
    const it=A.sameName(p.name);
    if(it){if(!it.need){n++;back.push(A.snapshot([it.id]));A.markNeed(it)}}
    else{n++;const id=A.newId();A.put("items",id,{name:p.name,groupId:"",storeId:"",emoji:"🎄",need:true,inCart:false,oneOff:true});back.push(()=>S.items[id]&&A.del("items",id))}
    mark(p,"sent");
  });
  A.toast(n?`В «Купить» добавлено: ${n}`:"Уже в списке «Купить»",6000,{label:"Вернуть",fn:()=>{back.forEach(f=>f());buy.forEach(p=>mark(p,""))}});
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

function click(e){
  const t=e.target.closest("[data-ny]");if(!t)return;
  const a=t.dataset.ny,id=t.dataset.id,k=+t.dataset.k;
  if(id&&!S.ny[id])return;
  if(a==="sec"){sec=t.dataset.s;A.render();scrollTo(0,0)}
  else if(a==="year"){year=+t.dataset.y||null;open=null;A.render()}
  else if(a==="copy")copyFrom(+t.dataset.y);
  else if(a==="st")setList(id,l=>{if(l[k])l[k]={...l[k],s:((+l[k].s||0)+1)%3}});
  else if(a==="open"){open=open===id?null:id;A.render()}
  else if(a==="ingdel"){const x=list(S.ny[id])[k];if(x==null)return;setList(id,l=>l.splice(k,1));
    // возвращаем один продукт, а не весь прежний список: вписанное после удаления остаётся
    A.toast(`Убрано: ${x}`,5000,{label:"Вернуть",fn:()=>setList(id,l=>{if(!l.some(y=>A.nameKey(y)===A.nameKey(x)))l.splice(k,0,x)})})}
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
  else if(key[0]==="i")setList(rest,l=>split(v).forEach(x=>{if(!l.some(y=>A.nameKey(y)===A.nameKey(x)))l.push(x)}));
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
return {init(api){A=api;S=api.S;A.main.addEventListener("click",click);A.main.addEventListener("submit",submit)},html,show,season,curYear};
})();
