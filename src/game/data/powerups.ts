import type { ArcadeFxKind, PowerUpId } from '../types';

export interface PowerUpDef {
  id: PowerUpId;
  name: string;
  short: string;
  color: string;
  accent: string;
  blurb: string;
  fxKind: ArcadeFxKind;
}

export const POWERUP_ORDER: PowerUpId[] = ['shunt', 'nitro', 'shield', 'barge', 'mine', 'repair'];

export const POWERUPS: Record<PowerUpId, PowerUpDef> = {
  shunt: {
    id: 'shunt',
    name: 'Shunt',
    short: 'SHN',
    color: '#ff4242',
    accent: '#ffd089',
    blurb: 'Misil pelacak ke lawan di depan (40 DMG + dorong).',
    fxKind: 'explosion',
  },
  nitro: {
    id: 'nitro',
    name: 'Nitro',
    short: 'NTR',
    color: '#2ad4ff',
    accent: '#d6f9ff',
    blurb: 'Lonjakan kecepatan tinggi selama 1,9 detik.',
    fxKind: 'nitro',
  },
  shield: {
    id: 'shield',
    name: 'Shield',
    short: 'SHD',
    color: '#4f9dff',
    accent: '#fff1a8',
    blurb: 'Perisai energi penangkis 1 serangan selama 5,5 detik.',
    fxKind: 'shield',
  },
  barge: {
    id: 'barge',
    name: 'Barge',
    short: 'BRG',
    color: '#ff962d',
    accent: '#fff3b8',
    blurb: 'Gelombang kejut radial mendorong & melambatkan lawan (30 DMG).',
    fxKind: 'barge',
  },
  mine: {
    id: 'mine',
    name: 'Mine',
    short: 'MIN',
    color: '#b44cff',
    accent: '#ff9fe5',
    blurb: 'Jatuhkan ranjau energi di belakang mobil (45 DMG).',
    fxKind: 'mine_drop',
  },
  repair: {
    id: 'repair',
    name: 'Repair',
    short: 'RPR',
    color: '#34d86c',
    accent: '#d6ffe4',
    blurb: 'Pulihkan +55 HP dan hilangkan efek lambat.',
    fxKind: 'repair',
  },
};

/**
 * Sprite sheet definitions compatible with PixelFX.io transparent PNG exports in `/public/fx/`.
 * If an exported PNG is absent, `spriteFx.ts` generates a crisp pixel-art CanvasTexture fallback.
 */
export interface SpriteFxDef {
  file: string;
  cols: number;
  rows: number;
  frames: number;
  fps: number;
  scale: number;
  color: string;
  accent: string;
}

export const SPRITE_FX_DEFS: Record<ArcadeFxKind, SpriteFxDef> = {
  pickup: {
    file: '/fx/pickup.png',
    cols: 6,
    rows: 1,
    frames: 6,
    fps: 18,
    scale: 4.5,
    color: '#53e3ff',
    accent: '#ffffff',
  },
  shunt_fire: {
    file: '/fx/shunt_fire.png',
    cols: 6,
    rows: 1,
    frames: 6,
    fps: 20,
    scale: 4.0,
    color: '#ff5138',
    accent: '#ffe38a',
  },
  explosion: {
    file: '/fx/explosion.png',
    cols: 8,
    rows: 1,
    frames: 8,
    fps: 18,
    scale: 9.5,
    color: '#ff6424',
    accent: '#fff2a6',
  },
  shield: {
    file: '/fx/shield.png',
    cols: 6,
    rows: 1,
    frames: 6,
    fps: 16,
    scale: 6.2,
    color: '#58b4ff',
    accent: '#e2f6ff',
  },
  shield_block: {
    file: '/fx/shield_block.png',
    cols: 6,
    rows: 1,
    frames: 6,
    fps: 20,
    scale: 7.0,
    color: '#6ce2ff',
    accent: '#ffffff',
  },
  barge: {
    file: '/fx/barge.png',
    cols: 7,
    rows: 1,
    frames: 7,
    fps: 20,
    scale: 20.0,
    color: '#ff9f2e',
    accent: '#fff5b0',
  },
  nitro: {
    file: '/fx/nitro.png',
    cols: 6,
    rows: 1,
    frames: 6,
    fps: 22,
    scale: 5.5,
    color: '#2ad4ff',
    accent: '#e0fcff',
  },
  mine_drop: {
    file: '/fx/mine_drop.png',
    cols: 5,
    rows: 1,
    frames: 5,
    fps: 16,
    scale: 4.0,
    color: '#b44cff',
    accent: '#ffd4ff',
  },
  repair: {
    file: '/fx/repair.png',
    cols: 6,
    rows: 1,
    frames: 6,
    fps: 16,
    scale: 6.2,
    color: '#34d86c',
    accent: '#e2ffeb',
  },
  wreck: {
    file: '/fx/wreck.png',
    cols: 8,
    rows: 1,
    frames: 8,
    fps: 16,
    scale: 10.5,
    color: '#ff3b2f',
    accent: '#ffd878',
  },
};
