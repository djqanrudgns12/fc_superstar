/* ================================================================
   PLAYER, REFEREE & SPECTATOR APPEARANCE SYSTEM
   Provides:
   - Authentic squad numbers (등번호), skin tones, hairstyles & GK kits
   - Detailed human player figurine rendering (animated legs/arms, face, hair, gloves)
   - Main Referee (주심) & Assistant Referee (부심) rendering (whistle, cards, flag)
   - Individual Stadium Spectator rendering (1 body = 1 head, seats, scarves, cheering arms)
   - Zero-allocation WebGL primitive helpers (bypasses Phaser Graphics 408-vertex arc/Earcut bottleneck!)
   ================================================================ */

import Phaser from 'phaser';

export type HairStyle = 'short' | 'spiky' | 'swept' | 'curly' | 'bun' | 'buzz';

export interface PlayerVisualProfile {
  jerseyNumber: number;
  skinTone: number;
  hairColor: number;
  hairStyle: HairStyle;
  isGoalkeeper: boolean;
  gkJerseyColor?: number;
  gkGloveColor?: number;
}

// ── Precomputed Unit Circle Lookup Table (Zero Heap Allocations, Zero Earcut!) ──
const FAST_SEGMENTS = 12;
const UNIT_COS: number[] = [];
const UNIT_SIN: number[] = [];
for (let i = 0; i <= FAST_SEGMENTS; i++) {
  const a = (i / FAST_SEGMENTS) * Math.PI * 2;
  UNIT_COS.push(Math.cos(a));
  UNIT_SIN.push(Math.sin(a));
}

/**
 * Draws a crisp filled circle/ellipse using direct GPU triangles (batchFillTriangle),
 * completely bypassing Phaser Graphics' 101-point arc allocation + O(N^2) Earcut triangulation!
 */
export function fillFastEllipse(
  gfx: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  segments: 8 | 12 = 12
): void {
  if (segments === 12) {
    for (let i = 0; i < FAST_SEGMENTS; i++) {
      gfx.fillTriangle(
        cx,
        cy,
        cx + UNIT_COS[i] * rx,
        cy + UNIT_SIN[i] * ry,
        cx + UNIT_COS[i + 1] * rx,
        cy + UNIT_SIN[i + 1] * ry
      );
    }
  } else {
    for (let i = 0; i < 8; i++) {
      const a0 = (i / 8) * Math.PI * 2;
      const a1 = ((i + 1) / 8) * Math.PI * 2;
      gfx.fillTriangle(
        cx,
        cy,
        cx + Math.cos(a0) * rx,
        cy + Math.sin(a0) * ry,
        cx + Math.cos(a1) * rx,
        cy + Math.sin(a1) * ry
      );
    }
  }
}

export function fillFastCircle(
  gfx: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  r: number,
  segments: 8 | 12 = 12
): void {
  fillFastEllipse(gfx, cx, cy, r, r, segments);
}

/**
 * Draws a clean beveled/rounded rectangle using 2 direct quads + 4 corner triangles
 * (0 allocations, 0 Earcut — 100x faster than Phaser's 408-point fillRoundedRect!).
 */
export function fillFastBevelRect(
  gfx: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  w: number,
  h: number,
  bevel: number
): void {
  const b = Math.min(bevel, w * 0.45, h * 0.45);
  if (b <= 0.4) {
    gfx.fillRect(x, y, w, h);
    return;
  }
  // Center cross (2 quads)
  gfx.fillRect(x + b, y, w - b * 2, h);
  gfx.fillRect(x, y + b, b, h - b * 2);
  gfx.fillRect(x + w - b, y + b, b, h - b * 2);
  // 4 beveled corner triangles
  gfx.fillTriangle(x + b, y, x + b, y + b, x, y + b);
  gfx.fillTriangle(x + w - b, y, x + w, y + b, x + w - b, y + b);
  gfx.fillTriangle(x, y + h - b, x + b, y + h - b, x + b, y + h);
  gfx.fillTriangle(x + w - b, y + h - b, x + w, y + h - b, x + w - b, y + h);
}

/**
 * Draws a crisp filled circular sector / hair cap dome using direct triangles (0 Earcut).
 */
export function fillFastDome(
  gfx: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number,
  steps = 7
): void {
  const span = endAngle - startAngle;
  for (let i = 0; i < steps; i++) {
    const a0 = startAngle + (i / steps) * span;
    const a1 = startAngle + ((i + 1) / steps) * span;
    gfx.fillTriangle(
      cx,
      cy,
      cx + Math.cos(a0) * r,
      cy + Math.sin(a0) * r,
      cx + Math.cos(a1) * r,
      cy + Math.sin(a1) * r
    );
  }
}

