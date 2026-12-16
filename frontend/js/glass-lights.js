// Write only to the isolated background layer, once per frame. No idle ticker.
export function backlights(pointer) {
  const lights = document.querySelector(".lights");
  let frame;
  function paint() {
    frame = 0;
    lights.style.setProperty("--mx", (pointer.x + 1) * 50 + "vw");
    lights.style.setProperty("--my", (pointer.y + 1) * 50 + "vh");
    lights.style.setProperty("--lx", pointer.x * 10 + "vw");
    lights.style.setProperty("--ly", pointer.y * 10 + "vh");
  }
  function move(event) {
    if (event.pointerType === "touch") return;
    pointer.x = event.clientX / innerWidth * 2 - 1;
    pointer.y = event.clientY / innerHeight * 2 - 1;
    if (!frame) frame = requestAnimationFrame(paint);
  }
  window.addEventListener("pointermove", move, { passive: true });
  return () => {
    window.removeEventListener("pointermove", move);
    cancelAnimationFrame(frame);
    lights.removeAttribute("style");
  };
}
