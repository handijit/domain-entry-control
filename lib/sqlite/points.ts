import { uniqueKey } from "@handijitcom/data";
import type { FieldIssue, Row } from "@handijitcom/data";
import { compareTr } from "@handijitcom/tr";

import {
  fillText,
  LIMITS,
  POINT_DIRECTIONS,
  POINT_KINDS,
} from "@handijitcom/domain-entry-control";
import type {
  Point,
  PointId,
  PointInput,
} from "@handijitcom/domain-entry-control";

import type { Internals } from "./context";

/** The scan points part of the service. */
type PointsPart = {
  /** Adds (`id: null`) or changes a point; its code is unique among live points. */
  readonly save: (input: PointInput) => Point;
  /** A live point, or null. */
  readonly get: (id: PointId) => Point | null;
  /** The live point with a code (any case), or null: the terminal's code in a pass file. */
  readonly byCode: (code: string) => Point | null;
  /** Live points in Turkish name order. */
  readonly list: () => Point[];
  /** Soft delete; its passes keep pointing at it. */
  readonly remove: (id: PointId, version: number) => void;
  /** Brings a removed point back, unless another live point holds its code. */
  readonly restore: (id: PointId, version: number) => Point;
};

const createPoints = (x: Internals): PointsPart => {
  const t = x.texts.points;

  /** The live point holding a code key, other than `except`. */
  const holder = (key: string, except: string | null): Row | undefined =>
    x.get<Row>(
      "SELECT id FROM entrycontrol_point WHERE code_key = ? AND deleted_at IS NULL AND id IS NOT ?",
      key,
      except
    );

  const save = (input: PointInput): Point => {
    if (typeof input !== "object" || input === null)
      throw new TypeError("points.save: the input must be an object");
    return x.data.transaction(() => {
      const existing =
        input.id === null
          ? undefined
          : (x.stores.point.get(String(input.id)) ??
            x.fail("NOT_FOUND", t.notFound, "id"));
      const version = existing === undefined ? 0 : x.versionOf(input.version);
      const issues: FieldIssue[] = [];
      const code = typeof input.code === "string" ? input.code.trim() : "";
      if (code === "") issues.push({ field: "code", message: t.codeRequired });
      else if (code.length > LIMITS.pointCode)
        issues.push({
          field: "code",
          message: fillText(t.codeTooLong, { max: LIMITS.pointCode }),
        });
      else if (holder(uniqueKey(code), (existing?.id as string | null) ?? null))
        issues.push({ field: "code", message: t.codeTaken });
      const name = typeof input.name === "string" ? input.name.trim() : "";
      if (name === "") issues.push({ field: "name", message: t.nameRequired });
      else if (name.length > LIMITS.name)
        issues.push({
          field: "name",
          message: fillText(t.nameTooLong, { max: LIMITS.name }),
        });
      if (!POINT_KINDS.includes(input.kind))
        issues.push({ field: "kind", message: t.kindInvalid });
      const direction = input.direction ?? "both";
      if (!POINT_DIRECTIONS.includes(direction))
        issues.push({ field: "direction", message: t.directionInvalid });
      x.refuseAll(issues, t.saveFailed);
      const values = {
        code,
        code_key: uniqueKey(code),
        name,
        kind: input.kind,
        direction,
      };
      return x.toPoint(
        existing === undefined
          ? x.stores.point.insert(values)
          : x.stores.point.update(existing.id as string, version, values)
      );
    });
  };

  const get = (id: PointId): Point | null => {
    const row = typeof id === "string" ? x.stores.point.get(id) : undefined;
    return row === undefined ? null : x.toPoint(row);
  };

  const byCode = (code: string): Point | null => {
    if (typeof code !== "string" || code.trim() === "") return null;
    const row = x.get<Row>(
      "SELECT * FROM entrycontrol_point WHERE code_key = ? AND deleted_at IS NULL",
      uniqueKey(code)
    );
    return row === undefined ? null : x.toPoint(row);
  };

  const list = (): Point[] =>
    x.stores.point
      .list()
      .map(x.toPoint)
      .sort((a, b) => compareTr(a.name, b.name) || compareTr(a.code, b.code));

  const remove = (id: PointId, version: number): void => {
    x.data.transaction(() => {
      const row = typeof id === "string" ? x.stores.point.get(id) : undefined;
      if (row === undefined) x.fail("NOT_FOUND", t.notFound);
      x.stores.point.remove(id, x.versionOf(version));
    });
  };

  const restore = (id: PointId, version: number): Point =>
    x.data.transaction(() => {
      const row =
        typeof id === "string"
          ? x.stores.point.get(id, { deleted: true })
          : undefined;
      if (row === undefined) return x.fail("NOT_FOUND", t.notFound);
      if (holder(row.code_key as string, row.id as string) !== undefined)
        x.fail("CONFLICT", t.codeTaken, "code");
      return x.toPoint(x.stores.point.restore(id, x.versionOf(version)));
    });

  return { save, get, byCode, list, remove, restore };
};

export { createPoints };
export type { PointsPart };
