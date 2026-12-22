import { newId, uuidV7From } from "@handijitcom/data";
import type { Row } from "@handijitcom/data";
import { sha256Hex } from "@handijitcom/data/sqlite";
import type { SqlValue } from "@handijitcom/data/sqlite";

import {
  codeKey,
  DECISIONS,
  DIRECTIONS,
  fillText,
  LIMITS,
  localTimeOf,
  PASS_SOURCES,
  REASONS,
} from "@handijitcom/domain-entry-control";
import type {
  AssignInput,
  AssignOutcome,
  Credential,
  Decision,
  Direction,
  GateWarning,
  HolderFacts,
  ManualPassInput,
  Pass,
  PassId,
  PassListInput,
  PassSource,
  Point,
  RecordRef,
  ReverseInput,
  ScanFacts,
  ScanInput,
  UnknownCode,
  UnknownCodesInput,
} from "@handijitcom/domain-entry-control";

import { isRecordRef, PASS_SELECT, refColumns, refOf } from "./context";
import type { Internals } from "./context";
import { effective } from "./schema";

/** One pass to add to the log. */
type PassValues = {
  /** Its own new id, or a derived one (an imported row's), so the same row twice is one pass. */
  readonly id: string;
  readonly point: Point;
  readonly credential: Credential | null;
  /** What was read. */
  readonly code: string;
  readonly subject: RecordRef | null;
  readonly direction: Direction;
  readonly passedAt: string;
  readonly decision: Decision;
  readonly reason: string | null;
  readonly message: string;
  readonly warnings: readonly GateWarning[];
  readonly source: PassSource;
  readonly session: RecordRef | null;
  readonly consumption: RecordRef | null;
};

/** A holder's last allowed pass. */
type LastPass = { readonly direction: Direction; readonly passedAt: string };

const lastOf = (row: Row | undefined): LastPass | null =>
  row === undefined
    ? null
    : {
        direction: row.direction as Direction,
        passedAt: row.passed_at as string,
      };

/** What the gate and the imports share of the log. */
type PassLog = {
  readonly write: (values: PassValues) => Pass;
  /** Since when the holder is inside at `at` (an entry within `insideHours`), or null. */
  readonly insideSince: (
    credential: Credential | null,
    at: string
  ) => string | null;
  /** What a step and the session matching are told about a scan. */
  readonly factsOf: (values: {
    point: Point;
    credential: Credential | null;
    subject: RecordRef | null;
    direction: Direction;
    at: string;
    source: PassSource;
  }) => ScanFacts;
  /** The engine's session for an allowed pass, or null. */
  readonly sessionFor: (facts: ScanFacts) => RecordRef | null;
  /** The same for a recorded pass; its facts are gathered only for a service that matches. */
  readonly sessionOf: (
    values: Parameters<PassLog["factsOf"]>[0]
  ) => RecordRef | null;
  /** Adds the reversing row of a pass and bonds it; refusals as `passes.reverse`. */
  readonly reverse: (id: string, message?: string) => Pass;
  /** A live point, or `NOT_FOUND` on `pointId`. */
  readonly pointOf: (id: unknown) => Point;
  /** What a reader read: its live point, the code trimmed and its instant, each checked. */
  readonly readScan: (scan: ScanInput) => {
    readonly point: Point;
    readonly code: string;
    readonly at: string;
  };
  /**
   * The way of a scan at the gate: the point's, the caller's, or out for a holder who is inside.
   */
  readonly directionOf: (
    point: Point,
    given: Direction | undefined,
    credential: Credential | null,
    at: string
  ) => Direction;
  /**
   * The way of a recorded pass, after the holder's last one (a code's nobody holds): the point's,
   * the caller's, or `wayAfter`'s.
   */
  readonly recordedWay: (
    point: Point,
    given: Direction | undefined,
    credential: Credential | null,
    code: string,
    at: string
  ) => Direction;
  /**
   * The way after a last pass at a two-way point: the same way when it is read again within the
   * repeat window (one passing, read twice), out when it was an entry that still counts as inside,
   * in otherwise.
   */
  readonly wayAfter: (last: LastPass | null, at: string) => Direction;
  /** The credential when a recorded pass at `at` is its holder's (the service's `holds`), or null. */
  readonly heldAt: (
    credential: Credential | null,
    point: Point,
    at: string
  ) => Credential | null;
};

