const reduced=matchMedia('(prefers-reduced-motion:reduce)');
const $=s=>document.querySelector(s);
const tabs=$('#chapters'),buttons=[...tabs.children],ids=buttons.map(b=>b.getAttribute('aria-controls'));
tabs.hidden=false;tabs.setAttribute('role','tablist');
function choose(id,scroll=false){
 if(!ids.includes(id))id='method';
 buttons.forEach((b,i)=>{
  const on=ids[i]===id,panel=document.getElementById(ids[i]);b.id='open-'+ids[i];b.setAttribute('role','tab');b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;
  panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',b.id);panel.hidden=!on;panel.tabIndex=0;
  if(on&&!reduced.matches)panel.animate([{opacity:.48,transform:'translateY(15px)'},{opacity:1,transform:'none'}],{duration:350,easing:'ease-out'});
 });
 if(scroll){buttons[ids.indexOf(id)].focus({preventScroll:true});tabs.scrollIntoView({behavior:reduced.matches?'instant':'smooth'});}
}
function openTab(id,scroll){choose(id,scroll);const u=new URL(location.href);u.searchParams.set('tab',id);history.replaceState(null,'',u)}
choose(new URLSearchParams(location.search).get('tab'));
buttons.forEach((b,i)=>{b.onclick=()=>openTab(ids[i],false);b.onkeydown=e=>{const n={ArrowRight:(i+1)%3,ArrowLeft:(i+2)%3,Home:0,End:2}[e.key];if(n!==undefined){e.preventDefault();buttons[n].focus();openTab(ids[n],false)}}});
document.addEventListener('click',e=>{const link=e.target.closest('a[data-to]');if(link&&!e.metaKey&&!e.ctrlKey){e.preventDefault();e.stopPropagation();openTab(link.dataset.to,true)}},true);
// Both HTML fragments below are fixed literals, with no external data.
const mast=$('.mast');mast.insertAdjacentHTML('afterbegin','<div class="night" aria-hidden="true"><canvas></canvas></div>');$('.mast h1').insertAdjacentHTML('beforebegin','<div class="seal">TypeScript &nbsp; / &nbsp; Vitest</div>');
const sky=$('.night canvas'),ctx=sky.getContext('2d');let active=false,frame=0,last=0,mx=.5,my=.3;
function paint(t){
 if(!active)return;
 if(!reduced.matches)frame=requestAnimationFrame(paint);
 if(t-last<31&&t)return;last=t;
 const w=sky.clientWidth,h=sky.clientHeight,d=Math.min(1.5,devicePixelRatio);
 if(sky.width!==Math.round(w*d)||sky.height!==Math.round(h*d)){sky.width=Math.round(w*d);sky.height=Math.round(h*d)}ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,w,h);
 const time=reduced.matches?0:t/1000;
 for(let j=0;j<2;j++){
  ctx.save();ctx.translate(w*(j?.9:.1)+(mx-.5)*28,h*(w<800?(j?.71:.64):(j?.46:.32))+(my-.4)*18);const r=Math.min(w*.079,113);ctx.rotate((j?1:-1)*time*.046);
  ctx.strokeStyle='#fff8d699';ctx.lineWidth=.85;ctx.beginPath();
  for(let k=0;k<112;k++){const a=k*Math.PI/56,b=r*(.83+.12*Math.cos(a*8));ctx.moveTo(Math.sin(a)*b,Math.cos(a)*b);ctx.lineTo(Math.sin(a)*r,Math.cos(a)*r)}ctx.stroke();
  ctx.beginPath();ctx.arc(0,0,r*.69,0,Math.PI*2);ctx.stroke();ctx.restore();
  const x=w*(j?.9:.1)+(mx-.5)*28,y=h*(w<800?(j?.71:.64):(j?.46:.32))+(my-.4)*18;ctx.fillStyle='#ffefae';ctx.beginPath();ctx.arc(x,y,r*.49,0,Math.PI*2);ctx.fill();ctx.globalCompositeOperation='destination-out';ctx.beginPath();ctx.arc(x+(j?-1:1)*(.27+Math.sin(time*.55)*.11)*r,y-r*.13,r*.46,0,Math.PI*2);ctx.fill();ctx.globalCompositeOperation='source-over';
 }
 for(let k=0;k<32;k++){const x=w*((k*1.618)%1),y=h*((k*.3157)%1);const l=1.5+1.45*Math.cos(time*1.5+k);if(x>w*.24&&x<w*.76)continue;ctx.fillRect(x-l,y,l*2,1);ctx.fillRect(x,y-l*1.8,1,l*3.6)}
}
new IntersectionObserver(([entry])=>{active=entry.isIntersecting;cancelAnimationFrame(frame);paint(0)}).observe(sky);
mast.addEventListener('pointermove',e=>{if(!reduced.matches){mx=e.clientX/innerWidth;my=e.clientY/innerHeight}});
reduced.addEventListener('change',()=>{cancelAnimationFrame(frame);paint(0)});
const stage=$('.closing'),reset=$('#reset-stamps'),items=[];
const live=document.createElement('span');live.className='sr-only';live.setAttribute('aria-live','polite');stage.append(live);
for(const [index,node] of [...stage.querySelectorAll('.sticker')].entries()){
 const label=['Moon','Sun','Coffee','Check'][index],back=['</>','PR','npm','OK'][index];
 node.removeAttribute('aria-hidden');node.setAttribute('role','button');node.tabIndex=0;node.dataset.back=back;node.setAttribute('aria-label',label+' sticker. Enter flips, arrows move, Escape resets.');node.setAttribute('aria-pressed','false');
 let x=0,y=0,start=null,moved=false;
 function place(dx,dy){
  const p=stage.getBoundingClientRect(),r=node.getBoundingClientRect();
  x+=Math.max(p.left-r.left+6,Math.min(p.right-r.right-6,dx));y+=Math.max(p.top-r.top+6,Math.min(p.bottom-r.bottom-6,dy));node.style.transform=`translate3d(${x}px,${y}px,0)`;
 }
 function flip(){const on=node.classList.toggle('flipped');node.setAttribute('aria-pressed',String(on));live.textContent=on?back:label;if(!reduced.matches)node.animate([{scale:1},{scale:'.08 1.1',offset:.45},{scale:1}],{duration:350})}
 function home(){start=null;node.classList.remove('held','flipped');node.setAttribute('aria-pressed','false');x=y=0;node.style.transform='';node.style.zIndex=''}items.push(home);
 node.onpointerdown=e=>{if(e.button!==0||start)return;node.setPointerCapture(e.pointerId);node.classList.add('held');moved=false;start={id:e.pointerId,x:e.clientX,y:e.clientY,ox:x,oy:y};node.style.zIndex='6'};
 node.onpointermove=e=>{if(!start||e.pointerId!==start.id)return;const dx=e.clientX-start.x,dy=e.clientY-start.y;if(Math.hypot(dx,dy)>5)moved=true;if(moved)place(start.ox+dx-x,start.oy+dy-y)};
 function release(cancel){if(!start)return;if(cancel)place(start.ox-x,start.oy-y);start=null;node.classList.remove('held');node.style.zIndex='';if(!cancel&&!moved)flip()}
 node.onpointerup=()=>release(false);node.onpointercancel=node.onlostpointercapture=()=>release(true);
 node.onclick=e=>{if(e.detail===0)flip()};node.onkeydown=e=>{const delta={ArrowRight:[18,0],ArrowLeft:[-18,0],ArrowUp:[0,-18],ArrowDown:[0,18]}[e.key];if(delta){e.preventDefault();place(...delta)}if(e.key==='Escape'){if(start)release(true);else home()}if(e.key==='Enter'||e.key===' '){e.preventDefault();flip()}};
}
reset.onclick=()=>{items.forEach(f=>f());live.textContent='Stickers reset'};
let width=innerWidth;window.addEventListener('resize',()=>{if(innerWidth!==width){width=innerWidth;items.forEach(f=>f());if(reduced.matches)paint(0)}});
