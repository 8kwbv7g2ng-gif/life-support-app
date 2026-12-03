// SQL マイグレーションの実行。migrations/ の NNN_*.sql を番号順に 1 回ずつ適用する。
// 単体でも動く: npm run migrate -w server
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { createPool, withTx } from './db';

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url));

export async function migrate(pool: pg.Pool, log: (msg: string) => void = console.log): Promise<string[]> {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
  const applied: string[] = [];
  for (const file of files) {
    const version = file.replace(/\.sql$/, '');
    await withTx(pool, async (c) => {
      // 複数プロセスが同時に起動しても二重に適用しないようにロックする
      await c.query('SELECT pg_advisory_xact_lock(727001)');
      const { rowCount } = await c.query('SELECT 1 FROM schema_migrations WHERE version = $1', [version]);
      if (rowCount) return;
      await c.query(await readFile(MIGRATIONS_DIR + file, 'utf8'));
      await c.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version]);
      applied.push(version);
      log(`migrated: ${version}`);
    });
  }
  return applied;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL を設定してください');
    process.exit(1);
  }
  const pool = createPool(url);
  migrate(pool)
    .then((a) => console.log(a.length ? `${a.length} 件適用しました` : '適用するマイグレーションはありません'))
    .finally(() => pool.end());
}