/** The passes part of the service. */
type PassesPart = {
  /** A pass with the override that granted it, or null. */
  readonly get: (id: PassId) => Pass | null;
  /** Passes, the newest first, by time range, point, credential, subject, decision, source, warning. */
  readonly list: (filter?: PassListInput) => Pass[];
  /**
   * Takes a pass back: a reversing row with the same values and `reverses_id`, the pass bonded to
   * it (`reversed_by`); neither counts any more. A consumption no other pass rests on is given
   * back through the `entitlement` port, in the same transaction. A `reason` is kept on the
   * reversing row.
   */
  readonly reverse: (id: PassId, input?: ReverseInput) => Pass;
  /**
   * Writes what a reader read, for a program that keeps times and opens no door: no step runs, no
   * unit is drawn, nothing is refused and the same card read twice is two passes. A code of no
   * active credential, or one the service's `holds` denies, is kept without a subject
   * (`passes.unknown`).
   */
  readonly record: (scan: ScanInput) => Pass;
  /** Writes a pass by hand, with its reason, for a person whose scan is missing. */
  readonly addManual: (input: ManualPassInput) => Pass;
  /** The codes of recorded passes nobody holds, the one read last first. */
  readonly unknown: (filter?: UnknownCodesInput) => UnknownCode[];
  /**
   * Gives the passes of a credential's code that nobody holds to its holder: each is reversed and
   * written anew with the holder and the `assigned` warning. A terminal user takes only the passes
   * of pass files; the file imported again adds nothing, and undoing its import takes them back.
   */
  readonly assign: (input: AssignInput) => AssignOutcome;
};

/**
 * A file pass's id derived from its point, code and instant: the same row imported again (or by
 * another computer) is the same pass, never a second one. `generation` counts the times the row
 * was written after its earlier passes were reversed (an import undone and made again, a code
 * given to its holder), so the id stays derived and never meets the reversed pass's.
 */
const filePassId = (
  pointId: string,
  key: string,
  at: string,
  generation: number
): PassId => {
  const hex = sha256Hex(
    `hj-entrycontrol-pass-v2|${pointId}|${key}|${at}|${generation}`
  );
  return uuidV7From(
    Date.parse(at),
    Uint8Array.from({ length: 10 }, (_, index) =>
      Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
    )
  ) as PassId;
};

/** The columns a reversal does not copy from the row it reverses. */
const OWN_COLUMNS = new Set([
  "id",
  "version",
  "created_at",
  "updated_at",
  "deleted_at",
]);

/** Whether a credential is a unit's and no person's: a flat's card. */
const isUnitCard = (credential: Credential): boolean =>
  credential.contact === null && credential.object !== null;

/** Whether a scan's credential is known and somebody's. */
const isHeld = (facts: ScanFacts): facts is HolderFacts =>
  facts.credential !== null && facts.subject !== null;

