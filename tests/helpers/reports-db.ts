import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import type { SQLInputValue } from 'node:sqlite';

/** Real SQLite executes the production migration and SQL, rather than imitating their results. */
export function reportsDatabase() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync('workers/reports/migrations/0001_observations.sql', 'utf8'));
  return {
    sqlite,
    prepare(sql: string) {
      const statement = sqlite.prepare(sql);
      return { bind: (...values: SQLInputValue[]) => ({
        all: async <Row>() => ({ success: true as const, results: statement.all(...values) as Row[] }),
        first: async <Row>() => (statement.get(...values) as Row | undefined) ?? null,
        run: async () => ({ success: true as const, meta: statement.run(...values) }),
      }) };
    },
  };
}
