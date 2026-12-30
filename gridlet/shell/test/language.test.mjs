// Whole scripts from the guide, and the answers to the tasks for AIs (test/ai), on the real core.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { check, tests } from './ai/check.mjs';
import { Core, book, sheet, short } from './engine/core.mjs';

test('the tasks for AIs can be done', async () => {
  for (const k of Object.keys(tests)) assert.equal(await check(k, readFileSync(new URL(`./ai/answers/${k}.txt`, import.meta.url), 'utf8')), null, k);
});

test('steps an entry goes through, as in the guide', async () => {
  const guide = readFileSync(new URL('../../docs/LANGUAGE.md', import.meta.url), 'utf8');
  const source = guide.split('**Steps an entry goes through**')[1].split('```')[1];
  const t=v=>({t:'text',v}),n=v=>({t:'number',v}),B={t:'blank'},names=a=>a.map((name,id)=>({id,name})),rows=a=>a.flatMap((r,i)=>r.map((v,c)=>({row:i,col:c,content:typeof v==='number'?n(v):t(v)})));
  const c=await Core.open(book(sheet({id:'s1',name:'Requests',columns:names(['id','what','state']),cells:rows([[1,'Broken lamp','draft'],[2,'Leak','draft']]),buttons:[{id:'b',label:'Next step'}]}),
 sheet({id:'s2',name:'Steps',columns:names(['from','action','to']),cells:rows([['draft','submit','waiting'],['waiting','approve','approved'],['waiting','send back','draft'],['approved','finish','done']])}),
 sheet({id:'s3',name:'History',columns:names(['entry','from','to','author','comment','when'])})));

  c.apply({ op: 'script', id: 'x', source });
  const as = user => c.ask({ ask: 'load', book: c.save(), journal: [], trusted: true, user });
  function drive(req,answers){let from=c.news.length;const seen=[],ans=c.send(req);for(;;){while(c.more());const news=c.news.slice(from);from=c.news.length;let did=false;for(const x of news)if(x.say==='pause'){const w=x.wants;seen.push(w.want+': '+JSON.stringify(w.text??w.title)+(w.choices?' '+JSON.stringify(w.choices.map(short)):''));if(!['ask','tell'].includes(w.want))continue;const v=w.want==='ask'?answers.shift():null;c.ask({ask:'answer',pause:x.pause,value:v===null?B:t(v)});did=true}if(ans())break;if(!did&&from===c.news.length)throw Error('stuck '+seen.at(-1))}assert.equal(ans().say, 'done', ans().message); return seen;}

  const next = (row, ...a) => drive({ ask: 'run', script: 'x', handler: 'click of [Next step]', at: { sheet: 's1', row, col: 0 } }, a);
  const by = (user, ...a) => { as(user); return next(0, ...a); };
  by('Ann', 'submit', 'Please fix');
  assert.match(by('Ben', 'send back', 'Which room?')[0], /\["approve","send back"\]/);
  by('Ann', 'submit', 'Room 4'); by('Ben', 'approve', 'OK'); by('Cy', 'finish', 'New bulb');
  assert.match(next(0)[0], /finished/); assert.match(next(1, 'submit', null).at(-1), /needs a comment/);
  const from = c.news.length; c.type('C2', 'done'); while (c.more());
  const runs = c.news.slice(from).filter(x => x.say === 'pause' && x.wants.want === 'run');
  assert.equal(runs.length, 1);
  assert.match(drive({ ask: 'run', script: 'x', handler: runs[0].wants.handler, at: runs[0].wants.at }, [])[0], /Use Next step/);
  assert.deepEqual(c.read('C1', 'C2').flat().map(short), ['done', 'draft']);
  assert.deepEqual(c.read('A1', 'E6', 's3').map(r => r.map(short).join(' ').trim()), ['1 draft waiting Ann Please fix', '1 waiting draft Ben Which room?', '1 draft waiting Ann Room 4', '1 waiting approved Ben OK', '1 approved done Cy New bulb', '']);
});
