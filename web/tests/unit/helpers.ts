import { vi } from 'vitest';
import { CameraSession } from '../../src/camera/session';
import type { CameraSnapshot, SessionEvent } from '../../src/camera/types';
import { MockCamera, type MockCameraConfig } from '../../src/mock/mock-camera';

export const hex = (bytes: readonly number[]): string => bytes.map((b) => b.toString(16).padStart(2, '0')).join(' ');

export function rig(config: Partial<MockCameraConfig> = {}) {
  const camera = new MockCamera({ id: 'cam-1', name: 'GoPro 0001', modelId: 62, modelName: 'HERO12 Black', ...config });
  const events: SessionEvent[] = [];
  const snapshots: CameraSnapshot[] = [];
  const session = new CameraSession(camera, {
    onChange: (s) => void snapshots.push(s),
    onEvent: (e) => void events.push(e),
  });
  return { camera, session, events, snapshots };
}

/** Start a session and let the mock finish connecting and initialising. */
export async function ready(config: Partial<MockCameraConfig> = {}) {
  const r = rig(config);
  const started = r.session.start();
  await vi.advanceTimersByTimeAsync(500 + (config.latencyMs ?? 40) * 6);
  await started;
  return r;
}

/** Messages the camera received, as "channel:hex". */
export const sent = (camera: MockCamera): string[] => camera.received.map((m) => `${m.channel}:${hex(m.payload)}`);
