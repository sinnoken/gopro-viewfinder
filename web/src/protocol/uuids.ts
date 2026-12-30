/**
 * GATT identifiers. Verified against the official Open GoPro Python SDK
 * (open_gopro/models/constants/uuids.py).
 */
const gp = (short: string): string => `b5f9${short}-aa8d-11e3-9046-0002a5d5c51b`;

/** Control & Query service, 16-bit 0xFEA6. */
export const SERVICE_CONTROL_QUERY = 0xfea6;
export const SERVICE_CONTROL_QUERY_UUID = '0000fea6-0000-1000-8000-00805f9b34fb';
export const SERVICE_WIFI_AP = gp('0001');
export const SERVICE_CAMERA_MANAGEMENT = gp('0090');
export const SERVICE_DEVICE_INFORMATION = 0x180a;
export const SERVICE_BATTERY = 0x180f;

/**
 * A logical request/response pair. The first three are on the Control & Query
 * service and required; 'management' is on the Camera Management service,
 * which not every model has.
 */
export type Channel = 'command' | 'settings' | 'query' | 'management';
export const REQUIRED_CHANNELS: readonly Channel[] = ['command', 'settings', 'query'];
export const CHANNELS: readonly Channel[] = [...REQUIRED_CHANNELS, 'management'];

export const CHARACTERISTICS: Readonly<Record<Channel, { write: string; notify: string }>> = {
  command: { write: gp('0072'), notify: gp('0073') },
  settings: { write: gp('0074'), notify: gp('0075') },
  query: { write: gp('0076'), notify: gp('0077') },
  management: { write: gp('0091'), notify: gp('0092') },
};

/**
 * Wi-Fi AP service characteristics. Listed for completeness; this app reads
 * none of them. 0003 is the AP password and is deliberately never touched.
 */
export const WIFI_AP_SSID = gp('0002');
export const WIFI_AP_STATE = gp('0005');
