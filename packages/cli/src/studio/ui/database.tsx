// Database: schema, migrations and a query runner for the app's db/index.ts.
// Kept from Studio 1 and restyled until a data view replaces it.

import { compute, For, query, Show, state } from "@fast/core";

import { getJson, ms, postJson } from "./shared";

interface SchemaColumn {
  name: string;
  type: string;
  primaryKey: boolean;
  notNull: boolean;
  unique: boolean;
}
interface SchemaTable {
  name: string;
  columns: SchemaColumn[];
  rowCount: number;
}
interface FkEdge {
  from: string;
  to: string;
  column: string;
  references: string;
}
interface MigrationInfo {
  filename: string;
  status: "applied" | "pending";
  appliedAt?: string;
  hasDown: boolean;
}
interface QueryResult {
  columns?: string[];
  rows?: Record<string, unknown>[];
  durationMs?: number;
  error?: string;
}

export function DatabaseView(): Node {
  const info = query<{ available: boolean; url?: string }>(() => getJson("/api/db"));
  const schema = query<{ tables?: SchemaTable[]; fkEdges?: FkEdge[] }>(() =>
    getJson("/api/db/schema"),
  );
  const migrations = query<{ migrations?: MigrationInfo[] }>(() => getJson("/api/db/migrations"));

  const tables = compute(() => schema.data.value?.tables ?? []);
  const fkEdges = compute(() => schema.data.value?.fkEdges ?? []);
  const migs = compute(() => migrations.data.value?.migrations ?? []);

  const sql = state("SELECT 1");
  const dangerousWrite = state(false);
  const result = state<QueryResult | null>(null);
  const message = state("");

  async function runSql(): Promise<void> {
    result.value = await postJson<QueryResult>("/api/db/query", {
      sql: sql.value,
      dangerousWrite: dangerousWrite.value,
    });
  }

  async function act(path: string, done: string, body?: unknown): Promise<void> {
    const r = await postJson<{ error?: string }>(path, body);
    message.value = r.error ?? done;
    migrations.refetch();
    schema.refetch();
  }

  const tableCard = (t: SchemaTable): Node =>
    (
      <div className="card" key={t.name}>
        <div className="card-head">
          <span className="label mono">{t.name}</span>
          <span className="muted" style="font-size: 12px">
            {`${t.rowCount} rows`}
          </span>
        </div>
        <For each={t.columns}>
          {(c: SchemaColumn) =>
            (
              <div className="db-col" key={c.name}>
                <span className="name">{c.name}</span>
                <span className="mono muted">{c.type.toLowerCase()}</span>
                {c.primaryKey ? ((<span className="chip tone-srv">pk</span>) as Node) : null}
                {c.unique && !c.primaryKey
                  ? ((<span className="chip tone-sig">unique</span>) as Node)
                  : null}
              </div>
            ) as Node
          }
        </For>
      </div>
    ) as Node;

  return (
    <div className="layout">
      <main className="content" aria-label="Database">
        <div className="head">
          <div className="head-text">
            <h1 className="title">Database</h1>
            <p className="subtitle mono" style="font-size: 12px">
              {compute(() => info.data.value?.url ?? "")}
            </p>
          </div>
        </div>
        <Show
          when={compute(() => info.data.value?.available === true)}
          fallback={
            <div className="empty">
              <strong>
                {compute(() =>
                  info.loading.value ? "Looking for a database…" : "No database configured",
                )}
              </strong>
              Add a db/index.ts that exports createDb(...) and its tables show here.
            </div>
          }
        >
          <div className="db-grid">
            <section className="section">
              <span className="eyebrow">Schema</span>
              <For each={tables}>{(t: SchemaTable) => tableCard(t)}</For>
              <Show when={compute(() => fkEdges.value.length > 0)}>
                <div className="card">
                  <div className="card-head">
                    <span className="label">Foreign keys</span>
                  </div>
                  <For each={fkEdges}>
                    {(e: FkEdge) =>
                      (
                        <div className="db-col">
                          <span className="name">{`${e.from}.${e.column} → ${e.to}.${e.references}`}</span>
                        </div>
                      ) as Node
                    }
                  </For>
                </div>
              </Show>
            </section>

            <section className="section">
              <span className="eyebrow">Migrations</span>
              <div className="card">
                <div className="card-body">
                  <div className="call-bar">
                    <button
                      type="button"
                      className="btn"
                      onClick={() => void act("/api/db/migrate", "Migrations applied.")}
                    >
                      Apply pending
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() =>
                        void act("/api/db/rollback", "Rolled back the last migration.")
                      }
                    >
                      Roll back last
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => void act("/api/db/seed", "Seeded.", { reset: false })}
                    >
                      Run seed
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => void act("/api/db/seed", "Reset and seeded.", { reset: true })}
                    >
                      Reset and seed
                    </button>
                  </div>
                  <Show when={compute(() => message.value !== "")}>
                    <span className="toast" role="status">
                      {message}
                    </span>
                  </Show>
                  <Show
                    when={compute(() => migs.value.length > 0)}
                    fallback={<p className="prose">No migrations in db/migrations.</p>}
                  >
                    <div style="display: flex; flex-direction: column; gap: 6px">
                      <For each={migs}>
                        {(m: MigrationInfo) =>
                          (
                            <div className="line-item" key={m.filename}>
                              <span>{m.filename}</span>
                              <span
                                className={`chip ${m.status === "applied" ? "tone-ok" : "tone-warn"}`}
                              >
                                {m.status}
                              </span>
                            </div>
                          ) as Node
                        }
                      </For>
                    </div>
                  </Show>
                </div>
              </div>
            </section>

            <section className="section">
              <span className="eyebrow">Query runner</span>
              <div className="card">
                <div className="card-body">
                  <label className="field">
                    <span className="sr-only">SQL</span>
                    <textarea className="textarea" rows={3} bind:value={sql} spellcheck={false} />
                  </label>
                  <div className="call-bar">
                    <button type="button" className="btn btn-primary" onClick={() => void runSql()}>
                      Run
                    </button>
                    <label className="check">
                      <input type="checkbox" bind:checked={dangerousWrite} />
                      Allow writes
                    </label>
                  </div>
                  {compute(() => {
                    const r = result.value;
                    if (r === null) return null;
                    if (r.error)
                      return (
                        <div className="callout err" style="padding: 10px 12px; font-size: 12px">
                          {r.error}
                        </div>
                      ) as Node;
                    const elapsed = r.durationMs ?? 0;
                    return [
                      (
                        <span className="toast">
                          {`${r.rows?.length ?? 0} rows · ${ms(elapsed)}${elapsed > 100 ? " · slow" : ""}`}
                        </span>
                      ) as Node,
                      (
                        <pre className="code sunk">{JSON.stringify(r.rows ?? [], null, 2)}</pre>
                      ) as Node,
                    ];
                  })}
                </div>
              </div>
            </section>
          </div>
        </Show>
      </main>
    </div>
  ) as Node;
}
