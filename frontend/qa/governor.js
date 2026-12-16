// Exercise production selection, pause/resume, both downgrades and scene failure.
const p = await browser.newPage();
const url = "http://127.0.0.1:3167/";
const wait = ms=>new Promise(resolve=>setTimeout(resolve,ms));
const check = (v, label)=>{ if(!v) throw Error(label); };
const messages = [];
p.on("console",m=>{ if(["warn","warning","error"].includes(m.type())) messages.push(m.text()); });
p.on("pageerror",e=>messages.push(e.message));
let client;
try {
  await p.setViewport({width:1440,height:900});
  await p.evaluateOnNewDocument(()=>{
    Object.defineProperty(navigator,"deviceMemory",{value:8});
    Object.defineProperty(navigator,"hardwareConcurrency",{value:8});
    // A repeatable 60 Hz device profile for *selection only*. Pass every
    // real rAF timestamp through once a tier has been selected.
    const request = window.requestAnimationFrame.bind(window);
    let stamp = 0, last = -1;
    window.requestAnimationFrame = fn => request(time => {
      if (document.documentElement?.dataset.tier==="C") {
        if (last !== time) stamp = stamp ? stamp + 1000/60 : time;
        last = time;
        fn(stamp);
      } else fn(time);
    });
    window.draws = 0;
    window.tiers = [];
    const gl = WebGL2RenderingContext.prototype;
    const draw = gl.drawArrays;
    gl.drawArrays = function(...args) { window.draws++; return draw.apply(this,args); };
    new MutationObserver(()=>{
      const tier = document.documentElement.dataset.tier;
      if((window.tiers.length || tier!=="C") && tier!==window.tiers.at(-1)) window.tiers.push(tier);
    }).observe(document,{subtree:true,attributes:true,attributeFilter:["data-tier"]});
  });
  const open = async()=>{
    await p.goto(url,{waitUntil:"load"});
    await p.waitForSelector(".prism.ready",{timeout:5500});
    await p.waitForFunction(()=>window.ScrollTrigger?.getAll().length>0);
  };
  await open();
  client=await p.createCDPSession();
  // This headless build keeps GL tabs visible even behind other tabs.
  // Inject just the visibility signal while rAF continues to fire.
  const hidden = value => p.evaluate(value=>{
    if(value) Object.defineProperty(document,"hidden",{value:true,configurable:true});
    else delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
    return window.draws;
  },value);
  const lastDraw=await hidden(true);
  await wait(750);
  check(await hidden(false)===lastDraw,"hidden rendering");
  await p.waitForFunction(n=>window.draws>n,{},lastDraw);
  await p.mouse.move(140,310);
  await p.waitForFunction(()=>document.querySelector(".lights").style.getPropertyValue("--mx"));
  const light=()=>p.evaluate(()=>getComputedStyle(document.querySelector(".cursor-light")).transform);
  const x = await light();
  await p.mouse.move(1030,620);
  await wait(340);
  check(await light()!==x,"backlights");
  for (const stop of [0,25,50,75,100]) {
    await p.evaluate(stop=>scrollTo(0,(document.documentElement.scrollHeight-innerHeight)*stop/100),stop);
    await wait(840);
    await p.screenshot({path:"frontend/qa/live-"+stop+".webp",quality:94});
  }
  check(await p.evaluate(()=>document.documentElement.dataset.tier!=="C"),"unexpected static capture");
  const draws=()=>p.evaluate(()=>window.draws);
  await p.evaluate(()=>scrollTo(0,innerHeight*2));
  await wait(550);
  const offscreen=await draws();
  await wait(460);
  check(await draws()===offscreen,"offscreen rendering");
  await p.evaluate(()=>scrollTo(0,0));
  await p.waitForFunction(n=>window.draws>n,{},offscreen);
  await p.click(".pause");
  await p.waitForSelector("html.paused");
  const frozen=await draws();
  await wait(400);
  check(await draws()===frozen,"paused WebGL must hold its frame");
  await p.click(".pause");
  await p.waitForFunction(n=>window.draws>n,{timeout:8500},frozen);
  check(!messages.length,JSON.stringify(messages));
  console.log("Lights, ScrollTrigger, viewport, hidden and manual pause passed");
  await open();
  await client.send("Emulation.setCPUThrottlingRate",{rate:6});
  // Add a sustained frame cost in case CPU emulation alone isn't enough.
  await p.evaluate(()=>{
    const load=()=>{
      if(document.documentElement.dataset.tier==="C")return;
      const end=performance.now()+62;
      while(performance.now()<end) {}
      requestAnimationFrame(load);
    };
    requestAnimationFrame(load);
  });
  await p.waitForSelector("html[data-tier=C] .prism:not(.ready)",{timeout:18000});
  await client.send("Emulation.setCPUThrottlingRate",{rate:1});
  const tiers=await p.evaluate(()=>window.tiers);
  console.log("Governor",tiers);
  check(tiers.join("").includes("ABC"),"missing downgrade");
  check(!messages.length,JSON.stringify(messages));
  await open();
  await p.emulateMediaFeatures([{name:"prefers-reduced-motion",value:"reduce"}]);
  await p.waitForSelector("html[data-tier=C] .prism:not(.ready)");
  console.log("Live preference change passed");
  await p.emulateMediaFeatures([]);
  await p.setCacheEnabled(false);
  await p.setRequestInterception(true);
  let failed=false;
  p.on("request",r=>{
    if(r.url().endsWith("/index-scene.js")){
      failed=true;
      return r.abort("failed");
    }
    return r.continue();
  });
  await p.goto(url,{waitUntil:"load"});
  for(let i=0;!failed && i<60;i++) await wait(150);
  await wait(450);
  console.log("Blocked",failed,await p.evaluate(()=>[window.tiers,scrollY,document.hidden,matchMedia("(prefers-reduced-motion: reduce)").matches]));
  check(failed && await p.evaluate(()=>document.documentElement.dataset.tier==="C" &&
    getComputedStyle(document.querySelector(".prism img")).visibility==="visible"),"load failure");
  console.log("Blocked scene recovered",messages);
} finally { await p.close(); }
