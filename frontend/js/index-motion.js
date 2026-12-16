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
    for (const section of document.querySelectorAll(".scene")) {
      const shot = section.querySelector(".shot");
      const side = section.matches(":nth-child(even)") ? -1 : 1;
      const scrollTrigger = {trigger:section,start:"top bottom",end:"bottom top",scrub:true};
      gsap.fromTo(shot,{yPercent:11,rotation:side*8},{yPercent:-11,rotation:-side*7,ease:"none",scrollTrigger});
      gsap.fromTo(section.querySelector(".copy"),{y: -30},{y:30,ease:"none",scrollTrigger});
      gsap.from(section.querySelectorAll(".headline > span, .hero-desc, .detail"),{
        x:-side*55,y:36,rotationX:60,transformOrigin:"bottom",stagger:.09,duration:.85,ease:"power3.out",
        scrollTrigger:{trigger:section,start:"top 82%",toggleActions:"play none none reset"}
      });
    }
    gsap.from(".begin .headline",{
      scale:.6,rotationX:60,transformPerspective:650,ease:"none",
      scrollTrigger:{trigger:".begin",start:"top bottom",end:"center 70%",scrub:true}
    });
    if (matchMedia("(pointer:fine)").matches) {
      for (const el of document.querySelectorAll(".magnetic")) {
        const x = gsap.quickTo(el, "x", {duration: .55});
        const y = gsap.quickTo(el, "y", {duration: .55});
        el.addEventListener("pointermove", e => {
          const rect = el.getBoundingClientRect();
          x((e.clientX-rect.left-rect.width/2)*.07);
          y((e.clientY-rect.top-rect.height/2)*.14);
        }, options);
        el.addEventListener("pointerleave", () => { x(0); y(0); }, options);
      }
    }
  });
  return () => {
    controller.abort();
    ctx.revert();
  };
}
