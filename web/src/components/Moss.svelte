<script lang="ts" module>
  /**
   * Fire moss: a green cushion with crimson stalks. Drawn from a fixed seed so
   * it is the same picture every time.
   */
  function random(seed: number) {
    let state = seed;
    return () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 2 ** 32;
    };
  }

  const WIDTH = 1440;
  const HEIGHT = 420;
  const next = random(11);

  function ground(x: number): number {
    return 318 + Math.sin(x / 210) * 20 + Math.sin(x / 67 + 1) * 8;
  }

  const stalks = Array.from({ length: 130 }, (_, index) => {
    const x = (index + next()) * (WIDTH / 130);
    const height = 70 + next() ** 1.5 * 200;
    const lean = (next() - 0.4) * 46;
    const bottom = ground(x) + 24;
    const tipX = x + lean;
    const tipY = bottom - height;
    return {
      stem: `M${x.toFixed(1)} ${bottom.toFixed(1)}Q${(x + lean * 0.1).toFixed(1)} ${(bottom - height * 0.6).toFixed(1)} ${tipX.toFixed(1)} ${tipY.toFixed(1)}`,
      x: tipX,
      y: tipY,
      tilt: lean * 1.1 + 28,
      size: 4 + next() * 3,
      shade: ['#b3203a', '#8d1730', '#c9442f'][Math.floor(next() * 3)],
      sway: index % 3,
    };
  });

  const tufts = Array.from({ length: 420 }, () => {
    const x = next() * WIDTH;
    const y = ground(x) + 4 + next() ** 2 * 80;
    const lean = (next() - 0.5) * 12;
    const height = 16 + next() * 20;
    return {
      path: `M${x.toFixed(1)} ${y.toFixed(1)}q${(lean / 2).toFixed(1)} ${(-height / 2).toFixed(1)} ${lean.toFixed(1)} ${(-height).toFixed(1)}`,
      shade: ['#356b35', '#4f8440', '#2a5630', '#6d9a4c'][Math.floor(next() * 4)],
    };
  });

  const steps = Array.from({ length: 73 }, (_, i) => i * 20);
  const soil = `M0 ${HEIGHT}${steps.map((x) => `L${x} ${ground(x).toFixed(1)}`).join('')}V${HEIGHT}Z`;
</script>

<svg viewBox="0 0 {WIDTH} {HEIGHT}" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
  {#each [0, 1, 2] as group (group)}
    <g class="sway" style:animation-delay="{group * -2.3}s">
      {#each stalks as stalk, index (index)}
        {#if stalk.sway === group}
          <path d={stalk.stem} stroke={stalk.shade} stroke-width="1.8" fill="none" />
          <ellipse
            cx={stalk.x}
            cy={stalk.y}
            rx={stalk.size * 0.55}
            ry={stalk.size * 1.5}
            fill={stalk.shade}
            transform="rotate({stalk.tilt} {stalk.x} {stalk.y})"
          />
        {/if}
      {/each}
    </g>
  {/each}
  <path d={soil} fill="#2a5630" />
  {#each tufts as tuft, index (index)}
    <path d={tuft.path} stroke={tuft.shade} stroke-width="3.2" stroke-linecap="round" fill="none" />
  {/each}
</svg>

<style>
  svg {
    display: block;
    overflow: visible;
    width: 100%;
    height: 100%;
  }

  .sway {
    transform-origin: 50% 100%;
    animation: sway 7s ease-in-out infinite alternate;
  }

  @keyframes sway {
    from {
      transform: skewX(-1.2deg);
    }
    to {
      transform: skewX(1.6deg);
    }
  }
</style>
