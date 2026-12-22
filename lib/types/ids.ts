import type { Id } from "@handijitcom/data";

/** A scan point: a reader at the desk or a terminal (`entrycontrol_point`). */
type PointId = Id<"entrycontrol.point">;
/** A credential: a card or a QR code (`entrycontrol_credential`). */
type CredentialId = Id<"entrycontrol.credential">;
/** One scan in the append-only pass log (`entrycontrol_pass`). */
type PassId = Id<"entrycontrol.pass">;
/** A reasoned one-time override of a refused scan (`entrycontrol_override`). */
type OverrideId = Id<"entrycontrol.override">;
/** A visitor's visit (`entrycontrol_visit`). */
type VisitId = Id<"entrycontrol.visit">;

export type { CredentialId, OverrideId, PassId, PointId, VisitId };
