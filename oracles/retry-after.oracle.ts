/*
This oracle owns `parseRetryAfter`'s promise to turn an HTTP `Retry-After`
field value into a delay in milliseconds, checked on the value that
`parseRetryAfter(header, now)` returns. It owns
`src/lib/errors.ts#parseRetryAfter`.

```ts
parseRetryAfter("120", now) // → 120000: delay-seconds × 1000
parseRetryAfter("Wed, 21 Oct 2026 07:30:00 GMT", now) // → max(0, that instant − now)
parseRetryAfter("Wed Oct 21 07:30:00 2026", now) // → the same instant: asctime is GMT too
parseRetryAfter("1.5", now) // → undefined: neither delay-seconds nor an HTTP-date
parseRetryAfter(null, now) // → undefined
```

`Number("0x10")` is 16 and `Number("")` is 0, so a parser built on `Number`
honors values no server may send, and `Date.parse` reads an asctime date in
the machine's own time zone: "Wed Oct 21 07:30:00 2026" means 07:30 GMT, not
07:30 in Tokyo.

Two grammars meet here. Delay-seconds is one or more ASCII digits. An
HTTP-date is one instant written in one of three forms: IMF-fixdate, the
obsolete RFC 850 form with a two-digit year, and asctime; all three are GMT.

For every delay-seconds value d, the result is d × 1000 (RFC 9110 §10.2.3:
`Retry-After = HTTP-date / delay-seconds`, `delay-seconds = 1*DIGIT`). For
every HTTP-date in any of the three forms naming instant t, the result is
max(0, t − now): a date in the past means "retry now" (RFC 9110 §5.6.7:
"A recipient that parses a timestamp value in an HTTP field MUST accept all
three HTTP-date formats"; "HTTP-date is case sensitive"). For every other
string, the result is undefined, and so it is for an absent field; the caller
then falls back to its own backoff. Decision by bereu (GitHub bereu),
2026-12-17: values outside the RFC 9110 grammar are rejected, not repaired.

The model reads the history's meaning, never the header text: the delay's
digits, or the instant and `now`. The histories render that meaning into
each form, and the invalid ones decorate a valid value (a sign, a fraction,
an exponent, a hex prefix, padding, an ISO date, a non-GMT zone, an unknown month, the wrong
case), so each is invalid by construction. The driver calls
`parseRetryAfter` with the rendered header and records what it returns, or
the error it throws, so a crash is a wrong answer.

An RFC 850 date carries only two digits of its year, so the instant it
names depends on `now`: RFC 9110 reads a year more than fifty years ahead
as the most recent past year with those digits. The histories therefore pick
each instant's year relative to `now`, from 49 years back to 50 ahead, which
is exactly the window a two-digit year can name; the edges are the year
fifty ahead (still ahead) and the year 49 back (in the previous century).

Limits: delay-seconds has at most 12 digits, so d × 1000 stays exact in a
double. `now` lies between 2020 and 2040, and instants are whole seconds.
Weekday names are rendered correctly; a header whose weekday contradicts
its date, or whose day or time is out of range (31 Feb, 99:99:99), is not
generated: RFC 9110's grammar admits both, and what they mean is undecided.
Delay-seconds long enough to overflow a double is undecided too.
*/
import { array, constantFrom, integer, record } from "fast-check";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { parseRetryAfter } from "../src/lib/errors.ts";

const RESULT = "result";
const ZERO = "zero";
const FUTURE = "future";
const ASCTIME = "asctime";
const IMF = "imf";
const RFC850 = "rfc850";
const PAST = "past";
const LEADING = "leading-zero";
const ONE_DIGIT_DAY = "asctime-one-digit-day";
const CENTURY_BACK = "rfc850-previous-century";
const FIFTY_AHEAD = "rfc850-fifty-years-ahead";
const YEAR_SECONDS = 365 * 86400;
const SEEDS = [20261217];
const NOW = integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2040, 0, 1) });
const INSTANT = integer({
  min: Date.UTC(2000, 0, 1) / 1000,
  max: Date.UTC(2060, 0, 1) / 1000 - 1,
});
const DIGITS = array(integer({ min: 0, max: 9 }), { minLength: 1, maxLength: 12 });

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LONG_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const at = (list: readonly string[], index: number): string => list[index] ?? "?";
const pad2 = (n: number): string => String(n).padStart(2, "0");

