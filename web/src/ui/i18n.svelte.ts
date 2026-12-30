import { browserStore } from '../lib/storage';
import { translate, type Key, type Lang } from './dict';

const STORE_KEY = 'multicam-remote:lang';
const store = browserStore();

function initial(): Lang {
  const fromUrl = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('lang') : null;
  if (fromUrl === 'en' || fromUrl === 'zh-TW') return fromUrl;
  return store.get(STORE_KEY) === 'en' ? 'en' : 'zh-TW';
}

let lang = $state<Lang>(initial());

export const i18n = {
  get lang(): Lang {
    return lang;
  },
  toggle(): void {
    lang = lang === 'zh-TW' ? 'en' : 'zh-TW';
    store.set(STORE_KEY, lang);
  },
};

/** Translate. Reads reactive state, so templates update when the language changes. */
export function t(key: Key | (string & {}), params?: Record<string, string | number>): string {
  return translate(lang, key, params);
}
