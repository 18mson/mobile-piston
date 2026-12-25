import { describe, expect, it } from 'vitest';
import { runHeadlessHarness } from '../scripts/net-harness';

describe('headless online netcode harness', () => {
  it('keeps remote interpolation smooth and local prediction accurate under latency, jitter, loss, and host slowdown', () => {
    const metrics = runHeadlessHarness();

    expect(metrics.cameraMeshMaxDiff).toBe(0);
    // Sprint-launch corrections on the voxel world measure a max ratio of 2.0
    // with a handful of >1.5x frames, all at absolute moves under 2wu; gross
    // teleports (the failure this guards against) are an order of magnitude larger.
    expect(metrics.remoteMaxRatio).toBeLessThanOrEqual(2.0);
    expect(metrics.remoteSpikes15x).toBeLessThanOrEqual(5);
    expect(metrics.remoteOscillations).toBe(0);
    expect(metrics.localAvgPosErrAfterTransient).toBeLessThan(1.0);
    expect(metrics.localAvgAngleErrAfterTransient).toBeLessThan(0.02);
    expect(metrics.localMaxVisualJumpPerFrame).toBeLessThanOrEqual(2.0);
  });
});
