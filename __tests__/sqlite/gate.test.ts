import { describe, expect, test, vi } from "vitest";

import type { DecisionStep, PassId, PointId } from "../../lib/index";
import {
  entryUnits,
  flat,
  grant,
  person,
  refusal,
  setup,
} from "../support/gate";

describe("the same card read again", () => {
  test("a double read is one entry and one unit; the refusal is in the log", () => {
    const w = setup((e) => ({ entitlement: entryUnits(e) }));
    const pack = grant(w.entitlement, person(1), 12);
    const point = w.point();
    w.card("0012345678");
    const scan = () =>
      w.service.gate.scan({ pointId: point.id, code: "0012345678" });
    const first = scan();
    expect(first).toMatchObject({
      decision: "allow",
      direction: "in",
      warnings: [],
      consumption: { type: "entitlement.movement" },
    });
    // The reader fires a burst: every read after the first is refused, none is taken as an exit.
    for (let read = 0; read < 20; read += 1) {
      w.pass(0.2);
      expect(scan()).toMatchObject({ decision: "deny", reason: "repeat" });
    }
    expect(w.entitlement.packages.get(pack.id).remaining).toBe(11);
    expect(w.service.gate.insideCount()).toBe(1);
    expect(w.service.passes.list({ decision: "deny" })).toHaveLength(20);
    // A refused read does not push the window on: a minute after the entry the card reads again.
    w.at("10:01:01");
    expect(scan()).toMatchObject({ decision: "allow", direction: "out" });
  });

  test("the member's last unit: the double read is a repeat, not 'no units left'", () => {
    const w = setup((e) => ({ entitlement: entryUnits(e) }));
    grant(w.entitlement, person(1), 1);
    const point = w.point("in");
    w.card("1");
    const scan = () => w.service.gate.scan({ pointId: point.id, code: "1" });
    expect(scan().decision).toBe("allow");
    expect(scan().reason).toBe("repeat");
    // Later the same day the drawn unit still lets the member in; the next day nothing is left.
    w.at("15:00");
    expect(scan()).toMatchObject({ decision: "allow" });
    w.at("10:00", 1);
    expect(scan()).toMatchObject({
      decision: "deny",
      step: "entitlement",
      reason: "no_units",
    });
    expect(w.entitlement.ledger.list({ kinds: ["consume"] })).toHaveLength(1);
  });
});

