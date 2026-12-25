# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.1.2] - 2026-12-25

### Fixed

- The passes of a gate are read by the index of their overrides; each row read every override.

## [1.1.1] - 2026-12-23

### Fixed

- The debt warning writes the amount as every screen does: "Borcu var: 1.250,50 TL.", not "₺1.250,50".

## [1.1.0] - 2026-12-22

For programs that keep times and open no door (staff attendance). A file of 1.0.0 gets one new
index (schema version 2); no row changes.

### Added

- **`passes.record`**: writes what a reader read, with no step, unit, debt or refusal. A code nobody
  holds is kept without a subject.
- **`passes.addManual`**: a forgotten scan written by hand, with its reason (source `manual`).
- **`passes.unknown` and `passes.assign`**: the codes nobody holds, and giving their passes to their
  holder in new rows (warning `assigned`). The same file imported again still adds nothing, and
  undoing its import takes the new rows back.
- `passes.reverse(id, { reason })` keeps the reason on the reversing row.
- The credential kind **`terminal_user`**: the holder's number in a (fingerprint) terminal. Only a
  pass file answers to it; typed at a reader it is unknown.
- The point kinds `fingerprint_terminal` and `manual`.
- The service option **`holds`**: whether a recorded pass is its credential's holder's on that day.

### Changed

- A pass file goes in faster: each question is prepared once, and a pass's facts are gathered only
  when `matchSession` is given.

### Fixed

- In a pass file without a way column, a card read twice within the repeat window went in and out
  at once and turned the rest of the day round. The second reading goes the same way now.
- In such a file a code nobody holds started every file with a way in.

## [1.0.0] - 2026-12-22

First release under the `@handijitcom` scope: previously `@handijit/domain-entry-control`,
unpublished and used by no program, rebuilt for the membership engine. The archive build and this
one were run side by side on 80 random worlds (7,280 answers) of what both do; with the names
below mapped and the inside window set alike they did not differ.

### Added

- **The `debt` port**: a holder who owes is let in with a warning the pass keeps
  (`pass.warnings`, `passes.list({ warned })`); `blocks` makes it a refusal. Any step may warn.
- **The `entitlement` port**: units are checked, drawn in the pass's transaction and given back by
  `passes.reverse` with the last pass that rests on them. A unit that cannot be drawn refuses the
  entry.
- **Generated QR codes** (`generateQrCode`, 60 random bits); a typed QR text is refused.
- **`credentials.replace`** for a lost or damaged card, and the refusal `lost_credential`.
- `gate.check`, which decides and writes nothing.
- `moveSubject` for merged contacts.
- `facts.insideSince` for a step that warns of a card in use twice.
- `ENTRY_CONTROL_MODULE` for an engine's migration chain.

### Changed

- **Renamed** to `@handijitcom/domain-entry-control`; `gate.read` is `gate.scan` and takes no `kind`.
- An entry counts as inside for `insideHours` (12 by default) instead of `insideDays` (7).
- A code is unique among active credentials, so a found card can be given to somebody else.
- Point kinds are `screen` and `terminal`. Refusals use the shared codes with `fields`.
- One schema step.

### Removed

- PIN, fingerprint and plate credentials, the secret and its cipher, the plate file import, the
  user of an override and the source of a visit.

### Fixed

- After a forgotten way out the next day's entry was taken as a way out: the chain did not run and
  an expired member walked in.
- An override of a scan whose code had been given out again could fail.
- A code that is too long was called empty.
- A pass file's refused row turned the holder's way round, and a file overlapping an earlier import
  gave its new rows the wrong way.
- The cards of one flat were taken as one person.
- One person's passes were read by a scan of the whole log.
