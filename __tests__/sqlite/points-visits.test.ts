import { describe, expect, test } from "vitest";

import type { PointId, Visit } from "../../lib/index";
import { flat, person, refusal, setup } from "../support/gate";

const fieldsOf = (work: () => unknown) => {
  const { code, fields } = refusal(work);
  return [code, ...fields.map((each) => each.field)];
};

describe("points", () => {
  test("saved, found by code, listed in Turkish order, removed and brought back", () => {
    const { service } = setup();
    const { save, get, byCode, list, remove, restore } = service.points;
    const make = (code: string, name: string) =>
      save({ id: null, code, name, kind: "terminal" });
    const c = make("t1", "Çatı");
    const d = make("t2", "Dolap");
    const c2 = make("t0", "Çatı");
    expect(c).toMatchObject({ direction: "both", version: 1 });
    expect(list().map((each) => each.id)).toEqual([c2.id, c.id, d.id]);
    expect(byCode(" T1 ")).toEqual(c);
    expect([byCode(""), byCode("yok"), byCode(1 as never)]).toEqual([
      null,
      null,
      null,
    ]);
    expect([get(c.id), get("x" as PointId), get(1 as never)]).toEqual([
      c,
      null,
      null,
    ]);
    expect(
      save({ ...c, name: "Kapı", kind: "screen", direction: "in" })
    ).toMatchObject({ name: "Kapı", direction: "in", version: 2 });
    expect(fieldsOf(() => make("T1", "Başka"))).toEqual(["INVALID", "code"]);
    remove(c.id, 2);
    const other = make("T1", "Başka");
    expect(fieldsOf(() => restore(c.id, 3))).toEqual(["CONFLICT", "code"]);
    remove(other.id, 1);
    expect(restore(c.id, 3).version).toBe(4);
    for (const work of [remove, restore])
      for (const id of ["x", 5] as never[])
        expect(fieldsOf(() => work(id, 1))[0]).toBe("NOT_FOUND");
  });

  test("every wrong field is named", () => {
    const { save } = setup().service.points;
    expect(
      fieldsOf(() =>
        save({
          id: null,
          code: 1 as never,
          name: 1 as never,
          kind: "turnstile" as never,
          direction: "up" as never,
        })
      )
    ).toEqual(["INVALID", "code", "name", "kind", "direction"]);
    expect(
      fieldsOf(() =>
        save({
          id: null,
          code: "x".repeat(33),
          name: "x".repeat(201),
          kind: "screen",
        })
      )
    ).toEqual(["INVALID", "code", "name"]);
    expect(
      fieldsOf(() =>
        save({
          id: "x" as PointId,
          version: 1,
          code: "a",
          name: "a",
          kind: "screen",
        })
      )
    ).toEqual(["NOT_FOUND", "id"]);
    for (const wrong of [null, 5] as never[])
      expect(() => save(wrong)).toThrow(TypeError);
  });
});

