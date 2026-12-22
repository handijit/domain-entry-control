import type {
  CellValue,
  ImportField,
  ImportReportBase,
  Row,
} from "@handijitcom/data";

import {
  cellDecision,
  cellDirection,
  cellInstant,
  cellText,
  codeKey,
  fillText,
  IMPORT_KINDS,
  PASS_IMPORT_FIELDS,
  REASONS,
} from "@handijitcom/domain-entry-control";
import type {
  Credential,
  Decision,
  Direction,
  EntryImportRequest,
  PassId,
  Point,
} from "@handijitcom/domain-entry-control";

import type { Internals } from "./context";
import { filePassId } from "./passes";
import type { PassLog } from "./passes";

/** A row as an import reads it: the import fields' keys and their cells. */
type ImportRow = Readonly<Record<string, CellValue | undefined>>;

/** One finding of an import, at a sheet row and a field. */
type ImportIssue = {
  readonly row: number;
  readonly field: string;
  readonly message: string;
  /** An error stops the commit; a warning says what the import did instead. */
  readonly severity: "error" | "warning";
};

/** An import's report: what it would write or wrote, and what it found. */
type EntryImportReport = ImportReportBase & {
  /** Rows left out: imported before. */
  skipCount: number;
  warningCount: number;
  issues: ImportIssue[];
};

/** One step an undo takes: a pass to reverse. `id` is the step's number in its batch. */
type EntryUndoEntry = {
  readonly id: number;
  readonly passId: PassId;
};

/** What taking a step back did. */
type EntryUndoOutcome = {
  done: number;
  skipped: { id: number; reason: string }[];
};

/**
 * One import, ready for `@handijitcom/data`'s `createImportPipeline`: its kind (the saved
 * profiles' kind), its fields (the column mapping's), the step that reads (and with `apply`
 * writes) the rows, and its undo.
 */
type EntryImport = {
  readonly kind: string;
  readonly fields: readonly ImportField[];
  readonly process: (
    request: EntryImportRequest,
    rows: readonly ImportRow[],
    apply: boolean
  ) => { report: EntryImportReport; undo: EntryUndoEntry[] };
  readonly undo: (entry: EntryUndoEntry) => EntryUndoOutcome;
};

/** The module's imports. */
type ImportsPart = {
  /**
   * A terminal's pass file: a pass per row, the same row never twice. The terminal has decided
   * already, so the chain is not run and nothing is drawn.
   */
  readonly passLog: EntryImport;
};

/** What a row reads as. */
type ReadRow = {
  readonly code: string;
  readonly at: string;
  readonly point: Point;
  readonly direction: Direction | null;
  readonly decision: Decision;
};

