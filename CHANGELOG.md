# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
