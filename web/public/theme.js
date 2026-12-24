// Applies the chosen theme before anything is drawn, so that a page does not
// flash in the other one. lib/theme.svelte.ts reads and changes the choice.
try {
  const theme = localStorage.getItem('fire-moss:theme');
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
} catch {
  // Without storage the page follows the system.
}
