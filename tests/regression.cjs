const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const popup = read('popup.js'), background = read('background.js');
const section = (s,a,b) => s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)));
const parser = vm.createContext({});
vm.runInContext(section(popup,'function parseCSV(text)','function readCampaign()'), parser);
const parse = text => JSON.parse(JSON.stringify(parser.normalizeRows(parser.parseCSV(text))));
const phone = '6281234567890';
test('CSV standard, no header, Nomor WA, and single-number rows', () => {
  for (const text of ['Nama,WA\nBudi,'+phone,'Budi,'+phone,'Nama,Nomor WA\nBudi,'+phone,phone]) assert.equal(parse(text)[0].phone_number,phone);
});
test('CSV quoting, delimiters, duplicate, invalid and missing phone header', () => {
  assert.equal(parse('Nama;WA\n"Doe, Budi";'+phone+'\nBudi;'+phone).length,1);
  assert.equal(parse('Nama,WA\n"Doe, Budi",'+phone)[0].name,'Doe, Budi');
  const row = parse('Nama,WA\n"Doe, Budi",'+phone)[0];
  assert.equal(parse(['Nama,WA',[row.name,row.phone_number].map(parser.quoteCell).join(',')].join('\n'))[0].name,row.name);
  assert.throws(()=>parse('Nama,WA\nA,081234567890'));
  assert.throws(()=>parse('Nama,WA\nA,abc6281234567890'));
  assert.throws(()=>parse('Nama,Email\nA,a@example.invalid'));
  assert.throws(()=>parse('Nama,WA\n"A,6281234567890'));
});
function worker(initial={}) {
  const storage = structuredClone(initial), alarms=new Map(), events=()=>({addListener(){}});
  const ctx = vm.createContext({ crypto:webcrypto, console, importScripts(){}, WABlastLicense:{requireActive:async()=>{},getStatus:async()=>({valid:true})},
    chrome:{sidePanel:{setPanelBehavior:async()=>{}},runtime:{id:'mock',onMessage:events(),onStartup:events(),onInstalled:events(),sendMessage:async()=>{}},
    tabs:{onUpdated:events(),onRemoved:events()},alarms:{onAlarm:events(),get:async k=>alarms.get(k),create:async(k,v)=>alarms.set(k,v),clear:async k=>alarms.delete(k)},
    storage:{local:{get:async defaults=>Object.fromEntries(Object.entries(defaults).map(([k,v])=>[k,structuredClone(storage[k]??v)])),set:async values=>Object.assign(storage,structuredClone(values))}}}});
  vm.runInContext(background,ctx);
  return {ctx,storage,alarms};
}
const request={contacts:[{phone_number:phone,name:'A'},{phone_number:'6281234567891',name:'B'}],message:'test',minDelay:5,maxDelay:60};
test('active queue cannot be overwritten and serialized starts reject second',async()=>{
  const {ctx,storage}=worker();
  const results=await Promise.allSettled([ctx.serial(()=>ctx.startQueue(request)),ctx.serial(()=>ctx.startQueue(request))]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(storage.waBlastQueueState.contacts.length,2);
});
test('stale completion cannot mutate a new campaign',async()=>{
  const {ctx,storage}=worker();
  const a=(await ctx.startQueue(request)).state;
  await ctx.stopQueue(); await ctx.startQueue(request);
  assert.equal(await ctx.finishContact(a,'Gagal','old'),false);
  assert.equal(storage.waBlastQueueState.index,0);
});
test('pause, resume and stop update state; uncertain attempt is not resent',async()=>{
  const {ctx,storage,alarms}=worker();
  await ctx.startQueue(request);
  await ctx.pauseQueue(); assert.equal(storage.waBlastQueueState.paused,true); assert.equal(alarms.has('waBlastNext'),false);
  await ctx.resumeQueue(); assert.equal(storage.waBlastQueueState.paused,false);
  storage.waBlastQueueState.phase='verify'; storage.waBlastQueueState.attemptId='sim';
  await ctx.pauseQueue(); await ctx.resumeQueue();
  assert.equal(storage.waBlastQueueState.index,1);
  assert.equal(storage.waBlastLogs[0].status,'Tidak Terkonfirmasi');
  await ctx.stopQueue(); assert.equal(storage.waBlastQueueState.running,false);
});
test('old queue is stopped and interrupted new queue paused after recovery',async()=>{
  const a=worker({waBlastQueueState:{running:true,contacts:[]}});
  await a.ctx.recover(); assert.equal(a.storage.waBlastQueueState.running,false);
  const b=worker(); await b.ctx.startQueue(request); await b.ctx.recover(); assert.equal(b.storage.waBlastQueueState.paused,true);
});
test('schedule cannot be overwritten, cancellation persists',async()=>{
  const {ctx,storage}=worker();
  await ctx.createSchedule({...request,scheduleAt:Date.now()+120000});
  await assert.rejects(ctx.createSchedule({...request,scheduleAt:Date.now()+120000}));
  await ctx.cancelSchedule(); assert.equal(storage.waBlastScheduledCampaign.status,'cancelled');
});
function fakeChat({title=phone, jid=phone+'@c.us', composer='test', old=true, fresh=false, footer=true, ids=true}={}) {
  const {ctx}=worker();
  let clicked=0;
  const visible=()=>({width:10,height:10});
  const node=(options={})=>({ getBoundingClientRect:visible,...options });
  const header=node({querySelectorAll:()=>[node({getAttribute:()=>title,textContent:title})]});
  const send=node({disabled:false,getAttribute:()=>null,click:()=>clicked++}); send.closest=()=>send;
  const foot=node({querySelectorAll:s=>s.includes('contenteditable')?(composer===null?[]:[node({innerText:composer})]):[send]});
  const bubble=(name)=>node({closest:()=>({getAttribute:()=> 'true_'+jid+'_'+name}),querySelector:()=>({innerText:'test'})});
  const outgoing=[...(old?[bubble('old')]:[]),...(fresh?[bubble('new')]:[])];
  const main={querySelector:s=>s==='header'?header:footer?foot:null,querySelectorAll:s=>s==='.message-out'?outgoing:ids?(outgoing.length?outgoing:[bubble('incoming')]):[]};
  ctx.document={querySelector:()=>main};
  return {run:(mode,baseline=[])=>ctx.inspectChat(phone,'test',mode,baseline),clicked:()=>clicked};
}
test('wrong recipient, numeric name of other chat, unknown ID, missing composer never click',()=>{
  for(const options of [{title:'6281234567891'},{jid:'6281234567891@c.us'},{jid:'group@g.us'},{ids:false},{composer:null},{composer:'wrong'},{footer:false}]) {
    const d=fakeChat(options); assert.notEqual(d.run('send').kind,'clicked'); assert.equal(d.clicked(),0);
  }
});
test('old matching bubble is not proof; new matching ID is proof of outgoing observation',()=>{
  const d=fakeChat(); const sent=d.run('send'); assert.equal(sent.kind,'clicked'); assert.equal(d.clicked(),1);
  assert.equal(d.run('verify',sent.baseline).kind,'pending');
  assert.equal(fakeChat({fresh:true}).run('verify',sent.baseline).kind,'confirmed');
});
test('missing composer does not confirm a send',()=>assert.notEqual(fakeChat({composer:null,old:false}).run('verify').kind,'confirmed'));