/** The calendar fields of a whole-second instant, in GMT. */
function fields(seconds: number) {
  const d = new Date(seconds * 1000);
  return {
    day: at(DAYS, d.getUTCDay()),
    longDay: at(LONG_DAYS, d.getUTCDay()),
    date: d.getUTCDate(),
    month: at(MONTHS, d.getUTCMonth()),
    monthNumber: d.getUTCMonth() + 1,
    year: d.getUTCFullYear(),
    time: `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`,
  };
}

type DateForm = "imf" | "rfc850" | "asctime";

/** RFC 9110 §5.6.7's three forms of one instant. */
function renderDate(form: DateForm, seconds: number): string {
  const f = fields(seconds);
  if (form === "imf") return `${f.day}, ${pad2(f.date)} ${f.month} ${f.year} ${f.time} GMT`;
  if (form === "rfc850")
    return `${f.longDay}, ${pad2(f.date)}-${f.month}-${pad2(f.year % 100)} ${f.time} GMT`;
  return `${f.day} ${f.month} ${String(f.date).padStart(2, " ")} ${f.time} ${f.year}`;
}

interface Plan {
  header: string | null;
  now: number;
  expected: number | undefined;
  states: string[];
}

function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void): void {
  try {
    observe(RESULT, parseRetryAfter(plan.header, plan.now));
  } catch (error) {
    observe(RESULT, error instanceof Error ? error : String(error));
  }
}

const checkLaw =
  (law: string) =>
  (
    _plan: Plan,
    observations: ReadonlyArray<{ checkpoint: string; value: unknown }>,
    expected: number | undefined,
  ) =>
    differs(RESULT, law, observations.find((o) => o.checkpoint === RESULT)?.value, expected) ??
    pass;

const shiftResult = (trace: ReadonlyArray<{ checkpoint: string; value: unknown }>) =>
  trace.map((o) =>
    o.checkpoint === RESULT ? { ...o, value: typeof o.value === "number" ? o.value + 1000 : 0 } : o,
  );

// Law 1: delay-seconds.
const DELAY = "delay-seconds is milliseconds";
type DelayHistory = { digits: number[]; now: number };

oracleProperty({
  id: "retry-after-delay-seconds",
  owns: ["src/lib/errors.ts#parseRetryAfter"],
  law: {
    statement: "For every delay-seconds value d (1*DIGIT), parseRetryAfter returns d × 1000.",
    authority:
      "RFC 9110 §10.2.3: Retry-After = HTTP-date / delay-seconds; delay-seconds = 1*DIGIT.",
    limits: "At most 12 digits, so d × 1000 is exact in a double.",
  },
  histories: {
    arbitrary: record({ digits: DIGITS, now: NOW }),
    states: [ZERO, LEADING],
    runs: 100,
    fixedSeeds: SEEDS,
    constructed: [
      {
        name: ZERO,
        enters: [ZERO],
        build: (b: DelayHistory): DelayHistory => ({ ...b, digits: [0] }),
      },
      {
        name: "leading zero",
        enters: [LEADING],
        build: (b: DelayHistory): DelayHistory => ({ ...b, digits: [0, 0, 7] }),
      },
    ],
  },
  resolve: (h): Plan => {
    const states: string[] = [];
    if (h.digits.every((n) => n === 0)) states.push(ZERO);
    else if (h.digits[0] === 0) states.push(LEADING);
    // The model: the digits read as a decimal number, in seconds.
    const seconds = h.digits.reduce((acc, n) => acc * 10 + n, 0);
    return { header: h.digits.join(""), now: h.now, expected: seconds * 1000, states };
  },
  model: (plan) => plan.expected,
  reached: (plan) => plan.states,
  driver,
  check: checkLaw(DELAY),
  calibrations: [
    {
      name: "off by one second",
      law: DELAY,
      history: { constructed: ZERO },
      corrupt: shiftResult,
    },
  ],
});

