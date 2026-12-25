<script lang="ts">
  import type { Editing, Shape } from '../../../lib/editors/image/editing.svelte';
  import { turnedSize } from '../../../lib/editors/image/frame';
  import Icon from '../../Icon.svelte';
  import Dial from './Dial.svelte';
  import SizeFields from './SizeFields.svelte';

  const { editing }: { editing: Editing } = $props();

  const SHAPES: { name: string; shape: Shape }[] = [
    { name: 'Free', shape: 'free' },
    { name: 'Original', shape: 'original' },
    { name: 'Square', shape: 1 },
    { name: '5:4', shape: 5 / 4 },
    { name: '4:3', shape: 4 / 3 },
    { name: '3:2', shape: 3 / 2 },
    { name: '16:9', shape: 16 / 9 },
  ];

  const canStand = $derived(typeof editing.shape === 'number' && editing.shape !== 1);
  const whole = $derived(turnedSize(editing.size, editing.frame));
  const cut = $derived(editing.crop.w < whole.w || editing.crop.h < whole.h);

  /** A picture that stands gets a crop that stands, until someone turns it. */
  function choose(shape: Shape) {
    const fresh = typeof editing.shape !== 'number';
    editing.setShape(shape, fresh ? editing.crop.h > editing.crop.w : editing.upright);
  }

  const upsideDown = (name: string) => name.split(':').reverse().join(':');
</script>

<fieldset>
  <legend>Shape</legend>
  <div class="chips">
    {#each SHAPES as { name, shape } (name)}
      <button class="chip" aria-pressed={editing.shape === shape} onclick={() => choose(shape)}>
        {editing.upright && typeof shape === 'number' ? upsideDown(name) : name}
      </button>
    {/each}
    <button
      class="chip icon"
      aria-label={editing.upright ? 'Lay the shape on its side' : 'Stand the shape upright'}
      title={editing.upright ? 'Lay it on its side' : 'Stand it upright'}
      disabled={!canStand}
      onclick={() => editing.setShape(editing.shape, !editing.upright)}
    >
      <Icon name={editing.upright ? 'lying' : 'upright'} size={18} />
    </button>
  </div>
  {#if cut}
    <button
      class="link"
      onclick={() => {
        editing.shape = 'free';
        editing.changeFrame({ crop: null });
      }}
    >
      Keep all of the picture
    </button>
  {/if}
</fieldset>

<fieldset>
  <legend>Straighten and turn</legend>
  <Dial
    value={editing.frame.tilt}
    onInput={(tilt) => editing.changeFrame({ tilt }, 'tilt')}
    onHold={(held) => {
      editing.tilting = held;
      if (!held) editing.settle();
    }}
  />
  <div class="turns">
    {#each [{ name: 'Turn left', icon: 'turn-left', run: () => editing.turn(-1) }, { name: 'Turn right', icon: 'turn-right', run: () => editing.turn(1) }, { name: 'Mirror left to right', icon: 'mirror', run: () => editing.mirror('across') }, { name: 'Mirror top to bottom', icon: 'mirror-down', run: () => editing.mirror('down') }] as const as { name, icon, run } (name)}
      <button class="chip icon" aria-label={name} title={name} onclick={run}>
        <Icon name={icon} />
      </button>
    {/each}
  </div>
</fieldset>

<SizeFields {editing} />

<style>
  .turns {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 6px;
  }
</style>
