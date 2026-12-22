import { describe, expect, test, vi } from "vitest";

import type {
  CredentialId,
  EntryImportRequest,
  HolderClaim,
  ManualPassInput,
  Pass,
} from "../../lib/index";
import type { EntryControlServiceOptions, ImportRow } from "../../lib/sqlite";
import { flat, person, refusal, setup } from "../support/gate";

const fieldsOf = (work: () => unknown) => {
  const { code, fields } = refusal(work);
  return [code, ...fields.map((each) => each.field)];
};

/** The time-keeping program: a screen, a fingerprint terminal and the point of hand entries. */
const office = (options: EntryControlServiceOptions = {}) => {
  const w = setup(options);
  const { save } = w.service.points;
  const screen = w.point();
  const terminal = save({
    id: null,
    code: "T1",
    name: "Kapı",
    kind: "fingerprint_terminal",
  });
  const hand = save({ id: null, code: "EL", name: "Elle", kind: "manual" });
  const request: EntryImportRequest = {
    kind: "entrycontrol.pass_log",
    fileName: "t1.csv",
    pointId: terminal.id,
  };
  const { imports, passes } = w.service;
  return {
    ...w,
    screen,
    terminal,
    hand,
    read: (code: string) => passes.record({ pointId: screen.id, code }),
    file: (code: string, ...times: string[]) =>
      imports.passLog.process(
        request,
        times.map((time): ImportRow => ({ code, date: "11.11.2026", time })),
        true
      ),
    user: (code: string, n = 1) =>
      w.service.credentials.save({
        id: null,
        kind: "terminal_user",
        code,
        contact: person(n),
      }),
    ways: (filter: Parameters<typeof passes.list>[0] = {}) =>
      passes
        .list(filter)
        .filter((each) => !each.reversedBy && !each.reversesId)
        .map((each) => each.direction)
        .reverse(),
  };
};

describe("a recorded scan", () => {
  test("is kept as it was read: no step, no unit, no debt, no refusal", () => {
    const check = vi.fn(() => ({ reason: "no", message: "Hayır." }));
    const matchSession = vi.fn(() => null);
    const w = office({
      steps: [{ code: "never", order: 200, check }],
      entitlement: { check, consume: vi.fn(), giveBack: vi.fn() },
      debt: { of: () => ({ amount: 5 }), blocks: true },
      matchSession,
    });
    const card = w.card("1");
    w.at("10:30");
    expect(w.read(" 1 ")).toMatchObject({
      credentialId: card.id,
      kind: "card",
      code: "1",
      subject: person(1),
      direction: "in",
      passedAt: "2026-11-12T07:30:00.000Z",
      decision: "allow",
      reason: null,
      message: "",
      warnings: [],
      source: "live",
      consumption: null,
    });
    expect(check).not.toHaveBeenCalled();
    expect(matchSession).toHaveBeenCalledTimes(1);
  });

  test("a card read twice in a moment is two passes one way", () => {
    const w = office({ repeatSec: 120 });
    w.card("1");
    w.at("08:55");
    w.read("1");
    w.pass(60);
    w.read("1");
    w.at("18:00");
    w.read("1");
    w.at("18:30");
    w.read("1");
    expect(w.ways()).toEqual(["in", "in", "out", "in"]);
    // An entry nobody closed is forgotten after `insideHours`.
    w.at("08:55", 1);
    expect(w.read("1").direction).toBe("in");
  });

  test("the way said, or the point's, stands", () => {
    const w = office();
    const out = w.point("out", "C1");
    w.card("1");
    const { record } = w.service.passes;
    expect(
      record({ pointId: w.screen.id, code: "1", direction: "out" }).direction
    ).toBe("out");
    expect(record({ pointId: out.id, code: "1" }).direction).toBe("out");
    expect(
      fieldsOf(() => record({ pointId: out.id, code: "1", direction: "in" }))
    ).toEqual(["INVALID", "direction"]);
    expect(fieldsOf(() => w.read(" "))).toEqual(["INVALID", "code"]);
    for (const wrong of [null, 5] as never[])
      expect(() => record(wrong)).toThrow(TypeError);
  });

  test("an unknown, a switched-off and a holderless card are nobody's", () => {
    const w = office();
    w.service.credentials.save({ ...w.card("2"), active: false });
    w.card("3", null);
    const passes = ["1", "2", "3"].map(w.read);
    expect(passes.map((each) => each.subject)).toEqual([null, null, null]);
    expect(passes.map((each) => each.decision)).toEqual([
      "allow",
      "allow",
      "allow",
    ]);
    // Each code goes in and out on its own, though nobody holds it.
    w.at("18:00");
    expect(["1", "2", "3"].map((code) => w.read(code).direction)).toEqual([
      "out",
      "out",
      "out",
    ]);
  });
});

