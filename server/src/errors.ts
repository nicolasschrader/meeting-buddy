export class ApiError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 422 | 429 | 501 | 503,
    readonly code: string,
    message?: string,
    /** Extra JSON fields of the answer, e.g. retryAfterMs. */
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message ?? code);
  }
}

/** A meeting insert hit the canonical (org_id, ical_uid, recurrence_start_utc) index. */
export class DuplicateEventError extends Error {
  constructor() {
    super('duplicate_event');
  }
}

/** An insert hit an existing primary key the caller cannot see. */
export class DuplicateIdError extends Error {
  constructor() {
    super('duplicate_id');
  }
}

/** Postgres refused a write by row-level security (42501), or memRepo applied the same rule. */
export class PolicyError extends Error {
  constructor() {
    super('forbidden_by_policy');
  }
}