const KNOWN_PLAYER_PROFILES: Record<string, Omit<PlayerVisualProfile, 'isGoalkeeper'>> = {
  p_casillas:   { jerseyNumber: 1,  skinTone: 0xF3CFA4, hairColor: 0x241A12, hairStyle: 'short', gkJerseyColor: 0x1E824C, gkGloveColor: 0xF5F7FA },
  p_mbappe:     { jerseyNumber: 9,  skinTone: 0xA8724A, hairColor: 0x151210, hairStyle: 'buzz' },
  p_haaland:    { jerseyNumber: 9,  skinTone: 0xFAE0C4, hairColor: 0xE5C158, hairStyle: 'bun' },
  p_vinicius:   { jerseyNumber: 7,  skinTone: 0x7A4B2B, hairColor: 0x120E0C, hairStyle: 'curly' },
  p_modric:     { jerseyNumber: 10, skinTone: 0xF7DAB8, hairColor: 0xB89146, hairStyle: 'swept' },
  p_ramos:      { jerseyNumber: 4,  skinTone: 0xEBC298, hairColor: 0x221710, hairStyle: 'swept' },
  p_neuer:      { jerseyNumber: 1,  skinTone: 0xF9DEC2, hairColor: 0xC8A14D, hairStyle: 'short', gkJerseyColor: 0x1F6FA8, gkGloveColor: 0xFFE066 },
  p_messi:      { jerseyNumber: 10, skinTone: 0xF4D2A8, hairColor: 0x2B1D12, hairStyle: 'short' },
  p_ronaldo:    { jerseyNumber: 7,  skinTone: 0xE8BE92, hairColor: 0x1D1611, hairStyle: 'spiky' },
  p_neymar:     { jerseyNumber: 11, skinTone: 0xD7A476, hairColor: 0x231810, hairStyle: 'spiky' },
  p_pele:       { jerseyNumber: 10, skinTone: 0x8F5B36, hairColor: 0x14100E, hairStyle: 'buzz' },
  p_secret_maradona: { jerseyNumber: 10, skinTone: 0xE2B28A, hairColor: 0x181310, hairStyle: 'curly' },
  p_zidane:     { jerseyNumber: 5,  skinTone: 0xECC49B, hairColor: 0x2A2018, hairStyle: 'buzz' },
  p_ronaldinho: { jerseyNumber: 10, skinTone: 0xB87E50, hairColor: 0x181310, hairStyle: 'curly' },
  p_maldini:    { jerseyNumber: 3,  skinTone: 0xF2CCA2, hairColor: 0x1F1610, hairStyle: 'swept' },
  p_carlos:     { jerseyNumber: 6,  skinTone: 0xA87046, hairColor: 0x14100E, hairStyle: 'buzz' },
  p_yashin:     { jerseyNumber: 1,  skinTone: 0xF5D5B2, hairColor: 0x201812, hairStyle: 'short', gkJerseyColor: 0x16181D, gkGloveColor: 0xD4AF37 },
  p_son:        { jerseyNumber: 7,  skinTone: 0xF6D7B2, hairColor: 0x1A1512, hairStyle: 'swept' },
  p_salah:      { jerseyNumber: 11, skinTone: 0xD4A172, hairColor: 0x161210, hairStyle: 'curly' },
  p_debruyne:   { jerseyNumber: 17, skinTone: 0xFBE0C2, hairColor: 0xD9A84E, hairStyle: 'swept' },
  p_vvd:        { jerseyNumber: 4,  skinTone: 0xC68E5E, hairColor: 0x181310, hairStyle: 'bun' },
  p_saka:       { jerseyNumber: 7,  skinTone: 0x7A4B2A, hairColor: 0x120E0C, hairStyle: 'buzz' },
  p_pedri:      { jerseyNumber: 8,  skinTone: 0xF2CEA6, hairColor: 0x241911, hairStyle: 'short' },
  p_kim:        { jerseyNumber: 3,  skinTone: 0xF4D3AC, hairColor: 0x181411, hairStyle: 'buzz' },
  p_rodri:      { jerseyNumber: 16, skinTone: 0xF1CDA4, hairColor: 0x261B13, hairStyle: 'short' },
  p_bellingham: { jerseyNumber: 5,  skinTone: 0x9E6B43, hairColor: 0x14100E, hairStyle: 'buzz' },
  p_rashford:   { jerseyNumber: 10, skinTone: 0x855331, hairColor: 0x14100E, hairStyle: 'short' },
  p_mount:      { jerseyNumber: 19, skinTone: 0xF6D6B0, hairColor: 0x4A3320, hairStyle: 'swept' },
  p_martinez:   { jerseyNumber: 6,  skinTone: 0xEFC89E, hairColor: 0xB89348, hairStyle: 'short' },
  p_alexander:  { jerseyNumber: 66, skinTone: 0x9B6842, hairColor: 0x161210, hairStyle: 'curly' },
  p_davies:     { jerseyNumber: 19, skinTone: 0x6E4225, hairColor: 0x120E0C, hairStyle: 'buzz' },
  p_havertz:    { jerseyNumber: 29, skinTone: 0xF7D9B6, hairColor: 0x3B2818, hairStyle: 'swept' },
  p_hwang:      { jerseyNumber: 11, skinTone: 0xF3D1AA, hairColor: 0x181310, hairStyle: 'short' },
  p_lee:        { jerseyNumber: 19, skinTone: 0xF7DAB6, hairColor: 0x1F1712, hairStyle: 'swept' },
  p_jung:       { jerseyNumber: 5,  skinTone: 0xF2CFA8, hairColor: 0x1A1410, hairStyle: 'short' },
  p_cho:        { jerseyNumber: 21, skinTone: 0xF7DBB8, hairColor: 0x1B1410, hairStyle: 'spiky', gkJerseyColor: 0xD97724, gkGloveColor: 0xFFD54F },
  p_park:       { jerseyNumber: 23, skinTone: 0xF2CFA8, hairColor: 0x1B1510, hairStyle: 'short' },
  p_hong:       { jerseyNumber: 20, skinTone: 0xF1CEA6, hairColor: 0x1B1510, hairStyle: 'short' },
  p_kwon:       { jerseyNumber: 22, skinTone: 0xF4D3AC, hairColor: 0x221812, hairStyle: 'swept' },
};

const POSITION_DEFAULT_NUMBERS: Record<string, number[]> = {
  GK: [1, 12, 21],
  LB: [3, 12, 20],
  CB: [4, 5, 6, 15, 23],
  RB: [2, 14, 22],
  CDM: [6, 16, 4],
  CM: [8, 14, 18, 24],
  CAM: [10, 17, 19],
  LW: [7, 11, 17],
  RW: [11, 7, 20],
  ST: [9, 10, 11, 18],
};

export function resolvePlayerVisualProfile(
  playerId: string,
  position: string,
  usedNumbers?: Set<number>
): PlayerVisualProfile {
  const cleanId = playerId.includes('_p_')
    ? 'p_' + playerId.split('_p_')[1]
    : playerId;

  const isGK = position === 'GK';
  const known = KNOWN_PLAYER_PROFILES[cleanId];

  let num = known?.jerseyNumber ?? (POSITION_DEFAULT_NUMBERS[position]?.[0] || 9);
  if (usedNumbers) {
    if (usedNumbers.has(num)) {
      const candidates = POSITION_DEFAULT_NUMBERS[position] || [];
      const alt = candidates.find((c) => !usedNumbers.has(c));
      if (alt !== undefined) {
        num = alt;
      } else {
        for (let n = 2; n <= 99; n++) {
          if (!usedNumbers.has(n)) {
            num = n;
            break;
          }
        }
      }
    }
    usedNumbers.add(num);
  }

  // Deterministic fallback traits if unknown player ID
  let hash = 0;
  for (let i = 0; i < cleanId.length; i++) {
    hash = (hash * 31 + cleanId.charCodeAt(i)) | 0;
  }
  hash = Math.abs(hash);

  const fallbackSkins = [0xF5D5B0, 0xECC49A, 0xD6A172, 0x9C6842, 0xF8DEC0];
  const fallbackHairs = [0x1B1410, 0x2C1E14, 0x4A3320, 0xC89B42, 0x14100E];
  const fallbackStyles: HairStyle[] = ['short', 'swept', 'spiky', 'buzz', 'curly'];

  return {
    jerseyNumber: num,
    skinTone: known?.skinTone ?? fallbackSkins[hash % fallbackSkins.length],
    hairColor: known?.hairColor ?? fallbackHairs[(hash >> 3) % fallbackHairs.length],
    hairStyle: known?.hairStyle ?? fallbackStyles[(hash >> 5) % fallbackStyles.length],
    isGoalkeeper: isGK,
    gkJerseyColor: known?.gkJerseyColor ?? (isGK ? 0x27AE60 : undefined),
    gkGloveColor: known?.gkGloveColor ?? (isGK ? 0xF5F7FA : undefined),
  };
}

export interface IsoHumanDrawParams {
  primaryColor: number;
  accentTrim: number;
  shortsColor: number;
  profile: PlayerVisualProfile;
  animPhase: number;
  isMoving: boolean;
  showFrontFace: boolean; // true = show eyes/face; false = turned away (back of head & back number prominent)
}

/**
 * Draws an expressive, detailed athletic footballer with striding legs, swinging arms,
 * collar/kit trim, GK gloves (if GK), hairstyle, and human face — using zero-Earcut GPU primitives!
 */
