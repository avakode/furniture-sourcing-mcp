/**
 * The only module that knows the platform REST API. Everything else talks to `CatalogApi`,
 * so replacing the mock catalog with the real platform means replacing this file.
 */
import {
  HEADERS,
  type AddItemBody,
  type AddItemResponse,
  type CreateProjectBody,
  type CreateUserBody,
  type Meta,
  type Piece,
  type PieceBatchResponse,
  type PieceSearchResponse,
  type Problem,
  type ProblemCode,
  type Project,
  type UpdateItemResponse,
  type DeleteItemResponse,
  type ProjectListResponse,
  type ProjectSummary,
  type Sort,
  type StockStatus,
  type UpdateItemBody,
  type UpdateProjectBody,
  type User,
} from "./contract";

export type PieceQuery = {
  q?: string;
  category?: string[];
  material?: string[];
  period?: string[];
  maker?: string[];
  seller_id?: string[];
  country?: string[];
  city?: string[];
  stock?: StockStatus[];
  min_width?: number; max_width?: number;
  min_depth?: number; max_depth?: number;
  min_height?: number; max_height?: number;
  min_price?: number; max_price?: number;
  include_price_on_request?: boolean;
  sort?: Sort;
  limit?: number;
  cursor?: string;
};

export class CatalogError extends Error {
  constructor(
    readonly status: number,
    readonly code: ProblemCode | "network_error",
    readonly detail: string,
    readonly hint?: string,
    readonly errors?: { path: string; message: string }[],
  ) {
    super(detail);
    this.name = "CatalogError";
  }
}

/** Calls made on behalf of a signed-in user. */
export interface CatalogApi {
  meta(): Promise<Meta>;
  searchPieces(query: PieceQuery): Promise<PieceSearchResponse>;
  getPiece(id: string): Promise<Piece>;
  getPieces(ids: string[]): Promise<PieceBatchResponse>;
  me(): Promise<User>;
  listProjects(): Promise<ProjectListResponse>;
  createProject(body: CreateProjectBody, idempotencyKey?: string): Promise<ProjectSummary>;
  getProject(id: string): Promise<Project>;
  updateProject(id: string, body: UpdateProjectBody): Promise<ProjectSummary>;
  addItem(projectId: string, body: AddItemBody, idempotencyKey?: string): Promise<AddItemResponse>;
  updateItem(projectId: string, itemId: string, body: UpdateItemBody): Promise<UpdateItemResponse>;
  removeItem(projectId: string, itemId: string): Promise<DeleteItemResponse>;
}

type Fetcher = { fetch(input: Request | string, init?: RequestInit): Promise<Response> };

export type HttpCatalogOptions = {
  /** Service binding to the catalog API Worker (or any object with fetch, for tests and scripts). */
  fetcher: Fetcher;
  internalKey: string;
  /** Absent for calls that are not user-scoped (sign-up). */
  userId?: string;
  /** Host is irrelevant through a service binding; it only has to be a valid URL. */
  baseUrl?: string;
};

function toSearchParams(query: PieceQuery): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      if (value.length > 0) params.set(key, value.join(","));
    } else {
      params.set(key, String(value));
    }
  }
  return params;
}

export class HttpCatalogClient implements CatalogApi {
  private readonly base: string;
  constructor(private readonly options: HttpCatalogOptions) {
    this.base = options.baseUrl ?? "https://catalog.internal";
  }

  private async request<T>(method: string, path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
    const headers = new Headers({ accept: "application/json", [HEADERS.internalKey]: this.options.internalKey });
    if (this.options.userId) headers.set(HEADERS.userId, this.options.userId);
    if (body !== undefined) headers.set("content-type", "application/json");
    if (idempotencyKey) headers.set(HEADERS.idempotencyKey, idempotencyKey);
    let response: Response;
    try {
      response = await this.options.fetcher.fetch(
        new Request(this.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
      );
    } catch (error) {
      throw new CatalogError(503, "network_error", "The catalog service could not be reached.", "Try the call again in a moment.");
    }
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    let parsed: unknown = undefined;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = undefined;
    }
    if (!response.ok) {
      const problem = (parsed ?? {}) as Partial<Problem>;
      throw new CatalogError(
        response.status,
        problem.code ?? (response.status === 404 ? "not_found" : "internal_error"),
        problem.detail ?? `Catalog API answered ${response.status}.`,
        problem.hint,
        problem.errors,
      );
    }
    return parsed as T;
  }

  meta() { return this.request<Meta>("GET", "/v1/meta"); }
  searchPieces(query: PieceQuery) {
    const qs = toSearchParams(query).toString();
    return this.request<PieceSearchResponse>("GET", `/v1/pieces${qs ? `?${qs}` : ""}`);
  }
  getPiece(id: string) { return this.request<Piece>("GET", `/v1/pieces/${encodeURIComponent(id)}`); }
  getPieces(ids: string[]) {
    return this.request<PieceBatchResponse>("GET", `/v1/pieces?ids=${ids.map(encodeURIComponent).join(",")}`);
  }
  me() { return this.request<User>("GET", "/v1/me"); }
  listProjects() { return this.request<ProjectListResponse>("GET", "/v1/projects"); }
  createProject(body: CreateProjectBody, idempotencyKey?: string) {
    return this.request<ProjectSummary>("POST", "/v1/projects", body, idempotencyKey);
  }
  getProject(id: string) { return this.request<Project>("GET", `/v1/projects/${encodeURIComponent(id)}`); }
  updateProject(id: string, body: UpdateProjectBody) {
    return this.request<ProjectSummary>("PATCH", `/v1/projects/${encodeURIComponent(id)}`, body);
  }
  addItem(projectId: string, body: AddItemBody, idempotencyKey?: string) {
    return this.request<AddItemResponse>("POST", `/v1/projects/${encodeURIComponent(projectId)}/items`, body, idempotencyKey);
  }
  updateItem(projectId: string, itemId: string, body: UpdateItemBody) {
    return this.request<UpdateItemResponse>(
      "PATCH", `/v1/projects/${encodeURIComponent(projectId)}/items/${encodeURIComponent(itemId)}`, body,
    );
  }
  removeItem(projectId: string, itemId: string) {
    return this.request<DeleteItemResponse>("DELETE", `/v1/projects/${encodeURIComponent(projectId)}/items/${encodeURIComponent(itemId)}`);
  }

  /** Internal sign-up call, used by the consent page only. */
  createUser(body: CreateUserBody) { return this.request<User>("POST", "/v1/users", body); }
}
