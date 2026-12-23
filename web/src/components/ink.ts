export const INKS = [
  { name: 'Black', color: '#1c2b21' },
  { name: 'Crimson', color: '#b3203a' },
  { name: 'Orange', color: '#d9731a' },
  { name: 'Green', color: '#3f8a3c' },
  { name: 'Blue', color: '#1f6fae' },
  { name: 'Violet', color: '#7a3fa0' },
  { name: 'White', color: '#ffffff' },
] as const;

export const INK_SIZES = [
  { name: 'Fine', size: 2.5 },
  { name: 'Medium', size: 5 },
  { name: 'Thick', size: 11 },
  { name: 'Marker', size: 24 },
] as const;
