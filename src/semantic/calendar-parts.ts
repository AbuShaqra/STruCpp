// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The constant parts of a CONCAT_ function of IEC 61131-3 Table 36 that name
 * no date or time of day: month 13, 29 February of a common year, minute 60.
 * The function calculates with them all the same.
 */

const DATE_PARTS = ["YEAR", "MONTH", "DAY"];
const TIME_PARTS = ["HOUR", "MINUTE", "SECOND", "MILLISECOND"];

const PARTS: ReadonlyMap<string, readonly string[]> = new Map([
  ["CONCAT_DATE", DATE_PARTS],
  ["CONCAT_TOD", TIME_PARTS],
  ["CONCAT_LTOD", TIME_PARTS],
  ["CONCAT_DT", [...DATE_PARTS, ...TIME_PARTS]],
  ["CONCAT_LDT", [...DATE_PARTS, ...TIME_PARTS]],
]);

const RANGES: Readonly<Record<string, readonly [bigint, bigint]>> = {
  MONTH: [1n, 12n],
  HOUR: [0n, 23n],
  MINUTE: [0n, 59n],
  SECOND: [0n, 59n],
  MILLISECOND: [0n, 999n],
};

/** The inputs of the function `name` that are parts of a date or time, in order. */
export function calendarParts(name: string): readonly string[] | undefined {
  return PARTS.get(name.toUpperCase());
}

/** The days of `month`, the most it can have where `year` is not known; 31 for an unknown month. */
function daysOf(year: bigint | undefined, month: bigint | undefined): bigint {
  if (month === undefined) return 31n;
  if (month === 2n) {
    const leap =
      year === undefined ||
      (year % 4n === 0n && (year % 100n !== 0n || year % 400n === 0n));
    return leap ? 29n : 28n;
  }
  return [4n, 6n, 9n, 11n].includes(month) ? 30n : 31n;
}

/** Each part of `values`, the constants given to `name`, that no date or time has, with why. */
export function impossibleParts(
  name: string,
  values: ReadonlyMap<string, bigint>,
): Array<{ part: string; message: string }> {
  const found: Array<{ part: string; message: string }> = [];
  const refuse = (part: string, low: bigint, high: bigint, of = ""): void => {
    const value = values.get(part);
    if (value === undefined || (value >= low && value <= high)) return;
    const isDate = DATE_PARTS.includes(part);
    found.push({
      part,
      message: `${part} of ${name.toUpperCase()} is ${value}, outside ${low} to ${high}${of}: there is no such ${isDate ? "date" : "time of day"}, but the value is calculated with it`,
    });
  };
  for (const [part, [low, high]] of Object.entries(RANGES)) {
    refuse(part, low, high);
  }
  const month = values.get("MONTH");
  // A month that does not exist is reported alone
  if (month === undefined || (month >= 1n && month <= 12n)) {
    const year = values.get("YEAR");
    const shown =
      month === undefined
        ? ""
        : ` for month ${month}${month === 2n && year !== undefined ? ` of ${year}` : ""}`;
    refuse("DAY", 1n, daysOf(year, month), shown);
  }
  return found;
}