const createPassLog = (x: Internals): PassLog => {
  const t = x.texts.passes;

  const write = (values: PassValues): Pass => {
    const row = x.stores.pass.insert({
      id: values.id,
      point_id: values.point.id,
      credential_id: values.credential?.id ?? null,
      presented_kind: values.credential?.kind ?? null,
      presented_code: values.code,
      ...refColumns("subject", values.subject),
      by_unit:
        values.credential !== null && isUnitCard(values.credential) ? 1 : 0,
      direction: values.direction,
      passed_at: values.passedAt,
      decision: values.decision,
      reason: values.reason,
      message: values.message,
      warnings: JSON.stringify(values.warnings),
      source: values.source,
      ...refColumns("session", values.session),
      ...refColumns("consumption", values.consumption),
      reverses_id: null,
      reversed_by: null,
    });
    // As it was written: no override names a pass before it exists.
    return x.toPass(row);
  };

  /**
   * The holder's last effective allowed pass at or before `at`, or null: the person's, whichever
   * credential they used; a unit's by the credential, since each of a flat's cards is another
   * person.
   */
  const lastPass = (credential: Credential, at: string): LastPass | null => {
    const { contact } = credential;
    const row =
      contact === null
        ? x.get<Row>(
            `SELECT direction, passed_at FROM entrycontrol_pass
              WHERE credential_id = ? AND by_unit = 1 AND ${effective()} AND passed_at <= ?
              ORDER BY passed_at DESC, id DESC LIMIT 1`,
            credential.id,
            at
          )
        : x.get<Row>(
            `SELECT direction, passed_at FROM entrycontrol_pass
              WHERE subject_type = ? AND subject_id = ? AND by_unit = 0 AND ${effective()} AND passed_at <= ?
              ORDER BY passed_at DESC, id DESC LIMIT 1`,
            contact.type,
            contact.id,
            at
          );
    return lastOf(row);
  };

  const insideSince: PassLog["insideSince"] = (credential, at) => {
    const last = credential === null ? null : lastPass(credential, at);
    return last !== null &&
      last.direction === "in" &&
      last.passedAt > x.insideFrom(at)
      ? last.passedAt
      : null;
  };

  const factsOf: PassLog["factsOf"] = (values) => ({
    at: values.at,
    local: localTimeOf(values.at, x.timeZone),
    direction: values.direction,
    source: values.source,
    point: values.point,
    credential: values.credential,
    subject: values.subject,
    // The credential's own last pass, not the holder's: the window is about one card read twice.
    lastPassAt:
      values.credential === null
        ? null
        : (x.get<{ passed_at: string }>(
            `SELECT passed_at FROM entrycontrol_pass
              WHERE credential_id = ? AND ${effective()} AND passed_at <= ?
              ORDER BY passed_at DESC LIMIT 1`,
            values.credential.id,
            values.at
          )?.passed_at ?? null),
    insideSince: insideSince(values.credential, values.at),
  });

  const sessionFor = (facts: ScanFacts): RecordRef | null => {
    if (x.matchSession === undefined || !isHeld(facts)) return null;
    const session = x.matchSession(facts) ?? null;
    if (session !== null && !isRecordRef(session))
      throw new TypeError(
        "matchSession must answer a { type, id } reference or null"
      );
    return session === null ? null : { type: session.type, id: session.id };
  };

  const sessionOf: PassLog["sessionOf"] = (values) =>
    x.matchSession === undefined ? null : sessionFor(factsOf(values));

  /**
   * Gives a reversed pass's consumption back, unless another pass that still counts rests on it:
   * the second entry of a day found the first one's unit already drawn.
   */
  const giveBack = (row: Row): void => {
    const consumption = refOf(row.consumption_type, row.consumption_id);
    if (
      consumption === null ||
      x.get(
        `SELECT 1 FROM entrycontrol_pass
          WHERE consumption_id = ? AND consumption_type = ? AND ${effective()} LIMIT 1`,
        consumption.id,
        consumption.type
      ) !== undefined
    )
      return;
    if (x.entitlement === undefined)
      throw new TypeError(
        "passes.reverse: the pass drew a consumption; the service needs the entitlement port to give it back"
      );
    x.entitlement.giveBack(consumption, row.id as PassId);
  };

  const reverse: PassLog["reverse"] = (id, message) =>
    x.data.transaction(() => {
      const row = x.stores.pass.get(id);
      if (row === undefined) return x.fail("NOT_FOUND", t.notFound);
      if (row.reverses_id !== null) x.fail("WRONG_STATUS", t.reversal);
      if (row.reversed_by !== null) x.fail("WRONG_STATUS", t.alreadyReversed);
      const reversal = x.stores.pass.insert({
        ...Object.fromEntries(
          Object.entries(row).filter(([column]) => !OWN_COLUMNS.has(column))
        ),
        ...(message === undefined ? {} : { message }),
        reverses_id: row.id,
        reversed_by: null,
      });
      x.stores.pass.link(id, "reversed_by", reversal.id as string);
      giveBack(row);
      return x.toPass(x.passRow(reversal.id as string) as Row);
    });

  const g = x.texts.gate;

  const pointOf: PassLog["pointOf"] = (id) => {
    const row = typeof id === "string" ? x.stores.point.get(id) : undefined;
    return row === undefined
      ? x.fail("NOT_FOUND", g.pointNotFound, "pointId")
      : x.toPoint(row);
  };

  const readScan: PassLog["readScan"] = (scan) => {
    const point = pointOf(scan.pointId);
    const code = typeof scan.code === "string" ? scan.code.trim() : "";
    if (code === "") x.fail("INVALID", g.codeRequired, "code");
    if (code.length > LIMITS.code)
      x.fail("INVALID", fillText(g.codeTooLong, { max: LIMITS.code }), "code");
    return { point, code, at: x.instantOf(scan.at, "at") };
  };

  const directionOf: PassLog["directionOf"] = (
    point,
    given,
    credential,
    at
  ) => {
    if (given !== undefined && !DIRECTIONS.includes(given))
      x.fail("INVALID", g.directionInvalid, "direction");
    if (point.direction !== "both") {
      if (given !== undefined && given !== point.direction)
        x.fail(
          "INVALID",
          fillText(g.directionMismatch, {
            direction: g.direction[point.direction],
          }),
          "direction"
        );
      return point.direction;
    }
    return given ?? (insideSince(credential, at) === null ? "in" : "out");
  };

  const wayAfter: PassLog["wayAfter"] = (last, at) => {
    if (last === null) return "in";
    if (x.isRepeat(last.passedAt, at)) return last.direction;
    return last.direction === "in" && last.passedAt > x.insideFrom(at)
      ? "out"
      : "in";
  };

  const recordedWay: PassLog["recordedWay"] = (
    point,
    given,
    credential,
    code,
    at
  ) => {
    if (given !== undefined || point.direction !== "both")
      return directionOf(point, given, credential, at);
    const isHeldBy =
      credential !== null && (credential.contact ?? credential.object) !== null;
    return wayAfter(
      isHeldBy
        ? lastPass(credential, at)
        : lastOf(
            x.get<Row>(
              `SELECT direction, passed_at FROM entrycontrol_pass
                WHERE presented_code = ? AND ${effective()} AND subject_id IS NULL AND passed_at <= ?
                ORDER BY passed_at DESC, id DESC LIMIT 1`,
              code,
              at
            )
          ),
      at
    );
  };

  const heldAt: PassLog["heldAt"] = (credential, point, at) => {
    const subject = credential?.contact ?? credential?.object ?? null;
    if (credential === null || subject === null || x.holds === undefined)
      return credential;
    const local = localTimeOf(at, x.timeZone);
    return x.holds({ credential, subject, point, at, local })
      ? credential
      : null;
  };

  return {
    write,
    insideSince,
    factsOf,
    sessionFor,
    sessionOf,
    reverse,
    pointOf,
    readScan,
    directionOf,
    recordedWay,
    wayAfter,
    heldAt,
  };
};

