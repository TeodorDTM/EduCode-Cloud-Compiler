// Native wheel, touch and keyboard scrolling. ScrollTrigger only observes.
// The pinned UMD distributions need classic script semantics.
function library(name) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = new URL("../vendor/gsap-3.13.0/" + name + ".min.js", import.meta.url);
    script.onload = resolve;
    script.onerror = reject;
    document.head.append(script);
  });
}

await library("gsap");
await library("ScrollTrigger");

export function animateStory() {
  const { gsap, ScrollTrigger } = window;
  gsap.registerPlugin(ScrollTrigger);
  const controller = new AbortController();
  const options = { signal: controller.signal, passive: true };
  const ctx = gsap.context(() => {
    const scrub = (trigger, start = "top bottom", end = "bottom top") =>
      ({ trigger, start, end, scrub: true });
    const depth = (target, trigger, y, rotation) => {
      gsap.fromTo(target, { y: -y, rotation: -rotation }, {
        y, rotation, ease: "none", scrollTrigger: scrub(trigger)
      });
    };
    depth(".cloud-art svg", "#cloud", -36, 4);
    depth(".cloud-art .orbits", "#cloud", 38, -18);
    depth(".env-asset", "#environment", -56, 8);
    depth(".env-window", "#environment", 18, 0);
    depth(".code-pane", ".built-head", -30, -10);
    depth(".big-stat", ".built-head", 18, 3);

    for (const title of document.querySelectorAll("h2")) {
      if (title.getBoundingClientRect().top < innerHeight) continue;
      gsap.from(title.querySelectorAll(":scope > span"), {
        y: 30, duration: .65, ease: "power3.out", stagger: .1,
        scrollTrigger: { trigger: title, start: "top 94%", once: true }
      });
    }
    for (const line of document.querySelectorAll("[data-env-line]")) {
      gsap.from(line, {
        clipPath: "inset(0 100% 0 0)", duration: .72, ease: "steps(23)",
        scrollTrigger: { trigger: line, start: "top 95%", once: true }
      });
    }
    for (const row of document.querySelectorAll("[data-row]")) {
      gsap.timeline({ scrollTrigger: scrub(row, "top 96%", "top 65%") })
        .from(row.querySelector(".hairline"), { scaleX: .12 }, 0)
        .from(row.querySelector(".row-body"), { y: 19 }, 0)
        .from(row.querySelector(".row-stat"), { x: 16 }, 0);
    }
    gsap.from(".network circle", {
      scale: .35, transformOrigin: "center", stagger: .2,
      scrollTrigger: scrub(".network","top 90%","top 55%")
    });
    gsap.to(".sync i", { backgroundPositionX: "192px", ease: "none",
      scrollTrigger: scrub("#begin", "top bottom", "top top") });

    if (matchMedia("(pointer:fine)").matches) {
      for (const el of document.querySelectorAll(".magnetic, .satellite, .cube")) {
        const button = el.classList.contains("magnetic");
        const x = gsap.quickTo(el, "x", {duration: .55});
        const y = gsap.quickTo(el, "y", {duration: .55});
        if (button) {
          el.addEventListener("pointermove", e => {
            const rect = el.getBoundingClientRect();
            x((e.clientX-rect.left-rect.width/2)*.07);
            y((e.clientY-rect.top-rect.height/2)*.14);
          }, options);
          el.addEventListener("pointerleave", () => { x(0); y(0); }, options);
        } else {
          const amount = el.classList.contains("cube") ? -34 : 24;
          window.addEventListener("pointermove", e => {
            if (scrollY > innerHeight || e.pointerType === "touch") return;
            x((e.clientX/innerWidth-.5)*amount);
            y((e.clientY/innerHeight-.5)*amount);
          }, options);
        }
      }
    }
  });
  return () => {
    controller.abort();
    ctx.revert();
  };
}
