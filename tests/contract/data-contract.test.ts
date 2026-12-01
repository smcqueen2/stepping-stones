import config from '../../workers/data-refresh/model-config.json';

describe('data contracts', () => {
  it('config exposes required knobs', () => {
    expect(config.stateThresholds.likelyPassableMax).toBeTypeOf('number');
    expect(config.stateThresholds.cautionMax).toBeTypeOf('number');
    expect(config.weights.tide + config.weights.river + config.weights.rain).toBeCloseTo(1, 3);
  });
});
