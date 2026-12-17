// Isolated UI regression fixture. This port uses fake files/sockets, never the real database.
const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const app = express();
const injection = `<script>
localStorage.setItem('educode_session', JSON.stringify({userId:999999,token:'test-only',name:'Test'}));
const fixtureFetch = window.fetch.bind(window);
window.fetch = async (url, options) => {
  const files = JSON.parse(sessionStorage.getItem('test-files') || '{}');
  const body = options?.body ? JSON.parse(options.body) : {};
  let data;
  if (url === '/api/fs/content') {
    const name = body.filePath?.split('/').pop();
    if (name === 'sample.docx' || name === 'sample.pdf') return fixtureFetch('/tests/preview-' + name);
  }
  if (url === '/api/fs/read' || url === '/api/fs/inspect') data = files[body.filePath] === undefined ? {success:false,error:'Missing file'} : {success:true,content:files[body.filePath]};
  else if (url === '/api/fs/write') { files[body.filePath] = body.content; sessionStorage.setItem('test-files',JSON.stringify(files)); data = {success:true}; }
  else if (String(url).startsWith('/api/projects')) data = {success:true,projects:[{title:'A',lang:'python'},{title:'B',lang:'cpp'},{title:'Custom',lang:'python',path:'/tmp/Custom'}]};
  else return {ok:false,json:async()=>({success:false,error:'Not in test fixture'})};
  return {ok:data.success,json:async()=>data};
};
</script>`;
const socketStub = `<script>
window.fixtureSockets=[];
window.io = (options={}) => {
 const handlers={},socket={connected:false,requests:[],packets:[],seq:0,on(n,f){handlers[n]=f;},
 emit(n,data){this.requests.push({name:n,data});if(n==='start-terminal-session'){
  if(!data.token){handlers['terminal-output']?.('[EduCode] jwt must be provided');return;}
  this.path=data.projectPath;handlers['terminal-resume']?.({fresh:!this.seq,gap:false});
  if(!this.seq)this.push('student:'+data.projectPath+'$ ');
 } else if(n==='terminal-input')this.push(data);},
 push(data){const packet={seq:++this.seq,data};this.packets.push(packet);handlers['terminal-data']?.(packet);},
 disconnect(){this.connected=false;handlers.disconnect?.();}, connect(){this.connected=true;handlers.connect?.();}};
 window.fixtureSockets.push(socket);if(options.autoConnect!==false)queueMicrotask(()=>socket.connect());return socket;
};</script>`;
for (const name of ['workspace','terminal']) app.get('/'+name+'.html', (req,res) => {
    let html = fs.readFileSync(path.join(__dirname,'../frontend',name+'.html'),'utf8');
    html = html.replace('</head>',injection+'</head>');
    html = html.replace('<script src="js/session.js">',socketStub+'<script src="js/session.js">');
    html = html.replace('</body>', `<script>${name === 'workspace' ? "Object.defineProperty(window,'workspace',{get:()=>workspace});" : "Object.defineProperty(window,'tabs',{get:()=>tabs}); Object.defineProperty(window,'BUFFER_KEY',{get:()=>BUFFER_KEY});"}</script></body>`);
    res.type('html').send(html);
});
require('./browser-fixtures.cjs')(app);
app.use(express.static(path.join(__dirname,'../frontend')));
app.listen(3107,'127.0.0.1',()=>console.log('UI regression fixture: http://127.0.0.1:3107/tests/browser.html'));
