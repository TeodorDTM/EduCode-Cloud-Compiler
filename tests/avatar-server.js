// Isolated browser fixture: profile edits affect only this temporary in-memory user.
const express = require('express');
const fs = require('fs');
const path = require('path');
const app = express(); app.use(express.json());
let user = {id:999998,nume:'Test',prenume:'Avatar',email:'avatar@example.test',telefon:'',scoala:'Test',created_at:'2026-01-01'};
app.get('/api/profile/:id', (req,res) => res.json({success:true,user}));
app.put('/api/profile/:id', (req,res) => { user = {...user,...req.body}; res.json({success:true}); });
app.get('/api/projects/:id', (req,res) => res.json({success:true,projects:[]}));
app.get('/api/settings/:id', (req,res) => res.json({success:true,settings:{}}));
app.get('/api/fs/list', (req,res) => res.json({success:true,files:[]}));
const session = `<script>if (!localStorage.getItem('educode_session')) localStorage.setItem('educode_session',JSON.stringify({userId:999998,token:'fixture',name:'Test',prenume:'Avatar'}));</script>`;
const socket = `<script>window.io=()=>({connected:true,on(){},emit(){},disconnect(){},connect(){}});</script>`;
for (const name of ['home','workspace','settings','terminal','explorer','profile']) {
    app.get('/'+name+'.html',(req,res) => {
        let html = fs.readFileSync(path.join(__dirname,'../frontend',name+'.html'),'utf8');
        const errors = `<script>window.addEventListener('error',e=>{const p=document.createElement('pre');p.id='test-runtime-error';p.textContent=e.message+' '+e.filename+':'+e.lineno+' '+(e.error?.stack||'');(document.body||document.documentElement).appendChild(p);});</script>`;
        html = html.replace('</head>',session+errors+'</head>').replace('<script src="js/session.js">',socket+'<script src="js/session.js">');
        res.type('html').send(html);
    });
}
require('./browser-fixtures.cjs')(app);
app.use(express.static(path.join(__dirname,'../frontend')));
app.listen(3112,'127.0.0.1',()=>console.log('Avatar tests: http://127.0.0.1:3112/tests/avatar-browser.html'));
