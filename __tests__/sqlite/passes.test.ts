import { describe, expect, test } from "vitest";

import type { PassId } from "../../lib/index";
import { createEntryControlService } from "../../lib/sqlite";
import {
  entryUnits,
  flat,
  grant,
  person,
  refusal,
  setup,
  uuid,
} from "../support/gate";

describe("reversing a pass", () => {
  test("the day's unit comes back only with the last entry that rests on it", () => {
    const w = setup((e) => ({ entitlement: entryUnits(e) }));
    const pack = grant(w.entitlement, person(1), 3);
    const left = () => w.entitlement.packages.get(pack.id).remaining;
    const point = w.point("in");
    w.card("1");
    const scan = () =>
      w.service.gate.scan({ pointId: point.id, code: "1" }).pass;
    const first = scan();
    w.at("15:00");
    const second = scan();
    expect(second.consumption).toEqual(first.consumption);
    expect(left()).toBe(2);
    const reversal = w.service.passes.reverse(first.id);
    expect(reversal).toMatchObject({
      reversesId: first.id,
      passedAt: first.passedAt,
      consumption: first.consumption,
    });
    expect(w.service.passes.get(first.id)?.reversedBy).toBe(reversal.id);
    expect(left()).toBe(2);
    w.service.passes.reverse(second.id);
    expect(left()).toBe(3);
    expect(w.service.gate.insideCount()).toBe(0);
    // The reversed pass no longer holds the repeat window, and the day is drawn anew.
    expect(scan().decision).toBe("allow");
    expect(left()).toBe(2);
  });

  test("a unit that cannot come back leaves the pass as it was", () => {
    const w = setup((e) => ({ entitlement: entryUnits(e) }));
    const pack = grant(w.entitlement, person(1), 3);
    const point = w.point("in");
    w.card("1");
    const { pass } = w.service.gate.scan({ pointId: point.id, code: "1" });
    // The package was closed for a refund since.
    w.entitlement.packages.close(pack.id);
    expect(() => w.service.passes.reverse(pass.id)).toThrow(
      expect.objectContaining({ name: "EntitlementError" })
    );
    expect(w.service.passes.get(pass.id)?.reversedBy).toBeNull();
    const portless = createEntryControlService(w.data);
    expect(() => portless.passes.reverse(pass.id)).toThrow("entitlement port");
    expect(w.count("entrycontrol_pass")).toBe(1);
  });

  test("once, and never a reversal", () => {
    const w = setup();
    const point = w.point("in");
    w.card("1");
    const { pass } = w.service.gate.scan({ pointId: point.id, code: "1" });
    const reversal = w.service.passes.reverse(pass.id);
    expect(refusal(() => w.service.passes.reverse(pass.id)).code).toBe(
      "WRONG_STATUS"
    );
    expect(refusal(() => w.service.passes.reverse(reversal.id)).message).toBe(
      "Ters kayıt yeniden ters çevrilemez."
    );
    for (const id of ["x", 5] as unknown as PassId[]) {
      expect(refusal(() => w.service.passes.reverse(id)).code).toBe(
        "NOT_FOUND"
      );
      expect(w.service.passes.get(id)).toBeNull();
    }
  });
});

test("the log is listed by time, point, subject, decision and source", () => {
  const w = setup({ repeatSec: 0 });
  const [a, b] = [w.point("in"), w.point("in", "G2")];
  w.card("1");
  w.service.gate.scan({ pointId: a.id, code: "1" });
  w.at("11:00");
  w.service.gate.scan({ pointId: b.id, code: "2" });
  const { list } = w.service.passes;
  const codes = (filter: Parameters<typeof list>[0]) =>
    list(filter)
      .map((each) => each.code)
      .join("");
  expect(codes({})).toBe("21");
  expect(codes({ from: "2026-11-12T08:00:00.000Z" })).toBe("2");
  expect(codes({ to: "2026-11-12T08:00:00.000Z" })).toBe("1");
  expect(codes({ pointId: b.id })).toBe("2");
  expect(codes({ subject: person(1) })).toBe("1");
  expect(codes({ decision: "deny" })).toBe("2");
  expect(codes({ source: "file" })).toBe("");
  expect(codes({ limit: 1 })).toBe("2");
  for (const [field, value] of [
    ["decision", "x"],
    ["source", "x"],
    ["subject", "x"],
    ["from", "x"],
    ["limit", 0],
  ] as const)
    expect(refusal(() => list({ [field]: value })).fields[0]?.field).toBe(
      field
    );
});

