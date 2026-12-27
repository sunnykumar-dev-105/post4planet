// Test harness: applies the local Supabase shim and every migration to a fresh
// database, then runs statements as a given user under RLS, the way PostgREST does
// (role switch + request.jwt.claims inside a transaction).
//
// PGlite (in-process PostgreSQL) by default; set PG_URL to use a real server
// (CI uses PostgreSQL 17, the version Supabase runs). With PG_URL each test file
// gets its own database, created and dropped by the harness.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(here, '..', 'migrations');

export function migrationFiles() {
  return fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort().map((f) => path.join(migrationsDir, f));
}

class PgliteDb {
  static async create() {
    const { PGlite } = await import('@electric-sql/pglite');
    const d = new PgliteDb();
    d.db = new PGlite();
    await d.db.waitReady;
    return d;
  }
  async exec(sql) { await this.db.exec(sql); }
  async query(sql, params = []) { return (await this.db.query(sql, params)).rows; }
  async transaction(fn) { return this.db.transaction(async (tx) => fn({ exec: (s) => tx.exec(s), query: async (s, p = []) => (await tx.query(s, p)).rows })); }
  async close() { await this.db.close(); }
}

class ServerDb {
  static async create(url) {
    const pg = (await import('pg')).default;
    const admin = new pg.Client({ connectionString: url });
    await admin.connect();
    const name = 'rls_' + randomUUID().replace(/-/g, '').slice(0, 16);
    await admin.query(`create database ${name}`);
    const u = new URL(url); u.pathname = '/' + name;
    const d = new ServerDb();
    d.admin = admin; d.name = name;
    d.client = new pg.Client({ connectionString: u.toString() });
    await d.client.connect();
    return d;
  }
  async exec(sql) { await this.client.query(sql); }
  async query(sql, params = []) { return (await this.client.query(sql, params)).rows; }
  async transaction(fn) {
    await this.client.query('begin');
    try {
      const r = await fn({ exec: (s) => this.client.query(s), query: async (s, p = []) => (await this.client.query(s, p)).rows });
      await this.client.query('commit');
      return r;
    } catch (e) { await this.client.query('rollback'); throw e; }
  }
  async close() {
    await this.client.end();
    await this.admin.query(`drop database if exists ${this.name} with (force)`);
    await this.admin.end();
  }
}

export async function freshDb() {
  const db = process.env.PG_URL ? await ServerDb.create(process.env.PG_URL) : await PgliteDb.create();
  await db.exec(fs.readFileSync(path.join(here, 'supabase_shim.sql'), 'utf8'));
  for (const f of migrationFiles()) {
    try { await db.exec(fs.readFileSync(f, 'utf8')); }
    catch (e) { throw new Error(`migration ${path.basename(f)} failed: ${e.message}`); }
  }
  // Mutation testing only: weaken a protection on purpose and check the suite fails.
  if (process.env.MUTATE_SQL) await db.exec(process.env.MUTATE_SQL);
  return new TestDb(db);
}

export class TestDb {
  constructor(db) { this.db = db; this.users = {}; }
  close() { return this.db.close(); }
  /** Superuser query (setup only). */
  admin(sql, params) { return this.db.query(sql, params); }
  async user(name, { anonymous = false } = {}) {
    const id = randomUUID();
    const email = anonymous ? null : `${name}@example.test`;
    await this.db.query('insert into auth.users(id, email, is_anonymous) values ($1, $2, $3)', [id, email, anonymous]);
    const u = { id, email, name, anonymous };
    this.users[name] = u;
    return u;
  }
  /** Run statements as a user (or as the anonymous API role when user is null). */
  async as(user, fn) {
    const claims = user
      ? { sub: user.id, role: 'authenticated', email: user.email, is_anonymous: user.anonymous }
      : { role: 'anon' };
    return this.db.transaction(async (tx) => {
      await tx.exec(`set local role ${user ? 'authenticated' : 'anon'}`);
      await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
      return fn((sql, params) => tx.query(sql, params));
    });
  }
  /** Convenience: one statement as a user. */
  q(user, sql, params) { return this.as(user, (q) => q(sql, params)); }
}

/** Assert that a promise rejects with a Postgres error whose message matches. */
export async function rejects(promise, pattern) {
  try { await promise; } catch (e) {
    const msg = String(e.message || e);
    if (pattern && !(pattern instanceof RegExp ? pattern.test(msg) : msg.includes(pattern))) {
      throw new Error(`expected error matching ${pattern}, got: ${msg}`);
    }
    return msg;
  }
  throw new Error(`expected an error matching ${pattern}, but the statement succeeded`);
}

export const uuid = randomUUID;
