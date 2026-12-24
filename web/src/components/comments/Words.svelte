<script lang="ts">
  import { pieces } from '../../lib/comments/text';

  const { text }: { text: string } = $props();
</script>

<!-- Kept on one line: the space between tags would show. -->
<!-- prettier-ignore -->
<p>{#each pieces(text) as { text: words, href }, index (index)}{#if href}<a {href} target="_blank" rel="noopener noreferrer">{words}</a>{:else}{words}{/if}{/each}</p>

<style>
  p {
    margin: 0;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
    user-select: text;
  }

  a {
    color: var(--accent);
    text-underline-offset: 2px;
  }
</style>
