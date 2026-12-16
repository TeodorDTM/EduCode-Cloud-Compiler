import * as T from "../vendor/three-0.180.0/three.module.min.js";

// A tiny equirectangular studio. The vertical strips reflect at the rounded corners.
function studio() {
  const panel = document.createElement("canvas");
  panel.width = 256;
  panel.height = 64;
  const ctx = panel.getContext("2d");
  const ramp = ctx.createLinearGradient(0, 0, 256, 0);
  ["#355bd6","#7efbff","#0b1451","#528fff","#16144e","#c785ff","#e04dff","#355bd6"]
    .forEach((color, i) => ramp.addColorStop(i / 7, color));
  ctx.fillStyle = ramp;
  ctx.fillRect(0,0,256,64);
  ctx.fillStyle = "#ecffff";
  for (const x of [6, 27, 55, 81, 115, 119, 131, 175, 188, 206, 232]) ctx.fillRect(x, 6, 2, 52);
  const texture = new T.CanvasTexture(panel);
  // Symmetric vertically. Keep UNPACK_FLIP_Y off for renderer reinitialization.
  texture.flipY = false;
  texture.wrapS = T.RepeatWrapping;
  return texture;
}

const vertex = `
  varying vec3 local, n, p;
  void main(){
    local = position;
    n = normalize(normalMatrix * normal);
    p = (modelMatrix * vec4(position,1.)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(p,1.);
  }`;

// Linear distances in slab space keep the etched rings and status lights
// attached to the rotating mesh. Only A traces rays to the internal light grid.
const glass = `
  uniform sampler2D studioMap;
  uniform vec2 pointer;
  uniform float t, level;
  varying vec3 local, n, p;
  float edge(vec2 uv) {
    vec2 d = abs(uv) - 1.36;
    return .34 - length(max(d,0.)) - min(max(d.x,d.y),0.);
  }
  float line(float d, float width) {
    return 1. - smoothstep(width,width + .012,abs(d));
  }
  float segment(vec2 q, vec2 a, vec2 b){
    vec2 v = b-a;
    return length(q-a-v*clamp(dot(q-a,v)/dot(v,v),0.,1.));
  }
  vec3 environment(vec3 ray) {
    vec2 uv=vec2(atan(ray.x,ray.z)*.159155+.5, .5+asin(clamp(ray.y,-1.,1.))*.31831);
    return texture2D(studioMap, uv + pointer*.026 + vec2(t*.007,0.)).rgb;
  }
  void main() {
    float x = p.x*.215+.5;
    float z = local.z;
    vec3 N = normalize(n);
    vec3 eye = vec3(0.,0.,1.);
    float fresnel = pow(1.-abs(N.z), 3.);
    vec3 env = environment(reflect(-eye,N));
    vec3 tint = mix(vec3(.02,.81,1.),vec3(.27,.29,1.),smoothstep(.0,.54,x));
    tint = mix(tint,vec3(1.,.32,.93),smoothstep(.45,1.,x));
    float d = edge(local.xy);
    float face = step(.404,z);
    float sweep = sin(6.*(x-.1*pointer.x) + 1.3*t + .4*level);
    float flare = pow(max(0.,sweep),12.);
    vec3 color = vec3(.08,.084,.26) + tint * (.11 + .017*level + .095*flare);
    color += env * (.11 + fresnel*.38);
    if(face>.5){
      color += tint * (.46*exp(-d*4.) + .085*cos(6.*x+z));
      color += vec3(.55,.75,1.)*(line(d-.075,.002)*.47 + line(d-.21,.001)*.32);
      float streak = smoothstep(.49,.5,x+.12*p.z)*(1.-smoothstep(.5,.69,x+.12*p.z));
      color += vec3(.06,.08,.105)*streak;
    } else {
      float band = abs(z-.19);
      color += env * (.29 + .19*cos(18.*z)) + tint * (.17 + .13*cos(26.*z));
      color += tint * .42*exp(-abs(p.x)*9.);
      color += vec3(.4,.69,.97)*line(band-.135,.002)*.5;
      float led = step(.54,fract(local.y*10.))*step(.46,local.y)*step(local.y,1.19)*step(local.x,-1.62);
      color += led * line(z-.17,.04) * vec3(.6,1.,1.);
    }
    #ifdef TRANSMISSION
      vec3 ray = refract(-eye,N,.68);
      vec3 ray2 = refract(-eye,N,.65);
      vec2 hit = local.xy + .45*ray.xy / max(.3,-ray.z);
      float inner = edge(hit);
      vec3 transmitted = vec3(environment(ray2).r,environment(ray).gb);
      color += (.45*line(inner,.012)+.23*exp(-abs(inner)*9.))*transmitted;
      color += transmitted * (.06 + .2*fresnel);
      color += vec3(1.)*pow(max(0.,dot(N,normalize(vec3(pointer*.45+vec2(-.42,.66),.51)))),36.);
    #endif
    float lip = max(line(z-.405,.028),line(z+.025,.018));
    if(face > .5 && level < 1.5) color *= 1. - .52*smoothstep(.04,.55,d);
    color = color * color * .63 + color*.12;
    color += lip*(tint*.76+vec3(.38)) + fresnel*.4;
    if(level>1.5 && face>.5){
      vec2 q=vec2(local.x-local.y,-local.x-local.y)*vec2(.7071,.36);
      vec2 r=vec2(abs(q.x),abs(q.y));
      float mark=min(segment(r,vec2(.48,.33),vec2(.96,0.)),segment(q,vec2(.21,-.5),vec2(-.21,.5)));
      color += vec3(.28,.59,.9)*exp(-mark*9.);
      color = mix(color, vec3(.96,1.,1.), line(mark,.077));
    }
    gl_FragColor = vec4(color,1.);
  }`;

