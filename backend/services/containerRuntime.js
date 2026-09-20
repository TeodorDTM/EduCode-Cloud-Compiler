'use strict';
function ownerId(value){if(!/^[1-9]\d*$/.test(String(value)))throw Error('Invalid sandbox owner.');return String(value);}
const homeVolume=id=>'educode-home-'+ownerId(id);
const networkName=id=>'educode-user-'+ownerId(id);
async function ensureNetwork(docker,id){
    const name=networkName(id);let info;
    try{info=await docker.getNetwork(name).inspect();}catch(e){if(e.statusCode!==404)throw e;}
    if(!info){await docker.createNetwork({Name:name,Driver:'bridge',Internal:false,Labels:{'educode.owner':ownerId(id)},Options:{'com.docker.network.bridge.enable_icc':'false'}});info=await docker.getNetwork(name).inspect();}
    if(info.Driver!=='bridge'||info.Internal||info.Labels?.['educode.owner']!==ownerId(id)||info.Options?.['com.docker.network.bridge.enable_icc']!=='false')throw Error('Unexpected sandbox network policy.');
    return name;
}
async function validateVolume(docker,id){
    const v=await docker.getVolume(homeVolume(id)).inspect();
    if(v.Driver!=='local'||Object.keys(v.Options||{}).length||v.Labels?.['educode.owner']!==ownerId(id))throw Error('Invalid home volume.');
}
function runtimeOptions(id,image,{volume=true}={}){
    return {Image:image,name:'eccc-user-'+ownerId(id),User:'student',Cmd:['/bin/sh'],Tty:true,OpenStdin:true,StdinOnce:false,
        Env:['PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin','TERM=xterm-256color'],
        Labels:{'educode.owner':ownerId(id),'educode.runtime':'sudo-v1',...(volume?{'educode.managed-home':'1'}:{})},
        HostConfig:{NetworkMode:networkName(id),Memory:512*1024*1024,MemorySwap:512*1024*1024,CpuQuota:50000,PidsLimit:256,
            Ulimits:[{Name:'nofile',Soft:1024,Hard:1024}],
            ...(volume?{Mounts:[{Type:'volume',Source:homeVolume(id),Target:'/home/student'}]}:{})}};
}
module.exports={homeVolume,networkName,ensureNetwork,validateVolume,runtimeOptions};
