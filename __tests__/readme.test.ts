import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import { expect, test } from "vitest";

import {
  createEntryControlService,
  migrateEntryControlSchema,
} from "../lib/sqlite";

// The README's quick start, as written there.
test("quick start", () => {
  const db = new DatabaseSync(":memory:");
  migrateDataTables(db);
  migrateEntryControlSchema(db);
  // The file's clock, fixed at 12 November 2026, 10:00 in Istanbul.
  const data = createDataContext(db, {
    now: () => Date.parse("2026-11-12T07:00:00.000Z"),
  });

  const entry = createEntryControlService(data, {
    // The engine's own check, between the card (100) and the units (600).
    steps: [
      {
        code: "window",
        order: 300,
        check: ({ local }) =>
          local.time < "22:00"
            ? null
            : { reason: "window", message: "Üyeliğin saati dışında." },
      },
    ],
    // What the holder owes, in kuruş. It warns; `blocks: true` refuses.
    debt: { of: () => ({ amount: 75_000 }) },
  });

  const desk = entry.points.save({
    id: null,
    code: "G1",
    name: "Giriş",
    kind: "screen",
  });
  const card = entry.credentials.save({
    id: null,
    kind: "card",
    code: "0012345678",
    contact: {
      type: "party.contact",
      id: "0193a3c4-7e21-7a3b-9c4d-2f1e0b9a8c71",
    },
  });

  // The member comes in with a debt: allowed, and the warning stays on the pass.
  const scan = { pointId: desk.id, code: "0012345678" };
  const first = entry.gate.scan(scan);
  expect([first.decision, first.direction]).toEqual(["allow", "in"]);
  expect(first.pass.warnings).toEqual([
    { code: "debt", message: "Borcu var: 750,00 TL." },
  ]);

  // The reader reads the card once more: refused, and still one person inside.
  expect(entry.gate.scan(scan).reason).toBe("repeat");
  expect(entry.gate.insideCount()).toBe(1);

  // The card is lost: a new one takes its place and the old one stops working.
  entry.credentials.replace(card.id, {
    version: card.version,
    reason: "lost",
    code: "0099999999",
  });
  expect(entry.gate.check(scan).message).toBe("Bu kart kayıp bildirilmiş.");
});