describe("visits", () => {
  test("a visitor comes, is inside past midnight, and leaves once", () => {
    const w = setup();
    const { save, leave, inside, get } = w.service.visits;
    w.at("23:00");
    const visit = save({
      id: null,
      visitorName: " Fatma Yılmaz ",
      relation: " annesi ",
      plate: "34abc123",
      visitedObject: flat(4),
      visitedContact: person(4),
    });
    expect(visit).toMatchObject({
      visitorName: "Fatma Yılmaz",
      relation: "annesi",
      plate: "34 ABC 123",
      visitedObject: flat(4),
      visitedContact: person(4),
      enteredAt: "2026-11-12T20:00:00.000Z",
      leftAt: null,
    });
    w.at("01:00", 1);
    expect(inside()).toEqual([visit]);
    expect(inside({ at: "2026-11-12T19:00:00.000Z" })).toEqual([]);
    expect(
      fieldsOf(() => leave(visit.id, 1, "2026-11-12T19:00:00.000Z"))
    ).toEqual(["INVALID", "at"]);
    expect(fieldsOf(() => leave(visit.id, 0))).toEqual(["INVALID", "version"]);
    const left = leave(visit.id, 1);
    expect(left.leftAt).toMatch(/^2026-11-12T22:00:00/);
    expect(refusal(() => leave(visit.id, 2)).code).toBe("WRONG_STATUS");
    expect(inside()).toEqual([]);
    expect(get(visit.id)).toEqual(left);
    expect([get("x" as never), get(5 as never)]).toEqual([null, null]);
  });

  test("a change keeps what is left out; null empties", () => {
    const w = setup();
    const { save } = w.service.visits;
    const visit = save({
      id: null,
      visitorName: "Ali",
      relation: "kurye",
      plate: "B-AB 1234",
      visitedObject: flat(1),
      leftAt: "2026-11-12T09:00:00.000Z",
    });
    const edit = (patch: object, version: number) =>
      save({ id: visit.id, version, visitorName: "Veli", ...patch });
    expect(edit({}, 1)).toMatchObject({
      ...visit,
      visitorName: "Veli",
      version: 2,
      updatedAt: expect.any(String) as string,
    });
    expect(
      edit(
        {
          plate: null,
          visitedObject: null,
          leftAt: null,
          relation: "",
          enteredAt: "2026-11-12T06:00:00.000Z",
        },
        2
      )
    ).toMatchObject({
      plate: null,
      visitedObject: null,
      leftAt: null,
      relation: "",
      enteredAt: "2026-11-12T06:00:00.000Z",
    });
  });

  test("every wrong field is named", () => {
    const { save, leave } = setup().service.visits;
    expect(
      fieldsOf(() =>
        save({
          id: null,
          visitorName: 1 as never,
          relation: 1 as never,
          plate: "?",
          visitedContact: "x" as never,
          visitedObject: { type: "asset.object", id: "x" },
          leftAt: "2026-11-11T09:00:00.000Z",
        })
      )
    ).toEqual([
      "INVALID",
      "visitorName",
      "relation",
      "plate",
      "visitedContact",
      "visitedObject",
      "leftAt",
    ]);
    expect(
      fieldsOf(() =>
        save({
          id: null,
          visitorName: "x".repeat(201),
          relation: "x".repeat(101),
        })
      )
    ).toEqual(["INVALID", "visitorName", "relation"]);
    expect(fieldsOf(() => leave(5 as never, 1))).toEqual(["NOT_FOUND", "id"]);
    for (const wrong of [null, 5] as never[])
      expect(() => save(wrong)).toThrow(TypeError);
  });

  test("listed by day, inside, plate, words, host and unit; removed and brought back", () => {
    const w = setup();
    const { save, list, remove, restore } = w.service.visits;
    const make = (visitorName: string, hour: number, more: object = {}) =>
      save({
        id: null,
        visitorName,
        enteredAt: `2026-11-12T0${String(hour)}:00:00.000Z`,
        ...more,
      });
    const a = make("Ayşe Işık", 1, { plate: "34 ABC 123" });
    const b = make("Berk", 2, {
      visitedContact: person(1),
      leftAt: "2026-11-12T03:00:00.000Z",
    });
    const c = make("Can", 3, { visitedObject: flat(1) });
    const names = (visits: Visit[]) =>
      visits.map((each) => each.visitorName[0]).join("");
    expect(names(list())).toBe("CBA");
    expect(
      names(
        list({
          from: "2026-11-12T02:00:00.000Z",
          to: "2026-11-12T03:00:00.000Z",
        })
      )
    ).toBe("B");
    expect(names(list({ inside: true }))).toBe("CA");
    expect(names(list({ inside: false }))).toBe("B");
    expect(names(list({ plate: " c 12_%" }))).toBe("A");
    expect(names(list({ plate: " " }))).toBe("CBA");
    expect(names(list({ query: "isik ay" }))).toBe("A");
    expect(names(list({ visitedContact: person(1) }))).toBe("B");
    expect(names(list({ visitedObject: flat(1), limit: 5 }))).toBe("C");
    expect(fieldsOf(() => list({ visitedObject: null as never }))).toEqual([
      "INVALID",
      "visitedObject",
    ]);
    remove(a.id, 1);
    expect(names(list())).toBe("CB");
    expect(restore(a.id, 2).version).toBe(3);
    remove(b.id, 1);
    expect(names(list())).toBe("CA");
    for (const id of ["x", 5] as never[])
      expect(fieldsOf(() => restore(id, 1))).toEqual(["NOT_FOUND", "id"]);
    expect(c.leftAt).toBeNull();
  });
});
