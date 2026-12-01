import { CATEGORIES, CONDITIONS, CURRENCIES, IMAGE_VIEWS, LIMITS, MATERIALS, PERIODS, PROBLEM_CODES, SELLER_TYPES, SORTS, STOCK_STATUSES, USER_ROLES } from "./contract";

const ref = (n: string) => ({ $ref: `#/components/schemas/${n}` });
const json = (schema: unknown, description = "OK") => ({ description, content: { "application/json": { schema } } });
const problem = (description: string) => ({ description, content: { "application/problem+json": { schema: ref("Problem") } } });
const pathParam = (name: string, description: string) => ({ name, in: "path", required: true, description, schema: { type: "string" } });
const query = (name: string, description: string, schema: unknown = { type: "string" }) => ({ name, in: "query", required: false, description, schema });
const internal = [{ internalKey: [], userId: [] }];
const idem = { name: "Idempotency-Key", in: "header", required: false, description: "Repeat a write safely: the same key with the same request returns the first response; the same key with a different request is a 409.", schema: { type: "string", maxLength: 200 } };
const authErr = { 401: problem("Missing or wrong X-Internal-Key, or unknown X-User-Id") };
const notFoundErr = { 404: problem("Not found") };
const invalid = { 422: problem("Validation failed, unknown value or limit exceeded") };

const SEARCH_PARAMS = [
  query("q", `Free text over title, category, materials, maker, period, tags and description. Plural-tolerant; most words must match. At most ${LIMITS.q_max_chars} characters and ${LIMITS.q_max_words} words; longer text is refused with 422, not truncated.`, { type: "string", maxLength: LIMITS.q_max_chars }),
  query("category", "Comma-separated or repeated; OR inside.", { type: "string", enum: [...CATEGORIES] }),
  query("material", "Matches any material of the piece; OR inside."),
  query("period", "Style period; OR inside."),
  query("maker", "Maker id or part of the maker name."),
  query("seller_id", "Seller id."),
  query("country", "Seller country (ISO 3166-1 alpha-2)."),
  query("city", "Seller city."),
  query("stock", "Default in_stock,made_to_order. Also accepts available and any.", { type: "string" }),
  ...["width", "depth", "height"].flatMap((d) => [query(`min_${d}`, `Minimum ${d} in cm.`, { type: "number" }), query(`max_${d}`, `Maximum ${d} in cm.`, { type: "number" })]),
  query("min_price", "Minimum price in USD.", { type: "number" }),
  query("max_price", "Maximum price in USD.", { type: "number" }),
  query("include_price_on_request", "Default false when a price filter is set, otherwise true.", { type: "boolean" }),
  query("sort", "Sort order.", { type: "string", enum: [...SORTS], default: "relevance" }),
  query("limit", "Page size.", { type: "integer", minimum: 1, maximum: LIMITS.search_limit_max, default: LIMITS.search_limit_default }),
  query("cursor", "next_cursor of the previous page. Only valid with identical filters."),
  query("ids", "Batch mode: comma-separated piece ids (max 20). All other parameters are ignored; unknown ids are listed in `missing`."),
];

const money = { type: "object", required: ["amount", "currency"], properties: { amount: { type: "number" }, currency: { type: "string", enum: [...CURRENCIES] } } };
const sellerRef = { type: "object", required: ["id", "name", "type", "city", "country"], properties: { id: { type: "string" }, name: { type: "string" }, type: { type: "string", enum: [...SELLER_TYPES] }, city: { type: "string" }, country: { type: "string" } } };
const dims = { type: "object", required: ["width", "depth", "height"], properties: { width: { type: "number" }, depth: { type: "number" }, height: { type: "number" }, seat_height: { type: "number" }, diameter: { type: "number" } } };
const stock = { type: "object", required: ["status", "quantity", "lead_time_weeks"], properties: { status: { type: "string", enum: [...STOCK_STATUSES] }, quantity: { type: "integer" }, lead_time_weeks: { type: ["integer", "null"] } } };
const projectSummary = { type: "object", required: ["id", "name", "client", "budget_usd", "notes", "item_count", "rooms", "total_usd", "price_on_request_count", "created_at", "updated_at"], properties: { id: { type: "string" }, name: { type: "string" }, client: { type: ["string", "null"] }, budget_usd: { type: ["number", "null"] }, notes: { type: ["string", "null"] }, item_count: { type: "integer" }, rooms: { type: "array", items: { type: "string" } }, total_usd: { type: "number" }, price_on_request_count: { type: "integer" }, created_at: { type: "string", format: "date-time" }, updated_at: { type: "string", format: "date-time" } } };

