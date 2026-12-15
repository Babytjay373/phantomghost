const {chromium}=require('playwright');const {spawn}=require('child_process');
(async()=>{
 const [,,out,fps='30',dur='16']=process.argv;
 const b=await chromium.launch();const p=await b.newPage({viewport:{width:1080,height:1920}});
 await p.goto('file://'+__dirname+'/ad.html');await p.evaluate(()=>document.fonts.load('900 100px Inter'));await p.waitForTimeout(500);
 const FPS=+fps,N=Math.round(+dur*FPS);
 const stills=(process.env.STILLS||'').split(',').filter(Boolean).map(Number);
 const ff=spawn('ffmpeg',['-y','-v','error','-f','image2pipe','-framerate',String(FPS),'-i','-','-c:v','libx264','-pix_fmt','yuv420p','-crf','17','-movflags','+faststart',out],{stdio:['pipe','inherit','inherit']});
 for(let i=0;i<N;i++){
  await p.evaluate(t=>render(t),i/FPS);
  const buf=await p.screenshot({type:'jpeg',quality:93});
  if(stills.includes(i))require('fs').writeFileSync(__dirname+'/still-'+i+'.jpg',buf);
  if(!ff.stdin.write(buf))await new Promise(r=>ff.stdin.once('drain',r));
 }
 ff.stdin.end();await new Promise(r=>ff.on('close',r));await b.close();
})();
