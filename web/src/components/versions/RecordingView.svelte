<script lang="ts">
  import { getWorkspace } from '../../lib/context';
  import { formatTime } from '../../lib/format';
  import { matchingGains } from '../../lib/versions/loudness';
  import {
    DecodedPair,
    fitsInMemory,
    metadata,
    StreamedPair,
    type Pair,
  } from '../../lib/versions/pair';
  import { messageOf } from '../../lib/workspace.svelte';
  import Icon from '../Icon.svelte';
  import { sideName, type Side } from './side';

  /** Audio or video. Two of them play in step, and one is heard. */
  const { sides, type }: { sides: Side[]; type: 'audio' | 'video' } = $props();
  const { assets } = getWorkspace();

  /** A difference that hardly anyone hears. */
  const SAME_DB = 0.3;

  const media: HTMLMediaElement[] = $state([]);
  let pair = $state.raw<Pair | null>(null);
  let problem = $state('');
  let playing = $state(false);
  let position = $state(0);
  let heard = $state(0);
  /** In LUFS, once measured. Undefined while measuring, null when it cannot be. */
  let levels = $state.raw<(number | null)[] | null | undefined>(null);
  let matched = $state(true);
  let scrubbing = false;

  const compared = $derived(sides.length > 1);
  const duration = $derived(pair?.duration ?? 0);
  const difference = $derived(
    levels && levels[0] != null && levels[1] != null ? levels[0] - levels[1] : null,
  );

  $effect(() => {
    let current = true;
    let opened: Pair | null = null;
    void (async () => {
      const elements = [...media];
      await Promise.all(elements.map(metadata));
      if (!current) return;
      if (type === 'audio' && compared && fitsInMemory(elements)) {
        const files = await Promise.all(
          sides.map(({ version }) => assets.load(version.asset, version.name)),
        );
        const decoded = await DecodedPair.open(files);
        opened = decoded;
        if (!current) return decoded.close();
        pair = decoded;
        levels = undefined;
        const measured = await decoded.loudness();
        if (current) levels = measured;
      } else {
        opened = new StreamedPair(elements);
        pair = opened;
      }
    })().catch((error: unknown) => {
      console.warn('Could not play the versions', error);
      if (current) problem = messageOf(error, 'This browser cannot play it');
    });
    return () => {
      current = false;
      opened?.close();
    };
  });

  $effect(() => {
    if (pair instanceof DecodedPair) {
      pair.setLevels(matched && levels ? matchingGains(levels) : sides.map(() => 1));
    }
  });

  $effect(() => {
    if (!playing || !pair) return;
    const running = pair;
    let frame = 0;
    const follow = () => {
      playing = running.playing;
      if (!scrubbing) position = running.position;
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  });

  async function toggle() {
    if (!pair) return;
    if (playing) {
      pair.pause();
      playing = false;
      position = pair.position;
      return;
    }
    try {
      await pair.play();
      playing = pair.playing;
    } catch (error) {
      problem = messageOf(error, 'This browser refused to play it');
    }
  }

  function seek(to: number) {
    position = to;
    pair?.seek(to);
  }

  function hear(index: number) {
    heard = index;
    pair?.hear(index);
  }

  /** Space plays from anywhere in the view, except on things that use it themselves. */
  function onkeydown(event: KeyboardEvent) {
    const target = event.target as Element;
    if (event.key !== ' ' || target.closest('button, input[type=checkbox], input[type=radio]'))
      return;
    event.preventDefault();
    void toggle();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class={['recording', type]} {onkeydown}>
  <div class="panes">
    {#each sides as side, index (side.letter)}
      {const url = $derived(assets.url(side.version.asset, side.version.mime ?? '') ?? undefined)}
      <div class={['pane', { quiet: compared && heard !== index }]}>
        {#if type === 'video'}
          <!-- svelte-ignore a11y_media_has_caption -->
          <video
            bind:this={media[index]}
            src={url}
            preload="auto"
            playsinline
            aria-label="{sideName(side, compared)}, {side.version.name}"
          ></video>
          {#if compared}<span class="label">{sideName(side, true)}</span>{/if}
        {:else}
          <audio bind:this={media[index]} src={url} preload="auto"></audio>
        {/if}
      </div>
    {/each}
  </div>

  <div class="deck">
    {#if compared}
      <fieldset class="ab">
        <legend>{type === 'video' ? 'Sound from' : 'Listen to'}</legend>
        {#each sides as side, index (side.letter)}
          <label>
            <input
              type="radio"
              name="heard"
              checked={heard === index}
              onchange={() => hear(index)}
            />
            <strong>{side.letter}</strong>
            <span>Version {side.number}</span>
          </label>
        {/each}
      </fieldset>
    {/if}

    <div class="transport">
      <button
        class="play"
        disabled={!pair}
        aria-label={playing ? 'Pause' : 'Play'}
        title={playing ? 'Pause (space)' : 'Play (space)'}
        onclick={() => void toggle()}
      >
        <Icon name={playing ? 'pause' : 'play'} />
      </button>
      <input
        type="range"
        min="0"
        max={duration || 1}
        step="any"
        value={position}
        disabled={!pair}
        style:--done="{(100 * position) / (duration || 1)}%"
        aria-label="Position"
        aria-valuetext={formatTime(position)}
        oninput={(event) => {
          scrubbing = true;
          seek(event.currentTarget.valueAsNumber);
        }}
        onchange={() => (scrubbing = false)}
      />
      <span class="time">{formatTime(position)} / {formatTime(duration)}</span>
    </div>

    {#if problem}
      <p class="problem" role="alert">{problem}</p>
    {:else if !pair}
      <p role="status">Getting ready to play</p>
    {:else if compared && type === 'audio'}
      <div class="loudness">
        {#if levels === undefined}
          <p role="status">Measuring how loud each version is</p>
        {:else if difference === null}
          <p>Loudness is not matched. The louder version can seem better than it is.</p>
        {:else if Math.abs(difference) < SAME_DB}
          <p>Both versions are equally loud.</p>
        {:else}
          <label>
            <input type="checkbox" bind:checked={matched} />
            Play both equally loud
          </label>
          <p>
            {sides[difference > 0 ? 0 : 1]?.letter} is {Math.abs(difference).toFixed(1)} dB louder.
            {matched
              ? 'It is turned down here, and unchanged in the file.'
              : 'Louder can seem better than it is.'}
          </p>
        {/if}
      </div>
    {:else if compared}
      <p>Loudness is not matched.</p>
    {/if}
  </div>
</div>

<style>
  .recording {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  .audio {
    justify-content: center;
  }

  .audio .panes {
    display: none;
  }

  .panes {
    display: flex;
    flex: 1;
    gap: 2px;
    min-height: 0;
    background: #000;
  }

  .pane {
    position: relative;
    flex: 1;
    min-width: 0;
  }

  video {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  .label {
    position: absolute;
    left: 10px;
    top: 10px;
    padding: 3px 9px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--surface);
    font-size: 13px;
    font-weight: 550;
  }

  .deck {
    display: grid;
    justify-items: center;
    gap: 16px;
    padding: 18px 20px;
  }

  .video .deck {
    gap: 10px;
    padding: 12px 16px;
    border-top: 1px solid var(--line);
    background: var(--surface);
  }

  .ab {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 10px;
    margin: 0;
    padding: 0;
    border: 0;
  }

  .ab legend {
    float: left;
    margin-right: 2px;
    font-size: 14px;
    font-weight: 550;
    color: var(--text-soft);
  }

  .ab label {
    display: grid;
    justify-items: center;
    align-content: center;
    width: 132px;
    height: 96px;
    border: 1px solid var(--line-strong);
    border-radius: 14px;
    background: var(--surface);
    font-size: 13.5px;
    color: var(--text-soft);
    cursor: pointer;
  }

  .ab strong {
    font-size: 30px;
    font-weight: 600;
    line-height: 1.2;
    color: var(--text);
  }

  .ab label:hover {
    border-color: var(--accent);
  }

  .ab label:has(:checked) {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--on-accent);
  }

  .ab :checked + strong {
    color: inherit;
  }

  .ab label:has(:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .ab input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }

  .video .ab label {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    width: auto;
    height: 34px;
    padding: 0 12px;
    border-radius: 9px;
  }

  .video .ab strong {
    font-size: 14px;
  }

  @media (max-width: 480px) {
    .ab legend {
      float: none;
      margin: 0 auto 8px;
    }

    .audio .ab label {
      width: 124px;
      height: 84px;
    }
  }

  .transport {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    max-width: 640px;
  }

  .play {
    display: grid;
    place-items: center;
    width: 42px;
    height: 42px;
    flex: none;
    border: 0;
    border-radius: 50%;
    background: var(--accent);
    color: var(--on-accent);
  }

  .play:hover:not(:disabled) {
    background: var(--accent-strong);
  }

  .play :global(path) {
    fill: currentColor;
  }

  input[type='range'] {
    --track: linear-gradient(to right, var(--accent) var(--done), var(--line-strong) var(--done));
    flex: 1;
    min-width: 0;
    height: 24px;
    margin: 0;
    appearance: none;
    border-radius: 6px;
    background: none;
    cursor: pointer;
  }

  input[type='range']::-webkit-slider-runnable-track {
    height: 4px;
    border-radius: 2px;
    background: var(--track);
  }

  input[type='range']::-moz-range-track {
    height: 4px;
    border-radius: 2px;
    background: var(--track);
  }

  input[type='range']::-webkit-slider-thumb {
    width: 14px;
    height: 14px;
    margin-top: -5px;
    appearance: none;
    border-radius: 50%;
    background: var(--accent);
  }

  input[type='range']::-moz-range-thumb {
    width: 14px;
    height: 14px;
    border: 0;
    border-radius: 50%;
    background: var(--accent);
  }

  .time {
    flex: none;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    color: var(--text-soft);
  }

  .loudness {
    display: grid;
    justify-items: center;
    gap: 4px;
    text-align: center;
  }

  .loudness label {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    font-weight: 550;
    cursor: pointer;
  }

  .loudness input {
    accent-color: var(--accent);
  }

  p {
    margin: 0;
    font-size: 13.5px;
  }

  .problem {
    color: var(--ember);
  }
</style>
