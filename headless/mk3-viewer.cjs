'use strict';
/** A plain page to look through an exported library: index.html next to `bundles`, opened by a double click, without a server. */
const fs = require('node:fs'), path = require('node:path');

function writeViewer({ target, summary, classes }) {
  const groups = new Map(), read = (folder, file) => JSON.parse(fs.readFileSync(path.join(target, 'bundles', folder, file), 'utf8'));
  const add = (entry, item) => { const g = classes[entry]?.group ?? { id: 'other', name: 'Other' }; if (!groups.has(g.id)) groups.set(g.id, { name: g.name, order: classes[entry]?.order ?? 999, assets: new Map() }); const a = groups.get(g.id).assets; if (!a.has(entry)) a.set(entry, []); a.get(entry).push(item); };
  for (const s of summary.sequences) {
    const b = read(s.folder, 'bundle.json'), files = [...new Set(b.frames.map(f => f.file))];
    add(s.entry, { d: s.folder, t: s.title, o: s.object, w: b.canvas.width, h: b.canvas.height, a: b.frames[0].anchor, f: files.length === b.frames.length ? files.length : b.frames.map(f => files.indexOf(f.file)), k: [...new Set(b.frames.map(f => f.ticks))].length === 1 ? b.frames[0].ticks : b.frames.map(f => f.ticks), l: b.playback.loop.enabled ? b.playback.loop.start_frame : null, s: b.extra.status, n: b.note, i: b.extra.move?.input, g: b.extra.status.timing ? /guess/.test(`${b.extra.timing?.basis ?? ''}`) : undefined });
  }
  for (const s of summary.sounds) { const b = read(s.folder, 'sound.json'); add(b.id, { d: s.folder, t: s.name, x: `${s.folder}/${b.audio.file}`, c: b.audio.seconds, s: b.status, n: b.note }); }
  const data = [...groups.values()].sort((a, b) => a.order - b.order).map(g => ({ name: g.name, items: [...g.assets.values()].flat() }));
  fs.writeFileSync(path.join(target, 'library.js'), `window.LIBRARY = ${JSON.stringify({ game: summary.game, groups: data })};\n`);
  fs.writeFileSync(path.join(target, 'index.html'), PAGE);
}

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Mortal Kombat 3 library</title>
<style>
:root{color-scheme:dark;--bg:#17181c;--card:#22242a;--line:#363a44;--text:#e8e9ec;--soft:#a4a8b3;--ok:#7bd88f;--maybe:#f2c14e;--no:#f08a7b}
*{box-sizing:border-box}body{margin:0;display:grid;grid-template-columns:240px 1fr;height:100vh;background:var(--bg);color:var(--text);font:14px/1.45 system-ui,sans-serif}
nav{overflow:auto;border-right:1px solid var(--line);padding:12px}h1{font-size:16px;margin:0 0 8px}
nav button{display:flex;justify-content:space-between;width:100%;border:0;background:none;color:inherit;font:inherit;text-align:left;padding:5px 8px;border-radius:6px;cursor:pointer}nav button:hover{background:var(--card)}nav button[aria-current=true]{background:#3a4152}nav span{color:var(--soft)}
main{overflow:auto;padding:14px 18px}.bar{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-bottom:12px}input,select{background:var(--card);color:inherit;border:1px solid var(--line);border-radius:6px;padding:5px 8px;font:inherit}
#grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px}.card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:8px;text-align:left;color:inherit;font:inherit}button.card{cursor:pointer}button.card:hover{border-color:#7f8aa6}
canvas{display:block;image-rendering:pixelated;margin:0 auto 6px;max-width:100%;background:#4a4d57}.small canvas{height:130px;object-fit:contain;width:100%}.title{font-weight:600}.soft{color:var(--soft);font-size:12px}audio{width:100%;height:32px;margin-top:6px}
.proven{color:var(--ok)}.estimated{color:var(--maybe)}.unknown{color:var(--no)}
dialog{background:var(--card);color:inherit;border:1px solid var(--line);border-radius:10px;max-width:min(1100px,95vw);max-height:94vh}dialog::backdrop{background:#000a}.stage{overflow:auto;max-height:64vh}.stage canvas{max-width:none}.controls{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0}.controls button{background:#3a4152;color:inherit;border:0;border-radius:6px;padding:6px 12px;font:inherit;cursor:pointer}
</style></head><body>
<nav><h1 id="game"></h1><div id="groups"></div></nav>
<main><div class="bar"><strong id="head"></strong><input id="find" placeholder="Search all names" aria-label="Search all names"><select id="label" aria-label="Show by label"><option value="">All labels</option><option value="guess">Speed is a guess</option><option value="estimated">Something is estimated</option><option value="unknown">Something is unknown</option></select><span class="soft" id="count"></span></div><div id="grid"></div></main>
<dialog id="big"><div class="title" id="bt"></div><div class="stage"><canvas id="bc"></canvas></div><div class="controls"><button id="play">Pause</button><button id="prev">Back</button><button id="next">Forward</button><label>Speed <select id="speed"><option value="1">as noted</option><option value=".5">half</option><option value=".25">quarter</option></select></label><label>Size <select id="zoom"><option>1</option><option selected>2</option><option>3</option><option>4</option></select></label><span id="pos" class="soft"></span><button id="close">Close</button></div><div id="labels"></div><p class="soft" id="note"></p><div class="soft" id="where"></div></dialog>
<script src="library.js"></script>
<script>
const L=window.LIBRARY,$=id=>document.getElementById(id),cache=new Map(),TICK=1000/60;let group=0,shown=[],live=new Map(),big=null;
const frames=i=>typeof i.f==='number'?Array.from({length:i.f},(_,n)=>n):i.f,ticks=(i,n)=>typeof i.k==='number'?i.k:i.k[n];
const image=(i,n)=>{const u='bundles/'+i.d+'/frames/'+String(frames(i)[n]).padStart(4,'0')+'.png';if(!cache.has(u)){if(cache.size>4000)cache.clear();const m=new Image();m.src=u;cache.set(u,m)}return cache.get(u)};
const draw=(c,i,n)=>{const m=image(i,n);if(!m.complete){m.onload=()=>draw(c,i,n);return}const g=c.getContext('2d');g.clearRect(0,0,i.w,i.h);g.drawImage(m,0,0)};
const word=(k,v)=>k+' <span class="'+v+'">'+v+'</span>',labels=i=>Object.entries(i.s).map(([k,v])=>word(k,v)).join(' · '),worst=i=>{const v=Object.entries(i.s).filter(([k])=>k!=='name'&&k!=='timing').map(x=>x[1]);return v.includes('unknown')?'unknown':v.includes('estimated')?'estimated':'proven'};
const step=(p,now)=>{const n=frames(p.i).length;if(n<2||p.stop)return;while(now>=p.at){p.n++;if(p.n>=n)p.n=p.i.l??0;p.at+=Math.max(1,(ticks(p.i,p.n)+(p.n===n-1&&p.i.l===null?30:0))*TICK/(p.v||1));if(now-p.at>1000)p.at=now+100}if(p.d!==p.n){draw(p.c,p.i,p.n);p.d=p.n;if(p.big)$('pos').textContent='Picture '+(p.n+1)+' of '+n}};
const loop=now=>{for(const p of live.values())step(p,now);if(big)step(big,now);requestAnimationFrame(loop)};
const seen=new IntersectionObserver(l=>l.forEach(e=>{const i=shown[e.target.dataset.n];if(!i)return;if(e.isIntersecting){const c=e.target.querySelector('canvas');draw(c,i,0);live.set(e.target,{i,c,n:0,d:0,at:performance.now()+ticks(i,0)*TICK})}else live.delete(e.target)}));
function list(){live.clear();seen.disconnect();const q=$('find').value.trim().toLowerCase(),want=$('label').value,g=L.groups[group];$('head').textContent=q?'Search':g.name;shown=(q?L.groups.flatMap(x=>x.items).filter(i=>((i.o||'')+' '+i.t+' '+i.d).toLowerCase().includes(q)):g.items).filter(i=>!want||(want==='guess'?i.g:Object.values(i.s).includes(want))).slice(0,1500);$('count').textContent=shown.length+' shown';
const grid=$('grid');grid.replaceChildren(...shown.map((i,n)=>{const e=document.createElement(i.x?'div':'button');e.className='card small';e.dataset.n=n;const t=document.createElement('div');t.className='title';t.textContent=i.t;const s=document.createElement('div');s.className='soft';s.textContent=[i.o,i.i,i.c&&i.c.toFixed(1)+' s'].filter(Boolean).join(' · ');const b=document.createElement('div');b.className='soft';b.innerHTML=i.x?labels(i):'picture <span class="'+worst(i)+'">'+worst(i)+'</span>'+(i.g===undefined?'':i.g?' · speed is a <span class="unknown">guess</span>':' · speed <span class="estimated">from the program</span>');if(i.x){const a=document.createElement('audio');a.controls=true;a.preload='none';a.src='bundles/'+i.x;e.title=i.n;e.append(t,s,b,a)}else{const c=document.createElement('canvas');c.width=i.w;c.height=i.h;e.append(c,t,s,b);e.onclick=()=>open(i)}return e}));
grid.querySelectorAll('button').forEach(e=>seen.observe(e));document.querySelectorAll('#groups button').forEach((b,n)=>b.setAttribute('aria-current',!q&&n===group))}
function size(){const z=+$('zoom').value,c=$('bc');c.style.width=big.i.w*z+'px';c.style.height=big.i.h*z+'px'}
function open(i){const c=$('bc');c.width=i.w;c.height=i.h;big={i,c,n:0,d:-1,at:performance.now()+ticks(i,0)*TICK,big:true,v:+$('speed').value};draw(c,i,0);$('zoom').value=i.w>500?'1':'2';size();$('play').textContent='Pause';$('pos').textContent='Picture 1 of '+frames(i).length;$('bt').textContent=i.o+': '+i.t+(i.i?' ('+i.i+')':'');$('labels').innerHTML=labels(i);$('note').textContent=i.n;$('where').textContent='Folder: bundles/'+i.d;$('big').showModal()}
const jump=d=>{big.stop=true;$('play').textContent='Play';const n=frames(big.i).length;big.n=(big.n+d+n)%n;big.d=big.n;draw(big.c,big.i,big.n);$('pos').textContent='Picture '+(big.n+1)+' of '+n};
$('play').onclick=()=>{big.stop=!big.stop;big.at=performance.now();$('play').textContent=big.stop?'Play':'Pause'};$('prev').onclick=()=>jump(-1);$('next').onclick=()=>jump(1);$('speed').onchange=()=>{big.v=+$('speed').value};$('zoom').onchange=size;$('close').onclick=()=>$('big').close();$('big').onclose=()=>{big=null};
let wait;$('find').oninput=()=>{clearTimeout(wait);wait=setTimeout(list,200)};$('label').onchange=list;$('game').textContent=L.game;$('groups').append(...L.groups.map((g,n)=>{const b=document.createElement('button');b.textContent=g.name;const s=document.createElement('span');s.textContent=g.items.length;b.append(s);b.onclick=()=>{group=n;$('find').value='';list();document.querySelector('main').scrollTop=0};return b}));list();requestAnimationFrame(loop);
</script></body></html>
`;
module.exports = { writeViewer, PAGE };
