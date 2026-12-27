import { describe, expect, it } from 'vitest';
import { seedState, fiscalYear } from '../data/local/seed';
import { benchmark, cellState, completeness, MIN_PEERS, officeStatus, officesUnder, recentMondays, toCsv } from './network';

const s = seedState(new Date('2026-12-27T10:00:00Z'));
const period = fiscalYear(new Date('2026-12-27T10:00:00Z'));
const offices = officesUnder(s.units, null);

describe('network views', () => {
  it('a missing indicator value is missing, not zero; unavailable is distinct', () => {
    const r1 = s.units.find((u) => u.code === 'R1')!;
    const f2 = s.indicators.find((i) => i.code === 'P6-F2')!;
    expect(cellState(r1, f2, s.indicator_values, period).state).toBe('not_applicable');
    const c = completeness(offices, s.indicators, s.indicator_values, period);
    expect(c.counts.missing).toBeGreaterThan(0);
    expect(c.counts.unavailable).toBeGreaterThan(0);
    expect(c.applicable).toBe(c.counts.verified + c.counts.submitted + c.counts.unavailable + c.counts.missing);
  });
  it('an office whose access floor is unmet is below floor; one with an open disruption is disrupted', () => {
    const weeks = recentMondays(new Date('2026-12-27T10:00:00Z'), 8);
    const r2 = s.units.find((u) => u.code === 'R2')!;
    expect(officeStatus(r2, s.service_floors, s.service_reports, s.disruptions, weeks).gaps.map((g) => g.metric)).toContain('accessible');
    const hc5 = s.units.find((u) => u.code === 'HC5')!;
    const st = officeStatus(hc5, s.service_floors, s.service_reports, s.disruptions, weeks);
    expect(st.open.length).toBe(1);
  });
  it('fair benchmarking compares within peer groups and refuses groups that are too small', () => {
    const { rows, excluded } = benchmark(offices, s.indicator_values, period);
    expect(rows.length + excluded.length).toBe(offices.length);
    for (const r of rows) {
      if (r.peers < MIN_PEERS) expect(r.flag).toBe('too_few_peers');
      else expect(r.peerMedian).not.toBeNull();
    }
    expect(rows.some((r) => r.flag !== 'too_few_peers')).toBe(true);
  });
  it('CSV quotes cells that need it and leaves missing cells empty', () => {
    expect(toCsv([['a,b', null, 3, 'say "hi"']])).toBe('"a,b",,3,"say ""hi"""\r\n');
  });
});
