import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import * as api from "../../src/api.js";
import { buildReport } from "../../src/domain/report.js";
import { Store } from "../../src/store/store.js";
import { makeCtx, prepareDrill } from "../helpers/drill.js";
import { makeTmp, registerTmpCleanup } from "../helpers/tmp.js";

registerTmpCleanup();

it.each([false, true])("reads report rows once and checks evidence anew (imported=%s)", async (imported) => {
  const source = makeCtx();
  // No host execution. A rejected preflight still produces a real drill, steps and evidence.
  const run = await api.run(source, prepareDrill().bare);
  const ctx = imported ? makeCtx() : source;
  if (imported) {
    const bundlePath = join(makeTmp(), "run.hcb");
    await api.exportBundle(source, { runId: run.run_id, outPath: bundlePath });
    await api.importBundle(ctx, { bundlePath });
  }
  const clock = ctx.clock!;
  const store = Store.open(ctx.storeDir, { nowIso: clock.nowIso, newId: () => ctx.ids!.uuid() });
  try {
    const prepare = vi.spyOn(store.db, "prepare");
    const report = () => buildReport(store, clock, run.run_id, "NOT_CHECKED");
    const first = report();
    const queries = prepare.mock.calls.map(([sql]) => sql);
    expect(queries.filter((sql) => /^SELECT/i.test(sql))).toHaveLength(imported ? 7 : 6);
    expect(first.claimed_verdict).toEqual(imported ? { ...run.verdict, binding_check: "NOT_CHECKED" } : null);
    expect(first.verdict.reasons[0]?.code).toBe(imported ? "IMPORT_UNAUTHENTICATED" : "PREFLIGHT_REJECTED");

    if (!imported) {
      const late = await api.recordIntervention(source, { runId: run.run_id, actorRef: "builder", reason: "late note", stepKey: "install" });
      const cleanup = store.latestCleanup(run.run_id)!;
      store.insertCleanup({ ...cleanup, seq: cleanup.seq + 1, id: ctx.ids!.uuid(), note: "checked again" });
      const next = report();
      expect(next.steps.find((s) => s.step_key === "install")?.intervention_ids).toEqual([late.id]);
      expect(next.cleanup.note).toBe("checked again");
    }

    const manifest = first.evidence.find((e) => e.kind === "manifest")!;
    writeFileSync(store.objects.pathFor(manifest.sha256), "corrupt");
    expect(report().verdict.reasons[0]?.code).toBe("EVIDENCE_UNVERIFIABLE");
    expect(store.evidenceProblems(run.run_id).map((p) => p.id)).toEqual([manifest.id]);
  } finally {
    store.close();
  }
});
