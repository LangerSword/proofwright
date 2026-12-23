const $=s=>document.querySelector(s);
const reasons={Survived:'Compare each surviving edit with the intended behavior. Add a boundary assertion if the change matters.', 'No mutation':'No supported edit was available. Review these lines manually; they have no mutation proof.', 'Author failed':'Check the author session logs before retrying these two tasks.', 'Gate timeout':'Check the SonarQube result before retrying this change.',Merged:'Each linked PR opens the merged test and its review history.',Review:'Start with the 17 gaps where tests missed an edit after three attempts.',All:'Final outcome for each group of uncovered lines, including retries.'};
const theme=$('#appearance');
function sync(){theme.textContent=document.documentElement.dataset.theme==='dark'?'Light':'Dark'}
theme.onclick=()=>{const root=document.documentElement;root.dataset.theme=root.dataset.theme==='dark'?'light':'dark';sync();try{localStorage.setItem('proofwright.theme',root.dataset.theme)}catch{}};sync();
let mode='Review',page=0,rows=[],filtered=[];
const take=10;
function render(){
 const term=$('#query').value.toLowerCase().trim();
 filtered=rows.filter(([file,a,b,status,id])=>(mode==='All'||(mode==='Review'?status!=='Merged':status===mode))&&`${file} ${a} ${b} ${status} ${id?'#'+id:''}`.toLowerCase().includes(term));
 const start=page*take;$('#count').textContent=filtered.length?`${start+1}–${Math.min(start+take,filtered.length)} of ${filtered.length}`:'No matches';
 $('#before').disabled=!page;$('#next').disabled=start+take>=filtered.length;$('#download').disabled=!filtered.length;
 $('#hint').textContent=reasons[mode];$('#list').replaceChildren();
 for(const [path,a,b,status,id,time] of filtered.slice(start,start+take)){
  const row=document.createElement('li');const code=document.createElement('code');code.textContent=path;const line=document.createElement('span');line.textContent='L'+a+(a===b?'':'–'+b);code.append(' ',line);
  const state=document.createElement('b');state.textContent=status;const link=document.createElement('a');link.href='https://github.com/LangerSword/proofwright-target/'+(id?`pull/${id}`:`blob/main/${path}#L${a}-L${b}`);link.textContent=id?`PR #${id} ↗`:'Source ↗';link.setAttribute('aria-label',`${link.textContent} ${path} line ${a}`);row.append(code,state,link);$('#list').append(row);
 }
 if(!filtered.length)$('#list').textContent='No matching gaps. Clear your search or select another outcome.';
 document.querySelectorAll('[data-filter]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.filter===mode)));
}
function select(value){page=0;mode=value;$('#query').value='';render()}
async function start(){
 const response=await fetch('./ledger.json');if(!response.ok)throw Error(response.status);rows=await response.json();
 rows.sort((a,b)=>Object.keys(reasons).indexOf(a[3])-Object.keys(reasons).indexOf(b[3])||(b[4]||0)-(a[4]||0));
 const times=rows.filter(r=>r[5]).map(r=>Date.parse(r[5])).sort((a,b)=>a-b);const hour=3600000,first=Math.floor(times[0]/hour)*hour,last=Math.ceil(times.at(-1)/hour)*hour;
 const buckets=[];for(let i=first;i<last;i+=hour)buckets.push([new Date(i).toISOString().slice(11,13),times.filter(t=>t>=i&&t<i+hour).length]);
 const peak=Math.max(...buckets.map(r=>r[1]));for(const [label,total] of buckets){const bar=document.createElement('div');bar.style.setProperty('--h',`${total/peak*100}%`);bar.append(...['strong','i','span'].map(tag=>document.createElement(tag)));bar.firstChild.textContent=String(total);bar.lastChild.textContent=label;bar.title=`${label}:00 UTC · ${total} merges`;$('#histogram').append(bar)}
 $('#peak').textContent=`Peak: ${peak} merges at ${buckets.find(b=>b[1]===peak)[0]}:00 UTC`;
 document.querySelectorAll('[data-filter]').forEach(btn=>btn.onclick=()=>{select(btn.dataset.filter);if(btn.closest('.reasons'))$('#ledger').scrollIntoView({block:'start'})});
 $('#query').oninput=()=>{page=0;render()};$('#before').onclick=()=>{page--;render()};$('#next').onclick=()=>{page++;render()};
 $('#download').onclick=()=>{const lines=['file,start,end,status,pr,merged_utc',...filtered.map(r=>r.join(','))];const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([lines.join('\r\n')],{type:'text/csv'}));a.download=`proofwright-${mode.toLowerCase().replaceAll(' ','-')}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000)};
 $('#reset').onclick=()=>select('All');render();
}
start().catch(()=>{$('#hint').textContent='The archived ledger could not load. Reload the page or use the shift logs below.';$('#count').textContent='Unavailable'});