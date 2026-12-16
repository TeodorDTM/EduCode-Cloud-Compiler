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
