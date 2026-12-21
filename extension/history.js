'use strict';
const byId = id => document.getElementById(id);
const add = (parent,tag,text,style) => {
  const child=document.createElement(tag);
  if (text != null) child.textContent=text;
  if (style) child.className=style;
  parent.append(child);
  return child;
};
const estimate = pct => pct === 0 ? '<1%' : pct === 100 ? '>99%' : pct + '%';
let games=[];
function render() {
  const format=byId('format').value, mode=byId('mode').value;
  const shown=games.filter(g=>(!format || g.format===format) &&
    (mode==='all' || (mode==='sent' ? g.played>0 : !g.played)));
  const {n,wins,losses,ties,turns}=battleHistory.summary(shown);
  byId('games').textContent=n;
  byId('record').textContent=n?[wins,losses,ties].join(' · '):'—';
  byId('percent').textContent=n?(100*wins/n).toFixed(1)+'%':'—';
  byId('turns').textContent=n?(turns/n).toFixed(1):'—';
  byId('timeline').hidden=byId('list').hidden=!n;
  byId('empty').hidden=!!n;
  byId('empty').querySelector('h2').textContent=games.length?'No results for these filters':'No recorded games';
  byId('empty').querySelector('p').hidden=!!games.length;
  byId('marks').replaceChildren();
  byId('rows').replaceChildren();
  const fmt=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'});
  for (const g of shown.slice(0,30).reverse()) {
    add(byId('marks'),'b',g.result[0].toUpperCase(),g.result).title=fmt.format(g.date)+' · '+g.format;
  }
  for (const g of shown) {
    const tr=add(byId('rows'),'tr');
    add(tr,'td',fmt.format(g.date));add(tr,'td',g.format);
    add(add(tr,'td'),'b',g.result[0].toUpperCase()+g.result.slice(1),g.result);
    for (const k of ['turns','suggested','played']) add(tr,'td',g[k]);
    add(tr,'td',g.first==null?'—':estimate(g.first)+' → '+estimate(g.recent));
  }
}
async function load(fn=battleHistory.read,message='') {
  for(const id of ['save','erase','reload']) byId(id).disabled=true;
  try {
    const state=await fn();
    byId('save').checked=!!state.epoch;
    games=state.games;
    const old=byId('format').value;
    byId('format').replaceChildren(new Option('All formats',''));
    for (const name of Array.from(new Set(games.map(g=>g.format))).sort()) {
      byId('format').add(new Option(name,name,false,name===old));
    }
    byId('save').disabled=false;
    byId('erase').disabled=!games.length;
    byId('notice').textContent=message;
    render();
  } catch {
    byId('notice').textContent='Local history is unavailable. Check profile storage and refresh.';
    byId('save').checked=false;
  } finally {byId('reload').disabled=false;}
}
byId('format').addEventListener('change',render);
byId('mode').addEventListener('change',render);
byId('save').addEventListener('change',()=>{
  const enabled=byId('save').checked;
  void load(()=>battleHistory.reset(enabled),enabled?'Saving starts with your next connection.':'Recording is off.');
});
byId('erase').addEventListener('click',()=>{
  byId('confirm').returnValue='cancel';
  byId('confirm').showModal();
});
byId('confirm').addEventListener('close',()=>{
  if (byId('confirm').returnValue==='erase') void load(()=>battleHistory.reset(byId('save').checked,true),'History cleared.');
});
byId('reload').addEventListener('click',()=>load());
void load();
