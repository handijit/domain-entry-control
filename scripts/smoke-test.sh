#!/bin/sh
# The gate measures the source; this measures the tarball a consumer installs. It packs the built
# package, installs the tarball into an empty project with its peers from npm, loads every entry
# by its published name as an ES module and as CommonJS, and runs real work through each: a
# migrated file where a member with a debt is let in with a warning, the same card read again is
# refused, the lost card stops working and the member is inside once.
# Run it after `npm run build`. Network access is needed for the peers.
set -e

ROOT="$(pwd)"
TARBALL="$ROOT/$(npm pack --silent | tail -n 1)"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"; rm -f "$TARBALL"' EXIT
cd "$WORK"
npm init -y >/dev/null
npx --prefix "$ROOT" handijit-smoke-install "$ROOT" --tarball "$TARBALL" @handijitcom/data \
  @handijitcom/date @handijitcom/tr

cat > esm.mjs <<'JS'
import { DatabaseSync } from "node:sqlite";

import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import { generateQrCode, isEntryControlError } from "@handijitcom/domain-entry-control";
import { createEntryControlService, migrateEntryControlSchema } from "@handijitcom/domain-entry-control/sqlite";

const db = new DatabaseSync(":memory:");
migrateDataTables(db);
migrateEntryControlSchema(db);
const entry = createEntryControlService(createDataContext(db), { debt: { of: () => ({ amount: 75000 }) } });
const desk = entry.points.save({ id: null, code: "G1", name: "Giriş", kind: "screen" });
const contact = { type: "party.contact", id: "0193a3c4-7e21-7a3b-9c4d-000000000001" };
const card = entry.credentials.save({ id: null, kind: "card", code: "0012345678", contact });
const scan = (code) => entry.gate.scan({ pointId: desk.id, code });
const first = scan("0012345678");
const second = scan("0012345678");
entry.credentials.replace(card.id, { version: 1, reason: "lost", code: "0099999999" });
let refused = false;
try {
  entry.credentials.save({ id: null, kind: "card", code: "0099999999" });
} catch (error) {
  refused = isEntryControlError(error);
}
if (
  first.decision !== "allow" ||
  first.warnings[0]?.message !== "Borcu var: 750,00 TL." ||
  second.reason !== "repeat" ||
  scan("0012345678").reason !== "lost_credential" ||
  entry.gate.insideCount() !== 1 ||
  !refused ||
  generateQrCode().length !== 12
)
  throw new Error("ESM: the entries do not work together");
console.log("@handijitcom/domain-entry-control and its /sqlite entry: ESM OK");
JS

cat > cjs.cjs <<'JS'
const { DatabaseSync } = require("node:sqlite");

const { migrateDataTables } = require("@handijitcom/data/sqlite");
const { EntryControlError, normalizePlate } = require("@handijitcom/domain-entry-control");
const { ENTRY_CONTROL_SCHEMA_VERSION, migrateEntryControlSchema } = require("@handijitcom/domain-entry-control/sqlite");

if (new EntryControlError("x", "BLOCKED").name !== "EntryControlError" || normalizePlate("34abc123") !== "34 ABC 123")
  throw new Error("CJS: the pure entry is broken");
const db = new DatabaseSync(":memory:");
migrateDataTables(db);
if (migrateEntryControlSchema(db).to !== ENTRY_CONTROL_SCHEMA_VERSION)
  throw new Error("CJS: the sqlite entry is broken");
console.log("@handijitcom/domain-entry-control and its /sqlite entry: CJS OK");
JS

node esm.mjs
node cjs.cjs
