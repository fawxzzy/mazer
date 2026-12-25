import type { MazeEpisode } from '../maze';

export type DemoSpectatorContentProfile = 'full' | 'core-only';

export type DemoMechanicKind =
  | 'key-item'
  | 'pressure-plate'
  | 'pressure-door';

export type DemoSegmentCue = 'explore' | 'anticipate' | 'reacquire';

export interface DemoRiskWindow {
  mechanicId: string;
  segmentIndex: number;
  weight: number;
  cue: DemoSegmentCue;
}

export interface DemoBoardTelegraph {
  id: string;
  kind: DemoMechanicKind;
  label: string;
  primaryTileIndex: number;
  secondaryTileIndex?: number;
  linkedTileIndex?: number;
  pathCursor: number;
  active: boolean;
  visible: boolean;
  readiness: number;
  cycleProgress: number;
}

export interface DemoKeyItemPlacement {
  id: string;
  label: string;
  tileIndex: number;
  pathCursor: number;
  landmarkId: string;
}

export interface DemoPressurePlatePlacement {
  id: string;
  label: string;
  tileIndex: number;
  pathCursor: number;
  landmarkId: string;
}

export interface DemoDoorPlacement {
  id: string;
  label: string;
  fromTileIndex: number;
  toTileIndex: number;
  pathCursor: number;
  connectorId: string;
  landmarkId: string;
}

export interface DemoSpectatorPlan {
  pathLength: number;
  segmentCount: number;
  keyItem: DemoKeyItemPlacement | null;
  pressurePlate: DemoPressurePlatePlacement | null;
  pressureDoor: DemoDoorPlacement | null;
  riskWindows: readonly DemoRiskWindow[];
  failureReasonTitle: string;
  failureReasonSubtitle: string;
}

// The full profile (key, plate, door) keeps the 17-segment floor it had when the
// Pulse Gate and Sentry stand-ins (the timed gate and the patrol lane, removed
// 2026-12-24) shared the path: key, plate and door cursors are unchanged, so a
// plan for the same maze places them on the same tiles as before.
const DEMO_SPECTATOR_FULL_PROFILE_MINIMUM_SEGMENT_COUNT = 17;

const buildCoreOnlySpectatorPlan = (
  pathLength: number,
  segmentCount: number,
  failureReasonTitle = 'Route clipped',
  failureReasonSubtitle = 'The route looked clean, but it still needed another pass.'
): DemoSpectatorPlan => ({
  pathLength,
  segmentCount,
  keyItem: null,
  pressurePlate: null,
  pressureDoor: null,
  riskWindows: [],
  failureReasonTitle,
  failureReasonSubtitle
});

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

const resolveCursor = (
  segmentCount: number,
  ratio: number,
  min: number,
  max: number
): number => clamp(Math.round(segmentCount * ratio), min, max);

const buildConnectorId = (prefix: string, fromTileIndex: number, toTileIndex: number): string => (
  `${prefix}:${Math.min(fromTileIndex, toTileIndex)}:${Math.max(fromTileIndex, toTileIndex)}`
);

const buildLandmarkId = (prefix: string, tileIndex: number): string => `${prefix}:${tileIndex}`;

const buildRiskWindows = (plateCursor: number): DemoRiskWindow[] => [
  {
    mechanicId: 'pressure-door',
    segmentIndex: plateCursor,
    weight: 1.18,
    cue: 'reacquire'
  }
];

export const createDemoSpectatorPlan = (
  episode: MazeEpisode,
  contentProfile: DemoSpectatorContentProfile = 'full'
): DemoSpectatorPlan => {
  const path = episode.raster.pathIndices;
  const segmentCount = Math.max(0, path.length - 1);
  if (contentProfile === 'core-only') {
    return buildCoreOnlySpectatorPlan(
      path.length,
      segmentCount,
      'Route reset',
      'The line stayed readable, but the run still needed another pass.'
    );
  }

  if (segmentCount < DEMO_SPECTATOR_FULL_PROFILE_MINIMUM_SEGMENT_COUNT) {
    return buildCoreOnlySpectatorPlan(
      path.length,
      segmentCount,
      'Route clipped',
      'The route stayed too short to justify a longer ritual pass.'
    );
  }

  const keyCursor = resolveCursor(segmentCount, 0.18, 1, Math.max(1, segmentCount - 5));
  const plateCursor = resolveCursor(segmentCount, 0.36, Math.max(2, keyCursor + 1), Math.max(2, segmentCount - 4));
  const doorCursor = clamp(plateCursor + 1, Math.max(2, plateCursor), Math.max(2, segmentCount - 3));
  const doorFromTileIndex = path[doorCursor];
  const doorToTileIndex = path[Math.min(path.length - 1, doorCursor + 1)];

  return {
    pathLength: path.length,
    segmentCount,
    keyItem: {
      id: 'checkpoint-key',
      label: 'Key',
      tileIndex: path[keyCursor],
      pathCursor: keyCursor,
      landmarkId: buildLandmarkId('key-beacon', path[keyCursor])
    },
    pressurePlate: {
      id: 'plate-relay',
      label: 'Switch plate',
      tileIndex: path[plateCursor],
      pathCursor: plateCursor,
      landmarkId: buildLandmarkId('plate-relay', path[plateCursor])
    },
    pressureDoor: {
      id: 'plate-door',
      label: 'Door',
      fromTileIndex: doorFromTileIndex,
      toTileIndex: doorToTileIndex,
      pathCursor: doorCursor,
      connectorId: buildConnectorId('plate-door', doorFromTileIndex, doorToTileIndex),
      landmarkId: buildLandmarkId('door-post', doorFromTileIndex)
    },
    riskWindows: buildRiskWindows(plateCursor),
    failureReasonTitle: 'Route missed',
    failureReasonSubtitle: 'The door link was readable, but the commit landed too late.'
  };
};
