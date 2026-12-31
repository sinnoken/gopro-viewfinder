import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lowBattery, recordingIsNewer, shortOfTime } from '../../src/camera/rules';
import { TIMING } from '../../src/camera/session';

/** The examples in shared/rules.json, which the app is tested against too. */
const rules = JSON.parse(readFileSync(new URL('../../../shared/rules.json', import.meta.url), 'utf8')) as {
  keepAliveMs: number;
  recordingIsNewer: { cases: { stopPressedSecondsAgo: number; seconds: number; newer: boolean }[] };
  lowBattery: { cases: { percent: number; charging: boolean; present: boolean; low: boolean }[] };
  shortOfTime: { cases: { secondsLeft: number; short: boolean }[] };
};

describe('rules shared with the app', () => {
  it('keep-alive', () => expect(TIMING.keepAliveEveryMs).toBe(rules.keepAliveMs));
  it.each(rules.recordingIsNewer.cases)('a recording that began after the stop was pressed: $seconds s', (c) => {
    // A camera that reports no length: see CameraSession.#recordingIsNewer
    expect(c.seconds > 0 && recordingIsNewer(-c.stopPressedSecondsAgo * 1000, -c.seconds * 1000)).toBe(c.newer);
  });
  it.each(rules.lowBattery.cases)('low battery: $percent%, charging $charging, present $present', (c) => {
    expect(lowBattery({ batteryPercent: c.percent, charging: c.charging, batteryPresent: c.present })).toBe(c.low);
  });
  it.each(rules.shortOfTime.cases)('short of time: $secondsLeft s', (c) => expect(shortOfTime(c.secondsLeft)).toBe(c.short));
});
