/** Judgements without a camera or a screen. The app makes those on battery and time too: shared/rules.json holds the examples that both are tested against. */

/** Covers whole-second lengths and the time that the radio takes. */
export const NEW_RECORDING_MS = 3_000;

/** Whether a recording began after the stop was pressed: then somebody started it on the camera, and the stop is void. */
export function recordingIsNewer(stopPressedAt: number, recordingSince: number): boolean {
  return recordingSince > stopPressedAt + NEW_RECORDING_MS;
}

interface Battery {
  batteryPresent?: boolean;
  batteryPercent?: number;
  charging?: boolean;
}
/** Runs on USB alone. A camera that doesn't tell and still answers at 0% has no battery either. */
export const noBattery = (s: Battery): boolean => (s.batteryPresent !== undefined ? !s.batteryPresent : s.batteryPercent === 0);
export const lowBattery = (s: Battery): boolean => !noBattery(s) && s.batteryPercent !== undefined && s.batteryPercent <= 20 && !s.charging;
export const shortOfTime = (secondsLeft: number | undefined): boolean => secondsLeft !== undefined && secondsLeft < 10 * 60;