export function openApiDocument(base: string) {
  return {
    openapi: "3.1.0",
    info: { title: "Mock furniture catalog API", version: "1.0.0", description: "A fictional furniture platform: catalog search, sandbox accounts and projects. Errors are application/problem+json." },
    servers: [{ url: base }],
    tags: [{ name: "catalog" }, { name: "accounts" }, { name: "projects" }, { name: "assets" }],
    paths: {
      "/v1/meta": { get: { tags: ["catalog"], summary: "Vocabulary, counts, currency rates", responses: { 200: json(ref("Meta")) } } },
      "/v1/pieces": { get: { tags: ["catalog"], summary: "Search pieces, or batch fetch with ?ids=", parameters: SEARCH_PARAMS, responses: { 200: json({ oneOf: [ref("PieceSearchResponse"), ref("PieceBatchResponse")] }), ...invalid } } },
      "/v1/pieces/{id}": { get: { tags: ["catalog"], summary: "One piece", parameters: [pathParam("id", "Piece id")], responses: { 200: json(ref("Piece")), ...notFoundErr } } },
      "/v1/sellers/{id}": { get: { tags: ["catalog"], summary: "Seller profile", parameters: [pathParam("id", "Seller id")], responses: { 200: json(ref("Seller")), ...notFoundErr } } },
      "/v1/users": { post: { tags: ["accounts"], summary: "Create a sandbox account from a template (internal)", security: [{ internalKey: [] }], parameters: [idem], requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["template", "name"], additionalProperties: false, properties: { template: { type: "string", enum: [...USER_ROLES] }, name: { type: "string", maxLength: 80 } } } } } }, responses: { 201: json(ref("User"), "Created"), 200: json(ref("User"), "Repeated Idempotency-Key"), ...authErr, ...invalid, 429: problem("limit_exceeded: the daily cap of new sandbox accounts is reached (Retry-After: seconds to midnight UTC)") } } },
      "/v1/me": { get: { tags: ["accounts"], summary: "The signed-in user", security: internal, responses: { 200: json(ref("User")), ...authErr } } },
      "/v1/projects": {
        get: { tags: ["projects"], summary: "List projects", security: internal, responses: { 200: json({ type: "object", properties: { items: { type: "array", items: ref("ProjectSummary") } } }), ...authErr } },
        post: { tags: ["projects"], summary: "Create a project", security: internal, parameters: [idem], requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["name"], properties: { name: { type: "string" }, client: { type: "string" }, budget_usd: { type: "number" }, notes: { type: "string" } } } } } }, responses: { 201: json(ref("Project"), "Created"), ...authErr, ...invalid } },
      },
      "/v1/projects/{id}": {
        get: { tags: ["projects"], summary: "Project with items", security: internal, parameters: [pathParam("id", "Project id")], responses: { 200: json(ref("Project")), ...authErr, ...notFoundErr } },
        patch: { tags: ["projects"], summary: "Rename, set budget, client or notes (null clears)", security: internal, parameters: [pathParam("id", "Project id"), idem], requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { name: { type: "string" }, client: { type: ["string", "null"] }, budget_usd: { type: ["number", "null"] }, notes: { type: ["string", "null"] } } } } } }, responses: { 200: json(ref("Project")), ...authErr, ...notFoundErr, ...invalid } },
        delete: { tags: ["projects"], summary: "Delete a project", security: internal, parameters: [pathParam("id", "Project id"), idem], responses: { 204: { description: "Deleted" }, ...authErr, ...notFoundErr } },
      },
      "/v1/projects/{id}/items": { post: { tags: ["projects"], summary: "Add a piece; the same piece in the same room updates the existing item", security: internal, parameters: [pathParam("id", "Project id"), idem], requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["piece_id"], properties: { piece_id: { type: "string" }, room: { type: "string", default: "General" }, quantity: { type: "integer", minimum: 1, maximum: LIMITS.quantity_max }, note: { type: "string" } } } } } }, responses: { 201: json(ref("AddItemResponse"), "Added"), 200: json(ref("AddItemResponse"), "Merged into an existing item"), ...authErr, ...notFoundErr, 409: problem("Piece is sold"), ...invalid } } },
      "/v1/projects/{id}/items/{item_id}": {
        patch: { tags: ["projects"], summary: "Swap (new piece_id), move, re-quantify or annotate an item", security: internal, parameters: [pathParam("id", "Project id"), pathParam("item_id", "Item id"), idem], requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { piece_id: { type: "string" }, room: { type: "string" }, quantity: { type: "integer" }, note: { type: ["string", "null"] } } } } } }, responses: { 200: json({ type: "object", properties: { item: ref("ProjectItem"), project: ref("ProjectSummary") } }), ...authErr, ...notFoundErr, 409: problem("Piece is sold, or the same piece is already in that room"), ...invalid } },
        delete: { tags: ["projects"], summary: "Remove an item", security: internal, parameters: [pathParam("id", "Project id"), pathParam("item_id", "Item id"), idem], responses: { 200: json({ type: "object", properties: { removed_item_id: { type: "string" }, project: ref("ProjectSummary") } }), ...authErr, ...notFoundErr } },
      },
      "/images/{piece_id}/{view}.svg": { get: { tags: ["assets"], summary: "Generated drawing of the piece (SVG)", parameters: [pathParam("piece_id", "Piece id"), { name: "view", in: "path", required: true, schema: { type: "string", enum: [...IMAGE_VIEWS] } }], responses: { 200: { description: "SVG image", content: { "image/svg+xml": { schema: { type: "string" } } } }, ...notFoundErr } } },
      "/pieces/{id}": { get: { tags: ["assets"], summary: "Listing page (HTML)", parameters: [pathParam("id", "Piece id")], responses: { 200: { description: "HTML", content: { "text/html": { schema: { type: "string" } } } }, 404: { description: "Not found" } } } },
      "/sellers/{id}": { get: { tags: ["assets"], summary: "Seller page (HTML)", parameters: [pathParam("id", "Seller id")], responses: { 200: { description: "HTML", content: { "text/html": { schema: { type: "string" } } } }, 404: { description: "Not found" } } } },
      "/openapi.json": { get: { tags: ["assets"], summary: "This document", responses: { 200: json({ type: "object" }) } } },
      "/": { get: { tags: ["assets"], summary: "Docs page (HTML)", responses: { 200: { description: "HTML", content: { "text/html": { schema: { type: "string" } } } } } } },
    },
    components: {
      securitySchemes: {
        internalKey: { type: "apiKey", in: "header", name: "X-Internal-Key" },
        userId: { type: "apiKey", in: "header", name: "X-User-Id" },
      },
      schemas: {
        Problem: { type: "object", required: ["type", "title", "status", "code", "detail"], properties: { type: { type: "string" }, title: { type: "string" }, status: { type: "integer" }, code: { type: "string", enum: [...PROBLEM_CODES] }, detail: { type: "string" }, hint: { type: "string" }, errors: { type: "array", items: { type: "object", properties: { path: { type: "string" }, message: { type: "string" } } } } } },
        Piece: { type: "object", required: ["id", "title", "category", "maker", "period", "materials", "dimensions_cm", "price", "price_usd", "condition", "stock", "seller", "ships_to", "description", "tags", "images", "listed_at", "url"], properties: { id: { type: "string" }, title: { type: "string" }, category: { type: "string", enum: [...CATEGORIES] }, maker: { type: "object", properties: { id: { type: "string" }, name: { type: "string" } } }, period: { type: "string", enum: [...PERIODS] }, year: { type: ["integer", "null"] }, origin_country: { type: "string" }, materials: { type: "array", items: { type: "string", enum: [...MATERIALS] } }, finish: { type: ["string", "null"] }, dimensions_cm: dims, price: { oneOf: [money, { type: "null" }] }, price_usd: { type: ["number", "null"] }, condition: { type: "string", enum: [...CONDITIONS] }, stock, seller: sellerRef, ships_to: { type: "array", items: { type: "string" } }, description: { type: "string" }, tags: { type: "array", items: { type: "string" } }, images: { type: "array", items: { type: "object", properties: { url: { type: "string" }, view: { type: "string", enum: [...IMAGE_VIEWS] }, width: { type: "integer" }, height: { type: "integer" } } } }, listed_at: { type: "string", format: "date" }, url: { type: "string" } } },
        Seller: { allOf: [sellerRef, { type: "object", properties: { about: { type: "string" }, founded: { type: ["integer", "null"] }, piece_count: { type: "integer" }, url: { type: "string" } } }] },
        Meta: { type: "object", properties: { catalog_version: { type: "string" }, total_pieces: { type: "integer" }, categories: { type: "array", items: ref("FacetCount") }, periods: { type: "array", items: ref("FacetCount") }, materials: { type: "array", items: ref("FacetCount") }, countries: { type: "array", items: ref("FacetCount") }, cities: { type: "array", items: ref("FacetCount") }, currency_rates: { type: "object", additionalProperties: { type: "number" } } } },
        FacetCount: { type: "object", properties: { value: { type: "string" }, label: { type: "string" }, count: { type: "integer" } } },
        PieceSearchResponse: { type: "object", required: ["items", "total", "next_cursor", "applied"], properties: { items: { type: "array", items: ref("Piece") }, total: { type: "integer" }, next_cursor: { type: ["string", "null"] }, applied: { type: "object", description: "Normalized filters actually used." } } },
        PieceBatchResponse: { type: "object", required: ["items", "missing"], properties: { items: { type: "array", items: ref("Piece") }, missing: { type: "array", items: { type: "string" } } } },
        User: { type: "object", required: ["id", "name", "role", "seller_id", "units", "currency"], properties: { id: { type: "string" }, name: { type: "string" }, role: { type: "string", enum: [...USER_ROLES] }, seller_id: { type: ["string", "null"] }, units: { type: "string", enum: ["cm", "in"] }, currency: { type: "string", enum: [...CURRENCIES] } } },
        ProjectSummary: projectSummary,
        ProjectItem: { type: "object", properties: { id: { type: "string" }, piece_id: { type: "string" }, room: { type: "string" }, quantity: { type: "integer" }, note: { type: ["string", "null"] }, added_at: { type: "string" }, piece: { type: ["object", "null"], description: "Compact piece resolved from the current catalog." } } },
        Project: { allOf: [projectSummary, { type: "object", properties: { items: { type: "array", items: ref("ProjectItem") } } }] },
        AddItemResponse: { type: "object", properties: { item: ref("ProjectItem"), outcome: { type: "string", enum: ["added", "updated"] }, project: ref("ProjectSummary") } },
      },
    },
  };
}