describe("a terminal user", () => {
  test("is known in the terminal's file and to nobody who types the number", () => {
    const w = office();
    const user = w.user("12");
    expect(user).toMatchObject({ kind: "terminal_user", code: "12" });
    expect(w.read("12").subject).toBeNull();
    const scan = { pointId: w.screen.id, code: "12" };
    expect(w.service.gate.scan(scan).reason).toBe("unknown_credential");
    w.file("12", "08:00", "17:00");
    expect(w.ways({ subject: person(1) })).toEqual(["in", "out"]);
    expect(w.service.credentials.byCode("12")).toEqual(user);
  });

  test("a card switched off under the same number is still named at the gate", () => {
    const w = office();
    const card = w.card("12", person(2));
    w.service.credentials.replace(card.id, {
      version: 1,
      reason: "lost",
      code: "13",
    });
    w.user("12");
    expect(
      w.service.gate.scan({ pointId: w.screen.id, code: "12" }).reason
    ).toBe("lost_credential");
  });

  test("needs its number, and gets a new one like a card", () => {
    const w = office();
    const input = { id: null, kind: "terminal_user" } as const;
    expect(refusal(() => w.service.credentials.save(input)).fields).toEqual([
      {
        field: "code",
        message: "Terminaldeki kullanıcı numarasını yazın.",
      },
    ]);
    const { replace } = w.service.credentials;
    const user = w.user("12");
    expect(
      fieldsOf(() => replace(user.id, { version: 1, reason: "damaged" }))
    ).toEqual(["INVALID", "code"]);
    expect(
      replace(user.id, { version: 1, reason: "damaged", code: "40" }).credential
    ).toMatchObject({ kind: "terminal_user", code: "40", contact: person(1) });
  });
});

describe("a pass by hand", () => {
  test("is the person's, with its reason, and counts like the others", () => {
    const w = office();
    w.card("1");
    w.at("08:00");
    w.read("1");
    w.at("19:00");
    const pass = w.service.passes.addManual({
      pointId: w.hand.id,
      subject: person(1),
      at: "2026-11-12T14:00:00.000Z",
      direction: "out",
      reason: " Kartını unuttu ",
    });
    expect(pass).toMatchObject({
      credentialId: null,
      kind: null,
      code: "",
      subject: person(1),
      direction: "out",
      decision: "allow",
      message: "Kartını unuttu",
      source: "manual",
      session: null,
    });
    expect(w.service.passes.list({ source: "manual" })).toEqual([pass]);
    expect(w.service.gate.insideCount()).toBe(0);
    expect(w.service.passes.unknown()).toEqual([]);
  });

  test("every part of it is asked for", () => {
    const w = office();
    const input: ManualPassInput = {
      pointId: w.hand.id,
      subject: person(1),
      at: "2026-11-12T06:00:00.000Z",
      direction: "in",
      reason: "Kartını unuttu",
    };
    for (const [field, value, code] of [
      ["pointId", "x", "NOT_FOUND"],
      ["subject", null, "INVALID"],
      ["at", undefined, "INVALID"],
      ["at", "dün", "INVALID"],
      ["at", "2026-11-12T07:00:01.000Z", "INVALID"],
      ["direction", undefined, "INVALID"],
      ["direction", "up", "INVALID"],
      ["reason", "yok", "INVALID"],
      ["reason", undefined, "INVALID"],
      ["reason", "x".repeat(501), "INVALID"],
    ] as const)
      expect(
        fieldsOf(() =>
          w.service.passes.addManual({ ...input, [field]: value } as never)
        )
      ).toEqual([code, field]);
    expect(w.count("entrycontrol_pass")).toBe(0);
    for (const wrong of [null, 5] as never[])
      expect(() => w.service.passes.addManual(wrong)).toThrow(TypeError);
  });

  test("a pass is taken back with the reason on the reversing row", () => {
    const w = office();
    w.card("1");
    const { id } = w.read("1");
    const { reverse, get } = w.service.passes;
    expect(fieldsOf(() => reverse(id, { reason: "yok" }))).toEqual([
      "INVALID",
      "reason",
    ]);
    expect(reverse(id, { reason: "Yanlış kart" })).toMatchObject({
      message: "Yanlış kart",
      reversesId: id,
    });
    expect(get(id)?.message).toBe("");
  });
});

