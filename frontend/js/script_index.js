import { createFilm, animatePanels } from "./index-film.js";
import { backlights } from "./glass-lights.js";
import { chooseTier, governor, reduced, staticOnly } from "./glass-quality.js";

const chapters = [...document.querySelectorAll(".chapters a")];
const sections = chapters.map(link => document.querySelector(link.hash));
let frame;
function update() {
  frame = 0;
  const active = sections.reduce((current, el, i) => el.getBoundingClientRect().top <= innerHeight * .42 ? i : current, 0);
  chapters.forEach((link, i) => {
    if (i === active) link.setAttribute("aria-current", "step");
    else link.removeAttribute("aria-current");
  });
  document.documentElement.dataset.scene = sections[active].id;
}
function schedule() {
  if (!frame) frame = requestAnimationFrame(update);
}
window.addEventListener("scroll", schedule, { passive: true });
window.addEventListener("resize", schedule);
update();

const root = document.documentElement;
const canvas = document.querySelector(".prism canvas");
const pointer = { x: 0, y: 0 };
let scene, lights, panels, motion, raf, previous, sample;
let generation = 0;
let visible = false, loading = false, drawing = false, failed = false, interacted = false;

function suspend() {
  cancelAnimationFrame(raf);
  raf = previous = 0;
  sample = governor();
}

const film = createFilm((showCanvas, running)=>{
  drawing = showCanvas;
  if (!running) {
    motion?.();
    panels?.();
    panels = motion = null;
  } else if (scene && !panels) {
    const id = generation;
    panels = animatePanels();
    import("./index-motion.js").then(({ animateStory })=>{
      if(id===generation && panels && !motion) motion = animateStory();
    }).catch(()=>{});
  }
  if (!showCanvas) suspend();
  else if (scene && !raf) raf = requestAnimationFrame(draw);
});
film.configure(staticOnly(),false);
document.querySelector(".control-bar").addEventListener("click",()=>{interacted=true;},true);

function reset() {
  generation++;
  loading = false;
  suspend();
  root.dataset.tier = "C";
  canvas.parentNode.classList.remove("ready");
  scene?.dispose();
  lights?.();
  scene = lights = null;
  film.configure(staticOnly(),false);
}

function fallback() {
  failed = true;
  reset();
}

function draw(time) {
  raf = 0;
  if (!scene || !drawing || !visible || document.hidden) return;
  const delta = previous ? time - previous : 0;
  previous = time;
  try {
    const tier = sample(root.dataset.tier, delta);
    if (tier === "C") return fallback();
    if (tier !== root.dataset.tier) {
      scene.lighten();
      root.dataset.tier = tier;
    }
    scene.draw(delta, Math.min(1, Math.max(0, scrollY / innerHeight)));
    canvas.parentNode.classList.add("ready");
    raf = requestAnimationFrame(draw);
  } catch {
    fallback();
  }
}

async function start() {
  film.visibility(visible && !document.hidden);
  if (!visible || document.hidden || staticOnly() || failed || scene || loading) return;
  loading = true;
  const id = ++generation;
  const cancelled = () => id !== generation;
  try {
    const tier = await chooseTier(cancelled);
    if (cancelled()) return;
    if (!visible || document.hidden || staticOnly()) return;
    if (tier === "C") return fallback();
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, powerPreference: "low-power" });
    if (!gl) { failed = true; return; }
    const {createScene} = await import("./index-scene.js");
    await canvas.parentElement.querySelector(".python img").decode();
    if (cancelled() || !visible || document.hidden || staticOnly()) return;
    scene = createScene(canvas,gl,pointer,tier);
    root.dataset.tier = tier;
    lights = backlights(pointer);
    suspend();
    if(!interacted) film.configure(false,true);
    else film.visibility(true);
  } catch {
    if(!cancelled()) fallback();
  } finally {
    if(!cancelled()) loading = false;
  }
}
function preferences() {
  interacted = false;
  reset();
  if (!staticOnly()) start();
}
if ("IntersectionObserver" in window && "ResizeObserver" in window) {
  new IntersectionObserver(([entry])=>{
    visible = entry.isIntersecting;
    start();
  },{threshold:.05}).observe(document.querySelector(".hero"));
  new ResizeObserver(()=>{
    if (canvas.clientWidth) scene?.resize();
  }).observe(canvas);
  document.addEventListener("visibilitychange",start);
  reduced.addEventListener?.("change",preferences);
  navigator.connection?.addEventListener("change",preferences);
  window.addEventListener("pagehide",reset);
  window.addEventListener("pageshow",start);
  canvas.addEventListener("webglcontextlost",fallback);
}
