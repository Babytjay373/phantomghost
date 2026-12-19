const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1080,height:1920}});
 await p.goto('file://'+__dirname+'/ad.html');await p.evaluate(()=>document.fonts.load('900 100px Inter'));await p.waitForTimeout(500);
 for(const t of [1.6,3.5,5.6,7.4,8.3,9.3,11.5,13.5,15.2]){await p.evaluate(t=>render(t),t);await p.screenshot({path:__dirname+'/s'+t+'.png'})}
 await b.close()})();
