const url = "http://127.0.0.1:3167/";
const wait = ms=>new Promise(resolve=>setTimeout(resolve,ms));
const check = (v, label)=>{ if(!v) throw Error(label); };
for(const mode of ["no-js","reduce","save-data","low-memory","few-cores","slow"]) {
  const p = await browser.newPage();
  const client = await p.createCDPSession();
  const issues = [], heavy=[];
  p.on("request",r=>{if(/gsap|lenis|index-motion|index-scene|three-/.test(r.url())) heavy.push(r.url());});
  p.on("pageerror",e=>issues.push(e.message));
  p.on("console",m=>{ if(["warn","warning","error"].includes(m.type())) issues.push(m.text()); });
  try {
    await p.setViewport({width:1024,height:768});
    if(mode==="no-js") await p.setJavaScriptEnabled(false);
    if(mode==="reduce") await client.send("Emulation.setEmulatedMedia",{features:[
      {name:"prefers-reduced-motion",value:"reduce"},
      {name:"prefers-reduced-transparency",value:"reduce"}
    ]});
    if(mode==="slow") {
      await p.setCacheEnabled(false);
      await client.send("Emulation.setCPUThrottlingRate",{rate:6});
      await client.send("Network.enable");
      await client.send("Network.emulateNetworkConditions",{
        offline:false,latency:350,downloadThroughput:65000,uploadThroughput:30000,connectionType:"cellular2g"
      });
    }
    await p.evaluateOnNewDocument(mode=>{
      if(mode==="low-memory") Object.defineProperty(navigator,"deviceMemory",{value:2});
      if(mode==="few-cores") Object.defineProperty(navigator,"hardwareConcurrency",{value:2});
      // Brave omits the Network Information API. Supply the corresponding hints.
      if(mode==="slow" || mode==="save-data") {
        const c = Object.assign(new EventTarget(),{effectiveType:mode==="slow"?"2g":"4g",saveData:mode==="save-data"});
        Object.defineProperty(navigator,"connection",{value:c});
      }
      window.glAttempts=0;
      const original=HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext=function(type,...args) {
        if(type.startsWith("webgl")) window.glAttempts++;
        return original.call(this,type,...args);
      };
    },mode);
    await p.goto(url,{waitUntil:"load",timeout:35000});
    await wait(850);
    const result=await p.evaluate(()=>({
      tier:document.documentElement.dataset.tier,
      gl:window.glAttempts||0,
      visible:[...document.querySelectorAll("h1,.scene h2,.begin h2,.scene .env-window-body p")].every(el=>el.offsetHeight>0 && getComputedStyle(el).opacity==="1"),
      links:[...document.querySelectorAll(".chapters a")].every(a=>document.querySelector(a.hash)),
      solid:getComputedStyle(document.querySelector(".scene .env-window")).backdropFilter==="none",
      reduce:matchMedia("(prefers-reduced-motion: reduce)").matches,
      time:Math.round(performance.getEntriesByType("navigation")[0].loadEventEnd)
    }));
    console.log(mode,result);
    check(result.tier==="C" && !result.gl && result.visible && result.links && !heavy.length,mode);
    if(mode==="reduce") check(result.solid && result.reduce,"solid panel");
    if(["slow","no-js","reduce"].includes(mode)){
      await p.click('a[href="#features"]');
      await wait(300);
      check(await p.evaluate(()=>{
        const top=document.querySelector("#features").getBoundingClientRect().top;
        const header=document.querySelector(".site-header").getBoundingClientRect().bottom;
        return location.hash==="#features" && scrollY>0 && top>=header-1 && top<innerHeight*.35;
      }),"native anchor");
      await p.screenshot({path:"frontend/qa/"+mode+".webp",quality:90});
    }
    check(!issues.length, JSON.stringify(issues));
  } finally { await p.close(); }
}
