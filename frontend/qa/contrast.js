// Measure painted backgrounds beneath representative text on glass.
const p = await browser.newPage();
const origin="http://127.0.0.1:3167";
const groups=[
  ["/",[".scene .chrome",".scene small",".scene .tabs span",".scene .source b",".scene .env-window-body b",".scene .status span",".scene .detail",".scene .hero-desc",".eyebrow",".copyright",".btn-primary .btn-label",".btn-outline"]],
  ["/auth?action=login",[".screen-subtitle",".term-title",".term-body span","label",".link-btn",".btn-primary .btn-label",".btn-social .btn-label",".panel-legal a"]],
  ["/auth?action=register",[".screen-subtitle","label",".link-btn",".btn-primary .btn-label",".panel-step",".label-hint",".divider span",".edu-select__text"]]
];
try {
  await p.setViewport({width:1440,height:900});
  await p.emulateMediaFeatures([{name:"prefers-reduced-motion",value:"reduce"}]);
  for(const [route,selectors] of groups) {
    await p.goto(origin+route,{waitUntil:"load"});
    await p.evaluate(()=>document.fonts.ready);
    const samples=await p.evaluate(selectors=>{
      const list=[];
      for (const selector of selectors) for(const el of document.querySelectorAll(selector)) {
        const rect=el.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        const {color}=getComputedStyle(el);
        list.push({selector,color,x:Math.floor(rect.x+rect.width/2),y:Math.floor(rect.y+rect.height/2)});
      }
      document.body.style.webkitTextFillColor="transparent";
      return list;
    }, selectors);
    const image=await p.screenshot({fullPage:true,encoding:"base64"});
    const result=await p.evaluate(async (data,samples)=>{
      const img=new Image();
      img.src="data:image/png;base64,"+data;
      await img.decode();
      const c=document.createElement("canvas");
      c.width=img.width; c.height=img.height;
      const ctx=c.getContext("2d",{willReadFrequently:true});
      ctx.drawImage(img,0,0);
      function lum(pixel){
        return [.2126,.7152,.0722].reduce((sum,w,i)=>{
          const s=pixel[i]/255;
          return sum+w*(s<=.04045?s/12.92:Math.pow((s+.055)/1.055,2.4));
        },0);
      }
      const totals=samples.map(({selector,color,x,y})=>{
        const bg=lum(ctx.getImageData(x,y,1,1).data);
        ctx.fillStyle=color;
        ctx.fillRect(x,y,1,1);
        const fg=lum(ctx.getImageData(x,y,1,1).data);
        return {selector,ratio:(Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)};
      });
      return {count:totals.length,min:totals.sort((a,b)=>a.ratio-b.ratio)[0]};
    },image,samples);
    console.log(route,result);
    if(result.min.ratio<4.5) throw Error("low contrast");
    await p.reload({waitUntil:"load"});
    await p.keyboard.press("Tab");
    if (!await p.evaluate(()=>document.activeElement.matches(":focus-visible") &&
      parseFloat(getComputedStyle(document.activeElement).outlineWidth)>=2)) throw Error("keyboard focus");
  }
} finally { await p.close(); }
