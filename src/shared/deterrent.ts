/**
 * Inspect deterrent, loaded on every page of VH360 and NB 360 (via Shell.tsx).
 *
 * This only discourages casual poking: anyone determined can still read what the
 * browser receives. Real protection is server-side; every Convex function checks
 * who is asking (convex/lib/access.ts), so nothing here guards data.
 *
 * Off in `npm run dev`. To turn it off in a deployed build (e.g. to debug UAT),
 * set VITE_ALLOW_INSPECT=true in Vercel and redeploy.
 */

const MESSAGE = "Inspecting this page is disabled.";

function isEditable(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
}

/** F12, Ctrl+Shift+I/J/C/K, Ctrl+U (view source), Ctrl+S, and the Mac Cmd+Option forms. */
function isInspectShortcut(e: KeyboardEvent) {
  const key = e.key.toLowerCase();
  if (e.key === "F12") return true;
  const mod = e.ctrlKey || e.metaKey;
  if (!mod) return false;
  if ((e.shiftKey || e.altKey) && ["i", "j", "c", "k"].includes(key)) return true;
  if (key === "u" || key === "s") return true;
  return false;
}

let overlay: HTMLDivElement | null = null;
function showOverlay(show: boolean) {
  if (show && !overlay) {
    overlay = document.createElement("div");
    overlay.setAttribute("role", "alertdialog");
    overlay.setAttribute("aria-label", MESSAGE);
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:2147483647;display:grid;place-content:center;gap:8px;text-align:center;" +
      "background:rgba(255,255,255,.97);color:#141414;font:500 16px/1.5 Inter,Arial,sans-serif;padding:24px";
    overlay.innerHTML =
      '<strong style="color:#d80000;font-size:20px">Developer tools are not allowed here</strong>' +
      "<span>Close developer tools to keep using this page.</span>";
    document.body.appendChild(overlay);
  } else if (!show && overlay) {
    overlay.remove();
    overlay = null;
  }
}

/**
 * Docked developer tools shrink the page area inside the window. A gap above the
 * threshold is taken as "tools open". Undocked tools are not caught, and a wide
 * browser side panel can trip it; the overlay lifts as soon as the gap closes.
 */
const GAP = 260;
function checkDevtools() {
  if (window.outerWidth === 0 || window.outerHeight === 0) return; // minimised or hidden
  const wide = window.outerWidth - window.innerWidth > GAP;
  const tall = window.outerHeight - window.innerHeight > GAP;
  showOverlay(wide || tall);
}

export function installInspectDeterrent() {
  if (!import.meta.env.PROD || import.meta.env.VITE_ALLOW_INSPECT === "true") return;

  document.addEventListener(
    "contextmenu",
    (e) => {
      if (!isEditable(e.target)) e.preventDefault(); // keep right-click paste in fields
    },
    { capture: true },
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (isInspectShortcut(e)) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    { capture: true },
  );
  document.addEventListener("dragstart", (e) => {
    if ((e.target as HTMLElement | null)?.tagName === "IMG") e.preventDefault();
  });

  const run = () => {
    checkDevtools();
    window.addEventListener("resize", checkDevtools);
    setInterval(checkDevtools, 1000);
  };
  if (document.body) run();
  else document.addEventListener("DOMContentLoaded", run);

  // A warning for anyone who opens the console anyway.
  console.log("%cStop", "color:#d80000;font:700 40px Arial");
  console.log(
    "%cThis is an internal NoBroker Loans tool. Do not paste anything here that someone asked you to; it can give them your access.",
    "font:16px Arial",
  );
}
