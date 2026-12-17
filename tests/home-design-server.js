// Isolated preview: synthetic projects only; no real database, containers or accounts.
const express = require('express'), fs = require('node:fs'), path = require('node:path');
const app = express(); app.use(express.json());
const projects = [
    {id:1,title:'pathfinding_visualizer',lang:'python',created_at:'2026-09-15 09:00:00'},
    {id:2,title:'sorting_algorithms',lang:'cpp',created_at:'2026-09-14 10:00:00'},
    {id:3,title:'memory_allocator',lang:'c',created_at:'2026-09-12 12:00:00'},
    {id:4,title:'weather_dashboard',lang:'python',created_at:'2026-09-10 12:00:00'},
    {id:5,title:'graph_traversal',lang:'cpp',created_at:'2026-09-09 12:00:00'},
    {id:6,title:'my_first_program',lang:'python',created_at:'2026-09-08 12:00:00'}
];
const code = {
    python:'from collections import deque\n\nclass Pathfinder:\n    def __init__(self, grid):\n        self.grid = grid\n        self.visited = set()\n\n    def find_path(self, start, goal):\n        queue = deque([start])\n        while queue:\n            node = queue.popleft()\n            if node == goal:\n                return self.reconstruct(node)',
    cpp:'#include <iostream>\n#include <vector>\nusing namespace std;\n\nvoid merge_sort(vector<int>& values) {\n    if (values.size() <= 1) return;\n    int middle = values.size() / 2;\n    vector<int> left, right;\n    for (int i = 0; i < middle; i++) {\n        left.push_back(values[i]);\n    }\n    merge_sort(left);\n    merge_sort(right);\n}',
    c:'#include <stdio.h>\n#include <stdlib.h>\n\nstruct block {\n    size_t size;\n    struct block *next;\n};\n\nvoid *allocate(size_t bytes) {\n    struct block *current = head;\n    while (current != NULL) {\n        if (current->size >= bytes) {\n            return current + 1;\n        }'
};
app.get('/api/projects/999997',(req,res)=>res.json({success:true,projects}));
app.get('/api/projects/:id/preview',(req,res)=>{
    const project=projects.find(p=>p.id===Number(req.params.id));
    if (!project) return res.status(404).json({success:false});
    if (project.id===5) return res.status(422).json({success:false});
    res.json({success:true,content:project.id===6?'':(project.id===4?'# <img src=x onerror="alert(1)">\n':'')+code[project.lang],fileName:'main.'+({python:'py',cpp:'cpp',c:'c'}[project.lang])});
});
app.post('/api/projects',(req,res)=>res.json({success:true}));
const folders={'/':['home','tmp','etc'], '/home':['student'], '/home/student':['workspace','cloud'], '/tmp':[], '/etc':[], '/home/student/workspace':['Coursework'], '/home/student/workspace/Coursework':['Week 1'], '/home/student/workspace/Coursework/Week 1':[], '/home/student/cloud':['Experiments'], '/home/student/cloud/Experiments':[]};
app.get('/api/projects/destinations',(req,res)=>{
 const location=req.query.path || '/home/student/workspace';
 if (!Object.hasOwn(folders,location)) return res.status(404).json({success:false,error:'Folder unavailable.'});
 res.json({success:true,path:location,writable:!['/','/home','/etc'].includes(location),directories:folders[location].map(name=>({name}))});
});
app.post('/api/projects/destinations/folders',(req,res)=>{
 const {path:parent,name}=req.body, next=parent.replace(/\/$/,'')+'/'+name;
 if(Object.hasOwn(folders,next)) return res.status(409).json({success:false,error:'A file or folder with this name already exists.'});
 if(!Object.hasOwn(folders,parent)||['/','/home','/etc'].includes(parent)) return res.status(400).json({success:false,error:'Permission denied.'});
 folders[parent].push(name); folders[next]=[]; res.json({success:true,path:next});
});
app.delete('/api/projects/:id',(req,res)=>res.json({success:true}));
app.get('/home.html',(req,res)=>{
    const file=fs.readFileSync(path.join(__dirname,'../frontend/home.html'),'utf8');
    const seed=`<script>localStorage.setItem('educode_session',JSON.stringify({userId:999997,token:'fixture-only',name:'Alex',prenume:'Student'}));window.homeFixture={active:0,max:0,calls:{}};const nativeFetch=window.fetch.bind(window);window.fetch=async(...args)=>{const url=String(args[0]);if(!url.endsWith('/preview'))return nativeFetch(...args);const m=window.homeFixture;m.active++;m.max=Math.max(m.max,m.active);m.calls[url]=(m.calls[url]||0)+1;try{await new Promise(r=>setTimeout(r,60));return await nativeFetch(...args);}finally{m.active--;}};</script>`;
    res.type('html').send(file.replace('</head>',seed+'</head>'));
});
app.get('/workspace.html',(req,res)=>res.type('html').send('<!doctype html><title>Workspace route check</title><p>Project destination opened.</p>'));
require('./browser-fixtures.cjs')(app);
app.use(express.static(path.join(__dirname,'../frontend')));
app.listen(3116,'127.0.0.1',()=>console.log('Home design preview: http://127.0.0.1:3116/home.html'));
