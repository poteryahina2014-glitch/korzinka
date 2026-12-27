// Количество с единицей (кг, г, мл…) — для странички 🎄 и вкладки «Купить». Отдельных полей в базе нет, всё хранится словами,
// чтобы и прежняя версия Корзинки на другом устройстве показывала то же самое:
//   в блюде — «Яйца — 6 шт», у товара в «Купить» — в конце заметки «🎄 300 г».
const KOL=(()=>{
const UNITS=["г","кг","мл","л","шт","уп","бан","бут"];
const U="(кг|г|мл|л|шт|уп|бан|бут)",N="(\\d+(?:[.,]\\d+)?)";
const SAVED=new RegExp(`^(.+) — ${N} ${U}$`),TYPED=new RegExp(`^(.+?)[\\s—–-]+${N}\\s*${U}\\.?$`,"i"),NOTE=/(^| · )🎄 (.+)$/;
const val=q=>+String(q).replace(",",".");
const num=q=>String(+q.toFixed(3)).replace(".",",");
const parse=s=>{const m=String(s).match(SAVED);return m?{n:m[1],q:val(m[2]),u:m[3]}:{n:String(s),q:0,u:""}};
// вписано в поле «Продукт»: «сыр 300 г»; «молоко 2,5%» — просто название
const typed=s=>{const m=s.match(TYPED);return m&&val(m[2])>0?join(m[1],val(m[2]),m[3].toLowerCase()):s};
const join=(n,q,u)=>q>0?`${n} — ${num(q)} ${u}`:n;
// сложить: г с кг и мл с л — вместе, остальное — рядом: «150 г + 1 шт»
function total(parts){
  const sum=new Map();
  parts.forEach(({q,u})=>{if(!(q>0))return;const [b,k]=u==="кг"?["г",1000]:u==="л"?["мл",1000]:[u,1];sum.set(b,(sum.get(b)||0)+q*k)});
  return [...sum].map(([u,q])=>q>=1000&&(u==="г"||u==="мл")?num(q/1000)+(u==="г"?" кг":" л"):num(q)+" "+u).join(" + ");
}
// похожие названия: регистр, ё, порядок слов и окончания не важны («яйцо» = «Яйца»); разные слова — разные продукты
const like=s=>String(s||"").toLowerCase().replace(/ё/g,"е").split(/[\s(),«»"]+/).filter(Boolean)
  .map(w=>{const c=w.replace(/[аеиоуыэюяйьіїє]{1,2}$/,"");return c.length>2?c:w}).sort().join(" ");
const own=note=>String(note||"").replace(NOTE,"");
const amt=it=>(String(it.note||"").match(NOTE)||[])[2]||"";
const note=(old,a)=>[own(old),a&&"🎄 "+a].filter(Boolean).join(" · ");
// переключатель «Количество» — свой на каждом устройстве
let on=true;try{on=localStorage.getItem("korz_kolvo")!=="0"}catch(e){}
return {UNITS,val,num,parse,typed,join,total,like,own,amt,note,on:()=>on,flip(){on=!on;try{localStorage.setItem("korz_kolvo",on?"1":"0")}catch(e){}}};
})();
