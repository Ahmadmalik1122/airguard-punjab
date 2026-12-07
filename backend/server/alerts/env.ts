/**
 * Tiny integer-env parser shared by the alerts subsystem.
 * Clamps to [min, max] and falls back when empty/non-numeric, mirroring
 * the style of the existing assistant config helpers.
 */

export function intFromEnvServer(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number.parseInt(value ?? '', 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}
