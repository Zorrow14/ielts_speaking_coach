/**
 * Browser entry for the hydrated progress fixture: mounts the REAL
 * ProgressCharts into #fixture-root so Chart.js actually draws (criterion A5,
 * legend and tick measurements). Synthetic data only. Bundled by esbuild into
 * `.sweep/fixtures/js/progress.js`; never imported by the app.
 */
import { createRoot } from "react-dom/client";
import ProgressCharts from "@/components/ProgressCharts";
import { ACTIVITY, PROMPT_WINDOWS, SERIES } from "../data";

const mount = document.getElementById("fixture-root");
if (mount) {
  createRoot(mount).render(
    <ProgressCharts series={SERIES} activity={ACTIVITY} promptVersions={PROMPT_WINDOWS} />,
  );
}
