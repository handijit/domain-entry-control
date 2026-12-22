import type { CellValue, ImportField } from "@handijitcom/data";
import { isCalendarDate, searchText } from "@handijitcom/data";
import { zonedTimeToInstant } from "@handijitcom/date";

import type { Decision, Direction } from "../types/model";

/**
 * The columns of a terminal's pass file (`imports.passLog`): who (the card number
 * or the QR code's text), when (one date-and-time column, or a date and a time), where (the
 * device's code, which is the point's code) and, when the file has them, which way and the
 * device's own decision.
 */
const PASS_IMPORT_FIELDS: readonly ImportField[] = Object.freeze([
  {
    key: "code",
    label: "Kart no",
    type: "text",
    required: true,
    aliases: [
      "kart",
      "kart no",
      "kart numarasi",
      "kart kodu",
      "card",
      "card no",
      "kullanici no",
      "user id",
      "id no",
      "sicil no",
      "personel no",
    ],
  },
  {
    key: "date",
    label: "Tarih",
    type: "date",
    required: true,
    aliases: [
      "tarih",
      "tarih saat",
      "zaman",
      "date",
      "datetime",
      "time stamp",
      "olay zamani",
    ],
    hint: "Saat aynı sütundaysa saat sütununu boş bırakın.",
  },
  {
    key: "time",
    label: "Saat",
    type: "text",
    required: false,
    aliases: ["saat", "time", "olay saati"],
  },
  {
    key: "point",
    label: "Cihaz / nokta",
    type: "text",
    required: false,
    aliases: [
      "cihaz",
      "cihaz no",
      "terminal",
      "kapi",
      "nokta",
      "okuyucu",
      "device",
      "reader",
    ],
    hint: "Okutma noktasının kodu. Dosyada yoksa içe aktarırken nokta seçilir.",
  },
  {
    key: "direction",
    label: "Yön",
    type: "text",
    required: false,
    aliases: ["yon", "giris cikis", "direction", "in out"],
    hint: "Giriş ya da çıkış.",
  },
  {
    key: "result",
    label: "Sonuç",
    type: "text",
    required: false,
    aliases: ["sonuc", "durum", "result", "status"],
    hint: "Geçti ya da ret; yoksa her satır geçiş sayılır.",
  },
] satisfies ImportField[]);

/** A cell as trimmed text; empty for an empty cell. */
const cellText = (value: CellValue | undefined): string => {
  if (value === null || value === undefined || typeof value === "boolean")
    return "";
  if (value instanceof Date)
    return Number.isNaN(value.getTime()) ? "" : value.toISOString();
  return String(value).trim();
};

const pad = (value: number): string => String(value).padStart(2, "0");

const DAY_ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](.+))?$/;
const DAY_TR = /^(\d{1,2})[./](\d{1,2})[./](\d{4})(?:\s+(.+))?$/;
const CLOCK = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

/** A clock text (`8:05`, `08:05:30`) as `HH:MM:SS`; null when it is not one. */
const clockOf = (text: string): string | null => {
  const match = CLOCK.exec(text);
  if (match === null) return null;
  const [, h, m, s = "0"] = match;
  if (Number(h) > 23 || Number(m) > 59 || Number(s) > 59) return null;
  return `${pad(Number(h))}:${m as string}:${pad(Number(s))}`;
};

/** A spreadsheet's date (its UTC fields are the wall clock) as its day and clock. */
const wallOf = (date: Date): { day: string; clock: string } => ({
  day: `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`,
  clock: `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`,
});

/** A date cell as its day and, when it has one, its clock; null when it cannot be read. */
const dayOf = (
  value: CellValue | undefined
): { day: string; clock: string | null } | null => {
  if (value instanceof Date)
    return Number.isNaN(value.getTime()) ? null : wallOf(value);
  const text = cellText(value);
  const iso = DAY_ISO.exec(text);
  const tr = iso === null ? DAY_TR.exec(text) : null;
  const day =
    iso !== null
      ? `${iso[1] as string}-${iso[2] as string}-${iso[3] as string}`
      : tr !== null
        ? `${tr[3] as string}-${pad(Number(tr[2]))}-${pad(Number(tr[1]))}`
        : null;
  if (day === null || !isCalendarDate(day)) return null;
  const rest = (iso ?? tr)?.[4];
  if (rest === undefined) return { day, clock: null };
  const clock = clockOf(rest.replace(/(?:\.\d+)?Z?$/, ""));
  return clock === null ? null : { day, clock };
};

/** A time cell as `HH:MM:SS`: a date's clock, a fraction of a day, or `HH:MM[:SS]`. */
const timeOf = (value: CellValue | undefined): string | null => {
  // An invalid date reads as an empty cell (`cellText`), so it never comes here.
  if (value instanceof Date) return wallOf(value).clock;
  if (typeof value === "number") {
    if (!(value >= 0 && value < 1)) return null;
    const seconds = Math.round(value * 86_400);
    return `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
  }
  return clockOf(cellText(value));
};

/**
 * A pass's instant from a date cell and an optional time cell, read on the company's wall
 * clock (`timeZone`): `2026-11-14 08:30`, `14.11.2026 08:30:15`, a
 * spreadsheet date, or a day with its time in the second cell. Null when the day or the time
 * cannot be read.
 */
const cellInstant = (
  date: CellValue | undefined,
  time: CellValue | undefined,
  timeZone: string
): string | null => {
  const day = dayOf(date);
  if (day === null) return null;
  const clock = cellText(time) === "" ? day.clock : timeOf(time);
  if (clock === null) return null;
  return new Date(
    zonedTimeToInstant(day.day, clock, { timeZone })
  ).toISOString();
};

const DIRECTION_WORDS: Readonly<Record<string, Direction>> = {
  giris: "in",
  g: "in",
  in: "in",
  i: "in",
  entry: "in",
  enter: "in",
  girdi: "in",
  cikis: "out",
  c: "out",
  out: "out",
  o: "out",
  exit: "out",
  cikti: "out",
};

const RESULT_WORDS: Readonly<Record<string, Decision>> = {
  gecti: "allow",
  gecis: "allow",
  izin: "allow",
  onay: "allow",
  basarili: "allow",
  allow: "allow",
  allowed: "allow",
  granted: "allow",
  ok: "allow",
  ret: "deny",
  red: "deny",
  reddedildi: "deny",
  basarisiz: "deny",
  deny: "deny",
  denied: "deny",
  rejected: "deny",
};

/** A word read through a table after folding (`Giriş` → `giris`); null when empty, undefined when unknown. */
const wordOf = <T>(
  table: Readonly<Record<string, T>>,
  value: CellValue | undefined
): T | null | undefined => {
  const folded = searchText(cellText(value));
  if (folded === "") return null;
  return Object.hasOwn(table, folded) ? table[folded] : undefined;
};

/** A direction cell (`Giriş`, `ÇIKIŞ`, `in`): null when empty, undefined when unreadable. */
const cellDirection = (
  value: CellValue | undefined
): Direction | null | undefined => wordOf(DIRECTION_WORDS, value);

/** A result cell (`Geçti`, `Ret`): null when empty, undefined when unreadable. */
const cellDecision = (
  value: CellValue | undefined
): Decision | null | undefined => wordOf(RESULT_WORDS, value);

export {
  cellDecision,
  cellDirection,
  cellInstant,
  cellText,
  PASS_IMPORT_FIELDS,
};