describe("codes nobody holds", () => {
  test("are listed once each, the one read last first", () => {
    const w = office();
    w.card("9");
    w.read("9");
    w.at("10:30");
    w.read("ab1");
    w.at("11:00");
    w.read("7");
    w.at("12:00");
    w.read("AB1");
    w.at("13:00");
    w.read("ab1");
    const { unknown } = w.service.passes;
    expect(unknown()).toEqual([
      {
        code: "ab1",
        count: 3,
        firstAt: "2026-11-12T07:30:00.000Z",
        lastAt: "2026-11-12T10:00:00.000Z",
      },
      {
        code: "7",
        count: 1,
        firstAt: "2026-11-12T08:00:00.000Z",
        lastAt: "2026-11-12T08:00:00.000Z",
      },
    ]);
    expect(unknown({ limit: 1 }).map((each) => each.code)).toEqual(["ab1"]);
    expect(unknown({ pointId: w.hand.id })).toEqual([]);
    expect(unknown({ pointId: w.screen.id })).toHaveLength(2);
    expect(
      unknown({
        from: "2026-11-12T08:00:00.000Z",
        to: "2026-11-12T09:00:00.000Z",
      }).map((each) => [each.code, each.count])
    ).toEqual([["7", 1]]);
    // The spelling read last may not be the earliest one.
    w.service.passes.record({
      pointId: w.screen.id,
      code: "AB1",
      at: "2026-11-12T06:00:00.000Z",
    });
    expect(unknown()[0]).toMatchObject({
      code: "ab1",
      count: 4,
      firstAt: "2026-11-12T06:00:00.000Z",
    });
  });

  test("given to their holder, the passes are his in new rows", () => {
    const w = office();
    const read = ["08:00", "17:00"].map((time) => {
      w.at(time);
      return w.read(time === "08:00" ? "ab1" : "AB1");
    });
    const card = w.card("AB1");
    const { assign, get, list, unknown } = w.service.passes;
    expect(
      assign({ credentialId: card.id, from: "2026-11-12T10:00:00.000Z" })
    ).toEqual({ assigned: 1, skipped: 0 });
    expect(assign({ credentialId: card.id })).toEqual({
      assigned: 1,
      skipped: 0,
    });
    expect(assign({ credentialId: card.id }).assigned).toBe(0);
    expect(unknown()).toEqual([]);
    const his = list({ subject: person(1) });
    expect(his.map((each) => [each.direction, each.passedAt])).toEqual(
      [...read].reverse().map((each) => [each.direction, each.passedAt])
    );
    expect(his[0]).toMatchObject({
      credentialId: card.id,
      source: "live",
      warnings: [
        {
          code: "assigned",
          message: "Kod okutulduğunda tanımlı değildi; sonradan bağlandı.",
        },
      ],
    });
    for (const { id, code } of read) {
      expect(get(id)).toMatchObject({ code, subject: null });
      expect(get(id)?.reversedBy).not.toBeNull();
    }
  });

  test("a terminal user takes the file's passes, not what was typed", () => {
    const w = office();
    w.read("12");
    w.file("12", "08:00", "17:00");
    const user = w.user("12");
    expect(w.service.passes.assign({ credentialId: user.id })).toEqual({
      assigned: 2,
      skipped: 0,
    });
    expect(w.service.passes.unknown()).toMatchObject([{ count: 1 }]);
  });

  test("the same file adds nothing after that, and undoing its import takes them back", () => {
    const w = office();
    const { undo } = w.file("12", "08:00", "17:00");
    const user = w.user("12");
    w.service.passes.assign({ credentialId: user.id });
    expect(w.file("12", "08:00", "17:00").report).toMatchObject({
      createCount: 0,
      skipCount: 2,
    });
    const undone = w.service.imports.passLog.undo;
    for (const entry of undo)
      expect(undone(entry)).toEqual({ done: 1, skipped: [] });
    expect(w.ways()).toEqual([]);
    // Undone once; the same file imported anew is the new batch's, not the old one's to undo.
    const again = w.file("12", "08:00", "17:00");
    for (const entry of undo) expect(undone(entry).done).toBe(0);
    expect(w.ways({ subject: person(1) })).toEqual(["in", "out"]);
    for (const entry of again.undo) expect(undone(entry).done).toBe(1);
    expect(w.ways()).toEqual([]);
  });

  test("an unknown, a removed or a holderless credential takes nothing", () => {
    const w = office();
    const { assign } = w.service.passes;
    for (const credentialId of ["x", 5] as unknown as CredentialId[])
      expect(fieldsOf(() => assign({ credentialId }))).toEqual([
        "NOT_FOUND",
        "credentialId",
      ]);
    expect(
      fieldsOf(() => assign({ credentialId: w.card("1", null).id }))
    ).toEqual(["WRONG_STATUS", "credentialId"]);
    for (const wrong of [null, 5] as never[])
      expect(() => assign(wrong)).toThrow(TypeError);
  });

  test("a unit's card takes its passes too", () => {
    const w = office();
    w.read("1");
    const card = w.service.credentials.save({
      id: null,
      kind: "card",
      code: "1",
      object: flat(1),
    });
    expect(w.service.passes.assign({ credentialId: card.id }).assigned).toBe(1);
    expect(w.service.gate.inside()).toMatchObject([
      { subject: flat(1), credentialId: card.id },
    ]);
  });
});

