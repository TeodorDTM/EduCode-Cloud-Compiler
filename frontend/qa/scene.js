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

  await p.bringToFront();
  for (const [tier,width,height,dpr] of [
    ["A",1440,900,1], ["B",1440,900,1],
    ["B",390,844,2], ["B",1440,900,2]
  ]) {
    await p.setViewport({width,height,deviceScaleFactor:dpr,isMobile:width===390});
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
      // Sample across both faces and the transparent background, after timing.
      const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
      const rgba=new Uint8Array(w*h*4);
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
      let lit=0, samples=0, python=0, cpp=0, min=255,max=0;
      for(let y=0;y<h;y+=4) for(let x=0;x<w;x+=4) {
        const i=(y*w+x)*4;
        const value=Math.max(rgba[i],rgba[i+1],rgba[i+2]);
        if(rgba[i+3] && value>70) lit++;
        // GL origin is bottom left. Require gold on Python and blue on C++.
        if (x<w/2 && y>h/2 && rgba[i]>165 && rgba[i+1]>115 && rgba[i+2]<110) python++;
        if (x>w/2 && y<h/2 && rgba[i+2]>110 && rgba[i]+38<rgba[i+2]) cpp++;
        min=Math.min(min,value);
        max=Math.max(max,value);
        samples++;
      }
      if(lit<samples*.03 || max-min<100 || gl.getError()) throw Error("blank or uniform canvas");
      if (Math.min(python,cpp)<samples*.004) throw Error("missing artwork on glass");
      return {tier,frames,elapsed,fps:1000*frames/elapsed,lit,samples,min,max,w,python,cpp};
    },tier);
    console.log(width,dpr,report);
    if(dpr===2 && width===1440) continue;
    const label=width===390 ? "mobile" : tier;
    await p.screenshot({path:"frontend/qa/scene-"+label+".webp",quality:96});
  }
  if(issues.length) throw Error(JSON.stringify(issues));
} finally { await p.close(); }
