import * as T from "../vendor/three-0.180.0/three.module.min.js";

const vertex = `
  uniform sampler2D artwork;
  uniform vec2 pointer;
  varying vec3 local, n;
  varying float env;
  void main(){
    local = position;
    n = normalMatrix * normal;
    vec3 ray = reflect(vec3(0.,0.,-1.),normalize(n));
    vec2 envUV = vec2(atan(ray.x,ray.z)*.15915,asin(clamp(ray.y,-1.,1.))*.31831)+.5;
    env = textureLod(artwork,envUV+pointer*.055,4.).a;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
  }`;

// The two faces share the original pycpp image with the CSS fallback. Its
// blurred alpha doubles as a monochrome environment reflected by the bevel.
const glass = `
  uniform sampler2D artwork;
  uniform vec2 pointer;
  uniform float t;
  uniform bool cpp;
  varying vec3 local, n;
  varying float env;
  vec4 logo(vec2 point) {
    vec2 tile = vec2(point.x,-point.y)/2.72 + .5;
    vec2 uv = cpp ? (tile+vec2(.48,.47))/1.28 : (tile-vec2(.11,.13))/1.06;
    vec4 ink = texture2D(artwork,uv);
    float second = step(1.12,uv.x+uv.y);
    ink.a *= (cpp ? second : 1.-second) * (1.-step(1.,max(uv.x,uv.y)));
    return ink;
  }
  float edge(vec2 point) {
    vec2 d = abs(point)-.76;
    return .60-length(max(d,0.))-min(max(d.x,d.y),0.);
  }
  float line(float d, float width) {
    return 1.-smoothstep(width,width+max(.006,fwidth(d)),abs(d));
  }
  void main() {
    vec3 N = normalize(n);
    float fresnel = pow(1.-abs(N.z),3.);
    float d = edge(local.xy);
    float z = local.z;
    float sweep = dot(local.xy,vec2(.58,-.46)) + .29*sin(t*.52) - .55*pointer.x + .21*pointer.y;
    float reflection = (1.-smoothstep(-1.5,-.35,sweep))*.155
                     + (1.-smoothstep(0.,.025,sweep))*.033
                     + smoothstep(.5,1.58,sweep)*.055;
    vec3 color = vec3(.064,.069,.078);
    float alpha = .84;
    if (z>.1999) {
      vec2 point = local.xy;
      #ifdef TRANSMISSION
        // Trace the view ray through the clear cover to the printed plane.
        vec3 transmitted = refract(vec3(0.,0.,-1.),N,.67);
        point += .24*transmitted.xy/max(.25,-transmitted.z);
        color += .21*exp(-abs(edge(point)-.066)*60.);
        color *= 1.-.52*logo(point+vec2(.02,.095)).a;
      #endif
      color += .15*exp(-d*10.) + .085*line(d-.092,.004);
      vec4 ink = logo(point);
      color = mix(color,ink.rgb,ink.a);
      alpha = mix(alpha,1.,ink.a);
      color += reflection + .028*env;
    } else {
      float lip = line(z-.195,.003)+.58*line(z+.05,.004);
      color += .07 + env*.29 + fresnel*.48 + lip*.5 + .11*cos(39.*z);
      color += .24*exp(-abs(sweep+.52)*8.);
    }
    #ifdef TRANSMISSION
      vec3 light = normalize(vec3(-.62+.54*pointer.x,.81-.58*pointer.y,.52));
      color += .94*pow(max(0.,dot(N,light)),34.);
    #endif
    gl_FragColor = vec4(color,alpha);
  }`;

function plaque() {
  const shape = new T.Shape();
  const a = .76, radius = .54;
  shape.absarc(a,-a,radius,-Math.PI/2,0);
  shape.absarc(a,a,radius,0,Math.PI/2);
  shape.absarc(-a,a,radius,Math.PI/2,Math.PI);
  shape.absarc(-a,-a,radius,Math.PI,1.5*Math.PI);
  shape.closePath();
  return new T.ExtrudeGeometry(shape, {
    depth: .14, bevelThickness: .06, bevelSize: .06, bevelSegments: 5, curveSegments: 9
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
  const shell = plaque(), cursor = new T.Vector2();
  const map = new T.Texture(canvas.parentElement.querySelector(".python img"));
  map.flipY = false;
  map.needsUpdate = true;

  const badges = [false,true].map(cpp => {
    const mesh = new T.Mesh(shell,new T.ShaderMaterial({
      vertexShader: vertex, fragmentShader: glass, transparent: true,
      defines: tier === "A" ? { TRANSMISSION: 1 } : {},
      uniforms: { t: {value:0}, pointer: {value:cursor}, artwork: {value:map}, cpp: {value:cpp} }
    }));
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
      for (const mesh of badges) {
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
      badges.forEach((mesh,i) => {
        const side = i ? 1 : -1;
        const wave = Math.sin(time*1.3+i*1.6);
        mesh.position.set(side*(1.04+travel*.26+cursor.x*.085),
          -side*(1.04+travel*.34+cursor.y*.08)+wave*.17,side*.73);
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
      badges.forEach(mesh => mesh.material.dispose());
      shell.dispose(); map.dispose(); points.dispose(); stars.material.dispose();
      renderer.resetState();
      renderer.dispose();
    }
  };
}