describe("ways in and out", () => {
  test("a two-way point pairs them; a one-way point gives its own", () => {
    const w = setup();
    const both = w.point();
    const out = w.point("out", "C1");
    w.card("1");
    const ways: string[] = [];
    for (const time of ["10:00", "11:00", "12:00", "13:00"]) {
      w.at(time);
      ways.push(w.service.gate.scan({ pointId: both.id, code: "1" }).direction);
    }
    expect(ways).toEqual(["in", "out", "in", "out"]);
    w.at("14:00");
    // A way out without a way in is let through: nobody is kept inside.
    expect(w.service.gate.scan({ pointId: out.id, code: "1" })).toMatchObject({
      decision: "allow",
      direction: "out",
    });
    expect(
      refusal(() =>
        w.service.gate.scan({ pointId: out.id, code: "1", direction: "in" })
      ).message
    ).toBe("Bu nokta yalnız çıkış içindir.");
    expect(
      refusal(() =>
        w.service.gate.check({
          pointId: both.id,
          code: "1",
          direction: "up" as "in",
        })
      ).fields[0]?.field
    ).toBe("direction");
  });

  test("a forgotten way out: the next day's scan is an entry, checked as one", () => {
    const refuse: DecisionStep = {
      code: "membership",
      order: 200,
      check: (facts) =>
        facts.local.date > "2026-11-12"
          ? { reason: "expired", message: "Üyelik bitti." }
          : null,
    };
    const w = setup({ steps: [refuse] });
    const point = w.point();
    w.card("1");
    w.at("18:00");
    w.service.gate.scan({ pointId: point.id, code: "1" });
    w.at("05:59", 1);
    expect(w.service.gate.insideCount()).toBe(1);
    w.at("06:00", 1);
    expect(w.service.gate.inside()).toEqual([]);
    w.at("10:00", 1);
    // Taken as a way out, an expired membership would have walked in unchecked.
    expect(w.service.gate.scan({ pointId: point.id, code: "1" })).toMatchObject(
      { direction: "in", decision: "deny", reason: "expired" }
    );
  });

  test("a visit past midnight ends as a way out and draws nothing for the new day", () => {
    const w = setup((e) => ({ entitlement: entryUnits(e) }));
    const pack = grant(w.entitlement, person(1), 5);
    const point = w.point();
    w.card("1");
    const scan = () => w.service.gate.scan({ pointId: point.id, code: "1" });
    w.at("23:30");
    scan();
    w.at("00:45", 1);
    expect(scan()).toMatchObject({ direction: "out", consumption: null });
    expect(w.entitlement.packages.get(pack.id).remaining).toBe(4);
    w.at("09:00", 1);
    expect(scan().direction).toBe("in");
    expect(w.entitlement.packages.get(pack.id).remaining).toBe(3);
  });

  test("insideHours is read at each use, and a wrong one is the program's mistake", () => {
    let hours = 2;
    const w = setup({ insideHours: () => hours });
    const point = w.point("in");
    w.card("1");
    w.service.gate.scan({ pointId: point.id, code: "1" });
    w.at("12:30");
    expect(w.service.gate.insideCount()).toBe(0);
    hours = 3;
    expect(w.service.gate.insideCount()).toBe(1);
    expect(
      w.service.gate.insideCount({ since: "2026-11-12T08:00:00.000Z" })
    ).toBe(0);
    for (hours of [0, 87_601, Number.NaN])
      expect(() => w.service.gate.inside()).toThrow("insideHours");
    expect(() => setup({ insideHours: -1 }).service.gate.inside()).toThrow(
      TypeError
    );
  });

  test("a person is one whichever card they use; a flat's cards are each their own", () => {
    const w = setup({ repeatSec: 0 });
    const point = w.point();
    w.card("1");
    w.card("2");
    const flatCard = (code: string) =>
      w.service.credentials.save({
        id: null,
        kind: "card",
        code,
        object: flat(9),
      });
    flatCard("F1");
    flatCard("F2");
    const way = (code: string) => {
      w.pass(1);
      return w.service.gate.scan({ pointId: point.id, code }).direction;
    };
    expect([way("1"), way("2")]).toEqual(["in", "out"]);
    expect([way("F1"), way("F2")]).toEqual(["in", "in"]);
    expect(w.service.gate.insideCount()).toBe(2);
    expect(way("F1")).toBe("out");
    expect(w.service.gate.inside()).toMatchObject([{ subject: flat(9) }]);
  });

  test("somebody inside already is told to the steps: a shared card or a copied code", () => {
    const w = setup({
      steps: [
        {
          code: "inside",
          order: 250,
          check: ({ insideSince }) =>
            insideSince === null
              ? null
              : { warning: "inside", message: `İçeride: ${insideSince}` },
        },
      ],
    });
    const point = w.point("in");
    w.card("1");
    const first = w.service.gate.scan({ pointId: point.id, code: "1" });
    w.at("10:30");
    const again = w.service.gate.scan({ pointId: point.id, code: "1" });
    expect(again.insideSince).toBe(first.pass.passedAt);
    expect(again.warnings).toEqual([
      { code: "inside", message: `İçeride: ${first.pass.passedAt}` },
    ]);
  });
});

