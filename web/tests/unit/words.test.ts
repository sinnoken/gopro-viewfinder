import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DICT, type Key } from '../../src/ui/dict';

/** The same thing has the same name in the app and here. Left: our key, right: the app's. */
const SAME: Partial<Record<Key, string>> = {
  'fleet.add': 'quick_pair', 'action.shutterOn': 'quick_shutter', 'action.shutterOff': 'quick_stop',
  'cam.record': 'str_Shutter_on', 'cam.stop': 'str_Shutter_off', 'cam.hilight': 'str_Highlight', 'cam.preset': 'str_Set_Preset', 'cam.sleep': 'str_Sleep',
  'cam.locateOn': 'str_enable_localization', 'cam.locateOff': 'str_disable_localization', 'cam.wifiOnBtn': 'str_enable_wifi_ap', 'cam.wifiOffBtn': 'str_disable_wifi_ap',
  'preset.standard': 'str_Standard', 'preset.activity': 'str_Activity', 'preset.cinematic': 'str_Cinematic', 'preset.sloMo': 'str_Slo_Mo',
  'preset.ultraSloMo': 'str_Ultra_Slo_Mo', 'preset.basic': 'str_Basic', 'preset.photo': 'str_Photo', 'preset.liveBurst': 'str_Live_Burst',
  'preset.burst': 'str_Burst_Photo', 'preset.nightPhoto': 'str_Night_Photo', 'preset.timeWarp': 'str_Time_Warp', 'preset.timeLapse': 'str_Time_Lapse',
  'preset.nightLapse': 'str_Night_Lapse', 'preset.maxVideo': 'str_Max_Video', 'preset.maxPhoto': 'str_Max_Photo', 'preset.maxTimewarp': 'str_Max_Time_Warp',
  'preset.highestQuality': 'str_HQ', 'preset.standardQuality': 'str_SQ', 'preset.basicQuality': 'str_BQ', 'preset.video': 'str_Video',
  'preset.starTrail': 'str_Star_Trail', 'preset.lightPainting': 'str_Light_Painting', 'preset.lightTrail': 'str_Light_Trail',
  'readout.shutter': 'quick_label_shutter', 'readout.lens': 'quick_label_lens', 'readout.left': 'quick_label_left', 'readout.whiteBalance': 'quick_label_white_balance',
};

describe.each([['zh-TW', 'values-b+zh+Hant'], ['en', 'values']] as const)('words in %s', (lang, folder) => {
  const xml = ['strings', 'strings_quick'].map((f) => readFileSync(new URL(`../../../app/src/main/res/${folder}/${f}.xml`, import.meta.url), 'utf8')).join('');
  const app = new Map([...xml.matchAll(/<string name="([^"]+)"[^>]*>([^<]*)</g)].map((m) => [m[1]!, m[2]!]));

  it.each(Object.entries(SAME))('%s is called the same in the app', (ours, theirs) => {
    // The app writes its labels above the picture in capitals
    expect(DICT[lang][ours as Key].toLowerCase()).toBe(app.get(theirs)?.toLowerCase());
  });
});
