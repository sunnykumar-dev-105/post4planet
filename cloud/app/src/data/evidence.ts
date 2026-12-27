import type { Backend } from './backend';
import { BackendError } from './backend';
import type { Evidence } from './types';
import { sha256Hex } from '../domain/snapshot';

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
export const MAX_BYTES = 5 * 1024 * 1024;

/** Downscale large photos in the browser (keeps uploads small on the free tier). */
export async function shrinkImage(file: File, maxSide = 1600, quality = 0.82): Promise<Blob> {
  if (!file.type.startsWith('image/') || typeof createImageBitmap === 'undefined') return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 900_000) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', quality));
    return blob && blob.size < file.size ? blob : file;
  } catch { return file; }
}

export function safeName(name: string, mime: string) {
  const ext = mime === 'application/pdf' ? 'pdf' : mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const base = name.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'file';
  return `${base}.${ext}`;
}

/** Store a file privately and create its evidence row (queued offline in the cloud edition). */
export async function captureEvidence(backend: Backend, orgId: string, file: File, kind: Evidence['kind'], unitId: string | null, ocr: Record<string, unknown> = {}) {
  if (!ALLOWED.includes(file.type)) throw new BackendError('Use a JPEG, PNG or WebP photo, or a PDF.');
  const blob = file.type.startsWith('image/') ? await shrinkImage(file) : file;
  if (blob.size > MAX_BYTES) throw new BackendError('Files must be 5 MB or smaller.');
  const mime = blob.type || file.type;
  const id = crypto.randomUUID();
  const path = `${orgId}/${id}/${safeName(file.name, mime)}`;
  const sha = await sha256Hex(await blob.arrayBuffer());
  await backend.storeFile(path, blob);
  await backend.insert('evidence', { id, org_id: orgId, unit_id: unitId, kind, storage_path: path, sha256: sha, bytes: blob.size, mime, ocr });
  return { id, path, sha, blob };
}
