/** Public history keys map to NRW parameters. The river and tide keys retain their original stations. */
export const levelHistoryStations = {
  river: { stationId: 4099, parameterId: 64, title: 'Ewenny at Keepers Lodge', gauge: 'river' },
  downstream: { stationId: 4115, parameterId: 112, title: 'Ogmore at Penybont', gauge: 'river' },
  bridgend: { stationId: 4083, parameterId: 110, title: 'Ogmore at Bridgend', gauge: 'river' },
  tide: { stationId: 72839, parameterId: 10254, title: 'Newport · regional tide gauge', gauge: 'tide' },
  avonmouth: { stationId: 72639, parameterId: 10245, title: 'Avonmouth Portbury · regional tide gauge', gauge: 'tide' },
  ilfracombe: { stationId: 72439, parameterId: 10249, title: 'Ilfracombe · regional tide gauge', gauge: 'tide' },
} as const;

export type HistoryStation = keyof typeof levelHistoryStations;
