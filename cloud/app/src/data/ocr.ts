// Browser-side OCR. The engine and English model are served from this site
// (/app/ocr/, copied by scripts/copy-ocr.mjs), so no image leaves the device for
// recognition and no third-party service is involved. OCR output is only ever a
// suggestion: a person must confirm every field before it is used.
export type Resource = 'electricity_kwh' | 'water_kl';

export interface OcrResult { text: string; confidence: number; ms: number }

export async function recognise(image: Blob, onProgress?: (p: number) => void): Promise<OcrResult> {
  const t0 = performance.now();
  const { createWorker } = await import('tesseract.js');
  const base = `${import.meta.env.BASE_URL}ocr`;
  const worker = await createWorker('eng', 1, {
    workerPath: `${base}/worker.min.js`, corePath: base, langPath: base, gzip: true, cacheMethod: 'none',
    logger: (m: { status: string; progress: number }) => { if (m.status === 'recognizing text') onProgress?.(m.progress); },
  });
  try {
    const { data } = await worker.recognize(image);
    return { text: data.text, confidence: Math.round(data.confidence), ms: Math.round(performance.now() - t0) };
  } finally { await worker.terminate(); }
}

export interface Suggested { resource?: Resource; value?: number; cost_inr?: number; period_start?: string; period_end?: string; meter?: string; litres?: number; odometer_km?: number; filled_on?: string }

const toNumber = (s: string) => Number(s.replace(/,/g, ''));
function toIsoDate(s: string): string | undefined {
  const m = s.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
  if (!m) return undefined;
  const [, d, mo, y] = m;
  const year = y.length === 2 ? 2000 + Number(y) : Number(y);
  const iso = `${year}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
  return Number.isNaN(Date.parse(iso)) ? undefined : iso;
}

/** Pulls likely fields from bill or meter text. Each value is a guess for a person to check. */
export function suggestFields(text: string): Suggested {
  const t = text.replace(/\r/g, '');
  const out: Suggested = {};
  // A number written next to its unit is the strongest signal; a labelled number without a unit is weaker.
  const kwh = t.match(/([\d,]+(?:\.\d+)?)[ \t]*(?:kwh|units)\b/i);
  const kl = t.match(/([\d,]+(?:\.\d+)?)[ \t]*(?:kl|kilo\s*litres?|m3|cubic)\b/i);
  const labelled = t.match(/(?:units?\s*(?:consumed|billed)?|net\s*units|kwh)\s*[:\-]?\s*([\d,]+(?:\.\d+)?)/i);
  if (kwh) { out.resource = 'electricity_kwh'; out.value = toNumber(kwh[1]); }
  else if (kl) { out.resource = 'water_kl'; out.value = toNumber(kl[1]); }
  else if (labelled) { out.resource = 'electricity_kwh'; out.value = toNumber(labelled[1]); }
  const amount = t.match(/(?:net\s*amount|amount\s*payable|total\s*(?:amount|payable)|bill\s*amount|amount\s*due)\s*(?:\(?(?:rs\.?|inr|₹)\)?)?\s*[:\-]?\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i);
  if (amount) out.cost_inr = toNumber(amount[1]);
  const period = t.match(/(\d{1,2}[./-]\d{1,2}[./-]\d{2,4})\s*(?:to|-|–)\s*(\d{1,2}[./-]\d{1,2}[./-]\d{2,4})/i);
  if (period) { out.period_start = toIsoDate(period[1]); out.period_end = toIsoDate(period[2]); }
  const meter = t.match(/meter\s*(?:no\.?|number|id)\s*[:\-]?\s*([A-Z0-9-]{4,})/i);
  if (meter) out.meter = meter[1];
  // Fuel receipts: litres dispensed, odometer, date.
  const litres = t.match(/(?:litres?|ltrs?|volume|qty)\s*[:\-]?\s*([\d,]+(?:\.\d+)?)/i) ?? t.match(/([\d,]+(?:\.\d+)?)[ \t]*(?:litres?|ltrs?|L)\b/);
  if (litres) out.litres = toNumber(litres[1]);
  const odo = t.match(/(?:odometer|odo|km reading)\s*[:\-]?\s*([\d,]+(?:\.\d+)?)/i);
  if (odo) out.odometer_km = toNumber(odo[1]);
  const date = t.match(/(?:date|dated)\s*[:\-]?\s*(\d{1,2}[./-]\d{1,2}[./-]\d{2,4})/i);
  if (date) out.filled_on = toIsoDate(date[1]);
  return out;
}
