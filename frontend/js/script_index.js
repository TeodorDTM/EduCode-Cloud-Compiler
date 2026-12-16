import { backlights } from "./glass-lights.js";
import { chooseTier, governor, reduced, staticOnly } from "./glass-quality.js";

const chapters = [...document.querySelectorAll(".chapters a")];
const sections = chapters.map(link => document.querySelector(link.hash));
const percent = document.querySelector("#percent");
const progress = document.querySelector("#progress");
percent.hidden = false;
let frame;
function update() {
  frame = 0;
  const ratio = Math.min(1, Math.max(0, scrollY / (document.documentElement.scrollHeight - innerHeight || 1)));
  const active = sections.reduce((current, el, i) => el.getBoundingClientRect().top <= innerHeight * .42 ? i : current, 0);
  chapters.forEach((link, i) => {
    if (i === active) link.setAttribute("aria-current", "step");
    else link.removeAttribute("aria-current");
  });
  document.documentElement.dataset.scene = sections[active].id;
  document.documentElement.classList.toggle("scrolled", scrollY > 50);
  progress.style.transform = "scaleX(" + ratio + ")";
  percent.textContent = String(Math.round(ratio * 100)).padStart(3, "0") + "%";
}
function schedule() {
  if (!frame) frame = requestAnimationFrame(update);
}
window.addEventListener("scroll", schedule, { passive: true });
window.addEventListener("resize", schedule);
update();

const root = document.documentElement;
const canvas = document.querySelector(".prism canvas");
const pause = document.querySelector(".pause");
const pointer = { x: 0, y: 0 };
let scene, lights, motion, raf, previous, sample;
let generation = 0;
let visible = false, loading = false, paused = false, failed = false;

function suspend() {
  cancelAnimationFrame(raf);
  raf = previous = 0;
  sample = governor();
}

function reset() {
  ++generation;
  loading = false;
  suspend();
  root.dataset.tier = "C";
  canvas.parentNode.classList.remove("ready");
  pause.hidden = !paused || staticOnly();
  scene?.dispose();
  motion?.();
  lights?.();
  scene = lights = motion = null;
}

function fallback() {
  failed = true;
  reset();
}

function draw(time) {
  raf = 0;
  if (!scene || !visible || document.hidden) return;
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
  if (staticOnly() || paused || failed) return;
  if (!visible || document.hidden) {
    if (loading) reset();
    else suspend();
    return;
  }
  if (scene) {
    if (!raf) raf = requestAnimationFrame(draw);
    return;
  }
  if (loading) return;
  loading = true;
  const id = ++generation;
  const cancelled = () => id !== generation;
  try {
    const tier = await chooseTier(cancelled);
    if (cancelled()) return;
    if (tier === "C" || !visible || document.hidden || staticOnly()) return reset();
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, powerPreference: "low-power" });
    if (!gl) return fallback();
    const {createScene} = await import("./index-scene.js");
    await canvas.parentElement.querySelector(".python img").decode();
    if (cancelled()) return;
    if (!visible || document.hidden || staticOnly()) return reset();
    scene = createScene(canvas, gl, pointer, tier);
    loading = false;
    root.dataset.tier = tier;
    pause.hidden = false;
    lights = backlights(pointer);
    suspend();
    raf = requestAnimationFrame(draw);
    // A missing motion library must not remove the scene or hide copy.
    import("./index-motion.js").then(({ animateStory }) => {
      if (!cancelled()) motion = animateStory();
    }).catch(() => {});
  } catch {
    if (!cancelled()) fallback();
  }
}

function preferences() {
  if (staticOnly()) reset();
  else start();
}

if ("IntersectionObserver" in window && "ResizeObserver" in window) {
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    start();
  }).observe(canvas);
  new ResizeObserver(() => scene?.resize()).observe(canvas);
  document.addEventListener("visibilitychange", start);
  reduced.addEventListener?.("change", preferences);
  navigator.connection?.addEventListener("change", preferences);
  window.addEventListener("pagehide", reset);
  window.addEventListener("pageshow", start);
  canvas.addEventListener("webglcontextlost", fallback);
  pause.addEventListener("click", () => {
    paused = !paused;
    root.classList.toggle("paused", paused);
    pause.setAttribute("aria-label", paused ? "Play motion" : "Pause motion");
    if (paused) reset();
    else start();
  });
}
