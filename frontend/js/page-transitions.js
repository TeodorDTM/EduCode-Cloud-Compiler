/* Loaded synchronously in <head>, before the incoming page's first paint.
   Navigation stays entirely native, including the workspace's draft guard. */
(() => {
    'use strict';
    const root = document.documentElement;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

    function crossesWorkspace(from, to) {
        try {
            const previous = new URL(from, location.href);
            const next = new URL(to, location.href);
            if (previous.origin !== location.origin || next.origin !== location.origin) return false;
            const workspacePage = url => url.pathname.endsWith('/workspace');
            return workspacePage(previous) !== workspacePage(next);
        } catch { return false; }
    }

    function styleTransition(transition) {
        root.classList.add('workspace-transition');
        const cleanup = () => root.classList.remove('workspace-transition');
        transition.finished.then(cleanup, cleanup);
    }

    window.addEventListener('pageswap', event => {
        if (!event.viewTransition) return;
        const destination = event.activation?.entry?.url;
        if (!destination || reducedMotion.matches || !crossesWorkspace(location.href, destination)) {
            event.viewTransition.skipTransition();
            return;
        }
        styleTransition(event.viewTransition);
    });

    window.addEventListener('pagereveal', event => {
        if (!event.viewTransition) return;
        if (reducedMotion.matches) event.viewTransition.skipTransition();
        else styleTransition(event.viewTransition);
    });

    const supportsNavigationTransitions = 'onpageswap' in window && 'onpagereveal' in window &&
        typeof CSSViewTransitionRule !== 'undefined';
    if (supportsNavigationTransitions) return;

    // A canceled beforeunload or opening a new tab never fires pagehide here.
    // The per-tab marker records only a completed departure, with a short TTL.
    const markerKey = 'educode_sidebar_departure';
    let arrivalTimer;
    function clearArrival() {
        clearTimeout(arrivalTimer);
        root.classList.remove('workspace-arrival');
    }
    function arrive() {
        clearArrival();
        try {
            const marker = JSON.parse(sessionStorage.getItem(markerKey));
            sessionStorage.removeItem(markerKey);
            if (!marker || reducedMotion.matches || Date.now() - marker.time > 15000 ||
                !crossesWorkspace(marker.url, location.href)) return;
            root.classList.add('workspace-arrival');
            arrivalTimer = setTimeout(clearArrival, 350);
        } catch { /* Storage restrictions must never prevent navigation. */ }
    }
    window.addEventListener('pageshow', arrive);
    window.addEventListener('pagehide', () => {
        clearArrival();
        if(window.EduPrivacy?.leaving)return;
        try { sessionStorage.setItem(markerKey, JSON.stringify({ url: location.origin+location.pathname, time: Date.now() })); }
        catch { /* No animation when session storage is unavailable. */ }
    });
})();