describe("a merged person", () => {
  const FROM = person(1);
  const TO = person(2);

  test("cards, passes and visits move, and who is inside stays right", () => {
    const w = setup({ repeatSec: 0 });
    const point = w.point();
    const old = w.card("1", FROM);
    w.card("2", TO);
    w.card("3", person(3));
    const removed = w.card("4", FROM);
    w.service.credentials.remove(removed.id, 1);
    const scan = (code: string) =>
      w.service.gate.scan({ pointId: point.id, code });
    const entry = scan("1").pass;
    scan("3");
    const visit = w.service.visits.save({
      id: null,
      visitorName: "Kurye",
      visitedContact: FROM,
      visitedObject: flat(1),
    });
    expect(
      w.service.moveSubject(FROM.type, FROM.id, TO.id, "Mükerrer")
    ).toEqual({ moved: 4 });
    // An open form's version still saves: the move is no new version.
    expect(w.service.credentials.get(old.id)).toMatchObject({
      contact: TO,
      version: 1,
    });
    expect(w.service.credentials.restore(removed.id, 2).contact).toEqual(TO);
    expect(w.service.passes.list({ subject: FROM })).toEqual([]);
    expect(w.service.passes.list({ subject: TO })).toEqual([
      { ...entry, subject: TO },
    ]);
    expect(w.service.visits.get(visit.id)?.visitedContact).toEqual(TO);
    w.pass(60);
    // The entry was made with the merged card; the way out with the other one closes it.
    expect(scan("2").direction).toBe("out");
    expect(w.service.gate.inside().map((each) => each.subject)).toEqual([
      person(3),
    ]);
    expect(w.data.journal.verify()).toMatchObject({ ok: true });
    expect(
      w.data.journal
        .read({ table: "entrycontrol_pass", rowId: entry.id })
        .at(-1)
    ).toMatchObject({
      op: "update",
      version: null,
      reason: "Mükerrer",
      changes: { subject_id: [FROM.id, TO.id] },
    });
  });

  test("a unit moves too; a type of the same id does not", () => {
    const w = setup();
    const card = w.service.credentials.save({
      id: null,
      kind: "card",
      code: "1",
      contact: FROM,
      object: { type: "asset.object", id: FROM.id },
    });
    expect(w.service.moveSubject("asset.object", FROM.id, uuid(5))).toEqual({
      moved: 1,
    });
    expect(w.service.credentials.get(card.id)).toMatchObject({
      contact: FROM,
      object: flat(5),
    });
  });

  test("runs in the merge's transaction and refuses nonsense", () => {
    const w = setup();
    const card = w.card("1", FROM);
    expect(() =>
      w.data.transaction(() => {
        w.service.moveSubject(FROM.type, FROM.id, TO.id);
        throw new Error("the merge failed");
      })
    ).toThrow("the merge failed");
    expect(w.service.credentials.get(card.id)?.contact).toEqual(FROM);
    expect(() => w.service.moveSubject(FROM.type, FROM.id, FROM.id)).toThrow(
      TypeError
    );
    expect(
      refusal(() => w.service.moveSubject("x", FROM.id, TO.id)).fields[0]?.field
    ).toBe("fromId");
    expect(
      refusal(() => w.service.moveSubject(FROM.type, FROM.id, "x")).fields[0]
        ?.field
    ).toBe("toId");
  });
});
