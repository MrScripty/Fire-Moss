<script lang="ts">
  /** Explains the comment tool, in the place where other tools have their options. */
</script>

<div class="panel" role="status">
  <div class="hint">
    <p>Pick what you want to comment on, or drag to mark an area</p>
    <p class="keys">Or aim with the arrow keys, mark with Shift, and press Enter</p>
  </div>
</div>

<style>
  .hint {
    padding: 3px 10px;
    font-size: 14px;
    text-align: center;
  }

  p {
    margin: 0;
  }

  .keys {
    font-size: 13px;
    color: var(--text-soft);
  }

  @media (pointer: coarse), (max-width: 640px) {
    .keys {
      display: none;
    }
  }
</style>