function slab() {
  const s = new T.Shape();
  const a = 1.36, b = 1.64;
  s.moveTo(-a,-b);
  s.lineTo(a,-b); s.quadraticCurveTo(b,-b,b,-a);
  s.lineTo(b,a); s.quadraticCurveTo(b,b,a,b);
  s.lineTo(-a,b); s.quadraticCurveTo(-b,b,-b,a);
  s.lineTo(-b,-a); s.quadraticCurveTo(-b,-b,-a,-b);
  return new T.ExtrudeGeometry(s, {
    depth: .38, bevelThickness: .06, bevelSize: .06, bevelSegments: 4, curveSegments: 8
  });
}

// Threshold, downsample and blur in two small separable passes. Keep alpha
// outside the object so highlights mix with the CSS backdrop.
function bloom() {
  const base = new T.WebGLRenderTarget(1,1, { samples: 2 });
  const horizontal = new T.WebGLRenderTarget(1,1, { depthBuffer: false });
  const quad = new T.Mesh(new T.PlaneGeometry(2,2), new T.ShaderMaterial({
    uniforms: {
      original: { value: base.texture }, blurMap: { value: horizontal.texture },
      stepUV: { value: new T.Vector2() }, finalPass: { value: false }
    },
    vertexShader: `varying vec2 v; void main(){ v=uv; gl_Position=vec4(position.xy,0.,1.); }`,
    fragmentShader: `
      varying vec2 v;
      uniform sampler2D original, blurMap;
      uniform bool finalPass;
      uniform vec2 stepUV;
      void main(){
        vec3 glow=vec3(0.);
        for(int i=-5;i<=5;i++){
          float x=float(i);
          vec3 sampleColor=texture2D(blurMap,v+x*stepUV).rgb;
          if(!finalPass) sampleColor*=smoothstep(.58,.93,dot(sampleColor,vec3(.25,.55,.2)));
          glow+=sampleColor*exp(-x*x*.08)*.164;
        }
        vec4 c=texture2D(original,v);
        gl_FragColor=finalPass ? vec4(c.rgb+glow*.29,max(c.a,length(glow)*.35)) : vec4(glow,1.);
      }`
  }));
  quad.frustumCulled = false;
  const u = quad.material.uniforms;
  return {
    render(renderer, scene, camera) {
      const { width, height } = renderer.domElement;
      base.setSize(width,height);
      horizontal.setSize(Math.ceil(width/3),Math.ceil(height/3));
      renderer.setRenderTarget(base);
      renderer.render(scene,camera);
      u.finalPass.value = false;
      u.blurMap.value = base.texture;
      u.stepUV.value.set(.005,0);
      renderer.setRenderTarget(horizontal);
      renderer.render(quad,camera);
      u.finalPass.value = true;
      u.blurMap.value = horizontal.texture;
      u.stepUV.value.set(0,.005);
      renderer.setRenderTarget(null);
      renderer.render(quad,camera);
    },
    dispose() {
      base.dispose(); horizontal.dispose(); quad.material.dispose(); quad.geometry.dispose();
    }
  };
}

