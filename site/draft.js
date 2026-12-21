// Runs before first paint on the home page, so the load sequence starts at draft 1 and never shows draft 16 first.
// site.js (drafts) plays the rest and owns the rules for when it does not play.
if (!/[?&](rec|draft)\b/.test(location.search) && !matchMedia("(prefers-reduced-motion: reduce)").matches) document.documentElement.dataset.draft = "1";