describe("the membership's rules", () => {
  test("a frozen membership, the last day and the day after it", () => {
    const w = setup((e) => ({ entitlement: entryUnits(e) }));
    const holder = person(1);
    grant(w.entitlement, holder, 10, "2026-11-13");
    const point = w.point("in");
    w.card("1");
    const reason = () =>
      w.service.gate.scan({ pointId: point.id, code: "1" }).reason;
    w.at("23:59", 1);
    expect(reason()).toBeNull();
    w.at("00:00", 2);
    // One minute later is another day: the package ended with the day before.
    expect(reason()).toBe("no_units");
    grant(w.entitlement, holder, 10);
    w.entitlement.freezes.add({
      owner: { type: "membership.enrollment", id: holder.id },
      startsOn: "2026-11-14",
      endsOn: "2026-11-16",
    });
    expect(reason()).toBe("frozen");
    w.at("10:00", 5);
    expect(reason()).toBeNull();
  });

  test("hours: the first minute in, the last minute out, another weekday", () => {
    const windows = [{ weekday: 4, startsAt: "09:00", endsAt: "17:00" }];
    const w = setup({
      repeatSec: 0,
      steps: [
        {
          code: "window",
          order: 300,
          check: ({ local }) =>
            windows.some(
              (each) =>
                each.weekday === local.weekday &&
                each.startsAt <= local.time &&
                local.time < each.endsAt
            )
              ? null
              : { reason: "window", message: "Üyeliğin saati dışında." },
        },
      ],
    });
    const point = w.point("in");
    w.card("1");
    const reason = (time: string, days = 0) => {
      w.at(time, days);
      return w.service.gate.check({ pointId: point.id, code: "1" }).reason;
    };
    expect([
      reason("08:59", 7),
      reason("09:00", 7),
      reason("16:59", 7),
      reason("17:00", 7),
      reason("12:00", 8),
    ]).toEqual(["window", null, null, "window", "window"]);
  });
});

describe("a debt", () => {
  test("warns, lets the member in, and the pass keeps what was shown", () => {
    let owed = 75_000;
    let blocks = false;
    const w = setup((e) => ({
      entitlement: entryUnits(e),
      debt: { of: () => ({ amount: owed }), blocks: () => blocks },
    }));
    const pack = grant(w.entitlement, person(1), 5);
    const point = w.point("in");
    w.card("1");
    const scan = () => w.service.gate.scan({ pointId: point.id, code: "1" });
    const warning = { code: "debt", message: "Borcu var: 750,00 TL." };
    const { pass, decision, warnings } = scan();
    expect([decision, warnings]).toEqual(["allow", [warning]]);
    owed = 0;
    // Paid since; the log still says what the attendant saw then.
    expect(w.service.passes.get(pass.id)?.warnings).toEqual([warning]);
    w.at("11:00");
    scan();
    expect(
      w.service.passes.list({ warned: true }).map((each) => each.id)
    ).toEqual([pass.id]);
    expect(w.service.passes.list({ warned: false })).toHaveLength(1);
    owed = 100;
    blocks = true;
    w.at("10:00", 1);
    expect(scan()).toMatchObject({ decision: "deny", reason: "debt" });
    expect(w.entitlement.packages.get(pack.id).remaining).toBe(4);
  });
});