export function createScene(canvas, context, pointer, tier) {
  const renderer = new T.WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  renderer.debug.onShaderError = () => { throw new Error("Cannot compile prism"); };
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-3.5,3.5,3.5,-3.5,.1,30);
  const shell = slab(), map = studio(), cursor = new T.Vector2();
  const layers = [0,1,2].map(level => {
    const mesh = new T.Mesh(shell, new T.ShaderMaterial({
      vertexShader: vertex, fragmentShader: glass,
      defines: tier === "A" ? { TRANSMISSION: 1 } : {},
      uniforms: { t: {value:0}, pointer: {value:cursor}, studioMap: {value:map}, level: {value:level} }
    }));
    mesh.rotation.order = "YXZ";
    mesh.rotation.x = -Math.PI / 2;
    scene.add(mesh);
    return mesh;
  });
  const points = new T.BufferGeometry();
  const positions = [];
  for (let i=0; i<200; i++) {
    const angle = i*2.39996, radius = 1.7 + Math.random()*1.5;
    positions.push(Math.cos(angle)*radius, (Math.random()-.5)*4, Math.sin(angle)*radius);
  }
  points.setAttribute("position",new T.Float32BufferAttribute(positions,3));
  const stars = new T.Points(points,new T.PointsMaterial({ size: 2, color: 0xb6edff, transparent:true, opacity:.72 }));
  scene.add(stars);
  let post = tier === "A" ? bloom() : null;
  let time = 0;
  function resize() {
    const width = canvas.clientWidth || 1;
    const max = post ? 1400 : 780;
    renderer.setPixelRatio(Math.min(devicePixelRatio,post ? 2 : 1.5,max / width));
    renderer.setSize(width,width,false);
    points.setDrawRange(0,post ? 200 : 52);
  }
  resize();
  return {
    resize,
    lighten() {
      post?.dispose();
      post = null;
      for (const mesh of layers) {
        mesh.material.defines = {};
        mesh.material.needsUpdate = true;
      }
      resize();
    },
    draw(delta, travel) {
      time += Math.min(delta/1000,.06);
      cursor.lerp(pointer,.075);
      camera.position.set(cursor.x*.75, 5 + cursor.y*.45 + travel*3, 8.66);
      camera.lookAt(0,0,0);
      stars.rotation.y = time*.045;
      layers.forEach((mesh,i) => {
        mesh.rotation.y = Math.PI/4 + .095*Math.sin(time*.58) + travel*(i+1)*.52;
        mesh.position.y = -.19 + (i-1)*(.89+travel*.65) + Math.sin(time*1.35+i*.4)*.068;
        mesh.material.uniforms.t.value = time;
      });
      if (post) post.render(renderer,scene,camera);
      else renderer.render(scene,camera);
    },
    dispose() {
      post?.dispose();
      layers.forEach(mesh => mesh.material.dispose());
      shell.dispose(); map.dispose(); points.dispose(); stars.material.dispose();
      renderer.resetState();
      renderer.dispose();
    }
  };
}
