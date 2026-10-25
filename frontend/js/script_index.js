/* ==========================================================================
   EduCode Cloud Compiler — site behaviour (vanilla JS)

   Sections:
     initMotionPreferences()  reduced motion + fine pointer detection
     initSmoothScroll()       Lenis, synced with GSAP ScrollTrigger
     initNavigation()         morphing / shrinking navigation
     initScrollProgress()     story rail, chapter states, scene tinting
     initCursorEffects()      backdrop illumination + magnetic buttons
     initHeroAnimations()     intro timeline + pinned hero → cloud scene
     initPinnedSections()     pinned Ubuntu environment scene
     initParallax()           pointer parallax layers + stat parallax
     initReveals()            scroll-triggered text and row reveals

   Libraries (loaded from CDN in index.html): GSAP, ScrollTrigger, Lenis.
   ========================================================================== */

(function () {
  "use strict";

  var gsap = window.gsap;
  var ScrollTrigger = window.ScrollTrigger;
  var hasGsap = Boolean(gsap && ScrollTrigger);
  if (hasGsap) gsap.registerPlugin(ScrollTrigger);

  var reduced = false;
  var finePointer = false;
  var lenis = null;
  var scrollTicker = null;

  var CHAPTERS = [
    { id: "intro", index: "01", label: "Intro" },
    { id: "cloud", index: "02", label: "Cloud" },
    { id: "environment", index: "03", label: "Environment" },
    { id: "built", index: "04", label: "Built to run" },
    { id: "begin", index: "05", label: "Begin" }
  ];

  /* --------------------------------------------------------------------- */
  function initMotionPreferences() {
    var motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    reduced = motionQuery.matches || window.matchMedia('(max-width:1023px), (max-height:649px)').matches;
    document.documentElement.classList.toggle("reduce-motion", reduced);

    var pointerQuery = window.matchMedia("(pointer: fine) and (min-width: 1024px)");
    finePointer = pointerQuery.matches;
  }

  /* --------------------------------------------------------------------- */
  function initSmoothScroll() {
    var Lenis = window.Lenis;
    if (reduced || !Lenis || !hasGsap) return;

    lenis = new Lenis({ lerp: 0.09, smoothWheel: true, syncTouch: false });
    lenis.on("scroll", ScrollTrigger.update);
    scrollTicker = function(time) { if(lenis)lenis.raf(time * 1000); };
    gsap.ticker.add(scrollTicker);
    gsap.ticker.lagSmoothing(0);
  }

  function scrollToElement(el) {
    if (!el) return;
    if(reduced && el.id==='cloud')el=document.querySelector('.cloud-copy') || el;
    var y = el.getBoundingClientRect().top + window.scrollY;
    if (lenis) lenis.scrollTo(y, { duration: 1.4 });
    else window.scrollTo({ top: y, behavior: "smooth" });
  }

  /* --------------------------------------------------------------------- */
  function initNavigation() {
    var nav = document.getElementById("site-nav");
    if (!nav) return;
    var raf = 0;
    var apply = function () {
      nav.classList.toggle("compact", window.scrollY > 64);
    };
    var onScroll = function () {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(apply);
    };
    apply();
    window.addEventListener("scroll", onScroll, { passive: true });

    // In-page anchors use the smooth scroller.
    document.querySelectorAll('a[href^="#"]').forEach(function (a) {
      a.addEventListener("click", function (e) {
        var id = a.getAttribute("href").slice(1);
        var target = document.getElementById(id);
        if (!target) return;
        e.preventDefault();
        scrollToElement(target);
      });
    });
  }

  /* --------------------------------------------------------------------- */
  function initScrollProgress() {
    var bar = document.getElementById("rail-progress");
    var percent = document.getElementById("rail-percent");
    var mobileBar = document.getElementById("rail-mobile-progress");
    var mIndex = document.getElementById("m-index");
    var mLabel = document.getElementById("m-label");
    var railItems = Array.prototype.slice.call(
      document.querySelectorAll("#rail-list > li")
    );
    var dotItems = Array.prototype.slice.call(
      document.querySelectorAll("#rail-dots > li")
    );

    var raf = 0;
    var activeId = "";

    function update() {
      var max = document.documentElement.scrollHeight - window.innerHeight;
      var p = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
      if (bar) bar.style.height = p * 100 + "%";
      if (mobileBar) mobileBar.style.width = p * 100 + "%";
      if (percent) percent.textContent = String(Math.round(p * 100)).padStart(3, "0") + "%";

      var probe = window.scrollY + window.innerHeight * 0.45;
      var current = CHAPTERS[0];
      CHAPTERS.forEach(function (ch) {
        var el = reduced && ch.id==='cloud' ? document.querySelector('.cloud-copy') : document.getElementById(ch.id);
        if (!el) return;
        var top = el.getBoundingClientRect().top + window.scrollY;
        if (top <= probe) current = ch;
      });

      if (current.id === activeId) return;
      activeId = current.id;
      document.documentElement.dataset.scene = current.id;

      var activeIndex = CHAPTERS.indexOf(current);
      [railItems, dotItems].forEach(function (list) {
        list.forEach(function (li, i) {
          li.classList.toggle("is-active", i === activeIndex);
          li.classList.toggle("is-done", i < activeIndex);
          var btn = li.querySelector("button");
          if (btn) {
            if (i === activeIndex) btn.setAttribute("aria-current", "step");
            else btn.removeAttribute("aria-current");
          }
        });
      });
      if (mIndex) mIndex.textContent = current.index;
      if (mLabel) mLabel.textContent = current.label;
    }

    var onScroll = function () {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);

    document.querySelectorAll("[data-goto]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        scrollToElement(document.getElementById(btn.dataset.goto));
      });
    });
  }

  /* --------------------------------------------------------------------- */
  function initCursorEffects() {
    if (!hasGsap || reduced) return;

    if (finePointer) {
      var root = document.documentElement;
      root.style.setProperty("--mx", window.innerWidth * 0.5 + "px");
      root.style.setProperty("--my", window.innerHeight * 0.4 + "px");
      var setX = gsap.quickTo(root, "--mx", { duration: 1.2, ease: "power3.out" });
      var setY = gsap.quickTo(root, "--my", { duration: 1.2, ease: "power3.out" });
      window.addEventListener(
        "pointermove",
        function (e) {
          setX(e.clientX);
          setY(e.clientY);
        },
        { passive: true }
      );
    }

    // Magnetic CTA buttons.
    if (!window.matchMedia("(pointer: fine)").matches) return;
    document.querySelectorAll(".magnetic").forEach(function (el) {
      var label = el.querySelector(".btn-label");
      if (!label) return;
      var xTo = gsap.quickTo(el, "x", { duration: 0.6, ease: "power3.out" });
      var yTo = gsap.quickTo(el, "y", { duration: 0.6, ease: "power3.out" });
      var lxTo = gsap.quickTo(label, "x", { duration: 0.6, ease: "power3.out" });
      var lyTo = gsap.quickTo(label, "y", { duration: 0.6, ease: "power3.out" });

      el.addEventListener("pointermove", function (e) {
        var r = el.getBoundingClientRect();
        var dx = e.clientX - (r.left + r.width / 2);
        var dy = e.clientY - (r.top + r.height / 2);
        xTo(dx * 0.28);
        yTo(dy * 0.28);
        lxTo(dx * 0.12);
        lyTo(dy * 0.12);
      });
      el.addEventListener("pointerleave", function () {
        xTo(0);
        yTo(0);
        lxTo(0);
        lyTo(0);
      });
    });
  }

  /* --------------------------------------------------------------------- */
  function initHeroAnimations() {
    var track = document.getElementById("intro");
    var stage = document.getElementById("hero-stage");
    if (!hasGsap || reduced || !track || !stage) return;

    var q = gsap.utils.selector(stage);

    // Intro — the first five seconds.
    gsap
      .timeline({ defaults: { ease: "power4.out" } })
      .to(q("[data-hero-line]"), { y: 0, duration: 1.2, stagger: 0.1 }, 0.1)
      .from(q("[data-hero-wordmark]"), { opacity: 0, y: 14, duration: 0.9 }, 0.2)
      .from(q("[data-hero-desc]"), { opacity: 0, y: 18, duration: 0.9 }, 0.6)
      .from(q("[data-hero-cta]"), { opacity: 0, y: 18, duration: 0.8, stagger: 0.08 }, 0.8)
      .from(q("[data-hero-asset]"), { opacity: 0, scale: 0.82, rotate: -8, duration: 1.6 }, 0.3)
      .from(q("[data-hero-hint]"), { opacity: 0, duration: 1 }, 1.4);

    // Scrub — hero → cloud.
    var tl = gsap.timeline({
      scrollTrigger: { trigger: track, start: "top top", end: "bottom bottom", scrub: 0.8 },
      defaults: { ease: "none" }
    });

    tl.to(q("[data-hero-copy]"), { yPercent: -40, opacity: 0, duration: 0.35 }, 0)
      .to(q("[data-hero-hint]"), { opacity: 0, duration: 0.1 }, 0)
      .to(q("[data-hero-asset]"), { xPercent: -18, yPercent: -28, scale: 0.5, rotate: 14, duration: 0.7 }, 0)
      .to(q("[data-hero-asset-glow]"), { scale: 1.6, opacity: 0.9, duration: 0.7 }, 0)
      .fromTo(
        q("[data-cloud-word]"),
        { yPercent: 120, opacity: 0 },
        { yPercent: 0, opacity: 1, duration: 0.3, stagger: 0.08 },
        0.28
      )
      .fromTo(
        q("[data-cloud-meta]"),
        { y: 30, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.25, stagger: 0.05 },
        0.62
      )
      .fromTo(q("[data-cloud-ring]"), { scale: 0.4, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.5 }, 0.3);
  }

  /* --------------------------------------------------------------------- */
  function initPinnedSections() {
    var track = document.getElementById("environment");
    var stage = document.getElementById("env-stage");
    if (!hasGsap || reduced || !track || !stage) return;

    var q = gsap.utils.selector(stage);
    var states = q("[data-env-state]");
    var headings = q("[data-env-heading]");
    var dots = q("[data-env-dot]");
    var count = states.length || 3;

    gsap.set(states.slice(1), { autoAlpha: 0 });
    gsap.set(headings.slice(1), { autoAlpha: 0, y: 26 });
    gsap.set(q("[data-env-line]"), { autoAlpha: 0, x: -8 });
    gsap.set(dots.slice(1), { scaleX: 0 });
    gsap.set(q("[data-env-copy]"), { autoAlpha: 0, y: 16 });

    var tl = gsap.timeline({
      scrollTrigger: { trigger: track, start: "top top", end: "bottom bottom", scrub: 0.7 },
      defaults: { ease: "none" }
    });

    tl.fromTo(
      q("[data-env-window]"),
      { yPercent: 12, scale: 0.94, rotateX: 8 },
      { yPercent: 0, scale: 1, rotateX: 0, duration: 0.15 },
      0
    );

    var seg = 1 / count;
    states.forEach(function (state, i) {
      var start = i * seg;
      var lines = state.querySelectorAll("[data-env-line]");
      tl.to(lines, { autoAlpha: 1, x: 0, duration: 0.05, stagger: 0.035 }, start + 0.02);
      if (dots[i]) {
        tl.to(dots[i], { scaleX: 1, backgroundColor: "oklch(0.78 0.13 225)", duration: 0.05 }, start);
      }
      if (i > 0) {
        tl.to(states[i - 1], { autoAlpha: 0, y: -20, duration: 0.04 }, start - 0.05);
        tl.to(states[i], { autoAlpha: 1, duration: 0.05 }, start);
        tl.to(headings[i - 1], { autoAlpha: 0, y: -26, duration: 0.04 }, start - 0.05);
        tl.to(headings[i], { autoAlpha: 1, y: 0, duration: 0.07 }, start);
      }

    });

    tl.fromTo(
      q("[data-env-asset]"),
      { yPercent: 70, xPercent: 20, rotate: 10, scale: 0.7, autoAlpha: 0 },
      { yPercent: 0, xPercent: 0, rotate: 0, scale: 1, autoAlpha: 1, duration: 0.45 },
      seg * 0.35
    );
    tl.to(q("[data-env-window]"), { xPercent: -6, duration: 0.3 }, seg * 2);
    tl.to(q("[data-env-copy]"), { autoAlpha: 1, y: 0, duration: 0.15 }, seg * 2.2);
  }

  /* --------------------------------------------------------------------- */
  function initParallax() {
    if (!hasGsap || reduced) return;

    // Slow parallax on the oversized "<2s" stat block.
    var stat = document.querySelector("[data-big-stat]");
    if (stat) {
      gsap.fromTo(
        stat,
        { yPercent: 12 },
        {
          yPercent: -12,
          ease: "none",
          scrollTrigger: { trigger: "#built", start: "top bottom", end: "bottom top", scrub: true }
        }
      );
    }

    // Halo drift behind the closing scene.
    var halo = document.querySelector("[data-begin-halo]");
    if (halo) {
      gsap.fromTo(
        halo,
        { yPercent: 15, scale: 0.9 },
        {
          yPercent: -10,
          scale: 1.08,
          ease: "none",
          scrollTrigger: { trigger: "#begin", start: "top bottom", end: "bottom top", scrub: true }
        }
      );
    }

    // Pointer-driven depth layers (desktop only).
    if (!finePointer) return;
    var layers = Array.prototype.slice.call(document.querySelectorAll("[data-depth]"));
    if (!layers.length) return;
    var setters = layers.map(function (el) {
      return {
        depth: Number(el.dataset.depth || 0),
        x: gsap.quickTo(el, "x", { duration: 1.4, ease: "power3.out" }),
        y: gsap.quickTo(el, "y", { duration: 1.4, ease: "power3.out" })
      };
    });
    window.addEventListener(
      "pointermove",
      function (e) {
        var nx = e.clientX / window.innerWidth - 0.5;
        var ny = e.clientY / window.innerHeight - 0.5;
        setters.forEach(function (s) {
          s.x(nx * s.depth * 40);
          s.y(ny * s.depth * 40);
        });
      },
      { passive: true }
    );
  }

  /* --------------------------------------------------------------------- */
  function initReveals() {
    if (!hasGsap || reduced) return;

    gsap.to("[data-title-line]", {
      y: 0,
      duration: 1.1,
      ease: "power4.out",
      stagger: 0.1,
      scrollTrigger: { trigger: "[data-title]", start: "top 80%" }
    });

    document.querySelectorAll("[data-row]").forEach(function (row) {
      gsap
        .timeline({ scrollTrigger: { trigger: row, start: "top 85%", end: "top 45%", scrub: 0.6 } })
        .fromTo(row.querySelector("[data-row-line]"), { scaleX: 0 }, { scaleX: 1, ease: "none" }, 0)
        .fromTo(row.querySelector("[data-row-body]"), { y: 40, opacity: 0 }, { y: 0, opacity: 1 }, 0)
        .fromTo(row.querySelector("[data-row-stat]"), { x: 40, opacity: 0 }, { x: 0, opacity: 1 }, 0.1);
    });

    gsap.to("[data-begin-line]", {
      y: 0,
      duration: 1.1,
      ease: "power4.out",
      stagger: 0.1,
      scrollTrigger: { trigger: "#begin", start: "top 75%" }
    });

    gsap.from("[data-begin-cta]", {
      y: 24,
      opacity: 0,
      duration: 0.9,
      ease: "power3.out",
      stagger: 0.08,
      scrollTrigger: { trigger: "#begin", start: "top 65%" }
    });
  }

  /* --------------------------------------------------------------------- */
  function init() {
    initMotionPreferences();
    initNavigation();
    initScrollProgress();
    initCursorEffects();
    initParallax();
    if (hasGsap) {
      // Revert desktop timelines on rotation/resizing; compact screens use normal document flow.
      gsap.matchMedia().add({desktop:'(min-width:1024px) and (min-height:650px)', compact:'(max-width:1023px), (max-height:649px)', motion:'(prefers-reduced-motion:reduce)'}, function(context) {
        reduced = !context.conditions.desktop || context.conditions.motion;
        document.documentElement.classList.toggle('reduce-motion',reduced);
        document.querySelector('.cloud-copy')?.setAttribute('aria-hidden',String(!reduced));
        if (!reduced) {
          initSmoothScroll();
          initHeroAnimations();
          initPinnedSections();
          initReveals();
        }
        return function() { if(scrollTicker){gsap.ticker.remove(scrollTicker);scrollTicker=null;} if(lenis){lenis.destroy();lenis=null;} };
      });
    } else document.documentElement.classList.add('reduce-motion');
    if (hasGsap) {
      ScrollTrigger.refresh();
      window.addEventListener("load", function () {
        ScrollTrigger.refresh();
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
