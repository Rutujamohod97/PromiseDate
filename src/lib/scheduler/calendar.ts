import type {
  Machine,
  MachineShiftAssignment,
  OvertimeWindow,
  Shift,
} from '../../types/domain';

export interface TimeInterval {
  startMs: number;
  endMs: number;
  isOvertime?: boolean;
}

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  weekday: number;
  hour: number;
  minute: number;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timezone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timezone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatterCache.set(timezone, fmt);
  }
  return fmt;
}

export function getZonedParts(utcMs: number, timezone: string): ZonedParts {
  const parts = getFormatter(timezone).formatToParts(new Date(utcMs));
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = p.value;
    }
  }
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    weekday: WEEKDAY_MAP[map.weekday] ?? 0,
    hour: Number(map.hour === '24' ? '0' : map.hour),
    minute: Number(map.minute),
  };
}

/**
 * Converts a local wall-clock time (year, month 1-12, day 1-31, minuteOfDay 0-1439)
 * in `timezone` into a UTC epoch millisecond timestamp, handling timezone offsets
 * and DST transitions deterministically via two-pass offset convergence.
 */
export function zonedWallTimeToUtcMs(
  year: number,
  month: number,
  day: number,
  minuteOfDay: number,
  timezone: string,
): number {
  const extraDays = Math.floor(minuteOfDay / 1440);
  const normalizedMin = ((minuteOfDay % 1440) + 1440) % 1440;
  const hour = Math.floor(normalizedMin / 60);
  const minute = normalizedMin % 60;

  const naiveUtc = Date.UTC(year, month - 1, day + extraDays, hour, minute, 0, 0);

  // Two iterations converge accurately even across DST transitions
  let guess = naiveUtc;
  for (let i = 0; i < 2; i++) {
    const actual = getZonedParts(guess, timezone);
    const actualAsUtc = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      0,
      0,
    );
    const diff = naiveUtc - actualAsUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

/**
 * Formats a UTC ISO timestamp into the factory timezone for human display.
 */
export function formatInTimezone(
  isoString: string | null,
  timezone: string,
  options?: Intl.DateTimeFormatOptions,
): string {
  if (!isoString) return '—';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '—';
  const resolvedOptions: Intl.DateTimeFormatOptions = options
    ? { timeZone: timezone, hour12: false, ...options }
    : {
        timeZone: timezone,
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      };
  return new Intl.DateTimeFormat('en-IN', resolvedOptions).format(d);
}

/**
 * Merges overlapping or directly contiguous intervals. Preserves `isOvertime` segmentation
 * when `preserveOvertimeFlag` is true so overtime billing remains exact.
 */
export function mergeIntervals(
  intervals: TimeInterval[],
  preserveOvertimeFlag = false,
): TimeInterval[] {
  const valid = intervals
    .filter((iv) => Number.isFinite(iv.startMs) && Number.isFinite(iv.endMs) && iv.endMs > iv.startMs)
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

  if (valid.length === 0) return [];

  const merged: TimeInterval[] = [{ ...valid[0] }];
  for (let i = 1; i < valid.length; i++) {
    const curr = valid[i];
    const last = merged[merged.length - 1];
    const sameType = !preserveOvertimeFlag || Boolean(last.isOvertime) === Boolean(curr.isOvertime);

    if (curr.startMs <= last.endMs && sameType) {
      last.endMs = Math.max(last.endMs, curr.endMs);
    } else if (curr.startMs < last.endMs && !sameType) {
      // Overlap between regular shift and overtime: regular shift takes precedence so we don't double-charge overtime
      if (!last.isOvertime && curr.isOvertime) {
        if (curr.endMs > last.endMs) {
          merged.push({ startMs: last.endMs, endMs: curr.endMs, isOvertime: true });
        }
      } else if (last.isOvertime && !curr.isOvertime) {
        const prevEnd = last.endMs;
        last.endMs = curr.startMs;
        if (last.endMs <= last.startMs) {
          merged.pop();
        }
        merged.push({ ...curr });
        if (prevEnd > curr.endMs) {
          merged.push({ startMs: curr.endMs, endMs: prevEnd, isOvertime: true });
        }
      }
    } else {
      merged.push({ ...curr });
    }
  }

  return merged.filter((iv) => iv.endMs > iv.startMs);
}

/**
 * Subtracts a set of unavailable intervals (breaks, maintenance, breakdowns, reservations)
 * from a sorted list of available intervals.
 */
export function subtractUnavailableIntervals(
  available: TimeInterval[],
  unavailable: TimeInterval[],
): TimeInterval[] {
  if (available.length === 0 || unavailable.length === 0) {
    return available.map((iv) => ({ ...iv }));
  }

  const mergedUnavailable = mergeIntervals(unavailable, false);
  const result: TimeInterval[] = [];

  for (const avail of available) {
    let cursor = avail.startMs;
    for (const block of mergedUnavailable) {
      if (block.endMs <= cursor) continue;
      if (block.startMs >= avail.endMs) break;

      if (block.startMs > cursor) {
        result.push({
          startMs: cursor,
          endMs: Math.min(block.startMs, avail.endMs),
          isOvertime: avail.isOvertime,
        });
      }
      cursor = Math.max(cursor, block.endMs);
      if (cursor >= avail.endMs) break;
    }
    if (cursor < avail.endMs) {
      result.push({
        startMs: cursor,
        endMs: avail.endMs,
        isOvertime: avail.isOvertime,
      });
    }
  }

  return result;
}

/**
 * Coalesces directly adjacent regular + overtime intervals into continuous working windows
 * for non-preemptive slot fitting, while retaining the exact overtime intervals separately
 * to compute precise overtime minutes consumed by any allocated operation.
 */
export function coalesceContinuousWindows(intervals: TimeInterval[]): TimeInterval[] {
  return mergeIntervals(intervals, false);
}

/**
 * Expands all active shifts assigned to a machine across the planning horizon,
 * subtracting shift breaks and appending any approved temporary overtime windows.
 * Supports shifts crossing midnight cleanly.
 */
export function expandShiftCalendars(
  machine: Machine,
  shifts: Shift[],
  assignments: MachineShiftAssignment[],
  horizonStartMs: number,
  horizonDays: number,
  timezone: string,
  overtimeWindows: OvertimeWindow[] = [],
): {
  workingIntervals: TimeInterval[];
  overtimeIntervals: TimeInterval[];
  continuousWindows: TimeInterval[];
} {
  if (!machine.isActive || machine.status === 'INACTIVE') {
    return { workingIntervals: [], overtimeIntervals: [], continuousWindows: [] };
  }

  const horizonEndMs = horizonStartMs + horizonDays * MS_PER_DAY;
  const assignedShiftIds = new Set(
    assignments.filter((a) => a.machineId === machine.id).map((a) => a.shiftId),
  );
  const activeShifts = shifts.filter((s) => s.isActive && assignedShiftIds.has(s.id));

  const regularRaw: TimeInterval[] = [];

  // Start 1 day prior so an overnight shift starting the evening before horizonStartMs is included
  const startParts = getZonedParts(horizonStartMs - MS_PER_DAY, timezone);
  const baseMidnightUtc = Date.UTC(startParts.year, startParts.month - 1, startParts.day);

  for (let dayOffset = 0; dayOffset <= horizonDays + 1; dayOffset++) {
    const sampleDay = new Date(baseMidnightUtc + dayOffset * MS_PER_DAY);
    const y = sampleDay.getUTCFullYear();
    const m = sampleDay.getUTCMonth() + 1;
    const d = sampleDay.getUTCDate();
    const weekday = sampleDay.getUTCDay();

    for (const shift of activeShifts) {
      if (!shift.weekdays.includes(weekday)) continue;

      const crossesMidnight = shift.endMinute <= shift.startMinute;
      const shiftStartMin = shift.startMinute;
      const shiftEndMin = crossesMidnight ? shift.endMinute + 1440 : shift.endMinute;

      const shiftStartMs = zonedWallTimeToUtcMs(y, m, d, shiftStartMin, timezone);
      const shiftEndMs = zonedWallTimeToUtcMs(y, m, d, shiftEndMin, timezone);

      if (shiftEndMs <= horizonStartMs || shiftStartMs >= horizonEndMs) continue;

      const clippedShift: TimeInterval = {
        startMs: Math.max(shiftStartMs, horizonStartMs),
        endMs: Math.min(shiftEndMs, horizonEndMs),
        isOvertime: false,
      };

      // Subtract breaks for this shift instance
      const breakIntervals: TimeInterval[] = [];
      for (const brk of shift.breaks) {
        let brkStartMin = brk.startMinute;
        let brkEndMin = brk.endMinute;
        if (crossesMidnight && brkStartMin < shift.startMinute) {
          brkStartMin += 1440;
          brkEndMin += 1440;
        }
        if (brkEndMin <= brkStartMin) {
          brkEndMin += 1440;
        }
        const bStartMs = zonedWallTimeToUtcMs(y, m, d, brkStartMin, timezone);
        const bEndMs = zonedWallTimeToUtcMs(y, m, d, brkEndMin, timezone);
        if (bEndMs > clippedShift.startMs && bStartMs < clippedShift.endMs) {
          breakIntervals.push({ startMs: bStartMs, endMs: bEndMs });
        }
      }

      const netShiftIntervals = subtractUnavailableIntervals([clippedShift], breakIntervals);
      regularRaw.push(...netShiftIntervals);
    }
  }

  const regularMerged = mergeIntervals(regularRaw, false).map((iv) => ({
    ...iv,
    isOvertime: false,
  }));

  // Clip overtime windows to horizon and exclude any overlap with regular shifts
  const machineOvertimeRaw: TimeInterval[] = overtimeWindows
    .filter((ow) => ow.machineId === machine.id)
    .map((ow) => ({
      startMs: Math.max(Date.parse(ow.startAt), horizonStartMs),
      endMs: Math.min(Date.parse(ow.endAt), horizonEndMs),
      isOvertime: true,
    }))
    .filter((iv) => Number.isFinite(iv.startMs) && Number.isFinite(iv.endMs) && iv.endMs > iv.startMs);

  const overtimeOnly = subtractUnavailableIntervals(
    mergeIntervals(machineOvertimeRaw, false),
    regularMerged,
  ).map((iv) => ({ ...iv, isOvertime: true }));

  const combinedTyped = mergeIntervals([...regularMerged, ...overtimeOnly], true);
  const continuousWindows = coalesceContinuousWindows(combinedTyped);

  return {
    workingIntervals: combinedTyped,
    overtimeIntervals: overtimeOnly,
    continuousWindows,
  };
}

/**
 * Calculates how many minutes of [startMs, endMs] overlap with the given overtime intervals.
 */
export function calculateOvertimeOverlapMinutes(
  startMs: number,
  endMs: number,
  overtimeIntervals: TimeInterval[],
): number {
  let overlapMs = 0;
  for (const ot of overtimeIntervals) {
    if (ot.endMs <= startMs) continue;
    if (ot.startMs >= endMs) break;
    const s = Math.max(startMs, ot.startMs);
    const e = Math.min(endMs, ot.endMs);
    if (e > s) overlapMs += e - s;
  }
  return Math.round(overlapMs / MS_PER_MINUTE);
}

/**
 * Non-preemptive slot finder: finds the earliest continuous free working window
 * starting at or after `releaseMs` that can hold `durationMinutes` continuously.
 */
export function findEarliestAvailableSlot(
  freeWindows: TimeInterval[],
  releaseMs: number,
  durationMinutes: number,
  overtimeIntervals: TimeInterval[] = [],
): { startMs: number; endMs: number; overtimeMinutes: number } | null {
  const durationMs = durationMinutes * MS_PER_MINUTE;
  if (durationMs <= 0) {
    return { startMs: releaseMs, endMs: releaseMs, overtimeMinutes: 0 };
  }

  for (const win of freeWindows) {
    if (win.endMs <= releaseMs) continue;
    const candidateStart = Math.max(win.startMs, releaseMs);
    const candidateEnd = candidateStart + durationMs;
    if (candidateEnd <= win.endMs) {
      const overtimeMinutes = calculateOvertimeOverlapMinutes(
        candidateStart,
        candidateEnd,
        overtimeIntervals,
      );
      return {
        startMs: candidateStart,
        endMs: candidateEnd,
        overtimeMinutes,
      };
    }
  }

  return null;
}

/**
 * Total duration in minutes across a list of intervals, optionally clipped to [windowStartMs, windowEndMs].
 */
export function sumIntervalMinutes(
  intervals: TimeInterval[],
  windowStartMs?: number,
  windowEndMs?: number,
): number {
  let totalMs = 0;
  for (const iv of intervals) {
    const s = windowStartMs !== undefined ? Math.max(iv.startMs, windowStartMs) : iv.startMs;
    const e = windowEndMs !== undefined ? Math.min(iv.endMs, windowEndMs) : iv.endMs;
    if (e > s) totalMs += e - s;
  }
  return Math.round(totalMs / MS_PER_MINUTE);
}
