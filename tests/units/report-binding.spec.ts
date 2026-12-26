import { expect, it, vi } from "vitest";
import * as api from "../../src/api.js";
import { Store } from "../../src/store/store.js";
import { makeCtx, prepareDrill } from "../helpers/drill.js";
import { registerTmpCleanup } from "../helpers/tmp.js";

registerTmpCleanup();

it("loads the drill once per report even when checking the current binding", async () => {
  const ctx = makeCtx();
  const { bare } = prepareDrill();
  const changed = prepareDrill({ runbook: "A different runbook" }).bare;
  const { run_id: runId } = await api.createDrill(ctx, bare);
  const reads = vi.spyOn(Store.prototype, "getDrill");
  try {
    const plain = await api.getReport(ctx, { runId });
    const match = await api.getReport(ctx, { runId, currentInputs: bare });
    const mismatch = await api.getReport(ctx, { runId, currentInputs: changed });
    expect(plain.verdict.binding_check).toBe("NOT_CHECKED");
    expect(match.verdict.binding_check).toBe("MATCH");
    expect(mismatch.verdict.binding_check).toBe("MISMATCH");
    expect(mismatch.verdict.reasons[0]?.code).toBe("STALE_BINDING");
    expect(mismatch.binding).toEqual(plain.binding);
    expect(reads.mock.calls).toEqual([[runId], [runId], [runId]]);
    await expect(api.getReport(ctx, { runId: "unknown", currentInputs: bare })).rejects.toMatchObject({ code: "NOT_FOUND" });
  } finally {
    reads.mockRestore();
  }
});
