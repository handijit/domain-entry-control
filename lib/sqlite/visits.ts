import { searchWords } from "@handijitcom/data";
import type { FieldIssue, Row } from "@handijitcom/data";
import type { SqlValue } from "@handijitcom/data/sqlite";

import {
  fillText,
  LIMITS,
  normalizePlate,
  plateKey,
} from "@handijitcom/domain-entry-control";
import type {
  RecordRef,
  Visit,
  VisitId,
  VisitInput,
  VisitListInput,
} from "@handijitcom/domain-entry-control";

import { isRecordRef, refColumns } from "./context";
import type { Internals } from "./context";

/** The visits part of the service. */
type VisitsPart = {
  /**
   * Records (`id: null`) or changes a visit: the visitor's name, relation and plate (a civil one
   * kept as `34 ABC 123`), whom and which unit they visit, when they entered (default now) and
   * left.
   */
  readonly save: (input: VisitInput) => Visit;
  /** Writes when a visitor left; default now, never before the entry. */
  readonly leave: (id: VisitId, version: number, at?: string) => Visit;
  /** A live visit, or null. */
  readonly get: (id: VisitId) => Visit | null;
  /** Live visits, the latest entry first, by entry range, inside, plate, words, host or unit. */
  readonly list: (filter?: VisitListInput) => Visit[];
  /** The visitors inside at an instant (entered, not yet left), the earliest first. */
  readonly inside: (input?: { at?: string }) => Visit[];
  /** Soft delete (the undo of a record). */
  readonly remove: (id: VisitId, version: number) => void;
  readonly restore: (id: VisitId, version: number) => Visit;
};

