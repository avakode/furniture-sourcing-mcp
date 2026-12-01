import type { Problem, ProblemCode } from "./contract";

const TITLES: Record<ProblemCode, string> = {
  validation_failed: "Validation failed",
  unknown_value: "Unknown value",
  not_found: "Not found",
  unauthorized: "Unauthorized",
  forbidden: "Forbidden",
  conflict: "Conflict",
  limit_exceeded: "Limit exceeded",
  piece_unavailable: "Piece unavailable",
  method_not_allowed: "Method not allowed",
  internal_error: "Internal error",
};

/** An error that maps 1:1 to an application/problem+json response. */
export class ApiProblem extends Error {
  constructor(
    readonly status: number,
    readonly code: ProblemCode,
    detail: string,
    readonly hint?: string,
    readonly errors?: { path: string; message: string }[],
    readonly headers?: Record<string, string>,
  ) {
    super(detail);
  }

  toBody(): Problem {
    const body: Problem = {
      type: `urn:furniture-catalog:problem:${this.code}`,
      title: TITLES[this.code],
      status: this.status,
      code: this.code,
      detail: this.message,
    };
    if (this.hint) body.hint = this.hint;
    if (this.errors?.length) body.errors = this.errors;
    return body;
  }

  toResponse(extra?: Headers): Response {
    const headers = new Headers({ "content-type": "application/problem+json; charset=utf-8", ...this.headers });
    extra?.forEach((v, k) => { if (!headers.has(k)) headers.set(k, v); });
    return new Response(JSON.stringify(this.toBody()), { status: this.status, headers });
  }
}

export const validationFailed = (detail: string, errors?: { path: string; message: string }[], hint?: string) =>
  new ApiProblem(422, "validation_failed", detail, hint, errors);
export const notFound = (detail: string, hint?: string) => new ApiProblem(404, "not_found", detail, hint);
export const unauthorized = (detail: string, hint?: string) => new ApiProblem(401, "unauthorized", detail, hint);
export const conflict = (detail: string, hint?: string) => new ApiProblem(409, "conflict", detail, hint);
