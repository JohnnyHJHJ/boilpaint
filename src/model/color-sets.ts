import { PALETTE } from './palette';

/** Named color sets to switch between. The first is the original Boilpaint palette. */
export interface ColorSet { id: string; name: string; colors: string[] }

export const COLOR_SETS: ColorSet[] = [
  { id: 'basics', name: 'Basics', colors: PALETTE },
  {
    id: 'skin', name: 'Skin & hair', colors: [
      '#fff0e6', '#fde3d0', '#f9d4bb', '#f6c9a8', '#eab38f', '#e5a97e', '#d49468', '#c68350', '#a96d43', '#8d5a36',
      '#6f452a', '#5a3623', '#3e251a', '#2a1a12', '#f2c4c4', '#e8a0a0',
      '#fbe7a1', '#e9c46a', '#c99a3e', '#a0522d', '#7b3f00', '#4a2a10', '#2b1b10', '#111111', '#d9d9d9', '#a6a6a6', '#c0392b', '#8e2a1c',
    ],
  },
  {
    id: 'pastel', name: 'Pastel', colors: [
      '#ffd6e0', '#ffc4d6', '#ffb3c6', '#ffdfba', '#ffe8cc', '#fff1b8', '#fffacc', '#e9f7c6', '#d9f7c6', '#c6f5e4',
      '#c4f0f5', '#c9e7ff', '#c9dcff', '#d8d0ff', '#e3d0ff', '#ecd0f5', '#f5d0e8', '#e8e0d0', '#f4f1ea', '#ffffff',
      '#b8a9c9', '#9fb4c7', '#a8c5b5', '#d4b8a8',
    ],
  },
  {
    id: 'earth', name: 'Earth', colors: [
      '#f2e8cf', '#e0cfa9', '#c9b37e', '#a98f5a', '#7f6a3f', '#5b4a2c', '#3b2f1c', '#d9a066', '#b5713b', '#8a4b22',
      '#6b3518', '#a3b18a', '#7d8f63', '#588157', '#3a5a40', '#344e41', '#b7c4cf', '#8299a8', '#5a7081', '#3d4f5c',
      '#c2b8a3', '#8c7f6a', '#5e5547', '#2f2a22',
    ],
  },
  {
    id: 'neon', name: 'Neon', colors: [
      '#ff2bd6', '#ff007f', '#ff3860', '#ff6b00', '#ffd400', '#e4ff1a', '#7cff00', '#00ff85', '#00ffd5', '#00d4ff',
      '#2b8cff', '#5b3bff', '#a32bff', '#ffffff', '#1a1033', '#000000',
    ],
  },
  {
    id: 'ocean', name: 'Ocean', colors: [
      '#e6f7ff', '#c2ecf7', '#90dbe8', '#5cc4d6', '#2aa6be', '#16839c', '#0f6478', '#0a4757', '#062e39', '#eafaf1',
      '#b9ead2', '#7fd1b0', '#3fb58a', '#1d8f6a', '#f7e9c8', '#e8c98d', '#ff9e7a', '#ff6f61',
    ],
  },
  {
    id: 'sunset', name: 'Sunset', colors: [
      '#fff3c4', '#ffe08a', '#ffc75f', '#ff9f43', '#ff7849', '#ff5e5b', '#e8486b', '#c23a7a', '#8f2d82', '#5c2a7a',
      '#3b1f5c', '#1f1438', '#ffd1dc', '#f7a8b8', '#b490ca', '#5f6caf',
    ],
  },
  {
    id: 'grays', name: 'Grays', colors: [
      '#ffffff', '#f2f2f2', '#e6e6e6', '#d9d9d9', '#cccccc', '#bfbfbf', '#b3b3b3', '#a6a6a6', '#999999', '#8c8c8c',
      '#808080', '#737373', '#666666', '#595959', '#4d4d4d', '#404040', '#333333', '#262626', '#1a1a1a', '#000000',
      '#f4efe6', '#d8d0c2', '#8f887c', '#3d3a35', '#eef2f7', '#cbd3de', '#7d8796', '#333a45',
    ],
  },
];

export const COLOR_SET_KEY = 'boilpaint.colorset.v1';

export function colorSetIndex(id: string | null | undefined): number {
  const i = COLOR_SETS.findIndex((s) => s.id === id);
  return i < 0 ? 0 : i;
}
