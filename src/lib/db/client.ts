import { cache } from "react";
import { Pool, types } from "pg";
import { getCloudflareContext } from "@opennextjs/cloudflare";

types.setTypeParser(1082, (value: string) => value);

interface PgResult {
  rows: AnyRow[];
  rowCount: number | null;
}

interface PgPool {
  query(text: string, values?: unknown[]): Promise<PgResult>;
}

type AnyRow = Record<string, any>;

const globalState = globalThis as unknown as { __cinewoodPgPool?: PgPool };

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value || !value.trim()) throw new Error(`Missing required env: ${name}`);
  return value.trim();
}

function isCloudflareWorker(): boolean {
  return (
    typeof navigator !== "undefined" &&
    navigator.userAgent === "Cloudflare-Workers"
  );
}

function createPool(
  raw: string,
  options: { max: number; maxUses?: number; useSsl: boolean },
): PgPool {
  const url = new URL(raw);
  const sslMode = (url.searchParams.get("sslmode") || "").toLowerCase();
  url.searchParams.delete("sslmode");
  url.searchParams.delete("ssl");
  const useSsl =
    options.useSsl && Boolean(sslMode && sslMode !== "disable");
  const pool = new Pool({
    connectionString: url.toString(),
    ssl: useSsl ? { rejectUnauthorized: false } : false,
    max: options.max,
    min: 0,
    maxUses: options.maxUses,
    idleTimeoutMillis: options.maxUses ? 5000 : 10000,
    connectionTimeoutMillis: 15000,
    allowExitOnIdle: true,
  });
  (
    pool as unknown as {
      on?: (event: string, listener: (err: unknown) => void) => void;
    }
  ).on?.("error", () => {});
  return pool;
}

function getLocalPool(): PgPool {
  if (!globalState.__cinewoodPgPool) {
    globalState.__cinewoodPgPool = createPool(requireEnv("DATABASE_URL"), {
      max: Number(process.env.PGPOOL_MAX || (process.env.VERCEL ? 2 : 10)),
      useSsl: true,
    });
  }
  return globalState.__cinewoodPgPool;
}

async function createRequestPool(): Promise<PgPool> {
  if (isCloudflareWorker()) {
    try {
      const { env } = await getCloudflareContext({ async: true });
      const hyperdrive = (env as Record<string, unknown>).HYPERDRIVE as
        | { connectionString?: string }
        | undefined;
      if (hyperdrive?.connectionString) {
        return createPool(hyperdrive.connectionString, {
          max: Number(process.env.PGPOOL_MAX || 4),
          maxUses: 1,
          useSsl: false,
        });
      }
    } catch {
      // Fall back to a per-request direct connection if Hyperdrive context is unavailable.
    }
    return createPool(requireEnv("DATABASE_URL"), {
      max: Number(process.env.PGPOOL_MAX || 4),
      maxUses: 1,
      useSsl: true,
    });
  }
  return getLocalPool();
}

const getPool = cache(createRequestPool);

function schemaName(): string {
  return (process.env.DB_SCHEMA || "cinewood").replace(/[^A-Za-z0-9_]/g, "") || "cinewood";
}

function ident(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function tableRef(table: string): string {
  return `${ident(schemaName())}.${ident(table)}`;
}

function literal(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function columnRef(column: string): string {
  const parts = column.split(/->>?/);
  const operators = column.match(/->>?/g) || [];
  let output = ident(parts[0]);
  for (let index = 0; index < operators.length; index += 1) {
    output += `${operators[index]}${literal(parts[index + 1])}`;
  }
  return output;
}

function parseColumns(columns?: string): {
  plain: string;
  categoryFields?: string;
  genreFields?: string;
} {
  let plain = columns || "*";
  const categoryMatch = plain.match(/category\s*:\s*categories\(([^)]*)\)/);
  const genreMatch = plain.match(/movie_genres\(\s*genres\(([^)]*)\)\s*\)/);
  if (categoryMatch) plain = plain.replace(categoryMatch[0], "");
  if (genreMatch) plain = plain.replace(genreMatch[0], "");
  plain = plain
    .replace(/,\s*,/g, ",")
    .replace(/^\s*,\s*/, "")
    .replace(/\s*,\s*$/, "")
    .trim();
  if (!plain) plain = "*";
  return {
    plain,
    categoryFields: categoryMatch?.[1],
    genreFields: genreMatch?.[1],
  };
}

