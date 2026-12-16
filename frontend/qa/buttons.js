// Run via dev-browser against serve.cjs. Measure rendered text fragments as
// well as the boxes. A single stranded letter does not cause page overflow.
const p = await browser.newPage();
const origin = "http://127.0.0.1:3167";
const widths = [320,340,350,360,375,380,381,390,412,430,480,515,516,535,
  586,587,600,620,621,640,680,720,750,768,780,800,818,820,850,900,930,931,
  975,976,992,1024,1064,1120,1150,1151,1190,1240,1241,1280,1366,1440,1920];
const failures = new Map();
const profiles = [[100,false],[125,false],[150,false],[200,false],[100,true],[125,true]];
let count = 0;
try {
  await p.bringToFront();
  await p.evaluateOnNewDocument(()=>{
    // Show the wider play button even on WebGL-capable hosts.
    const context = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(name,...args){
      return name === "webgl2" ? null : context.call(this,name,...args);
    };
  });
  for (const path of ["/","/auth?action=login"]) {
    await p.goto(origin+path,{waitUntil:"load"});
    await p.waitForSelector(path==="/" ? ".pause.play" : "#screen-login.active");
    await p.evaluate(()=>document.fonts.ready);
    for(const width of widths) {
      await p.setViewport({width,height:844});
      const result = await p.evaluate(profiles=>{
        const root = document.documentElement;
        const buttons = "button, .site-nav a, .auth-header a, .btn-row a, .time";
        const auth = window.AuthUI;
        if(location.pathname==="/auth" && auth?.screens.length!==7) throw Error("Missing auth views");
        const issues = [];
        const box = el=>el.getBoundingClientRect();
        let checked = 0;
        for(const [scale,system] of profiles) {
          root.style.fontSize = scale+"%";
          root.style.setProperty("--display",system ? "system-ui, sans-serif" : "");
          root.style.setProperty("--mono",system ? "ui-monospace, monospace" : "");
          for(const state of auth ? auth.screens : ["play","pause"]) {
            if(auth) auth.showScreen(state);
            else {
              const toggle=document.querySelector(".pause");
              if(toggle.classList.contains("play") !== (state==="play")) toggle.click();
            }
            const fail = msg=>issues.push([scale,system?"system":"local",state,msg].join(" "));
            const active = [...document.querySelectorAll(buttons)].filter(el=>el.offsetWidth);
            if(!active.length) fail("missing controls");
            if(root.scrollWidth>innerWidth+1) fail("horizontal scroll");
            for(const row of document.querySelectorAll(".control-bar, .chapters, .nav-actions, .btn-row, .social-row")){
              if(row.scrollWidth>row.clientWidth+1) fail("row "+row.className);
            }
            if(auth) {
              const eyebrow = document.querySelector(".active .eyebrow");
              const label = box(document.querySelector(".panel-top"));
              const text = document.createRange();
              text.selectNodeContents(eyebrow);
              const heading = text.getBoundingClientRect();
              if(heading.right+3>label.left && heading.top<label.bottom) fail("overlap with back control");
            }
            if(!auth && box(document.querySelector(".site-nav")).bottom>box(document.querySelector(".prompt")).top+1) fail("menu overlaps intro");
            for(const el of active) {
              checked++;
              const rect=box(el), label=el.innerText.trim().replace(/\s+/g," ")||el.className;
              if(rect.left< -1 || rect.right>innerWidth+1 || el.scrollWidth>el.clientWidth+1 || el.scrollHeight>el.clientHeight+1) fail("overflow "+label);
              const group=el.querySelector(".btn-label");
              if(group) {
                const b=box(group);
                if(Math.abs(b.left+b.right-rect.left-rect.right)>2 || Math.abs(b.top+b.bottom-rect.top-rect.bottom)>2) fail("off center "+label);
              }
              const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
              const range=document.createRange();
              for(let node=walker.nextNode();node;node=walker.nextNode()) {
                const t=node.textContent;
                // With large text, allow a long caption to wrap at a space.
                const tokens=scale>150 ? /\S+/g : /\S(?:.*\S)?/g;
                for(const part of t.matchAll(tokens)) {
                  range.setStart(node,part.index);
                  range.setEnd(node,part.index+part[0].length);
                  const lines=[...range.getClientRects()].filter(r=>r.width>0);
                  for(const r of lines) {
                    if(Math.abs(r.top-lines[0].top)>r.height*.5) fail("split "+label);
                    if(r.left<rect.left-1 || r.right>rect.right+1 || r.top<rect.top-2 || r.bottom>rect.bottom+2) fail("outside "+label);
                  }
                }
              }
            }
          }
        }
        return {issues,checked};
      },profiles);
      count+=result.checked;
      for(const issue of result.issues){
        const hit = failures.get(issue) || new Set();
        hit.add(width);
        failures.set(issue,hit);
      }
    }
  }
  // Keep the tablet regression and enlarged mobile labels available for visual review.
  for(const [path,width,height,scale,name] of [
    ["/",768,900,100,"tablet"], ["/",320,844,125,"mobile"],
    ["/auth?action=login",390,844,125,"login"], ["/auth?action=register",390,844,150,"register"]
  ]){
    await p.setViewport({width,height});
    await p.goto(origin+path,{waitUntil:"load"});
    await p.evaluate(scale=>{
      document.documentElement.style.fontSize=scale+"%";
      return document.fonts.ready;
    },scale);
    const clip = path==="/" ? await p.evaluate(()=>({
      x:0, y:0, width:innerWidth, height:Math.ceil(document.getElementById("intro").getBoundingClientRect().bottom)
    })) : undefined;
    await p.screenshot({path:"frontend/qa/buttons-"+name+".webp",quality:95,clip,fullPage:!clip});
  }
  console.log(count,"rendered controls across",widths.length,"widths and",profiles.length,"type settings");
  for(const [issue,hit] of failures) console.log(issue,[...hit].join(","));
  if(failures.size) throw Error("Button layout failures");
} finally { await p.close(); }