export function drawDetailedIsoPlayer(
  gfx: Phaser.GameObjects.Graphics,
  params: IsoHumanDrawParams
): void {
  gfx.clear();

  const {
    profile,
    animPhase,
    isMoving,
    showFrontFace,
  } = params;

  const jerseyColor = profile.isGoalkeeper && profile.gkJerseyColor
    ? profile.gkJerseyColor
    : params.primaryColor;
  const trimColor = profile.isGoalkeeper ? 0xFFD54F : params.accentTrim;
  const shortsColor = profile.isGoalkeeper ? 0x1A242F : params.shortsColor;
  const skin = profile.skinTone;
  const hair = profile.hairColor;
  const isGK = Boolean(profile.isGoalkeeper);
  // Goalkeepers always face the field/play so their face and gloves are always visible
  const effectiveFrontFace = showFrontFace || isGK;

  const stride = isMoving ? Math.sin(animPhase * 13) : 0;
  const bounceY = isMoving ? -Math.abs(Math.sin(animPhase * 13)) * 2.4 : 0;
  const leftLegY = stride * 2.6;
  const rightLegY = -stride * 2.6;
  const armSwing = stride * 3.0;

  // ── 1. Athletic Legs, Socks & Cleats ──
  gfx.fillStyle(skin, 1);
  gfx.fillRect(-5.5, -8 + bounceY + leftLegY * 0.4, 3.6, 4);
  gfx.fillRect(1.9, -8 + bounceY + rightLegY * 0.4, 3.6, 4);

  // Team socks with top stripe
  gfx.fillStyle(jerseyColor, 1);
  gfx.fillRect(-5.6, -5 + bounceY + leftLegY * 0.6, 3.8, 4.2);
  gfx.fillRect(1.8, -5 + bounceY + rightLegY * 0.6, 3.8, 4.2);
  gfx.fillStyle(trimColor, 1);
  gfx.fillRect(-5.6, -5 + bounceY + leftLegY * 0.6, 3.8, 1.2);
  gfx.fillRect(1.8, -5 + bounceY + rightLegY * 0.6, 3.8, 1.2);

  // Football cleats with sole studs
  gfx.fillStyle(0x16181D, 1);
  fillFastBevelRect(gfx, -6.4, -1.6 + bounceY + leftLegY * 0.7, 5.2, 2.8, 1.0);
  fillFastBevelRect(gfx, 1.4, -1.6 + bounceY + rightLegY * 0.7, 5.2, 2.8, 1.0);
  gfx.fillStyle(trimColor, 0.9);
  gfx.fillRect(-5.2, -0.9 + bounceY + leftLegY * 0.7, 2.4, 0.9);
  gfx.fillRect(2.6, -0.9 + bounceY + rightLegY * 0.7, 2.4, 0.9);

  // ── 2. Athletic Shorts ──
  gfx.fillStyle(shortsColor, 1);
  fillFastBevelRect(gfx, -6.5, -12.5 + bounceY, 13, 6.2, 1.8);
  gfx.fillStyle(trimColor, 0.85);
  gfx.fillRect(-6.3, -12 + bounceY, 1.1, 5.0);
  gfx.fillRect(5.2, -12 + bounceY, 1.1, 5.0);

  // ── 3. Back Arm (drawn behind torso for 3D depth) ──
  gfx.fillStyle(jerseyColor, 1);
  fillFastBevelRect(gfx, -10.2, -22.5 + bounceY - armSwing * 0.45, 3.6, 6.2, 1.2);
  gfx.fillStyle(skin, 1);
  gfx.fillRect(-9.9, -16.8 + bounceY - armSwing * 0.55, 2.8, 3.8);
  if (isGK && profile.gkGloveColor) {
    gfx.fillStyle(0xD4AF37, 1);
    gfx.fillRect(-10.2, -14.2 + bounceY - armSwing * 0.55, 3.4, 1.5);
    gfx.fillStyle(profile.gkGloveColor, 1);
    fillFastCircle(gfx, -8.6, -12.0 + bounceY - armSwing * 0.6, 2.8, 8);
  } else {
    gfx.fillStyle(skin, 1);
    fillFastCircle(gfx, -8.3, -12.4 + bounceY - armSwing * 0.6, 1.8, 8);
  }

  // ── 4. Jersey Torso & Kit Details ──
  gfx.fillStyle(jerseyColor, 1);
  fillFastBevelRect(gfx, -7.4, -24.2 + bounceY, 14.8, 12.8, 2.8);

  // Subtle darker side shading for 3D cylindrical torso volume
  gfx.fillStyle(0x000000, 0.16);
  gfx.fillRect(-7.2, -23.2 + bounceY, 3.0, 11.0);

  // Shoulder stripes
  gfx.fillStyle(trimColor, 0.95);
  gfx.fillRect(-7.0, -24.0 + bounceY, 4.2, 1.6);
  gfx.fillRect(2.8, -24.0 + bounceY, 4.2, 1.6);

  if (effectiveFrontFace) {
    // V-Neck collar & club crest badge on chest
    gfx.fillStyle(trimColor, 1);
    gfx.fillTriangle(-2.6, -24.0 + bounceY, 2.6, -24.0 + bounceY, 0, -20.2 + bounceY);
    gfx.fillStyle(0xFFD54F, 1);
    gfx.fillRect(2.6, -21.2 + bounceY, 2.2, 2.2);
  } else {
    // Back collar band & subtle number plate contrast so back number pops!
    gfx.fillStyle(trimColor, 0.95);
    gfx.fillRect(-3.2, -24.1 + bounceY, 6.4, 1.5);
    gfx.fillStyle(0x000000, 0.22);
    fillFastBevelRect(gfx, -5.0, -22.0 + bounceY, 10.0, 9.2, 1.6);
  }

  // ── 5. Front Arm (drawn in front of torso) ──
  gfx.fillStyle(jerseyColor, 1);
  fillFastBevelRect(gfx, 6.5, -22.5 + bounceY + armSwing * 0.45, 3.6, 6.2, 1.2);
  gfx.fillStyle(skin, 1);
  gfx.fillRect(6.9, -16.8 + bounceY + armSwing * 0.55, 2.8, 3.8);
  if (isGK && profile.gkGloveColor) {
    gfx.fillStyle(0xD4AF37, 1);
    gfx.fillRect(6.7, -14.2 + bounceY + armSwing * 0.55, 3.4, 1.5);
    gfx.fillStyle(profile.gkGloveColor, 1);
    fillFastCircle(gfx, 8.5, -12.0 + bounceY + armSwing * 0.6, 2.8, 8);
  } else {
    gfx.fillStyle(skin, 1);
    fillFastCircle(gfx, 8.3, -12.4 + bounceY + armSwing * 0.6, 1.8, 8);
  }

  // ── 6. Neck, Head, Facial Features & Hairstyle ──
  gfx.fillStyle(skin, 1);
  gfx.fillRect(-2.2, -26.5 + bounceY, 4.4, 3.2);
  // Ears
  gfx.fillRect(-7.6, -31.6 + bounceY, 1.8, 2.4);
  gfx.fillRect(5.8, -31.6 + bounceY, 1.8, 2.4);
  // Head circle (12-triangle fan: crisp & fast!)
  fillFastCircle(gfx, 0, -31.0 + bounceY, 6.8, 12);

  if (effectiveFrontFace) {
    const fx = 1.0;
    // Eyebrows
    gfx.fillStyle(hair, 0.95);
    gfx.fillRect(fx - 3.7, -33.0 + bounceY, 2.5, 1.05);
    gfx.fillRect(fx + 1.2, -33.0 + bounceY, 2.5, 1.05);

    // Eyes (sclera + dark pupils)
    gfx.fillStyle(0xFFFFFF, 0.98);
    gfx.fillRect(fx - 3.5, -31.7 + bounceY, 2.3, 1.9);
    gfx.fillRect(fx + 1.2, -31.7 + bounceY, 2.3, 1.9);
    gfx.fillStyle(0x14151A, 1);
    gfx.fillRect(fx - 2.6, -31.5 + bounceY, 1.4, 1.5);
    gfx.fillRect(fx + 1.9, -31.5 + bounceY, 1.4, 1.5);

    // Subtle nose & athletic mouth
    gfx.fillStyle(0x000000, 0.18);
    gfx.fillTriangle(fx, -30.6 + bounceY, fx - 0.8, -28.7 + bounceY, fx + 0.9, -28.7 + bounceY);
    gfx.fillStyle(0x8E4A3B, 0.9);
    gfx.fillRect(fx - 1.5, -27.6 + bounceY, 3.2, 1.05);
  } else {
    // 3/4 Side-Back Profile: still show side eye, brow, nose & ear so no player ever looks faceless!
    gfx.fillStyle(hair, 0.92);
    gfx.fillRect(2.4, -32.8 + bounceY, 2.4, 1.0);
    gfx.fillStyle(0xFFFFFF, 0.96);
    gfx.fillRect(2.6, -31.5 + bounceY, 2.1, 1.7);
    gfx.fillStyle(0x14151A, 1);
    gfx.fillRect(3.4, -31.3 + bounceY, 1.2, 1.4);
    gfx.fillStyle(0x8E4A3B, 0.85);
    gfx.fillRect(2.6, -27.8 + bounceY, 2.0, 0.95);
  }

  // Hairstyle rendering
  drawHairStyle(gfx, 0, -31.0 + bounceY, 6.8, hair, profile.hairStyle, !effectiveFrontFace);
}

