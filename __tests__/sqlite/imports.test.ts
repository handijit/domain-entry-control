import { createImportPipeline } from "@handijitcom/data";
import {
  createImportBatchStore,
  importBatchTableSql,
  openDatabase,
} from "@handijitcom/data/node";
import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import { describe, expect, test, vi } from "vitest";

import type { EntryImportRequest, PointId } from "../../lib/index";
import type { EntryUndoEntry, ImportRow } from "../../lib/sqlite";
import {
  createEntryControlService,
  migrateEntryControlSchema,
} from "../../lib/sqlite";
import { person, refusal, setup } from "../support/gate";

const REQUEST: EntryImportRequest = {
  kind: "entrycontrol.pass_log",
  fileName: "terminal.csv",
};
const row = (code: string, time: string, more: ImportRow = {}): ImportRow => ({
  code,
  date: "11.11.2026",
  time,
  ...more,
});

describe("a terminal's pass file", () => {
  test("rows become passes once; a preview writes nothing; an undo reverses them", () => {
    const matchSession = vi.fn(() => null);
    const w = setup({ matchSession });
    const point = w.point();
    w.card("1");
    const { process, undo, kind, fields } = w.service.imports.passLog;
    expect([kind, fields.length]).toEqual([REQUEST.kind, 6]);
    const request = { ...REQUEST, pointId: point.id };
    const rows = [
      row("1", "09:00", { direction: "Giriş" }),
      row("1", "09:00", { direction: "Giriş" }),
      row("77", "09:05", { direction: "Giriş", result: "Ret" }),
    ];
    expect(process(request, rows, false)).toMatchObject({
      report: {
        createCount: 2,
        updateCount: 0,
        skipCount: 1,
        warningCount: 1,
        errorCount: 0,
        issues: [{ row: 3, field: "date", severity: "warning" }],
      },
      undo: [],
    });
    expect(w.count("entrycontrol_pass")).toBe(0);
    const first = process(request, rows, true);
    const [denied, allowed] = w.service.passes.list({ source: "file" });
    expect(allowed).toMatchObject({
      subject: person(1),
      passedAt: "2026-11-11T06:00:00.000Z",
      decision: "allow",
      warnings: [],
      consumption: null,
    });
    expect(denied).toMatchObject({
      subject: null,
      reason: "device_denied",
      message: "Cihaz reddetti.",
    });
    expect(matchSession).toHaveBeenCalledTimes(1);
    expect(process(request, rows, true).report).toMatchObject({
      createCount: 0,
      skipCount: 3,
    });
    for (const entry of first.undo)
      expect(undo(entry)).toEqual({ done: 1, skipped: [] });
    expect(undo(first.undo[0] as never)).toEqual({
      done: 0,
      skipped: [{ id: 1, reason: "Bu geçişin ters kaydı zaten yazılmış." }],
    });
    expect(undo({ id: 9, passId: "x" as never }).done).toBe(0);
    // Undone, the same file goes in again.
    expect(process(request, rows, true).report.createCount).toBe(2);
    expect(w.service.gate.insideCount({ at: "2026-11-11T07:00:00.000Z" })).toBe(
      1
    );
  });

  test("a row without a way takes the point's, or the opposite of the holder's last", () => {
    const w = setup();
    const both = w.point();
    w.point("out", "C1");
    w.card("1");
    const { process } = w.service.imports.passLog;
    const request = { ...REQUEST, pointId: both.id };
    const day = [
      row("1", "09:00"),
      row("1", "12:00"),
      row("99", "12:30"),
      row("1", "13:00"),
    ];
    const { report } = process(request, day, true);
    expect(report.issues[0]).toEqual({
      row: 2,
      field: "direction",
      severity: "warning",
      message:
        "Nokta iki yönlü ve dosyada yön yok; satır geçişin yönüne göre giriş ya da çıkış sayıldı.",
    });
    const ways = () =>
      w.service.passes
        .list({ subject: person(1) })
        .map((each) => each.direction)
        .reverse();
    expect(ways()).toEqual(["in", "out", "in"]);
    // The next file starts with rows of the last one: they are left out, and the new row goes on
    // from where they really stood. A refused row moves nobody.
    process(
      request,
      [...day, row("1", "13:30", { result: "ret" }), row("1", "17:00")],
      true
    );
    expect(ways()).toEqual(["in", "out", "in", "out", "out"]);
    // Past the inside window the holder is out, whatever the file forgot.
    process(
      request,
      [
        row("1", "08:00", { date: "12.11.2026" }),
        row("1", "21:00", { date: "12.11.2026" }),
        row("1", "22:00", { date: "12.11.2026", point: "c1" }),
      ],
      true
    );
    expect(ways().slice(5)).toEqual(["in", "in", "out"]);
  });

  test("a row already in the log still says where its holder stood", () => {
    const w = setup();
    const point = w.point();
    w.card("1");
    const { process } = w.service.imports.passLog;
    const request = { ...REQUEST, pointId: point.id };
    const day = [row("1", "09:00"), row("1", "12:00")];
    process(request, day, true);
    process(request, [row("1", "08:00"), ...day, row("1", "12:30")], true);
    expect(
      w.service.passes.list({ from: "2026-11-11T09:30:00.000Z" })
    ).toMatchObject([{ direction: "in" }]);
  });

  test("an unreadable part is an error on its field and nothing of the row is written", () => {
    const w = setup();
    w.point("in");
    const { process } = w.service.imports.passLog;
    const issues = (cells: ImportRow, request = REQUEST) =>
      process({ ...request, firstRowNumber: 5 }, [cells], true).report.issues;
    expect(
      issues({ code: "", result: "?!x", direction: "yan", point: "yok" }).map(
        (each) => [each.row, each.field, each.severity]
      )
    ).toEqual([
      [5, "code", "error"],
      [5, "result", "error"],
      [5, "date", "error"],
      [5, "point", "error"],
      [5, "direction", "error"],
    ]);
    expect(issues(row("1", "09:00"))[0]?.message).toBe(
      "Dosyada nokta sütunu yok. İçe aktarırken dosyanın geldiği noktayı seçin."
    );
    expect(
      issues(row("1", "09:00", { point: "G1", direction: "çıkış" }))[0]?.message
    ).toBe("Bu nokta yalnız giriş içindir.");
    // A code is looked up once a file, however many rows name it.
    expect(
      process(
        REQUEST,
        ["09:00", "10:00"].map((time) => row("1", time, { point: "G1" })),
        false
      ).report.createCount
    ).toBe(2);
    expect(w.count("entrycontrol_pass")).toBe(0);
    expect(
      refusal(() => process({ ...REQUEST, pointId: "x" as PointId }, [], true))
        .code
    ).toBe("NOT_FOUND");
    for (const wrong of [null, 5] as never[])
      expect(() => process(wrong, [], true)).toThrow(TypeError);
  });

  test("runs in data's import pipeline: preview, batch and undo", () => {
    const db = openDatabase({
      path: ":memory:",
      migrations: [
        {
          version: 1,
          name: "entry-control",
          up: (raw) => {
            migrateDataTables(raw);
            migrateEntryControlSchema(raw);
            raw.exec(importBatchTableSql());
          },
        },
      ],
    });
    const service = createEntryControlService(
      createDataContext(db.raw, { transaction: db.transaction })
    );
    const { process, undo } = service.imports.passLog;
    const pipeline = createImportPipeline({
      db,
      process,
      undo,
      batches: createImportBatchStore<EntryUndoEntry>(db),
    });
    const point = service.points.save({
      id: null,
      code: "G1",
      name: "Giriş",
      kind: "terminal",
      direction: "in",
    });
    const request = { ...REQUEST, pointId: point.id };
    const rows = [row("1", "09:00"), row("2", "09:01")];
    expect(pipeline.preview(request, rows).createCount).toBe(2);
    expect(service.passes.list()).toEqual([]);
    expect(pipeline.commit(request, rows)).toMatchObject({ ok: true });
    expect(service.passes.list()).toHaveLength(2);
    expect(pipeline.undoBatch(1)).toEqual({ done: 2, skipped: [] });
    expect(service.gate.insideCount({ at: "2026-11-11T07:00:00.000Z" })).toBe(
      0
    );
  });
});
