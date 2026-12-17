import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { AppError, fetchOk, httpError, parseRetryAfter } from "./errors";

const TEST_URL = "https://x.test";

function stubFetch(impl: () => Promise<Response>): void {
  spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(impl, { preconnect: globalThis.fetch.preconnect }),
  );
}

afterEach(() => {
  mock.restore();
});

describe("httpError", () => {
  test.each([
    [400, "invalid_input", false],
    [401, "auth", false],
    [403, "forbidden", false],
    [404, "not_found", false],
    [408, "timeout", true],
    [409, "conflict", false],
    [429, "rate_limited", true],
    [503, "unavailable", true],
    [418, "internal", false],
  ] as const)("maps HTTP %i to %s (retryable: %p)", (status, kind, retryable) => {
    const error = httpError("Svc", new Response(null, { status }));
    expect(error.kind).toBe(kind);
    expect(error.retryable).toBe(retryable);
    expect(error.message).toBe(`Svc request failed with HTTP ${status}`);
  });

  test("carries Retry-After", () => {
    const response = new Response(null, { status: 429, headers: { "retry-after": "3" } });
    expect(httpError("Svc", response).details.retryAfterMs).toBe(3000);
  });
});

describe("parseRetryAfter", () => {
  test("reads seconds, HTTP dates, and rejects garbage", () => {
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter("soon")).toBeUndefined();
    expect(parseRetryAfter("Thu, 01 Jan 1970 00:00:05 GMT", 1000)).toBe(4000);
  });

  test("accepts only RFC 9110 delay-seconds and reads asctime as GMT", () => {
    expect(parseRetryAfter("007")).toBe(7000);
    for (const invalid of ["", "1.5", "0x10", "1e3", "-1", "2026-10-21"]) {
      expect(parseRetryAfter(invalid)).toBeUndefined();
    }
    expect(parseRetryAfter("Thu Jan  1 00:00:05 1970", 1000)).toBe(4000);
  });
});

describe("fetchOk", () => {
  test("returns ok responses", async () => {
    stubFetch(async () => Response.json({ ok: true }));
    expect(await (await fetchOk("Svc", TEST_URL)).json()).toEqual({ ok: true });
  });

  test("throws a classified AppError on HTTP failure", async () => {
    stubFetch(async () => new Response(null, { status: 404 }));
    const error: unknown = await fetchOk("Svc", TEST_URL).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error instanceof AppError && error.kind).toBe("not_found");
  });

  test("maps network failures to unavailable and aborts to timeout", async () => {
    stubFetch(async () => Promise.reject(new TypeError("connection refused")));
    await expect(fetchOk("Svc", TEST_URL)).rejects.toMatchObject({ kind: "unavailable" });

    stubFetch(async () => Promise.reject(new DOMException("timed out", "TimeoutError")));
    await expect(fetchOk("Svc", TEST_URL)).rejects.toMatchObject({ kind: "timeout" });
  });
});