function drawHairStyle(
  gfx: Phaser.GameObjects.Graphics,
  hx: number,
  hy: number,
  r: number,
  hairColor: number,
  style: HairStyle,
  isBackOfHead: boolean
): void {
  gfx.fillStyle(hairColor, 1);

  if (isBackOfHead) {
    // Back-3/4 hair crown & nape taper (leaves right-side profile face & ears uncovered!)
    fillFastDome(gfx, hx - 0.5, hy - 1.1, r + 0.3, Math.PI * 0.84, Math.PI * 2.12, 8);
    fillFastBevelRect(gfx, hx - r * 0.88, hy - 2.2, r * 1.12, r * 0.82, 1.8);
  } else {
    fillFastDome(gfx, hx - 0.3, hy - 1.5, r + 0.3, Math.PI * 0.90, Math.PI * 2.06, 7);
    gfx.fillRect(hx - r * 0.92, hy - 2.4, 2.0, 3.2);
  }

  if (style === 'spiky') {
    gfx.fillTriangle(hx - 4, hy - r + 1, hx - 1, hy - r - 3.2, hx + 1, hy - r + 1);
    gfx.fillTriangle(hx - 1, hy - r + 1, hx + 2.2, hy - r - 3.6, hx + 4.5, hy - r + 1);
  } else if (style === 'curly') {
    fillFastCircle(gfx, hx - 4.0, hy - r + 1.5, 2.6, 8);
    fillFastCircle(gfx, hx, hy - r - 0.3, 2.9, 8);
    fillFastCircle(gfx, hx + 4.0, hy - r + 1.5, 2.6, 8);
  } else if (style === 'bun') {
    fillFastCircle(gfx, hx - 2.5, hy - r - 1.8, 2.5, 8);
  } else if (style === 'swept') {
    fillFastEllipse(gfx, hx + 1.4, hy - r + 0.6, 4.2, 1.7, 8);
  }

  // Subtle hair shine
  gfx.fillStyle(0xFFFFFF, 0.14);
  gfx.fillRect(hx - 0.8, hy - r + 0.8, 3.8, 1.2);
}

/**
 * Draws the On-Pitch Main Referee (주심) or Touchline Assistant Referee (부심)
 */
export function drawDetailedReferee(
  gfx: Phaser.GameObjects.Graphics,
  animPhase: number,
  isMoving: boolean,
  signalState: 'none' | 'whistle' | 'yellow_card' | 'red_card' | 'point_left' | 'point_right',
  isLinesman = false,
  flagUp = false
): void {
  gfx.clear();

  const stride = isMoving ? Math.sin(animPhase * 13) : 0;
  const bounceY = isMoving ? -Math.abs(Math.sin(animPhase * 13)) * 2.2 : 0;
  const skin = 0xF2CEA6;
  const shirtColor = isLinesman ? 0x22252A : 0xDDF02A;
  const trimColor = isLinesman ? 0xDDF02A : 0x16181D;

  // Legs & Black Referee Socks
  gfx.fillStyle(skin, 1);
  gfx.fillRect(-5.2, -8 + bounceY + stride * 1.2, 3.4, 3.8);
  gfx.fillRect(1.8, -8 + bounceY - stride * 1.2, 3.4, 3.8);
  gfx.fillStyle(0x15171C, 1);
  gfx.fillRect(-5.4, -5 + bounceY + stride * 1.6, 3.6, 4.0);
  gfx.fillRect(1.8, -5 + bounceY - stride * 1.6, 3.6, 4.0);
  gfx.fillStyle(0xFFFFFF, 0.9);
  gfx.fillRect(-5.4, -5 + bounceY + stride * 1.6, 3.6, 1.0);
  gfx.fillRect(1.8, -5 + bounceY - stride * 1.6, 3.6, 1.0);
  gfx.fillStyle(0x111114, 1);
  fillFastBevelRect(gfx, -6.0, -1.5 + bounceY + stride * 1.8, 4.8, 2.6, 0.8);
  fillFastBevelRect(gfx, 1.4, -1.5 + bounceY - stride * 1.8, 4.8, 2.6, 0.8);

  // Black Referee Shorts
  gfx.fillStyle(0x15171C, 1);
  fillFastBevelRect(gfx, -6.2, -12.5 + bounceY, 12.4, 6.0, 1.6);

  // Referee Collared Shirt & Pocket
  gfx.fillStyle(shirtColor, 1);
  fillFastBevelRect(gfx, -7.0, -24.0 + bounceY, 14.0, 12.5, 2.6);
  gfx.fillStyle(trimColor, 1);
  gfx.fillTriangle(-2.8, -24.0 + bounceY, 2.8, -24.0 + bounceY, 0, -20.5 + bounceY);
  gfx.fillStyle(0x16181D, 0.85);
  gfx.fillRect(1.8, -21.2 + bounceY, 3.0, 3.4);

  // Whistle lanyard
  gfx.lineStyle(1.0, 0xDCE1E8, 0.9);
  gfx.lineBetween(-1.5, -23.5 + bounceY, 0, -19.0 + bounceY);
  gfx.lineBetween(1.5, -23.5 + bounceY, 0, -19.0 + bounceY);
  gfx.fillStyle(0xE6ECF2, 1);
  gfx.fillRect(-1.1, -19.5 + bounceY, 2.2, 2.2);

  // Left Arm
  gfx.fillStyle(shirtColor, 1);
  if (signalState === 'point_left') {
    gfx.fillRect(-14.5, -23.2 + bounceY, 8.0, 3.2);
    gfx.fillStyle(skin, 1);
    fillFastCircle(gfx, -15.5, -21.6 + bounceY, 1.8, 8);
  } else {
    gfx.fillRect(-9.6, -22.2 + bounceY, 3.2, 6.0);
    gfx.fillStyle(skin, 1);
    gfx.fillRect(-9.4, -16.2 + bounceY, 2.8, 3.8);
  }

  // Right Arm (Yellow card / Red card / Point right / Linesman checkered flag!)
  gfx.fillStyle(shirtColor, 1);
  if (signalState === 'yellow_card' || signalState === 'red_card') {
    gfx.fillRect(5.8, -32.0 + bounceY, 3.2, 9.5);
    gfx.fillStyle(skin, 1);
    fillFastCircle(gfx, 7.4, -33.0 + bounceY, 1.8, 8);
    // Bright Yellow or Crimson Red Card held high!
    gfx.fillStyle(0x1A1A1A, 0.85);
    gfx.fillRect(4.8, -41.9 + bounceY, 6.2, 8.4);
    gfx.fillStyle(signalState === 'red_card' ? 0xEF4444 : 0xFFE600, 1);
    gfx.fillRect(5.3, -41.4 + bounceY, 5.2, 7.4);
  } else if (signalState === 'point_right') {
    gfx.fillRect(6.5, -23.2 + bounceY, 8.0, 3.2);
    gfx.fillStyle(skin, 1);
    fillFastCircle(gfx, 15.5, -21.6 + bounceY, 1.8, 8);
  } else if (isLinesman) {
    const flagArmY = flagUp ? -30.5 : -20.5;
    gfx.fillRect(6.2, flagArmY + bounceY, 3.2, 7.0);
    gfx.fillStyle(skin, 1);
    fillFastCircle(gfx, 7.8, flagArmY + bounceY, 1.7, 8);
    // Linesman Checkered Flag (Red & Gold)
    const poleTopY = flagUp ? flagArmY - 11 + bounceY : flagArmY + 8 + bounceY;
    gfx.lineStyle(1.6, 0xEAECEF, 1);
    gfx.lineBetween(7.8, flagArmY + bounceY, 13.5, poleTopY);
    gfx.fillStyle(0xFF3B30, 1);
    gfx.fillRect(10.5, poleTopY, 6.5, 4.6);
    gfx.fillStyle(0xFFD60A, 1);
    gfx.fillRect(13.7, poleTopY, 3.3, 2.3);
    gfx.fillRect(10.5, poleTopY + 2.3, 3.2, 2.3);
  } else {
    gfx.fillRect(6.4, -22.2 + bounceY, 3.2, 6.0);
    gfx.fillStyle(skin, 1);
    gfx.fillRect(6.6, -16.2 + bounceY, 2.8, 3.8);
  }

  // Head & Face
  gfx.fillStyle(skin, 1);
  gfx.fillRect(-2.0, -26.2 + bounceY, 4.0, 2.8);
  fillFastCircle(gfx, 0, -30.6 + bounceY, 6.4, 12);
  // Eyes
  gfx.fillStyle(0xFFFFFF, 0.95);
  gfx.fillRect(-3.0, -31.5 + bounceY, 2.0, 1.7);
  gfx.fillRect(1.0, -31.5 + bounceY, 2.0, 1.7);
  gfx.fillStyle(0x161618, 1);
  gfx.fillRect(-2.4, -31.3 + bounceY, 1.2, 1.3);
  gfx.fillRect(1.5, -31.3 + bounceY, 1.2, 1.3);
  // Silver whistle in mouth when blowing whistle!
  if (signalState === 'whistle') {
    gfx.fillStyle(0xE8EEF5, 1);
    gfx.fillRect(-1.2, -28.0 + bounceY, 3.4, 2.0);
  }
  // Hair
  drawHairStyle(gfx, 0, -30.6 + bounceY, 6.4, 0x241B14, 'short', false);
}

