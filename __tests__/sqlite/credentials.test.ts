import { describe, expect, test } from "vitest";

import type { Credential, CredentialId } from "../../lib/index";
import { flat, person, refusal, setup } from "../support/gate";

const fieldsOf = (work: () => unknown) => {
  const { code, fields } = refusal(work);
  return [code, ...fields.map((each) => each.field)];
};

describe("cards", () => {
  test("a number is one active card's, whatever its case and spacing", () => {
    const w = setup();
    const card = w.card(" ab-1 ");
    expect(card).toMatchObject({
      kind: "card",
      code: "ab-1",
      contact: person(1),
      object: null,
      label: "",
      active: true,
      inactiveReason: null,
      version: 1,
    });
    expect(refusal(() => w.card("AB-1", person(2))).fields).toEqual([
      {
        field: "code",
        message:
          "Bu kod etkin başka bir kartta kullanılıyor. Önce o kartı pasif yapın.",
      },
    ]);
    expect(w.service.credentials.byCode("AB-1")).toEqual(card);
    expect(w.service.credentials.byCode("yok")).toBeNull();
    expect(w.service.credentials.byCode(5 as never)).toBeNull();
    expect(w.service.credentials.get(card.id)).toEqual(card);
    expect(w.service.credentials.get(5 as never)).toBeNull();
  });

  test("a change keeps what is left out and needs the version", () => {
    const w = setup();
    const { save } = w.service.credentials;
    const card = w.card("1");
    const changed = save({
      id: card.id,
      version: 1,
      kind: "card",
      label: " Kapı ",
      object: flat(3),
      active: false,
      inactiveReason: "damaged",
    });
    expect(changed).toMatchObject({
      code: "1",
      contact: person(1),
      object: flat(3),
      label: "Kapı",
      active: false,
      inactiveReason: "damaged",
      version: 2,
    });
    expect(
      save({ id: card.id, version: 2, kind: "card", code: "2", contact: null })
    ).toMatchObject({ code: "2", contact: null, inactiveReason: "damaged" });
    expect(
      save({ id: card.id, version: 3, kind: "card", active: true })
    ).toMatchObject({ active: true, inactiveReason: null });
    expect(fieldsOf(() => save({ id: card.id, kind: "card" }))).toEqual([
      "INVALID",
      "version",
    ]);
    expect(() => save({ id: card.id, version: 1, kind: "card" })).toThrow(
      expect.objectContaining({ code: "VERSION_CONFLICT" })
    );
    expect(
      fieldsOf(() =>
        save({ id: "x" as CredentialId, version: 1, kind: "card" })
      )
    ).toEqual(["NOT_FOUND", "id"]);
  });

  test("every wrong field is named at once", () => {
    const w = setup();
    const { save } = w.service.credentials;
    expect(
      fieldsOf(() =>
        save({
          id: null,
          kind: "card",
          contact: { type: "Contact", id: "1" },
          object: [] as never,
          label: "x".repeat(201),
          active: 1 as never,
          inactiveReason: "sold" as never,
        })
      )
    ).toEqual([
      "INVALID",
      "code",
      "active",
      "inactiveReason",
      "contact",
      "object",
      "label",
    ]);
    expect(
      fieldsOf(() => save({ id: null, kind: "card", code: "x".repeat(257) }))
    ).toEqual(["INVALID", "code"]);
    expect(
      fieldsOf(() => save({ id: null, kind: "fingerprint" as never }))
    ).toEqual(["INVALID", "kind"]);
    const card = w.card("1");
    expect(
      fieldsOf(() => save({ id: card.id, version: 1, kind: "qr" }))
    ).toEqual(["INVALID", "kind"]);
    for (const wrong of [null, 5] as never[]) {
      expect(() => save(wrong)).toThrow(TypeError);
      expect(() => w.service.credentials.replace(card.id, wrong)).toThrow(
        TypeError
      );
    }
  });
});

describe("QR codes", () => {
  test("the text is always generated: a typed one, however long, is refused", () => {
    const w = setup();
    const { save } = w.service.credentials;
    const qr = save({ id: null, kind: "qr", contact: person(1) });
    expect(qr.code).toMatch(/^[0-9A-Z]{12}$/);
    for (const code of ["1001", "1001".repeat(9), ""])
      expect(fieldsOf(() => save({ id: null, kind: "qr", code }))).toEqual([
        "INVALID",
        "code",
      ]);
    // A form sends the record back whole: its own code is no new one.
    expect(save({ ...qr, label: "Üye kartı" }).code).toBe(qr.code);
    expect(fieldsOf(() => save({ ...qr, version: 2, code: "1002" }))).toEqual([
      "INVALID",
      "code",
    ]);
  });

  test("a copied code stops working when the member gets a new one", () => {
    const w = setup();
    const point = w.point("in");
    const old = w.service.credentials.save({
      id: null,
      kind: "qr",
      contact: person(1),
      label: "Telefon",
    });
    const { credential, replaced } = w.service.credentials.replace(old.id, {
      version: 1,
      reason: "lost",
    });
    expect(credential).toMatchObject({
      kind: "qr",
      contact: person(1),
      label: "Telefon",
      active: true,
    });
    expect(credential.code).not.toBe(old.code);
    expect(replaced).toMatchObject({ active: false, inactiveReason: "lost" });
    const reason = (code: string) =>
      w.service.gate.scan({ pointId: point.id, code }).reason;
    expect([reason(old.code), reason(credential.code)]).toEqual([
      "lost_credential",
      null,
    ]);
    expect(
      fieldsOf(() =>
        w.service.credentials.replace(credential.id, {
          version: 1,
          reason: "lost",
          code: "1",
        })
      )
    ).toEqual(["INVALID", "code"]);
  });
});