describe("drawing the unit", () => {
  test("a refused consumption refuses the entry; nothing it began stays", () => {
    const w = setup((e) => {
      const port = entryUnits(e);
      return {
        entitlement: {
          ...port,
          check: () => null,
          consume: (facts, id) => {
            // Something written before the refusal, as a port of two steps may.
            e.kinds.save({ code: "x", name: "x", unit: "entry" });
            return port.consume(facts, id);
          },
        },
        matchSession: () => {
          throw new Error("a refused entry has no session");
        },
      };
    });
    grant(w.entitlement, person(1), 1, "2026-11-11");
    const point = w.point("in");
    w.card("1");
    const refused = w.service.gate.scan({ pointId: point.id, code: "1" });
    expect(refused).toMatchObject({
      decision: "deny",
      step: "entitlement",
      reason: "not_entitled",
      consumption: null,
      session: null,
    });
    expect(refused.message).not.toBe("");
    expect(refused.pass).toMatchObject({ decision: "deny", consumption: null });
    expect(w.entitlement.kinds.list()).toEqual([]);
    expect(w.service.gate.insideCount()).toBe(0);
  });

  test("a failure anywhere leaves neither a pass nor a drawn unit", () => {
    let broken = true;
    const w = setup((e) => ({
      entitlement: entryUnits(e),
      matchSession: () => {
        if (broken) throw new Error("disk full");
        return null;
      },
    }));
    const pack = grant(w.entitlement, person(1), 3);
    const point = w.point("in");
    w.card("1");
    const scan = () => w.service.gate.scan({ pointId: point.id, code: "1" });
    expect(scan).toThrow("disk full");
    expect(w.count("entrycontrol_pass")).toBe(0);
    expect(w.entitlement.packages.get(pack.id).remaining).toBe(3);
    broken = false;
    expect(scan().decision).toBe("allow");
    expect(w.entitlement.packages.get(pack.id).remaining).toBe(2);
  });

  test("a port that fails or answers nonsense undoes the scan; an INVALID is no refusal", () => {
    let answer: () => unknown = () => ({ type: "x" });
    const w = setup({
      entitlement: {
        check: () => null,
        consume: () => answer() as null,
        giveBack: () => undefined,
      },
    });
    const point = w.point("in");
    w.card("1");
    const scan = () => w.service.gate.scan({ pointId: point.id, code: "1" });
    expect(scan).toThrow("entitlement.consume must answer");
    answer = () => w.entitlement.kinds.get("yok" as never);
    expect(scan).toThrow();
    answer = () => w.service.points.save({ ...w.point("in", "X"), code: "" });
    expect(refusal(scan).code).toBe("INVALID");
    expect(w.count("entrycontrol_pass")).toBe(0);
  });

  test("a membership that counts no entries draws nothing", () => {
    const w = setup((e) => ({ entitlement: entryUnits(e) }));
    const point = w.point("in");
    w.card("1");
    expect(w.service.gate.scan({ pointId: point.id, code: "1" })).toMatchObject(
      { decision: "allow", consumption: null }
    );
  });
});

describe("check", () => {
  test("answers as the scan would, writes nothing and draws nothing", () => {
    const w = setup((e) => ({
      entitlement: entryUnits(e),
      debt: { of: () => ({ amount: 5 }) },
    }));
    const pack = grant(w.entitlement, person(1), 3);
    const point = w.point();
    const card = w.card("1");
    const checked = w.service.gate.check({ pointId: point.id, code: "1" });
    expect(w.count("entrycontrol_pass")).toBe(0);
    expect(w.entitlement.packages.get(pack.id).remaining).toBe(3);
    const scanned = w.service.gate.scan({ pointId: point.id, code: "1" });
    expect(scanned).toMatchObject(checked);
    expect(checked).toMatchObject({
      decision: "allow",
      direction: "in",
      credential: card,
      subject: person(1),
      insideSince: null,
    });
  });

  test("refuses a missing point, an empty or endless code, a wrong instant", () => {
    const w = setup();
    const point = w.point();
    const { check } = w.service.gate;
    const codeOf = (work: () => unknown) => {
      const { code, fields } = refusal(work);
      return [code, fields[0]?.field];
    };
    expect(codeOf(() => check({ pointId: "x" as PointId, code: "1" }))).toEqual(
      ["NOT_FOUND", "pointId"]
    );
    expect(codeOf(() => check({ pointId: 5 as never, code: "1" }))[0]).toBe(
      "NOT_FOUND"
    );
    expect(codeOf(() => check({ pointId: point.id, code: " " }))).toEqual([
      "INVALID",
      "code",
    ]);
    expect(
      codeOf(() => check({ pointId: point.id, code: 5 as never }))
    ).toEqual(["INVALID", "code"]);
    expect(
      refusal(() => check({ pointId: point.id, code: "x".repeat(257) })).message
    ).toBe("Okunan kod en çok 256 karakter olabilir.");
    expect(
      codeOf(() => check({ pointId: point.id, code: "1", at: "dün" }))
    ).toEqual(["INVALID", "at"]);
    for (const wrong of [null, "1"] as never[]) {
      expect(() => check(wrong)).toThrow(TypeError);
      expect(() => w.service.gate.scan(wrong)).toThrow(TypeError);
      expect(() => w.service.gate.override(wrong)).toThrow(TypeError);
    }
  });
});

