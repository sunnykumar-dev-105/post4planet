import { beforeEach, describe, expect, it } from 'vitest';
import { clear, createStore } from 'idb-keyval';
import { discard, enqueue, flush, listQueue, type Scope, type Sender } from './offlineQueue';

const A: Scope = { server: 'https://a.supabase.co', user: 'u1', org: 'o1' };
const B: Scope = { server: 'https://a.supabase.co', user: 'u2', org: 'o1' };
const netErr = (e: unknown) => (e as Error).message === 'offline';

function fakeServer() {
  const rows = new Map<string, Record<string, unknown>>();
  const files = new Set<string>();
  let down = false; let failNextAfterWrite = false;
  const sender: Sender = {
    async upload(path) { if (down) throw new Error('offline'); files.add(path); },
    async insert(table, row) {
      if (down) throw new Error('offline');
      if (table === 'disruptions' && row.photo_id && !rows.has(String(row.photo_id))) throw new Error('photo has not synced yet');
      if (row.title === 'bad') throw new Error('Give the problem a short title');
      if (!rows.has(String(row.id))) rows.set(String(row.id), { table, ...row });
      if (failNextAfterWrite) { failNextAfterWrite = false; throw new Error('offline'); }
    },
  };
  return { sender, rows, files, setDown: (v: boolean) => { down = v; }, loseNextResponse: () => { failNextAfterWrite = true; } };
}

const item = (id: string, scope: Scope, extra: Partial<Parameters<typeof enqueue>[0]> = {}) => ({
  id, table: 'disruptions' as const, row: { id, description: 'Power cut' }, needs: [], label: id, scope, ...extra,
});

describe('offline queue', () => {
  beforeEach(async () => { await clear(createStore('post4planet-queue', 'items')); });

  it('keeps items isolated by user, organisation and server', async () => {
    const s = fakeServer();
    await enqueue(item('i1', A));
    await enqueue(item('i2', B));
    expect((await listQueue(A)).map((x) => x.id)).toEqual(['i1']);
    const r = await flush(B, s.sender, netErr);
    expect(r.sent).toBe(1);
    expect([...s.rows.keys()]).toEqual(['i2']);
    expect((await listQueue(A)).length).toBe(1);
    expect((await listQueue({ ...A, server: 'https://other.example' })).length).toBe(0);
  });

  it('a lost response followed by a retry stores exactly one row', async () => {
    const s = fakeServer();
    await enqueue(item('i1', A));
    s.loseNextResponse();
    expect((await flush(A, s.sender, netErr)).offline).toBe(true);
    expect((await listQueue(A))[0].status).toBe('pending');
    await flush(A, s.sender, netErr);
    expect(s.rows.size).toBe(1);
    expect(await listQueue(A)).toEqual([]);
  });

  it('sends a photo before the report that references it, and holds the report while offline', async () => {
    const s = fakeServer();
    await enqueue({ id: 'p1', table: 'evidence', row: { id: 'p1', storage_path: 'o1/p1/photo.jpg' }, file: new Blob(['x']), needs: [], label: 'photo', scope: A });
    await enqueue(item('i1', A, { row: { id: 'i1', title: 'Leak', photo_id: 'p1' }, needs: ['p1'] }));
    s.setDown(true);
    const r1 = await flush(A, s.sender, netErr);
    expect(r1).toMatchObject({ sent: 0, pending: 2, offline: true });
    s.setDown(false);
    const r2 = await flush(A, s.sender, netErr);
    expect(r2.sent).toBe(2);
    expect(s.files.has('o1/p1/photo.jpg')).toBe(true);
  });

  it('a server rejection blocks the item and its dependants with a reason, without dropping them', async () => {
    const s = fakeServer();
    await enqueue({ id: 'p1', table: 'evidence', row: { id: 'p1', storage_path: 'o1/p1/x.jpg', title: 'bad' }, file: new Blob(['x']), needs: [], label: 'photo', scope: A });
    await enqueue(item('i1', A, { row: { id: 'i1', title: 'Leak', photo_id: 'p1' }, needs: ['p1'] }));
    await flush(A, s.sender, netErr);
    await flush(A, s.sender, netErr);
    const q = await listQueue(A);
    expect(q.map((x) => x.status)).toEqual(['blocked', 'blocked']);
    expect(q[0].error).toMatch(/short title/);
    expect(q[1].error).toMatch(/Waiting for "photo"/);
    await discard(A, 'p1');
    expect((await listQueue(A)).map((x) => x.id)).toEqual(['i1']);
  });

  it('enqueueing the same id twice keeps one item', async () => {
    await enqueue(item('i1', A));
    await enqueue(item('i1', A));
    expect((await listQueue(A)).length).toBe(1);
  });
});
