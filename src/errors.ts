/** A scan failure that maps to a specific HTTP status + client error code. */
export class ScanError extends Error {
  constructor(
    public readonly code: string,
    public readonly httpStatus: number,
    message: string,
    public readonly retryAfterSeconds: number | null = null,
  ) {
    super(message);
  }
}

/** Serializes a ScanError into the app-facing error envelope. */
export function errorBody(e: ScanError) {
  return {
    error: {
      code: e.code,
      message: e.message,
      retryAfterSeconds: e.retryAfterSeconds,
    },
  };
}
