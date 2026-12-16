import * as T from "../vendor/three-0.180.0/three.module.min.js";

// Both logos come from pycpp, the same sprite as the CSS scene. Trace the
// silhouette along the viewing direction so the colored edge has real depth.
const vertex = `
  uniform sampler2D artwork;
  uniform vec2 pointer;
  varying vec2 tile, slope;
  varying float env, fresnel;
  void main(){
    tile = vec2(uv.x,1.-uv.y);
    vec3 n = normalize(normalMatrix * normal);
    vec3 ray = reflect(vec3(0.,0.,-1.),n);
    vec2 envUV = vec2(atan(ray.x,ray.z)*.15915,asin(clamp(ray.y,-1.,1.))*.31831)+.5;
    env = textureLod(artwork,envUV+pointer*.055,4.).a;
    fresnel = pow(1.-abs(n.z),2.);
    slope = vec2(-modelViewMatrix[0].z,modelViewMatrix[1].z)/max(.4,n.z);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
  }`;

const glass = `
  uniform sampler2D artwork;
  uniform vec2 pointer;
  uniform float t;
  uniform bool cpp;
  varying vec2 tile, slope;
  varying float env, fresnel;
  vec4 logo(vec2 coord) {
    vec2 uv = cpp ? vec2(.494)+coord*.54 : vec2(.05,.03)+coord*.64;
    vec4 ink = texture2D(artwork,uv);
    float second = step(1.12,uv.x+uv.y);
    ink.a *= (cpp ? second : 1.-second) * (1.-step(1.,max(uv.x,uv.y)));
    return ink;
  }
  void main() {
    vec2 point = tile;
    #ifdef TRANSMISSION
      vec3 through = refract(normalize(vec3(slope,-1.)),vec3(0.,0.,1.),.67);
      point += through.xy*.018;
    #endif
    vec4 face = logo(point);
    vec2 depth = slope*.055 - vec2(.002,.012);
    vec4 back = logo(point + depth);
    vec4 middle = logo(point + depth*.5);
    float alpha = max(face.a,max(back.a,middle.a));
    if (alpha < .01) discard;
    vec3 side = mix(back.rgb,middle.rgb,middle.a)*.53 + vec3(.015,.033,.06);
    vec3 color = mix(side,face.rgb,face.a);
    float stripe = dot(tile-.5,vec2(.85,.45)) - .68*sin(t*1.35) - .21*pointer.x;
    float glint = exp(-abs(stripe)*20.);
    color += .028*env + .23*fresnel + .15*glint;
    #ifdef TRANSMISSION
      float rim = max(0.,face.a-logo(point+vec2(-.006,-.008)).a);
      color += rim*(.24 + .54*glint) + .075*exp(-abs(stripe+.04)*5.);
    #endif
    gl_FragColor = vec4(color,alpha);
  }`;

