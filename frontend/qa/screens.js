// dev-browser script. Run from the checkout root against serve.cjs.
const p = await browser.newPage();
const url = "http://127.0.0.1:3167";
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = (v, label) => { if (!v) throw Error(label); };
const issues = [];
p.on("console", msg => {
  if (["warn","warning","error"].includes(msg.type())) issues.push(msg.text());
});
p.on("pageerror", e => issues.push(e.message));
p.on("request", r => {
  if (!r.url().startsWith(url) && r.url().startsWith("http")) issues.push(new URL(r.url()).origin);
});
try {
  for (const [width,height] of [[1440,900],[1024,768],[390,844]]) {
    await p.setViewport({width,height});
    for (const name of ["index","login","register"]) {
      await p.goto(url+(name==="index" ? "/" : "/auth?action="+name), {waitUntil:"load"});
      await p.evaluate(()=>document.fonts.ready);
      await wait(850);
      const metrics = await p.evaluate(()=>({
        width:document.documentElement.scrollWidth,
        height:document.documentElement.scrollHeight,
        tier:document.documentElement.dataset.tier,
        heavy:performance.getEntriesByType("resource").some(r=>/index-scene|three-|gsap/.test(r.name)),
        broken:[...document.images].filter(el=>el.complete && !el.naturalWidth).length
      }));
      console.log(width,name,metrics);
      check(metrics.width<=width && !metrics.broken, "overflow or missing asset");
      if (name!=="index") check(!metrics.heavy,"unexpected 3D or animation library");
      for (const stop of name==="index" ? [0,25,50,75,100] : [0]) {
        await p.evaluate(stop=>scrollTo(0,(document.documentElement.scrollHeight-innerHeight)*stop/100),stop);
        await wait(380);
        const file=name+"-"+width+(stop?"-"+stop:"");
        await p.screenshot({path:"frontend/qa/"+file+".webp",quality:94});
      }
    }
  }
  check(!issues.length, JSON.stringify(issues));
  console.log("Layouts, resources and console passed");
} finally {
  await p.close();
}
