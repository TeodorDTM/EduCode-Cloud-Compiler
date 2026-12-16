export const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const connection = navigator.connection;
const memory = navigator.deviceMemory;
const cores = navigator.hardwareConcurrency;

export function staticOnly() {
  return reduced.matches || connection?.saveData || /(^|-)2g$/.test(connection?.effectiveType)
    || memory <= 2 || cores <= 2 || !window.IntersectionObserver || !window.ResizeObserver;
}

// Two rAFs guarantee a paint opportunity before idle work. Never allocate a
// context in this probe: auth is CSS-only, and slow clients stop here.
export async function chooseTier(cancelled) {
  const next = () => new Promise(resolve => requestAnimationFrame(resolve));
  if (staticOnly()) return "C";
  await next();
  await next();
  await new Promise(resolve => {
    if (window.requestIdleCallback) requestIdleCallback(resolve, { timeout: 900 });
    else setTimeout(resolve, 50);
  });
  const start = await next();
  let elapsed;
  for (let i=0; i<12; i++) {
    if (cancelled() || document.hidden || staticOnly()) return "C";
    elapsed = (await next()) - start;
    if (elapsed > 460) return "C";
  }
  const fps = 12000 / elapsed;
  return fps >= 50 && memory >= 8 && cores >= 6 ? "A" : "B";
}

// Consecutive bad windows, not a single shader compile or a delayed tab.
export function governor() {
  let total = 0, count = 0, slow = 0;
  return (tier, ms) => {
    total += ms;
    count++;
    if (total < 1300) return tier;
    const fps = count * 1000 / total;
    slow = fps < (tier === "A" ? 36 : 22) ? slow + 1 : 0;
    count = total = 0;
    if (slow < 2) return tier;
    slow = 0;
    return tier === "A" ? "B" : "C";
  };
}