function selectColumns(plain: string): string {
  if (plain === "*") return "*";
  return plain
    .split(",")
    .map((column) => columnRef(column.trim()))
    .join(", ");
}

function parseValue(raw: string): unknown {
  const value = raw.trim();
  if (value === "true") return true;
  if (value === "false") return false;
  if (value === "null") return null;
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  return raw;
}

type Filter =
  | {
      type: "eq" | "neq" | "gte" | "lte" | "ilike" | "like" | "contains";
      column: string;
      value: unknown;
    }
  | { type: "in"; column: string; values: unknown[] }
  | { type: "is" | "notIs"; column: string; value: unknown }
  | {
      type: "or";
      conditions: { column: string; operator: string; value: unknown }[];
    };

function parseOr(input: string): Filter {
  const conditions = input
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const match = part.match(
        /^([^.]+)\.(eq|neq|gt|gte|lt|lte|ilike|like)\.(.*)$/,
      );
      if (!match) return null;
      return {
        column: match[1],
        operator: match[2],
        value: parseValue(match[3]),
      };
    })
    .filter((condition): condition is { column: string; operator: string; value: unknown } => Boolean(condition));
  return { type: "or", conditions };
}

function buildCondition(
  filter: Filter,
  push: (value: unknown) => string,
): string {
  if (filter.type === "or") {
    const parts = filter.conditions.map((condition) => {
      const reference = columnRef(condition.column);
      if (condition.operator === "ilike" || condition.operator === "like") {
        const operator = condition.operator === "ilike" ? "ILIKE" : "LIKE";
        return `${reference}::text ${operator} ${push(condition.value)}`;
      }
      const operator =
        condition.operator === "eq"
          ? "="
          : condition.operator === "neq"
            ? "<>"
            : condition.operator === "gt"
              ? ">"
              : condition.operator === "gte"
                ? ">="
                : condition.operator === "lt"
                  ? "<"
                  : "<=";
      return `${reference} ${operator} ${push(condition.value)}`;
    });
    return parts.length ? `(${parts.join(" OR ")})` : "TRUE";
  }

  if (filter.type === "is" || filter.type === "notIs") {
    const reference = columnRef(filter.column);
    if (filter.value === null) {
      return `${reference} IS ${filter.type === "notIs" ? "NOT " : ""}NULL`;
    }
    if (typeof filter.value === "boolean") {
      return `${reference} IS ${filter.type === "notIs" ? "NOT " : ""}${filter.value ? "TRUE" : "FALSE"}`;
    }
    return `${reference} IS ${filter.type === "notIs" ? "DISTINCT FROM" : "NOT DISTINCT FROM"} ${push(filter.value)}`;
  }

  const reference = columnRef(filter.column);
  if (filter.type === "in") {
    if (!filter.values.length) return "FALSE";
    return `${reference} IN (${filter.values.map((value) => push(value)).join(", ")})`;
  }
  if (filter.type === "contains") {
    return `${reference} @> ${push(JSON.stringify(filter.value))}::jsonb`;
  }
  if (filter.type === "ilike") {
    return `${reference}::text ILIKE ${push(filter.value)}`;
  }
  if (filter.type === "like") {
    return `${reference}::text LIKE ${push(filter.value)}`;
  }
  const operator =
    filter.type === "eq"
      ? "="
      : filter.type === "neq"
        ? "<>"
        : filter.type === "gte"
          ? ">="
          : "<=";
  return `${reference} ${operator} ${push(filter.value)}`;
}

function toError(value: unknown): { message: string } {
  if (value instanceof Error) return { message: value.message };
  return { message: String(value) };
}

