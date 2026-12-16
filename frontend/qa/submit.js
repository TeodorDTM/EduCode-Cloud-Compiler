// Only use with the local in-memory fixture in serve.cjs.
const p = await browser.newPage();
const origin = "http://127.0.0.1:3167";
const check = (v, label) => { if (!v) throw Error(label); };
const email = "test-"+crypto.randomUUID()+"@example.invalid";
const password = crypto.randomUUID()+"Aa9!";
const submissions = [];
const consoleErrors = [];
p.on("pageerror", e=>consoleErrors.push(e.message));
p.on("console", msg=>{ if (["error","warn","warning"].includes(msg.type())) consoleErrors.push(msg.text()); });
await p.setRequestInterception(true);
p.on("request", r => {
  // Stop at the redirect. Don't start Workspace, fetch other pages or contact providers.
  if (r.url()===origin+"/home") return r.respond({contentType:"text/html",body:"<link rel=icon href=/assets/logo1.webp><title>QA</title>"});
  if (r.method()==="POST") {
    const headers=r.headers();
    submissions.push({
      path:new URL(r.url()).pathname,
      csrf:headers["x-educode-request"]==="1" && headers.origin===origin && headers["content-type"]==="application/json",
      fields:Object.keys(JSON.parse(r.postData())).sort().join(",")
    });
  }
  return r.continue();
});
const submit = async (id,path) => {
  const result = p.waitForResponse(r=>r.url()===origin+path);
  await p.click("#"+id);
  await p.waitForSelector("#"+id+"[disabled][aria-busy=true]",{timeout:2000});
  check((await result).status()===200,path);
};
try {
  await p.setViewport({width:390,height:844});
  await p.goto(origin+"/auth?action=register",{waitUntil:"load"});
  const providers = () => p.$$eval(".active [data-auth-provider]", els=>els.map(e=>e.dataset.authProvider).join(","));
  check(await providers()==="google,github","register providers");
  await p.click("#btn-register-continue");
  await p.waitForSelector("#reg-fname[aria-invalid=true]");
  check(await p.$eval("#reg-fname-validation", el=>el.offsetHeight>0),"inline validation");
  for (const [field,value] of Object.entries({fname:"Test",lname:"Example",email,school:"QA"})) {
    await p.fill("#reg-"+field,value);
  }
  await p.click("#btn-register-continue");
  await p.waitForSelector("#screen-register-2.active");
  await p.fill("#reg-password",password);
  await p.fill("#reg-password-confirm",password+"x");
  await p.click("#btn-register");
  await p.waitForSelector("#reg2-error.is-visible",{visible:true});
  check(submissions.length===0,"invalid request sent");
  await p.fill("#reg-password-confirm",password);
  await submit("btn-register","/api/register");
  await p.waitForSelector("#screen-verify.active");
  check(await p.$eval("#verify-email-display",el=>el.textContent)===email,"verification");
  await p.goto(origin+"/auth?action=login",{waitUntil:"load"});
  check(await providers()==="google,github","login providers");
  await p.waitForFunction(()=>document.documentElement.dataset.tier!=="C");
  await p.mouse.move(90,160);
  const x = await p.evaluate(()=>document.querySelector(".lights").style.getPropertyValue("--mx"));
  await p.mouse.move(320,210);
  await p.waitForFunction(old=>document.querySelector(".lights").style.getPropertyValue("--mx")!==old,{},x);
  await p.fill("#login-email",email);
  const color=()=>p.evaluate(()=>getComputedStyle(document.body).getPropertyValue("--light"));
  const emailLight=await color();
  await p.fill("#login-password",password);
  check(await color()!==emailLight,"focus light");
  await p.click("[data-toggle-password=login-password]");
  check(await p.$eval("#login-password",e=>e.type)==="text","show password");
  await p.click("[data-toggle-password=login-password]");
  await submit("btn-login","/api/login");
  await p.waitForFunction(()=>location.pathname==="/home");
  check(submissions.length===2 && submissions.every(s=>s.csrf),"CSRF header");
  check(submissions[0].fields==="email,nume,parola,prenume,scoala,telefon" && submissions[1].fields==="email,parola","payload");
  check(!consoleErrors.length,JSON.stringify(consoleErrors));
  console.log("Auth passed",submissions);
} finally {
  await p.evaluate(()=>localStorage.removeItem("educode_session"));
  await p.deleteCookie(...await p.cookies());
  await p.close();
}
