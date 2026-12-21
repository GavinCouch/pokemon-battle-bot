// Post-game review. Workers come only from an explicit, local CLI argument.
// Files read in verify mode are data and never execute an opponent command.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import data from '../dist/src/data.js';
import reviews from '../dist/src/loss-review.js';
import display from '../dist/src/review-timeline.js';
import workers from '../dist/src/competitor.js';

const [action,stem,dir,cmd,amount='512',start='0',count,threads='1']=process.argv.slice(2);
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const load=name=>JSON.parse(readFileSync(name,'utf8'));
const raw=name=>readFileSync(join(dir,name));
const gunzip=name=>JSON.parse(gunzipSync(raw(name)));
const lines=txt=>txt.trim().split('\n').filter(Boolean).map(x=>JSON.parse(x));
const file=stem+'.jsonl', report=stem+'.json';
assert(['run','verify','continue','inspect','export'].includes(action) && stem,'Use run STEM RUN_DIRECTORY COMMAND_JSON [NODES] [START] [COUNT] [CONCURRENCY] or verify STEM or inspect STEM SEED SIDE or export STEM OUTPUT.html');
data.checkData();
if (action==='run' || action==='continue') {
  const s=load(join(dir,'summary.json'));
  const losses=lines(raw('losses.jsonl').toString());
  const all=losses.length;
  assert(all===s.losses && all>0 && s.verifiedReplays===s.pairs*2);
  assert(s.format==='gen9ou' && s.revision===data.REVISION);
  const candidates=JSON.parse(cmd);
  assert(Array.isArray(candidates) && candidates.length && candidates.every(x=>typeof x==='string' && x.length));
  assert(!candidates.some(c=>['--nodes','--worlds','--threads'].includes(c)));
  const nodes=+amount,offset=+start,size=count===undefined?all-offset:+count,lanes=+threads;
  assert(Number.isSafeInteger(nodes) && nodes>=8 && nodes<=1000000);
  assert(Number.isSafeInteger(offset) && offset>=0 && Number.isSafeInteger(size) && size>0 && offset+size<=all);
  assert(Number.isSafeInteger(lanes) && lanes>0 && lanes<=32);
  const files=Object.fromEntries(candidates.filter(x=>x.includes('/')).map(x=>[x,digest(readFileSync(x))]));
  const command=[...candidates,'--worlds','8','--nodes',String(nodes),'--threads','1'];
  const selected=losses.slice(offset,offset+size);
  const meta={revision:data.REVISION,format:s.format,seed:s.seed,pairs:s.pairs,player:s.playerA.name,opponent:s.playerB.name,
    source:digest(raw('losses.jsonl')),offset,size,all,nodes,command,files,selected:reviews.hash(selected)};
  const done=[];
  if (action==='run') {
    writeFileSync(file,JSON.stringify(meta)+'\n',{flag:'wx'});
  } else {
    assert(!existsSync(report),'Already completed');
    const txt=readFileSync(file,'utf8');
    assert(txt.endsWith('\n'),'Truncated row. Restore the last complete record first.');
    const [old,...records]=lines(txt);
    assert.deepEqual(old,meta);
    assert.deepEqual(records.map(x=>x.source),selected.slice(0,records.length));
    for (const row of records) { reviews.verify(row); done.push(row); }
  }
  const launch=()=>workers.pipePlayer(command,1000);
  const groups=Array.from({length:lanes},()=>({p1:launch(),p2:launch()}));
  try {
    for(let i=done.length;i<size;i+=lanes) {
      const results=await Promise.all(selected.slice(i,i+lanes).map(async(entry,lane)=>{
        const root=entry.seed+'-'+(entry.side==='p1'?1:2);
        const log=gunzip(root+'.json.gz'), trace=gunzip(root+'.trace.json.gz');
        assert.equal(log.players[entry.side],s.playerA.name);
        const row=await reviews.examine(log,entry,trace,groups[lane]);
        reviews.verify(row);
        return row;
      }));
      for(const row of results) {
        appendFileSync(file,JSON.stringify(row)+'\n');
        done.push(row);
        if (done.length%25===0) console.error('Reviewed',done.length,'of',size,'losses');
      }
    }
  } finally {for(const pair of groups)for(const w of Object.values(pair))w.stop();}
}
const [meta,...rows]=lines(readFileSync(file,'utf8'));
assert.equal(meta.revision,data.REVISION);
assert.equal(meta.format,'gen9ou');
assert.equal(rows.length,meta.size);
assert.equal(reviews.hash(rows.map(x=>x.source)),meta.selected);
if (meta.all===meta.size) assert.equal(digest(rows.map(x=>JSON.stringify(x.source)+'\n').join('')),meta.source);
for (const row of rows) {
  assert(row.source.seed>=meta.seed && row.source.seed<meta.seed+meta.pairs);
  assert.equal(row.original.players[row.source.side],meta.player);
}
if(action==='inspect'){
  assert(/^\d+$/.test(dir) && ['p1','p2'].includes(cmd),'Expected seed and side');
  const matches=rows.filter(r=>r.source.seed===Number(dir) && r.source.side===cmd);
  assert.equal(matches.length,1,'Expected one archived loss with this seed and side');
  const [row]=matches;
  const checked=reviews.verify(row);
  console.log(JSON.stringify({
    decision:row.source, omitted:row.skip, resource:row.branch?.resource,
    comparison:checked.category, fixedReply:row.branch?.point.reply,
    scoredFrom:cmd, scores:checked.scores, continuations:checked.branches
  },null,2));
} else {
  const cards=[];
  const value={...meta,...reviews.aggregate(rows,action==='export'?row=>cards.push(display.card(row)):undefined)};
  if (action==='verify'||action==='export') assert.deepEqual(load(report),value);
  else writeFileSync(report,JSON.stringify(value,null,2)+'\n',{flag:'wx'});
  if (action==='export') {
    assert(dir && dir.endsWith('.html') && cards.length>0 && cards.length===value.total.n);
    const template=readFileSync(new URL('review.html',import.meta.url),'utf8');
    const data=display.safeData({losses:value.losses,cards,events:value.events,revision:value.revision});
    const marker='<!--verified-local-comparisons-->';
    assert.equal(template.split(marker).length,2);
    writeFileSync(dir,template.replace(marker,()=>data),{flag:'wx'});
    console.log('Wrote',cards.length,'comparisons from',value.losses,'verified losses to',dir);
  } else console.log(JSON.stringify(value,null,2));
}
