const {runtime} = require('./containerRuntime');
const {validateFilePath}=require('./workspaceFiles');
const {validateProjectDirectory}=require('./projectDirectories');
const SCRIPT=String.raw`
import os,sys,json,stat,shutil,ctypes
r=json.loads(sys.stdin.buffer.readline())
D=os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW
fds=[]
def directory(path):
    fd=os.open('/',D);fds.append(fd)
    for part in path.strip('/').split('/'):
        if not part: continue
        fd=os.open(part,D,dir_fd=fd);fds.append(fd)
    return fd
def parent(path):
    base,name=os.path.split(path)
    if not name or name in ('.','..'): raise ValueError('Invalid name')
    return directory(base),name
def regular(fd,name,flags,mode=0o600):
    target=os.open(name,flags|os.O_NOFOLLOW|os.O_NONBLOCK,mode,dir_fd=fd)
    if not stat.S_ISREG(os.fstat(target).st_mode):
        os.close(target);raise ValueError('Only regular files are supported')
    return target
def remove(fd,name):
    entry=os.stat(name,dir_fd=fd,follow_symlinks=False)
    if stat.S_ISDIR(entry.st_mode):
        child=os.open(name,D,dir_fd=fd)
        try:
            for item in os.listdir(child): remove(child,item)
        finally: os.close(child)
        os.rmdir(name,dir_fd=fd)
    else: os.unlink(name,dir_fd=fd)
def copy(src,name,dst,new,depth=0):
    if depth>64: raise ValueError('Folder nesting limit exceeded')
    entry=os.stat(name,dir_fd=src,follow_symlinks=False)
    if stat.S_ISDIR(entry.st_mode):
        a=os.open(name,D,dir_fd=src);b=None
        try:
            os.mkdir(new,0o700,dir_fd=dst);b=os.open(new,D,dir_fd=dst)
            for item in os.listdir(a):copy(a,item,b,item,depth+1)
        finally:
            os.close(a)
            if b is not None:os.close(b)
    elif stat.S_ISREG(entry.st_mode):
        a=regular(src,name,os.O_RDONLY);b=None
        try:
            b=regular(dst,new,os.O_WRONLY|os.O_CREAT|os.O_EXCL)
            with os.fdopen(a,'rb',closefd=False) as source,os.fdopen(b,'wb',closefd=False) as target:shutil.copyfileobj(source,target,65536)
        finally:
            os.close(a)
            if b is not None:os.close(b)
    else:raise ValueError('Symlinks and special files cannot be copied')
try:
    op=r['operation'];p=r['path'];result=True
    if op=='list':
        fd=directory(p);result=[]
        for name in os.listdir(fd):
            info=os.stat(name,dir_fd=fd,follow_symlinks=False)
            if stat.S_ISDIR(info.st_mode) or stat.S_ISREG(info.st_mode):result.append(dict(name=name,isDir=stat.S_ISDIR(info.st_mode),size=info.st_size,mtime=int(info.st_mtime)))
        result.sort(key=lambda v:(not v['isDir'],v['name'].lower()))
    else:
        fd,name=parent(p)
        if op=='mkdir':os.mkdir(name,0o700,dir_fd=fd)
        elif op=='create':
            with os.fdopen(regular(fd,name,os.O_WRONLY|os.O_CREAT|os.O_EXCL),'wb') as f:f.write(r['content'].encode('utf8'))
        elif op=='upload':
            # Opening and type validation precede truncation; no root tar extraction.
            with os.fdopen(regular(fd,name,os.O_WRONLY|os.O_CREAT),'wb') as f:
                f.truncate(0);left=r['size']
                while left:
                    data=sys.stdin.buffer.read(min(65536,left))
                    if not data:raise ValueError('Incomplete upload')
                    f.write(data);left-=len(data)
        elif op=='delete':remove(fd,name)
        elif op in ('rename','copy'):
            dest,new=parent(r['destination'])
            if op=='copy':copy(fd,name,dest,new)
            else:
                libc=ctypes.CDLL(None,use_errno=True)
                if libc.renameat2(fd,os.fsencode(name),dest,os.fsencode(new),1)!=0:raise OSError(ctypes.get_errno(),'Cannot move file (destination must not exist)')
        else:raise ValueError('Unknown operation')
    print(json.dumps(dict(success=True,result=result)))
except Exception as error:
    print(json.dumps(dict(success=False,error=str(error))));sys.exit(1)
finally:
    for fd in reversed(fds):os.close(fd)
`;
async function manage(userId,operation,path,options={}){
 path=validateProjectDirectory(path);
 if(!['list','mkdir'].includes(operation)&&['/','/home','/home/student','/home/student/workspace','/home/student/cloud','/tmp'].includes(path))throw Error('Protected directory');
 if(options.destination){options.destination=validateFilePath(options.destination);if(options.destination===path||options.destination.startsWith(path+'/'))throw Error('Cannot copy or move a folder into itself');}
 const bytes=options.bytes;delete options.bytes;
 const {stream}=await runtime.run(userId,{Cmd:['timeout','60','python3','-c',SCRIPT],User:'student',AttachStdin:true,AttachStdout:true,AttachStderr:true,Tty:false},{stdin:true,hijack:true});
 const result=new Promise((resolve,reject)=>{
  const out=[],err=[];runtime.demux(stream,{write:d=>out.push(Buffer.from(d))},{write:d=>err.push(Buffer.from(d))});
  stream.on('error',reject);stream.on('end',()=>{stream.destroy();try{const data=JSON.parse(Buffer.concat(out).toString());if(!data.success)throw Error(data.error);resolve(data.result);}catch(e){reject(e);}});
 });
 const write=data=>new Promise((resolve,reject)=>stream.write(data,error=>error?reject(error):resolve()));
 try{await write(JSON.stringify({operation,path,...options})+'\n');if(bytes)for(let offset=0;offset<bytes.length;offset+=65536)await write(bytes.subarray(offset,offset+65536));}catch(error){stream.destroy();await result.catch(()=>{});throw error;}
 return result;
}
module.exports={manage};
