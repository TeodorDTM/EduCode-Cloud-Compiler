'use strict';
// Local UI fixture. No student files, app service, CDN or real sessions.
const fs=require('node:fs');
const app=require('express')();
const scripts=['build-diagnostics','live','script_workspace','workspace-panels','workspace-terminals'];
const html=fs.readFileSync('frontend/workspace.html','utf8')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'')
    .replace(/<link[^>]*https:[^>]*>/g,'')
    .replace('</body>',scripts.map(s=>'<script src="/js/'+s+'.js"></script>').join('')+'</body>');
app.get('/',(req,res)=>res.set('X-EduCode-Fixture','live').type('html').send(html));
for(const file of [...scripts.map(s=>'js/'+s+'.js'),'css/live.css','css/style_workspace.css','css/style_global.css','css/responsive.css'])
    app.get('/'+file,(req,res)=>res.sendFile(file,{root:'frontend'}));
const server=app.listen(3171,'127.0.0.1',()=>console.log('http://127.0.0.1:3171'));
function stop(){server.close();server.closeAllConnections();process.stdin.pause();}
setTimeout(stop,300000).unref();
if(process.stdin.isTTY)process.stdin.once('data',stop);
