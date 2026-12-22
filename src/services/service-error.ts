/** A refusal or a failure the admin reads, with its HTTP status. */
export class ServiceError extends Error {
  constructor(
    public readonly status: 400 | 404 | 409 | 503,
    /** Stable, for the UI to word the message in the user's language. */
    public readonly code: string,
    message: string,
    options?: ErrorOptions,
    /** What the admin has to choose from. */
    public readonly details?: Record<string, unknown>,
  ) {
    super(message, options);
    this.name = "ServiceError";
  }
}
