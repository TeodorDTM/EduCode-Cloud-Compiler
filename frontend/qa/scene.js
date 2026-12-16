// Run on a WebGL2-capable profile. This benchmark uses the real scene module
// at a fixed quality for each sample, independent of automatic downgrades.
const p = await browser.newPage();
const url = "http://127.0.0.1:3167/";
const issues = [];
p.on("console", msg => {
  if (["warn","warning","error"].includes(msg.type())) issues.push(msg.text());
});
p.on("pageerror", e => issues.push(e.message));
try {
  await p.setViewport({width:1440,height:900});
  await p.bringToFront();
  for (const tier of ["A","B"]) {
    // Defer auto-start, then pass the measured tier directly to createScene.
    await p.emulateMediaFeatures([{name:"prefers-reduced-motion",value:"reduce"}]);
    await p.goto(url,{waitUntil:"load"});
    const report=await p.evaluate(async tier=>{
      const canvas=document.querySelector("canvas");
      const gl=canvas.getContext("webgl2",{alpha:true,antialias:true});
      if(!gl) throw Error("No WebGL2");
      const {createScene}=await import("/js/index-scene.js");
      const scene=createScene(canvas,gl,{x:0,y:0},tier);
      const next=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      for(let i=0;i<6;i++) {await next();scene.draw(16,0);}
      canvas.parentElement.classList.add("ready");
      const start=await next();
      let previous=start,frames=0;
      while(performance.now()-start<3500) {
        const stamp=await next();
        scene.draw(stamp-previous,0);
        frames++;
        previous=stamp;
      }
      const elapsed=previous-start;
      const rgba=new Uint8Array(64*64*4);
      const w=gl.drawingBufferWidth;
      gl.readPixels(Math.floor(w/2)-32,Math.floor(w/2)-32,64,64,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
      let lit=0, min=255,max=0;
      for(let i=0;i<rgba.length;i+=4){
        if(rgba[i+3] && rgba[i+2]>50) lit++;
        min=Math.min(min,rgba[i]);max=Math.max(max,rgba[i]);
      }
      if(!lit || max-min<12 || gl.getError()) throw Error("blank or uniform canvas");
      return {tier,frames,elapsed,fps:1000*frames/elapsed,lit,min,max,w};
    },tier);
    console.log(report);
    await p.screenshot({path:"frontend/qa/scene-"+tier+".webp",quality:96});
  }
  if(issues.length) throw Error(JSON.stringify(issues));
} finally { await p.close(); }
