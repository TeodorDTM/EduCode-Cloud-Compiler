/* ==========================================================================
   EduCode Cloud Compiler — auth-ui.js
   VISUAL LAYER ONLY.

   This file handles animations, screen switching, back navigation, password
   visibility, the registration progress indicator, the informative password
   strength meter and the loading / error / success visual states.

   It performs NO authentication: no fetch/XHR, no OAuth, no tokens, no
   sessions, no storage of credentials, no redirects after a fake success.
   Real authentication is added separately by wiring the documented element
   IDs and the window.AuthUI helpers below.
   ========================================================================== */

(function () {
  "use strict";

  /* --------------------------- Configuration --------------------------- */

  var SCREENS = [
    "screen-login",
    "screen-register-1",
    "screen-register-2",
    "screen-verify",
    "screen-forgot",
    "screen-reset-verify",
    "screen-new-password",
  ];

  // Where the Back control returns to, purely for navigation of the UI.
  var BACK_TARGET = {
    "screen-register-1": "screen-login",
    "screen-register-2": "screen-register-1",
    "screen-verify": "screen-login",
    "screen-forgot": "screen-login",
    "screen-reset-verify": "screen-forgot",
    "screen-new-password": "screen-reset-verify",
  };

  var STEP_LABEL = {
    "screen-login": "",
    "screen-register-1": "STEP 01 / 02",
    "screen-register-2": "STEP 02 / 02",
    "screen-verify": "VERIFICATION",
    "screen-forgot": "RECOVERY",
    "screen-reset-verify": "RECOVERY",
    "screen-new-password": "RECOVERY",
  };

  var STRENGTH_LABEL = ["—", "WEAK", "FAIR", "GOOD", "STRONG"];

  /* ------------------------------ Helpers ------------------------------ */

  var $ = function (id) {
    return document.getElementById(id);
  };
  var all = function (sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  };

  var reduceMotion =
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var isTouch =
    window.matchMedia && window.matchMedia("(hover: none), (pointer: coarse)").matches;
  var gsapReady = function () {
    return typeof window.gsap !== "undefined" && !reduceMotion;
  };

  var panel = document.querySelector("[data-panel]");
  var backContainer = $("back-btn-container");
  var backBtn = $("back-btn");
  var stepLabel = $("panel-step");
  var currentScreen = "screen-login";

  /* ------------------------- Screen management ------------------------- */

  function setInert(screen, inactive) {
    // Keep inactive screens out of the tab order.
    all("input, button, a, select, textarea", screen).forEach(function (el) {
      if (inactive) {
        el.setAttribute("tabindex", "-1");
      } else {
        el.removeAttribute("tabindex");
      }
    });
  }

  function animateIn(screen) {
    var blocks = all(".screen-head, .social-row, .divider, .progress, form, .screen-foot", screen);
    if (!gsapReady()) {
      blocks.forEach(function (el) {
        el.style.opacity = "";
        el.style.transform = "";
      });
      return;
    }
    window.gsap.fromTo(
      blocks,
      { opacity: 0, y: 14 },
      { opacity: 1, y: 0, duration: 0.5, ease: "power3.out", stagger: 0.05, clearProps: "all" },
    );
  }

  function updateChrome(screenId) {
    var target = BACK_TARGET[screenId];
    if (backContainer) backContainer.hidden = !target;
    if (stepLabel) stepLabel.textContent = STEP_LABEL[screenId] || "";
    updateProgress(screenId);
  }

  function updateProgress(screenId) {
    var step = screenId === "screen-register-2" ? 2 : screenId === "screen-register-1" ? 1 : 0;
    all(".progress").forEach(function (bar) {
      all("[data-progress-dot]", bar).forEach(function (dot) {
        dot.classList.toggle("is-active", Number(dot.getAttribute("data-progress-dot")) <= step);
      });
      var fill = bar.querySelector("[data-progress-fill]");
      if (fill) fill.style.width = step >= 2 ? "100%" : "0%";
    });
  }

  function showScreen(screenId) {
    if (SCREENS.indexOf(screenId) === -1) return;
    var next = $(screenId);
    if (!next) return;

    SCREENS.forEach(function (id) {
      var el = $(id);
      if (!el) return;
      var isActive = id === screenId;
      el.classList.toggle("active", isActive);
      setInert(el, !isActive);
    });

    currentScreen = screenId;
    // Each new step starts at the top of the independently scrolling panel.
    if (panel) panel.scrollTop = 0;
    updateChrome(screenId);
    animateIn(next);

    // Move focus to the screen heading for screen-reader users.
    var heading = next.querySelector(".screen-title");
    if (heading) {
      heading.setAttribute("tabindex", "-1");
      try {
        heading.focus({ preventScroll: true });
      } catch (e) {
        heading.focus();
      }
    }
  }

  /* ------------------------ Loading / messages ------------------------ */

  function setLoading(buttonId, isLoading) {
    var btn = $(buttonId);
    if (!btn) return;
    if (isLoading) {
      btn.setAttribute("aria-busy", "true");
      btn.disabled = true;
    } else {
      btn.removeAttribute("aria-busy");
      btn.disabled = false;
    }
  }

  function setError(containerId, message) {
    var box = $(containerId);
    if (!box) return;
    box.textContent = message == null ? "" : String(message);
    box.classList.toggle("is-visible", !!box.textContent);
    box.classList.remove("success-msg");
    box.classList.add("error-msg");
  }

  function setSuccess(containerId, message) {
    var box = $(containerId);
    if (!box) return;
    box.textContent = message == null ? "" : String(message);
    box.classList.remove("error-msg");
    box.classList.add("success-msg");
    box.classList.toggle("is-visible", !!box.textContent);
  }

  function clearErrors() {
    all(".error-msg, .success-msg").forEach(function (box) {
      box.textContent = "";
      box.classList.remove("is-visible", "success-msg");
      box.classList.add("error-msg");
    });
    all("input[aria-invalid]").forEach(function (input) {
      input.removeAttribute("aria-invalid");
    });
  }

  function setEmailDisplay(elementId, email) {
    var el = $(elementId);
    if (!el) return;
    el.textContent = email == null ? "" : String(email);
  }

  /* -------------------------- Password reveal ------------------------- */

  all("[data-toggle-password]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var input = $(btn.getAttribute("data-toggle-password"));
      if (!input) return;
      var show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.setAttribute("aria-pressed", show ? "true" : "false");
      btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
      input.focus();
    });
  });

  /* ------------------------- Password strength ------------------------ */

  function scorePassword(value) {
    if (!value) return 0;
    var score = 0;
    if ([...value].length < 12) return 1;
    if (value.length >= 12) score++;
    if (value.length >= 20) score++;
    if (/[A-Z]/.test(value) && /[a-z]/.test(value)) score++;
    if (/\d/.test(value) && /[^A-Za-z0-9]/.test(value)) score++;
    return Math.min(score, 4);
  }

  all("[data-strength-input]").forEach(function (input) {
    var field = input.closest(".field");
    var meter = field && field.querySelector("[data-strength]");
    if (!meter) return;
    var label = meter.querySelector("[data-strength-label]");
    var checklist=document.createElement('ul');
    checklist.className='password-checklist';checklist.hidden=true;
    checklist.id=input.id+'-requirements';input.setAttribute('aria-describedby',checklist.id);
    var items=PasswordPolicy.rules.map(function(rule){var item=document.createElement('li');item.textContent=rule.label;checklist.appendChild(item);return item;});
    meter.hidden=true;meter.style.display='none';field.appendChild(checklist);
    input.addEventListener("input", function () {
      checklist.hidden=!input.value.length;
      PasswordPolicy.rules.forEach(function(rule,i){items[i].classList.toggle('is-met',rule.test(input.value));});
      var level = scorePassword(input.value);
      meter.setAttribute("data-level", String(level));
      if (label) label.textContent = STRENGTH_LABEL[level];
    });
  });

  /* --------------------------- Code inputs ---------------------------- */

  all("[data-code-input]").forEach(function (input) {
    var wrap = input.closest(".code-field");
    var cells = wrap ? all(".code-cell", wrap) : [];

    function paint() {
      var len = input.value.length;
      cells.forEach(function (cell, i) {
        cell.textContent=input.value[i]||'';
        cell.classList.toggle("is-filled", i < len);
        cell.classList.toggle("is-next", i === len);
      });
    }

    input.addEventListener("input", function () {
      var digits = input.value.replace(/\D/g, "").slice(0, 6);
      if (digits !== input.value) input.value = digits;
      paint();
    });
    input.addEventListener('paste',function(event){
      var text=event.clipboardData && event.clipboardData.getData('text');
      if(typeof text!=='string')return;
      event.preventDefault();input.value=text.replace(/\D/g,'').slice(0,6);
      input.dispatchEvent(new Event('input',{bubbles:true}));
    });
    input.addEventListener("focus", function () {
      if (wrap) wrap.classList.add("is-focus");
      paint();
    });
    input.addEventListener("blur", function () {
      if (wrap) wrap.classList.remove("is-focus");
    });
    paint();
  });

  /* ------------------------ UI navigation wiring ---------------------- */

  all("[data-goto-screen]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      clearErrors();
      showScreen(btn.getAttribute("data-goto-screen"));
    });
  });

  if (backBtn) {
    backBtn.addEventListener("click", function () {
      var target = BACK_TARGET[currentScreen];
      if (target) {
        clearErrors();
        showScreen(target);
      }
    });
  }

  // Prevent page reloads in this visual preview. No server result is simulated.
  all("form").forEach(function (form) {
    form.addEventListener("submit", function (event) {
      event.preventDefault();
    });
  });

  /* ---------------------------- Animations ---------------------------- */

  function introAnimation() {
    if (!gsapReady()) return;
    var g = window.gsap;
    g.fromTo(
      "[data-reveal-line]",
      { yPercent: 110 },
      { yPercent: 0, duration: 0.9, ease: "power4.out", stagger: 0.08 },
    );
    g.fromTo(
      ".eyebrow, .aside-desc, .aside-terminal, .aside-meta",
      { opacity: 0, y: 18 },
      { opacity: 1, y: 0, duration: 0.7, ease: "power3.out", stagger: 0.07, delay: 0.15, clearProps: "all" },
    );
    if (panel) {
      g.fromTo(
        panel,
        { opacity: 0, y: 26 },
        { opacity: 1, y: 0, duration: 0.8, ease: "power3.out", clearProps: "all" },
      );
    }
    g.to(".aside-glow", {
      scale: 1.12,
      opacity: 0.75,
      duration: 5,
      repeat: -1,
      yoyo: true,
      ease: "sine.inOut",
    });
  }

  function pointerEffects() {
    if (reduceMotion || isTouch) return;

    // Ambient illumination follows the cursor (same idea as the index page).
    window.addEventListener(
      "pointermove",
      function (event) {
        var root = document.documentElement;
        root.style.setProperty("--mx", event.clientX + "px");
        root.style.setProperty("--my", event.clientY + "px");

        if (!gsapReady()) return;
        var cx = event.clientX / window.innerWidth - 0.5;
        var cy = event.clientY / window.innerHeight - 0.5;
        all("[data-parallax]").forEach(function (el) {
          var depth = parseFloat(el.getAttribute("data-parallax")) || 0.4;
          window.gsap.to(el, {
            x: cx * 18 * depth,
            y: cy * 14 * depth,
            duration: 0.9,
            ease: "power3.out",
          });
        });
      },
      { passive: true },
    );

    if (!gsapReady()) return;

    // Moderate magnetic effect — buttons only, never inputs.
    all(".magnetic").forEach(function (btn) {
      var label = btn.querySelector(".btn-label") || btn;
      btn.addEventListener("pointermove", function (event) {
        var r = btn.getBoundingClientRect();
        var mx = (event.clientX - r.left) / r.width - 0.5;
        var my = (event.clientY - r.top) / r.height - 0.5;
        window.gsap.to(btn, { x: mx * 8, y: my * 5, duration: 0.35, ease: "power3.out" });
        window.gsap.to(label, { x: mx * 4, y: my * 3, duration: 0.35, ease: "power3.out" });
      });
      btn.addEventListener("pointerleave", function () {
        window.gsap.to([btn, label], { x: 0, y: 0, duration: 0.5, ease: "elastic.out(1, 0.5)" });
      });
    });
  }

  /* ------------------------------ Startup ----------------------------- */

  function initialScreen() {
    var params = new URLSearchParams(window.location.search);

    // Visual preview only: ?preview=1&screen=screen-verify
    if (params.get("preview") === "1") {
      var requested = params.get("screen");
      if (requested && SCREENS.indexOf(requested) !== -1) return requested;
    }

    var action = (params.get("action") || "").toLowerCase();
    if (action === "register") return "screen-register-1";
    if (action === "forgot") return "screen-forgot";
    return "screen-login";
  }

  SCREENS.forEach(function (id) {
    var el = $(id);
    if (el && !el.classList.contains("active")) setInert(el, true);
  });

  showScreen(initialScreen());
  introAnimation();
  pointerEffects();

  /* -------------------------- Developer API --------------------------- */
  /**
   * window.AuthUI — visual helpers for the developer wiring real auth later.
   *
   *  showScreen(screenId)                switch the visible screen
   *  setLoading(buttonId, isLoading)     spinner + disabled state on a button
   *  setError(containerId, message)      show an error message (textContent)
   *  setSuccess(containerId, message)    show a success message (textContent)
   *  clearErrors()                       clear every message container
   *  setEmailDisplay(elementId, email)   fill verify-/reset-email-display
   *
   * These methods only touch the interface. They never call an API.
   */
  window.AuthUI = {
    screens: SCREENS.slice(),
    showScreen: showScreen,
    setLoading: setLoading,
    setError: setError,
    setSuccess: setSuccess,
    clearErrors: clearErrors,
    setEmailDisplay: setEmailDisplay,
    get currentScreen() {
      return currentScreen;
    },
  };
})();
