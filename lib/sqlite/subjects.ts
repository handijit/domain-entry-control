import type { Internals } from "./context";

/** What a merge did. */
type SubjectMove = {
  /** References moved: credentials, passes and visits. */
  readonly moved: number;
};

/** Every reference the module keeps to another package's record. */
const REFERENCES = [
  ["entrycontrol_credential", "contact"],
  ["entrycontrol_credential", "object"],
  ["entrycontrol_pass", "subject"],
  ["entrycontrol_visit", "visited_contact"],
  ["entrycontrol_visit", "visited_object"],
] as const;

/** `moveSubject` of the service. */
type MoveSubject = (
  type: string,
  fromId: string,
  toId: string,
  reason?: string | null
) => SubjectMove;

const createMoveSubject =
  (x: Internals): MoveSubject =>
  (type, fromId, toId, reason = null) => {
    x.refFor({ type, id: fromId }, "fromId");
    x.refFor({ type, id: toId }, "toId");
    if (fromId === toId)
      throw new TypeError("moveSubject: a record cannot be moved to itself");
    return x.data.transaction(() => {
      let moved = 0;
      for (const [table, role] of REFERENCES) {
        const rows = x.all<{ id: string }>(
          `SELECT id FROM ${table} WHERE ${role}_type = ? AND ${role}_id = ?`,
          type,
          fromId
        );
        // The reference moves without a new version, as data's `mergeRecords` moves one: a ledger
        // row stays the row it was, and an open form's save is not refused for it.
        const move = x.db.prepare(
          `UPDATE ${table} SET ${role}_id = ? WHERE id = ?`
        );
        for (const { id } of rows) {
          move.run(toId, id);
          x.data.journal.append({
            table,
            rowId: id,
            op: "update",
            version: null,
            changes: { [`${role}_id`]: [fromId, toId] },
            reason,
          });
        }
        moved += rows.length;
      }
      return { moved };
    });
  };

export { createMoveSubject };
export type { MoveSubject, SubjectMove };