const createPasses = (x: Internals, log: PassLog): PassesPart => {
  const get = (id: PassId): Pass | null => {
    const row = typeof id === "string" ? x.passRow(id) : undefined;
    return row === undefined ? null : x.toPass(row);
  };

  const list = (filter: PassListInput = {}): Pass[] => {
    const where: string[] = [];
    const params: SqlValue[] = [];
    const add = (condition: string, ...values: SqlValue[]): void => {
      where.push(condition);
      params.push(...values);
    };
    if (filter.from !== undefined)
      add("p.passed_at >= ?", x.instantOf(filter.from, "from"));
    if (filter.to !== undefined)
      add("p.passed_at < ?", x.instantOf(filter.to, "to"));
    if (filter.pointId !== undefined) add("p.point_id = ?", filter.pointId);
    if (filter.credentialId !== undefined)
      add("p.credential_id = ?", filter.credentialId);
    if (filter.subject !== undefined) {
      const { type, id } = x.refFor(filter.subject, "subject");
      add("p.subject_type = ? AND p.subject_id = ?", type, id);
    }
    if (filter.warned !== undefined)
      add(filter.warned ? "p.warnings <> '[]'" : "p.warnings = '[]'");
    if (filter.decision !== undefined) {
      if (!DECISIONS.includes(filter.decision))
        x.fail("INVALID", x.texts.common.invalid, "decision");
      add("p.decision = ?", filter.decision);
    }
    if (filter.source !== undefined) {
      if (!PASS_SOURCES.includes(filter.source))
        x.fail("INVALID", x.texts.common.invalid, "source");
      add("p.source = ?", filter.source);
    }
    const limit = x.limitOf(filter.limit, LIMITS.list, LIMITS.listDefault);
    return x
      .all<Row>(
        `${PASS_SELECT}${where.length === 0 ? "" : ` WHERE ${where.join(" AND ")}`} ORDER BY p.passed_at DESC, p.id DESC LIMIT ?`,
        ...params,
        limit
      )
      .map(x.toPass);
  };

  const t = x.texts.passes;

  const reverse = (id: PassId, input: ReverseInput = {}): Pass =>
    typeof id === "string"
      ? log.reverse(
          id,
          input.reason === undefined
            ? undefined
            : x.reasonOf(input.reason, t.reasonRequired)
        )
      : x.fail("NOT_FOUND", t.notFound);

  /** What every recorded pass has in common. */
  const RECORDED = {
    decision: "allow",
    reason: null,
    consumption: null,
  } as const;

  const record = (scan: ScanInput): Pass => {
    if (typeof scan !== "object" || scan === null)
      throw new TypeError("passes.record: the scan must be an object");
    return x.data.transaction(() => {
      const { point, code, at } = log.readScan(scan);
      const found = x.credentialAtReader(code);
      const credential = log.heldAt(
        found?.active === true ? found : null,
        point,
        at
      );
      const subject = credential?.contact ?? credential?.object ?? null;
      const direction = log.recordedWay(
        point,
        scan.direction,
        credential,
        code,
        at
      );
      return log.write({
        ...RECORDED,
        id: newId<"entrycontrol.pass">(),
        point,
        credential,
        code,
        subject,
        direction,
        passedAt: at,
        message: "",
        warnings: [],
        source: "live",
        session: log.sessionOf({
          point,
          credential,
          subject,
          direction,
          at,
          source: "live",
        }),
      });
    });
  };

  const addManual = (input: ManualPassInput): Pass => {
    if (typeof input !== "object" || input === null)
      throw new TypeError("passes.addManual: the input must be an object");
    return x.data.transaction(() => {
      const point = log.pointOf(input.pointId);
      const subject = x.refFor(input.subject, "subject");
      // Left out it would be taken for now, and a forgotten scan is never now.
      if (input.at === undefined) x.fail("INVALID", t.atRequired, "at");
      const at = x.instantOf(input.at, "at");
      if (at > x.data.now()) x.fail("INVALID", t.atInFuture, "at");
      if (input.direction === undefined)
        x.fail("INVALID", x.texts.gate.directionInvalid, "direction");
      return log.write({
        ...RECORDED,
        id: newId<"entrycontrol.pass">(),
        point,
        credential: null,
        code: "",
        subject,
        direction: log.directionOf(point, input.direction, null, at),
        passedAt: at,
        message: x.reasonOf(input.reason, t.reasonRequired),
        warnings: [],
        source: "manual",
        session: null,
      });
    });
  };

  /** The passes nobody holds, in the shape the partial index over them answers. */
  const unknownWhere = (filter: {
    readonly from?: string;
    readonly to?: string;
  }): { where: string; params: SqlValue[] } => {
    const params: SqlValue[] = [];
    let where = `${effective()} AND subject_id IS NULL`;
    if (filter.from !== undefined) {
      where += " AND passed_at >= ?";
      params.push(x.instantOf(filter.from, "from"));
    }
    if (filter.to !== undefined) {
      where += " AND passed_at < ?";
      params.push(x.instantOf(filter.to, "to"));
    }
    return { where, params };
  };

  const unknown = (filter: UnknownCodesInput = {}): UnknownCode[] => {
    const limit = x.limitOf(filter.limit, LIMITS.list, LIMITS.listDefault);
    const { where, params } = unknownWhere(filter);
    if (filter.pointId !== undefined) params.push(filter.pointId);
    const codes = new Map<string, UnknownCode>();
    // The last read first, so a code read in two spellings is shown as it was read last.
    for (const row of x.all<UnknownCode>(
      `SELECT presented_code AS code, count(*) AS count, min(passed_at) AS firstAt, max(passed_at) AS lastAt
         FROM entrycontrol_pass WHERE ${where}${filter.pointId === undefined ? "" : " AND point_id = ?"}
        GROUP BY presented_code ORDER BY lastAt DESC, code`,
      ...params
    )) {
      const key = codeKey(row.code);
      const seen = codes.get(key);
      codes.set(
        key,
        seen === undefined
          ? { ...row }
          : {
              ...seen,
              count: seen.count + row.count,
              firstAt: seen.firstAt < row.firstAt ? seen.firstAt : row.firstAt,
            }
      );
    }
    return [...codes.values()].slice(0, limit);
  };

  /** The first id of a file's row that no pass has yet. */
  const nextFilePassId = (row: Row): PassId => {
    const key = codeKey(row.presented_code as string);
    for (let generation = 0; ; generation += 1) {
      const id = filePassId(
        row.point_id as string,
        key,
        row.passed_at as string,
        generation
      );
      if (x.stores.pass.get(id) === undefined) return id;
    }
  };

  const assign = (input: AssignInput): AssignOutcome => {
    if (typeof input !== "object" || input === null)
      throw new TypeError("passes.assign: the input must be an object");
    return x.data.transaction(() => {
      const found =
        typeof input.credentialId === "string"
          ? x.stores.credential.get(input.credentialId)
          : undefined;
      if (found === undefined)
        return x.fail(
          "NOT_FOUND",
          x.texts.credentials.notFound,
          "credentialId"
        );
      const credential = x.toCredential(found);
      const subject =
        credential.contact ??
        credential.object ??
        x.fail("WRONG_STATUS", t.credentialUnassigned, "credentialId");
      const { where, params } = unknownWhere(input);
      const key = codeKey(credential.code);
      const spellings = x
        .all<{ code: string }>(
          `SELECT DISTINCT presented_code AS code FROM entrycontrol_pass WHERE ${where}`,
          ...params
        )
        .filter(({ code }) => codeKey(code) === key);
      let assigned = 0;
      let skipped = 0;
      for (const { code } of spellings)
        for (const row of x.all<Row>(
          `SELECT * FROM entrycontrol_pass WHERE ${where} AND presented_code = ?${
            credential.kind === "terminal_user" ? " AND source = 'file'" : ""
          } ORDER BY passed_at, id`,
          ...params,
          code
        )) {
          const point = x.toPoint(
            x.stores.point.get(row.point_id as string, { deleted: true }) as Row
          );
          const at = row.passed_at as string;
          if (log.heldAt(credential, point, at) === null) {
            skipped += 1;
            continue;
          }
          const direction = row.direction as Direction;
          const source = row.source as PassSource;
          log.reverse(row.id as string);
          log.write({
            ...RECORDED,
            id:
              source === "file"
                ? nextFilePassId(row)
                : newId<"entrycontrol.pass">(),
            point,
            credential,
            code,
            subject,
            direction,
            passedAt: at,
            message: "",
            warnings: [{ code: REASONS.assigned, message: t.assigned }],
            source,
            session: log.sessionOf({
              point,
              credential,
              subject,
              direction,
              at,
              source,
            }),
          });
          assigned += 1;
        }
      return { assigned, skipped };
    });
  };

  return { get, list, reverse, record, addManual, unknown, assign };
};

export { createPasses, createPassLog, filePassId, isHeld };
export type { PassesPart, PassLog, PassValues };