describe("a lost card", () => {
  test("is refused by name; its number is never the new card's", () => {
    const w = setup();
    const { replace } = w.service.credentials;
    const card = w.card("1");
    w.card("2", person(2));
    const input = { version: 1, reason: "lost" } as const;
    for (const code of [undefined, "1", "2"])
      expect(
        fieldsOf(() =>
          replace(card.id, code === undefined ? input : { ...input, code })
        )
      ).toEqual(["INVALID", "code"]);
    expect(
      fieldsOf(() =>
        replace(card.id, { version: 1, reason: "x" as "lost", code: "3" })
      )
    ).toEqual(["INVALID", "reason"]);
    expect(
      fieldsOf(() => replace("x" as CredentialId, { ...input, code: "3" }))
    ).toEqual(["NOT_FOUND", "id"]);
    // Nothing half done by the refusals.
    expect(w.service.credentials.get(card.id)).toEqual(card);
    const { credential } = replace(card.id, { ...input, code: "3" });
    const point = w.point("in");
    const scan = (code: string) =>
      w.service.gate.scan({ pointId: point.id, code });
    expect(scan("1")).toMatchObject({
      reason: "lost_credential",
      message: "Bu kart kayıp bildirilmiş.",
      subject: person(1),
    });
    expect(scan("3")).toMatchObject({
      decision: "allow",
      credential: { id: credential.id },
    });
  });

  test("found and given to somebody else, it opens for the new holder only", () => {
    const w = setup({ repeatSec: 0 });
    const point = w.point("in");
    const card = w.card("1");
    const scan = () => w.service.gate.scan({ pointId: point.id, code: "1" });
    const before = scan().pass;
    w.service.credentials.replace(card.id, {
      version: 1,
      reason: "lost",
      code: "9",
    });
    const again = w.card("1", person(2));
    w.pass(5);
    expect(scan().subject).toEqual(person(2));
    // The first holder's history stays the first holder's.
    expect(w.service.passes.list({ subject: person(1) })).toEqual([before]);
    expect(w.service.passes.list({ credentialId: again.id })).toHaveLength(1);
    // The old record cannot come back beside the new one.
    expect(
      fieldsOf(() =>
        w.service.credentials.save({
          id: card.id,
          version: 2,
          kind: "card",
          active: true,
        })
      )
    ).toEqual(["INVALID", "code"]);
    // With two switched-off records of one number, the last one answers.
    w.service.credentials.save({
      id: again.id,
      version: 1,
      kind: "card",
      active: false,
    });
    expect(scan().reason).toBe("inactive_credential");
  });
});

describe("removing and listing", () => {
  test("a removed card is unknown at the gate; it comes back unless its number is taken", () => {
    const w = setup();
    const { remove, restore } = w.service.credentials;
    const point = w.point("in");
    const card = w.card("1");
    remove(card.id, 1);
    expect(w.service.gate.scan({ pointId: point.id, code: "1" }).reason).toBe(
      "unknown_credential"
    );
    const other = w.card("1", person(2));
    expect(fieldsOf(() => restore(card.id, 2))).toEqual(["CONFLICT", "code"]);
    remove(other.id, 1);
    expect(restore(card.id, 2)).toMatchObject({ id: card.id, version: 3 });
    for (const work of [remove, restore])
      for (const id of ["x", 5] as never[])
        expect(fieldsOf(() => work(id, 1))[0]).toBe("NOT_FOUND");
  });

  test("a switched-off card comes back beside the active one", () => {
    const w = setup();
    const old = w.card("1");
    w.service.credentials.save({ ...old, active: false });
    w.service.credentials.remove(old.id, 2);
    w.card("1", person(2));
    expect(w.service.credentials.restore(old.id, 3).active).toBe(false);
  });

  test("by kind, person, unit, activity and words", () => {
    const w = setup();
    const { list, save } = w.service.credentials;
    const a = w.card("A1");
    const b = save({
      id: null,
      kind: "card",
      code: "B1",
      object: flat(1),
      label: "Işıl hanım",
      active: false,
    });
    const qr = save({ id: null, kind: "qr", contact: person(1) });
    const ids = (rows: Credential[]) => rows.map((each) => each.id);
    expect(ids(list())).toEqual([a.id, b.id, qr.id]);
    expect(ids(list({ kind: "qr" }))).toEqual([qr.id]);
    expect(ids(list({ contact: person(1), kind: "card" }))).toEqual([a.id]);
    expect(ids(list({ object: flat(1) }))).toEqual([b.id]);
    expect(ids(list({ active: false }))).toEqual([b.id]);
    expect(ids(list({ active: true, limit: 1 }))).toEqual([a.id]);
    expect(ids(list({ query: "isil" }))).toEqual([b.id]);
    expect(fieldsOf(() => list({ contact: {} as never }))).toEqual([
      "INVALID",
      "contact",
    ]);
  });
});
