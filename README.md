# @handijitcom/domain-entry-control

> Formerly `@handijit/domain-entry-control` (unpublished); see [Migrating](#migrating-from-handijitdomain-entry-control).

[![npm version](https://img.shields.io/npm/v/@handijitcom/domain-entry-control.svg)](https://www.npmjs.com/package/@handijitcom/domain-entry-control)
[![license](https://img.shields.io/npm/l/@handijitcom/domain-entry-control.svg)](./LICENSE)

The entry control of Han Dijit programs, in plain TypeScript on `@handijitcom/data`: **cards and
generated QR codes**, an ordered **decision chain** with the engine's own steps, an **entitlement**
and a **debt** port, an append-only **pass log** with every scan in it, a reasoned one-time
**override**, **who is inside**, a terminal's **pass file**, and **visitors** with their plate.

- **The first failing check is the reason.** Credential, the engine's steps (membership, hours),
  units left, debt, the card read again: in that order, and the gate shows one sentence.
- **Or only the record.** A program that keeps times writes what the reader read (`passes.record`), a
  forgotten scan by hand, and gives an unknown code's passes to their holder later.
- **A debt warns.** The member goes in, the attendant sees the sentence, the pass keeps it. The
  engine's setting makes it refuse instead.
- **All or nothing.** The pass, the drawn unit and the matched session are one transaction: a unit
  that cannot be drawn is a refused entry, any other failure leaves nothing behind.
- **It counts no units.** `@handijitcom/domain-entitlement` does, behind a port; the package reads
  no other package's table.
- **No device is driven.** The reader types like a keyboard and the attendant opens the door.

## Table of contents

- [Requirements](#requirements)
- [Installation](#installation)
- [Quick start](#quick-start)
- [Units from domain-entitlement](#units-from-domain-entitlement)
- [Keeping times](#keeping-times)
- [Concepts](#concepts)
- [Limits worth knowing](#limits-worth-knowing)
- [API reference](#api-reference)
- [Tables](#tables)
- [Errors](#errors)
- [Contributing](#contributing)
- [Releasing](#releasing)
- [Migrating from @handijit/domain-entry-control](#migrating-from-handijitdomain-entry-control)
- [License](#license)

## Requirements

- Node.js 24 or later (`node:sqlite`); in a program, the data process of Electron.
- Peers: `@handijitcom/data` 2.6 (ids, record store, journal, import pipeline), `@handijitcom/date` 1
  (the company's wall clock) and `@handijitcom/tr` 1.3 (Turkish case, money).

## Installation

```sh
npm install @handijitcom/domain-entry-control @handijitcom/data @handijitcom/date @handijitcom/tr
```

## Quick start

```ts
import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import {
  createEntryControlService,
  migrateEntryControlSchema,
} from "@handijitcom/domain-entry-control/sqlite";

const db = new DatabaseSync(":memory:");
migrateDataTables(db);
migrateEntryControlSchema(db);
// The file's clock, fixed at 12 November 2026, 10:00 in Istanbul.
const data = createDataContext(db, {
  now: () => Date.parse("2026-11-12T07:00:00.000Z"),
});

const entry = createEntryControlService(data, {
  // The engine's own check, between the card (100) and the units (600).
  steps: [
    {
      code: "window",
      order: 300,
      check: ({ local }) =>
        local.time < "22:00"
          ? null
          : { reason: "window", message: "Üyeliğin saati dışında." },
    },
  ],
  // What the holder owes, in kuruş. It warns; `blocks: true` refuses.
  debt: { of: () => ({ amount: 75_000 }) },
});

const desk = entry.points.save({
  id: null,
  code: "G1",
  name: "Giriş",
  kind: "screen",
});
const card = entry.credentials.save({
  id: null,
  kind: "card",
  code: "0012345678",
  contact: {
    type: "party.contact",
    id: "0193a3c4-7e21-7a3b-9c4d-2f1e0b9a8c71",
  },
});

// The member comes in with a debt: allowed, and the warning stays on the pass.
const scan = { pointId: desk.id, code: "0012345678" };
const first = entry.gate.scan(scan);
[first.decision, first.direction]; // ["allow", "in"]
first.pass.warnings; // [{ code: "debt", message: "Borcu var: 750,00 TL." }]

// The reader reads the card once more: refused, and still one person inside.
entry.gate.scan(scan).reason; // "repeat"
entry.gate.insideCount(); // 1

// The card is lost: a new one takes its place and the old one stops working.
entry.credentials.replace(card.id, {
  version: card.version,
  reason: "lost",
  code: "0099999999",
});
entry.gate.check(scan).message; // "Bu kart kayıp bildirilmiş."
```

`__tests__/readme.test.ts` runs this example.

## Units from domain-entitlement

The engine joins the two packages; `enrollmentOf` is its own read of the member's enrollment.

```ts
const sourceOf = ({ subject, local }) => {
  const enrollment = enrollmentOf(subject, local.date);
  return {
    owner: { type: "membership.enrollment", id: enrollment.id },
    sourceType: "membership.entry",
    sourceId: `${enrollment.id}|${local.date}`, // one unit a day
  };
};

const units: EntitlementPort = {
  check: (facts) => {
    const source = sourceOf(facts);
    // Today's unit is drawn already: a right to come back today.
    if (entitlement.ledger.forSource(source) !== null) return null;
    const { lines } = entitlement.balance(source.owner, {
      asOf: facts.local.date,
    });
    return (lines[0]?.remaining ?? 0) > 0
      ? null
      : { reason: "no_units", message: "Giriş hakkı kalmadı." };
  },
  consume: (facts) => ({
    type: "entitlement.movement",
    id: entitlement.ledger.consume({
      ...sourceOf(facts),
      amount: 1,
      on: facts.local.date,
    }).id,
  }),
  giveBack: ({ id }) => {
    entitlement.ledger.reverse(id as MovementId);
  },
};
```

- `check` must let today's already drawn unit through; without that line a member who used the last
  unit is refused at the second scan with the wrong reason.
- `consume` answers null for a membership that counts no entries.
- Frozen, expired and cancelled memberships are the engine's `membership` step (order 200), before
  the units are asked for.

## Keeping times

A staff attendance program opens no door: every reading is written, and corrections are new rows.

```ts
const entry = createEntryControlService(data, {
  // One reading, however often the card is held out within two minutes.
  repeatSec: 120,
  // A pass after the last working day is not the employee's.
  holds: ({ subject, local }) => worksOn(subject, local.date),
});

entry.passes.record({ pointId: desk.id, code }); // the reader at the program's computer
// A terminal's file: `imports.passLog`; a fingerprint terminal's users are `terminal_user`s.
entry.passes.addManual({
  pointId: hand.id, // a point of kind "manual"
  subject: { type: "party.contact", id: contactId },
  at: "2026-11-12T15:00:00.000Z",
  direction: "out",
  reason: "Kartını unuttu",
});
entry.passes.reverse(passId, { reason: "Yanlış kart" });

entry.passes.unknown(); // [{ code: "0077", count: 12, firstAt, lastAt }]
const card = entry.credentials.save({
  id: null,
  kind: "card",
  code: "0077",
  contact,
});
entry.passes.assign({ credentialId: card.id }); // { assigned: 12, skipped: 0 }
```

- Every recorded pass is `allow`; whether a second reading counts is the program's calculation.
- At a two-way point the way follows the holder's last pass: the same way when it is read again
  within `repeatSec`, out after an entry that still counts as inside, in otherwise. A code nobody
  holds goes in and out the same way.
- `assign` takes `from` and `to`: call it once for each stretch the program's period lock leaves open.
- The package asks no consent: before a `terminal_user` is saved the program checks the employee's
  explicit consent. No fingerprint, template or image is kept anywhere.

## Concepts

- **Point.** Where a scan is made: a `screen` (a reader at the program's computer), a `terminal` or
  `fingerprint_terminal` whose passes arrive as a file, or `manual` for passes by hand. It lets people `in`, `out` or `both` ways. At a two-way point the
  way is worked out: out for a holder who is inside, in otherwise.
- **Credential.** A `card` with a number, or a `qr` whose text the package generates: 12
  characters, 60 random bits, none of them alike to the eye (no I, L, O, U). A typed QR text is
  refused, so nobody hands out `1001`, `1002`. A `terminal_user` is the holder's number in a
  terminal; only a pass file answers to it, since anybody could type it at a reader. It belongs to a person (`contact`), a unit (`object`)
  or both. A code is unique among **active** credentials, whatever its case.
- **Lost and reissued.** `credentials.replace` switches the old one off with its reason and gives
  the holder a new one, in one transaction. A lost card is refused by name (`lost_credential`).
  Found again, the same number can be given to somebody else as a new record; the passes of the
  first holder stay the first holder's.
- **Decision chain.** Each step has a code, an order and a `check(facts)` that only reads. It
  answers null, a refusal `{ reason, message }` or a warning `{ warning, message }`.

  | Order    | Step                        | Refuses with                                                                            |
  | -------- | --------------------------- | --------------------------------------------------------------------------------------- |
  | 100      | `credential`, the package   | `unknown_credential`, `inactive_credential`, `lost_credential`, `unassigned_credential` |
  | 101..899 | the engine's and a sector's | their own codes (`membership` 200 and `window` 300 are the usual places)                |
  | 600      | `entitlement`, the port     | the port's own code; `not_entitled` when the unit cannot be drawn                       |
  | 700      | `debt`, the port            | `debt`, only when it `blocks`; otherwise a warning                                      |
  | 900      | `repeat`, the package       | `repeat`: the same credential within `repeatSec` (60; 0 switches it off)                |

  A way out meets only the steps that ask for it (`directions`): no rule keeps anybody inside.

- **Scan and check.** `gate.scan` decides, draws the unit, matches the session and writes the pass,
  refused or not. `gate.check` answers the same and writes nothing.
- **Override.** A refused scan is let through once, with a reason of at least 5 characters. A unit
  is drawn when there is one; when there is none the pass says so (`not_entitled` warning).
- **Inside.** An entry no way out followed, for `insideHours` (12) at most. A forgotten way out
  therefore ends by itself, and the next scan is an entry that meets the whole chain; a visit past
  midnight is still one visit. A program with longer stays gives its own hours.
- **One person, several cards.** A person's cards are one person. A unit's cards (a flat's, with no
  person on them) are each somebody else.
- **Reversing.** The log is append-only. `passes.reverse` adds a reversing row; the day's unit goes
  back with the last pass that rests on it.
- **Pass file.** `imports.passLog` plugs into data's `createImportPipeline` (preview, commit,
  undo). The terminal decided already: the chain does not run and no unit is drawn. The same row is
  never two passes, in a second import or on another computer.
- **Merged contacts.** `moveSubject(type, fromId, toId, reason?)` moves cards, passes and visits; it
  is synchronous and runs in the merge's transaction:

  ```ts
  onContactMerge: ({ from, to }) => {
    entry.moveSubject("party.contact", from, to);
  };
  ```

## Limits worth knowing

- **A copied QR code cannot be told from the original**: a printed or photographed code is the same
  text. What helps: the repeat window, `facts.insideSince` (a step can warn that the holder is
  inside already) and `credentials.replace`, which ends every copy at once.
- **A lent card** reads as its holder. The gate screen shows whose card it is; the attendant looks.
- `gate.scan` trusts the computer's clock; data's clock never goes back within a file.
- The debt of an imported pass is not asked: the file is the past.
- A code is one active credential's, whichever terminal: number the users alike in every terminal.

## API reference

### Pure entry (`@handijitcom/domain-entry-control`)

| Export                                                                                                                         | What it is                                                             |
| ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `decide(facts, steps?, { entitlement?, debt?, repeatSec?, texts? })`, `checkSteps`, `debtVerdict`, `STEP_ORDER`, `REASONS`     | The decision chain, pure                                               |
| `generateQrCode()`, `codeKey(code)`, `normalizePlate(plate)`, `plateKey(plate)`, `localTimeOf(at, timeZone)`                   | A new QR text, comparison keys, a kept plate, the company's wall clock |
| `PASS_IMPORT_FIELDS`, `IMPORT_KINDS`, `cellText`, `cellInstant`, `cellDirection`, `cellDecision`                               | A pass file's columns and cells                                        |
| `EntryControlError`, `isEntryControlError`, `reviveEntryControlError`, `invalidFields`                                         | The refusal, `@handijitcom/data`'s `ServiceError`                      |
| `ENTRY_CONTROL_TEXTS`, `mergeEntryControlTexts`, `fillText`                                                                    | The Turkish sentences and a program's replacements                     |
| `CREDENTIAL_KINDS`, `INACTIVE_REASONS`, `POINT_KINDS`, `POINT_DIRECTIONS`, `DIRECTIONS`, `DECISIONS`, `PASS_SOURCES`, `LIMITS` | The fixed lists and limits                                             |

### Service (`@handijitcom/domain-entry-control/sqlite`)

`createEntryControlService(data, { steps?, entitlement?, debt?, matchSession?, holds?, repeatSec?, insideHours?, timeZone?, texts? })`
over the host's `DataContext`; every write runs in one transaction and is journaled. `repeatSec`,
`insideHours` and `debt.blocks` may be functions, read at each use, so a changed setting counts at
the next scan.

| Member                                                                                                                                                                                                                   | What it does                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `points.save`, `get`, `byCode`, `list`, `remove`, `restore`                                                                                                                                                              | Scan points                                                     |
| `credentials.save`, `get`, `byCode`, `list`, `remove`, `restore`                                                                                                                                                         | Cards and QR codes                                              |
| `credentials.replace(id, { version, reason, code? })`                                                                                                                                                                    | A new one for a lost or damaged one: `{ credential, replaced }` |
| `gate.scan({ pointId, code, at?, direction? })`                                                                                                                                                                          | One scan, decided and written                                   |
| `gate.check(scan)`                                                                                                                                                                                                       | What the scan would answer; writes nothing                      |
| `gate.override({ passId, reason, at? })`                                                                                                                                                                                 | Lets a refused scan through: `{ override, pass }`               |
| `gate.inside({ at?, since? })`, `insideCount`, `feed({ pointId?, limit? })`                                                                                                                                              | Who is inside; the gate screen's latest passes and counts       |
| `passes.get`, `list({ from?, to?, pointId?, credentialId?, subject?, decision?, source?, warned?, limit? })`                                                                                                             | The log, newest first                                           |
| `passes.reverse(id, { reason? }?)`                                                                                                                                                                                       | Takes a pass back                                               |
| `passes.record({ pointId, code, at?, direction? })`                                                                                                                                                                      | Writes a reading as it is; nothing is decided                   |
| `passes.addManual({ pointId, subject, at, direction, reason })`                                                                                                                                                          | A pass by hand                                                  |
| `passes.unknown({ from?, to?, pointId?, limit? })`                                                                                                                                                                       | The codes nobody holds: `{ code, count, firstAt, lastAt }`      |
| `passes.assign({ credentialId, from?, to? })`                                                                                                                                                                            | Gives a code's passes to its holder: `{ assigned, skipped }`    |
| `visits.save`, `leave(id, version, at?)`, `get`, `list`, `inside`, `remove`, `restore`                                                                                                                                   | Visitors                                                        |
| `imports.passLog`                                                                                                                                                                                                        | `{ kind, fields, process, undo }` for data's import pipeline    |
| `moveSubject(type, fromId, toId, reason?)`                                                                                                                                                                               | Moves every reference of a merged record: `{ moved }`           |
| `ENTRY_CONTROL_MODULE`, `migrateEntryControlSchema(db, { transaction? })`, `entryControlSchemaVersion`, `ENTRY_CONTROL_SCHEMA_SQL`, `ENTRY_CONTROL_SCHEMA_STEPS`, `ENTRY_CONTROL_SCHEMA_VERSION`, `ENTRY_CONTROL_TABLES` | The tables and their migration                                  |

## Tables

| Table                     | What it holds                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------ |
| `entrycontrol_point`      | A scan point; its code unique among live points                                                  |
| `entrycontrol_credential` | A card or a QR code, its person and unit; the code unique among live active ones                 |
| `entrycontrol_pass`       | Every scan: who, where, which way, the decision, the reason, the warnings, the session, the unit |
| `entrycontrol_override`   | An override: the refused pass, the granted one, the reason                                       |
| `entrycontrol_visit`      | A visit: the visitor, whom they visit, the plate, in and out                                     |
| `entrycontrol_schema`     | The module's schema version                                                                      |

## Errors

Every refusal of a call is an `EntryControlError` with a Turkish sentence, the `fields` it concerns
and one of the codes `INVALID`, `NOT_FOUND`, `CONFLICT`, `WRONG_STATUS`; a stale `version` is data's
`VERSION_CONFLICT`. A refused scan is no error: it is an answer with `decision: "deny"`. A step or a
port that answers nonsense is the program's mistake and throws a `TypeError`.

## Contributing

```sh
npm ci
npm run verify   # lint, architecture, typecheck, tests (100 %), build, build checks, size, publint, attw, smoke
```

## Releasing

A push to `master` with a version not yet on npm publishes it with provenance, tags it and
creates the GitHub Release from this package's `CHANGELOG.md`.

## Migrating from @handijit/domain-entry-control

- `gate.read` is `gate.scan`, and it takes no `kind`: a reader cannot tell a card from a QR code.
- Credential kinds are `card` and `qr`. PINs, fingerprints, plates as credentials, the secret with
  its cipher and the plate file import are gone.
- `credentials.save` generates a QR code's text; `credentials.replace` reissues.
- Point kinds are `screen` and `terminal`.
- `insideDays` is `insideHours`, 12 by default.
- An override and a visit carry no user and no source.

## License

[MIT](./LICENSE)