const createVisits = (x: Internals): VisitsPart => {
  const t = x.texts.visits;

  const live = (id: unknown): Row =>
    (typeof id === "string" ? x.stores.visit.get(id) : undefined) ??
    x.fail("NOT_FOUND", t.notFound, "id");

  const save = (input: VisitInput): Visit => {
    if (typeof input !== "object" || input === null)
      throw new TypeError("visits.save: the input must be an object");
    return x.data.transaction(() => {
      const existing = input.id === null ? undefined : live(input.id);
      const version = existing === undefined ? 0 : x.versionOf(input.version);
      const issues: FieldIssue[] = [];
      const issue = (field: string, message: string): void => {
        issues.push({ field, message });
      };
      const name =
        typeof input.visitorName === "string" ? input.visitorName.trim() : "";
      if (name === "") issue("visitorName", t.nameRequired);
      else if (name.length > LIMITS.visitorName)
        issue(
          "visitorName",
          fillText(t.nameTooLong, { max: LIMITS.visitorName })
        );
      const relation =
        input.relation ?? (existing?.relation as string | undefined) ?? "";
      if (
        typeof relation !== "string" ||
        relation.trim().length > LIMITS.relation
      )
        issue(
          "relation",
          fillText(t.relationTooLong, { max: LIMITS.relation })
        );
      let plate: string | null =
        existing === undefined ? null : (existing.plate as string | null);
      if (input.plate !== undefined) {
        const raw = input.plate === null ? "" : String(input.plate).trim();
        plate = raw === "" ? null : normalizePlate(raw);
        if (raw !== "" && plate === null) issue("plate", t.plateInvalid);
      }
      const ref = (
        field: "visitedContact" | "visitedObject",
        stored: RecordRef | null
      ): RecordRef | null => {
        const value = input[field];
        if (value === undefined) return stored;
        if (value !== null && !isRecordRef(value)) {
          issue(field, x.texts.common.refInvalid);
          return null;
        }
        return value;
      };
      const before = existing === undefined ? null : x.toVisit(existing);
      const visitedContact = ref(
        "visitedContact",
        before?.visitedContact ?? null
      );
      const visitedObject = ref("visitedObject", before?.visitedObject ?? null);
      const enteredAt =
        input.enteredAt === undefined && before !== null
          ? before.enteredAt
          : x.instantOf(input.enteredAt, "enteredAt");
      const leftAt =
        input.leftAt === undefined
          ? (before?.leftAt ?? null)
          : input.leftAt === null
            ? null
            : x.instantOf(input.leftAt, "leftAt");
      if (leftAt !== null && leftAt < enteredAt)
        issue("leftAt", t.leftBeforeEntered);
      x.refuseAll(issues, t.saveFailed);
      const values = {
        visitor_name: name,
        relation: relation.trim(),
        plate,
        plate_key: plate === null ? null : plateKey(plate),
        ...refColumns("visited_contact", visitedContact),
        ...refColumns("visited_object", visitedObject),
        entered_at: enteredAt,
        left_at: leftAt,
      };
      return x.toVisit(
        existing === undefined
          ? x.stores.visit.insert(values)
          : x.stores.visit.update(existing.id as string, version, values)
      );
    });
  };

  const leave = (id: VisitId, version: number, at?: string): Visit =>
    x.data.transaction(() => {
      const row = live(id);
      const checked = x.versionOf(version);
      if (row.left_at !== null) x.fail("WRONG_STATUS", t.alreadyLeft);
      const leftAt = x.instantOf(at, "at");
      if (leftAt < (row.entered_at as string))
        x.fail("INVALID", t.leftBeforeEntered, "at");
      return x.toVisit(x.stores.visit.update(id, checked, { left_at: leftAt }));
    });

  const get = (id: VisitId): Visit | null => {
    const row = typeof id === "string" ? x.stores.visit.get(id) : undefined;
    return row === undefined ? null : x.toVisit(row);
  };

  const list = (filter: VisitListInput = {}): Visit[] => {
    const where: string[] = [];
    const params: SqlValue[] = [];
    const add = (condition: string, ...values: SqlValue[]): void => {
      where.push(condition);
      params.push(...values);
    };
    if (filter.from !== undefined)
      add("entered_at >= ?", x.instantOf(filter.from, "from"));
    if (filter.to !== undefined)
      add("entered_at < ?", x.instantOf(filter.to, "to"));
    if (filter.inside === true) add("left_at IS NULL");
    if (filter.inside === false) add("left_at IS NOT NULL");
    if (typeof filter.plate === "string" && filter.plate.trim() !== "")
      add(
        "plate_key LIKE ?",
        `%${plateKey(filter.plate).replace(/[%_\\]/g, "")}%`
      );
    for (const word of searchWords(filter.query ?? "", 8))
      add("(' ' || search) LIKE ?", `% ${word}%`);
    for (const [role, field] of [
      ["visited_contact", "visitedContact"],
      ["visited_object", "visitedObject"],
    ] as const)
      if (filter[field] !== undefined) {
        const { type, id } = x.refFor(filter[field], field);
        add(`${role}_type = ? AND ${role}_id = ?`, type, id);
      }
    const limit = x.limitOf(filter.limit, LIMITS.list, LIMITS.listDefault);
    return x.stores.visit
      .list({
        ...(where.length === 0 ? {} : { where: where.join(" AND "), params }),
        orderBy: "entered_at DESC, id DESC",
        limit,
      })
      .map(x.toVisit);
  };

  const inside = (input: { at?: string } = {}): Visit[] => {
    const at = x.instantOf(input.at, "at");
    return x.stores.visit
      .list({
        where: "entered_at <= ? AND (left_at IS NULL OR left_at > ?)",
        params: [at, at],
        orderBy: "entered_at, id",
      })
      .map(x.toVisit);
  };

  const remove = (id: VisitId, version: number): void => {
    x.data.transaction(() => {
      live(id);
      x.stores.visit.remove(id, x.versionOf(version));
    });
  };

  const restore = (id: VisitId, version: number): Visit =>
    x.data.transaction(() => {
      const row =
        typeof id === "string"
          ? x.stores.visit.get(id, { deleted: true })
          : undefined;
      if (row === undefined) return x.fail("NOT_FOUND", t.notFound, "id");
      return x.toVisit(x.stores.visit.restore(id, x.versionOf(version)));
    });

  return { save, leave, get, list, inside, remove, restore };
};

export { createVisits };
export type { VisitsPart };
