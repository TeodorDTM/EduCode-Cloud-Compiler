// Transfer estimates, each response gzipped separately. No production build.
const fs = require("node:fs");
const path = require("node:path");
const {gzipSync} = require("node:zlib");
function sizes(label, paths) {
  const buffers=[...new Set(paths)].map(p=>fs.readFileSync(path.resolve(__dirname,"..",p)));
  const bytes=buffers.reduce((sum,b)=>sum+b.length,0);
  const gzip=buffers.reduce((sum,b)=>sum+gzipSync(b,{level:9}).length,0);
  console.log(label, {bytes,gzip});
}
for(const html of ["index.html","auth.html"]) {
  const src=fs.readFileSync(path.resolve(__dirname,"..",html),"utf8");
  const refs=[...src.matchAll(/(?:src|href)="([^"]+\.(?:css|js))"/g)].map(m=>m[1]);
  sizes(html,[html,...refs,"js/glass-lights.js","js/glass-quality.js"]);
}
sizes("scene",["js/index-scene.js","vendor/three-0.180.0/three.module.min.js","vendor/three-0.180.0/three.core.min.js"]);
sizes("scroll",["js/index-motion.js","vendor/gsap-3.13.0/gsap.min.js","vendor/gsap-3.13.0/ScrollTrigger.min.js"]);
sizes("SVG",["assets/orbit.svg","assets/prism.svg","assets/stars.svg"]);
sizes("WebP",["assets/logo1.webp","assets/pycpp.webp","assets/ubuntulinux.webp"]);
sizes("Latin",["vendor/space-grotesk-5.2.5/space-grotesk-latin-wght-normal.woff2","vendor/jetbrains-mono-5.2.5/jetbrains-mono-latin-wght-normal.woff2"]);
