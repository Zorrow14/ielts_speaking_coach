/**
 * Browser entry for the retry-comparison fixture: mounts the REAL
 * RetryComparison into #fixture-root. The component fetches
 * /api/compare/<id>; here `window.fetch` is replaced, in this page only, by a
 * function that answers with synthetic JSON and never touches the network.
 * (The sweep also aborts every /api/ request, as a second line of defence.)
 * Bundled by esbuild into `.sweep/fixtures/js/retry.js`; never imported by the app.
 */
import { createRoot } from "react-dom/client";
import RetryComparison from "@/components/RetryComparison";
import { RETRY_COMPARISON } from "../data";

window.fetch = async () =>
  new Response(JSON.stringify(RETRY_COMPARISON), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const mount = document.getElementById("fixture-root");
if (mount) {
  createRoot(mount).render(<RetryComparison answerId={RETRY_COMPARISON.latest.answerId} />);
}
