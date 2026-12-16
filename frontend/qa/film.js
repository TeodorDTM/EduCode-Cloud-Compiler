// Run through a real-time loop, including the on-demand, WebGL-free player.
const p=await browser.newPage();
const url="http://127.0.0.1:3167/";
const issues=[];
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const check=(condition,why)=>{ if(!condition) throw Error(why); };
p.on("pageerror",err=>issues.push(err.message));
p.on("console",m=>{ if(["warn","error","warning"].includes(m.type())) issues.push(m.text()); });
try{
  await p.setViewport({width:1440,height:900});
  await p.evaluateOnNewDocument(()=>{
    const context=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(name,...args){
      return name==="webgl2"? null:context.call(this,name,...args);
    };
  });
  await p.bringToFront();
  await p.goto(url,{waitUntil:"load"});
  await p.waitForSelector(".pause.play");
  await p.click(".pause");
  check(await p.evaluate(()=>document.querySelector(".time").textContent.endsWith("00:36")),"timeline");
  const started=Date.now();
  const order=[];
  for(const n of [0,1,2,3,4,5,0]){
    await p.waitForSelector('html.playing[data-shot="'+n+'"]',{timeout:8500});
    order.push(n);
    if(order.length===7) break;
    await wait(1750);
    if(n===2 || n===4) {
      const typed=()=>p.evaluate(()=>[...document.querySelectorAll(".world .shot:not([hidden]) code span,.world .shot:not([hidden]) .env-window-body p")].map(e=>getComputedStyle(e).clipPath).join(""));
      const early=await typed();
      await wait(1200);
      check(early!==await typed(),"no live text");
    }
    await wait(n===2 || n===4 ? 1700 : 2400);
    const assets=await p.evaluate(()=>{
      const shot=document.querySelector(".world .shot:not([hidden])");
      return [...shot.querySelectorAll("img")].map(el=>el.naturalWidth ? el.getAttribute("src") : "missing");
    });
    const expected=[["assets/pycpp.png","assets/pycpp.png"],[],[],[],["assets/ubuntulinux.png"],["assets/keyboard.svg"]];
    check(JSON.stringify(assets)===JSON.stringify(expected[n]),"artwork in scene "+n+" "+assets);
    if(n===0) check(await p.evaluate(()=>{
      const logos=[...document.querySelectorAll(".prism picture")];
      return logos.length===2 && logos.every(el=>{
        const s=getComputedStyle(el);
        return s.backgroundImage==="none" && s.backgroundColor==="rgba(0, 0, 0, 0)" &&
          s.borderWidth==="0px" && s.boxShadow==="none";
      });
    }),"unexpected logo frame");
    if(n===5) check(await p.evaluate(()=>document.querySelector(".world .synq strong")?.textContent==="synq"),"desktop mark");
    await p.screenshot({path:"frontend/qa/film-1440-"+n+".webp",quality:94});
  }
  console.log("Real time loop",order,Date.now()-started);
  check(await p.evaluate(()=>scrollY===0),"player changed scroll");
  await p.click(".tracks button:nth-child(3)");
  await wait(1500);
  await p.click(".pause");
  const frame=()=>p.evaluate(()=>document.querySelector(".tracks button[aria-current] i").getAnimations()[0].currentTime);
  await wait(100);
  const a=await frame();
  await wait(650);
  check(a===await frame(),"pause");
  await p.focus(".pause");
  await p.keyboard.press("Enter");
  await wait(500);
  check(await frame()>a,"resume");
  await p.click(".next");
  await p.waitForSelector('html[data-shot="3"]');
  await p.emulateMediaFeatures([{name:"prefers-reduced-motion",value:"reduce"}]);
  await p.waitForSelector(".pause[hidden]");
  await p.setViewport({width:390,height:844});
  for(let i=0;i<6;i++){
    await p.click(".tracks button:nth-child("+(i+1)+")");
    const result=await p.evaluate(()=>[document.documentElement.dataset.shot,document.querySelector(".hero").getAnimations({subtree:true}).filter(a=>a.playState==="running").length,document.documentElement.scrollWidth]);
    check(result[0]===String(i) && !result[1] && result[2]===390,"reduced chapter "+result);
    await p.screenshot({path:"frontend/qa/film-390-"+i+".webp",quality:94});
  }
  // Reduced motion allows synchronous inspection of every finished title.
  for(const width of [320,360,375,390,430,480,620,621,680,720,768,820,910,931,960,1024,1136,1200,1440]){
    await p.setViewport({width,height:844});
    const overflow=await p.evaluate(()=>{
      const layout=document.querySelectorAll(".control-bar, .site-nav, .chapters, .tracks, .titles, .hero-copy");
      for(const button of document.querySelectorAll(".tracks button")){
        button.click();
        if(document.documentElement.scrollWidth>innerWidth) return button.textContent+" page";
        for(const el of layout){
          if(el.scrollWidth>el.clientWidth+6) return button.textContent+" "+el.className;
        }
      }
    });
    check(!overflow,"overflow at "+width+"px in "+overflow);
  }
  check(!issues.length,JSON.stringify(issues));
  console.log("Typing, pause, keyboard resume, next, reduced motion and manual cuts passed");
}finally{await p.close();}
