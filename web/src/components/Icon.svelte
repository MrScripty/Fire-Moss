<script lang="ts" module>
  /** 24 by 24 outlines, drawn with a 1.6 stroke. */
  const PATHS = {
    select: 'M5 3l6.5 17 2.3-7.2L21 10.5z',
    hand: 'M8 12V5.5a1.5 1.5 0 013 0V11m0-1V4a1.5 1.5 0 013 0v7m0-5a1.5 1.5 0 013 0v7m0-4a1.5 1.5 0 013 0v5c0 4.4-2.6 7-6.5 7-3 0-4.6-1.4-6-4L4.3 13.6a1.5 1.5 0 012.5-1.6L8 13.5',
    sheet: 'M4 5h16v14H4zM4 10h16M4 14.5h16M10 5v14',
    shapes: 'M4 4h9v9H4zM15.5 20.5a5 5 0 100-10 5 5 0 000 10z',
    pill: 'M9 7h6a5 5 0 010 10H9A5 5 0 019 7z',
    diamond: 'M12 4l9 8-9 8-9-8z',
    cylinder:
      'M5 7v10c0 1.7 3.1 3 7 3s7-1.3 7-3V7M5 7c0-1.7 3.1-3 7-3s7 1.3 7 3-3.1 3-7 3-7-1.3-7-3z',
    area: 'M4 20V5h7v4h9v11zM4 9h7',
    straight: 'M5 19L19 5',
    elbow: 'M4 18h8V6h8',
    connect: 'M3 5h6v6H3zM15 13h6v6h-6zM9 8h9v5',
    screen: 'M3 5h18v12H3zM9 21h6M12 17v4M12 14V8.5M9.5 11L12 8.5l2.5 2.5',
    'screen-off': 'M3 5h18v12H3zM9 21h6M12 17v4M9.5 8.5l5 5M14.5 8.5l-5 5',
    fullscreen: 'M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5',
    sound: 'M4 9.5v5h3.5L12 19V5L7.5 9.5zM15.5 9a4 4 0 010 6M18 6.5a8 8 0 010 11',
    'sound-off': 'M4 9.5v5h3.5L12 19V5L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5',
    picture: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15.5 9.5h.01',
    page: 'M6 3.5h8L18.5 8v12.5H6zM14 3.5V8h4.5',
    folder: 'M3 6h6l2 2.5h10V19H3z',
    sparkle: 'M11 4l1.8 5.2L18 11l-5.2 1.8L11 18l-1.8-5.2L4 11l5.2-1.8zM18.5 15.5v5M16 18h5',
    present: 'M3 4h18M5 4v11h14V4M12 15v3M8 21l4-3 4 3M10.5 7v5l4-2.5z',
    laser: 'M12 14.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM12 3v3M12 18v3M3 12h3M18 12h3',
    up: 'M5 14.5l7-7 7 7',
    down: 'M5 9.5l7 7 7-7',
    previous: 'M14.5 5l-7 7 7 7',
    next: 'M9.5 5l7 7-7 7',
    'take-out': 'M4 10v10h10M20 4L10 14M13 4h7v7',
    separate: 'M4 4h7v7H4zM13 13h7v7h-7zM15 4h5v5M4 15v5h5',
    bold: 'M7 4h6a4 4 0 010 8H7zM7 12h7a4 4 0 010 8H7z',
    italic: 'M10 4h8M6 20h8M14.5 4l-5 16',
    heading: 'M6 4v16M18 4v16M6 12h12',
    list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
    tasks: 'M4 6l1.5 1.5L8.5 4.5M4 15.5L5.5 17l3-3M12 6h8M12 16h8',
    code: 'M8 7l-5 5 5 5M16 7l5 5-5 5',
    eye: 'M2.5 12C5 7.5 8.3 5.5 12 5.5s7 2 9.5 6.5c-2.5 4.5-5.8 6.5-9.5 6.5S5 16.5 2.5 12zM12 15a3 3 0 100-6 3 3 0 000 6z',
    find: 'M10.5 17a6.5 6.5 0 100-13 6.5 6.5 0 000 13zM15.5 15.5L20 20',
    'add-row': 'M4 4h16v8H4zM12 15v6M9 18h6',
    'add-column': 'M4 4h8v16H4zM15 12h6M18 9v6',
    'remove-row': 'M4 4h16v8H4zM9 18h6',
    'remove-column': 'M4 4h8v16H4zM15 12h6',
    comment:
      'M12 4c5 0 9 3.2 9 7.4s-4 7.4-9 7.4c-1 0-2-.1-2.9-.4L4.5 20.5l1.1-3.7C4 15.5 3 13.5 3 11.4 3 7.2 7 4 12 4z',
    history: 'M4 12a8 8 0 108-8 8 8 0 00-7 4.1M4.5 4v4.5H9M12 7.5V12l3 2',
    check: 'M4.5 12.5l5 5 10-11',
    reopen: 'M5 9a8 8 0 111 7M5 4v5h5',
    people:
      'M9 11.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2.5 19.5c0-3.3 2.9-5.5 6.5-5.5s6.5 2.2 6.5 5.5M16 4.8a3.5 3.5 0 010 6.4M18 14.3c2.1.7 3.5 2.4 3.5 5.2',
    versions: 'M8 9h12v11H8zM5 15.5V6h11M2.5 12V3H13',
    note: 'M4 4h16v10l-6 6H4zM14 20v-6h6M8 9h8M8 13h3',
    pen: 'M4 20l1.2-4.8L16 4.4a2 2 0 012.8 0l.8.8a2 2 0 010 2.8L8.8 18.8zM14 6.4l3.6 3.6',
    edit: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 9.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM9 19.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z',
    eraser:
      'M8.5 19.5l-5-5a1.5 1.5 0 010-2.1l8.9-8.9a1.5 1.5 0 012.1 0l6 6a1.5 1.5 0 010 2.1l-7.9 7.9zM8 8l8 8M8.5 19.5H20',
    rectangle: 'M4 6h16v12H4z',
    ellipse: 'M12 5.5c5 0 9 2.9 9 6.5s-4 6.5-9 6.5-9-2.9-9-6.5 4-6.5 9-6.5z',
    line: 'M4 20L20 4',
    arrow: 'M4 20L20 4M10 4h10v10',
    file: 'M12 15V4M7.5 8.5L12 4l4.5 4.5M4.5 15.5V19h15v-3.5',
    undo: 'M8 5L4 9l4 4M4 9h10a6 6 0 010 12H9',
    redo: 'M16 5l4 4-4 4M20 9H10a6 6 0 000 12h5',
    trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
    copy: 'M8 8h12v12H8zM16 8V4H4v12h4',
    front: 'M12 20V8M7 13l5-5 5 5M5 4h14',
    back: 'M12 4v12M7 11l5 5 5-5M5 20h14',
    download: 'M12 4v11M7.5 10.5L12 15l4.5-4.5M4.5 15.5V19h15v-3.5',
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
    system: 'M3.5 5h17v11h-17zM9 20h6M12 16v4',
    light:
      'M12 16a4 4 0 100-8 4 4 0 000 8zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4',
    dark: 'M20 14.2A8.3 8.3 0 019.8 4 8.3 8.3 0 1020 14.2z',
    play: 'M7 4.5v15l12-7.5z',
    pause: 'M8 5v14M16 5v14',
    crop: 'M7 2.5V17h14.5M2.5 7H17v14.5',
    adjust: 'M12 20.5a8.5 8.5 0 100-17 8.5 8.5 0 000 17zM12 3.5v17M12 8h6.5M12 12h8.5M12 16h6.5',
    layers: 'M12 3.5l9 4.8-9 4.8-9-4.8zM3.5 12.6L12 17l8.5-4.4M3.5 16.6L12 21l8.5-4.4',
    'turn-left': 'M9 11h11v9H9zM13 5.5H8a4 4 0 00-4 4V15M1.5 12.5L4 15l2.5-2.5',
    'turn-right': 'M4 11h11v9H4zM11 5.5h5a4 4 0 014 4V15M17.5 12.5L20 15l2.5-2.5',
    mirror: 'M12 3v18M8.5 7L3 17h5.5zM15.5 7L21 17h-5.5z',
    'mirror-down': 'M3 12h18M7 8.5L17 3v5.5zM7 15.5L17 21v-5.5z',
    upright: 'M7 3.5h10v17H7z',
    lying: 'M3.5 7h17v10h-17z',
    highlighter: 'M9 14.5L17.5 4l3.5 3-9 10zM9 14.5l3 2.5-1.5 2.5H5zM3 21.5h18',
    cover: 'M4 6h16v12H4zM8 6l-4 4M13 6L4 15M18 6L6 18M20 9l-9 9M20 14l-4 4',
    letters: 'M5 7V4.5h14V7M12 4.5v15M9 19.5h6',
    cut: 'M12 3v18M4 8h4.5v8H4M20 8h-4.5v8H20',
    'close-gap': 'M4 6v12M20 6v12M7 12h4M8.8 9.8L11 12l-2.2 2.2M17 12h-4M15.2 9.8L13 12l2.2 2.2',
    start: 'M6 5v14M19 5v14L9 12z',
    loop: 'M4 12V10a4 4 0 014-4h11M16 3l3 3-3 3M20 12v2a4 4 0 01-4 4H5M8 21l-3-3 3-3',
    magnet: 'M5 4h4v8a3 3 0 006 0V4h4v8a7 7 0 01-14 0zM5 8h4M15 8h4',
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
  stroke-width="1.6"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  <path d={PATHS[name]} />
</svg>
