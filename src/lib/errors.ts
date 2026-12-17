import { parseHttpDate } from "./http-date";

export type ErrorKind =
  | "invalid_input"
  | "not_found"
  | "auth"
  | "forbidden"
  | "conflict"
  | "rate_limited"
  | "unavailable"
  | "timeout"
  | "bad_response"
  | "internal";

export interface AppErrorDetails {
  service?: string;
  status?: number;
  retryAfterMs?: number;
  cause?: unknown;
}

const RETRYABLE: ReadonlySet<ErrorKind> = new Set(["rate_limited", "unavailable", "timeout"]);

const STATUS_KINDS: Readonly<Record<number, ErrorKind>> = {
  400: "invalid_input",
  401: "auth",
  403: "forbidden",
  404: "not_found",
  408: "timeout",
  409: "conflict",
  422: "invalid_input",
  429: "rate_limited",
};

const DEFAULT_TIMEOUT_MS = 10_000;

/** A classified failure from src/lib. `kind` decides retries and the user-facing message (ADR BE-002). */
export class AppError extends Error {
  readonly kind: ErrorKind;
  readonly details: AppErrorDetails;

  constructor(kind: ErrorKind, message: string, details: AppErrorDetails = {}) {
    super(message, { cause: details.cause });
    this.name = "AppError";
    this.kind = kind;
    this.details = details;
  }

  get retryable(): boolean {
    return RETRYABLE.has(this.kind);
  }
}

function statusKind(status: number): ErrorKind {
  return STATUS_KINDS[status] ?? (status >= 500 ? "unavailable" : "internal");
}

/** RFC 9110 Retry-After: delay-seconds (1*DIGIT) or an HTTP-date; undefined when absent or outside the grammar. */
export function parseRetryAfter(
  header: string | null,
  now: number = Date.now(),
): number | undefined {
  if (header === null) return undefined;
  if (/^\d+$/.test(header)) return Number(header) * 1000;
  const date = parseHttpDate(header, now);
  return date === undefined ? undefined : Math.max(0, date - now);
}

export function httpError(service: string, response: Response): AppError {
  const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
  return new AppError(
    statusKind(response.status),
    `${service} request failed with HTTP ${response.status}`,
    { service, status: response.status, ...(retryAfterMs === undefined ? {} : { retryAfterMs }) },
  );
}

/** fetch with a timeout; network failures and non-ok responses become AppError. */
export async function fetchOk(
  service: string,
  url: string,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const kind =
      error instanceof Error && error.name === "TimeoutError" ? "timeout" : "unavailable";
    throw new AppError(kind, `${service} request failed: ${kind}`, { service, cause: error });
  }
  if (!response.ok) throw httpError(service, response);
  return response;
}
