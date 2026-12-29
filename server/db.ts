import { createRequire } from 'node:module';
import type { DatabaseSync as Sqlite } from 'node:sqlite';
import { createDb, type Sql } from './store.ts';

// loaded through require: the dev bundler (Vite/Vitest) does not know node:sqlite as a built-in yet
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof Sqlite };

/** The game's database in a local SQLite file. */
export const openDb = (file: string) => createDb(new DatabaseSync(file) as Sql);

export type { Db, Voucher } from './store.ts';
