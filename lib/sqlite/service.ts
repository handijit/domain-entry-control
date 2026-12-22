import type { DataContext } from "@handijitcom/data/sqlite";

import { makeInternals } from "./context";
import type { EntryControlServiceOptions } from "./context";
import { createCredentials } from "./credentials";
import type { CredentialsPart } from "./credentials";
import { createGate } from "./gate";
import type { GatePart } from "./gate";
import { createImports } from "./imports";
import type { ImportsPart } from "./imports";
import { createPasses, createPassLog } from "./passes";
import type { PassesPart } from "./passes";
import { createPoints } from "./points";
import type { PointsPart } from "./points";
import { createMoveSubject } from "./subjects";
import type { MoveSubject } from "./subjects";
import { createVisits } from "./visits";
import type { VisitsPart } from "./visits";

/** The entry control service face (`createEntryControlService`). */
type EntryControlService = {
  readonly points: PointsPart;
  readonly credentials: CredentialsPart;
  readonly gate: GatePart;
  readonly passes: PassesPart;
  readonly visits: VisitsPart;
  readonly imports: ImportsPart;
  /**
   * Moves everything the module keeps about a merged record to the one that stays: credentials,
   * the pass log (who came in stays in the history of the person who came) and visits. The one
   * call an engine makes from domain-party's `onContactMerge`, inside the merge's transaction.
   */
  readonly moveSubject: MoveSubject;
};

/**
 * The entry control service over the host's data context, `migrateEntryControlSchema` having run.
 * Every write runs in one transaction (data's savepoints, so it nests in the host's own) and is
 * journaled by data's record store; a refusal is an `EntryControlError` (or data's `DataError`
 * for a version conflict). The engine's and a sector's decision steps are checked once, here.
 */
const createEntryControlService = (
  context: DataContext,
  options: EntryControlServiceOptions = {}
): EntryControlService => {
  const x = makeInternals(context, options);
  const log = createPassLog(x);
  return Object.freeze({
    points: Object.freeze(createPoints(x)),
    credentials: Object.freeze(createCredentials(x)),
    gate: Object.freeze(createGate(x, log)),
    passes: Object.freeze(createPasses(x, log)),
    visits: Object.freeze(createVisits(x)),
    imports: Object.freeze(createImports(x, log)),
    moveSubject: createMoveSubject(x),
  });
};

export { createEntryControlService };
export type { EntryControlService, EntryControlServiceOptions };