export type SpectatorSeatTier = 'general' | 'club' | 'vip';

/**
 * Draws ONE realistic individual stadium spectator (1 seat + 1 torso/shoulders + arms/scarf + 1 head + hair/cap).
 * Supports 3 distinct stadium seating tiers: 'general' (일반좌석), 'club' (중간석), and 'vip' (VIP석).
 * Strictly uses direct fillRect / fillTriangle primitives (0 allocations, 0 Earcut) so hundreds of fans render instantly!
 */
export function drawIndividualSpectator(
  gfx: Phaser.GameObjects.Graphics,
  sx: number,
  sy: number,
  scale: number,
  seed: number,
  tier: SpectatorSeatTier = 'general'
): void {
  const generalPalette = [
    0x245484, // Home Royal Blue
    0x2E6BE6, // Bright Supporter Blue
    0xC9302C, // Away Crimson Red
    0xF4F4F6, // Classic White Kit
    0xD4AF37, // Gold Supporter Kit
    0x2ECC71, // Emerald Kit
    0x2C3E50, // Navy Jacket
    0xE67E22, // Orange Jersey
  ];
  const clubPalette = [
    0x213957, // Deep Navy Jacket
    0x245484, // Royal Blue Polo
    0xECEFF4, // Crisp White Polo
    0xB89B68, // Champagne Knit
    0x3B4657, // Charcoal Slate
    0xA83232, // Burgundy Club Polo
  ];
  const vipPalette = [
    0x1E222B, // Tailored Tuxedo Charcoal
    0x18263A, // Midnight Navy Blazer
    0xE8DEC8, // Champagne Cream Jacket
    0x5C1F2E, // Royal Burgundy Suit
    0x2D241E, // Espresso Tailored Suit
  ];
  const skinPalette = [0xF6D7B2, 0xEAC096, 0xD29B6E, 0x8D5A36];
  const hairPalette = [0x181310, 0x2F2015, 0x5A3E28, 0xC89D46, 0x1E3A5F];

  const h = Math.abs(seed | 0);
  const palette = tier === 'vip' ? vipPalette : tier === 'club' ? clubPalette : generalPalette;
  const shirtColor = palette[h % palette.length];
  const skinColor = skinPalette[(h >> 3) % skinPalette.length];
  const hairColor = hairPalette[(h >> 5) % hairPalette.length];
  const poseRoll = (h >> 7) % 5; // 0..2 seated, 3 one-arm cheer, 4 two-arm scarf (general only)

  // 1. Tier-Specific Stadium Seat Design
  if (tier === 'vip') {
    // Wide dark-gold armchair outer shell + plush velvet burgundy seat + gold armrests
    gfx.fillStyle(0x7A5A1C, 0.98);
    fillFastBevelRect(gfx, sx - 5.2 * scale, sy - 7.8 * scale, 10.4 * scale, 7.6 * scale, 1.8 * scale);
    gfx.fillStyle(0x6B1A2B, 0.98);
    fillFastBevelRect(gfx, sx - 4.3 * scale, sy - 7.0 * scale, 8.6 * scale, 6.4 * scale, 1.4 * scale);
    // Gold headrests & armrests
    gfx.fillStyle(0xD4AF37, 0.94);
    gfx.fillRect(sx - 5.3 * scale, sy - 3.6 * scale, 1.4 * scale, 3.6 * scale);
    gfx.fillRect(sx + 3.9 * scale, sy - 3.6 * scale, 1.4 * scale, 3.6 * scale);
    gfx.fillRect(sx - 3.0 * scale, sy - 7.8 * scale, 6.0 * scale, 1.1 * scale);
  } else if (tier === 'club') {
    // Padded royal-navy club bucket seat with silver-grey rim
    gfx.fillStyle(0x1E3A5F, 0.96);
    fillFastBevelRect(gfx, sx - 4.4 * scale, sy - 7.2 * scale, 8.8 * scale, 7.0 * scale, 1.4 * scale);
    gfx.fillStyle(0xC8D2DF, 0.85);
    gfx.fillRect(sx - 3.6 * scale, sy - 7.2 * scale, 7.2 * scale, 1.0 * scale);
  } else {
    // Standard stadium plastic seat (일반좌석)
    gfx.fillStyle(0x273447, 0.94);
    gfx.fillRect(sx - 4.0 * scale, sy - 6.8 * scale, 8.0 * scale, 6.6 * scale);
  }

  // 2. Seated Legs / Lap
  gfx.fillStyle(tier === 'vip' ? 0x12151C : 0x1F242D, 0.96);
  gfx.fillRect(sx - 3.0 * scale, sy - 1.5 * scale, 2.6 * scale, 2.8 * scale);
  gfx.fillRect(sx + 0.4 * scale, sy - 1.5 * scale, 2.6 * scale, 2.8 * scale);

  // 3. Individual Torso & Beveled Shoulders (1 body = 1 person!)
  gfx.fillStyle(shirtColor, 1);
  fillFastBevelRect(gfx, sx - 3.6 * scale, sy - 7.4 * scale, 7.2 * scale, 6.4 * scale, 1.4 * scale);
  if (tier === 'vip') {
    // Crisp white dress shirt V + gold/silk tie accent
    gfx.fillStyle(0xF8FAFC, 0.92);
    gfx.fillTriangle(
      sx - 1.5 * scale, sy - 7.3 * scale,
      sx + 1.5 * scale, sy - 7.3 * scale,
      sx, sy - 4.6 * scale
    );
    gfx.fillStyle(0xD4AF37, 0.95);
    gfx.fillRect(sx - 0.45 * scale, sy - 6.6 * scale, 0.9 * scale, 2.2 * scale);
  } else {
    // Collar V-trim
    gfx.fillStyle(0xFFFFFF, 0.45);
    gfx.fillTriangle(
      sx - 1.3 * scale, sy - 7.3 * scale,
      sx + 1.3 * scale, sy - 7.3 * scale,
      sx, sy - 5.4 * scale
    );
  }

  // 4. Arms & Tier-Appropriate Posture
  if (tier === 'general' && poseRoll === 4) {
    gfx.fillStyle(shirtColor, 1);
    gfx.fillRect(sx - 4.8 * scale, sy - 11.8 * scale, 1.6 * scale, 5.2 * scale);
    gfx.fillRect(sx + 3.2 * scale, sy - 11.8 * scale, 1.6 * scale, 5.2 * scale);
    const scarfColor = (h % 2 === 0) ? 0xD4AF37 : 0x2E6BE6;
    gfx.fillStyle(scarfColor, 0.96);
    gfx.fillRect(sx - 5.2 * scale, sy - 13.6 * scale, 10.4 * scale, 2.1 * scale);
    gfx.fillStyle(0xFFFFFF, 0.9);
    gfx.fillRect(sx - 1.6 * scale, sy - 13.6 * scale, 3.2 * scale, 2.1 * scale);
  } else if (tier !== 'vip' && poseRoll === 3) {
    gfx.fillStyle(shirtColor, 1);
    gfx.fillRect(sx - 4.7 * scale, sy - 6.8 * scale, 1.5 * scale, 4.2 * scale);
    gfx.fillRect(sx + 3.2 * scale, sy - 11.4 * scale, 1.6 * scale, 5.0 * scale);
    gfx.fillStyle(skinColor, 1);
    gfx.fillRect(sx + 3.2 * scale, sy - 12.6 * scale, 1.6 * scale, 1.5 * scale);
  } else if (tier === 'vip' && poseRoll === 3) {
    // Composed VIP clap / slight celebratory toast raise
    gfx.fillStyle(shirtColor, 1);
    gfx.fillRect(sx - 4.8 * scale, sy - 6.8 * scale, 1.5 * scale, 4.2 * scale);
    gfx.fillRect(sx + 3.3 * scale, sy - 8.8 * scale, 1.5 * scale, 4.0 * scale);
    gfx.fillStyle(0xFDE68A, 0.95);
    gfx.fillRect(sx + 3.6 * scale, sy - 10.4 * scale, 1.1 * scale, 1.8 * scale);
  } else {
    gfx.fillStyle(shirtColor, 1);
    gfx.fillRect(sx - 4.7 * scale, sy - 6.8 * scale, 1.5 * scale, 4.2 * scale);
    gfx.fillRect(sx + 3.2 * scale, sy - 6.8 * scale, 1.5 * scale, 4.2 * scale);
  }

  // 5. Single Neck & Single Rounded Head + Hair / Supporter Cap
  gfx.fillStyle(skinColor, 1);
  gfx.fillRect(sx - 1.0 * scale, sy - 8.6 * scale, 2.0 * scale, 1.5 * scale);
  fillFastCircle(gfx, sx, sy - 10.2 * scale, 2.5 * scale, 8);

  // Subtle Eyes
  gfx.fillStyle(0x18181A, 0.78);
  gfx.fillRect(sx - 1.2 * scale, sy - 10.5 * scale, 0.75 * scale, 0.75 * scale);
  gfx.fillRect(sx + 0.45 * scale, sy - 10.5 * scale, 0.75 * scale, 0.75 * scale);

  // Hair Crown & Optional Supporter Cap Visor (general fans only)
  gfx.fillStyle(hairColor, 1);
  fillFastDome(gfx, sx, sy - 10.5 * scale, 2.6 * scale, Math.PI * 0.9, Math.PI * 2.1, 5);
  if (tier === 'general' && (h % 7) === 0) {
    gfx.fillRect(sx - 2.2 * scale, sy - 11.2 * scale, 4.8 * scale, 0.9 * scale);
  }
}

