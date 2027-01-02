(() => {
'use strict';
const cfg=window.avpvhComments;
const article=document.querySelector('main .wp-block-post-content,main .entry-content') ||
    document.querySelector('.wp-block-post-content,.entry-content,main article,main');
if (!article || !cfg || document.getElementById('avpvh-cmnt-shared-notes')) return;
const host=document.createElement('div');
host.id='avpvh-cmnt-shared-notes';
document.body.append(host);
const root=host.attachShadow({mode:'open'});
const style=document.createElement('link');
style.rel='stylesheet'; style.href=cfg.style; root.append(style);
const global=document.createElement('style');
global.textContent='@media print{#avpvh-cmnt-shared-notes{display:none!important}} @media screen{::highlight(avpvh-cmnt-notes){background:#ffe17f99;color:inherit}::highlight(avpvh-cmnt-current){background:#ffc552dd;color:#252525}}';
document.head.append(global);
function el(tag,cls='',text='',parent=null) {
    const n=document.createElement(tag); if (cls) n.className=cls;
    if (text) n.textContent=text;
    if (parent) parent.append(n);
    return n;
}
function button(label,fn,parent,cls='',title='') {
    const n=el('button',cls,label,parent); n.type='button'; n.onclick=fn;
    if (title) {n.title=title;n.setAttribute('aria-label',title);}
    return n;
}
function select(options,value,fn,parent,title) {
    const s=el('select','','',parent);s.setAttribute('aria-label',title);
    for(const [k,v] of Object.entries(options)) s.add(new Option(v,k));
    s.value=value; s.onchange=()=>fn(s.value);return s;
}
const key='avpvh-cmnt-notes-hidden-'+cfg.page;
let visible=true;
try {visible=localStorage.getItem(key)!=='1';} catch {}
let notes=[], ranges=new Map(), current=0, filter={}, filterOpen=false, sortBy='text', sortDir={text:1,date:-1}, proposal=null, linking=0;
let editor=null, saving=false, fetching=false, loaded=false, snapshot='', timer, selTimer;
const bar=el('div','dock','',root);
const open=button('Opmerkingen',()=>{if(panel.hidden) show();else close();},bar,'toggle');
const eye=button('',()=>{visible=!visible;try{localStorage.setItem(key,visible?'0':'1');}catch{} paint();},bar,'eye');
const panel=el('section','panel','',root);
panel.hidden=true; panel.setAttribute('aria-label','Gedeelde opmerkingen');
const header=el('header','','',panel);
el('strong','','Opmerkingen',header);
button('↻',()=>load(true),header,'icon','Opnieuw laden');
button('×',close,header,'icon','Sluiten');
const team=el('div','team',(cfg.tenant?'Gedeeld met leden die deze pagina mogen lezen':'Gedeeld met reviewers van deze pagina')+' · '+cfg.me,panel);
const tools=el('div','filters','',panel), list=el('div','items','',panel);
const form=el('form','','',panel);form.hidden=true;
const error=el('div','message','',root); error.hidden=true;error.setAttribute('role','status');
const add=button('+ Opmerking',()=>compose(proposal),root,'add'); add.hidden=true;
add.addEventListener('pointerdown',e=>e.preventDefault());
function notify(text) {
    clearTimeout(timer); error.textContent=text; error.hidden=!text;
    if (text) timer=setTimeout(()=>error.hidden=true,7000);
}
function show(id=0) {
    panel.hidden=false;open.setAttribute('aria-expanded','true');
    if (id) {filter={};current=id;}
    render();
    if (id) reveal(id);
    load();
}
function close() {
    panel.hidden=true;open.setAttribute('aria-expanded','false');
    current=0;paint();
}
function reveal(id) {
    const node=list.querySelector('[data-id="'+id+'"]');
    if (node) list.scrollTop=node.offsetTop-8;
}
function paint() {
    const pending=notes.filter(n=>n.state!=='done').length;
    open.textContent='Opmerkingen · '+(loaded?notes.length:'…')+(pending?'   ·   '+pending+' open':'');
    eye.textContent=visible?'Verberg':'Toon';
    eye.title=visible?'Markeringen verbergen':'Markeringen tonen';
    eye.setAttribute('aria-pressed',String(visible));
    if (!window.CSS?.highlights || !window.Highlight) return;
    CSS.highlights.delete('avpvh-cmnt-notes'); CSS.highlights.delete('avpvh-cmnt-current');
    if (!visible) return;
    CSS.highlights.set('avpvh-cmnt-notes',new Highlight(...ranges.values()));
    if (ranges.has(current)) CSS.highlights.set('avpvh-cmnt-current',new Highlight(ranges.get(current)));
}
// Compact text index with real DOM endpoints. No wrappers in the letter or in copied text.
function index() {
    const w=document.createTreeWalker(article,NodeFilter.SHOW_TEXT);
    let text='',parts=[],node;
    while ((node=w.nextNode())) {
        if (!node.length || node.parentElement.closest('script,style,noscript,button,textarea,select,svg,template,#ez-toc-container,[aria-hidden="true"]')) continue;
        parts.push({node,start:text.length,end:text.length+node.length});
        text+=node.data;
    }
    return {text,parts};
}
function match(idx,a) {
    const {text,parts}=idx;
    let pos=-1,best=-1,tied=false,count=0;
    for(let i=text.indexOf(a.quote);i!==-1;i=text.indexOf(a.quote,i+1)) {
        const end=i+a.quote.length;
        let l=0,r=0;
        while(l<a.pre.length && text[i-l-1]===a.pre[a.pre.length-l-1]) l++;
        while(r<a.post.length && text[end+r]===a.post[r]) r++;
        count++;
        if(l+r>best) {pos=i;best=l+r;tied=false;}
        else if(l+r===best) tied=true;
    }
    if (pos<0 || tied || (count>1 && best<3)) return null;
    const a1=parts.find(p=>p.end>pos), a2=parts.find(p=>p.end>=pos+a.quote.length);
    if(!a1||!a2) return null;
    const range=document.createRange();
    range.setStart(a1.node,pos-a1.start);range.setEnd(a2.node,pos+a.quote.length-a2.start);
    return range;
}
function anchorFromSelection() {
    const s=getSelection(); if (!s || s.isCollapsed || !s.rangeCount) return null;
    const r=s.getRangeAt(0);
    if (!article.contains(r.commonAncestorContainer)) return null;
    const {text,parts}=index();
    let start,end;
    for(const p of parts) {
        if (!r.intersectsNode(p.node)) continue;
        if(start===undefined) start=p.start+(p.node===r.startContainer?r.startOffset:0);
        end=p.node===r.endContainer?p.start+r.endOffset:p.end;
    }
    if(start===undefined) return null;
    while(start<end && /\s/.test(text[start]))start++;
    while(end>start && /\s/.test(text[end-1]))end--;
    if(end<=start)return null;
    if(end-start>5000){notify('Selecteer maximaal 5.000 tekens.');return null;}
    const pre=text.slice(Math.max(0,start-96),start).replace(/^[\uDC00-\uDFFF]/,'');
    const post=text.slice(end,end+96).replace(/[\uD800-\uDBFF]$/,'');
    return {anchor:{quote:text.slice(start,end),pre,post},rect:r.getBoundingClientRect()};
}
function selected() {
    add.hidden=true;
    if (!visible && !linking) return;
    const a=anchorFromSelection();
    if (!a) return;
    proposal=a.anchor;
    add.textContent=linking?'Passage koppelen':'+ Opmerking';
    add.hidden=false;
    const top=a.rect.bottom+8;
    add.style.top=Math.max(6,top+48<innerHeight?top:Math.min(innerHeight-48,a.rect.top-48))+'px';
    add.style.left=Math.max(6,Math.min(innerWidth-add.offsetWidth-8,a.rect.left))+'px';
}
document.addEventListener('selectionchange',()=>{clearTimeout(selTimer);selTimer=setTimeout(selected,150);});
document.addEventListener('scroll',()=>{add.hidden=true;},{passive:true});
article.addEventListener('click',e=>{
    if(!visible || !getSelection().isCollapsed || e.target.closest('button,a,input,select,textarea'))return;
    const pos=document.caretPositionFromPoint?.(e.clientX,e.clientY)||document.caretRangeFromPoint?.(e.clientX,e.clientY);
    if (!pos) return;
    for(const [id,r] of ranges) if(r.isPointInRange(pos.offsetNode||pos.startContainer,pos.offset??pos.startOffset)) {
        show(id);break;
    }
});
function updateRanges() {
    ranges.clear();
    if(notes.length) {
        const idx=index();
        for(const n of notes) {const r=match(idx,n.anchor);if(r)ranges.set(n.id,r);}
    }
    paint();
}
let reindex;
new MutationObserver(()=>{if(!notes.length)return;clearTimeout(reindex); reindex=setTimeout(()=>{updateRanges();},250);})
    .observe(article,{subtree:true,childList:true,characterData:true});
function go(n) {
    const r=ranges.get(n.id);
    if (!r || !r.getClientRects().length) {notify('Passage is niet zichtbaar. Controleer of de tekst is ingeklapt.');return;}
    current=n.id;visible=true;
    if(innerWidth<1150) panel.hidden=true;
    const rect=r.getBoundingClientRect();
    window.scrollBy({top:rect.top-innerHeight*.37,behavior:'smooth'});
    paint();
    for(const item of list.children) item.classList.toggle('active',Number(item.dataset.id)===current);
}
function who(entry) {
    return entry.author+(entry.key.startsWith('ai-')?' via '+entry.via:'');
}
function when(entry) {
    return new Date(entry.at).toLocaleString('nl-NL',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
}
function render() {
    paint();
    if(panel.hidden)return;
    const old=list.scrollTop;
    list.replaceChildren();tools.replaceChildren();
    const statuses={...cfg.states,missing:'Passage gewijzigd'};
    const people={};
    for(const n of notes) {
        people[n.key]=n.author;
        for(const r of n.replies) people[r.key]=r.author;
        for(const v of Object.values(n.votes)) people[v.key]=v.author;
    }
    const groups=[
        {id:'s',title:'Status',items:statuses,match:(n,k)=>k==='missing'?!ranges.has(n.id):n.state===k},
        {id:'v',title:'Oordeel',items:cfg.votes,match:(n,k)=>Object.values(n.votes).some(v=>v.vote===k)},
        {id:'w',title:'Wie',items:people,match:(n,k)=>n.key===k||n.replies.some(r=>r.key===k)||Boolean(n.votes[k])},
    ];
    const applies=n=>groups.every(g=>{
        const keys=Object.keys(g.items);
        const inc=keys.filter(k=>filter[g.id+':'+k]===1);
        const exc=keys.filter(k=>filter[g.id+':'+k]===-1);
        return (!inc.length||inc.some(k=>g.match(n,k)))&&!exc.some(k=>g.match(n,k));
    });
    const labels={};
    for(const g of groups) for(const k in g.items) labels[g.id+':'+k]=g.items[k];
    const activeKeys=Object.keys(filter).filter(fk=>labels[fk]);
    const filterWrap=el('div','filter-drop','',tools);
    const filterLabel=activeKeys.length===0
        ?'Filter ('+notes.length+')'
        :activeKeys.length<=2
            ?activeKeys.map(fk=>(filter[fk]===1?'✓ ':'✕ ')+labels[fk]).join(', ')
            :'Filter · '+activeKeys.length;
    const filterBtn=button(filterLabel+' ▾',()=>{filterOpen=!filterOpen;render();},filterWrap,'filter-toggle');
    filterBtn.setAttribute('aria-expanded',String(filterOpen));
    filterBtn.setAttribute('aria-label','Filter');
    if(filterOpen) {
        const menu=el('div','filter-menu','',filterWrap);
        for(const g of groups) {
            const keys=Object.keys(g.items);
            if(!keys.length) continue;
            el('div','filter-head',g.title,menu);
            for(const k of keys) {
                const fk=g.id+':'+k;
                const st=filter[fk]||0;
                const mark=st===1?'✓':st===-1?'✕':'';
                const next=st===0?1:st===1?-1:0;
                const row=button('',()=>{if(next)filter[fk]=next;else delete filter[fk];render();list.scrollTop=0;},menu,'filter-item'+(st===1?' inc':st===-1?' exc':''));
                row.setAttribute('aria-label',g.title+' '+g.items[k]+': '+(st===1?'wel':st===-1?'niet':'uit'));
                el('span','tri',mark,row);
                el('span','',g.items[k]+' ('+notes.filter(n=>g.match(n,k)).length+')',row);
            }
        }
        if(activeKeys.length) button('Wis filter',()=>{filter={};render();list.scrollTop=0;},menu,'link filter-clear');
    }
    const sortWrap=el('div','sort-btns','',tools);
    const toggleSort=mode=>{
        if(sortBy===mode) sortDir[mode]=-sortDir[mode];
        else sortBy=mode;
        render();list.scrollTop=0;
    };
    const tb=button('Tekst '+(sortDir.text===1?'↑':'↓'),()=>toggleSort('text'),sortWrap,'sort-btn'+(sortBy==='text'?' active':''),'Sorteer op tekstvolgorde');
    tb.setAttribute('aria-pressed',String(sortBy==='text'));
    const db=button('Datum '+(sortDir.date===-1?'↓':'↑'),()=>toggleSort('date'),sortWrap,'sort-btn'+(sortBy==='date'?' active':''),'Sorteer op datum');
    db.setAttribute('aria-pressed',String(sortBy==='date'));
    button(linking?'Koppelen annuleren':'Hoe werkt dit?',()=>{
        if(linking){linking=0;render();}else notify('Selecteer een passage in de pagina en klik op + Opmerking. Klik op een markering om de bespreking te lezen.');
    },tools,'link');
    const rows=notes.filter(applies).sort((a,b)=>{
        if(sortBy==='date') return sortDir.date*(a.id-b.id);
        const ra=ranges.get(a.id), rb=ranges.get(b.id);
        if(ra&&rb) return sortDir.text*(ra.compareBoundaryPoints(Range.START_TO_START,rb))||(sortDir.date*(a.id-b.id));
        if(ra) return -1;
        if(rb) return 1;
        return sortDir.date*(a.id-b.id);
    });
    if(!rows.length) el('p','empty',!loaded?'Opmerkingen laden…':notes.length?'Geen opmerkingen in dit overzicht.':'Selecteer tekst in de pagina en kies ‘+ Opmerking’. Je kunt elkaars opmerkingen beoordelen en beantwoorden.',list);
    for(const n of rows) {
        const card=el('article','card'+(n.id===current?' active':''),'',list); card.dataset.id=n.id;
        const line=el('div','line','',card);
        el('b','',who(n),line);
        el('span','date','#'+n.id+' · '+when(n),line);
        if(ranges.has(n.id)) button(n.anchor.quote,()=>go(n),card,'quote','Ga naar de passage');
        else {el('div','quote',n.anchor.quote,card);el('small','warn','Passage gewijzigd of niet eenduidig gevonden.',card);}
        if(n.linkedBy) {
            const d=el('details','','',card);
            el('summary','','Oorspronkelijke passage · opnieuw gekoppeld door '+who(n.linkedBy),d);
            el('p','body',n.original,d);
        }
        el('p','body',n.text,card);
        for(const entry of n.replies) {
            const reply=el('div','reply','',card);
            el('b','',who(entry),reply); el('small','date',' · '+when(entry),reply);
            el('p','body',entry.text,reply);
        }
        const opinions=el('div','opinions','',card);
        for(const v of Object.values(n.votes)) {
            const chip=el('span',v.vote,who(v)+' · '+cfg.votes[v.vote],opinions);
            chip.title=who(v)+' · '+when(v);
        }
        const actions=el('div','actions','',card);
        const vote=el('label','','Mijn oordeel',actions);
        select({clear:'Geen oordeel',...cfg.votes},n.votes[cfg.actor]?.vote||'clear',v=>save({op:'vote',id:n.id,rev:n.rev,vote:v}),vote,'Mijn oordeel');
        const state=el('label','','Behandelstatus',actions);
        const st=select(cfg.states,n.state,v=>save({op:'state',id:n.id,rev:n.rev,state:v}),state,'Behandelstatus');st.className=n.state;
        el('small','meta','Status door '+who(n.stateBy)+' · '+when(n.stateBy),card);
        const links=el('div','links','',card);
        button('Reageren',()=>compose(null,n),links,'link');
        if(cfg.actor===n.key || cfg.canLink) button('Opnieuw koppelen',()=>{
            linking=n.id; close();notify('Selecteer de nieuwe passage en klik op Passage koppelen.');
        },links,'link');
        if(cfg.actor===n.key && !n.replies.length && !Object.keys(n.votes).length && n.stateBy.key===cfg.actor)
            button('Verwijder',()=>{if(confirm('Deze opmerking verwijderen?'))save({op:'remove',id:n.id,rev:n.rev});},links,'link danger');
    }
    list.scrollTop=old;
}
function clearEditor() {
    form.hidden=true;form.replaceChildren();editor=null;
}
function compose(anchor,n) {
    if(saving)return;
    if(linking && anchor) {
        const note=notes.find(x=>x.id===linking);
        if(!note){linking=0;return;}
        if(!confirm('Opmerking #'+linking+' opnieuw koppelen aan deze passage?'))return;
        linking=0;add.hidden=true;getSelection().removeAllRanges();show(note.id);
        save({op:'link',id:note.id,rev:note.rev,...anchor});return;
    }
    if(editor?.input.value.trim() && !confirm('Je onopgeslagen tekst vervangen?'))return;
    add.hidden=true;getSelection().removeAllRanges();clearEditor();show(n?.id||0);
    form.hidden=false;
    el('b','',n?'Reactie op #'+n.id:'Nieuwe opmerking',form);
    el('div','quote',n?n.text:anchor.quote,form);
    const input=el('textarea','','',form);input.required=true;input.maxLength=8000;
    input.placeholder='Schrijf je '+(n?'reactie':'opmerking')+'…';
    input.setAttribute('aria-label',input.placeholder);
    const line=el('div','links','',form);
    const submit=el('button','primary',n?'Reageren':'Opslaan',line);submit.type='submit';
    button('Annuleren',clearEditor,line,'link');
    editor={input,id:n?.id||0};
    form.onsubmit=e=>{
        e.preventDefault();const text=input.value.trim();if(!text||saving)return;
        const target=n&&notes.find(x=>x.id===n.id);
        if(n&&!target){notify('De oorspronkelijke opmerking bestaat niet meer.');return;}
        save(n?{op:'reply',id:n.id,rev:target.rev,text}:{op:'add',...anchor,text},true);
    };
    input.onkeydown=e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey))form.requestSubmit();};
    input.focus({preventScroll:true});
}
async function request(payload) {
    const body=new URLSearchParams({action:'avpvh_cmnt_notes',page:cfg.page,nonce:cfg.nonce,payload:JSON.stringify(payload)});
    const response=await fetch(cfg.ajax,{method:'POST',credentials:'same-origin',cache:'no-store',body});
    const result=await response.json();
    if(!result?.success) throw new Error(result?.data||'Vernieuw de pagina en controleer je aanmelding.');
    return result.data;
}
function receive(data) {
    const digest=JSON.stringify(data.notes.map(n=>[n.id,n.rev]));
    if(snapshot===digest)return;
    snapshot=digest;notes=data.notes;loaded=true;updateRanges();render();
}
let sequence=0;
function load(force=false) {
    if(saving||fetching)return;
    fetching=true;const seq=sequence;
    request({op:'list'})
        .then(data=>{if(seq===sequence)receive(data);})
        .finally(()=>{if(seq===sequence)fetching=false;})
        .catch(e=>{if(seq===sequence && (!loaded||force))notify(e.message);});
}
function save(data,writing=false) {
    if(saving)return;
    // Invalidate any earlier list request so it cannot block a conflict refresh.
    saving=true;sequence++;fetching=false;panel.inert=true;
    request(data)
        .then(result=>{
            if(writing){clearEditor();filter={};}
            current=result.id;receive(result);if(writing)reveal(current);
        })
        .finally(()=>{panel.inert=false;saving=false;})
        .catch(e=>{notify(e.message);render();load(true);});
}
document.addEventListener('keydown',e=>{if(e.key==='Escape'){linking=0;close();add.hidden=true;}});
document.addEventListener('pointerdown',e=>{const drop=tools.querySelector('.filter-drop');if(filterOpen&&drop&&!e.composedPath().includes(drop)){filterOpen=false;render();}});
window.addEventListener('focus',()=>load());
setInterval(()=>{if(!document.hidden&&!panel.hidden&&!editor&&!root.activeElement?.matches('select'))load();},30000);
paint();load();
})();