const createImports = (x: Internals, log: PassLog): ImportsPart => {
  const t = x.texts.imports;

  const process: EntryImport["process"] = (request, rows, apply) => {
    if (typeof request !== "object" || request === null)
      throw new TypeError("imports.passLog: the request must be an object");
    return x.data.transaction(() => {
      const report: EntryImportReport = {
        createCount: 0,
        updateCount: 0,
        errorCount: 0,
        skipCount: 0,
        warningCount: 0,
        issues: [],
      };
      const undo: EntryUndoEntry[] = [];
      const firstRow = request.firstRowNumber ?? 2;
      const defaultPoint =
        request.pointId === undefined
          ? null
          : x.toPoint(
              x.stores.point.get(String(request.pointId)) ??
                x.fail("NOT_FOUND", x.texts.gate.pointNotFound, "pointId")
            );
      const points = new Map<string, Point | null>();
      const pointByCode = (code: string): Point | null => {
        const key = codeKey(code);
        let point = points.get(key);
        if (point === undefined) {
          const row = x.get<Row>(
            "SELECT * FROM entrycontrol_point WHERE code_key = ? AND deleted_at IS NULL",
            key
          );
          point = row === undefined ? null : x.toPoint(row);
          points.set(key, point);
        }
        return point;
      };

      const credentials = new Map<string, Credential | null>();
      const credentialOf = (code: string, key: string): Credential | null => {
        let credential = credentials.get(key);
        if (credential === undefined) {
          credential = x.credentialByCode(code);
          credentials.set(key, credential);
        }
        return credential;
      };

      /** A row read whole; null (with every problem noted) when a part is unreadable. */
      const readRow = (
        cells: ImportRow,
        note: (
          field: string,
          message: string,
          severity: ImportIssue["severity"]
        ) => void
      ): ReadRow | null => {
        const before = report.errorCount;
        const error = (field: string, message: string): void => {
          note(field, message, "error");
        };
        const code = cellText(cells.code);
        if (code === "") error("code", t.codeRequired);
        const decision = cellDecision(cells.result);
        if (decision === undefined)
          error(
            "result",
            fillText(t.resultInvalid, { value: cellText(cells.result) })
          );
        const at = cellInstant(cells.date, cells.time, x.timeZone);
        if (at === null) error("date", t.whenInvalid);
        const pointCode = cellText(cells.point);
        const point = pointCode === "" ? defaultPoint : pointByCode(pointCode);
        if (point === null)
          error(
            "point",
            pointCode === ""
              ? t.pointRequired
              : fillText(t.pointUnknown, { value: pointCode })
          );
        const direction = cellDirection(cells.direction);
        if (direction === undefined)
          error(
            "direction",
            fillText(t.directionInvalid, { value: cellText(cells.direction) })
          );
        else if (
          direction !== null &&
          point !== null &&
          point.direction !== "both" &&
          point.direction !== direction
        )
          error(
            "direction",
            fillText(x.texts.gate.directionMismatch, {
              direction: x.texts.gate.direction[point.direction],
            })
          );
        return report.errorCount > before
          ? null
          : {
              code,
              at: at as string,
              point: point as Point,
              direction: direction as Direction | null,
              decision: decision ?? "allow",
            };
      };

      /** The ways this run has read, by holder, ahead of what the log holds. */
      const lastWay = new Map<
        string,
        { direction: Direction; passedAt: string }
      >();
      const ids = new Set<string>();

      /** The pass a row already is in the log and still counts, or the id it would take. */
      const known = (
        row: ReadRow,
        key: string
      ): { id: PassId; way: Direction | null } => {
        for (let generation = 0; ; generation += 1) {
          const id = filePassId(row.point.id, key, row.at, generation);
          const pass = x.stores.pass.get(id);
          if (pass === undefined) return { id, way: null };
          if (pass.reversed_by === null)
            return { id, way: pass.direction as Direction };
        }
      };

      rows.forEach((cells, index) => {
        const line = firstRow + index;
        const note = (
          field: string,
          message: string,
          severity: ImportIssue["severity"]
        ): void => {
          report.issues.push({ row: line, field, message, severity });
          if (severity === "error") report.errorCount += 1;
          else report.warningCount += 1;
        };
        const row = readRow(cells, note);
        if (row === null) return;
        const key = codeKey(row.code);
        const credential = log.heldAt(
          credentialOf(row.code, key),
          row.point,
          row.at
        );
        const subject = credential?.contact ?? credential?.object ?? null;
        const holder = credential?.contact
          ? `${credential.contact.type}|${credential.contact.id}`
          : key;
        // Only a pass that went through moves its holder in or out.
        const went = (way: Direction): void => {
          if (row.decision === "allow")
            lastWay.set(holder, { direction: way, passedAt: row.at });
        };
        const { id, way: logged } = known(row, key);
        if (logged !== null || ids.has(id)) {
          note("date", t.duplicate, "warning");
          report.skipCount += 1;
          if (logged !== null) went(logged);
          return;
        }
        ids.add(id);
        let direction = row.direction;
        if (direction === null && row.point.direction !== "both")
          direction = row.point.direction;
        if (direction === null) {
          note("direction", t.directionUnknown, "warning");
          const last = lastWay.get(holder);
          direction =
            last === undefined
              ? log.recordedWay(
                  row.point,
                  undefined,
                  credential,
                  row.code,
                  row.at
                )
              : log.wayAfter(last, row.at);
        }
        went(direction);
        report.createCount += 1;
        if (!apply) return;
        const isAllowed = row.decision === "allow";
        log.write({
          id,
          point: row.point,
          credential,
          code: row.code,
          subject,
          direction,
          passedAt: row.at,
          decision: row.decision,
          reason: isAllowed ? null : REASONS.deviceDenied,
          message: isAllowed ? "" : t.deviceDenied,
          warnings: [],
          source: "file",
          session: isAllowed
            ? log.sessionOf({
                point: row.point,
                credential,
                subject,
                direction,
                at: row.at,
                source: "file",
              })
            : null,
          consumption: null,
        });
        undo.push({ id: undo.length + 1, passId: id });
      });
      return { report, undo };
    });
  };

  /**
   * The pass a batch's row is now: the one it wrote, or the one `passes.assign` wrote in its
   * place. A row imported again by a later batch is that batch's.
   */
  const currentOf = (id: PassId): PassId | null => {
    let row = x.stores.pass.get(id);
    if (row === undefined) return null;
    const point = row.point_id as string;
    const key = codeKey(row.presented_code as string);
    const at = row.passed_at as string;
    let generation = 0;
    while (filePassId(point, key, at, generation) !== id) generation += 1;
    while (row.reversed_by !== null) {
      generation += 1;
      row = x.stores.pass.get(filePassId(point, key, at, generation));
      if (
        row === undefined ||
        !x.toPass(row).warnings.some(({ code }) => code === REASONS.assigned)
      )
        return null;
    }
    return row.id as PassId;
  };

  const undo: EntryImport["undo"] = (entry) => {
    const id = currentOf(entry.passId);
    if (id === null)
      return {
        done: 0,
        skipped: [{ id: entry.id, reason: t.undoReversed }],
      };
    log.reverse(id);
    return { done: 1, skipped: [] };
  };

  return {
    passLog: Object.freeze({
      kind: IMPORT_KINDS.passLog,
      fields: PASS_IMPORT_FIELDS,
      process,
      undo,
    }),
  };
};

export { createImports };
export type {
  EntryImport,
  EntryImportReport,
  EntryUndoEntry,
  EntryUndoOutcome,
  ImportIssue,
  ImportRow,
  ImportsPart,
};
