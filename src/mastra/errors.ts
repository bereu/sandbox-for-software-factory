import { MastraNonRetryableError } from "@mastra/core/error";
import { ZodError } from "zod";
import { AppError } from "../lib/errors";

/** Step `.catch` handler: permanent failures skip the step's remaining retries (ADR BE-002). */
export function nonRetryable(error: unknown): never {
  if (error instanceof ZodError || (error instanceof AppError && !error.retryable)) {
    throw new MastraNonRetryableError(error.message, { cause: error });
  }
  throw error;
}
