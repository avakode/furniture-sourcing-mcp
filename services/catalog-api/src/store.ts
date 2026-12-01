import { LIMITS, type AddItemBody, type AddItemResponse, type CreateProjectBody, type Currency, type Project, type ProjectItem, type ProjectSummary, type UpdateItemBody, type UpdateProjectBody, type User, type UserRole } from "./contract";
import { rawPiece, toCompact } from "./catalog";
import { ApiProblem, conflict, notFound, validationFailed } from "./problem";
import { seedFor } from "./seed";

export const IDLE_MS = 30 * 24 * 3600 * 1000;
const IDEM_TTL_MS = 24 * 3600 * 1000;

const b36 = (n: number) => {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join("");
};
const norm = (room: string) => room.trim().toLowerCase();

type ProjectRow = { id: string; name: string; client: string | null; budget_usd: number | null; notes: string | null; created_at: string; updated_at: string };
type ItemRow = { id: string; project_id: string; piece_id: string; room: string; quantity: number; note: string | null; added_at: string };

/** All persistence of one user account, on top of the Durable Object's SQLite storage. */
export class Store {
  constructor(private sql: SqlStorage) {}

  private rows<T>(query: string, ...b: unknown[]): T[] { return this.sql.exec(query, ...b).toArray() as T[]; }
  private one<T>(query: string, ...b: unknown[]): T | null { return (this.rows<T>(query, ...b)[0] as T | undefined) ?? null; }

