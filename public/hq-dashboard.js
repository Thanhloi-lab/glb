/**
 * hq-dashboard.js — Compatibility shim for modularized HQ Dashboard ES modules (/js/app-main.js).
 */
import('/js/app-main.js').catch((err) => {
  console.error('[GLB Dashboard] Failed to load /js/app-main.js:', err);
});
