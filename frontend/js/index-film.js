// The page itself is the transcript. Reuse its panels in the player so the
// demo and the scrollable version stay in sync without downloading video.
const duration = 6000;
const ease = "cubic-bezier(.16,.88,.25,1)";
const all = (root, selector) => [...root.querySelectorAll(selector)];

function compose(shot, title, burst) {
  const effects = [];
  function cue(element, frames, delay, ms, easing = ease) {
    effects.push(element.animate(frames, { delay, duration: ms, easing, fill: "both" }));
  }
  function arrive(el, from, delay, ms = 750) {
    cue(el, [{ transform: from, opacity: 0 }, { transform: getComputedStyle(el).transform, opacity: 1 }], delay, ms);
  }
  function type(el, at, ms) {
    const length = Math.max(1,el.textContent.length);
    cue(el,[{clipPath:"inset(0 100% 0 0)"},{clipPath:"inset(0 0% 0 0)"}],at,ms,"steps("+length+")");
  }
  if (title) {
    // Animate whole lines, keeping diacritics and word spacing intact.
    all(title,".headline > span").forEach((el,i) => cue(el,[
      {opacity:0,transform:"translateY(65%) rotateX(-76deg) rotate(-5deg)",clipPath:"inset(0 0 98% -5%)"},
      {opacity:1,transform:"none",clipPath:"inset(-30% -9% -30% -5%)"}
    ],i*115,830));
    arrive(title.querySelector(".hero-desc"),"translateY(28px)",330,680);
    cue(title,[{opacity:1,translate:"0px"},{opacity:0,translate:"-40px"}],duration-370,370,"ease-in");
    cue(shot,[{opacity:1,scale:"1"},{opacity:0,scale:"1.6"}],duration-450,450,"cubic-bezier(.62,0,.98,.44)");
  }

  if (shot.matches(".opening")) {
    const prism = shot.querySelector(".prism");
    cue(prism,[
      {transform:"translateZ(-520px) rotateZ(-42deg) scale(.4)", opacity:.18},
      {transform:"translateZ(40px) rotateZ(5deg) scale(1.05)",opacity:1,offset:.55},
      {transform:"none",opacity:1}
    ],0,1480,"cubic-bezier(.23,.73,.19,1)");
    all(prism,".badge").forEach((logo,i)=>{
      cue(logo,[{translate:"0 0"},{translate:i ? "5% -11%" : "-5% 11%"},{translate:"0 0"}],250,5400,"ease-in-out");
      cue(logo,[{rotate:"0deg"},{rotate:i ? "-13deg" : "15deg"},{rotate:"0deg"}],0,5500,"ease-in-out");
    });
    if(CSS.supports("offset-path","ellipse(50% 50% at 50% 50%)")) {
      all(prism,".orbit i").forEach((el,i)=>{
        const start=i ? 89 : 42;
        cue(el,[{offsetDistance:start+"%"},{offsetDistance:(start+(i?-100:100))+"%"}],0,6000,"linear");
      });
    }
  } else {
    const panel = shot.querySelector(".window");
    const direction = shot.matches(".shell,.editor") ? 1 : -1;
    arrive(panel,"translate3d("+(direction*60)+"%,14%,-320px) rotateY("+(-direction*72)+"deg) rotateZ(9deg)",0,1100);
    cue(panel,[{translate:"0 2%"},{translate:"0 -2%"}],950,4250,"ease-in-out");
  }
  if (shot.matches(".files")) {
    all(shot,".entries div").forEach((el,i)=>arrive(el,"translateX(-84%) scale(.8)",620+390*i,740));
    arrive(shot.querySelector(".slip"),"translate3d(-38%,-80%,220px) rotate(34deg) scale(.35)",2350,880);
    cue(shot.querySelector(".entries div:last-child"),[
      {backgroundColor:"transparent"},{backgroundColor:"#67dcff4a"},{backgroundColor:"#81d8ff13"}
    ],3470,950);
  }
  if (shot.matches(".sync")) {
    cue(shot.querySelector(".synq-mark"),[{scale:"1"},{scale:"1.18"},{scale:"1"}],3210,750,"ease-in-out");
  }
  if (shot.matches(".editor")) {
    all(shot,".source span").forEach((el,i)=>type(el,720+495*i,465));
    arrive(shot.querySelector(".saved"),"translateY(100%)",3490,490);
    const run = shot.querySelector(".slip");
    arrive(run,"translate3d(80%,30%,150px) rotate(28deg)",3550);
    cue(run,[{scale:"1"},{scale:".84"},{scale:"1.18"},{scale:"1"}],4690,620,"ease-in-out");
  }
  if (shot.matches(".packages")) {
    all(shot,".entries div").forEach((el,i)=>arrive(el,"translateX(48%)",600+i*340));
    all(shot,".entries i:not(:empty)").forEach((el,i)=>{
      cue(el,[{scale:0},{scale:1.28},{scale:1}],1860+i*610,530,"ease-out");
    });
    arrive(shot.querySelector(".saved"),"translateY(110%)",3060);
  }
  if (shot.matches(".shell")) {
    const timing = [[500,780],[1370,160],[1660,690],[2450,160],[2770,1070],[3930,180],[4240,150]];
    all(shot,".env-window-body p").forEach((el,i)=>type(el,...timing[i]));
    arrive(shot.querySelector(".ubuntu"),"translate3d(-85%,68%,160px) rotate(-64deg)",1070,920);
  }
  if (burst) {
    all(burst,"i").slice(0,document.documentElement.dataset.tier==="A"?34:12).forEach((star,i)=>{
      const angle = i*137.5;
      const start = "rotate("+angle+"deg) translateX(4vmin)";
      const end = "rotate("+angle+"deg) translateX("+(42+i%5*7)+"vmin)";
      cue(star,[
        {opacity:0,transform:start},
        {opacity:.85,transform:start+" scaleX(7)",offset:.15},
        {opacity:.5,transform:end+" scaleX(1.5)",offset:.8},
        {opacity:0,transform:end}
      ],(shot.matches(".packages")?2360:160)+i*13,1450+i%6*175,"cubic-bezier(.17,.49,.25,1)");
    });
  }
  return effects;
}

