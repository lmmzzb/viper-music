import type { LrcLine } from '../types';

const TIME_TAG_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

export function parseLrcText(rawLrc?: string, rawTransLrc?: string): LrcLine[] {
  if (!rawLrc) return [];
  const lines: LrcLine[] = [];

  for (const row of rawLrc.split(/\r?\n/)) {
    const matches = Array.from(row.matchAll(TIME_TAG_RE));
    if (matches.length === 0) continue;
    const text = row.replace(TIME_TAG_RE, '').trim();
    if (!text) continue;

    for (const m of matches) {
      const min = Number(m[1] ?? 0);
      const sec = Number(m[2] ?? 0);
      const fracStr = m[3] ?? '0';
      const fracMs =
        fracStr.length === 3
          ? Number(fracStr)
          : fracStr.length === 2
            ? Number(fracStr) * 10
            : Number(fracStr) * 100;
      const timeMs = min * 60_000 + sec * 1000 + fracMs;
      lines.push({ timeMs, text });
    }
  }

  lines.sort((a, b) => a.timeMs - b.timeMs);

  if (rawTransLrc) {
    const transMap = new Map<number, string>();
    for (const row of rawTransLrc.split(/\r?\n/)) {
      const matches = Array.from(row.matchAll(TIME_TAG_RE));
      if (matches.length === 0) continue;
      const text = row.replace(TIME_TAG_RE, '').trim();
      if (!text) continue;
      for (const m of matches) {
        const min = Number(m[1] ?? 0);
        const sec = Number(m[2] ?? 0);
        const fracStr = m[3] ?? '0';
        const fracMs =
          fracStr.length === 3
            ? Number(fracStr)
            : fracStr.length === 2
              ? Number(fracStr) * 10
              : Number(fracStr) * 100;
        transMap.set(min * 60_000 + sec * 1000 + fracMs, text);
      }
    }
    for (const line of lines) {
      const exact = transMap.get(line.timeMs);
      if (exact) line.translation = exact;
    }
  }

  return lines;
}

export function findActiveLrcIndex(lines: LrcLine[], positionMs: number): number {
  if (lines.length === 0) return -1;
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].timeMs <= positionMs + 150) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}
