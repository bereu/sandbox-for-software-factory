const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// RFC 9110 §5.6.7. HTTP-date is case sensitive, and every form is GMT.
const FORMS: readonly RegExp[] = [
  // IMF-fixdate: Sun, 06 Nov 1994 08:49:37 GMT
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), (?<day>\d{2}) (?<month>Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (?<year>\d{4}) (?<h>\d{2}):(?<m>\d{2}):(?<s>\d{2}) GMT$/,
  // RFC 850: Sunday, 06-Nov-94 08:49:37 GMT
  /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (?<day>\d{2})-(?<month>Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-(?<yy>\d{2}) (?<h>\d{2}):(?<m>\d{2}):(?<s>\d{2}) GMT$/,
  // asctime: Sun Nov  6 08:49:37 1994
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (?<month>Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (?<day>[ \d]\d) (?<h>\d{2}):(?<m>\d{2}):(?<s>\d{2}) (?<year>\d{4})$/,
];

/** RFC 9110: a two-digit year more than 50 years in the future means the most recent past such year. */
function fullYear(twoDigits: string, now: number): number {
  const current = new Date(now).getUTCFullYear();
  const year = current - (current % 100) + Number(twoDigits);
  return year > current + 50 ? year - 100 : year;
}

/** An RFC 9110 HTTP-date (IMF-fixdate, RFC 850, or asctime) as epoch milliseconds; undefined otherwise. */
export function parseHttpDate(text: string, now: number): number | undefined {
  const groups = FORMS.map((form) => form.exec(text)?.groups).find((g) => g !== undefined);
  if (groups === undefined) return undefined;
  const yy = groups["yy"];
  const year = yy === undefined ? Number(groups["year"]) : fullYear(yy, now);
  return Date.UTC(
    year,
    MONTHS.indexOf(groups["month"] ?? ""),
    Number(groups["day"]),
    Number(groups["h"]),
    Number(groups["m"]),
    Number(groups["s"]),
  );
}