/**
 * Draws a 2026 FIFA World Cup official match ball ("adidas Trionda" style):
 * white pearl sphere with 3 swirling host-nation wave panels (Canada Red, Mexico Green, USA Blue)
 * meeting at a central champagne-gold triangle, plus a Trionda Final (Gold/Black/Crimson) edition
 * when Golden Ball Easter Egg mode is active. Uses zero-Earcut GPU primitives.
 */
export function drawWorldCup2026Ball(
  gfx: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  radius: number,
  rotation = 0,
  isGolden = false
): void {
  if (isGolden) {
    // Soft golden halo
    gfx.fillStyle(0xFFD54F, 0.28);
    fillFastCircle(gfx, cx, cy, radius + Math.max(2.8, radius * 0.34), 12);
    // Deep bronze rim
    gfx.fillStyle(0x6E4D0D, 0.96);
    fillFastCircle(gfx, cx, cy, radius + Math.max(1.0, radius * 0.11), 12);
    // Gleaming metallic gold sphere base
    gfx.fillStyle(0xF6C945, 1);
    fillFastCircle(gfx, cx, cy, radius, 12);
  } else {
    // Crisp dark outer edge
    gfx.fillStyle(0x161B24, 0.94);
    fillFastCircle(gfx, cx, cy, radius + Math.max(0.85, radius * 0.10), 12);
    // Pearl-white matte sphere base
    gfx.fillStyle(0xF8F9FB, 1);
    fillFastCircle(gfx, cx, cy, radius, 12);
  }

  // Subtle lower-right 3D spherical shading
  gfx.fillStyle(isGolden ? 0xC89B22 : 0xDDE3EC, 0.38);
  fillFastCircle(gfx, cx + radius * 0.14, cy + radius * 0.14, radius * 0.78, 12);

  const pt = (rFrac: number, ang: number) => ({
    x: cx + Math.cos(ang) * radius * rFrac,
    y: cy + Math.sin(ang) * radius * rFrac,
  });

  const waveThemes = isGolden
    ? [
        { primary: 0x181B22, bright: 0x323744 }, // Trionda Final Obsidian
        { primary: 0xC81E2B, bright: 0xEB3B4A }, // Imperial Crimson
        { primary: 0x8F5E12, bright: 0xB87E1E }, // Burnished Bronze
      ]
    : [
        { primary: 0xDF1B2E, bright: 0xFF4757 }, // Canada Red Wave
        { primary: 0x00944D, bright: 0x1CC470 }, // Mexico Emerald Green Wave
        { primary: 0x1453C8, bright: 0x367BFF }, // USA Royal Blue Wave
      ];

  const stepAng = (Math.PI * 2) / 3;

  // 3 swirling host-nation wave panels ("Tri-Onda")
  for (let i = 0; i < 3; i++) {
    const a0 = rotation + i * stepAng;
    const theme = waveThemes[i];

    const pInner = pt(0.24, a0);
    const pS1 = pt(0.56, a0 - 0.14);
    const pS2 = pt(0.64, a0 + 0.48);
    const pE1 = pt(0.92, a0 + 0.12);
    const pE2 = pt(0.94, a0 + 0.52);
    const pE3 = pt(0.91, a0 + 0.86);

    gfx.fillStyle(theme.primary, 0.96);
    gfx.fillTriangle(pInner.x, pInner.y, pS1.x, pS1.y, pS2.x, pS2.y);
    gfx.fillTriangle(pS1.x, pS1.y, pE1.x, pE1.y, pE2.x, pE2.y);
    gfx.fillTriangle(pS1.x, pS1.y, pE2.x, pE2.y, pS2.x, pS2.y);
    gfx.fillTriangle(pS2.x, pS2.y, pE2.x, pE2.y, pE3.x, pE3.y);

    // Bright dynamic wave ribbon inside each host panel
    const pB0 = pt(0.32, a0 + 0.10);
    const pB1 = pt(0.66, a0 + 0.16);
    const pB2 = pt(0.86, a0 + 0.48);
    const pB3 = pt(0.60, a0 + 0.44);
    gfx.fillStyle(theme.bright, 0.92);
    gfx.fillTriangle(pB0.x, pB0.y, pB1.x, pB1.y, pB2.x, pB2.y);
    gfx.fillTriangle(pB0.x, pB0.y, pB2.x, pB2.y, pB3.x, pB3.y);

    // Close-up cultural gold emblem pip inside each wave lobe
    if (radius >= 14) {
      const pip = pt(0.72, a0 + 0.42);
      gfx.fillStyle(0xF5D061, 0.92);
      fillFastCircle(gfx, pip.x, pip.y, Math.max(1.1, radius * 0.075), 8);
    }
  }

  // Champagne-gold Tri-Onda seam ribs radiating from central triangle
  gfx.lineStyle(Math.max(0.9, radius * 0.085), isGolden ? 0xFFE699 : 0xD4AF37, 0.96);
  for (let i = 0; i < 3; i++) {
    const a0 = rotation + i * stepAng;
    const g0 = pt(0.24, a0);
    const g1 = pt(0.60, a0 + 0.04);
    const g2 = pt(0.93, a0 + 0.22);
    gfx.lineBetween(g0.x, g0.y, g1.x, g1.y);
    gfx.lineBetween(g1.x, g1.y, g2.x, g2.y);
  }

  // Central unified host-nations triangle (champagne-gold frame + bright pearl core)
  const o0 = pt(0.30, rotation);
  const o1 = pt(0.30, rotation + stepAng);
  const o2 = pt(0.30, rotation + stepAng * 2);
  gfx.fillStyle(isGolden ? 0xFFF3B0 : 0xD4AF37, 0.98);
  gfx.fillTriangle(o0.x, o0.y, o1.x, o1.y, o2.x, o2.y);

  const i0 = pt(0.17, rotation);
  const i1 = pt(0.17, rotation + stepAng);
  const i2 = pt(0.17, rotation + stepAng * 2);
  gfx.fillStyle(isGolden ? 0xFFF7CC : 0xFFFFFF, 1);
  gfx.fillTriangle(i0.x, i0.y, i1.x, i1.y, i2.x, i2.y);

  // Specular 3D shine
  gfx.fillStyle(isGolden ? 0xFFF9D6 : 0xFFFFFF, 0.85);
  fillFastCircle(gfx, cx - radius * 0.27, cy - radius * 0.29, radius * 0.19, 8);
}