// Law 2: HTTP-date in all three forms.
const DATE = "HTTP-date is the delay until that instant";
type DateHistory = { form: DateForm; yearOffset: number; secondOfYear: number; now: number };

const dateHistory = (b: DateHistory, form: DateForm, yearOffset: number): DateHistory => ({
  ...b,
  form,
  yearOffset,
});

oracleProperty({
  id: "retry-after-http-date",
  owns: ["src/lib/errors.ts#parseRetryAfter"],
  law: {
    statement:
      "For every HTTP-date in IMF-fixdate, RFC 850, or asctime form naming instant t, parseRetryAfter returns max(0, t − now); all three forms are GMT.",
    authority:
      'RFC 9110 §5.6.7: "A recipient that parses a timestamp value in an HTTP field MUST accept all three HTTP-date formats"; all are GMT.',
    limits:
      "Instants from 49 years before now's year to 50 after, in whole seconds; now from 2020 to 2040; weekdays always match the date.",
  },
  histories: {
    arbitrary: record({
      form: constantFrom<DateForm>("imf", "rfc850", "asctime"),
      yearOffset: integer({ min: -49, max: 50 }),
      secondOfYear: integer({ min: 0, max: YEAR_SECONDS - 1 }),
      now: NOW,
    }),
    states: [IMF, RFC850, ASCTIME, PAST, FUTURE, ONE_DIGIT_DAY, CENTURY_BACK, FIFTY_AHEAD],
    runs: 100,
    fixedSeeds: SEEDS,
    constructed: [
      {
        name: "imf future",
        enters: [IMF, FUTURE],
        build: (b: DateHistory): DateHistory => dateHistory(b, "imf", 1),
      },
      {
        name: "rfc850 future",
        enters: [RFC850, FUTURE],
        build: (b: DateHistory): DateHistory => dateHistory(b, "rfc850", 1),
      },
      {
        name: "asctime future",
        enters: [ASCTIME, FUTURE],
        build: (b: DateHistory): DateHistory => dateHistory(b, "asctime", 1),
      },
      {
        name: "asctime one-digit day",
        enters: [ASCTIME, ONE_DIGIT_DAY, FUTURE],
        build: (b: DateHistory): DateHistory => ({
          ...dateHistory(b, "asctime", 1),
          secondOfYear: 5 * 86400 + 31777,
        }),
      },
      {
        name: "imf past",
        enters: [IMF, PAST],
        build: (b: DateHistory): DateHistory => dateHistory(b, "imf", -1),
      },
      {
        name: "rfc850 previous century",
        enters: [RFC850, PAST, CENTURY_BACK],
        build: (b: DateHistory): DateHistory => dateHistory(b, "rfc850", -49),
      },
      {
        name: "rfc850 fifty years ahead",
        enters: [RFC850, FUTURE, FIFTY_AHEAD],
        build: (b: DateHistory): DateHistory => dateHistory(b, "rfc850", 50),
      },
    ],
  },
  resolve: (h): Plan => {
    const nowYear = new Date(h.now).getUTCFullYear();
    const seconds = Date.UTC(nowYear + h.yearOffset, 0, 1) / 1000 + h.secondOfYear;
    const instant = seconds * 1000;
    const states: string[] = [h.form, instant > h.now ? FUTURE : PAST];
    if (h.form === "asctime" && new Date(instant).getUTCDate() < 10) states.push(ONE_DIGIT_DAY);
    if (
      h.form === "rfc850" &&
      Math.floor((nowYear + h.yearOffset) / 100) < Math.floor(nowYear / 100)
    )
      states.push(CENTURY_BACK);
    if (h.form === "rfc850" && h.yearOffset === 50) states.push(FIFTY_AHEAD);
    // The model: the delay until the named instant, never negative.
    return {
      header: renderDate(h.form, seconds),
      now: h.now,
      expected: Math.max(0, instant - h.now),
      states,
    };
  },
  model: (plan) => plan.expected,
  reached: (plan) => plan.states,
  driver,
  check: checkLaw(DATE),
  calibrations: [
    {
      name: "off by one second",
      law: DATE,
      history: { constructed: "asctime future" },
      corrupt: shiftResult,
    },
  ],
});

