// Can an AI write Patter from its grammar alone? Give it LANGUAGE.md section 5 and tasks.md, nothing else, and have it write
// t1.txt … t5.txt. Then: GRIDLET_CORE=<core> node test/ai/check.mjs <folder>. Hand back what this prints for a second try.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Core, book, sheet, short } from '../engine/core.mjs';
const n=v=>({t:'number',v}),t=v=>({t:'text',v});
export async function open(){const cells=[];[['Tea',2,30],['Milk',1,4],['Jam',5,12],['Rice',3,2],['Oil',9,10]].forEach((r,i)=>r.forEach((v,c)=>cells.push({row:i,col:c,content:typeof v==='number'?n(v):t(v)})));
return Core.open(book(sheet({id:'s1',name:'Stock',columns:[{id:0,name:'item'},{id:1,name:'price'},{id:2,name:'quantity'},{id:3,name:'total',rule:{text:'price * quantity',dialect:'patter'}}],cells}),sheet({id:'s2',name:'Orders',columns:[{id:0,name:'item'},{id:1,name:'quantity'},{id:2,name:'day'}]})))}
// drives a run; reply(wants) gives a Value
function drive(c,req,reply){const seen=[];let from=c.news.length;const ans=c.send(req);for(let g=0;g<200000;g++){while(c.more());const news=c.news.slice(from);from=c.news.length;let did=false;for(const x of news)if(x.say==='pause'){seen.push(x.wants);const v=reply(x.wants);if(v!==undefined){const r=c.say({ask:'answer',pause:x.pause,value:v});did=true;if(r.say==='refused')seen.push({refused:r.message})}}if(ans())break;if(!did&&c.news.length===from)throw Error('stuck, waiting for '+JSON.stringify(seen.at(-1)))}return{r:ans(),seen}}
const R=(c,a,b,s)=>c.read(a,b,s).map(r=>r.map(short));
const B={t:'blank'};
const act=(a)=>t(JSON.stringify(a));
const say=s=>JSON.stringify(s.filter(w=>/tell|note|mark/.test(w.want??'')));
const ex=(ok,m)=>{if(!ok)throw Error(m)};
const click=(c,l,reply)=>drive(c,{ask:'run',script:'x',handler:`click of [${l}]`,at:{sheet:'s1',row:0,col:0}},reply);
const done=o=>{ex(o.r.say==='done','the run failed: '+(o.r.message??JSON.stringify(o.r)));return o};
export const tests={
 t1(c){let o=done(click(c,'Discount',w=>w.want==='ask'?B:w.want==='tell'?B:undefined));ex(JSON.stringify(R(c,'B1','B5'))==='[[2],[1],[5],[3],[9]]','closing the question changed prices');
  o=done(click(c,'Discount',w=>w.want==='ask'?n(10):w.want==='tell'?B:undefined));const p=R(c,'B1','B5').flat().map(x=>Math.round(x*1e6)/1e6);ex(p+''==='1.8,1,4.5,3,9','prices after 10% are '+p);ex(/2/.test(say(o.seen)),'it said '+say(o.seen))},
 t2(c){let o=done(click(c,'Reorder',w=>w.want==='tell'?B:undefined));const r=R(c,'A1','C3','s2');ex(r[0][0]==='Milk'&&r[1][0]==='Rice'&&r[0][1]===20&&r[1][1]===20&&typeof r[0][2]==='number'&&r[2][0]==='','Orders holds '+JSON.stringify(r));ex(c.read('C1','C1','s2')[0][0].t==='date','day is not a date');
  c.type('C2','50');c.type('C4','50');o=done(click(c,'Reorder',w=>w.want==='tell'?B:undefined));ex(/Nothing to order/.test(say(o.seen)),'with none it said '+say(o.seen));ex(R(c,'A3','A3','s2')[0][0]==='','it ordered though there were none')},
 t3(c){let k=0,first;const o=done(click(c,'New item',w=>{if(w.want==='tell')return B;if(w.want!=='dialog')return;first??=w;const v=k===0?{item:'',price:'5',quantity:'1'}:k===1?{item:'Salt',price:'500',quantity:'3'}:{item:'Salt',price:'5',quantity:'3'};if(k===1)ex(w.marks.length,'an empty item was accepted');if(k===2)ex(w.marks.some(m=>m.field==='price'),'a price of 500 was accepted or not marked at price');k++;return act({do:'press',button:0,values:v})}));
  ex(k===3,'the dialog was answered '+k+' times');const q=first.parts.find(p=>p.field==='quantity');ex(q?.value?.v===1,'quantity starts at '+JSON.stringify(q?.value));ex(first.buttons+''==='Add,Cancel','buttons '+first.buttons);ex(R(c,'A6','D6')+''==='Salt,5,3,15','row 6 is '+R(c,'A6','D6'));
  done(click(c,'New item',w=>w.want==='dialog'?act({do:'press',button:1,values:{item:'No',price:'1',quantity:'1'}}):B));done(click(c,'New item',w=>w.want==='dialog'?act({do:'close',values:{}}):B));ex(R(c,'A7','A7')[0][0]==='','Cancel or closing added a row')},
 t4(c){const go=v=>{let from=c.news.length;c.type('B1',v);while(c.more());const runs=c.news.slice(from).filter(x=>x.say==='pause'&&x.wants.want==='run');return runs.map(x=>drive(c,{ask:'run',script:'x',handler:x.wants.handler,at:x.wants.at,...(x.wants.with===undefined?{}:{with:x.wants.with})},w=>w.want==='tell'?B:undefined))};
  const ok=go('7');ex(ok.length,'it does not run when a price changes');ok.map(done);ex(R(c,'B1','B1')[0][0]===7,'a good price was taken back');const bad=go('-3').map(done);ex(R(c,'B1','B1')[0][0]===7,'after -3 the price is '+R(c,'B1','B1'));ex(bad.some(o=>say(o.seen)!=='[]'),'it said nothing')},
 t5(c){const run=a=>done(click(c,'Get prices',w=>w.want==='call'?(ex(w.service==='shop.prices','called '+w.service),t(JSON.stringify(a))):w.want==='tell'?B:undefined));run({ok:true,status:200,data:{prices:[{item:'Tea',price:2.5},{item:'Oil',price:8},{item:'Nope',price:1}]},message:''});ex(R(c,'B1','B5')+''==='2.5,1,5,3,8','prices are '+R(c,'B1','B5'));const o=run({ok:false,status:500,message:'The shop is shut.',data:null});ex(/shop is shut/.test(say(o.seen)),'on failure it said '+say(o.seen))},
};
/** What is wrong with an answer, or null. */
export async function check(k, source) {
  const c = await open(); c.apply({ op: 'script', id: 'x', source });
  const m = c.say({ ask: 'run', script: 'x', handler: '' }); if (m.say === 'refused') return m.message;
  try { await tests[k](c); return null; } catch (e) { return `Wrong: ${e.message.slice(0, 400)}`; }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let good = 0;
  for (const k of Object.keys(tests)) { const p = `${process.argv[2]}/${k}.txt`, no = existsSync(p) ? await check(k, readFileSync(p, 'utf8')) : 'Missing'; good += no ? 0 : 1; console.log(k, no ?? 'works'); }
  console.log(`${good} of 5`); process.exit();
}