export type SecurityGuardPose = 'guard' | 'chase' | 'hold';

/**
 * Draws a stadium tunnel Security Guard wearing a hi-vis neon-yellow vest with
 * high-contrast chest backing for the English "SECURITY" vest text, tactical cap, and radio earpiece.
 * Strictly uses zero-Earcut GPU primitives.
 */
export function drawSecurityGuard(
  gfx: Phaser.GameObjects.Graphics,
  animPhase: number,
  isMoving: boolean,
  pose: SecurityGuardPose = 'guard'
): void {
  gfx.clear();

  const stride = isMoving ? Math.sin(animPhase * 15) : 0;
  const legSwing = stride * 4.0;
  const armSwing = stride * 3.4;
  const bounceY = isMoving ? -Math.abs(stride) * 2.2 : 0;

  // Ground shadow
  gfx.fillStyle(0x101417, 0.45);
  fillFastEllipse(gfx, 0, 6, 13, 6.2, 8);

  // Legs & tactical boots
  gfx.fillStyle(0x19202D, 1);
  gfx.fillRect(-5.0, -9.5 + bounceY + legSwing * 0.5, 4.0, 12.2 - legSwing * 0.2);
  gfx.fillRect(1.0, -9.5 + bounceY - legSwing * 0.5, 4.0, 12.2 + legSwing * 0.2);
  gfx.fillStyle(0x111318, 1);
  fillFastBevelRect(gfx, -5.6, 1.5 + bounceY + legSwing * 0.65, 5.2, 3.6, 1.0);
  fillFastBevelRect(gfx, 0.4, 1.5 + bounceY - legSwing * 0.65, 5.2, 3.6, 1.0);

  // Dark long-sleeve tactical shirt torso
  gfx.fillStyle(0x18202C, 1);
  fillFastBevelRect(gfx, -7.8, -23.5 + bounceY, 15.6, 15.0, 2.2);

  // Hi-vis neon-yellow Security Vest
  gfx.fillStyle(0xDDF438, 1);
  fillFastBevelRect(gfx, -7.2, -23.0 + bounceY, 14.4, 13.8, 1.8);

  // Silver reflective horizontal stripes on vest
  gfx.fillStyle(0xE8EEF5, 0.94);
  gfx.fillRect(-7.0, -12.6 + bounceY, 14.0, 1.8);
  gfx.fillRect(-7.0, -22.2 + bounceY, 14.0, 1.4);

  // Dark navy chest plate backing for English "SECURITY" text
  gfx.fillStyle(0x101620, 0.98);
  fillFastBevelRect(gfx, -7.5, -20.6 + bounceY, 15.0, 7.2, 1.1);

  // Left-shoulder radio microphone + green status LED
  gfx.fillStyle(0x141820, 1);
  gfx.fillRect(-6.8, -24.2 + bounceY, 3.0, 3.2);
  gfx.fillStyle(0x34D399, 1);
  fillFastCircle(gfx, -5.3, -23.0 + bounceY, 0.9, 8);

  // Arms by pose ('guard' | 'chase' | 'hold')
  const skin = 0xEBBF94;
  gfx.fillStyle(0x18202C, 1);
  if (pose === 'hold') {
    // Reaching inward to restrain the invader
    gfx.fillRect(-10.8, -22.2 + bounceY, 3.6, 8.2);
    gfx.fillRect(7.2, -22.2 + bounceY, 3.6, 8.2);
    gfx.fillStyle(skin, 1);
    fillFastCircle(gfx, -9.0, -13.2 + bounceY, 2.0, 8);
    fillFastCircle(gfx, 9.0, -13.2 + bounceY, 2.0, 8);
  } else if (pose === 'chase') {
    // Vigorous sprint swing with forward grabbing reach
    gfx.fillRect(-10.2, -22.6 + bounceY - armSwing * 0.7, 3.2, 8.0);
    gfx.fillRect(7.0, -24.2 + bounceY + armSwing * 0.7, 3.2, 9.0);
    gfx.fillStyle(skin, 1);
    fillFastCircle(gfx, -8.6, -14.2 + bounceY - armSwing * 0.7, 1.9, 8);
    fillFastCircle(gfx, 8.6, -15.0 + bounceY + armSwing * 0.7, 1.9, 8);
  } else {
    // Steady guard stance at entrance posts
    gfx.fillRect(-10.4, -22.0 + bounceY, 3.0, 8.2);
    gfx.fillRect(7.4, -22.0 + bounceY, 3.0, 8.2);
    gfx.fillStyle(skin, 1);
    fillFastCircle(gfx, -8.9, -13.4 + bounceY, 1.9, 8);
    fillFastCircle(gfx, 8.9, -13.4 + bounceY, 1.9, 8);
  }

  // Neck & head
  gfx.fillStyle(skin, 1);
  gfx.fillRect(-2.1, -26.2 + bounceY, 4.2, 2.9);
  fillFastCircle(gfx, 0, -30.8 + bounceY, 6.4, 12);

  // Dark tactical sunglasses
  gfx.fillStyle(0x101318, 0.96);
  gfx.fillRect(-4.6, -32.2 + bounceY, 3.8, 2.2);
  gfx.fillRect(0.8, -32.2 + bounceY, 3.8, 2.2);
  gfx.fillRect(-1.0, -31.8 + bounceY, 2.0, 0.9);

  // Coiled radio earpiece on right ear
  gfx.lineStyle(1.2, 0xCBD5E1, 0.9);
  gfx.lineBetween(5.4, -30.2 + bounceY, 6.6, -24.6 + bounceY);

  // Security tactical peaked cap & silver badge
  gfx.fillStyle(0x121824, 1);
  fillFastDome(gfx, 0, -32.2 + bounceY, 6.7, Math.PI, Math.PI * 2, 8);
  gfx.fillStyle(0x0A0E16, 1);
  fillFastBevelRect(gfx, -5.8, -33.2 + bounceY, 11.6, 2.2, 0.8);
  gfx.fillStyle(0xCBD5E1, 0.95);
  fillFastCircle(gfx, 0, -35.2 + bounceY, 1.3, 8);
}

