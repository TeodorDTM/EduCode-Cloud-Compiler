const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = file => readFileSync(path.join(root,file),"utf8");
const before = file => execFileSync("git",["show","82f5a8b:frontend/"+file],{encoding:"utf8",cwd:root});

test("Authentication integration, control attributes and provider buttons stay intact",()=>{
  for(const name of ["script_auth","session","password-policy","contact-policy","auth-contact"]) {
    assert.equal(read("js/"+name+".js"),before("js/"+name+".js"));
  }
  const controls = html => html.replaceAll("\r","").match(/<(?:form|input|button|select)\b[^>]*>|\bid="[^"]+"/g);
  assert.deepEqual(controls(read("auth.html")),controls(before("auth.html")));
  const oauth = html => html.replaceAll("\r","").match(/<button[^>]+data-auth-provider[^]*?<\/button>/g);
  assert.deepEqual(oauth(read("auth.html")),oauth(before("auth.html")));
});
test("Original auth copy, artwork, icons and local references remain",()=>{
  const text = s=>s.replace(/<!--[\s\S]*?-->/g,"").replace(/<[^>]*>/g,"").replace(/&nbsp;|\s/g,"");
  for(const file of ["index.html","auth.html"]) {
    const source=before(file), now=read(file);
    const copy=text(now);
    for(const node of source.replace(/<!--[\s\S]*?-->/g,"").split(/<[^>]*>/)) {
      if(file==='auth.html' && text(node)) assert.ok(copy.includes(text(node)),node);
    }
    for(const [fragment] of source.matchAll(/(?:href|src)="assets\/[^"]+"|content="[^"]+"|<svg[^>]*>[^]*?<\/svg>/g)) {
      if(file==="index.html" && fragment.startsWith("content=")) continue;
      assert.ok(now.replaceAll("\r","").includes(fragment.replaceAll("\r","")),fragment.slice(0,40));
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