// Law 3: anything else is rejected.
const INVALID = "anything else is rejected";
const DECORATIONS = [
  "empty",
  "blank",
  "padded",
  "minus",
  "plus",
  "fraction",
  "exponent",
  "hex",
  "iso-date",
  "utc-zone",
  "lowercase",
  "unknown-month",
] as const;
type Decoration = (typeof DECORATIONS)[number];
type InvalidHistory = { decoration: Decoration; digits: number[]; seconds: number; now: number };

function renderInvalid(h: InvalidHistory): string {
  const d = h.digits.join("");
  const f = fields(h.seconds);
  const rendered: Record<Decoration, string> = {
    empty: "",
    blank: " ",
    padded: ` ${d} `,
    minus: `-${d}`,
    plus: `+${d}`,
    fraction: `${d}.5`,
    exponent: `${d}e3`,
    hex: `0x${d}`,
    "iso-date": `${f.year}-${pad2(f.monthNumber)}-${pad2(f.date)}`,
    "utc-zone": renderDate("imf", h.seconds).replace(/GMT$/, "UTC"),
    lowercase: renderDate("imf", h.seconds).toLowerCase(),
    "unknown-month": renderDate("imf", h.seconds).replace(` ${f.month} `, " Foo "),
  };
  return rendered[h.decoration];
}

oracleProperty({
  id: "retry-after-invalid",
  owns: ["src/lib/errors.ts#parseRetryAfter"],
  law: {
    statement:
      "For every string that is neither delay-seconds nor an HTTP-date, parseRetryAfter returns undefined.",
    authority:
      "RFC 9110 §10.2.3 and §5.6.7 grammars. Decision by bereu (GitHub bereu), 2026-12-17: values outside the grammar are rejected, not repaired.",
    limits:
      "Invalid values are valid ones with one decoration each; arbitrary garbage is not generated.",
  },
  histories: {
    arbitrary: record({
      decoration: constantFrom(...DECORATIONS),
      digits: DIGITS,
      seconds: INSTANT,
      now: NOW,
    }),
    states: [...DECORATIONS],
    runs: 100,
    fixedSeeds: SEEDS,
    constructed: DECORATIONS.map((decoration) => ({
      name: decoration,
      enters: [decoration],
      build: (b: InvalidHistory): InvalidHistory => ({ ...b, decoration }),
    })),
  },
  resolve: (h): Plan => ({
    header: renderInvalid(h),
    now: h.now,
    expected: undefined,
    states: [h.decoration],
  }),
  model: (plan) => plan.expected,
  reached: (plan) => plan.states,
  driver,
  check: checkLaw(INVALID),
  calibrations: [
    {
      name: "accepts a fraction",
      law: INVALID,
      history: { constructed: "fraction" },
      corrupt: shiftResult,
    },
  ],
});

// Law 4: an absent field.
const ABSENT = "an absent field has no delay";

oracleProperty({
  id: "retry-after-absent",
  owns: ["src/lib/errors.ts#parseRetryAfter"],
  law: {
    statement: "When the field is absent (null), parseRetryAfter returns undefined.",
    authority:
      "RFC 9110 §10.2.3: Retry-After is optional; the Fetch Headers.get contract returns null when absent.",
    limits: "None beyond the range of now.",
  },
  histories: {
    enumerated: [Date.UTC(2020, 0, 1), Date.UTC(2030, 5, 15, 12), Date.UTC(2040, 0, 1)],
  },
  label: (now) => String(now),
  resolve: (now): Plan => ({ header: null, now, expected: undefined, states: [] }),
  model: (plan) => plan.expected,
  driver,
  check: checkLaw(ABSENT),
  calibrations: [
    { name: "invents a delay", law: ABSENT, history: { enumerated: 0 }, corrupt: shiftResult },
  ],
});
