const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');

test('mobile keyboard updates height and pan offset, preserves pinch zoom, and restores chrome',()=>{
    const properties=new Map(), classes=new Set(), handlers={};
    const viewport={height:844,offsetTop:0,scale:1,addEventListener:(name,fn)=>handlers[name]=fn};
    let editing=false;
    const document={documentElement:{style:{getPropertyValue:key=>properties.get(key)||'',setProperty:(key,value)=>properties.set(key,value)}},
        body:{classList:{contains:name=>classes.has(name),toggle:(name,on)=>on?classes.add(name):classes.delete(name)}},
        activeElement:{matches:()=>editing},addEventListener:(name,fn)=>handlers[name]=fn,
        getElementById:()=>null,querySelector:()=>null};
    vm.runInNewContext(fs.readFileSync('frontend/js/responsive.js','utf8'),{
        document,window:{visualViewport:viewport,addEventListener:()=>{}},screen:{orientation:{type:'portrait-primary'}},
        innerHeight:844,innerWidth:390,matchMedia:()=>({matches:true}),requestAnimationFrame:()=>1,cancelAnimationFrame:()=>{},setTimeout:fn=>fn()
    });
    assert.equal(properties.get('--app-height'),'844px');
    editing=true; viewport.height=420; handlers.resize();
    assert.equal(properties.get('--app-height'),'420px'); assert.ok(classes.has('keyboard-open'));
    viewport.offsetTop=35; handlers.scroll(); assert.equal(properties.get('--app-offset-top'),'35px');
    viewport.scale=2; viewport.height=200; handlers.resize(); assert.equal(properties.get('--app-height'),'420px');
    viewport.scale=1; viewport.height=844; viewport.offsetTop=0; editing=false; handlers.focusout();
    assert.equal(properties.get('--app-height'),'844px'); assert.ok(!classes.has('keyboard-open'));
});
