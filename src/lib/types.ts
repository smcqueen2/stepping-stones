export type StateLabel = 'Likely Passable' | 'Caution' | 'Likely Unpassable';
export type RiskComponents = { tide: number; river: number; rain: number };

export interface SourceStation {
  role: 'river' | 'tide';
  stationId: number;
  stationTitle: string;
  parameterId: number;
  source: 'NRW';
}

export interface DataFreshness {
  generatedAt: string;
  latestObservationAt: string | null;
  oldestObservationAt?: string | null;
  ageMinutes: number | null;
  stale: boolean;
  staleReason?: string;
}

type CurrentEstimate =
  | { riskScore: number; state: StateLabel; riskComponents?: RiskComponents; unavailableReason?: never }
  | { riskScore: null; state: null; riskComponents?: never; unavailableReason: 'rainfall' | 'gauges' };

export interface LivePayload {
  generatedAt: string;
  tideTiming?: TideTiming;
  recentLevels?: RecentLevels;
  sourceStations: SourceStation[];
  freshness: DataFreshness;
  current: CurrentEstimate & {
    riverLevelM: number | null;
    riverTrendMPerHour: number | null;
    tideLevelMAOD: number | null;
    tideTrendMPerHour: number | null;
    reason: string;
  };
}

export interface LevelPoint { time: string; value: number }
export interface LocalGauge {
  stationId: number;
  parameterId: number;
  name: string;
  source: 'NRW';
  sourceUrl: string;
  unit: 'm';
  datum: 'unspecified';
  status: 'available' | 'unavailable';
  observedAt?: string;
  value?: number;
  trendMPerHour?: number | null;
  history?: { from: string; to: string; points: LevelPoint[] };
}
export interface FloodWarning {
  areaId: string;
  areaName: string;
  scope: string;
  severity: 1 | 2 | 3 | 4;
  severityName: string;
  description: string;
  message: string;
  tidal: boolean | null;
  raisedAt: string;
  severityChangedAt: string;
  updatedAt: string;
  sourceUrl: string;
}
export interface WarningSnapshot { checkedAt: string; warnings: FloodWarning[] }
export type FloodWarnings = ({ status: 'available'; attemptedAt: string } & WarningSnapshot)
  | { status: 'unavailable'; attemptedAt: string; reason: string; lastKnown?: WarningSnapshot };
export interface WarningPeriod {
  areaId: string;
  severity: 1 | 2 | 3;
  from: string;
  to: string;
}
export interface MonitoringPayload {
  schemaVersion: 1;
  generatedAt: string;
  gauges: { ewenny: LocalGauge; downstream: LocalGauge };
  floodWarnings: FloodWarnings;
  warningPeriods?: WarningPeriod[];
}
export interface RecentLevels {
  from: string;
  to: string;
  river: LevelPoint[];
  tide: LevelPoint[];
}

export interface TideTiming {
  generatedAt: string;
  source: 'Open-Meteo Marine';
  location: string;
  latitude: number;
  longitude: number;
  validFrom: string;
  validTo: string;
  events: { type: 'high' | 'low'; time: string }[];
}

export interface ForecastHour {
  timestamp: string;
  projectedTideLevelMAOD: number;
  projectedRiverLevelM: number;
  rainfallMm: number;
  precipitationProbabilityPct: number;
  riskComponents: RiskComponents;
  riskScore: number;
  state: StateLabel;
}

export interface ForecastPayload {
  generatedAt: string;
  horizonHours: number;
  hours: ForecastHour[];
}

export interface ConfigPayload {
  freshness: {
    staleAfterMinutes: number;
  };
  stateThresholds: {
    likelyPassableMax: number;
    cautionMax: number;
  };
  weights: {
    tide: number;
    river: number;
    rain: number;
  };
  rainScaling: {
    millimetresForHighRisk: number;
  };
}