/**
 * Draws an excited pitch-invading spectator wearing a red hoodie & gold scarf,
 * arms waving wildly while sprinting or held down once caught.
 * Strictly uses zero-Earcut GPU primitives.
 */
export function drawPitchInvader(
  gfx: Phaser.GameObjects.Graphics,
  animPhase: number,
  isMoving: boolean,
  isCaught = false
): void {
  gfx.clear();

  const stride = isMoving ? Math.sin(animPhase * 19) : 0;
  const legSwing = stride * 4.6;
  const bounceY = isMoving ? -Math.abs(stride) * 2.8 : 0;

  // Ground shadow
  gfx.fillStyle(0x101417, 0.42);
  fillFastEllipse(gfx, 0, 5.5, 11.5, 5.2, 8);

  // Blue jeans & white sneakers
  gfx.fillStyle(0x2D4B73, 1);
  gfx.fillRect(-4.6, -9.2 + bounceY + legSwing * 0.55, 3.7, 11.4 - legSwing * 0.2);
  gfx.fillRect(0.9, -9.2 + bounceY - legSwing * 0.55, 3.7, 11.4 + legSwing * 0.2);
  gfx.fillStyle(0xF1F5F9, 1);
  fillFastBevelRect(gfx, -5.0, 1.2 + bounceY + legSwing * 0.7, 4.6, 3.2, 1.0);
  fillFastBevelRect(gfx, 0.4, 1.2 + bounceY - legSwing * 0.7, 4.6, 3.2, 1.0);

  // Red supporter hoodie torso
  gfx.fillStyle(0xE03A3E, 1);
  fillFastBevelRect(gfx, -6.8, -22.8 + bounceY, 13.6, 14.5, 2.2);

  // Trailing golden fan scarf
  gfx.fillStyle(0xFFD166, 0.96);
  fillFastBevelRect(gfx, -5.2, -23.4 + bounceY, 10.4, 3.2, 1.0);
  const scarfFlutter = isMoving ? Math.sin(animPhase * 14) * 2.2 : 0;
  gfx.fillTriangle(-4.5, -21.0 + bounceY, -1.2, -21.0 + bounceY, -7.8, -11.5 + bounceY + scarfFlutter);

  // Arms: waving wildly above head vs restrained when caught
  const skin = 0xF3CCA4;
  gfx.fillStyle(0xE03A3E, 1);
  if (isCaught) {
    gfx.fillRect(-9.2, -21.2 + bounceY, 2.9, 8.0);
    gfx.fillRect(6.3, -21.2 + bounceY, 2.9, 8.0);
    gfx.fillStyle(skin, 1);
    fillFastCircle(gfx, -7.8, -13.0 + bounceY, 1.8, 8);
    fillFastCircle(gfx, 7.8, -13.0 + bounceY, 1.8, 8);
  } else {
    const waveL = Math.sin(animPhase * 17) * 2.2;
    const waveR = Math.cos(animPhase * 17) * 2.2;
    gfx.fillRect(-9.8, -33.2 + bounceY + waveL, 3.0, 11.4);
    gfx.fillRect(6.8, -33.2 + bounceY + waveR, 3.0, 11.4);
    gfx.fillStyle(skin, 1);
    fillFastCircle(gfx, -8.3, -34.2 + bounceY + waveL, 1.9, 8);
    fillFastCircle(gfx, 8.3, -34.2 + bounceY + waveR, 1.9, 8);
  }

  // Head & shouting expression
  gfx.fillStyle(skin, 1);
  gfx.fillRect(-1.8, -25.4 + bounceY, 3.6, 2.6);
  fillFastCircle(gfx, 0, -29.8 + bounceY, 6.0, 12);

  // Wide eyes
  gfx.fillStyle(0xFFFFFF, 0.96);
  gfx.fillRect(-2.8, -31.0 + bounceY, 1.9, 1.7);
  gfx.fillRect(0.9, -31.0 + bounceY, 1.9, 1.7);
  gfx.fillStyle(0x161618, 1);
  gfx.fillRect(-2.3, -30.7 + bounceY, 1.1, 1.2);
  gfx.fillRect(1.3, -30.7 + bounceY, 1.1, 1.2);

  // Shouting wide-open mouth
  gfx.fillStyle(0x7A1616, 1);
  fillFastEllipse(gfx, 0, -26.8 + bounceY, isCaught ? 1.5 : 2.1, isCaught ? 1.1 : 1.7, 8);

  // Messy dark spiky hair
  gfx.fillStyle(0x241913, 1);
  fillFastDome(gfx, 0, -30.6 + bounceY, 6.1, Math.PI * 0.9, Math.PI * 2.1, 8);
  gfx.fillTriangle(-4.0, -34.8 + bounceY, -1.5, -38.0 + bounceY, 0.5, -35.4 + bounceY);
  gfx.fillTriangle(0.2, -35.6 + bounceY, 2.4, -38.4 + bounceY, 4.4, -34.6 + bounceY);
}
