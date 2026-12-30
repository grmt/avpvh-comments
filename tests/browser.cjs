const {chromium}=require('playwright');
const fs=require('fs'), assert=require('node:assert/strict');
const html='<div style="height:920px"></div><p><strong>Wat konden we zien?</strong> De bezoekers telden op <strong>de open dag</strong> twaalf vlinders.</p><div style="height:950px"></div>';
(async()=>{
const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--disable-background-networking']});
try {
 const p=await browser.newPage({viewport:{width:1366,height:890}});
 const errors=[];p.setDefaultTimeout(4000);
 p.on('pageerror',e=>errors.push(e.message));
 let saved=[],seq=0;
 const me={author:'Reviewer',via:'Reviewer',key:'wp-1',at:new Date().toISOString()};
 const cfg={page:42,style:'/notes.css',ajax:'/test',me:'Reviewer',actor:'wp-1',canLink:true,states:{open:'Nog behandelen',done:'Verwerkt',reject:'Niet akkoord',discuss:'Bespreken'},votes:{agree:'Akkoord',discuss:'Bespreken',reject:'Niet akkoord'}};
 await p.route('**/*',async r=>{
  const u=new URL(r.request().url());
  if(u.hostname!=='test.local') return r.abort();
  if(u.pathname==='/')return r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><style>body{width:min(670px,94vw);margin:56px auto;font:18px/1.5 Arial}figure{overflow:auto;margin:0}img{max-width:100%}</style><main><div class="wp-block-post-content">'+html+'</div></main>'});
  if(u.pathname==='/notes.css')return r.fulfill({contentType:'text/css',body:fs.readFileSync('assets/notes.css')});
  if(u.pathname!=='/test')return r.abort();
  const data=JSON.parse(new URLSearchParams(r.request().postData()).get('payload'));
  let n=saved.find(m=>m.id===data.id);
  if(n && data.rev!==n.rev) return r.fulfill({status:409,json:{success:false,data:'Opmerking gewijzigd.'}});
  if(data.op==='add') {n={id:++seq,rev:1,...me,stateBy:me,state:'open',text:data.text,original:data.quote,anchor:data,votes:{},replies:[]};saved.unshift(n);}
  if(n&&data.op!=='add'){n.rev++;if(data.op==='state')n.state=data.state;if(data.op==='reply')n.replies.push({...me,text:data.text});if(data.op==='vote')n.votes[me.key]={...me,vote:data.vote};}
  return r.fulfill({json:{success:true,data:{notes:saved,id:n?.id}}});
 });
 async function boot(){
 await p.goto('https://test.local/');await p.evaluate(c=>window.avpvhComments=c,cfg);
 await p.addScriptTag({path:'assets/notes.js'});await p.waitForTimeout(300);
 }
 await boot();
 const ui=p.locator('#avpvh-cmnt-shared-notes');
 const body=p.locator('.wp-block-post-content');
 const before=await body.innerHTML();
 const target=p.locator('.wp-block-post-content p').filter({hasText:'De bezoekers'}).first();
 await target.scrollIntoViewIfNeeded();
 await target.evaluate(n=>{const sel=getSelection(),r=document.createRange();r.setStart(n.firstChild.firstChild,0);r.setEnd(n.querySelectorAll('strong')[1].firstChild,10);sel.removeAllRanges();sel.addRange(r);});
 await ui.locator('.add').click();
 const value='Kan dit korter? <img src=x> & "test"';
 await ui.locator('textarea').fill(value);await ui.locator('.primary').click();
 await ui.locator('.card').waitFor();
 assert.equal(await ui.locator('.card .body').first().textContent(),value);
 assert.equal(await p.evaluate(()=>CSS.highlights.get('avpvh-cmnt-notes').size),1);
 await ui.locator('[aria-label="Mijn oordeel"]').selectOption('agree');
 await ui.locator('.agree').first().waitFor();
 await ui.locator('[aria-label="Behandelstatus"]').selectOption('done');
 await ui.locator('select.done').waitFor();
 // Keep an old manual refresh in flight while another reviewer changes the note.
 let stale;
 await p.route('**/test',route=>{stale=route;},{times:1});
 await ui.getByLabel('Opnieuw laden').click();
 saved[0].rev++;
 saved[0].text='Bijgewerkt door een andere reviewer';
 await ui.getByText('Reageren',{exact:true}).click();
 await ui.locator('textarea').fill('Gedaan');await ui.locator('.primary').click();
 await ui.getByText('Opmerking gewijzigd.',{exact:true}).waitFor();
 await ui.locator('.card').getByText(saved[0].text,{exact:true}).waitFor();
 assert.equal(await ui.locator('textarea').inputValue(),'Gedaan');
 // A late error for the obsolete request must not overwrite the conflict message.
 await stale.fulfill({status:500,json:{success:false,data:'Oude fout'}});
 await stale.request().response().then(response=>response.finished());
 await ui.locator('.primary').click();
 await ui.locator('.reply').waitFor();
 assert.equal(await ui.locator('.message').textContent(),'Opmerking gewijzigd.');
 assert.equal(saved[0].replies.length,1);
 assert.equal(await ui.locator('.reply p').textContent(),'Gedaan');
 assert.equal(await body.innerHTML(),before);
 await ui.locator('.eye').click(); assert.equal(await p.evaluate(()=>CSS.highlights.has('avpvh-cmnt-notes')),false);
 await ui.locator('.eye').click();
 await p.emulateMedia({media:'print'});assert.equal(await ui.isVisible(),false);await p.emulateMedia({media:'screen'});
 await boot();
 await ui.locator('.toggle').click();await ui.locator('.card').waitFor();
 await ui.locator('.quote').first().click();await p.waitForTimeout(2100);
 const d=await ui.locator('.dock').boundingBox();assert(d.y+d.height<890);
 assert(await p.evaluate(()=>{const h=CSS.highlights.get('avpvh-cmnt-current');return h.size===1&&[...h][0].getBoundingClientRect().top<500;}));

 await p.setViewportSize({width:360,height:740});await p.waitForTimeout(150);
 const box=await ui.locator('.panel').boundingBox();assert(box.x>=0 && box.x+box.width<=360);
 assert(await ui.locator('.items').evaluate(n=>n.scrollWidth===n.clientWidth));

 await ui.locator('.toggle').click();
 const rect=await p.evaluate(()=>{const a=[...CSS.highlights.get('avpvh-cmnt-notes')][0].getClientRects()[0];return {x:a.left+5,y:a.top+4};});
 if(rect.y>0&&rect.y<700){await p.mouse.click(rect.x,rect.y);await ui.locator('.panel').waitFor();}
 else await ui.locator('.toggle').click();
 await target.evaluate(n=>n.querySelector('strong').textContent='Gewijzigd');
 await p.waitForTimeout(400);await ui.locator('.toggle').click();await ui.locator('.toggle').click();
 await ui.locator('.warn').waitFor();
 assert.equal(saved[0].original.startsWith('Wat konden'),true);
 assert.deepEqual(errors,[]);
 console.log('OK: selection, quote across formatting, plain text, voting, status, conflict recovery, stale refresh, reply, unchanged page, print, reload, viewport, missing passage');
}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
