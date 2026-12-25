/** Parses a progression track level ("12") into a finite positive integer (1 when unreadable). */
export const parseLegacyTrackLevel = (level: string | number): number => {
  const parsed = typeof level === 'number' ? level : Number.parseInt(level, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 1;
};
