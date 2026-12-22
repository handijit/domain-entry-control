import { uniqueKey } from "@handijitcom/data";
import { getIsoWeekday, instantToZonedTime } from "@handijitcom/date";
import { isLicensePlate } from "@handijitcom/tr";

import type { LocalTime } from "../types/model";
import { LIMITS } from "./constants";

/**
 * The characters of a generated QR code: digits and capitals without I, L, O and U. A reader
 * types them like a keyboard, and these come out the same on a Turkish and an English layout.
 */
const QR_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * A new QR code's text: 12 characters from the system's random source (60 bits), so a code can
 * be neither guessed nor counted up from another member's.
 */
const generateQrCode = (): string =>
  Array.from(
    crypto.getRandomValues(new Uint8Array(LIMITS.qrCode)),
    (byte) => QR_ALPHABET[byte % QR_ALPHABET.length]
  ).join("");

/** The key a code is found by, whatever its case and spacing (`@handijitcom/data`'s `uniqueKey`). */
const codeKey = (code: string): string => uniqueKey(code);

const PLATE_PARTS = /^(\d{2})([A-Z]{1,3})(\d{2,5})$/;
const OTHER_PLATE = /^[A-Z0-9]+(?:[ -][A-Z0-9]+)*$/;

/** A plate's lookup key: upper case without spaces (`34ABC123`). */
const plateKey = (plate: string): string =>
  plate.replace(/\s+/g, "").toLocaleUpperCase("en-US");

/**
 * A plate as it is kept: a civil Turkish plate's three parts with a space between
 * (`34 ABC 123`), any other plate (a foreign visitor's) in upper case; null when it is neither:
 * letters, digits, single spaces and hyphens, at most `LIMITS.plate`.
 */
const normalizePlate = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const shown = value.trim().replace(/\s+/g, " ").toLocaleUpperCase("en-US");
  const parts = PLATE_PARTS.exec(plateKey(shown));
  if (parts !== null && isLicensePlate(shown))
    return `${parts[1] as string} ${parts[2] as string} ${parts[3] as string}`;
  return shown.length <= LIMITS.plate && OTHER_PLATE.test(shown) ? shown : null;
};

/**
 * The company's wall clock at an instant (`@handijitcom/date`): the day, the minute and the ISO
 * weekday a rule about hours reads.
 */
const localTimeOf = (at: string, timeZone: string): LocalTime => {
  const ms = Date.parse(at);
  const zoned = instantToZonedTime(ms, { timeZone });
  return {
    date: zoned.date,
    time: zoned.time.slice(0, 5),
    weekday: getIsoWeekday(ms, { timeZone }),
  };
};

export { codeKey, generateQrCode, localTimeOf, normalizePlate, plateKey };
