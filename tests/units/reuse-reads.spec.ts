import { writeFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import * as api from "../../src/api.js";
import * as report from "../../src/domain/report.js";
import { ObjectStore } from "../../src/evidence/cas.js";
import { Store } from "../../src/store/store.js";
import { makeCtx, prepareDrill } from "../helpers/drill.js";
import { registerTmpCleanup } from "../helpers/tmp.js";

registerTmpCleanup();

it("checks each matching run once, reports the newest rejection and rechecks evidence on the next call", async () => {
  const ctx = makeCtx();
  const { bare } = prepareDrill();
  const older = await api.createDrill(ctx, bare); // unfinished, UNKNOWN
  const recent = await api.run(ctx, bare); // no host opt-in, FAIL
  const evidence = vi.spyOn(Store.prototype, "evidence");
  try {
    expect(await api.checkReuse(ctx, bare)).toMatchObject({
      reusable: false, reason: "PRIOR_NOT_ACCEPTED", run_id: recent.run_id, verdict: "FAIL"
    });
    expect(evidence.mock.calls).toEqual([[recent.run_id], [older.run_id]]);

    const detail = await api.getReport(ctx, { runId: recent.run_id });
    const manifest = detail.evidence.find((e) => e.kind === "manifest")!;
    writeFileSync(new ObjectStore(ctx.storeDir).pathFor(manifest.sha256), "corrupt");
    expect(await api.checkReuse(ctx, bare)).toMatchObject({ reusable: false, run_id: recent.run_id, verdict: "UNKNOWN" });
  } finally {
    evidence.mockRestore();
  }
});

it("keeps scanning beyond the newest rejection for a reusable run", async () => {
  const ctx = makeCtx();
  const { bare } = prepareDrill();
  const older = await api.createDrill(ctx, bare);
  await api.createDrill(ctx, bare);
  // Exercise only the selection rule. No live runner or human receipt is involved.
  const derive = report.deriveVerdict;
  const verdicts = vi.spyOn(report, "deriveVerdict").mockImplementation((store, drill, check) => {
    const result = derive(store, drill, check);
    return drill.id === older.run_id ? { ...result, verdict: "INDEPENDENT_PASS" } : result;
  });
  try {
    expect(await api.checkReuse(ctx, bare)).toMatchObject({ reusable: true, reason: "REUSABLE", run_id: older.run_id });
  } finally {
    verdicts.mockRestore();
  }
});
