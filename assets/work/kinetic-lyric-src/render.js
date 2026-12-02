const {chromium}=require('playwright');const {spawn}=require('child_process');
(async()=>{
 const b=await chromium.launch();const p=await b.newPage({viewport:{width:1080,height:1920}});
 await p.goto('file://'+__dirname+'/clip.html');await p.evaluate(()=>document.fonts.ready);
 await p.waitForTimeout(500);
 const FPS=30,N=12*FPS;
 const ff=spawn('ffmpeg',['-y','-f','image2pipe','-framerate',String(FPS),'-i','-','-c:v','libx264','-pix_fmt','yuv420p','-crf','18','-movflags','+faststart',process.argv[2]],{stdio:['pipe','inherit','inherit']});
 for(let i=0;i<N;i++){
  await p.evaluate(t=>render(t),i/FPS);
  const buf=await p.screenshot({type:'jpeg',quality:92});
  if(i===60||i===270)require('fs').writeFileSync(__dirname+'/f'+i+'.jpg',buf);
  if(!ff.stdin.write(buf))await new Promise(r=>ff.stdin.once('drain',r));
 }
 ff.stdin.end();await new Promise(r=>ff.on('close',r));await b.close();
})();