describe("a session", () => {
  test("an allowed pass is matched; a refused one is not asked", () => {
    const session = { type: "scheduling.session", id: person(77).id };
    const matchSession = vi.fn(() => session);
    const w = setup({ matchSession });
    const point = w.point("in");
    w.card("1");
    const { pass } = w.service.gate.scan({ pointId: point.id, code: "1" });
    expect(pass.session).toEqual(session);
    w.service.gate.scan({ pointId: point.id, code: "yok" });
    expect(matchSession).toHaveBeenCalledTimes(1);
    const wrong = setup({ matchSession: () => ({ type: "x", id: "y" }) });
    const other = wrong.point("in");
    wrong.card("1");
    expect(() =>
      wrong.service.gate.scan({ pointId: other.id, code: "1" })
    ).toThrow("matchSession must answer");
  });
});

describe("an override", () => {
  const closed: DecisionStep = {
    code: "window",
    order: 300,
    check: ({ local }) =>
      local.time < "12:00" ? { reason: "window", message: "Erken." } : null,
  };

  test("lets the member in once, with the reason, the unit and the debt it hid", () => {
    const w = setup((e) => ({
      steps: [closed],
      entitlement: entryUnits(e),
      debt: { of: () => ({ amount: 100 }), blocks: true },
    }));
    const pack = grant(w.entitlement, person(1), 2);
    const point = w.point("in");
    w.card("1");
    const denied = w.service.gate.scan({ pointId: point.id, code: "1" });
    expect(denied).toMatchObject({ reason: "window", warnings: [] });
    const { override, pass } = w.service.gate.override({
      passId: denied.pass.id,
      reason: " Antrenör bekliyor ",
    });
    expect(override).toMatchObject({
      deniedPassId: denied.pass.id,
      grantedPassId: pass.id,
      reason: "Antrenör bekliyor",
    });
    expect(pass).toMatchObject({
      decision: "allow",
      source: "override",
      reason: null,
      warnings: [{ code: "debt", message: "Borcu var: 1,00 TL." }],
      override: { reason: "Antrenör bekliyor", deniedPassId: denied.pass.id },
      consumption: { type: "entitlement.movement" },
    });
    expect(w.entitlement.packages.get(pack.id).remaining).toBe(1);
    expect(w.service.gate.insideCount()).toBe(1);
    const again = refusal(() =>
      w.service.gate.override({ passId: denied.pass.id, reason: "Tekrar" })
    );
    expect([again.code, again.message]).toEqual([
      "WRONG_STATUS",
      "Bu ret zaten aşıldı.",
    ]);
  });

  test("without a unit left the entry stands and says so", () => {
    const w = setup((e) => ({
      entitlement: entryUnits(e),
      debt: { of: () => null },
    }));
    grant(w.entitlement, person(1), 1, "2026-11-11");
    const point = w.point("in");
    w.card("1");
    const denied = w.service.gate.scan({ pointId: point.id, code: "1" });
    expect(denied.reason).toBe("no_units");
    const { pass } = w.service.gate.override({
      passId: denied.pass.id,
      reason: "Yenileyecek",
    });
    expect(pass.warnings).toMatchObject([{ code: "not_entitled" }]);
    expect(pass.consumption).toBeNull();
  });

  test("a debt warned of before the refusal is said once, as it is now", () => {
    let owed = 100;
    const w = setup({ debt: { of: () => ({ amount: owed }) } });
    const point = w.point("in");
    w.card("1");
    const scan = () => w.service.gate.scan({ pointId: point.id, code: "1" });
    scan();
    const denied = scan();
    expect(denied).toMatchObject({
      reason: "repeat",
      warnings: [{ code: "debt" }],
    });
    owed = 200;
    expect(
      w.service.gate.override({ passId: denied.pass.id, reason: "İki kişi" })
        .pass.warnings
    ).toEqual([{ code: "debt", message: "Borcu var: 2,00 TL." }]);
  });

  test("an unknown card is let through as nobody", () => {
    const w = setup((e) => ({ entitlement: entryUnits(e) }));
    const point = w.point("in");
    const denied = w.service.gate.scan({ pointId: point.id, code: "77" });
    expect(denied).toMatchObject({
      reason: "unknown_credential",
      credential: null,
    });
    const { pass } = w.service.gate.override({
      passId: denied.pass.id,
      reason: "Kartı yeni",
    });
    expect(pass).toMatchObject({ subject: null, kind: null, code: "77" });
    expect(w.service.gate.insideCount()).toBe(0);
  });

  test("refuses an allowed, a reversed and a missing pass, a short and an endless reason", () => {
    const w = setup();
    const point = w.point("in");
    w.card("1");
    const scan = () => w.service.gate.scan({ pointId: point.id, code: "1" });
    const allowed = scan().pass;
    const denied = scan().pass;
    const over = (passId: unknown, reason: unknown = "Gerekçe") => {
      const { code, fields } = refusal(() =>
        w.service.gate.override({
          passId: passId as PassId,
          reason: reason as string,
        })
      );
      return [code, fields[0]?.field];
    };
    expect(over(allowed.id)).toEqual(["WRONG_STATUS", "passId"]);
    expect(over("yok")).toEqual(["NOT_FOUND", "passId"]);
    expect(over(5)).toEqual(["NOT_FOUND", "passId"]);
    for (const reason of ["  yok ", undefined, 5, "x".repeat(501)])
      expect(over(denied.id, reason ?? null)).toEqual(["INVALID", "reason"]);
    const reversal = w.service.passes.reverse(denied.id);
    expect(over(denied.id)).toEqual(["WRONG_STATUS", "passId"]);
    expect(over(reversal.id)).toEqual(["WRONG_STATUS", "passId"]);
  });
});

