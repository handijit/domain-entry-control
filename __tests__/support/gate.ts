import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import type {
  EntitlementService,
  MovementId,
} from "@handijitcom/domain-entitlement";
import {
  createEntitlementService,
  migrateEntitlementSchema,
} from "@handijitcom/domain-entitlement/sqlite";

import { isEntryControlError } from "../../lib/index";
import type {
  EntitlementPort,
  EntryControlError,
  PointDirection,
  RecordRef,
} from "../../lib/index";
import {
  createEntryControlService,
  migrateEntryControlSchema,
} from "../../lib/sqlite";
import type { EntryControlServiceOptions } from "../../lib/sqlite";

/** 12 November 2026 (a Thursday), 10:00 in Istanbul. */
const NOW = Date.parse("2026-11-12T07:00:00.000Z");

const uuid = (n: number): string =>
  `0193a3c4-7e21-7a3b-9c4d-${String(n).padStart(12, "0")}`;
const person = (n: number): RecordRef => ({
  type: "party.contact",
  id: uuid(n),
});
const flat = (n: number): RecordRef => ({ type: "asset.object", id: uuid(n) });

/**
 * The service over a fresh database with a clock the test sets: `at("23:50")` moves it to a wall
 * clock time of the day in Istanbul, `at("00:10", 1)` to the day after.
 */
const setup = (
  options:
    | EntryControlServiceOptions
    | ((entitlement: EntitlementService) => EntryControlServiceOptions) = {},
  db = new DatabaseSync(":memory:")
) => {
  db.exec("PRAGMA foreign_keys = ON");
  migrateDataTables(db);
  migrateEntryControlSchema(db);
  migrateEntitlementSchema(db);
  let now = NOW;
  const data = createDataContext(db, { now: () => now });
  const entitlement = createEntitlementService(data);
  const service = createEntryControlService(
    data,
    typeof options === "function" ? options(entitlement) : options
  );
  const point = (direction: PointDirection = "both", code = "G1") =>
    service.points.save({
      id: null,
      code,
      name: "Giriş",
      kind: "screen",
      direction,
    });
  return {
    db,
    data,
    entitlement,
    service,
    point,
    card: (code: string, contact: RecordRef | null = person(1)) =>
      service.credentials.save({ id: null, kind: "card", code, contact }),
    at: (time: string, days = 0): void => {
      const [h, m, s = 0] = time.split(":").map(Number) as [
        number,
        number,
        number?,
      ];
      now =
        Date.parse("2026-11-11T21:00:00.000Z") +
        (((days * 24 + h) * 60 + m) * 60 + s) * 1000;
    },
    /** Moves the clock by seconds. */
    pass: (seconds: number): void => {
      now += seconds * 1000;
    },
    count: (table: string): number =>
      (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number })
        .n,
  };
};

/**
 * The entitlement port as the membership engine writes it over domain-entitlement: the person's
 * enrollment owns the entries, and the day in the source id draws one unit a day.
 */
const entryUnits = (entitlement: EntitlementService): EntitlementPort => {
  const sourceOf = (holder: RecordRef, date: string) => ({
    owner: { type: "membership.enrollment", id: holder.id },
    sourceType: "membership.entry",
    sourceId: `${holder.id}|${date}`,
  });
  return {
    check: ({ subject, local }) => {
      const source = sourceOf(subject, local.date);
      const balance = entitlement.balance(source.owner, { asOf: local.date });
      if (balance.frozen !== null)
        return { reason: "frozen", message: "Üyelik dondurulmuş." };
      if (entitlement.ledger.forSource(source) !== null) return null;
      const line = balance.lines[0];
      if (line === undefined) return null;
      return line.remaining > 0
        ? null
        : { reason: "no_units", message: "Giriş hakkı kalmadı." };
    },
    consume: ({ subject, local }) => {
      const source = sourceOf(subject, local.date);
      if (entitlement.balance(source.owner).lines.length === 0) return null;
      const { id } = entitlement.ledger.consume({
        ...source,
        amount: 1,
        on: local.date,
      });
      return { type: "entitlement.movement", id };
    },
    giveBack: ({ id }) => {
      entitlement.ledger.reverse(id as MovementId);
    },
  };
};

/** A sold package of entries. */
const grant = (
  entitlement: EntitlementService,
  holder: RecordRef,
  amount: number,
  expiresOn = "2027-06-30"
) =>
  entitlement.packages.grant({
    ownerType: "membership.enrollment",
    ownerId: holder.id,
    kind: "entry",
    unit: "entry",
    amount,
    startsOn: "2026-11-01",
    expiresOn,
  });

/** The refusal `work` throws. */
const refusal = (work: () => unknown): EntryControlError => {
  try {
    work();
  } catch (error) {
    if (isEntryControlError(error)) return error;
    throw error;
  }
  throw new Error("nothing was refused");
};

export { entryUnits, flat, grant, NOW, person, refusal, setup, uuid };
