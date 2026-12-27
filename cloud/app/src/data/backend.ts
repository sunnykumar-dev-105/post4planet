import type { Identity, Inserts, Rpcs, RpcName, TableName, Tables, Evidence, UpdatableTable } from './types';

export type Mode = 'demo' | 'cloud';

export class BackendError extends Error {
  constructor(message: string, public code: string = 'error') { super(message); }
}

export interface Backend {
  readonly mode: Mode;
  identity(): Identity | null;
  select<T extends TableName>(table: T): Promise<Tables[T][]>;
  /** Idempotent when the row carries a client-generated id. */
  insert<T extends keyof Inserts>(table: T, row: Inserts[T]): Promise<void>;
  update(table: UpdatableTable, id: string, patch: Record<string, unknown>): Promise<void>;
  rpc<N extends RpcName>(name: N, args: Rpcs[N]): Promise<unknown>;
  /** Stores the file privately; returns the object path. */
  storeFile(path: string, file: Blob): Promise<void>;
  fileUrl(ev: Evidence): Promise<string | null>;
  /** Notifies after any successful write. */
  subscribe(fn: () => void): () => void;
}

/** Plain-language messages for the database's error codes. */
export function explain(e: unknown): string {
  if (e instanceof BackendError) return e.message;
  const anyE = e as { message?: string; code?: string };
  const msg = anyE?.message ?? String(e);
  if (/Failed to fetch|NetworkError|network/i.test(msg)) return 'No connection to the server. Your change was not saved.';
  if (anyE?.code === '42501' || /permission denied|row-level security/i.test(msg)) return msg.includes('required') ? msg : 'You do not have permission to do that.';
  return msg;
}
