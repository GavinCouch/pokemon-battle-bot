'use strict';
const api = globalThis.browser ?? chrome;
const $ = id => document.getElementById(id);
function add(parent, name, value, style) {
  const element = document.createElement(name);
  if (value != null) element.textContent = value;
  if (style) element.className = style;
  parent.append(element);
  return element;
}
const percent = n => (n*100).toLocaleString(undefined, { maximumFractionDigits: 2 })+'%';
const color = m => m === 0 ? 'immune' : m < 1 ? 'good' : m === 1 ? 'flat' : m >= 4 ? 'heavy' : 'bad';
let active, chosen, serial=0;
function showType(type) {
  const {members,matrix}=active;
  const line=matrix.find(r=>r.type===type);
  if (!line) return;
  chosen=type;
  for (const r of $('matrix').tBodies[0].rows) {
    r.dataset.selected=String(r.dataset.type===type);
    r.querySelector('button').setAttribute('aria-pressed',r.dataset.selected);
  }
  const box=$('findings');
  box.replaceChildren();
  add(box,'b',type+' matchups');
  const names=filter=>members.filter((_,i)=>filter(line.values[i])).map(m=>m.name).join(', ')||'None';
  const paragraph=(label,value)=>{
    const p=add(box,'p');
    add(p,'b',label+'  ');
    p.append(value);
  };
  paragraph('Weak',names(x=>x>1));
  paragraph('Resist or immune',names(x=>x<1));
  paragraph('Attacks strong against pure '+type,line.coverage.map(c=>members[c.slot-1].name+' · '+c.name).join(', ')||'None');
}
function render(report) {
  active=report;
  const {members,slot,matrix}=report;
  $('analysis').hidden=false;
  $('empty').hidden=true;
  $('tera').replaceChildren(new Option('None',0));
  for (const member of members) $('tera').add(new Option(member.name+' · '+member.tera,member.slot));
  $('tera').value=String(slot);
  const warnings=$('warnings');
  warnings.replaceChildren();
  if (slot) {
    const i=slot-1;
    const changed=matrix.filter(t=>t.values[i]!==t.before[i]);
    const worse=changed.filter(t=>t.values[i]>t.before[i]);
    const better=changed.filter(t=>t.values[i]<t.before[i]);
    add(warnings,'p',members[i].name+' now takes less from '+better.length+' attack types and more from '+worse.length+'. Changed cells show before → after.','note');
  }
  for (const alert of report.alerts) add(warnings,'p',alert);
  const grid=$('matrix');
  grid.replaceChildren();
  const head=add(add(grid,'thead'),'tr');
  add(head,'th','Choose type');
  for (const m of members) add(head,'th',m.name+(m.changed?' ✦':''));
  const body=add(grid,'tbody');
  for (const line of matrix) {
    const row=add(body,'tr');
    row.dataset.type=line.type;
    const name=add(add(row,'th'),'button',line.type);
    name.addEventListener('click',()=>showType(line.type));
    for (const [i,mult] of line.values.entries()) {
      const old=line.before[i];
      const cell=add(row,'td',(mult!==old?old+' → ':'')+mult+'×',color(mult));
      cell.title=members[i].name+' vs '+line.type;
    }
  }
  showType(chosen??matrix[0].type);
  const team=$('members');
  team.replaceChildren();
  const titles=add(add(team,'thead'),'tr');
  for (const label of ['Pokémon','Type','Speed','Stealth Rock','Item']) add(titles,'th',label);
  const rows=add(team,'tbody');
  for (const m of members) {
    const row=add(rows,'tr');
    row.dataset.active=String(m.changed);
    add(row,'th',m.name);
    add(row,'td',m.types.join(' / '));
    add(row,'td',m.speed+(m.scarf?' (Scarf)':''));
    add(row,'td',(m.rock!==m.beforeRock?percent(m.beforeRock)+' → ':'')+percent(m.rock),m.rock>=.25?'bad':m.rock===0?'good':'');
    add(row,'td',m.item||'None');
  }
  $('tools').replaceChildren();
  for (const role of report.utility) {
    add($('tools'),'dt',role.name);
    add($('tools'),'dd',role.slots.map(x=>members[x-1].name).join(', ')||'None');
  }
  $('revision').textContent='Local Showdown rules · '+report.revision.slice(0,12);
}
function notice(text,error=false) {
  $('notice').textContent=text;
  $('notice').dataset.error=String(error);
}
function busy(value) {
  const empty=!$('sets').value.trim();
  $('check').disabled=value;
  $('tera').disabled=value;
  $('example').disabled=$('evolution').disabled=value || !empty;
  $('select').disabled=value || empty;
  $('sets').readOnly=value;
}
async function analyze(example=false,slot=0,loadTeam=false) {
  if ((example || loadTeam) && $('sets').value.trim()) return;
  const id=++serial;
  busy(true);
  notice('Checking Gen 9 OU rules on your Mac…');
  try {
    if (loadTeam) {
      const file=await fetch(api.runtime.getURL('evolution.json'));
      if (!file.ok) throw Error('The bundled team could not be loaded.');
      const {text}=await file.json();
      if (typeof text!=='string' || !text.trim()) throw Error('The bundled team is empty.');
      $('sets').value=text;
      $('sets').scrollTop=0;
    }
    let reply;
    try {
      reply=await api.runtime.sendNativeMessage('com.gavincouch.battlestudio',
        {id,op:'team-report',text:example?'':$('sets').value,example,slot});
    } catch { throw Error('Open Battle Studio on your Mac and install the helper for this browser.'); }
    if (reply?.id!==id) throw Error('The helper returned an unexpected response.');
    if (reply.error) throw Error(reply.error);
    if (example) $('sets').value=reply.example;
    if (!slot) chosen=undefined;
    render(reply.report);
    const n=reply.report.members.length;
    notice(n===6?'Six Pokémon validated for Gen 9 OU.':n+' of 6 slots filled. Reviewing a partial team.');
  } catch (error) {
    if (slot && active) $('tera').value=String(active.slot);
    else $('analysis').hidden=true;
    $('empty').hidden=!$('analysis').hidden;
    notice(error.message,true);
  } finally {busy(false);}
}
$('select').addEventListener('click',()=>{
  $('sets').focus();
  $('sets').select();
  notice('Text selected. Press ⌘C to copy the export.');
});
$('evolution').addEventListener('click',()=>analyze(false,0,true));
$('example').addEventListener('click',()=>analyze(true));
$('check').addEventListener('click',()=>analyze());
$('tera').addEventListener('change',()=>analyze(false,Number($('tera').value)));
$('sets').addEventListener('input',()=>{
  active=undefined;
  $('analysis').hidden=true;
  $('empty').hidden=false;
  notice('');
  busy(false);
});
busy(false);
