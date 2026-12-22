import { DatabaseSync } from "node:sqlite";

import {
  createDataContext,
  exportDataArchive,
  initCompany,
  migrateDataTables,
  restoreDataArchive,
} from "@handijitcom/data/sqlite";
import { describe, expect, test } from "vitest";

import {
  createEntryControlService,
  ENTRY_CONTROL_MODULE,
  ENTRY_CONTROL_SCHEMA_SQL,
  ENTRY_CONTROL_SCHEMA_STEPS,
  ENTRY_CONTROL_SCHEMA_VERSION,
  ENTRY_CONTROL_TABLES,
  entryControlSchemaVersion,
  migrateEntryControlSchema,
} from "../../lib/sqlite";
import { person, setup, uuid } from "../support/gate";

describe("the schema", () => {
  test("two steps, idempotent, inside the host's transaction", () => {
    const db = new DatabaseSync(":memory:");
    migrateDataTables(db);
    expect(entryControlSchemaVersion(db)).toBe(0);
    let calls = 0;
    expect(
      migrateEntryControlSchema(db, {
        transaction: (work) => {
          calls += 1;
          return work();
        },
      })
    ).toEqual({ from: 0, to: 2 });
    expect(calls).toBe(1);
    expect(migrateEntryControlSchema(db)).toEqual({ from: 2, to: 2 });
    expect(entryControlSchemaVersion(db)).toBe(ENTRY_CONTROL_SCHEMA_VERSION);
    expect(ENTRY_CONTROL_SCHEMA_STEPS[0]).toBe(ENTRY_CONTROL_SCHEMA_SQL);
  });

  test("the module declares every table with exactly its columns", () => {
    expect(ENTRY_CONTROL_MODULE).toEqual({
      name: "entrycontrol",
      layer: "domain",
      tables: Object.values(ENTRY_CONTROL_TABLES),
      steps: ENTRY_CONTROL_SCHEMA_STEPS,
      after: [],
    });
    const { db } = setup();
    const made = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'entrycontrol_%'"
      )
      .all()
      .map((row) => row.name);
    expect(
      ENTRY_CONTROL_MODULE.tables.map((table) => table.name).sort()
    ).toEqual(made.sort());
    const common = [
      "id",
      "version",
      "created_at",
      "updated_at",
      "deleted_at",
      "search",
    ];
    for (const table of Object.values(ENTRY_CONTROL_TABLES).filter(
      (each) => each.commonColumns
    ))
      expect(
        db
          .prepare(`PRAGMA table_info(${table.name})`)
          .all()
          .map((column) => column.name as string)
          .filter((name) => !common.includes(name))
          .sort()
      ).toEqual(Object.keys(table.columns).sort());
  });

  test("the wall clock is the company's, from the file or the option", () => {
    const { data } = setup();
    initCompany(data, { id: uuid(99), name: "Firma", time_zone: "UTC" });
    const hours: string[] = [];
    const scanIn = (options: { timeZone?: string }) => {
      const service = createEntryControlService(data, {
        ...options,
        repeatSec: () => 0,
        steps: [
          {
            code: "see",
            order: 200,
            check: ({ local }) => {
              hours.push(local.time);
              return null;
            },
          },
        ],
      });
      const point =
        service.points.byCode("G1") ??
        service.points.save({
          id: null,
          code: "G1",
          name: "G",
          kind: "screen",
          direction: "in",
        });
      service.gate.scan({ pointId: point.id, code: "1" });
    };
    createEntryControlService(data).credentials.save({
      id: null,
      kind: "card",
      code: "1",
      contact: person(1),
    });
    scanIn({});
    scanIn({ timeZone: "Asia/Tokyo" });
    expect(hours).toEqual(["07:00", "16:00"]);
  });

  test("an archive carries the whole module to a new file", () => {
    const a = setup({ debt: { of: () => ({ amount: 5 }) } });
    const point = a.point();
    const card = a.card("1");
    const denied = [1, 2].map(() =>
      a.service.gate.scan({ pointId: point.id, code: "1" })
    )[1];
    a.service.gate.override({
      passId: denied?.pass.id as never,
      reason: "İki kişi",
    });
    a.service.credentials.replace(card.id, {
      version: 1,
      reason: "lost",
      code: "2",
    });
    a.card("1", person(2));
    a.service.visits.save({ id: null, visitorName: "Ali" });
    const tables = Object.values(ENTRY_CONTROL_TABLES);
    const b = setup();
    const { conflicts } = restoreDataArchive(
      createDataContext(b.db),
      exportDataArchive(a.data, tables),
      tables
    );
    expect(conflicts).toEqual([]);
    expect(b.service.passes.list()).toEqual(a.service.passes.list());
    expect(b.service.credentials.list()).toEqual(a.service.credentials.list());
    expect(b.service.visits.list()).toEqual(a.service.visits.list());
  });
});

describe("a large history", () => {
  test("the gate reads its indexes, whatever the size of the log", () => {
    const w = setup();
    const point = w.point();
    const cards = Array.from({ length: 200 }, (_, n) =>
      w.card(`K${String(n)}`, person(n))
    );
    // 120,000 passes of 200 members over the last years, written as the log keeps them.
    const insert = w.db.prepare(
      `INSERT INTO entrycontrol_pass (id, version, created_at, updated_at, point_id, credential_id,
         presented_kind, presented_code, subject_type, subject_id, direction, passed_at, decision, source)
       VALUES (?, 1, ?, ?, ?, ?, 'card', 'K', 'party.contact', ?, ?, ?, 'allow', 'live')`
    );
    const start = Date.parse("2023-01-01T00:00:00.000Z");
    w.db.exec("BEGIN");
    for (let n = 0; n < 120_000; n += 1) {
      const at = new Date(start + n * 1_000_000).toISOString();
      const card = cards[n % 200];
      insert.run(
        `0193a3c4-0000-7000-8000-${String(n).padStart(12, "0")}`,
        at,
        at,
        point.id,
        card?.id as string,
        card?.contact?.id as string,
        Math.floor(n / 200) % 2 === 0 ? "in" : "out",
        at
      );
    }
    w.db.exec("COMMIT");
    const timed = (work: () => unknown): number => {
      const from = performance.now();
      for (let round = 0; round < 20; round += 1) work();
      return (performance.now() - from) / 20;
    };
    let n = 0;
    const { gate, passes } = w.service;
    // The limit is the gate's 100 ms; a scan of the whole log would take far more than this.
    expect(
      timed(() =>
        gate.scan({ pointId: point.id, code: `K${String((n += 1))}` })
      )
    ).toBeLessThan(20);
    expect(timed(() => gate.feed())).toBeLessThan(20);
    expect(
      timed(() => passes.list({ subject: person(5), limit: 50 }))
    ).toBeLessThan(20);
    expect(
      timed(() => passes.unknown().length + passes.unknown({ limit: 1 }).length)
    ).toBeLessThan(5);
    const plans = (sql: string): string =>
      w.db
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .all()
        .map((row) => row.detail)
        .join("\n");
    expect(
      plans(
        "SELECT 1 FROM entrycontrol_pass WHERE subject_type = 'a' AND subject_id = 'b' AND by_unit = 0 AND passed_at <= 'c' ORDER BY passed_at DESC, id DESC LIMIT 1"
      )
    ).toContain("entrycontrol_pass_subject_idx");
  }, 30_000);
});