test("`holds` keeps a pass from somebody who did not work here that day", () => {
  const holds = vi.fn(({ local }: HolderClaim) => local.date < "2026-11-12");
  const w = office({ holds });
  const card = w.card("1");
  // The file holds the days before and the reader a day after the holder left.
  w.file("1", "08:00", "17:00");
  w.at("10:30");
  const after: Pass = w.read("1");
  expect(after).toMatchObject({ credentialId: null, subject: null });
  expect(holds).toHaveBeenLastCalledWith({
    credential: card,
    subject: person(1),
    point: w.screen,
    at: "2026-11-12T07:30:00.000Z",
    local: { date: "2026-11-12", time: "10:30", weekday: 4 },
  });
  expect(w.ways({ subject: person(1) })).toEqual(["in", "out"]);
  expect(w.service.passes.assign({ credentialId: card.id })).toEqual({
    assigned: 0,
    skipped: 1,
  });
  expect(w.service.passes.unknown()).toMatchObject([{ code: "1", count: 1 }]);
  // The gate has its own steps and does not ask.
  expect(
    w.service.gate.check({ pointId: w.screen.id, code: "1" }).decision
  ).toBe("allow");
});

test("a file's double reading goes one way, and the next file goes on from it", () => {
  const w = office();
  w.card("1");
  w.file("1", "08:00", "08:00:20", "17:00");
  expect(w.ways()).toEqual(["in", "in", "out"]);
  w.file("77", "08:00");
  w.file("77", "17:00");
  expect(
    w.service.passes
      .list()
      .filter((each) => each.code === "77")
      .map((each) => each.direction)
  ).toEqual(["out", "in"]);
});
