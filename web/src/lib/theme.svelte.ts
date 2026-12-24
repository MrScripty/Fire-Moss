/** Which theme to show. The colours themselves are in app.css. */
export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

/** Read by public/theme.js as well, before the page is drawn. */
const KEY = 'fire-moss:theme';

class ThemeChoice {
  /** What public/theme.js found, which is on the page by now. */
  #current = $state<Theme>(
    THEMES.find((theme) => theme === document.documentElement.dataset.theme) ?? 'system',
  );

  get current(): Theme {
    return this.#current;
  }

  set current(theme: Theme) {
    this.#current = theme;
    if (theme === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    try {
      if (theme === 'system') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, theme);
    } catch (error) {
      console.warn('The theme will not be remembered', error);
    }
  }
}

export const theme = new ThemeChoice();
