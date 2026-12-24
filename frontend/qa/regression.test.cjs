const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = file => readFileSync(path.join(root,file),"utf8");
// Original script hashes and matched HTML fragments from 82f5a8b, also in shallow clones.
const before = require("../../tests/fixtures/frontend-82f5a8b.json");
// Task 16 deliberately changes the login and logout contract. Continue to pin both scripts.
const scripts = {...before.scripts,...require("../../tests/fixtures/frontend-1617.json")};

test("Authentication integration, control attributes and provider buttons stay intact",()=>{
  for(const name of ["script_auth","session","password-policy","contact-policy","auth-contact"]) {
    assert.equal(createHash("sha256").update(read("js/"+name+".js")).digest("hex"),scripts[name],name);
  }
  const controls = html => html.replaceAll("\r","").match(/<(?:form|input|button|select)\b[^>]*>|\bid="[^"]+"/g);
  assert.deepEqual(controls(read("auth.html")),before.controls);
  const oauth = html => html.replaceAll("\r","").match(/<button[^>]+data-auth-provider[^]*?<\/button>/g);
  assert.deepEqual(oauth(read("auth.html")),before.oauth);
});
test("Original auth copy, artwork, icons and local references remain",()=>{
  const text = s=>s.replace(/<!--[\s\S]*?-->/g,"").replace(/<[^>]*>/g,"").replace(/&nbsp;|\s/g,"");
  for(const file of ["index.html","auth.html"]) {
    const now=read(file);
    if(file==="auth.html") {
      const copy=text(now);
      for(const node of before.text) assert.ok(copy.includes(node),node);
    }
    for(const fragment of before.fragments[file]) {
      assert.ok(now.replaceAll("\r","").includes(fragment),fragment.slice(0,40));
    }
    assert.doesNotMatch(now,/(?:src|href)="https?:/);
  }
});

test("Romanian copy distinguishes available features and planned demos",()=>{
  const html=read("index.html");
  assert.match(html, /lang="ro"/);
  for (const word of ["Explorer","Workspace","Run","Build","Terminal","Demo","suma.py","main.cpp","Assembly","Kali Linux","synq","compilator C/C++","interpretor Python","terminal Linux","CTF","cloud"]) {
    assert.ok(html.includes(word),word);
  }
  for(const name of ["intro","features","cloud","environment","built","run","sync","begin"]) assert.ok(html.includes('id="'+name+'"'));
  for(const action of ["login","register"]) assert.ok(html.includes('href="auth?action='+action+'"'));
  const section=id=>html.split('<section id="'+id+'"')[1].split('</section>')[0];
  for (const id of ["run","sync"]) assert.match(section(id),/În pregătire/);
  assert.match(section("intro"),/assets\/pycpp\.png/);
  assert.match(section("environment"),/assets\/ubuntulinux\.png/);
  assert.doesNotMatch(section("environment"),/python|\.py\b/i);
  assert.match(section("sync"),/assets\/keyboard\.svg/);
  const words = s => s.replace(/<[^>]*>/g,"").replace(/\s+/g," ");
  for (const [id,label] of Object.entries({
    intro:"Compilator în browser",cloud:"Proiectele tale în cloud",
    built:"Compilează fără limitări",sync:"Sincronizare automată",begin:"Ești pregătit?"
  })) assert.ok(words(section(id)).includes(label), label);
  assert.match(words(section("sync")),/copie de siguranță în cloud/);
  assert.match(words(section("run")),/pachetele de securitate cibernetică/);
  assert.doesNotMatch(words(section("run")),/CTF\{|adună|exercițiu rapid|17\s*\+\s*25/i);
  assert.match(words(section("built")),/uneltele instalate, inclusiv în Assembly/);
  assert.doesNotMatch(section("intro"),/code-chip/);
  assert.doesNotMatch(html,/100% private|∞|<2s|under (?:2|two) seconds|Classroom|desktop sync/i);
});
