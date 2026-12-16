import { backlights } from "./glass-lights.js";
import { chooseTier, reduced, staticOnly } from "./glass-quality.js";

let stop, version = 0;
async function syncLights() {
  const id = ++version;
  stop?.();
  document.documentElement.dataset.tier = "C";
  if (staticOnly() || document.hidden) return;
  const tier = await chooseTier(() => id !== version);
  if (version !== id || staticOnly() || tier === "C") return;
  document.documentElement.dataset.tier = tier;
  stop = backlights({ x: 0, y: 0 });
}
reduced.addEventListener?.("change", syncLights);
navigator.connection?.addEventListener("change", syncLights);
document.addEventListener("visibilitychange", syncLights);
syncLights();
