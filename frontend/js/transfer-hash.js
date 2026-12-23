/* Incremental SHA-256 for transfer checksums. SubtleCrypto.digest needs
 * a contiguous input. Keep only one partial block and the message schedule.
 * The file policy limits inputs to 16 MiB (bit length fits in 32 bits). */
(function(root){
    'use strict';
    const k=new Uint32Array([
        0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
        0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
        0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
        0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
        0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
        0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
        0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
        0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
    ]);
    const rotate=(v,n)=>(v>>>n)|(v<<(32-n));
    class SHA256 {
        constructor(){
            this.state=new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,
                0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
            this.words=new Uint32Array(64);
            this.block=new Uint8Array(64);
            this.size=0;
        }
        compress(view,offset){
            const w=this.words;
            for(let i=0;i<16;i++)w[i]=view.getUint32(offset+i*4);
            for(let i=16;i<64;i++){
                const x=w[i-15],y=w[i-2];
                w[i]=w[i-16]+(rotate(x,7)^rotate(x,18)^(x>>>3))+w[i-7]+(rotate(y,17)^rotate(y,19)^(y>>>10));
            }
            const s=this.state;
            let a=s[0],b=s[1],c=s[2],d=s[3],e=s[4],f=s[5],g=s[6],h=s[7];
            for(let i=0;i<64;i++){
                const t=h+(rotate(e,6)^rotate(e,11)^rotate(e,25))+((e&f)^(~e&g))+k[i]+w[i];
                const u=(rotate(a,2)^rotate(a,13)^rotate(a,22))+((a&b)^(a&c)^(b&c));
                h=g;g=f;f=e;e=(d+t)|0;d=c;c=b;b=a;a=(t+u)|0;
            }
            s[0]+=a;s[1]+=b;s[2]+=c;s[3]+=d;s[4]+=e;s[5]+=f;s[6]+=g;s[7]+=h;
        }
        update(bytes){
            const used=this.size%64;
            this.size+=bytes.length;
            if(this.size>16*1024**2)throw Error('Fișier prea mare.');
            let i=0;
            if(used){
                i=Math.min(64-used,bytes.length);
                this.block.set(bytes.subarray(0,i),used);
                if(used+i<64)return this;
                this.compress(new DataView(this.block.buffer),0);
            }
            const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
            for(;i+64<=bytes.length;i+=64)this.compress(view,i);
            this.block.set(bytes.subarray(i));
            return this;
        }
        hex(){
            const used=this.size%64,view=new DataView(this.block.buffer);
            this.block.fill(0,used);
            this.block[used]=128;
            if(used>=56){this.compress(view,0);this.block.fill(0);}
            view.setUint32(60,this.size*8);
            this.compress(view,0);
            return Array.from(this.state,n=>n.toString(16).padStart(8,'0')).join('');
        }
    }
    if(typeof module!=='undefined')module.exports=SHA256;
    else root.TransferHash=SHA256;
})(globalThis);
