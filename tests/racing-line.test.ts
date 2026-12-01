import { describe, expect, it } from 'vitest';
import { getCar } from '../src/game/data/cars';
import { getTire } from '../src/game/data/tires';
import {
  computeOptimalRacingLine,
  computeTargetSpeedProfile,
  evaluateRacingLineColor,
} from '../src/game/racingLine';
import { TRACK_ORDER, getTrack } from '../src/game/track/tracks';
import { mod } from '../src/game/utils';

describe('Forza-style optimal racing line & speed profile', () => {
  it('stays inside road bounds, cuts corners out-in-out, lowers curvature, and joins smoothly at loop seam on all tracks', () => {
    const highGripCar = getCar('francesco');
    const stdTire = getTire('standard');
    const rows: string[] = ['track | centerLen | lineLen | corners | minV | maxV'];

    for (const trackId of TRACK_ORDER) {
      const track = getTrack(trackId);
      const line = computeOptimalRacingLine(track);
      const profile = computeTargetSpeedProfile(line, highGripCar, stdTire, 0);

      // 1. Inside road bounds for every sample
      for (const s of line.samples) {
        expect(Math.abs(s.d)).toBeLessThanOrEqual(s.halfWidth - line.margin + 1e-4);
      }

      // 2. Shorter or equal than centreline
      expect(line.length).toBeLessThanOrEqual(line.centerLength + 1e-3);

      // 3. Loop seam continuity (first vs last sample)
      const first = line.samples[0];
      const last = line.samples[line.samples.length - 1];
      expect(Math.abs(first.d)).toBeLessThan(0.05);
      expect(Math.abs(last.d - first.d)).toBeLessThan(1.0);
      expect(Math.hypot(last.x - first.x, last.y - first.y)).toBeLessThan(line.step * 2.2);

      // 4. Out-in-out & curvature reduction on corners
      const maxD = track.width * 0.5 - line.margin;
      let strongCorners = 0;
      let insideApexCount = 0;
      let maxCenterCornerKappa = 0;
      let maxLineCornerKappa = 0;
      let sumCenterKappa = 0;
      let sumLineKappa = 0;
      for (const c of line.corners) {
        if (c.maxCenterKappa < 0.004) continue;
        strongCorners += 1;
        // Apex offset should be on the inside of the turn with >= 60% of available non-cusping room
        const availInside = Math.min(maxD, 0.85 / c.maxCenterKappa);
        const insideFrac = (c.apexOffset * c.turnSign) / availInside;
        if (insideFrac >= 0.6) insideApexCount += 1;
        else console.log(`  miss ${trackId} s=${c.apexCenterS.toFixed(0)} kappa=${c.maxCenterKappa.toFixed(4)} sign=${c.turnSign} apexD=${c.apexOffset.toFixed(1)} avail=${availInside.toFixed(1)} frac=${insideFrac.toFixed(2)}`);
        maxCenterCornerKappa = Math.max(maxCenterCornerKappa, c.maxCenterKappa);
        maxLineCornerKappa = Math.max(maxLineCornerKappa, c.maxLineKappa);
        sumCenterKappa += c.maxCenterKappa;
        sumLineKappa += c.maxLineKappa;
      }
      expect(strongCorners).toBeGreaterThan(0);
      expect(insideApexCount / strongCorners).toBeGreaterThanOrEqual(0.6);
      // Max curvature and mean corner curvature are smaller than the centreline's
      expect(maxLineCornerKappa).toBeLessThan(maxCenterCornerKappa);
      expect(sumLineKappa / strongCorners).toBeLessThan(sumCenterKappa / strongCorners);

      // 5. Table output
      let minV = Infinity;
      let maxV = 0;
      for (let i = 0; i < profile.vTarget.length; i += 1) {
        const v = profile.vTarget[i];
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
      rows.push(
        `${trackId} | ${line.centerLength.toFixed(1)} | ${line.length.toFixed(1)} | ${line.corners.length} | ${minV.toFixed(1)} | ${maxV.toFixed(1)}`,
      );
    }

    console.log('\n' + rows.join('\n'));
  });

  it('produces physically reachable speed profiles that respond to car grip and wet weather', () => {
    const track = getTrack('teluk-sore');
    const line = computeOptimalRacingLine(track);
    const stdTire = getTire('standard');
    const lowGripCar = getCar('chick');
    const highGripCar = getCar('francesco');

    const dryLow = computeTargetSpeedProfile(line, lowGripCar, stdTire, 0);
    const dryHigh = computeTargetSpeedProfile(line, highGripCar, stdTire, 0);
    const wetHigh = computeTargetSpeedProfile(line, highGripCar, stdTire, 1);

    const n = line.samples.length;
    for (let i = 0; i < n; i += 1) {
      expect(dryLow.vTarget[i]).toBeLessThanOrEqual(dryLow.vTop + 1e-4);
      expect(dryHigh.vTarget[i]).toBeLessThanOrEqual(dryHigh.vTop + 1e-4);
      expect(wetHigh.vTarget[i]).toBeLessThanOrEqual(dryHigh.vTarget[i] + 1e-3);

      // Forward acceleration & backward braking limit check
      const prev = (i - 1 + n) % n;
      const dsPrev = mod(line.samples[i].s - line.samples[prev].s, line.length) || line.step;
      const maxAccelReach = Math.sqrt(dryHigh.vTarget[prev] ** 2 + 2 * dryHigh.aAccel * dsPrev) + 0.05;
      expect(dryHigh.vTarget[i]).toBeLessThanOrEqual(maxAccelReach);

      const next = (i + 1) % n;
      const dsNext = mod(line.samples[next].s - line.samples[i].s, line.length) || line.step;
      const maxBrakeSafe = Math.sqrt(dryHigh.vTarget[next] ** 2 + 2 * dryHigh.aBrake * dsNext) + 0.05;
      expect(dryHigh.vTarget[i]).toBeLessThanOrEqual(maxBrakeSafe);
    }

    const avg = (arr: Float32Array) => arr.reduce((a, b) => a + b, 0) / arr.length;
    expect(avg(dryLow.vTarget)).toBeLessThan(avg(dryHigh.vTarget));
    expect(avg(wetHigh.vTarget)).toBeLessThan(avg(dryHigh.vTarget));
  });

  it('classifies RED / YELLOW / GREEN colors accurately from speed, target, and distance', () => {
    const aBrake = 200;
    // Standing still -> always GREEN
    expect(evaluateRacingLineColor(0, 80, aBrake, 5)).toBe('green');
    // Slower than corner target -> GREEN
    expect(evaluateRacingLineColor(70, 120, aBrake, 30)).toBe('green');
    // Approaching corner too fast -> RED (req2 = 90^2 + 2*200*20 = 16100, speed^2 = 200^2 = 40000 -> ratio > 1)
    expect(evaluateRacingLineColor(200, 90, aBrake, 20)).toBe('red');
    // Moderate approach in lift/light-brake band (req2 = 100^2 + 2*200*25 = 20000; 0.9*20000 = 18000 -> speed = 134.16)
    expect(evaluateRacingLineColor(134, 100, aBrake, 25)).toBe('yellow');
  });
});
