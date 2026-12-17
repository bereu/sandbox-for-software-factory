import { describe, expect, test } from "bun:test";
import { parseHttpDate } from "./http-date";

const NOW = Date.UTC(2026, 9, 21);
const INSTANT = Date.UTC(1994, 10, 6, 8, 49, 37);

describe("parseHttpDate", () => {
  test.each([
    ["IMF-fixdate", "Sun, 06 Nov 1994 08:49:37 GMT"],
    ["RFC 850", "Sunday, 06-Nov-94 08:49:37 GMT"],
    ["asctime", "Sun Nov  6 08:49:37 1994"],
  ])("reads the %s form as GMT", (_form, text) => {
    expect(parseHttpDate(text, NOW)).toBe(INSTANT);
  });

  test("reads an RFC 850 year more than 50 years ahead as the past century", () => {
    expect(parseHttpDate("Thursday, 01-Jan-80 00:00:00 GMT", NOW)).toBe(Date.UTC(1980, 0, 1));
    expect(parseHttpDate("Tuesday, 01-Jan-75 00:00:00 GMT", NOW)).toBe(Date.UTC(2075, 0, 1));
  });

  test.each([
    "Sun, 06 Nov 1994 08:49:37 UTC",
    "sun, 06 nov 1994 08:49:37 gmt",
    "Sun, 06 Foo 1994 08:49:37 GMT",
    "1994-11-06",
    "",
  ])("rejects %p", (text) => {
    expect(parseHttpDate(text, NOW)).toBeUndefined();
  });
});