function normalizePayloadRows(input: unknown): AnyRow[] {
  if (Array.isArray(input)) return input as AnyRow[];
  return input ? [input as AnyRow] : [];
}

function normalizeResultRows(rows: AnyRow[]): AnyRow[] {
  return rows.map((row) => {
    const output: AnyRow = {};
    for (const [key, value] of Object.entries(row)) {
      if (value instanceof Date) output[key] = value.toISOString();
      else if (Array.isArray(value))
        output[key] = value.map((item) =>
          item instanceof Date ? item.toISOString() : item,
        );
      else output[key] = value;
    }
    return output;
  });
}

function prepareValue(value: unknown): unknown {
  if (value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return JSON.stringify(value);
  return value;
}

interface BuilderResult {
  data: AnyRow[] | null;
  error: { message: string } | null;
  count: number | null;
}

type Operation = "select" | "insert" | "upsert" | "update" | "delete";

interface OrderEntry {
  column: string;
  ascending: boolean;
  nullsFirst?: boolean;
}

class PgQueryBuilder {
  private operation?: Operation;
  private payload: unknown;
  private mutationOptions: Record<string, unknown> = {};
  private selectExpression = "*";
  private filters: Filter[] = [];
  private orders: OrderEntry[] = [];
  private rowLimit?: number;
  private rowOffset?: number;
  private wantsCount = false;
  private headOnly = false;

  constructor(private readonly table: string) {}

  select(columns?: string, options?: Record<string, unknown>): this {
    if (!this.operation) this.operation = "select";
    this.selectExpression = columns || "*";
    this.wantsCount = options?.count === "exact";
    this.headOnly = options?.head === true;
    return this;
  }

  insert(rows: unknown, options?: Record<string, unknown>): this {
    this.operation = "insert";
    this.payload = rows;
    this.mutationOptions = options || {};
    return this;
  }

  upsert(rows: unknown, options?: Record<string, unknown>): this {
    this.operation = "upsert";
    this.payload = rows;
    this.mutationOptions = options || {};
    return this;
  }

  update(values: Record<string, unknown>): this {
    this.operation = "update";
    this.payload = values;
    return this;
  }

  delete(): this {
    this.operation = "delete";
    return this;
  }

  eq(column: string, value: unknown): this {
    this.filters.push({ type: "eq", column, value });
    return this;
  }

  neq(column: string, value: unknown): this {
    this.filters.push({ type: "neq", column, value });
    return this;
  }

  in(column: string, values: unknown[]): this {
    this.filters.push({ type: "in", column, values });
    return this;
  }

  is(column: string, value: unknown): this {
    this.filters.push({ type: "is", column, value });
    return this;
  }

  not(column: string, operator: string, value: unknown): this {
    if (operator === "is") {
      this.filters.push({ type: "notIs", column, value });
    }
    return this;
  }

  ilike(column: string, value: string): this {
    this.filters.push({ type: "ilike", column, value });
    return this;
  }

  like(column: string, value: string): this {
    this.filters.push({ type: "like", column, value });
    return this;
  }

  gte(column: string, value: unknown): this {
    this.filters.push({ type: "gte", column, value });
    return this;
  }

  lte(column: string, value: unknown): this {
    this.filters.push({ type: "lte", column, value });
    return this;
  }

  contains(column: string, value: unknown): this {
    this.filters.push({ type: "contains", column, value });
    return this;
  }

  or(value: string): this {
    this.filters.push(parseOr(value));
    return this;
  }

  order(
    column: string,
    options?: { ascending?: boolean; nullsFirst?: boolean },
  ): this {
    this.orders.push({
      column,
      ascending: options?.ascending !== false,
      nullsFirst: options?.nullsFirst,
    });
    return this;
  }

  limit(value: number): this {
    this.rowLimit = value;
    return this;
  }

  range(from: number, to: number): this {
    this.rowOffset = from;
    this.rowLimit = to - from + 1;
    return this;
  }

  async maybeSingle(): Promise<Omit<BuilderResult, "data"> & { data: AnyRow | null }> {
    const result = await this.execute();
    return {
      data: result.data?.[0] || null,
      error: result.error,
      count: result.count,
    };
  }

  async single(): Promise<Omit<BuilderResult, "data"> & { data: AnyRow | null }> {
    return this.maybeSingle();
  }

  then<TResult1 = BuilderResult, TResult2 = never>(
    onfulfilled?: ((value: BuilderResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  catch<TResult = never>(
    onrejected?: ((reason: unknown) => TResult | PromiseLike<TResult>) | null,
  ): Promise<BuilderResult | TResult> {
    return this.execute().catch(onrejected);
  }

  finally(onfinally?: (() => void) | null): Promise<BuilderResult> {
    return this.execute().finally(onfinally);
  }

  private whereClause(
    push: (value: unknown) => string,
  ): string {
    if (!this.filters.length) return "";
    return ` WHERE ${this.filters.map((filter) => buildCondition(filter, push)).join(" AND ")}`;
  }

  private orderClause(): string {
    if (!this.orders.length) return "";
    return ` ORDER BY ${this.orders
      .map((entry) => {
        let clause = `${columnRef(entry.column)} ${entry.ascending ? "ASC" : "DESC"}`;
        if (entry.nullsFirst === true) clause += " NULLS FIRST";
        if (entry.nullsFirst === false) clause += " NULLS LAST";
        return clause;
      })
      .join(", ")}`;
  }

  private async executeCount(): Promise<number> {
    const params: unknown[] = [];
    const push = (value: unknown) => {
      params.push(value);
      return `$${params.length}`;
    };
    const result = await (await getPool()).query(
      `SELECT COUNT(*)::int AS count FROM ${tableRef(this.table)}${this.whereClause(push)}`,
      params,
    );
    return Number(result.rows[0]?.count || 0);
  }

  private async attachRelations(rows: AnyRow[]): Promise<AnyRow[]> {
    if (!rows.length) return rows;
    const parsed = parseColumns(this.selectExpression);

    if (parsed.categoryFields) {
      const ids = Array.from(
        new Set(rows.map((row) => row.category_id).filter(Boolean)),
      );
      if (ids.length) {
        const result = await (await getPool()).query(
          `SELECT ${selectColumns(parsed.categoryFields)} FROM ${tableRef("categories")} WHERE id = ANY($1::uuid[])`,
          [ids],
        );
        const byId = new Map(result.rows.map((row) => [String(row.id), row]));
        for (const row of rows) {
          row.category = byId.get(String(row.category_id)) || null;
        }
      }
    }

    if (parsed.genreFields) {
      const ids = Array.from(new Set(rows.map((row) => row.id).filter(Boolean)));
      if (ids.length) {
        const result = await (await getPool()).query(
          `SELECT mg.movie_id, to_jsonb(g) AS genres
           FROM ${tableRef("movie_genres")} mg
           LEFT JOIN ${tableRef("genres")} g ON g.id = mg.genre_id
           WHERE mg.movie_id = ANY($1::uuid[])`,
          [ids],
        );
        const grouped = new Map<string, AnyRow[]>();
        for (const row of result.rows) {
          const movieId = String(row.movie_id);
          const list = grouped.get(movieId) || [];
          list.push({ genres: row.genres || null });
          grouped.set(movieId, list);
        }
        for (const row of rows) {
          row.movie_genres = grouped.get(String(row.id)) || [];
        }
      }
    }

    return rows;
  }

  private async execute(): Promise<BuilderResult> {
    try {
      const operation = this.operation || "select";
      const params: unknown[] = [];
      const push = (value: unknown) => {
        params.push(value);
        return `$${params.length}`;
      };
      const where = this.whereClause(push);
      const parsed = parseColumns(this.selectExpression);
      const returning = selectColumns(parsed.plain === "*" ? "*" : parsed.plain);

      if (operation === "select") {
        let count: number | null = null;
        if (this.wantsCount) count = await this.executeCount();
        if (this.headOnly) {
          return { data: [], error: null, count };
        }
        let sql = `SELECT ${returning} FROM ${tableRef(this.table)}${where}${this.orderClause()}`;
        const queryParams = [...params];
        if (this.rowLimit !== undefined) {
          queryParams.push(this.rowLimit);
          sql += ` LIMIT $${queryParams.length}`;
        }
        if (this.rowOffset !== undefined) {
          queryParams.push(this.rowOffset);
          sql += ` OFFSET $${queryParams.length}`;
        }
        const result = await (await getPool()).query(sql, queryParams);
        return {
          data: normalizeResultRows(await this.attachRelations(result.rows)),
          error: null,
          count,
        };
      }

      if (operation === "insert" || operation === "upsert") {
        const rows = normalizePayloadRows(this.payload);
        if (!rows.length) return { data: [], error: null, count: null };
        const columns = Array.from(
          new Set(rows.flatMap((row) => Object.keys(row))),
        );
        const values = rows
          .map(
            (row) =>
              `(${columns.map((column) => push(prepareValue(row[column]))).join(", ")})`,
          )
          .join(", ");
        let sql = `INSERT INTO ${tableRef(this.table)} (${columns.map(ident).join(", ")}) VALUES ${values}`;
        if (operation === "upsert") {
          const conflict = String(this.mutationOptions.onConflict || columns[0])
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean);
          if (this.mutationOptions.ignoreDuplicates === true) {
            sql += ` ON CONFLICT (${conflict.map(ident).join(", ")}) DO NOTHING`;
          } else {
            const updates = columns
              .filter((column) => !conflict.includes(column))
              .map((column) => `${ident(column)} = EXCLUDED.${ident(column)}`)
              .join(", ");
            sql += ` ON CONFLICT (${conflict.map(ident).join(", ")}) DO ${updates ? `UPDATE SET ${updates}` : "NOTHING"}`;
          }
        }
        if (this.selectExpression !== "*" || operation === "upsert") {
          sql += ` RETURNING ${returning}`;
          const result = await (await getPool()).query(sql, params);
          return { data: normalizeResultRows(result.rows), error: null, count: null };
        }
        await (await getPool()).query(sql, params);
        return { data: [], error: null, count: null };
      }

      if (operation === "update") {
        const values = (this.payload || {}) as Record<string, unknown>;
        const entries = Object.entries(values);
        if (!entries.length) return { data: [], error: null, count: null };
        const assignments = entries
          .map(
            ([column, value]) =>
              `${ident(column)} = ${push(prepareValue(value))}`,
          )
          .join(", ");
        let sql = `UPDATE ${tableRef(this.table)} SET ${assignments}${where}`;
        if (this.selectExpression !== "*") {
          sql += ` RETURNING ${returning}`;
          const result = await (await getPool()).query(sql, params);
          return { data: normalizeResultRows(result.rows), error: null, count: null };
        }
        await (await getPool()).query(sql, params);
        return { data: [], error: null, count: null };
      }

      let sql = `DELETE FROM ${tableRef(this.table)}${where}`;
      if (this.selectExpression !== "*") {
        sql += ` RETURNING ${returning}`;
        const result = await (await getPool()).query(sql, params);
        return { data: normalizeResultRows(result.rows), error: null, count: null };
      }
      await (await getPool()).query(sql, params);
      return { data: [], error: null, count: null };
    } catch (error) {
      return { data: null, error: toError(error), count: null };
    }
  }
}

export function createAdminClient() {
  return {
    from(table: string) {
      return new PgQueryBuilder(table);
    },
    async rpc(name: string, args: Record<string, unknown>) {
      try {
        if (name === "increment_movie_views") {
          await (await getPool()).query(
            `SELECT ${ident(schemaName())}.increment_movie_views($1)`,
            [args.movie_slug],
          );
          return { data: null, error: null };
        }
        return { data: null, error: { message: `Unknown RPC: ${name}` } };
      } catch (error) {
        return { data: null, error: toError(error) };
      }
    },
  };
}