  ensureSchema() {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS profile (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, seller_id TEXT, units TEXT NOT NULL, currency TEXT NOT NULL, created_at TEXT NOT NULL, last_access INTEGER NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, client TEXT, budget_usd REAL, notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, seq INTEGER NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, piece_id TEXT NOT NULL, room TEXT NOT NULL, quantity INTEGER NOT NULL, note TEXT, added_at TEXT NOT NULL, seq INTEGER NOT NULL)`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS items_project ON items (project_id)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS idem (key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, status INTEGER NOT NULL, body TEXT NOT NULL, content_type TEXT, created_at INTEGER NOT NULL)`);
  }

  private hasProfileTable(): boolean {
    return this.one(`SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name='profile'`) !== null;
  }

  profile(): (User & { last_access: number }) | null {
    if (!this.hasProfileTable()) return null;
    const r = this.one<{ id: string; name: string; role: UserRole; seller_id: string | null; units: "cm" | "in"; currency: Currency; last_access: number }>(`SELECT id, name, role, seller_id, units, currency, last_access FROM profile LIMIT 1`);
    return r;
  }

  user(): User | null {
    const p = this.profile();
    if (!p) return null;
    const { last_access: _l, ...user } = p;
    return user;
  }

  touchedAt(now: number) { this.sql.exec(`UPDATE profile SET last_access = ?`, now); }

  create(id: string, template: UserRole, name: string): User {
    this.ensureSchema();
    const seed = seedFor(template);
    const user: User = { id, name, role: template, seller_id: seed.sellerId, units: template === "homeowner" ? "in" : "cm", currency: "USD" };
    const now = new Date().toISOString();
    this.sql.exec(`INSERT INTO profile (id, name, role, seller_id, units, currency, created_at, last_access) VALUES (?,?,?,?,?,?,?,?)`,
      user.id, user.name, user.role, user.seller_id, user.units, user.currency, now, Date.now());
    for (const p of seed.projects) {
      const pid = this.insertProject({ name: p.name, ...(p.client ? { client: p.client } : {}), ...(p.budget_usd !== null ? { budget_usd: p.budget_usd } : {}), ...(p.notes ? { notes: p.notes } : {}) });
      for (const it of p.items) this.insertItem(pid, it.piece_id, it.room, it.quantity, it.note ?? null);
    }
    return user;
  }

  // ── Idempotency ─────────────────────────────────────────────────────────────

  idem(key: string): { fingerprint: string; status: number; body: string; content_type: string | null } | null {
    this.sql.exec(`DELETE FROM idem WHERE created_at < ?`, Date.now() - IDEM_TTL_MS);
    return this.one(`SELECT fingerprint, status, body, content_type FROM idem WHERE key = ?`, key);
  }
  saveIdem(key: string, fingerprint: string, status: number, body: string, contentType: string | null) {
    this.sql.exec(`INSERT OR REPLACE INTO idem (key, fingerprint, status, body, content_type, created_at) VALUES (?,?,?,?,?,?)`, key, fingerprint, status, body, contentType, Date.now());
  }

  // ── Projects ────────────────────────────────────────────────────────────────

  private nextSeq(table: "projects" | "items"): number {
    return (this.one<{ n: number }>(`SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM ${table}`) as { n: number }).n;
  }

  private insertProject(body: CreateProjectBody): string {
    const count = (this.one<{ n: number }>(`SELECT COUNT(*) AS n FROM projects`) as { n: number }).n;
    if (count >= LIMITS.projects_per_user) {
      throw new ApiProblem(422, "limit_exceeded", `An account can hold ${LIMITS.projects_per_user} projects.`, "Delete a project you no longer need with DELETE /v1/projects/{id}.");
    }
    const id = `prj_${b36(8)}`;
    const now = new Date().toISOString();
    this.sql.exec(`INSERT INTO projects (id, name, client, budget_usd, notes, created_at, updated_at, seq) VALUES (?,?,?,?,?,?,?,?)`,
      id, body.name, body.client ?? null, body.budget_usd ?? null, body.notes ?? null, now, now, this.nextSeq("projects"));
    return id;
  }

  private insertItem(projectId: string, pieceId: string, room: string, quantity: number, note: string | null): ItemRow {
    const id = `itm_${b36(8)}`;
    const now = new Date().toISOString();
    this.sql.exec(`INSERT INTO items (id, project_id, piece_id, room, quantity, note, added_at, seq) VALUES (?,?,?,?,?,?,?,?)`,
      id, projectId, pieceId, room, quantity, note, now, this.nextSeq("items"));
    return { id, project_id: projectId, piece_id: pieceId, room, quantity, note, added_at: now };
  }

  private projectRow(id: string): ProjectRow {
    const row = this.one<ProjectRow>(`SELECT id, name, client, budget_usd, notes, created_at, updated_at FROM projects WHERE id = ?`, id);
    if (!row) throw notFound(`No project with id '${id}'.`, "List your projects with GET /v1/projects.");
    return row;
  }
  private itemRows(projectId: string): ItemRow[] {
    return this.rows<ItemRow>(`SELECT id, project_id, piece_id, room, quantity, note, added_at FROM items WHERE project_id = ? ORDER BY seq`, projectId);
  }
  private touchProject(id: string) { this.sql.exec(`UPDATE projects SET updated_at = ? WHERE id = ?`, new Date().toISOString(), id); }

  private summary(row: ProjectRow, items: ItemRow[]): ProjectSummary {
    let total = 0, onRequest = 0;
    for (const it of items) {
      const p = rawPiece(it.piece_id);
      if (p?.price_usd == null) { if (p) onRequest++; continue; }
      total += p.price_usd * it.quantity;
    }
    const rooms: string[] = [];
    for (const it of items) if (!rooms.some((r) => norm(r) === norm(it.room))) rooms.push(it.room);
    return {
      id: row.id, name: row.name, client: row.client, budget_usd: row.budget_usd, notes: row.notes, item_count: items.length,
      rooms, total_usd: Math.round(total * 100) / 100, price_on_request_count: onRequest, created_at: row.created_at, updated_at: row.updated_at,
    };
  }

  private toItem(it: ItemRow, base: string): ProjectItem {
    const p = rawPiece(it.piece_id);
    return { id: it.id, piece_id: it.piece_id, room: it.room, quantity: it.quantity, note: it.note, added_at: it.added_at, piece: p ? toCompact(p, base) : null };
  }

  listProjects(): ProjectSummary[] {
    return this.rows<ProjectRow>(`SELECT id, name, client, budget_usd, notes, created_at, updated_at FROM projects ORDER BY seq`)
      .map((r) => this.summary(r, this.itemRows(r.id)));
  }

  projectSummary(id: string): ProjectSummary { const r = this.projectRow(id); return this.summary(r, this.itemRows(id)); }

  getProject(id: string, base: string): Project {
    const r = this.projectRow(id);
    const items = this.itemRows(id);
    return { ...this.summary(r, items), items: items.map((i) => this.toItem(i, base)) };
  }

  createProject(body: CreateProjectBody, base: string): Project {
    const id = this.insertProject(body);
    return this.getProject(id, base);
  }

  updateProject(id: string, body: UpdateProjectBody, base: string): Project {
    this.projectRow(id);
    const sets: string[] = []; const vals: unknown[] = [];
    for (const k of ["name", "client", "budget_usd", "notes"] as const) {
      if (body[k] !== undefined) { sets.push(`${k} = ?`); vals.push(body[k]); }
    }
    if (sets.length === 0) throw validationFailed("Nothing to update.", [{ path: "", message: "send at least one of name, client, budget_usd, notes" }]);
    this.sql.exec(`UPDATE projects SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`, ...vals, new Date().toISOString(), id);
    return this.getProject(id, base);
  }

  deleteProject(id: string) {
    this.projectRow(id);
    this.sql.exec(`DELETE FROM items WHERE project_id = ?`, id);
    this.sql.exec(`DELETE FROM projects WHERE id = ?`, id);
  }

  // ── Items ───────────────────────────────────────────────────────────────────

  private requireAvailable(pieceId: string) {
    const p = rawPiece(pieceId);
    if (!p) throw notFound(`No piece with id '${pieceId}'.`, "Find ids with GET /v1/pieces.");
    if (p.stock.status === "sold") {
      throw new ApiProblem(409, "piece_unavailable", `Piece '${pieceId}' (${p.title}) is sold and cannot be added to a project.`,
        `Look for similar pieces: GET /v1/pieces?category=${p.category}&material=${p.materials[0]}`);
    }
  }

  addItem(projectId: string, body: AddItemBody, base: string): AddItemResponse {
    const row = this.projectRow(projectId);
    this.requireAvailable(body.piece_id);
    const room = (body.room ?? "General").trim() || "General";
    const items = this.itemRows(projectId);
    const existing = items.find((i) => i.piece_id === body.piece_id && norm(i.room) === norm(room));
    let outcome: "added" | "updated";
    let item: ItemRow;
    if (existing) {
      const quantity = body.quantity ?? existing.quantity;
      const note = body.note !== undefined ? body.note : existing.note;
      this.sql.exec(`UPDATE items SET quantity = ?, note = ? WHERE id = ?`, quantity, note, existing.id);
      item = { ...existing, quantity, note };
      outcome = "updated";
    } else {
      if (items.length >= LIMITS.items_per_project) {
        throw new ApiProblem(422, "limit_exceeded", `A project can hold ${LIMITS.items_per_project} items.`, "Remove items or start another project with POST /v1/projects.");
      }
      item = this.insertItem(projectId, body.piece_id, room, body.quantity ?? 1, body.note ?? null);
      outcome = "added";
    }
    this.touchProject(projectId);
    return { item: this.toItem(item, base), outcome, project: this.projectSummary(row.id) };
  }

  updateItem(projectId: string, itemId: string, body: UpdateItemBody, base: string): { item: ProjectItem; project: ProjectSummary } {
    this.projectRow(projectId);
    const items = this.itemRows(projectId);
    const cur = items.find((i) => i.id === itemId);
    if (!cur) throw notFound(`No item with id '${itemId}' in project '${projectId}'.`, "Item ids are listed in GET /v1/projects/{id}.");
    if (body.piece_id === undefined && body.room === undefined && body.quantity === undefined && body.note === undefined) {
      throw validationFailed("Nothing to update.", [{ path: "", message: "send at least one of piece_id, room, quantity, note" }]);
    }
    const pieceId = body.piece_id ?? cur.piece_id;
    const room = body.room !== undefined ? (body.room.trim() || "General") : cur.room;
    if (pieceId !== cur.piece_id) this.requireAvailable(pieceId);
    const twin = items.find((i) => i.id !== cur.id && i.piece_id === pieceId && norm(i.room) === norm(room));
    if (twin) {
      throw conflict(`Item '${twin.id}' already holds this piece in room '${twin.room}'.`, "Change that item's quantity instead, or remove one of the two.");
    }
    const quantity = body.quantity ?? cur.quantity;
    const note = body.note !== undefined ? body.note : cur.note;
    this.sql.exec(`UPDATE items SET piece_id = ?, room = ?, quantity = ?, note = ? WHERE id = ?`, pieceId, room, quantity, note, cur.id);
    this.touchProject(projectId);
    return { item: this.toItem({ ...cur, piece_id: pieceId, room, quantity, note }, base), project: this.projectSummary(projectId) };
  }

  deleteItem(projectId: string, itemId: string): { removed_item_id: string; project: ProjectSummary } {
    this.projectRow(projectId);
    const cur = this.itemRows(projectId).find((i) => i.id === itemId);
    if (!cur) throw notFound(`No item with id '${itemId}' in project '${projectId}'.`, "Item ids are listed in GET /v1/projects/{id}.");
    this.sql.exec(`DELETE FROM items WHERE id = ?`, itemId);
    this.touchProject(projectId);
    return { removed_item_id: itemId, project: this.projectSummary(projectId) };
  }
}
