<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import type { FileItem } from '../lib/board/items';
  import { getWorkspace } from '../lib/context';
  import { formatBytes } from '../lib/format';
  import AssetGate from './AssetGate.svelte';

  const { item }: { item: FileItem } = $props();
  const { assets } = getWorkspace();
</script>

<AssetGate asset={item.asset} bytes={item.bytes} name={item.name}>
  {#snippet children()}
    <div class="card">
      <div class="about">
        <strong>{item.name}</strong>
        <span>{formatBytes(item.bytes)}</span>
      </div>
      <!-- The generic type and `download` stop the file from ever running as a page. -->
      <a
        class="icon-button"
        data-interactive
        href={assets.url(item.asset, 'application/octet-stream')}
        download={item.name}
        aria-label="Download {item.name}"
      >
        <Icon name="download" />
      </a>
    </div>
  {/snippet}
</AssetGate>

<style>
  .card {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    height: 100%;
    padding: 0 10px 0 16px;
    border-radius: 10px;
    background: var(--tone-paper);
    box-shadow: 0 1px 3px rgb(23 37 28 / 22%);
  }

  .about {
    flex: 1;
    min-width: 0;
    display: grid;
  }

  strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  span {
    font-size: 13px;
    color: var(--ink-soft);
  }

  a {
    color: inherit;
  }
</style>
