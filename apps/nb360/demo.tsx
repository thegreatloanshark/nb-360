/**
 * The demo's one page: starts NB 360's Worker inside the browser, then shows NB 360, VH360 or the DSA help desk,
 * for whoever the demo bar is viewing as. Switching person reloads the page; the data stays.
 */
import { startDemoBackend } from "../../src/shared/demoBackend";
import { persona, setPersona } from "../../src/shared/demo";

await startDemoBackend();
const p = persona() ?? setPersona({ kind: "staff", email: "kavya.menon@demo.nb360" });
if (p.kind === "vh") await import("./vh");
else if (p.kind === "dsa") await import("./dsa");
else await import("./main");