test("the feed: the latest passes, who is inside, the visitors", () => {
  const w = setup({ repeatSec: 0 });
  const [a, b] = [w.point("in"), w.point("in", "G2")];
  for (const n of [1, 2, 3]) {
    w.card(String(n), person(n));
    w.pass(1);
    w.service.gate.scan({ pointId: n === 3 ? b.id : a.id, code: String(n) });
  }
  w.service.visits.save({ id: null, visitorName: "Kurye" });
  const feed = w.service.gate.feed();
  expect(feed.passes.map((pass) => pass.code)).toEqual(["3", "2", "1"]);
  expect([feed.insideCount, feed.visitorsInside]).toEqual([3, 1]);
  expect(w.service.gate.feed({ pointId: b.id, limit: 1 }).passes).toHaveLength(
    1
  );
  expect(
    w.service.gate.feed({ since: "2026-11-12T07:00:02.000Z" }).insideCount
  ).toBe(1);
  expect(refusal(() => w.service.gate.feed({ limit: 201 })).message).toBe(
    "Liste sınırı 1 ile 200 arasında bir tam sayı olmalı."
  );
  expect(
    refusal(() =>
      w.service.gate.inside({
        at: "2026-11-12T07:00:00.000Z",
        since: "2026-11-12T08:00:00.000Z",
      })
    ).fields[0]?.field
  ).toBe("since");
});
