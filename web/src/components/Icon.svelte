<script lang="ts" module>
  /** 24 by 24 outlines, drawn with a 1.8 stroke. */
  const PATHS = {
    select: 'M5 3l6.5 17 2.3-7.2L21 10.5z',
    hand: 'M8 12V5.5a1.5 1.5 0 013 0V11m0-1V4a1.5 1.5 0 013 0v7m0-5a1.5 1.5 0 013 0v7m0-4a1.5 1.5 0 013 0v5c0 4.4-2.6 7-6.5 7-3 0-4.6-1.4-6-4L4.3 13.6a1.5 1.5 0 012.5-1.6L8 13.5',
    note: 'M4 4h16v10l-6 6H4zM14 20v-6h6M8 9h8M8 13h3',
    pen: 'M4 20l1.2-4.8L16 4.4a2 2 0 012.8 0l.8.8a2 2 0 010 2.8L8.8 18.8zM14 6.4l3.6 3.6',
    eraser:
      'M8.5 19.5l-5-5a1.5 1.5 0 010-2.1l8.9-8.9a1.5 1.5 0 012.1 0l6 6a1.5 1.5 0 010 2.1l-7.9 7.9zM8 8l8 8M8.5 19.5H20',
    rectangle: 'M4 6h16v12H4z',
    ellipse: 'M12 5.5c5 0 9 2.9 9 6.5s-4 6.5-9 6.5-9-2.9-9-6.5 4-6.5 9-6.5z',
    line: 'M4 20L20 4',
    arrow: 'M4 20L20 4M10 4h10v10',
    file: 'M12 16V4M7 9l5-5 5 5M4 16v4h16v-4',
    undo: 'M8 5L4 9l4 4M4 9h10a6 6 0 010 12H9',
    redo: 'M16 5l4 4-4 4M20 9H10a6 6 0 000 12h5',
    trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
    copy: 'M8 8h12v12H8zM16 8V4H4v12h4',
    front: 'M12 20V8M7 13l5-5 5 5M5 4h14',
    back: 'M12 4v12M7 11l5 5 5-5M5 20h14',
    download: 'M12 4v12M7 11l5 5 5-5M4 20h16',
    mic: 'M12 3a3 3 0 013 3v5a3 3 0 01-6 0V6a3 3 0 013-3zM5 11a7 7 0 0014 0M12 18v3',
    'mic-off':
      'M9 9V6a3 3 0 016 0v5M15 14.5a3 3 0 01-6-2.5M5 11a7 7 0 0011.5 5.4M19 11a7 7 0 01-.6 2.8M12 18v3M4 4l16 16',
    leave: 'M3 14c5-5 13-5 18 0l-2.5 3-4-1.5V13a11 11 0 00-5 0v2.5L5.5 17z',
    share: 'M9 12a4 4 0 004 4l4-.1a4 4 0 000-8h-2M15 12a4 4 0 00-4-4l-4 .1a4 4 0 000 8h2',
    menu: 'M4 7h16M4 12h16M4 17h16',
    home: 'M4 11l8-7 8 7M6 9.5V20h12V9.5',
    fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
    plus: 'M12 5v14M5 12h14',
    minus: 'M5 12h14',
    close: 'M6 6l12 12M18 6L6 18',
    play: 'M7 4.5v15l12-7.5z',
    pause: 'M8 5v14M16 5v14',
    cube: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  } as const;

  export type IconName = keyof typeof PATHS;
</script>

<script lang="ts">
  const { name, size = 20 }: { name: IconName; size?: number } = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.8"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  <path d={PATHS[name]} />
</svg>
