<script lang="ts" module>
  /**
   * Fire moss: a low green cushion with fine crimson stalks. Drawn from a fixed
   * seed so it is the same picture every time. Three rows stand behind each
   * other, and the further ones fade into the colour of the page.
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

  const ROWS = [
    { ground: 338, wave: 260, stalks: 150, tall: 130, tufts: 260 },
    { ground: 362, wave: 190, stalks: 95, tall: 180, tufts: 320 },
    { ground: 392, wave: 330, stalks: 48, tall: 240, tufts: 380 },
  ].map(({ ground, wave, stalks, tall, tufts }, depth) => {
    const near = 0.6 + depth * 0.35;
    const top = (x: number) =>
      ground + Math.sin(x / wave + depth * 2) * 16 + Math.sin(x / 71 + depth) * 5;
    const n = (value: number) => value.toFixed(1);

    // Stalks grow in loose groups, not evenly spaced like a fence.
    const groups = Array.from({ length: Math.ceil(stalks / 7) }, () => next() * WIDTH);
    const stems: string[] = [];
    const capsules = Array.from({ length: stalks }, (_, index) => {
      const spread = (next() + next() + next() - 1.5) * 150;
      const x = groups[index % groups.length]! + spread;
      const height = tall * (0.35 + 0.65 * next());
      const lean = (next() - 0.42) * height * 0.24;
      const bottom = top(x) + 8;
      stems.push(
        `M${n(x)} ${n(bottom)}Q${n(x + lean * 0.05)} ${n(bottom - height * 0.65)} ${n(x + lean)} ${n(bottom - height)}`,
      );
      const size = near * (3.1 + next() * 1.5);
      return { x: x + lean, y: bottom - height, size, tilt: 22 + lean * 0.9 };
    });

    const blades = Array.from({ length: tufts }, () => {
      const x = next() * WIDTH;
      const height = near * (7 + next() * 9);
      const lean = (next() - 0.5) * 9;
      return `M${n(x)} ${n(top(x) + 5)}q${n(lean / 3)} ${n(-height * 0.6)} ${n(lean)} ${n(-height - 5)}`;
    });
    const steps = Array.from({ length: 73 }, (_, i) => i * 20);
    return {
      near,
      stems: stems.join(''),
      capsules,
      blades: blades.join(''),
      cushion: `M0 ${HEIGHT}${steps.map((x) => `L${x} ${n(top(x))}`).join('')}V${HEIGHT}Z`,
    };
  });
</script>

<svg viewBox="0 0 {WIDTH} {HEIGHT}" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
  {#each ROWS as row, depth (depth)}
    <g class="row{depth}">
      <g class="sway" style:animation-delay="{depth * -2.3}s">
        <path class="stem" d={row.stems} stroke-width={0.7 + row.near * 0.45} />
        {#each row.capsules as { x, y, size, tilt }, index (index)}
          <ellipse
            cx={x}
            cy={y}
            rx={size * 0.46}
            ry={size * 1.45}
            transform="rotate({tilt} {x} {y})"
          />
        {/each}
      </g>
      <path class="blades" d={row.blades} stroke-width={1 + row.near * 0.7} />
      <path class="cushion" d={row.cushion} />
    </g>
  {/each}
</svg>

<style>
  svg {
    --green: light-dark(#2f6b47, #2c5a40);
    --red: light-dark(#bd2743, #d4556b);
    display: block;
    overflow: visible;
    width: 100%;
    height: 100%;
  }

  .row0 {
    --shown: 24%;
  }
  .row1 {
    --shown: 52%;
  }
  .row2 {
    --shown: 100%;
  }

  .stem,
  .blades {
    fill: none;
    stroke-linecap: round;
  }

  .stem {
    stroke: color-mix(in oklab, var(--red) var(--shown), var(--canvas));
  }

  ellipse {
    fill: color-mix(in oklab, var(--red) var(--shown), var(--canvas));
  }

  .blades {
    stroke: color-mix(in oklab, var(--green) var(--shown), var(--canvas));
  }

  .cushion {
    fill: color-mix(in oklab, var(--green) var(--shown), var(--canvas));
  }

  .sway {
    transform-origin: 50% 100%;
    animation: sway 7s ease-in-out infinite alternate;
  }

  @keyframes sway {
    from {
      transform: skewX(-0.8deg);
    }
    to {
      transform: skewX(1.1deg);
    }
  }
</style>