export function createFilm(onState) {
  const root = document.documentElement;
  const hero = document.querySelector(".hero");
  const chapters = all(document,".scene");
  const world = hero.querySelector(".world");
  const titles = hero.querySelector(".titles");
  const prompt = hero.querySelector("#prompt-text");
  const controls = hero.querySelector(".control-bar");
  const pause = controls.querySelector(".pause");
  const tracks = all(controls,".tracks button");
  const time = controls.querySelector(".time");
  const scenes = [{shot:world.firstElementChild, title:titles.firstElementChild, prompt:prompt.textContent}];
  const burst = document.createElement("div");
  burst.className = "burst";
  for (let i=0;i<34;i++) burst.append(document.createElement("i"));
  world.append(burst);

  chapters.forEach(section=>{
    const shot = section.querySelector(".shot").cloneNode(true);
    const title = document.createElement("div");
    title.className = "title-card";
    const line = section.querySelector(".headline").cloneNode(true);
    line.removeAttribute("id");
    title.append(line,section.querySelector(".hero-desc").cloneNode(true));
    shot.hidden = title.hidden = true;
    world.append(shot);
    titles.append(title);
    scenes.push({shot,title,prompt:section.dataset.prompt});
  });
  const fills = tracks.map((track,i)=>{
    const fill=document.createElement("i");
    const number=document.createElement("span");
    number.setAttribute("aria-hidden","true");
    number.textContent="0"+(i+1);
    track.append(fill,number);
    return fill;
  });
  let current = 0, running = false, inView = false, limited = true;
  let timer, clock, effects = [];
  function clear() {
    clearInterval(timer);
    if(clock) clock.onfinish = null;
    effects.forEach(a=>a.cancel());
    effects = [];
    clock = null;
  }
  function formatTime(ms) {
    const seconds = Math.floor(ms / 1000);
    return [Math.floor(seconds / 60), seconds % 60].map(n=>String(n).padStart(2,"0")).join(":");
  }
  function updateTime() {
    const elapsed = current * duration + (clock?.currentTime || 0);
    time.textContent = formatTime(elapsed) + " / " + formatTime(scenes.length * duration);
  }
  function sync() {
    const active = running && inView && !document.hidden && !limited;
    effects.forEach(a=>{ if(a.playState!=="finished") active ? a.play() : a.pause(); });
    clearInterval(timer);
    if(active) timer=setInterval(updateTime,250);
    pause.classList.toggle("play",!running);
    const label = running ? "Pauză" : "Redă prezentarea";
    pause.setAttribute("aria-label",label);
    pause.title = label;
    root.classList.toggle("playing",active);
    root.classList.toggle("paused",!running);
    root.dataset.shot=String(current);
    onState(active && current===0, running);
  }
  function show(index) {
    clear();
    current = index;
    scenes.forEach(({title,shot},i)=>{
      title.hidden = shot.hidden = i!==index;
      if(i===index) tracks[i].setAttribute("aria-current","step");
      else tracks[i].removeAttribute("aria-current");
      fills[i].style.transform = "scaleX("+(i<index || (i===index && !running) ? 1 : 0)+")";
    });
    const scene = scenes[index];
    prompt.textContent = scene.prompt;
    if(running) {
      effects = compose(scene.shot,scene.title,burst);
      clock = fills[index].animate([{transform:"scaleX(0)"},{transform:"scaleX(1)"}],{duration,fill:"both"});
      clock.onfinish = () => { if(running) show((index+1)%scenes.length); };
      effects.push(clock);
    }
    updateTime();
    sync();
  }
  pause.addEventListener("click",()=>{
    if(limited) return;
    running = !running;
    if (running && (!clock || clock.playState==="finished")) show(current);
    else sync();
  });
  tracks.forEach((track,i)=>track.addEventListener("click",()=>show(i)));
  controls.querySelector(".next").addEventListener("click",()=>show((current+1)%scenes.length));
  controls.hidden = false;
  return {
    configure(staticOnly,auto) {
      limited = staticOnly;
      pause.hidden = time.hidden = limited;
      running = auto && !limited;
      show(0);
    },
    visibility(visible) {
      inView = visible;
      sync();
    }
  };
}

// Scroll scenes replay when entered again. They never own the scroll position.
export function animatePanels() {
  const playing = new Map();
  const observer = new IntersectionObserver(entries=>{
    for(const entry of entries){
      const shot = entry.target;
      if(entry.intersectionRatio>=.18 && !playing.has(shot)) {
        playing.set(shot, compose(shot));
      } else if(entry.intersectionRatio<.18) {
        playing.get(shot)?.forEach(a=>a.cancel());
        playing.delete(shot);
      }
    }
  },{threshold:.18});
  all(document,".scene .shot").forEach(el=>observer.observe(el));
  return ()=>{
    observer.disconnect();
    playing.forEach(group=>group.forEach(a=>a.cancel()));
  };
}