// Small luminous points travel on two inclined rings behind the artwork.
function orbit(radius, tilt, roll) {
  const mesh = new T.Mesh(new T.RingGeometry(radius-.15,radius+.15,144),new T.ShaderMaterial({
    transparent:true, depthWrite:false, side:T.DoubleSide, forceSinglePass:true,
    uniforms:{radius:{value:radius},phase:{value:0}},
    vertexShader:`
      varying vec2 point;
      void main(){
        point=position.xy;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      uniform float radius,phase;
      varying vec2 point;
      void main(){
        float d=length(point)-radius;
        float px=max(fwidth(d),.007);
        float line=1.-smoothstep(.0,px,abs(d));
        vec2 head=vec2(cos(phase),sin(phase))*radius;
        float r=distance(point,head);
        float spark=exp(-r*22.) + 1.-smoothstep(.008,.04,r);
        float intensity=line*(.15+.46*exp(-r*1.3)+.09*abs(point.y/radius))+spark;
        gl_FragColor=vec4(mix(vec3(.71,.86,1.),vec3(1.),min(1.,spark)),min(1.,intensity));
      }`
  }));
  mesh.rotation.set(tilt,0,roll,"ZXY");
  mesh.position.z=-1.5;
  mesh.renderOrder=-1;
  return mesh;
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
        for(int i=-3;i<=3;i++){
          float x=float(i);
          vec3 sampleColor=texture2D(blurMap,v+x*stepUV).rgb;
          if(!finalPass) sampleColor*=smoothstep(.58,.93,dot(sampleColor,vec3(.25,.55,.2)));
          glow+=sampleColor*exp(-x*x*.22)*.27;
        }
        vec4 c=texture2D(original,v);
        gl_FragColor=finalPass ? vec4(c.rgb+glow*.13,max(c.a,length(glow)*.35)) : vec4(glow,1.);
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
  renderer.debug.onShaderError = () => { throw new Error("Cannot compile glass material"); };
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-3.5,3.5,3.5,-3.5,.1,30);
  camera.position.z = 9;
  const silhouette = new T.PlaneGeometry(2.59,2.59), cursor = new T.Vector2();
  const rings = [orbit(3.21,.95,-.66),orbit(3.07,1.34,.42)];
  scene.add(...rings);
  const map = new T.Texture(canvas.parentElement.querySelector(".python img"));
  map.flipY = false;
  map.needsUpdate = true;

  const logos = [false,true].map(cpp => {
    const mesh = new T.Mesh(silhouette,new T.ShaderMaterial({
      vertexShader: vertex, fragmentShader: glass, transparent: true,
      defines: tier === "A" ? { TRANSMISSION: 1 } : {},
      uniforms: { t: {value:0}, pointer: {value:cursor}, artwork: {value:map}, cpp: {value:cpp} }
    }));
    mesh.renderOrder = 1;
    mesh.rotation.order = "YXZ";
    scene.add(mesh);
    return mesh;
  });
  const points = new T.BufferGeometry();
  const positions = [];
  for (let i=0; i<144; i++) {
    const angle = i*2.39996, radius = .8 + Math.random()*2.58;
    positions.push(Math.cos(angle)*radius,Math.sin(angle)*radius,-1.-Math.random()*3);
  }
  points.setAttribute("position",new T.Float32BufferAttribute(positions,3));
  const stars = new T.Points(points,new T.PointsMaterial({ size: 1.65, color: 0xffffff, transparent:true, opacity:.72 }));
  scene.add(stars);
  let post = tier === "A" ? bloom() : null;
  let time = 0;
  function resize() {
    const width = canvas.clientWidth || 1;
    const max = post ? 1400 : 520;
    renderer.setPixelRatio(Math.min(devicePixelRatio,post ? 2 : 1.5,max / width));
    renderer.setSize(width,width,false);
    points.setDrawRange(0,post ? 144 : 44);
  }
  resize();
  return {
    resize,
    lighten() {
      post?.dispose();
      post = null;
      for (const mesh of logos) {
        mesh.material.defines = {};
        mesh.material.needsUpdate = true;
      }
      resize();
    },
    draw(delta, travel) {
      time += Math.min(delta/1000,.06);
      cursor.lerp(pointer,.075);
      stars.rotation.z = time*.125;
      stars.scale.setScalar(1+.075*Math.sin(time*1.7));
      stars.position.set(-cursor.x*.08,cursor.y*.08,0);
      rings.forEach((ring,i)=>{
        const sign = i ? -1 : 1;
        ring.rotation.z = (i ? .42 : -.66) + sign*(.13*Math.sin(time*.85)+travel*.8);
        ring.rotation.x = (i ? 1.34 : .95) + cursor.y*.12 + .07*Math.sin(time+i);
        ring.material.uniforms.phase.value = sign*(time*1.12+cursor.x*.38)+(i ? .62 : 3.65);
      });
      logos.forEach((mesh,i) => {
        const side = i ? 1 : -1;
        const wave = Math.sin(time*1.3+i*1.6);
        mesh.position.set(side*(1.085+travel*.26+cursor.x*.085)+.088*Math.sin(time*1.5+i),
          -side*(1.01+travel*.34+cursor.y*.09)+wave*.18,side*.73);
        mesh.rotation.set(.16+cursor.y*.19+wave*.17+travel*.32,
          -side*(.32+travel*.45)+cursor.x*.26+Math.cos(time*1.22+i)*.24,
          -side*(.21+travel*.28)+wave*.11);
        mesh.material.uniforms.t.value = time;
      });
      if (post) post.render(renderer,scene,camera);
      else renderer.render(scene,camera);
    },
    dispose() {
      post?.dispose();
      logos.forEach(mesh => mesh.material.dispose());
      rings.forEach(mesh=>{ mesh.material.dispose(); mesh.geometry.dispose(); });
      silhouette.dispose(); map.dispose(); points.dispose(); stars.material.dispose();
      renderer.resetState();
      renderer.dispose();
    }
  };
}
