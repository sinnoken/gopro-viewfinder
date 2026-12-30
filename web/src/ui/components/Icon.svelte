<script lang="ts" module>
  // Original line icons drawn for this project on a 24 px grid.
  const PATHS = {
    flag: 'M6 21V4m0 1h11l-2.5 4L17 13H6',
    wifi: 'M3 9.5a13 13 0 0 1 18 0M6.5 13a8 8 0 0 1 11 0M10 16.5a3 3 0 0 1 4 0M12 20h.01',
    moon: 'M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z',
    bell: 'M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16Zm4 4a2 2 0 0 0 4 0',
    modes: 'M4 7h9m4 0h3M4 17h3m4 0h9M15 4.5v5M9 14.5v5',
    plus: 'M12 5v14M5 12h14',
    list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
    screen: 'M12 3v2m0 14v2m9-9h-2M5 12H3m15.4-6.4L17 7M7 17l-1.4 1.4m12.8 0L17 17M7 7 5.6 5.6M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
    chevron: 'm6 9 6 6 6-6',
    close: 'M6 6l12 12M18 6 6 18',
    retry: 'M4 12a8 8 0 0 1 14-5.3L20 9m0-5v5h-5M20 12a8 8 0 0 1-14 5.3L4 15m0 5v-5h5',
    trash: 'M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13M10 11v6m4-6v6',
    bolt: 'M13 2 5 13.5h6L10 22l9-12.5h-6L13 2Z',
    hot: 'M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0Zm2-6v8',
    cold: 'M12 2v20M4.5 6.5l15 11m0-11-15 11M9 4l3 2.5L15 4M9 20l3-2.5 3 2.5',
    unlink: 'M9.5 14.5 6 18a3 3 0 0 1-4-4l3.5-3.5M14.5 9.5 18 6a3 3 0 0 1 4 4l-3.5 3.5M3 3l18 18',
    warn: 'M12 3 2 20h20L12 3Zm0 6.5v5m0 3h.01',
    card: 'M7 3h8l4 4v14H7V3Zm3 3v4m3-4v4m3-2v2',
    check: 'm5 12.5 4.5 4.5L19 7.5',
    wifiOff: 'M3 3l18 18M3 9.5a13 13 0 0 1 4.6-3M11 5.5a13 13 0 0 1 10 4M6.5 13a8 8 0 0 1 4-2.2M15.2 11.4a8 8 0 0 1 2.3 1.6M10 16.5a3 3 0 0 1 4 0M12 20h.01',
    bellOff: 'M3 3l18 18M8.2 6.3A6 6 0 0 1 18 11v4.5M6 11.5V16l-1.5 2h12M10 20a2 2 0 0 0 4 0',
    install: 'M12 4v10m0 0-4-4m4 4 4-4M5 19h14',
  } as const;
  export type IconName = keyof typeof PATHS;
</script>

<script lang="ts">
  let { name, size = 20 }: { name: IconName; size?: number } = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  focusable="false"
>
  <path d={PATHS[name]} />
</svg>

<style>
  svg {
    flex: none;
    display: block;
  }
</style>
