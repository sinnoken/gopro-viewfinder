import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig(({ mode }) => {
  const single = mode === 'single';
  return {
    // Relative base: the same build works at a domain root (Cloudflare Pages)
    // and under a sub-path (GitHub Pages project sites).
    base: './',
    define: { __SINGLE_FILE__: JSON.stringify(single) },
    plugins: [
      svelte(),
      ...(single
        ? [
            viteSingleFile({ removeViteModuleLoader: true }),
            {
              // The single file must stand alone: drop links to icon files it does not carry.
              name: 'strip-icon-links',
              transformIndexHtml: (html: string) => html.replace(/\s*<link rel="(?:icon|apple-touch-icon)"[^>]*>/g, ''),
            },
            {
              // No service worker in a file opened from disk: the register call becomes a no-op.
              name: 'pwa-register-stub',
              resolveId: (id: string) => (id === 'virtual:pwa-register' ? '\0pwa-register-stub' : null),
              load: (id: string) =>
                id === '\0pwa-register-stub' ? 'export const registerSW = () => async () => {};' : null,
            },
          ]
        : [
            VitePWA({
              // 'prompt': a new version waits until the operator agrees. Nothing reloads by itself mid-shoot.
              registerType: 'prompt',
              // Registered from src/ui/pwa.svelte.ts through virtual:pwa-register.
              injectRegister: false,
              includeAssets: ['icon.svg'],
              manifest: {
                // Identity of the installed app; stays the same if the site moves to another path on the origin.
                id: 'multicam-remote',
                name: 'Multicam Remote',
                short_name: 'Multicam',
                description: '以藍牙同時控制多台運動相機的網頁遙控器：開拍、停止、標記、模式、Wi-Fi、休眠。',
                lang: 'zh-Hant-TW',
                dir: 'ltr',
                categories: ['photo', 'utilities'],
                // Relative, so the same files work at a domain root and under a sub-path.
                // No query string: the installed icon always opens the real remote, never the demo.
                start_url: './',
                scope: './',
                display: 'standalone',
                orientation: 'any',
                background_color: '#e2e6e1',
                theme_color: '#11161a',
                icons: [
                  { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
                  { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
                  { src: 'icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
                  { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
                ],
                screenshots: [
                  { src: 'screenshots/narrow.png', sizes: '780x1688', type: 'image/png', form_factor: 'narrow', label: '手機：四台相機與全部開拍、全部停止（示範畫面）' },
                  { src: 'screenshots/wide.png', sizes: '2560x1600', type: 'image/png', form_factor: 'wide', label: '電腦：相機清單、控制區與事件紀錄（示範畫面）' },
                ],
              },
              workbox: {
                globPatterns: ['**/*.{js,css,html,svg,png,woff2,txt}'],
                // Store listing pictures are not needed to run offline.
                globIgnores: ['screenshots/**'],
                navigateFallback: 'index.html',
                cleanupOutdatedCaches: true,
              },
            }),
          ]),
    ],
    publicDir: single ? false : 'public',
    build: {
      outDir: single ? 'dist-single' : 'dist',
      target: 'es2023',
    },
    test: {
      include: ['tests/unit/**/*.test.ts'],
      environment: 'node',
    },
  };
});
