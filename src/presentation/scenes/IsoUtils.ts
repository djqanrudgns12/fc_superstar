/* ================================================================
   ISOMETRIC UTILITY MODULE
   Conversions, drawing helpers, baked GPU stadium texture, and depth-sorting.
   The game world is a 2D top-down pitch (1600 x 1000 — PITCH_WIDTH x PITCH_HEIGHT).
   Rendering converts world coordinates to isometric screen coords.
   ================================================================ */

import Phaser from 'phaser';
import {
  PITCH_WIDTH,
  PITCH_HEIGHT,
  PITCH_HALF_W,
  PITCH_HALF_H,
  ISO_COS30,
  ISO_SIN30,
  CENTER_CIRCLE_RADIUS,
  PENALTY_AREA_WIDTH,
  PENALTY_AREA_HEIGHT,
  PENALTY_AREA_Y_MIN,
  GOAL_AREA_WIDTH,
  GOAL_AREA_HEIGHT,
  GOAL_AREA_Y_MIN,
  GOAL_DEPTH,
  GOAL_Y_MIN,
  GOAL_Y_MAX,
  CORNER_ARC_RADIUS,
  PENALTY_SPOT_DISTANCE,
} from '../../infrastructure/config/game-config';
import { drawIndividualSpectator, fillFastCircle, fillFastEllipse, fillFastBevelRect } from './PlayerAppearance';
import type { StadiumTimeOfDay } from '../../shared/types/index';

// ── Coordinate Conversion ──

/**
 * Convert world (top-down 2D) coordinates to isometric screen coordinates.
 * We center the conversion so that the pitch center maps to screen (0,0).
 */
export function worldToIso(wx: number, wy: number): { x: number; y: number } {
  const cx = wx - PITCH_HALF_W;
  const cy = wy - PITCH_HALF_H;
  return {
    x: (cx - cy) * ISO_COS30,
    y: (cx + cy) * ISO_SIN30,
  };
}

/**
 * Convert isometric screen coordinates back to world (top-down 2D) coordinates.
 */
export function isoToWorld(ix: number, iy: number): { x: number; y: number } {
  const sum = iy / ISO_SIN30;
  const diff = ix / ISO_COS30;
  const cx = (sum + diff) / 2;
  const cy = (sum - diff) / 2;
  return {
    x: cx + PITCH_HALF_W,
    y: cy + PITCH_HALF_H,
  };
}

/**
 * Depth sort value from world Y coordinate.
 * Higher world-Y renders in front.
 */
export function depthFromWorld(wx: number, wy: number): number {
  return wy * 10 + wx * 0.01;
}

// Single source of truth for the 4 ring asphalt avenues surrounding the stadium block.
// Inner continuous stadium sidewalk/plaza occupies [-460 .. 2060] x [-460 .. 1460].
export const STADIUM_ROADS = {
  aveW: 150,
  nRoadY: -610, // Asphalt Y: [-610 .. -460]
  sRoadY: 1460, // Asphalt Y: [1460 .. 1610]
  wRoadX: -610, // Asphalt X: [-610 .. -460]
  eRoadX: 2060, // Asphalt X: [2060 .. 2210]
  horizMinX: -1450,
  horizMaxX: 2950,
  vertMinY: -1350,
  vertMaxY: 2250,
} as const;

// ── Lightweight Native Canvas2D Adapter for Crisp Single-Quad Stadium Baking ──

function hexToRgba(hex: number, alpha: number): string {
  const r = (hex >> 16) & 0xff;
  const g = (hex >> 8) & 0xff;
  const b = hex & 0xff;
  return `rgba(${r},${g},${b},${alpha})`;
}

class Canvas2DGraphicsAdapter {
  private ctx: CanvasRenderingContext2D;

  constructor(ctx: CanvasRenderingContext2D) {
    this.ctx = ctx;
    this.ctx.lineCap = 'round';
    this.ctx.lineJoin = 'round';
  }

  fillStyle(color: number, alpha = 1.0) {
    this.ctx.fillStyle = hexToRgba(color, alpha);
  }

  lineStyle(lineWidth: number, color: number, alpha = 1.0) {
    this.ctx.lineWidth = lineWidth;
    this.ctx.strokeStyle = hexToRgba(color, alpha);
  }

  fillRect(x: number, y: number, w: number, h: number) {
    this.ctx.fillRect(x, y, w, h);
  }

  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
    this.ctx.beginPath();
    this.ctx.moveTo(x0, y0);
    this.ctx.lineTo(x1, y1);
    this.ctx.lineTo(x2, y2);
    this.ctx.closePath();
    this.ctx.fill();
  }

  lineBetween(x1: number, y1: number, x2: number, y2: number) {
    this.ctx.beginPath();
    this.ctx.moveTo(x1, y1);
    this.ctx.lineTo(x2, y2);
    this.ctx.stroke();
  }

  beginPath() {
    this.ctx.beginPath();
  }

  moveTo(x: number, y: number) {
    this.ctx.moveTo(x, y);
  }

  lineTo(x: number, y: number) {
    this.ctx.lineTo(x, y);
  }

  closePath() {
    this.ctx.closePath();
  }

  fillPath() {
    this.ctx.fill();
  }

  strokePath() {
    this.ctx.stroke();
  }

  fillCircle(x: number, y: number, r: number) {
    this.ctx.beginPath();
    this.ctx.arc(x, y, r, 0, Math.PI * 2);
    this.ctx.fill();
  }

  strokeCircle(x: number, y: number, r: number) {
    this.ctx.beginPath();
    this.ctx.arc(x, y, r, 0, Math.PI * 2);
    this.ctx.stroke();
  }

  arc(x: number, y: number, r: number, startAngle: number, endAngle: number, anticlockwise = false) {
    this.ctx.arc(x, y, r, startAngle, endAngle, anticlockwise);
  }
}

const BAKED_STADIUM_TEX_PREFIX = 'fc_superstar_baked_stadium_v11_';
const STADIUM_LOGICAL_W = 3160;
const STADIUM_LOGICAL_H = 1880;

const BAKED_CITY_TEX_PREFIX = 'fc_superstar_baked_city_v6_';
const CITY_LOGICAL_W = 3960;
const CITY_LOGICAL_H = 3160;

function getSafeBakedTextureMaxDim(scene: Phaser.Scene): number {
  const isMobileOrTablet =
    typeof navigator !== 'undefined' &&
    ((navigator.maxTouchPoints || 0) > 0 ||
      /Android|iPhone|iPad|iPod|SamsungBrowser|Tablet|SM-T|SM-X|SM-P/i.test(navigator.userAgent || '') ||
      (typeof window !== 'undefined' && (window.innerWidth || 1280) <= 1180));

  let glMaxTex = isMobileOrTablet ? 2048 : 4096;
  try {
    const renderer = scene.game?.renderer as { gl?: WebGLRenderingContext | WebGL2RenderingContext } | undefined;
    if (renderer?.gl) {
      const queried = renderer.gl.getParameter(renderer.gl.MAX_TEXTURE_SIZE);
      if (typeof queried === 'number' && queried >= 1024) {
        glMaxTex = queried;
      }
    }
  } catch {
    // Fallback to safe conservative limits
  }

  return isMobileOrTablet ? Math.min(glMaxTex, 2048) : Math.min(glMaxTex, 4096);
}

export function getStadiumBackgroundHex(timeOfDay: StadiumTimeOfDay = 'day'): string {
  if (timeOfDay === 'noon') return '#344E39';
  if (timeOfDay === 'night') return '#111824';
  return '#27382B';
}

/**
 * Bakes both:
 * 1. The surrounding aerial stadium exterior & urban streetscape (plaza, 4-lane roads,
 *    crosswalks, sidewalks, cars & team bus, parking lot, fan park with fountain, and 3D buildings)
 * 2. The tiered World Cup Stadium itself (outer facade rim, grandstands, 430+ spectators,
 *    LED boards, jumbotron, striped turf, lines, and 3D goals)
 * keyed by StadiumTimeOfDay ('day' | 'noon' | 'night') and safe GPU texture budget.
 */
export function createBakedStadiumImage(
  scene: Phaser.Scene,
  timeOfDay: StadiumTimeOfDay = 'day'
): Phaser.GameObjects.Image {
  const maxTexDim = getSafeBakedTextureMaxDim(scene);
  const qualityBucket = maxTexDim <= 2048 ? 'mobile' : 'hd';
  const cityKey = `${BAKED_CITY_TEX_PREFIX}${qualityBucket}_${timeOfDay}`;
  const stadiumKey = `${BAKED_STADIUM_TEX_PREFIX}${qualityBucket}_${timeOfDay}`;

  if (!scene.textures.exists(cityKey)) {
    const cityScale = Math.min(1, maxTexDim / CITY_LOGICAL_W, maxTexDim / CITY_LOGICAL_H);
    const cityCanvas = document.createElement('canvas');
    cityCanvas.width = Math.max(512, Math.round(CITY_LOGICAL_W * cityScale));
    cityCanvas.height = Math.max(512, Math.round(CITY_LOGICAL_H * cityScale));

    const cityCtx = cityCanvas.getContext('2d');
    if (cityCtx) {
      cityCtx.save();
      cityCtx.scale(cityScale, cityScale);
      cityCtx.translate(CITY_LOGICAL_W * 0.5, CITY_LOGICAL_H * 0.5);
      const cityAdapter = new Canvas2DGraphicsAdapter(cityCtx) as unknown as Phaser.GameObjects.Graphics;
      drawAerialCityAndStadiumExterior(cityAdapter, timeOfDay);
      cityCtx.restore();
    }

    scene.textures.addCanvas(cityKey, cityCanvas);
  }

  const cityImg = scene.add.image(0, 0, cityKey);
  cityImg.setDisplaySize(CITY_LOGICAL_W, CITY_LOGICAL_H);
  cityImg.setDepth(-1005);

  if (!scene.textures.exists(stadiumKey)) {
    const texScale = Math.min(1.28, maxTexDim / STADIUM_LOGICAL_W, maxTexDim / STADIUM_LOGICAL_H);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(512, Math.round(STADIUM_LOGICAL_W * texScale));
    canvas.height = Math.max(512, Math.round(STADIUM_LOGICAL_H * texScale));

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.save();
      ctx.scale(texScale, texScale);
      ctx.translate(STADIUM_LOGICAL_W * 0.5, STADIUM_LOGICAL_H * 0.5);

      const adapter = new Canvas2DGraphicsAdapter(ctx) as unknown as Phaser.GameObjects.Graphics;
      drawIsoPitch(adapter, { timeOfDay });
      ctx.restore();
    }

    scene.textures.addCanvas(stadiumKey, canvas);
  }

  const stadiumImg = scene.add.image(0, 0, stadiumKey);
  stadiumImg.setDisplaySize(STADIUM_LOGICAL_W, STADIUM_LOGICAL_H);
  stadiumImg.setDepth(-1000);
  return stadiumImg;
}

// ── Drawing Helpers ──

function drawIsoLine(
  gfx: Phaser.GameObjects.Graphics,
  x1: number, y1: number,
  x2: number, y2: number
): void {
  const a = worldToIso(x1, y1);
  const b = worldToIso(x2, y2);
  gfx.lineBetween(a.x, a.y, b.x, b.y);
}

export function drawIsoRect(
  gfx: Phaser.GameObjects.Graphics,
  x: number, y: number,
  w: number, h: number,
  color: number,
  alpha: number = 1.0
): void {
  const tl = worldToIso(x, y);
  const tr = worldToIso(x + w, y);
  const br = worldToIso(x + w, y + h);
  const bl = worldToIso(x, y + h);

  gfx.fillStyle(color, alpha);
  gfx.fillTriangle(tl.x, tl.y, tr.x, tr.y, br.x, br.y);
  gfx.fillTriangle(tl.x, tl.y, br.x, br.y, bl.x, bl.y);
}

function strokeIsoRect(
  gfx: Phaser.GameObjects.Graphics,
  x: number, y: number,
  w: number, h: number,
  color: number,
  lineWidth: number = 2,
  alpha: number = 1.0
): void {
  const tl = worldToIso(x, y);
  const tr = worldToIso(x + w, y);
  const br = worldToIso(x + w, y + h);
  const bl = worldToIso(x, y + h);

  gfx.lineStyle(lineWidth, color, alpha);
  gfx.beginPath();
  gfx.moveTo(tl.x, tl.y);
  gfx.lineTo(tr.x, tr.y);
  gfx.lineTo(br.x, br.y);
  gfx.lineTo(bl.x, bl.y);
  gfx.closePath();
  gfx.strokePath();
}

function drawIsoCircle(
  gfx: Phaser.GameObjects.Graphics,
  centerX: number, centerY: number,
  radius: number,
  color: number,
  lineWidth: number = 2,
  segments: number = 48
): void {
  gfx.lineStyle(lineWidth, color, 1.0);
  gfx.beginPath();
  for (let i = 0; i <= segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    const wx = centerX + Math.cos(angle) * radius;
    const wy = centerY + Math.sin(angle) * radius;
    const iso = worldToIso(wx, wy);
    if (i === 0) {
      gfx.moveTo(iso.x, iso.y);
    } else {
      gfx.lineTo(iso.x, iso.y);
    }
  }
  gfx.strokePath();
}

function drawIsoArc(
  gfx: Phaser.GameObjects.Graphics,
  centerX: number, centerY: number,
  radius: number,
  startAngle: number, endAngle: number,
  color: number,
  lineWidth: number = 2,
  segments: number = 16
): void {
  gfx.lineStyle(lineWidth, color, 1.0);
  gfx.beginPath();
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const angle = startAngle + t * (endAngle - startAngle);
    const wx = centerX + Math.cos(angle) * radius;
    const wy = centerY + Math.sin(angle) * radius;
    const iso = worldToIso(wx, wy);
    if (i === 0) {
      gfx.moveTo(iso.x, iso.y);
    } else {
      gfx.lineTo(iso.x, iso.y);
    }
  }
  gfx.strokePath();
}

const BOWL_CORNERS: { cx: number; cy: number; aStart: number; aEnd: number }[] = [
  { cx: 0, cy: 0, aStart: Math.PI, aEnd: Math.PI * 1.5 }, // North-West
  { cx: PITCH_WIDTH, cy: 0, aStart: -Math.PI * 0.5, aEnd: 0 }, // North-East
  { cx: PITCH_WIDTH, cy: PITCH_HEIGHT, aStart: 0, aEnd: Math.PI * 0.5 }, // South-East
  { cx: 0, cy: PITCH_HEIGHT, aStart: Math.PI * 0.5, aEnd: Math.PI }, // South-West
];

/**
 * Generates a closed clockwise world-space stadium bowl perimeter loop of uniform distance r
 * around the pitch [0..PITCH_WIDTH] x [0..PITCH_HEIGHT] with smooth quarter-circle corners.
 */
function getRoundedBowlLoop(
  r: number,
  segsPerCorner = 10,
  offsetX = 0,
  offsetY = 0
): { x: number; y: number }[] {
  const pts: { x: number; y: number }[] = [];
  for (const c of BOWL_CORNERS) {
    for (let i = 0; i <= segsPerCorner; i++) {
      const ang = c.aStart + (i / segsPerCorner) * (c.aEnd - c.aStart);
      pts.push({
        x: c.cx + Math.cos(ang) * r + offsetX,
        y: c.cy + Math.sin(ang) * r + offsetY,
      });
    }
  }
  return pts;
}

function fillIsoRoundedBowl(
  gfx: Phaser.GameObjects.Graphics,
  r: number,
  color: number,
  alpha = 1.0,
  zOffset = 0,
  segsPerCorner = 10,
  offsetX = 0,
  offsetY = 0
): void {
  const loop = getRoundedBowlLoop(r, segsPerCorner, offsetX, offsetY);
  gfx.fillStyle(color, alpha);
  gfx.beginPath();
  for (let i = 0; i < loop.length; i++) {
    const iso = worldToIso(loop[i].x, loop[i].y);
    if (i === 0) gfx.moveTo(iso.x, iso.y - zOffset);
    else gfx.lineTo(iso.x, iso.y - zOffset);
  }
  gfx.closePath();
  gfx.fillPath();
}

function strokeIsoRoundedBowl(
  gfx: Phaser.GameObjects.Graphics,
  r: number,
  color: number,
  lineWidth = 2,
  alpha = 1.0,
  zOffset = 0,
  segsPerCorner = 10
): void {
  const loop = getRoundedBowlLoop(r, segsPerCorner);
  gfx.lineStyle(lineWidth, color, alpha);
  gfx.beginPath();
  for (let i = 0; i < loop.length; i++) {
    const iso = worldToIso(loop[i].x, loop[i].y);
    if (i === 0) gfx.moveTo(iso.x, iso.y - zOffset);
    else gfx.lineTo(iso.x, iso.y - zOffset);
  }
  gfx.closePath();
  gfx.strokePath();
}

/**
 * Fills an annular stadium ring (dome roof, facade skirt, or tier collar) between rInner and rOuter
 * using direct triangles (zero Earcut, supports height/slope zInner -> zOuter).
 */
function fillIsoAnnularBowl(
  gfx: Phaser.GameObjects.Graphics,
  rInner: number,
  rOuter: number,
  color: number,
  alpha = 1.0,
  zInner = 0,
  zOuter = 0,
  segsPerCorner = 10
): void {
  const inner = getRoundedBowlLoop(rInner, segsPerCorner);
  const outer = getRoundedBowlLoop(rOuter, segsPerCorner);
  const n = inner.length;
  gfx.fillStyle(color, alpha);
  for (let k = 0; k < n; k++) {
    const next = (k + 1) % n;
    const i0 = worldToIso(inner[k].x, inner[k].y);
    const i1 = worldToIso(inner[next].x, inner[next].y);
    const o0 = worldToIso(outer[k].x, outer[k].y);
    const o1 = worldToIso(outer[next].x, outer[next].y);
    gfx.fillTriangle(i0.x, i0.y - zInner, o0.x, o0.y - zOuter, o1.x, o1.y - zOuter);
    gfx.fillTriangle(i0.x, i0.y - zInner, o1.x, o1.y - zOuter, i1.x, i1.y - zInner);
  }
}

/**
 * Fills an angular wedge sector on a curved corner pivot (used for corner entrances, ramps & canopies).
 */
function fillIsoCornerWedge(
  gfx: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  rInner: number,
  rOuter: number,
  a0: number,
  a1: number,
  color: number,
  alpha = 1.0,
  zInner = 0,
  zOuter = 0,
  steps = 6
): void {
  gfx.fillStyle(color, alpha);
  for (let s = 0; s < steps; s++) {
    const ang0 = a0 + (s / steps) * (a1 - a0);
    const ang1 = a0 + ((s + 1) / steps) * (a1 - a0);
    const i0 = worldToIso(cx + Math.cos(ang0) * rInner, cy + Math.sin(ang0) * rInner);
    const i1 = worldToIso(cx + Math.cos(ang1) * rInner, cy + Math.sin(ang1) * rInner);
    const o0 = worldToIso(cx + Math.cos(ang0) * rOuter, cy + Math.sin(ang0) * rOuter);
    const o1 = worldToIso(cx + Math.cos(ang1) * rOuter, cy + Math.sin(ang1) * rOuter);
    gfx.fillTriangle(i0.x, i0.y - zInner, o0.x, o0.y - zOuter, o1.x, o1.y - zOuter);
    gfx.fillTriangle(i0.x, i0.y - zInner, o1.x, o1.y - zOuter, i1.x, i1.y - zInner);
  }
}

// ── Pitch & Stadium Grandstands Drawing ──

export interface PitchDrawConfig {
  surroundPadding?: number;
  ledBoardWidth?: number;
  crowdDepth?: number;
  timeOfDay?: StadiumTimeOfDay;
}

/**
 * Draws the complete World Cup Stadium:
 * - Multi-tiered 3D grandstand architecture
 * - Individual human spectators in stadium seats
 * - LED sponsor boards along all touchlines
 * - Striped pitch grass and white field markings
 * - 3D framed goal nets
 * - Time-of-day atmospheric lighting ('day' | 'noon' | 'night')
 */
export function drawIsoPitch(
  gfx: Phaser.GameObjects.Graphics,
  config?: PitchDrawConfig
): Phaser.GameObjects.Graphics {
  const pad = config?.surroundPadding ?? 50;
  const ledW = config?.ledBoardWidth ?? 14;
  const crowdD = config?.crowdDepth ?? 150;
  const timeOfDay: StadiumTimeOfDay = config?.timeOfDay ?? 'day';

  // ── 0. Stadium Architectural Exterior Dome Facade Wall ──
  drawStadiumDomeBase(gfx, pad, crowdD, timeOfDay);

  // ── 1 & 2. Seamless Concentric Rounded Stadium Bowl (VIP석 / 중간석 / 일반좌석 + 4 Corner Entrances + Cameras) ──
  drawTieredCrowdGrandstands(gfx, pad, crowdD, timeOfDay);

  // ── 3. Pitch Surround (Smooth Rounded Corner Turf Warmup Apron) ──
  const surroundCol = timeOfDay === 'noon' ? 0x3B7042 : (timeOfDay === 'night' ? 0x1E3D24 : 0x315C36);
  fillIsoRoundedBowl(gfx, pad, surroundCol, 1.0);
  drawCornerEntrancePitchThresholds(gfx, pad);

  // ── 4. Dynamic LED Sponsor Boards (Straight Touchlines + Corner Shoulder Curbs) ──
  drawDynamicSponsorBoards(gfx, pad, ledW);

  // ── 4-1. Open-Top Curved Dome Roof Rim, Radial Ribs & 4 Floodlight Towers ──
  drawOpenTopDomeRoofRing(gfx, pad, crowdD, timeOfDay);

  // ── 4-2. Grand 3D Stadium Jumbotron Scoreboard (North Stand Center above Dome Rim) ──
  drawStadiumScoreboard(gfx, pad, crowdD);

  // ── 4-3. Players' Entrance Hall / Tunnel Portal & FIFA Technical Areas (Dugouts & Coaches) ──
  drawPlayersEntranceTunnel(gfx, timeOfDay);
  drawTeamDugoutsAndBenches(gfx, timeOfDay);

  // ── 5. Main Pitch Grass (Lush Green with Alternating Stripes by Time of Day) ──
  const stripeDark = timeOfDay === 'noon' ? 0x42964B : (timeOfDay === 'night' ? 0x255C2E : 0x367A3F);
  const stripeLight = timeOfDay === 'noon' ? 0x4DA857 : (timeOfDay === 'night' ? 0x2C6A36 : 0x3E8B47);
  const stripeCount = 14;
  const stripeH = PITCH_HEIGHT / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    const color = i % 2 === 0 ? stripeDark : stripeLight;
    drawIsoRect(gfx, 0, i * stripeH, PITCH_WIDTH, stripeH, color, 1.0);
  }

  // Subtle lighting wash over pitch
  if (timeOfDay === 'day') {
    drawIsoRect(gfx, 0, 0, PITCH_WIDTH, PITCH_HEIGHT, 0xFFE3A8, 0.045);
  } else if (timeOfDay === 'noon') {
    drawIsoRect(gfx, 0, 0, PITCH_WIDTH, PITCH_HEIGHT, 0xFFFFFF, 0.055);
  } else {
    // Night match floodlight pools illuminating the center & penalty boxes!
    const lightSpots: [number, number, number][] = [
      [PITCH_HALF_W, PITCH_HALF_H, 420],
      [260, PITCH_HALF_H, 260],
      [PITCH_WIDTH - 260, PITCH_HALF_H, 260],
    ];
    for (const [lx, ly, lr] of lightSpots) {
      const lp = worldToIso(lx, ly);
      gfx.fillStyle(0xFFF6D6, 0.06);
      fillFastCircle(gfx, lp.x, lp.y, lr * 0.72, 12);
    }
  }

  // ── 6. Pitch Markings (Crisp White Lines) ──
  const lineColor = 0xFFFFFF;
  const lineW = 2;

  // Touchlines
  strokeIsoRect(gfx, 0, 0, PITCH_WIDTH, PITCH_HEIGHT, lineColor, lineW);

  // Halfway line
  drawIsoLine(gfx, PITCH_HALF_W, 0, PITCH_HALF_W, PITCH_HEIGHT);

  // Center circle & center spot
  drawIsoCircle(gfx, PITCH_HALF_W, PITCH_HALF_H, CENTER_CIRCLE_RADIUS, lineColor, lineW);
  const centerIso = worldToIso(PITCH_HALF_W, PITCH_HALF_H);
  gfx.fillStyle(lineColor, 1.0);
  fillFastCircle(gfx, centerIso.x, centerIso.y, 3.5, 8);

  // Penalty areas
  strokeIsoRect(gfx, 0, PENALTY_AREA_Y_MIN, PENALTY_AREA_WIDTH, PENALTY_AREA_HEIGHT, lineColor, lineW);
  strokeIsoRect(gfx, 0, GOAL_AREA_Y_MIN, GOAL_AREA_WIDTH, GOAL_AREA_HEIGHT, lineColor, lineW);
  const lpSpot = worldToIso(PENALTY_SPOT_DISTANCE, PITCH_HALF_H);
  gfx.fillStyle(lineColor, 1.0);
  fillFastCircle(gfx, lpSpot.x, lpSpot.y, 3.5, 8);

  strokeIsoRect(gfx, PITCH_WIDTH - PENALTY_AREA_WIDTH, PENALTY_AREA_Y_MIN, PENALTY_AREA_WIDTH, PENALTY_AREA_HEIGHT, lineColor, lineW);
  strokeIsoRect(gfx, PITCH_WIDTH - GOAL_AREA_WIDTH, GOAL_AREA_Y_MIN, GOAL_AREA_WIDTH, GOAL_AREA_HEIGHT, lineColor, lineW);
  const rpSpot = worldToIso(PITCH_WIDTH - PENALTY_SPOT_DISTANCE, PITCH_HALF_H);
  gfx.fillStyle(lineColor, 1.0);
  fillFastCircle(gfx, rpSpot.x, rpSpot.y, 3.5, 8);

  // Corner arcs
  drawIsoArc(gfx, 0, 0, CORNER_ARC_RADIUS, 0, Math.PI / 2, lineColor, lineW);
  drawIsoArc(gfx, 0, PITCH_HEIGHT, CORNER_ARC_RADIUS, -Math.PI / 2, 0, lineColor, lineW);
  drawIsoArc(gfx, PITCH_WIDTH, 0, CORNER_ARC_RADIUS, Math.PI / 2, Math.PI, lineColor, lineW);
  drawIsoArc(gfx, PITCH_WIDTH, PITCH_HEIGHT, CORNER_ARC_RADIUS, Math.PI, Math.PI * 1.5, lineColor, lineW);

  // ── 7. 3D Goal Posts & Net Meshes ──
  draw3DGoal(gfx, 0, true);
  draw3DGoal(gfx, PITCH_WIDTH, false);

  // ── 7-2. Pitchside Broadcast Cameramen & Press Photographers ──
  drawPitchsideCameramen(gfx, timeOfDay);

  return gfx;
}

/**
 * Helper: renders a translucent glass & gold skybox suite partition along VIP decks
 */
function drawVipSuiteDivider(
  gfx: Phaser.GameObjects.Graphics,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  heightPx = 14
): void {
  fillRaisedIsoQuad(
    gfx,
    x1, y1, 0,
    x2, y2, 0,
    x2, y2, heightPx,
    x1, y1, heightPx,
    0xA8D6FA,
    0.26
  );
  const p1 = worldToIso(x1, y1);
  const p2 = worldToIso(x2, y2);
  gfx.lineStyle(1.4, 0xD4AF37, 0.9);
  gfx.lineBetween(p1.x, p1.y, p1.x, p1.y - heightPx);
  gfx.lineBetween(p2.x, p2.y, p2.x, p2.y - heightPx);
  gfx.lineBetween(p1.x, p1.y - heightPx, p2.x, p2.y - heightPx);
}

const GRANDSTAND_CAMERA_DECKS: {
  stand: 'north' | 'south' | 'west' | 'east';
  wx: number;
  wy: number;
  aimWx: number;
  aimWy: number;
  seed: number;
}[] = [
  // North Grandstand 중간석 (wy = -144)
  { stand: 'north', wx: 260, wy: -144, aimWx: 450, aimWy: PITCH_HALF_H, seed: 101 },
  { stand: 'north', wx: PITCH_WIDTH - 260, wy: -144, aimWx: PITCH_WIDTH - 450, aimWy: PITCH_HALF_H, seed: 107 },
  // South Grandstand 중간석 (wy = PITCH_HEIGHT + 144 = 1144) — Main Midfield Broadcast Camera Station
  { stand: 'south', wx: 260, wy: PITCH_HEIGHT + 144, aimWx: 420, aimWy: PITCH_HALF_H, seed: 113 },
  { stand: 'south', wx: PITCH_HALF_W, wy: PITCH_HEIGHT + 144, aimWx: PITCH_HALF_W, aimWy: PITCH_HALF_H, seed: 127 },
  { stand: 'south', wx: PITCH_WIDTH - 260, wy: PITCH_HEIGHT + 144, aimWx: PITCH_WIDTH - 420, aimWy: PITCH_HALF_H, seed: 131 },
  // West & East Behind-Goal 중간석 (R = 144 outside goal lines, centered at PITCH_HALF_H)
  { stand: 'west', wx: -144, wy: PITCH_HALF_H, aimWx: 220, aimWy: PITCH_HALF_H, seed: 137 },
  { stand: 'east', wx: PITCH_WIDTH + 144, wy: PITCH_HALF_H, aimWx: PITCH_WIDTH - 220, aimWy: PITCH_HALF_H, seed: 149 },
];

function drawGrandstandCameraDeck(
  gfx: Phaser.GameObjects.Graphics,
  deck: (typeof GRANDSTAND_CAMERA_DECKS)[number],
  isNight: boolean
): void {
  const padW = deck.stand === 'north' || deck.stand === 'south' ? 44 : 28;
  const padH = deck.stand === 'north' || deck.stand === 'south' ? 26 : 44;
  drawIsoRect(gfx, deck.wx - padW * 0.5, deck.wy - padH * 0.5, padW, padH, 0x151A23, 0.96);
  strokeIsoRect(gfx, deck.wx - padW * 0.5, deck.wy - padH * 0.5, padW, padH, 0xD4AF37, 1.5, 0.92);
  drawCameramanFigure(gfx, deck.wx, deck.wy, deck.aimWx, deck.aimWy, 'tripod', isNight, deck.seed);
}

/**
 * Draws the pitch-side threshold bollards & hi-vis stadium steward at all 4 curved corner entrances
 * cleanly on top of the rounded green warmup apron.
 */
function drawCornerEntrancePitchThresholds(
  gfx: Phaser.GameObjects.Graphics,
  pad: number
): void {
  for (let cIdx = 0; cIdx < BOWL_CORNERS.length; cIdx++) {
    const c = BOWL_CORNERS[cIdx];
    const aMid = (c.aStart + c.aEnd) * 0.5;

    // Burgundy-gold entry carpet threshold extending slightly onto curved apron edge
    fillIsoCornerWedge(gfx, c.cx, c.cy, pad - 4, pad + 6, aMid - 0.14, aMid + 0.14, 0x5E202E, 0.94, 0, 0, 4);

    // Pair of champagne-gold entrance bollards
    for (const side of [-1, 1]) {
      const ang = aMid + side * 0.24;
      const bp = worldToIso(c.cx + Math.cos(ang) * (pad + 4), c.cy + Math.sin(ang) * (pad + 4));
      gfx.fillStyle(0x14161A, 0.45);
      fillFastCircle(gfx, bp.x + 1, bp.y + 1, 2.8, 8);
      gfx.fillStyle(0xD4AF37, 1);
      fillFastCircle(gfx, bp.x, bp.y - 2.5, 2.2, 8);
    }

    // Stadium Steward standing near the corner gate welcoming spectators
    const stAng = aMid + (cIdx % 2 === 0 ? 0.34 : -0.34);
    const sp = worldToIso(c.cx + Math.cos(stAng) * (pad + 5), c.cy + Math.sin(stAng) * (pad + 5));
    gfx.fillStyle(0x0E1214, 0.38);
    fillFastEllipse(gfx, sp.x + 1, sp.y + 2, 4.5, 2.2, 8);
    gfx.fillStyle(0x1A1E26, 1);
    gfx.fillRect(sp.x - 2.4, sp.y - 5.5, 2.0, 6.2);
    gfx.fillRect(sp.x + 0.4, sp.y - 5.5, 2.0, 6.2);
    gfx.fillStyle(0xFACC15, 0.96);
    fillFastBevelRect(gfx, sp.x - 3.4, sp.y - 12.2, 6.8, 7.0, 1.2);
    gfx.fillStyle(0xEAC096, 1);
    fillFastCircle(gfx, sp.x, sp.y - 14.8, 2.2, 8);
  }
}

/**
 * Draws one curved corner stadium entrance (vomitory ramp + stairs + gold handrails + 3D portal hood).
 */
function drawCornerDomeEntrance(
  gfx: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  aStart: number,
  aEnd: number,
  rInner: number,
  rOuter: number,
  isNight: boolean
): void {
  const aMid = (aStart + aEnd) * 0.5;
  const openHalf = 0.27;
  const aL = aMid - openHalf;
  const aR = aMid + openHalf;

  // 1. Stepped Concourse Vomitory Ramp descending toward pitch corner (R = rInner .. 154)
  fillIsoCornerWedge(gfx, cx, cy, rInner, 154, aL, aR, 0x20252F, 1.0, 0, 0, 6);
  // Central red-burgundy VIP/fan runner path
  fillIsoCornerWedge(gfx, cx, cy, rInner, 154, aMid - 0.08, aMid + 0.08, 0x5E202E, 0.88, 0, 0, 4);

  // Concentric Stair Steps along the corner entrance slope
  for (let sr = rInner + 14; sr < 152; sr += 14) {
    drawIsoArc(gfx, cx, cy, sr, aL + 0.02, aR - 0.02, 0x414A5C, 1.4, 8);
  }

  // Champagne-gold side handrail walls framing the corner staircase
  gfx.lineStyle(2.0, 0xD4AF37, 0.94);
  for (const edgeAng of [aL, aR]) {
    drawIsoLine(
      gfx,
      cx + Math.cos(edgeAng) * (rInner + 2),
      cy + Math.sin(edgeAng) * (rInner + 2),
      cx + Math.cos(edgeAng) * 160,
      cy + Math.sin(edgeAng) * 160
    );
  }

  // 2. Dark Recessed Vomitory Tunnel Hallway (R = 148 .. rOuter + 6)
  fillIsoCornerWedge(gfx, cx, cy, 148, rOuter + 6, aL, aR, 0x070A0F, 0.98, 0, 0, 6);
  const glowPos = worldToIso(cx + Math.cos(aMid) * 168, cy + Math.sin(aMid) * 168);
  gfx.fillStyle(0xFFE6A3, isNight ? 0.38 : 0.20);
  fillFastEllipse(gfx, glowPos.x, glowPos.y, 26, 14, 12);

  // 3. Elevated 3D Curved Corner Gate Portal Canopy (R = 158 .. rOuter + 6, raised z = 11px)
  const hoodZ = 11;
  fillIsoCornerWedge(gfx, cx, cy, 158, rOuter + 6, aL - 0.01, aR + 0.01, isNight ? 0x131924 : 0x222A38, 1.0, hoodZ, hoodZ, 6);
  // Gold front fascia arch strip & warm inner ceiling rim
  fillIsoCornerWedge(gfx, cx, cy, 158, 164, aL - 0.01, aR + 0.01, 0xD4AF37, 0.96, hoodZ, hoodZ, 6);
  fillIsoCornerWedge(gfx, cx, cy, 154, 158, aL, aR, 0xFFE8A3, isNight ? 0.88 : 0.65, hoodZ - 1, hoodZ - 1, 6);
}

/**
 * Draws the stadium bowl seamlessly with matching concentric ring depths across all 4 straight stands
 * AND all 4 curved dome corners (eliminating hard rectangular T-junction overlaps!), complete with:
 * - 일반좌석 (General Lower Tiers: R = 50..125)
 * - 중간석 (Club Mid Tier: R = 125..162.5 + broadcast camera decks)
 * - VIP석 (VIP Executive Skyboxes: R = 162.5..200)
 * - 4 Curved Corner Dome Entrances / Vomitories
 */
function drawTieredCrowdGrandstands(
  gfx: Phaser.GameObjects.Graphics,
  pad: number,
  crowdD: number,
  timeOfDay: StadiumTimeOfDay = 'day'
) {
  const isNight = timeOfDay === 'night';
  const vipGlowAlpha = isNight ? 0.24 : 0.10;
  const rInner = pad; // 50
  const rGenMid = pad + crowdD * 0.25; // 87.5
  const rClubIn = pad + crowdD * 0.50; // 125
  const rVipIn = pad + crowdD * 0.75; // 162.5
  const rOuter = pad + crowdD; // 200

  // ── 1. Seamless Concentric Bowl Base Tiers (Outer VIP -> Mid Club -> Lower General) ──
  fillIsoRoundedBowl(gfx, rOuter, 0x3A1C24, 1.0);
  fillIsoRoundedBowl(gfx, rOuter - 4, 0x4A222D, 0.72);
  strokeIsoRoundedBowl(gfx, rOuter, 0x6B4B1F, 1.4, 0.78);

  // Continuous Champagne-Gold VIP Balustrade Rail around entire oval bowl
  strokeIsoRoundedBowl(gfx, rVipIn + 1.5, 0xD4AF37, 2.4, 0.96);

  // 중간석 (Club Lounge Concentric Navy Deck + Silver-Blue Barrier Rail)
  fillIsoRoundedBowl(gfx, rVipIn, 0x1D2C42, 1.0);
  fillIsoRoundedBowl(gfx, rClubIn + 3.2, 0x5B8DBE, 0.92);
  strokeIsoRoundedBowl(gfx, rClubIn + 1.4, 0xE2E8F0, 1.8, 0.92);

  // 일반좌석 (General Concentric Terraced Concrete Steps)
  fillIsoRoundedBowl(gfx, rClubIn, 0x262B35, 1.0);
  fillIsoRoundedBowl(gfx, rGenMid, 0x2E3440, 1.0);
  strokeIsoRoundedBowl(gfx, rGenMid, 0x3F4554, 1.2, 0.65);

  // ── 2. VIP Skybox Lounge Lighting & Glass Partitions along Straight Stands ──
  const rVipCenter = (rVipIn + rOuter) * 0.5; // 181.25
  const rClubCenter = (rClubIn + rVipIn) * 0.5; // 143.75
  const rGenUpper = (rGenMid + rClubIn) * 0.5; // 106.25
  const rGenLower = (rInner + rGenMid) * 0.5; // 68.75

  // North straight VIP bays (skipping center Jumbotron)
  for (const lx of [120, 320, 520, 1080, 1280, 1480]) {
    const g = worldToIso(lx, -rVipCenter);
    gfx.fillStyle(0xFFE6A3, vipGlowAlpha);
    fillFastEllipse(gfx, g.x, g.y, 42, 19, 12);
  }
  for (const dx of [220, 420, 620, 980, 1180, 1380]) {
    drawVipSuiteDivider(gfx, dx, -rOuter + 3, dx, -rVipIn - 3, 14);
  }

  // South straight VIP bays
  for (let lx = 100; lx <= PITCH_WIDTH - 100; lx += 190) {
    const g = worldToIso(lx, PITCH_HEIGHT + rVipCenter);
    gfx.fillStyle(0xFFE6A3, vipGlowAlpha);
    fillFastEllipse(gfx, g.x, g.y, 42, 19, 12);
  }
  for (let dx = 185; dx <= PITCH_WIDTH - 165; dx += 190) {
    drawVipSuiteDivider(gfx, dx, PITCH_HEIGHT + rVipIn + 3, dx, PITCH_HEIGHT + rOuter - 3, 14);
  }

  // West & East straight VIP bays
  for (let ly = 110; ly <= PITCH_HEIGHT - 110; ly += 190) {
    const gW = worldToIso(-rVipCenter, ly);
    gfx.fillStyle(0xFFE6A3, vipGlowAlpha);
    fillFastEllipse(gfx, gW.x, gW.y, 26, 22, 12);
    const gE = worldToIso(PITCH_WIDTH + rVipCenter, ly);
    gfx.fillStyle(0xFFE6A3, vipGlowAlpha);
    fillFastEllipse(gfx, gE.x, gE.y, 26, 22, 12);
  }
  for (const dy of [200, 400, 600, 800]) {
    drawVipSuiteDivider(gfx, -rOuter + 4, dy, -rVipIn - 4, dy, 13);
    drawVipSuiteDivider(gfx, PITCH_WIDTH + rVipIn + 4, dy, PITCH_WIDTH + rOuter - 4, dy, 13);
  }

  // ── 3. Straight Stands Spectators (Constrained strictly to straight sides [18 .. W-18 / H-18]) ──
  // 3-A. North Grandstand Straight (outer VIP -> mid Club + camera decks -> inner General)
  let nVipIdx = 0;
  for (let x = 28; x <= PITCH_WIDTH - 28; x += 46) {
    if (x >= PITCH_HALF_W - 154 && x <= PITCH_HALF_W + 154) continue;
    if ([220, 420, 620, 980, 1180, 1380].some((d) => Math.abs(x - d) < 20)) continue;
    const fanIso = worldToIso(x, -rVipCenter);
    drawIndividualSpectator(gfx, fanIso.x, fanIso.y, 1.12, Math.floor(x * 13 + 19), 'vip');
    if (nVipIdx % 2 === 0 && x + 22 <= PITCH_WIDTH - 28 && !(x + 22 >= PITCH_HALF_W - 156 && x + 22 <= PITCH_HALF_W + 156)) {
      const tblIso = worldToIso(x + 22, -rVipCenter + 8);
      gfx.fillStyle(0x161412, 0.42);
      fillFastCircle(gfx, tblIso.x + 1, tblIso.y + 1, 2.8, 8);
      gfx.fillStyle(0xD4AF37, 0.95);
      fillFastCircle(gfx, tblIso.x, tblIso.y - 1.5, 2.6, 8);
    }
    nVipIdx++;
  }
  for (let x = 24; x <= PITCH_WIDTH - 24; x += 38) {
    if (Math.abs(x - 260) < 30 || Math.abs(x - (PITCH_WIDTH - 260)) < 30) continue;
    if (Math.abs(((x + 400) % 340) - 170) < 16) {
      const stepIso = worldToIso(x, -rClubCenter);
      gfx.fillStyle(0xCBD5E1, 0.42);
      gfx.fillRect(stepIso.x - 4, stepIso.y - 2, 8, 3);
      continue;
    }
    const fanIso = worldToIso(x, -rClubCenter);
    drawIndividualSpectator(gfx, fanIso.x, fanIso.y, 1.06, Math.floor(x * 19 + 96), 'club');
  }
  for (const deck of GRANDSTAND_CAMERA_DECKS) {
    if (deck.stand === 'north') drawGrandstandCameraDeck(gfx, deck, isNight);
  }
  for (const [rRow, tSeed] of [[rGenUpper, 2], [rGenLower, 3]] as const) {
    const rowOff = (tSeed % 2) * 12;
    for (let x = 22 + rowOff; x <= PITCH_WIDTH - 22; x += 30) {
      if (x >= PITCH_HALF_W - 71 && x <= PITCH_HALF_W + 71) continue; // Players' Entrance Hall Cutaway
      if (Math.abs(((x + 400) % 340) - 170) < 16) {
        const stepIso = worldToIso(x, -rRow);
        gfx.fillStyle(0xE2C15A, 0.48);
        gfx.fillRect(stepIso.x - 4, stepIso.y - 2, 8, 3);
        continue;
      }
      const fanIso = worldToIso(x, -rRow);
      drawIndividualSpectator(gfx, fanIso.x, fanIso.y, 1.02, Math.floor(x * 17 + tSeed * 53 + 11), 'general');
    }
  }

  // 3-B. West & East Straight Stands (ordered cleanly around curves)
  for (const isEast of [false, true]) {
    const sign = isEast ? 1 : -1;
    const baseX = isEast ? PITCH_WIDTH : 0;

    for (let y = 28; y <= PITCH_HEIGHT - 28; y += 46) {
      if ([200, 400, 600, 800].some((d) => Math.abs(y - d) < 20)) continue;
      const fanIso = worldToIso(baseX + sign * rVipCenter, y);
      drawIndividualSpectator(gfx, fanIso.x, fanIso.y, 1.08, Math.floor(y * 23 + (isEast ? 509 : 203)), 'vip');
    }
    for (let y = 24; y <= PITCH_HEIGHT - 24; y += 38) {
      if (Math.abs(y - PITCH_HALF_H) < 32) continue;
      const fanIso = worldToIso(baseX + sign * rClubCenter, y);
      drawIndividualSpectator(gfx, fanIso.x, fanIso.y, 1.03, Math.floor(y * 19 + (isEast ? 541 : 271)), 'club');
    }
    for (const deck of GRANDSTAND_CAMERA_DECKS) {
      if ((isEast && deck.stand === 'east') || (!isEast && deck.stand === 'west')) {
        drawGrandstandCameraDeck(gfx, deck, isNight);
      }
    }
    for (const [rRow, tSeed] of [[rGenUpper, 4], [rGenLower, 5]] as const) {
      const rowOff = (tSeed % 2) * 10;
      for (let y = 22 + rowOff; y <= PITCH_HEIGHT - 22; y += 28) {
        if (Math.abs(y - PITCH_HALF_H) < 18) continue;
        const fanIso = worldToIso(baseX + sign * rRow, y);
        drawIndividualSpectator(gfx, fanIso.x, fanIso.y, 1.02, Math.floor(y * 29 + tSeed * 67 + (isEast ? 311 : 107)), 'general');
      }
    }
  }

  // ── 4. Seamless Curved Corner Shoulders + 4 Curved Corner Dome Entrances ──
  for (let cIdx = 0; cIdx < BOWL_CORNERS.length; cIdx++) {
    const c = BOWL_CORNERS[cIdx];
    const cornerTiers: { r: number; tier: 'vip' | 'club' | 'general'; scale: number; offsets: number[] }[] = [
      { r: rVipCenter, tier: 'vip', scale: 1.08, offsets: [0.16, 0.36] },
      { r: rClubCenter, tier: 'club', scale: 1.04, offsets: [0.15, 0.36] },
      { r: rGenUpper, tier: 'general', scale: 1.02, offsets: [0.15, 0.36] },
      { r: rGenLower, tier: 'general', scale: 1.0, offsets: [0.24] },
    ];
    for (const row of cornerTiers) {
      for (const off of row.offsets) {
        for (const ang of [c.aStart + off, c.aEnd - off]) {
          const sx = c.cx + Math.cos(ang) * row.r;
          const sy = c.cy + Math.sin(ang) * row.r;
          const iso = worldToIso(sx, sy);
          drawIndividualSpectator(gfx, iso.x, iso.y, row.scale, Math.floor((cIdx + 1) * 97 + ang * 41 + row.r), row.tier);
        }
      }
    }

    // Draw Curved Corner Vomitory Ramp, Stairs, Gold Handrails & 3D Portal Canopy
    drawCornerDomeEntrance(gfx, c.cx, c.cy, c.aStart, c.aEnd, rInner, rOuter, isNight);
  }

  // ── 5. South Grandstand Straight (drawn AFTER corners/west/east for crisp isometric foreground depth) ──
  for (const [rRow, tSeed] of [[rGenLower, 6], [rGenUpper, 7]] as const) {
    const rowOff = (tSeed % 2) * 12;
    for (let x = 22 + rowOff; x <= PITCH_WIDTH - 22; x += 30) {
      if (Math.abs(((x + 400) % 340) - 170) < 16) continue;
      const fanIso = worldToIso(x, PITCH_HEIGHT + rRow);
      drawIndividualSpectator(gfx, fanIso.x, fanIso.y, 1.02, Math.floor(x * 23 + tSeed * 41 + 97), 'general');
    }
  }
  for (let x = 24; x <= PITCH_WIDTH - 24; x += 38) {
    if (Math.abs(x - 260) < 30 || Math.abs(x - PITCH_HALF_W) < 30 || Math.abs(x - (PITCH_WIDTH - 260)) < 30) continue;
    if (Math.abs(((x + 400) % 340) - 170) < 16) continue;
    const fanIso = worldToIso(x, PITCH_HEIGHT + rClubCenter);
    drawIndividualSpectator(gfx, fanIso.x, fanIso.y, 1.06, Math.floor(x * 21 + 165), 'club');
  }
  for (const deck of GRANDSTAND_CAMERA_DECKS) {
    if (deck.stand === 'south') drawGrandstandCameraDeck(gfx, deck, isNight);
  }
  let sVipIdx = 0;
  for (let x = 28; x <= PITCH_WIDTH - 28; x += 46) {
    if ([185, 375, 565, 755, 945, 1135, 1325].some((d) => Math.abs(x - d) < 20)) continue;
    const fanIso = worldToIso(x, PITCH_HEIGHT + rVipCenter);
    drawIndividualSpectator(gfx, fanIso.x, fanIso.y, 1.12, Math.floor(x * 29 + 266), 'vip');
    if (sVipIdx % 2 === 0 && x + 22 <= PITCH_WIDTH - 28) {
      const tblIso = worldToIso(x + 22, PITCH_HEIGHT + rVipCenter - 8);
      gfx.fillStyle(0xD4AF37, 0.95);
      fillFastCircle(gfx, tblIso.x, tblIso.y - 1.5, 2.6, 8);
    }
    sVipIdx++;
  }
}

/**
 * Draws high-tech dynamic LED sponsor ribbon boards along the straight touchlines
 * plus smooth curved corner shoulder wall curbs leaving the 4 corner entrance openings free.
 */
function drawDynamicSponsorBoards(gfx: Phaser.GameObjects.Graphics, pad: number, ledW: number) {
  const boardCasing = 0x061026;
  const boardFace = 0x0B2358;
  const borderLight = 0x00D4FF;

  // Curved Corner Retaining LED Ribbons (leaving central entrance arc [aMid - 0.28 .. aMid + 0.28] open)
  for (const c of BOWL_CORNERS) {
    const aMid = (c.aStart + c.aEnd) * 0.5;
    fillIsoCornerWedge(gfx, c.cx, c.cy, pad, pad + ledW, c.aStart, aMid - 0.28, boardCasing, 1.0, 0, 0, 5);
    fillIsoCornerWedge(gfx, c.cx, c.cy, pad + 2, pad + ledW - 2, c.aStart, aMid - 0.28, boardFace, 1.0, 0, 0, 5);
    drawIsoArc(gfx, c.cx, c.cy, pad + ledW * 0.5, c.aStart, aMid - 0.29, borderLight, 1.6, 5);

    fillIsoCornerWedge(gfx, c.cx, c.cy, pad, pad + ledW, aMid + 0.28, c.aEnd, boardCasing, 1.0, 0, 0, 5);
    fillIsoCornerWedge(gfx, c.cx, c.cy, pad + 2, pad + ledW - 2, aMid + 0.28, c.aEnd, boardFace, 1.0, 0, 0, 5);
    drawIsoArc(gfx, c.cx, c.cy, pad + ledW * 0.5, aMid + 0.29, c.aEnd, borderLight, 1.6, 5);
  }

  // Top Touchline Electric LED Ribbon Slot (Split symmetrically around Players' Entrance Hall)
  const tunnelMinX = PITCH_HALF_W - 57;
  const tunnelMaxX = PITCH_HALF_W + 57;
  const rightBoardW = PITCH_WIDTH - tunnelMaxX;

  drawIsoRect(gfx, 0, -pad - ledW, tunnelMinX, ledW, boardCasing, 1.0);
  drawIsoRect(gfx, 2, -pad - ledW + 2, tunnelMinX - 4, ledW - 4, boardFace, 1.0);
  strokeIsoRect(gfx, 2, -pad - ledW + 2, tunnelMinX - 4, ledW - 4, borderLight, 1.6, 0.9);

  drawIsoRect(gfx, tunnelMaxX, -pad - ledW, rightBoardW, ledW, boardCasing, 1.0);
  drawIsoRect(gfx, tunnelMaxX + 2, -pad - ledW + 2, rightBoardW - 4, ledW - 4, boardFace, 1.0);
  strokeIsoRect(gfx, tunnelMaxX + 2, -pad - ledW + 2, rightBoardW - 4, ledW - 4, borderLight, 1.6, 0.9);

  const ledColors = [0x00D4FF, 0x2563EB, 0xD946EF, 0x38BDF8];
  const blockW = 92;
  let blockIdx = 0;
  for (let x = 12; x < PITCH_WIDTH - blockW; x += blockW + 18) {
    if (x + blockW > tunnelMinX - 6 && x < tunnelMaxX + 6) continue;
    const badgeColor = ledColors[blockIdx++ % ledColors.length];
    drawIsoRect(gfx, x, -pad - ledW + 3, blockW, ledW - 6, badgeColor, 0.88);
    drawIsoRect(gfx, x + 6, -pad - ledW + 5, blockW * 0.42, 2.5, 0xE0F2FE, 0.92);
  }

  // Bottom Touchline Electric LED Ribbon Slot
  drawIsoRect(gfx, 0, PITCH_HEIGHT + pad, PITCH_WIDTH, ledW, boardCasing, 1.0);
  drawIsoRect(gfx, 2, PITCH_HEIGHT + pad + 2, PITCH_WIDTH - 4, ledW - 4, boardFace, 1.0);
  strokeIsoRect(gfx, 2, PITCH_HEIGHT + pad + 2, PITCH_WIDTH - 4, ledW - 4, borderLight, 1.6, 0.9);

  blockIdx = 1;
  for (let x = 18; x < PITCH_WIDTH - blockW; x += blockW + 20) {
    const badgeColor = ledColors[blockIdx++ % ledColors.length];
    drawIsoRect(gfx, x, PITCH_HEIGHT + pad + 3, blockW, ledW - 6, badgeColor, 0.88);
    drawIsoRect(gfx, x + 6, PITCH_HEIGHT + pad + 5, blockW * 0.42, 2.5, 0xE0F2FE, 0.92);
  }

  // Left Behind-Goal Electric LED Ribbon Slot
  drawIsoRect(gfx, -pad - ledW, 0, ledW, PITCH_HEIGHT, boardCasing, 1.0);
  drawIsoRect(gfx, -pad - ledW + 2, 2, ledW - 4, PITCH_HEIGHT - 4, boardFace, 1.0);
  strokeIsoRect(gfx, -pad - ledW + 2, 2, ledW - 4, PITCH_HEIGHT - 4, borderLight, 1.6, 0.9);
  for (let y = 20; y < PITCH_HEIGHT - 90; y += 110) {
    const c = ledColors[Math.floor(y / 110) % ledColors.length];
    drawIsoRect(gfx, -pad - ledW + 3, y, ledW - 6, 86, c, 0.85);
    drawIsoRect(gfx, -pad - ledW + 5, y + 8, 2.5, 36, 0xE0F2FE, 0.9);
  }

  // Right Behind-Goal Electric LED Ribbon Slot
  drawIsoRect(gfx, PITCH_WIDTH + pad, 0, ledW, PITCH_HEIGHT, boardCasing, 1.0);
  drawIsoRect(gfx, PITCH_WIDTH + pad + 2, 2, ledW - 4, PITCH_HEIGHT - 4, boardFace, 1.0);
  strokeIsoRect(gfx, PITCH_WIDTH + pad + 2, 2, ledW - 4, PITCH_HEIGHT - 4, borderLight, 1.6, 0.9);
  for (let y = 20; y < PITCH_HEIGHT - 90; y += 110) {
    const c = ledColors[(Math.floor(y / 110) + 2) % ledColors.length];
    drawIsoRect(gfx, PITCH_WIDTH + pad + 3, y, ledW - 6, 86, c, 0.85);
    drawIsoRect(gfx, PITCH_WIDTH + pad + 5, y + 8, 2.5, 36, 0xE0F2FE, 0.9);
  }
}

/**
 * Draws the Grand Panoramic LED Stadium Jumbotron Scoreboard above the North Grandstand
 */
function drawStadiumScoreboard(gfx: Phaser.GameObjects.Graphics, pad: number, crowdD: number) {
  const boardCenterX = PITCH_HALF_W;
  const boardY = -pad - crowdD - 20;
  const boardW = 310;
  const boardH = 82;
  const leftX = boardCenterX - boardW / 2;

  const colW = 12;
  const colColor = 0x0D1526;
  drawIsoRect(gfx, leftX + 26, boardY, colW, 42, colColor, 1.0);
  drawIsoRect(gfx, leftX + boardW - 38, boardY, colW, 42, colColor, 1.0);

  drawIsoRect(gfx, leftX, boardY, boardW, boardH, 0x061026, 1.0);
  strokeIsoRect(gfx, leftX, boardY, boardW, boardH, 0x00D4FF, 2.4, 0.95);

  drawIsoRect(gfx, leftX + 6, boardY + 6, boardW - 12, boardH - 12, 0x07132B, 0.98);

  // Diagonal luminous stadium LED accent bars (Electric Cyan, Royal Blue, Neon Magenta)
  drawIsoRect(gfx, leftX + 12, boardY + 10, boardW - 24, 15, 0x1668FF, 0.92);
  drawIsoRect(gfx, leftX + 18, boardY + 12, (boardW - 36) * 0.45, 4, 0x00D4FF, 0.95);
  strokeIsoRect(gfx, leftX + 12, boardY + 10, boardW - 24, 15, 0x38BDF8, 1.1, 0.88);

  const windowW = (boardW - 60) / 2;
  drawIsoRect(gfx, leftX + 14, boardY + 31, windowW, boardH - 42, 0x0E2452, 0.94);
  strokeIsoRect(gfx, leftX + 14, boardY + 31, windowW, boardH - 42, 0x00D4FF, 1.6, 0.92);

  drawIsoRect(gfx, leftX + 46 + windowW, boardY + 31, windowW, boardH - 42, 0x1C1440, 0.94);
  strokeIsoRect(gfx, leftX + 46 + windowW, boardY + 31, windowW, boardH - 42, 0xC84BFF, 1.6, 0.92);

  const isoTopCenter = worldToIso(boardCenterX, boardY);
  gfx.fillStyle(0x00D4FF, 1);
  fillFastCircle(gfx, isoTopCenter.x, isoTopCenter.y - 12, 5, 12);
  gfx.lineStyle(1.5, 0xFFFFFF, 0.92);
  gfx.strokeCircle(isoTopCenter.x, isoTopCenter.y - 12, 7);
}

/**
 * Helper: fills an isometric screen-space quad raised vertically by Z offsets (in screen px)
 */
function fillRaisedIsoQuad(
  gfx: Phaser.GameObjects.Graphics,
  x1: number, y1: number, z1: number,
  x2: number, y2: number, z2: number,
  x3: number, y3: number, z3: number,
  x4: number, y4: number, z4: number,
  color: number,
  alpha = 1.0
): void {
  const p1 = worldToIso(x1, y1);
  const p2 = worldToIso(x2, y2);
  const p3 = worldToIso(x3, y3);
  const p4 = worldToIso(x4, y4);
  gfx.fillStyle(color, alpha);
  gfx.fillTriangle(p1.x, p1.y - z1, p2.x, p2.y - z2, p3.x, p3.y - z3);
  gfx.fillTriangle(p1.x, p1.y - z1, p3.x, p3.y - z3, p4.x, p4.y - z4);
}

/**
 * Draws the Players' Entrance Hall / Tunnel Portal centered on the North Grandstand
 * with a recessed illuminated corridor, 3D portal hood, and gold-trimmed pitch carpet.
 */
function drawPlayersEntranceTunnel(
  gfx: Phaser.GameObjects.Graphics,
  timeOfDay: StadiumTimeOfDay
): void {
  const isNight = timeOfDay === 'night';
  const cx = PITCH_HALF_W;
  const tunnelL = cx - 51;
  const tunnelR = cx + 51;
  const hallBackY = -124;
  const hallFrontY = -50;
  const wallH = 24;

  // 1. Recessed Hallway Concrete Floor (carved cleanly into the lower North Stand)
  drawIsoRect(gfx, tunnelL - 6, hallBackY, (tunnelR - tunnelL) + 12, hallFrontY - hallBackY, 0x10141D, 1.0);
  // Deep dark shadow mouth inside the stadium tunnel entrance
  drawIsoRect(gfx, tunnelL + 4, hallBackY, tunnelR - tunnelL - 8, 36, 0x06080D, 0.98);

  // Perspective corridor steps descending down to pitch surround
  gfx.lineStyle(1.3, 0x2A3244, 0.85);
  for (let sy = hallBackY + 38; sy < hallFrontY - 4; sy += 9) {
    drawIsoLine(gfx, tunnelL + 6, sy, tunnelR - 6, sy);
  }

  // Warm interior ceiling downlights illuminating the entrance hall floor
  const hallGlowCenter = worldToIso(cx, -82);
  gfx.fillStyle(0xFFE6A3, isNight ? 0.36 : 0.18);
  fillFastEllipse(gfx, hallGlowCenter.x, hallGlowCenter.y, 34, 18, 12);

  // 2. Matchday Gold-Trimmed Entrance Carpet extending toward the touchline (stops at wy = -3)
  drawIsoRect(gfx, cx - 29, -108, 58, 105, 0x6B1F2E, 0.96);
  drawIsoRect(gfx, cx - 3, -108, 6, 105, 0x8A2A3D, 0.72);
  strokeIsoRect(gfx, cx - 29, -108, 58, 105, 0xD4AF37, 1.8, 0.95);

  // Subtle brass entrance stanchions flanking the tunnel exit onto pitch surround
  for (const sx of [cx - 34, cx + 34]) {
    const sp = worldToIso(sx, -46);
    gfx.fillStyle(0x14161A, 0.45);
    fillFastCircle(gfx, sp.x + 1, sp.y + 1, 3.2, 8);
    gfx.fillStyle(0xD4AF37, 1);
    fillFastCircle(gfx, sp.x, sp.y - 3, 2.4, 8);
  }

  // 3. Structural Left & Right Portal Piers + Overhead 3D Canopy Hood (24px elevation)
  // Left pier
  fillRaisedIsoQuad(gfx, cx - 59, -54, 0, cx - 47, -54, 0, cx - 47, -54, wallH, cx - 59, -54, wallH, 0x262D3B, 1.0);
  fillRaisedIsoQuad(gfx, cx - 47, -54, 0, cx - 47, -124, 0, cx - 47, -124, wallH, cx - 47, -54, wallH, 0x191F29, 1.0);
  // Right pier
  fillRaisedIsoQuad(gfx, cx + 47, -54, 0, cx + 59, -54, 0, cx + 59, -54, wallH, cx + 47, -54, wallH, 0x262D3B, 1.0);
  fillRaisedIsoQuad(gfx, cx + 47, -54, 0, cx + 47, -124, 0, cx + 47, -124, wallH, cx + 47, -54, wallH, 0x1A202B, 1.0);

  // Front lintel header & luminous inner arch accent above doorway
  fillRaisedIsoQuad(gfx, cx - 47, -56, wallH - 6, cx + 47, -56, wallH - 6, cx + 47, -56, wallH, cx - 47, -56, wallH, 0x1E2532, 1.0);
  fillRaisedIsoQuad(gfx, cx - 45, -56, wallH - 7, cx + 45, -56, wallH - 7, cx + 45, -56, wallH - 5, cx - 45, -56, wallH - 5, 0xFFE8A3, isNight ? 0.92 : 0.72);

  // Extruded isometric portal canopy roof
  fillRaisedIsoQuad(
    gfx,
    cx - 61, -124, wallH,
    cx + 61, -124, wallH,
    cx + 61, -54, wallH,
    cx - 61, -54, wallH,
    isNight ? 0x151B26 : 0x222A39,
    1.0
  );

  // Gold architectural rim framing the tunnel portal canopy roof
  const rTL = worldToIso(cx - 61, -124);
  const rTR = worldToIso(cx + 61, -124);
  const rBR = worldToIso(cx + 61, -54);
  const rBL = worldToIso(cx - 61, -54);
  gfx.lineStyle(2.4, 0xD4AF37, 0.96);
  gfx.beginPath();
  gfx.moveTo(rTL.x, rTL.y - wallH);
  gfx.lineTo(rTR.x, rTR.y - wallH);
  gfx.lineTo(rBR.x, rBR.y - wallH);
  gfx.lineTo(rBL.x, rBL.y - wallH);
  gfx.closePath();
  gfx.strokePath();

  // Warm illuminated "PLAYERS" emblem bar on roof top
  fillRaisedIsoQuad(
    gfx,
    cx - 31, -84, wallH + 0.5,
    cx + 31, -84, wallH + 0.5,
    cx + 31, -64, wallH + 0.5,
    cx - 31, -64, wallH + 0.5,
    0xD4AF37,
    0.88
  );
}

/**
 * Draws a tailored-suit Standing Coach / Manager or Official figurine in isometric space
 */
function drawTechnicalAreaFigure(
  gfx: Phaser.GameObjects.Graphics,
  wx: number,
  wy: number,
  suitColor: number,
  tieOrAccentColor: number,
  skinColor: number,
  hairColor: number,
  hasClipboard = false
): void {
  const p = worldToIso(wx, wy);
  const s = 1.05;

  // Ground cast shadow
  gfx.fillStyle(0x101417, 0.44);
  fillFastEllipse(gfx, p.x + 1, p.y + 3 * s, 6.2 * s, 3.0 * s, 8);

  // Dress trousers / legs
  gfx.fillStyle(0x14171E, 1);
  gfx.fillRect(p.x - 3.0 * s, p.y - 7.5 * s, 2.4 * s, 9.2 * s);
  gfx.fillRect(p.x + 0.6 * s, p.y - 7.5 * s, 2.4 * s, 9.2 * s);

  // Tailored suit jacket / official top
  gfx.fillStyle(suitColor, 1);
  fillFastBevelRect(gfx, p.x - 4.4 * s, p.y - 16.5 * s, 8.8 * s, 9.5 * s, 1.6 * s);

  // Crisp white shirt V & tie / official crest stripe
  gfx.fillStyle(0xF8FAFC, 0.94);
  gfx.fillTriangle(p.x - 1.6 * s, p.y - 16.2 * s, p.x + 1.6 * s, p.y - 16.2 * s, p.x, p.y - 12.2 * s);
  gfx.fillStyle(tieOrAccentColor, 0.98);
  gfx.fillRect(p.x - 0.55 * s, p.y - 15.0 * s, 1.1 * s, 4.0 * s);

  // Arms (+ clipboard in right hand when directing match)
  gfx.fillStyle(suitColor, 1);
  gfx.fillRect(p.x - 5.8 * s, p.y - 15.8 * s, 1.7 * s, 6.4 * s);
  gfx.fillRect(p.x + 4.1 * s, p.y - 15.8 * s, 1.7 * s, 6.4 * s);
  if (hasClipboard) {
    gfx.fillStyle(0x8D6E63, 1);
    gfx.fillRect(p.x + 3.4 * s, p.y - 11.2 * s, 3.8 * s, 3.0 * s);
    gfx.fillStyle(0xFFFFFF, 0.92);
    gfx.fillRect(p.x + 3.9 * s, p.y - 10.7 * s, 2.8 * s, 2.0 * s);
  }

  // Head & neatly combed hair
  gfx.fillStyle(skinColor, 1);
  fillFastCircle(gfx, p.x, p.y - 19.8 * s, 2.8 * s, 8);
  gfx.fillStyle(hairColor, 1);
  fillFastEllipse(gfx, p.x, p.y - 21.6 * s, 2.9 * s, 1.6 * s, 8);
}

/**
 * Draws a seated substitute player or assistant coach inside the glass dugout
 */
function drawSeatedBenchPerson(
  gfx: Phaser.GameObjects.Graphics,
  wx: number,
  wy: number,
  seatColor: number,
  shirtColor: number,
  shortsColor: number,
  skinColor: number,
  hairColor: number,
  trimColor: number
): void {
  const p = worldToIso(wx, wy);

  // 1. Ergonomic Racing Bucket Seat Backrest & Cushion
  gfx.fillStyle(0x161B24, 0.96);
  fillFastBevelRect(gfx, p.x - 4.8, p.y - 13.5, 9.6, 12.2, 1.8);
  gfx.fillStyle(seatColor, 0.95);
  fillFastBevelRect(gfx, p.x - 3.8, p.y - 12.5, 7.6, 10.2, 1.4);
  gfx.fillStyle(trimColor, 0.85);
  gfx.fillRect(p.x - 2.4, p.y - 12.5, 4.8, 1.2);

  // 2. Seated Legs / Knees extending slightly toward pitch
  gfx.fillStyle(shortsColor, 1);
  gfx.fillRect(p.x - 3.1, p.y - 3.2, 2.7, 3.8);
  gfx.fillRect(p.x + 0.5, p.y - 3.2, 2.7, 3.8);

  // 3. Seated Substitute Torso (training bib or kit) + Shoulders
  gfx.fillStyle(shirtColor, 1);
  fillFastBevelRect(gfx, p.x - 3.5, p.y - 10.2, 7.0, 7.2, 1.4);

  // 4. Head & Hair
  gfx.fillStyle(skinColor, 1);
  fillFastCircle(gfx, p.x, p.y - 12.6, 2.4, 8);
  gfx.fillStyle(hairColor, 1);
  fillFastEllipse(gfx, p.x, p.y - 14.1, 2.5, 1.35, 8);
}

/**
 * Draws Home & Away FIFA Technical Areas along the North sideline (wy <= -21, safely
 * behind the North Assistant Referee at wy = -18), complete with:
 * - Dashed white Technical Area lines
 * - Glass-roofed 3D team dugouts & bucket seats
 * - Seated substitute players & assistant coaches
 * - Standing Head Coaches (감독관) & Fourth Official / Match Commissioner Desk
 */
function drawTeamDugoutsAndBenches(
  gfx: Phaser.GameObjects.Graphics,
  timeOfDay: StadiumTimeOfDay
): void {
  const isNight = timeOfDay === 'night';

  const dugouts: {
    startX: number;
    endX: number;
    kitCol: number;
    bibCol: number;
    seatCol: number;
    trimCol: number;
    coachSuitCol: number;
    coachTieCol: number;
    coachWx: number;
  }[] = [
    {
      startX: PITCH_HALF_W - 270,
      endX: PITCH_HALF_W - 90,
      kitCol: 0x245484,
      bibCol: 0xF59E0B,
      seatCol: 0x1D3E63,
      trimCol: 0xD4AF37,
      coachSuitCol: 0x1A2738,
      coachTieCol: 0xD4AF37,
      coachWx: PITCH_HALF_W - 107,
    },
    {
      startX: PITCH_HALF_W + 90,
      endX: PITCH_HALF_W + 270,
      kitCol: 0xBA2D2D,
      bibCol: 0x2ECC71,
      seatCol: 0x8F2424,
      trimCol: 0xE5E7EB,
      coachSuitCol: 0x2A2327,
      coachTieCol: 0xE74C3C,
      coachWx: PITCH_HALF_W + 107,
    },
  ];

  const skinTones = [0xF5D4AF, 0xE8BC91, 0xC99063, 0x8B5836];
  const hairTones = [0x171210, 0x2E2016, 0x5B3D24, 0xC49A42];
  const shelterH = 15;

  for (let dIdx = 0; dIdx < dugouts.length; dIdx++) {
    const d = dugouts[dIdx];
    const boxMinX = d.startX - 8;
    const boxMaxX = d.endX + 8;
    const boxTopY = -50;
    const boxBotY = -21;

    // 1. FIFA Technical Area Dashed White Perimeter Box
    gfx.lineStyle(1.4, 0xFFFFFF, 0.78);
    drawIsoLine(gfx, boxMinX, boxTopY, boxMaxX, boxTopY);
    for (let x = boxMinX; x < boxMaxX - 6; x += 14) {
      drawIsoLine(gfx, x, boxBotY, Math.min(boxMaxX, x + 8), boxBotY);
    }
    for (let y = boxTopY; y < boxBotY - 4; y += 10) {
      drawIsoLine(gfx, boxMinX, y, boxMinX, Math.min(boxBotY, y + 5));
      drawIsoLine(gfx, boxMaxX, y, boxMaxX, Math.min(boxBotY, y + 5));
    }

    // 2. Dugout Concrete Base Pad
    drawIsoRect(gfx, d.startX, -50, d.endX - d.startX, 18, 0x292E37, 1.0);
    strokeIsoRect(gfx, d.startX, -50, d.endX - d.startX, 18, 0x4A5260, 1.2, 0.9);

    // 3. Bucket Seats + Seated Substitute Players & Assistant Coach (drawn BEFORE translucent glass roof!)
    const seatCount = 6;
    const stepX = (d.endX - d.startX - 32) / (seatCount - 1);
    for (let i = 0; i < seatCount; i++) {
      const sx = d.startX + 16 + i * stepX;
      const isAssistantCoach = (dIdx === 0 && i === seatCount - 1) || (dIdx === 1 && i === 0);
      const wearBib = !isAssistantCoach && i % 2 === 1;
      const shirtCol = isAssistantCoach ? d.coachSuitCol : (wearBib ? d.bibCol : d.kitCol);
      const shortsCol = isAssistantCoach ? 0x14171D : 0x1F242D;
      const skinCol = skinTones[(i + dIdx * 2) % skinTones.length];
      const hairCol = hairTones[(i * 3 + dIdx) % hairTones.length];

      drawSeatedBenchPerson(gfx, sx, -42, d.seatCol, shirtCol, shortsCol, skinCol, hairCol, d.trimCol);
    }

    // 4. Translucent 3D Glass & Steel Shelter Frame + Canopy Roof
    // Rear & Side Acrylic Glass Walls
    fillRaisedIsoQuad(
      gfx,
      d.startX, -49, 0,
      d.endX, -49, 0,
      d.endX, -49, shelterH,
      d.startX, -49, shelterH,
      0x9AC8EB,
      isNight ? 0.18 : 0.24
    );
    fillRaisedIsoQuad(
      gfx,
      d.startX, -49, 0,
      d.startX, -33, 0,
      d.startX, -33, shelterH,
      d.startX, -49, shelterH,
      0x9AC8EB,
      0.20
    );
    fillRaisedIsoQuad(
      gfx,
      d.endX, -49, 0,
      d.endX, -33, 0,
      d.endX, -33, shelterH,
      d.endX, -49, shelterH,
      0x9AC8EB,
      0.20
    );

    // Translucent Glass Canopy Roof (lets spectators/camera see players inside clearly)
    fillRaisedIsoQuad(
      gfx,
      d.startX - 2, -50, shelterH,
      d.endX + 2, -50, shelterH,
      d.endX + 2, -32, shelterH,
      d.startX - 2, -32, shelterH,
      0xB8DCFA,
      isNight ? 0.20 : 0.28
    );

    // Steel Roof Ribs & Team Fascia Bar
    fillRaisedIsoQuad(
      gfx,
      d.startX - 2, -32, shelterH - 2,
      d.endX + 2, -32, shelterH - 2,
      d.endX + 2, -32, shelterH,
      d.startX - 2, -32, shelterH,
      d.kitCol,
      0.94
    );

    const roofTL = worldToIso(d.startX - 2, -50);
    const roofTR = worldToIso(d.endX + 2, -50);
    const roofBR = worldToIso(d.endX + 2, -32);
    const roofBL = worldToIso(d.startX - 2, -32);
    gfx.lineStyle(1.4, d.trimCol, 0.85);
    gfx.beginPath();
    gfx.moveTo(roofTL.x, roofTL.y - shelterH);
    gfx.lineTo(roofTR.x, roofTR.y - shelterH);
    gfx.lineTo(roofBR.x, roofBR.y - shelterH);
    gfx.lineTo(roofBL.x, roofBL.y - shelterH);
    gfx.closePath();
    gfx.strokePath();

    // Vertical structural corner struts
    gfx.lineStyle(1.6, 0x1D222B, 0.9);
    for (const [px, py] of [
      [d.startX, -32],
      [d.endX, -32],
      [d.startX, -49],
      [d.endX, -49],
    ]) {
      const pBase = worldToIso(px, py);
      gfx.lineBetween(pBase.x, pBase.y, pBase.x, pBase.y - shelterH);
    }

    // 5. Standing Head Coach / Manager (감독관) directing inside Technical Area
    drawTechnicalAreaFigure(
      gfx,
      d.coachWx,
      -26,
      d.coachSuitCol,
      d.coachTieCol,
      skinTones[dIdx],
      hairTones[dIdx + 1],
      true
    );
  }

  // 6. Match Commissioner / Fourth Official Desk (대기심 & 경기 감독관 테이블) flanking the tunnel
  drawIsoRect(gfx, PITCH_HALF_W - 81, -44, 22, 12, 0x1B202A, 1.0);
  strokeIsoRect(gfx, PITCH_HALF_W - 81, -44, 22, 12, 0xD4AF37, 1.3, 0.92);
  // Glowing Electronic Substitution LED Board resting on the Fourth Official Desk
  drawIsoRect(gfx, PITCH_HALF_W - 77, -41, 14, 5, 0x0A0E14, 1.0);
  drawIsoRect(gfx, PITCH_HALF_W - 75, -40, 10, 3, 0x4CD964, 0.9);
  drawTechnicalAreaFigure(gfx, PITCH_HALF_W - 70, -31, 0x1E242E, 0xE6F542, 0xF0C9A0, 0x231A14, true);
}

/**
 * Draws a 3D goal frame with realistic net mesh and depth
 */
function draw3DGoal(
  gfx: Phaser.GameObjects.Graphics,
  goalX: number,
  isLeft: boolean
): void {
  const netDepth = isLeft ? -GOAL_DEPTH : GOAL_DEPTH;
  const postColor = 0xF5F5F5;
  const netLineColor = 0xCCCCCC;

  const tl = worldToIso(goalX, GOAL_Y_MIN);
  const tr = worldToIso(goalX + netDepth, GOAL_Y_MIN);
  const br = worldToIso(goalX + netDepth, GOAL_Y_MAX);
  const bl = worldToIso(goalX, GOAL_Y_MAX);

  gfx.fillStyle(0xFFFFFF, 0.22);
  gfx.beginPath();
  gfx.moveTo(tl.x, tl.y);
  gfx.lineTo(tr.x, tr.y);
  gfx.lineTo(br.x, br.y);
  gfx.lineTo(bl.x, bl.y);
  gfx.closePath();
  gfx.fillPath();

  gfx.lineStyle(1, netLineColor, 0.4);
  const gridSteps = 6;
  for (let i = 1; i < gridSteps; i++) {
    const ratio = i / gridSteps;
    const yTop = Phaser.Math.Linear(tl.y, tr.y, ratio);
    const xTop = Phaser.Math.Linear(tl.x, tr.x, ratio);
    const yBot = Phaser.Math.Linear(bl.y, br.y, ratio);
    const xBot = Phaser.Math.Linear(bl.x, br.x, ratio);
    gfx.lineBetween(xTop, yTop, xBot, yBot);
  }

  gfx.lineStyle(4, postColor, 1.0);
  gfx.lineBetween(tl.x, tl.y, tr.x, tr.y);
  gfx.lineBetween(bl.x, bl.y, br.x, br.y);
  gfx.lineBetween(tl.x, tl.y, bl.x, bl.y);
  gfx.lineStyle(2, postColor, 0.7);
  gfx.lineBetween(tr.x, tr.y, br.x, br.y);
}

/**
 * Draws a broadcast camera operator positioned clearly beside their camera:
 * - 'tripod': Large studio broadcast camera on a 3-legged tripod with cameraman standing side-by-side holding pan handles
 * - 'photographer': Press photographer on folding stool beside a monopod + white super-telephoto DSLR
 */
function drawCameramanFigure(
  gfx: Phaser.GameObjects.Graphics,
  wx: number,
  wy: number,
  aimWx: number,
  aimWy: number,
  style: 'shoulder' | 'tripod' | 'photographer',
  isNight: boolean,
  seed: number
): void {
  const p = worldToIso(wx, wy);
  const aim = worldToIso(aimWx, aimWy);
  const rawDx = aim.x - p.x;
  const rawDy = aim.y - p.y;
  const len = Math.hypot(rawDx, rawDy) || 1;
  const dirX = rawDx / len;
  const dirY = rawDy / len;
  // Perpendicular screen unit vector so cameraman stands distinctly side-by-side next to the camera
  const sideX = -dirY;
  const sideY = dirX;

  const skinPalette = [0xF5D2AC, 0xE7BC92, 0xCA9164, 0x8D5A36];
  const hairPalette = [0x171210, 0x312217, 0x5A3E28, 0x262B34];
  const vestPalette = [0xF59E0B, 0x84CC16, 0xF97316, 0x22C55E];
  const skin = skinPalette[seed % skinPalette.length];
  const hair = hairPalette[(seed >> 2) % hairPalette.length];
  const vest = vestPalette[(seed >> 3) % vestPalette.length];

  if (style === 'photographer') {
    const camX = p.x - sideX * 4.5 + dirX * 1.5;
    const camY = p.y - sideY * 2.2 + dirY * 1.0;
    const opX = p.x + sideX * 5.2 - dirX * 1.0;
    const opY = p.y + sideY * 2.8 - dirY * 0.8;

    // Ground shadows
    gfx.fillStyle(0x0E1214, 0.42);
    fillFastEllipse(gfx, opX + 1.5, opY + 3, 7.5, 3.6, 8);
    fillFastEllipse(gfx, camX + 1, camY + 3, 4.0, 2.2, 8);

    // Subtle coiled press cable
    gfx.lineStyle(1.2, 0x1A1D22, 0.72);
    gfx.lineBetween(opX, opY + 2, opX - dirX * 9, opY + 4);

    // Monopod + White Super-Telephoto DSLR Camera beside photographer
    const drawPhotoCamera = () => {
      const mountY = camY - 12.5;
      gfx.lineStyle(1.6, 0x8A93A4, 0.95);
      gfx.lineBetween(camX, camY + 2.5, camX, mountY + 2);
      gfx.fillStyle(0x14171D, 1);
      fillFastCircle(gfx, camX, mountY, 2.8, 8);

      const tipX = camX + dirX * 12.0;
      const tipY = mountY + dirY * 12.0;
      gfx.lineStyle(4.2, 0xECEFF4, 1.0);
      gfx.lineBetween(camX + dirX * 1.5, mountY + dirY * 1.5, tipX, tipY);
      gfx.lineStyle(4.4, 0xE53935, 1.0);
      gfx.lineBetween(camX + dirX * 8.4, mountY + dirY * 8.4, camX + dirX * 9.8, mountY + dirY * 9.8);
      gfx.fillStyle(0x111419, 1);
      fillFastCircle(gfx, tipX, tipY, 2.5, 8);
      gfx.fillStyle(0x7DD3FC, 0.95);
      fillFastCircle(gfx, tipX + dirX * 0.8, tipY + dirY * 0.8, 1.3, 8);
    };

    // Seated Photographer on folding press stool
    const drawPhotoOp = () => {
      gfx.lineStyle(1.5, 0x242933, 0.95);
      gfx.lineBetween(opX - 4, opY - 4, opX - 5, opY + 3);
      gfx.lineBetween(opX + 4, opY - 4, opX + 5, opY + 3);
      gfx.fillStyle(0x181B22, 1);
      gfx.fillRect(opX - 5, opY - 6, 10, 3);

      gfx.fillStyle(0x1A1E26, 1);
      gfx.fillRect(opX - 3.5, opY - 4, 2.8, 5);
      gfx.fillRect(opX + 0.7, opY - 4, 2.8, 5);

      gfx.fillStyle(vest, 1);
      fillFastBevelRect(gfx, opX - 4.4, opY - 14.5, 8.8, 9.2, 1.5);
      gfx.fillStyle(0x1E222A, 0.9);
      gfx.fillRect(opX - 2.6, opY - 11.5, 5.2, 1.4);

      gfx.fillStyle(skin, 1);
      fillFastCircle(gfx, opX, opY - 17.6, 2.7, 8);
      gfx.fillStyle(0x1B2028, 1);
      fillFastEllipse(gfx, opX, opY - 19.3, 3.0, 1.6, 8);
      gfx.fillRect(opX + dirX * 1.2 - 1.5, opY - 18.8, 4.2, 1.2);

      // Arms reaching sideways to brace white lens
      gfx.lineStyle(2.0, vest, 1);
      gfx.lineBetween(opX - sideX * 3.0, opY - 13, camX + dirX * 3.5, camY - 12.5 + dirY * 3.5);
    };

    if (opY < camY) {
      drawPhotoOp();
      drawPhotoCamera();
    } else {
      drawPhotoCamera();
      drawPhotoOp();
    }
    return;
  }

  // 'tripod' (or fallback 'shoulder'): Clear side-by-side Standing Cameraman + Tripod Studio Camera Rig!
  const camX = p.x - sideX * 6.5 + dirX * 1.5;
  const camY = p.y - sideY * 3.5 + dirY * 1.0;
  const opX = p.x + sideX * 9.5 - dirX * 2.5;
  const opY = p.y + sideY * 5.2 - dirY * 1.5;
  const headY = camY - 15.5;

  // Separate ground shadows for camera tripod & cameraman
  gfx.fillStyle(0x0E1214, 0.44);
  fillFastEllipse(gfx, opX + 1.5, opY + 3, 7.0, 3.4, 8);
  fillFastEllipse(gfx, camX + 1.0, camY + 3, 6.2, 3.0, 8);

  // Coiled broadcast cable from camera to floor
  gfx.lineStyle(1.3, 0x1A1D22, 0.78);
  gfx.lineBetween(camX, camY + 2, opX - dirX * 8, opY + 4);

  const drawTripodCamera = () => {
    // 3-Legged Metallic Tripod
    gfx.lineStyle(1.7, 0x94A3B8, 0.98);
    gfx.lineBetween(camX, headY + 2, camX - 5.4, camY + 4);
    gfx.lineBetween(camX, headY + 2, camX + 5.4, camY + 4);
    gfx.lineBetween(camX, headY + 2, camX, camY - 1.5);
    gfx.fillStyle(0x222834, 1);
    fillFastCircle(gfx, camX, headY + 1, 2.7, 8);

    // Heavy Studio Box Broadcast Camera + Pan Handle + Long Zoom Lens
    const rearX = camX - dirX * 5.5;
    const rearY = headY - dirY * 5.5;
    const frontX = camX + dirX * 6.5;
    const frontY = headY + dirY * 6.5;
    const tipX = frontX + dirX * 8.5;
    const tipY = frontY + dirY * 8.5;

    // Rear pan-handle bar extending toward cameraman
    gfx.lineStyle(1.6, 0x64748B, 0.95);
    gfx.lineBetween(rearX, rearY + 1, rearX - dirX * 2.8 + sideX * 3.0, rearY + 2.5);

    // Rear glowing return monitor screen
    gfx.fillStyle(0x38BDF8, isNight ? 0.94 : 0.80);
    fillFastCircle(gfx, rearX, rearY - 1.5, 2.1, 8);

    // Box camera housing + top carry handle
    gfx.lineStyle(7.0, 0x141821, 1);
    gfx.lineBetween(rearX, rearY, frontX, frontY);
    gfx.lineStyle(5.0, 0x333B4D, 0.95);
    gfx.lineBetween(rearX + dirX * 1.5, rearY + dirY * 1.5 - 1, frontX, frontY - 1);
    gfx.lineStyle(1.6, 0x64748B, 0.9);
    gfx.lineBetween(rearX + dirX * 2, rearY - 3.6, frontX - dirX * 2, frontY - 3.6);

    // Pro telephoto lens barrel + matte-box + sky-blue lens glass glint
    gfx.lineStyle(4.2, 0x28303F, 1);
    gfx.lineBetween(frontX, frontY, tipX, tipY);
    gfx.fillStyle(0x0E1116, 1);
    fillFastCircle(gfx, tipX, tipY, 3.1, 8);
    gfx.fillStyle(0x7DD3FC, 0.98);
    fillFastCircle(gfx, tipX + dirX * 1.0, tipY + dirY * 1.0, 1.5, 8);

    // Glowing Red ON-AIR / REC Tally LED
    if (isNight) {
      gfx.fillStyle(0xFF2D20, 0.36);
      fillFastCircle(gfx, camX, headY - 4.6, 4.6, 8);
    }
    gfx.fillStyle(0xFF3B30, 1);
    fillFastCircle(gfx, camX, headY - 4.6, 1.7, 8);
  };

  const drawStandingOperator = () => {
    // Standing Trousers
    gfx.fillStyle(0x171A21, 1);
    gfx.fillRect(opX - 3.2, opY - 7.5, 2.6, 9.2);
    gfx.fillRect(opX + 0.6, opY - 7.5, 2.6, 9.2);

    // Media Jacket + High-Vis Press Vest
    gfx.fillStyle(0x232834, 1);
    fillFastBevelRect(gfx, opX - 4.6, opY - 17, 9.2, 10, 1.6);
    gfx.fillStyle(vest, 0.96);
    fillFastBevelRect(gfx, opX - 4.1, opY - 16.2, 8.2, 8.6, 1.4);
    gfx.fillStyle(0x14171E, 0.85);
    gfx.fillRect(opX - 2.6, opY - 13.0, 5.2, 1.5);

    // Head & Hair
    gfx.fillStyle(skin, 1);
    fillFastCircle(gfx, opX, opY - 20.2, 2.8, 8);
    gfx.fillStyle(hair, 1);
    fillFastEllipse(gfx, opX, opY - 22.0, 2.9, 1.6, 8);

    // Broadcast Headset headband + earcup
    gfx.fillStyle(0x111318, 1);
    gfx.fillRect(opX - 3.2, opY - 21.4, 1.3, 2.8);
    gfx.fillRect(opX + 1.9, opY - 21.4, 1.3, 2.8);
    gfx.lineStyle(1.3, 0x111318, 0.95);
    gfx.lineBetween(opX - 2.6, opY - 22.2, opX + 2.6, opY - 22.2);

    // Side-by-side Arms reaching cleanly onto camera rear pan handles
    const handleX = camX - dirX * 5.5;
    const handleY = headY - dirY * 5.5 + 1.5;
    gfx.lineStyle(2.1, 0x232834, 1);
    gfx.lineBetween(opX - sideX * 3.8, opY - 15.0, handleX, handleY);
    gfx.lineBetween(opX + sideX * 3.2, opY - 14.2, handleX + sideX * 2.2, handleY + 1.0);
  };

  if (opY < camY) {
    drawStandingOperator();
    drawTripodCamera();
  } else {
    drawTripodCamera();
    drawStandingOperator();
  }
}

/**
 * Places 8 pitchside broadcast cameras & cameramen STRICTLY in outer corners and behind-goal zones
 * (zero cameras in midfield/center sidelines!).
 */
function drawPitchsideCameramen(
  gfx: Phaser.GameObjects.Graphics,
  timeOfDay: StadiumTimeOfDay
): void {
  const isNight = timeOfDay === 'night';
  const rigs: {
    wx: number;
    wy: number;
    aimWx: number;
    aimWy: number;
    style: 'shoulder' | 'tripod' | 'photographer';
    seed: number;
  }[] = [
    // Outer Corner Sidelines (strictly outside pitch, clear of midfield, dugouts & linesmen)
    { wx: 130, wy: -36, aimWx: 340, aimWy: 320, style: 'tripod', seed: 41 },
    { wx: PITCH_WIDTH - 130, wy: -36, aimWx: PITCH_WIDTH - 340, aimWy: 320, style: 'tripod', seed: 53 },
    { wx: 140, wy: PITCH_HEIGHT + 36, aimWx: 340, aimWy: PITCH_HEIGHT - 320, style: 'tripod', seed: 23 },
    { wx: PITCH_WIDTH - 140, wy: PITCH_HEIGHT + 36, aimWx: PITCH_WIDTH - 340, aimWy: PITCH_HEIGHT - 320, style: 'tripod', seed: 37 },
    // Behind Left Goal (wx = -36, clear of goal net wy=[438..562])
    { wx: -36, wy: 240, aimWx: 180, aimWy: PITCH_HALF_H, style: 'tripod', seed: 67 },
    { wx: -36, wy: PITCH_HEIGHT - 240, aimWx: 180, aimWy: PITCH_HALF_H, style: 'photographer', seed: 73 },
    // Behind Right Goal (wx = PITCH_WIDTH + 36 = 1636, clear of goal net wy=[438..562])
    { wx: PITCH_WIDTH + 36, wy: 240, aimWx: PITCH_WIDTH - 180, aimWy: PITCH_HALF_H, style: 'photographer', seed: 89 },
    { wx: PITCH_WIDTH + 36, wy: PITCH_HEIGHT - 240, aimWx: PITCH_WIDTH - 180, aimWy: PITCH_HALF_H, style: 'tripod', seed: 97 },
  ];

  // Depth sort back-to-front in isometric order before painting
  rigs.sort((a, b) => (a.wx + a.wy) - (b.wx + b.wy));
  for (const rig of rigs) {
    drawCameramanFigure(gfx, rig.wx, rig.wy, rig.aimWx, rig.aimWy, rig.style, isNight, rig.seed);
  }
}

// ── Goal Position Getters ──

export interface GoalPosition {
  x: number;
  centerY: number;
  yMin: number;
  yMax: number;
}

export function getGoalPositions(): { leftGoal: GoalPosition; rightGoal: GoalPosition } {
  return {
    leftGoal: {
      x: 0,
      centerY: PITCH_HALF_H,
      yMin: GOAL_Y_MIN,
      yMax: GOAL_Y_MAX,
    },
    rightGoal: {
      x: PITCH_WIDTH,
      centerY: PITCH_HALF_H,
      yMin: GOAL_Y_MIN,
      yMax: GOAL_Y_MAX,
    },
  };
}

// ================================================================
// AERIAL STADIUM EXTERIOR SHELL & SURROUNDING CITY STREETSCAPE
// ================================================================

/**
 * Draws the outer curved stadium dome foundation wall skirt + 4 plaza corner entrance stone staircases
 * before painting the interior concentric seating bowl.
 */
function drawStadiumDomeBase(
  gfx: Phaser.GameObjects.Graphics,
  pad: number,
  crowdD: number,
  timeOfDay: StadiumTimeOfDay = 'day'
): void {
  const isNight = timeOfDay === 'night';
  const rRoofOut = pad + crowdD + 48; // 248
  const wallCol = isNight ? 0x29303D : 0x7A776E;
  const baseRingCol = isNight ? 0x1A1E28 : 0x5B5952;

  // Concrete dome exterior plinth & curved vertical wall skirt rising from plaza to outer dome rim
  fillIsoRoundedBowl(gfx, rRoofOut + 3, baseRingCol, 1.0);
  fillIsoAnnularBowl(gfx, rRoofOut - 2, rRoofOut + 2, wallCol, 1.0, 6, -6, 10);

  // 4 Exterior Curved Corner Gate Apron Steps leading up into the 4 corner entrances
  for (const c of BOWL_CORNERS) {
    const aMid = (c.aStart + c.aEnd) * 0.5;
    const aL = aMid - 0.25;
    const aR = aMid + 0.25;
    fillIsoCornerWedge(gfx, c.cx, c.cy, rRoofOut - 4, rRoofOut + 24, aL, aR, isNight ? 0x2B3240 : 0x8F8C83, 1.0, 0, 0, 5);
    fillIsoCornerWedge(gfx, c.cx, c.cy, rRoofOut - 4, rRoofOut + 22, aMid - 0.11, aMid + 0.11, 0x6B1F2E, 0.92, 0, 0, 4);
    for (let sr = rRoofOut + 4; sr <= rRoofOut + 20; sr += 8) {
      drawIsoArc(gfx, c.cx, c.cy, sr, aL + 0.01, aR - 0.01, 0xD4AF37, 1.2, 6);
    }
  }
}

/**
 * Draws the sculpted open-top rounded dome roof ring (`R = 200..248`), radial roof ribs,
 * inner translucent glass sky-overhang lip, 4 corner entrance gate arches, and 4 floodlight towers.
 */
function drawOpenTopDomeRoofRing(
  gfx: Phaser.GameObjects.Graphics,
  pad: number,
  crowdD: number,
  timeOfDay: StadiumTimeOfDay = 'day'
): void {
  const isNight = timeOfDay === 'night';
  const isNoon = timeOfDay === 'noon';
  const rRoofIn = pad + crowdD; // 200
  const rRoofMid = rRoofIn + 24; // 224
  const rRoofOut = rRoofIn + 48; // 248
  const zIn = 12;
  const zMid = 9;
  const zOut = 6;

  const rimColor = isNoon ? 0xE4E1D9 : (isNight ? 0x5A6170 : 0xD5D1C8);
  const edgeCol = isNight ? 0x2F3542 : 0x7A776E;
  const ribCol = isNight ? 0x454B59 : 0x9E9A90;

  // Inner translucent skylight glass overhang lip framing the open stadium sky (does not block seats!)
  fillIsoAnnularBowl(gfx, rRoofIn - 8, rRoofIn, 0xDCE7F2, isNight ? 0.15 : 0.24, zIn, zIn, 10);

  // Main sloped curved open-top dome roof shell (200 -> 248)
  fillIsoAnnularBowl(gfx, rRoofIn, rRoofOut, rimColor, 1.0, zIn, zOut, 10);

  // Crisp structural rings along inner opening, mid champagne-gold halo, and outer parapet
  strokeIsoRoundedBowl(gfx, rRoofOut, edgeCol, 2.4, 0.95, zOut, 10);
  strokeIsoRoundedBowl(gfx, rRoofMid, 0xB89B68, 2.0, 0.88, zMid, 10);
  strokeIsoRoundedBowl(gfx, rRoofIn, isNight ? 0x202530 : 0x484C54, 2.2, 0.92, zIn, 10);

  // Radial curved dome roof ribs along straight flanks and fanning around all 4 rounded corners
  gfx.lineStyle(1.3, ribCol, 0.72);
  for (let x = 60; x <= PITCH_WIDTH - 60; x += 105) {
    const nIn = worldToIso(x, -rRoofIn);
    const nOut = worldToIso(x, -rRoofOut);
    gfx.lineBetween(nIn.x, nIn.y - zIn, nOut.x, nOut.y - zOut);

    const sIn = worldToIso(x, PITCH_HEIGHT + rRoofIn);
    const sOut = worldToIso(x, PITCH_HEIGHT + rRoofOut);
    gfx.lineBetween(sIn.x, sIn.y - zIn, sOut.x, sOut.y - zOut);
  }
  for (let y = 55; y <= PITCH_HEIGHT - 55; y += 95) {
    const wIn = worldToIso(-rRoofIn, y);
    const wOut = worldToIso(-rRoofOut, y);
    gfx.lineBetween(wIn.x, wIn.y - zIn, wOut.x, wOut.y - zOut);

    const eIn = worldToIso(PITCH_WIDTH + rRoofIn, y);
    const eOut = worldToIso(PITCH_WIDTH + rRoofOut, y);
    gfx.lineBetween(eIn.x, eIn.y - zIn, eOut.x, eOut.y - zOut);
  }
  for (const c of BOWL_CORNERS) {
    const aMid = (c.aStart + c.aEnd) * 0.5;
    for (let k = 0; k <= 6; k++) {
      const ang = c.aStart + (k / 6) * (c.aEnd - c.aStart);
      const pIn = worldToIso(c.cx + Math.cos(ang) * rRoofIn, c.cy + Math.sin(ang) * rRoofIn);
      const pOut = worldToIso(c.cx + Math.cos(ang) * rRoofOut, c.cy + Math.sin(ang) * rRoofOut);
      gfx.lineBetween(pIn.x, pIn.y - zIn, pOut.x, pOut.y - zOut);
    }

    // Highlighted Curved Corner Dome Gate Archway on the roof rim
    fillIsoCornerWedge(gfx, c.cx, c.cy, rRoofIn, rRoofOut + 2, aMid - 0.25, aMid + 0.25, isNight ? 0x1D2534 : 0x2E3646, 0.96, zIn + 3, zOut + 2, 5);
    fillIsoCornerWedge(gfx, c.cx, c.cy, rRoofOut - 4, rRoofOut + 3, aMid - 0.26, aMid + 0.26, 0xD4AF37, 0.95, zOut + 2, zOut + 2, 5);

    // Corner Floodlight Tower seated slightly beside the gate archway so gates stay clear
    const flAng = aMid - 0.34;
    const flIso = worldToIso(c.cx + Math.cos(flAng) * (rRoofMid + 2), c.cy + Math.sin(flAng) * (rRoofMid + 2));
    const fy = flIso.y - zMid;
    if (isNight) {
      gfx.fillStyle(0xFFF6D6, 0.14);
      fillFastCircle(gfx, flIso.x, fy - 4, 46, 12);
      gfx.fillStyle(0xFFF6D6, 0.28);
      fillFastCircle(gfx, flIso.x, fy - 4, 24, 12);
    } else if (timeOfDay === 'day') {
      gfx.fillStyle(0xFFF6D6, 0.12);
      fillFastCircle(gfx, flIso.x, fy - 4, 20, 12);
    }
    gfx.fillStyle(0x262A34, 0.96);
    fillFastCircle(gfx, flIso.x, fy, 10, 12);
    gfx.fillStyle(isNight ? 0xFFFDF0 : 0xE6E4DC, 1);
    fillFastCircle(gfx, flIso.x, fy - 4, 6.2, 12);
    gfx.lineStyle(1.6, 0xD4AF37, 0.9);
    gfx.strokeCircle(flIso.x, fy - 4, 7.2);
  }
}

/**
 * Draws a flat top-down aerial 3D-extruded city building in isometric world space.
 */
function drawIsoBuilding3D(
  gfx: Phaser.GameObjects.Graphics,
  wx: number,
  wy: number,
  w: number,
  d: number,
  heightPx: number,
  roofColor: number,
  wallLeftColor: number,
  wallRightColor: number
): void {
  const tl = worldToIso(wx, wy);
  const tr = worldToIso(wx + w, wy);
  const br = worldToIso(wx + w, wy + d);
  const bl = worldToIso(wx, wy + d);

  // Soft South-East directional ground cast shadow
  const sx = heightPx * 0.45;
  const sy = heightPx * 0.25;
  gfx.fillStyle(0x111714, 0.30);
  gfx.beginPath();
  gfx.moveTo(tr.x, tr.y);
  gfx.lineTo(tr.x + sx, tr.y + sy);
  gfx.lineTo(br.x + sx, br.y + sy);
  gfx.lineTo(bl.x + sx, bl.y + sy);
  gfx.lineTo(bl.x, bl.y);
  gfx.lineTo(br.x, br.y);
  gfx.closePath();
  gfx.fillPath();

  // Left-front visible wall (bl -> br)
  gfx.fillStyle(wallLeftColor, 1);
  gfx.beginPath();
  gfx.moveTo(bl.x, bl.y);
  gfx.lineTo(br.x, br.y);
  gfx.lineTo(br.x, br.y - heightPx);
  gfx.lineTo(bl.x, bl.y - heightPx);
  gfx.closePath();
  gfx.fillPath();

  // Right-front visible wall (br -> tr)
  gfx.fillStyle(wallRightColor, 1);
  gfx.beginPath();
  gfx.moveTo(br.x, br.y);
  gfx.lineTo(tr.x, tr.y);
  gfx.lineTo(tr.x, tr.y - heightPx);
  gfx.lineTo(br.x, br.y - heightPx);
  gfx.closePath();
  gfx.fillPath();

  // Subtle horizontal floor bands on walls
  const floors = Math.max(1, Math.min(4, Math.floor(heightPx / 18)));
  gfx.lineStyle(1, 0x1A2029, 0.22);
  for (let f = 1; f <= floors; f++) {
    const dy = (f / (floors + 1)) * heightPx;
    gfx.lineBetween(bl.x, bl.y - dy, br.x, br.y - dy);
    gfx.lineBetween(br.x, br.y - dy, tr.x, tr.y - dy);
  }

  // Rooftop plane shifted upward by heightPx
  gfx.fillStyle(roofColor, 1);
  gfx.beginPath();
  gfx.moveTo(tl.x, tl.y - heightPx);
  gfx.lineTo(tr.x, tr.y - heightPx);
  gfx.lineTo(br.x, br.y - heightPx);
  gfx.lineTo(bl.x, bl.y - heightPx);
  gfx.closePath();
  gfx.fillPath();

  // Crisp parapet rim & interior roof terrace inset
  gfx.lineStyle(1.6, 0x22262E, 0.42);
  gfx.beginPath();
  gfx.moveTo(tl.x, tl.y - heightPx);
  gfx.lineTo(tr.x, tr.y - heightPx);
  gfx.lineTo(br.x, br.y - heightPx);
  gfx.lineTo(bl.x, bl.y - heightPx);
  gfx.closePath();
  gfx.strokePath();

  // Rooftop HVAC / skylight inset detail
  const inset = 0.22;
  const rtl = worldToIso(wx + w * inset, wy + d * inset);
  const rtr = worldToIso(wx + w * (1 - inset), wy + d * inset);
  const rbr = worldToIso(wx + w * (1 - inset), wy + d * (1 - inset));
  const rbl = worldToIso(wx + w * inset, wy + d * (1 - inset));
  gfx.fillStyle(0x161B22, 0.14);
  gfx.beginPath();
  gfx.moveTo(rtl.x, rtl.y - heightPx);
  gfx.lineTo(rtr.x, rtr.y - heightPx);
  gfx.lineTo(rbr.x, rbr.y - heightPx);
  gfx.lineTo(rbl.x, rbl.y - heightPx);
  gfx.closePath();
  gfx.fillPath();
}

/**
 * Draws an aerial street/park tree with ground shadow and layered sunlit foliage.
 */
function drawIsoTree(gfx: Phaser.GameObjects.Graphics, wx: number, wy: number, radius: number, seed: number): void {
  const p = worldToIso(wx, wy);
  const scaleVar = 0.9 + ((Math.abs(seed) % 5) * 0.05);
  const r = radius * scaleVar;

  // Offset ground shadow
  gfx.fillStyle(0x101712, 0.30);
  fillFastCircle(gfx, p.x + r * 0.45, p.y + r * 0.28, r * 0.96, 8);

  // Dark lower canopy
  gfx.fillStyle(0x214828, 1);
  fillFastCircle(gfx, p.x, p.y - r * 0.25, r, 12);

  // Mid emerald foliage
  gfx.fillStyle(seed % 2 === 0 ? 0x336C3B : 0x397542, 1);
  fillFastCircle(gfx, p.x - r * 0.10, p.y - r * 0.38, r * 0.80, 12);

  // Warm sunlit upper-left crown
  gfx.fillStyle(0x4E8E52, 0.92);
  fillFastCircle(gfx, p.x - r * 0.24, p.y - r * 0.50, r * 0.52, 8);
}

function shadeHexColor(hex: number, factor: number): number {
  const r = Math.min(255, Math.max(0, Math.round(((hex >> 16) & 0xff) * factor)));
  const g = Math.min(255, Math.max(0, Math.round(((hex >> 8) & 0xff) * factor)));
  const b = Math.min(255, Math.max(0, Math.round((hex & 0xff) * factor)));
  return (r << 16) | (g << 8) | b;
}

function drawIsoWallQuad(
  gfx: Phaser.GameObjects.Graphics,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  zBot: number,
  zTop: number,
  color: number,
  alpha = 1.0
): void {
  const a = worldToIso(ax, ay);
  const b = worldToIso(bx, by);
  gfx.fillStyle(color, alpha);
  gfx.fillTriangle(a.x, a.y - zBot, b.x, b.y - zBot, b.x, b.y - zTop);
  gfx.fillTriangle(a.x, a.y - zBot, b.x, b.y - zTop, a.x, a.y - zTop);
}

/**
 * Draws a 3D extruded isometric box from vertical height zBot to zTop (zero Earcut).
 */
function drawIsoBox3D(
  gfx: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  w: number,
  d: number,
  zBot: number,
  zTop: number,
  topCol: number,
  leftWallCol: number,
  rightWallCol: number,
  topStrokeCol?: number
): void {
  const tl = worldToIso(x, y);
  const tr = worldToIso(x + w, y);
  const br = worldToIso(x + w, y + d);
  const bl = worldToIso(x, y + d);

  // Left-front visible vertical wall (bl -> br)
  gfx.fillStyle(leftWallCol, 1);
  gfx.fillTriangle(bl.x, bl.y - zBot, br.x, br.y - zBot, br.x, br.y - zTop);
  gfx.fillTriangle(bl.x, bl.y - zBot, br.x, br.y - zTop, bl.x, bl.y - zTop);

  // Right-front visible vertical wall (br -> tr)
  gfx.fillStyle(rightWallCol, 1);
  gfx.fillTriangle(br.x, br.y - zBot, tr.x, tr.y - zBot, tr.x, tr.y - zTop);
  gfx.fillTriangle(br.x, br.y - zBot, tr.x, tr.y - zTop, br.x, br.y - zTop);

  // Top horizontal plane at zTop
  gfx.fillStyle(topCol, 1);
  gfx.fillTriangle(tl.x, tl.y - zTop, tr.x, tr.y - zTop, br.x, br.y - zTop);
  gfx.fillTriangle(tl.x, tl.y - zTop, br.x, br.y - zTop, bl.x, bl.y - zTop);

  if (topStrokeCol !== undefined) {
    gfx.lineStyle(1.1, topStrokeCol, 0.85);
    gfx.beginPath();
    gfx.moveTo(tl.x, tl.y - zTop);
    gfx.lineTo(tr.x, tr.y - zTop);
    gfx.lineTo(br.x, br.y - zTop);
    gfx.lineTo(bl.x, bl.y - zTop);
    gfx.closePath();
    gfx.strokePath();
  }
}

/**
 * Draws a true 3D extruded sedan/SUV or team coach bus aligned along X or Y road lanes.
 * Features directional shaded side walls, wheels with hubs, tinted 3D glass cabins,
 * panoramic bus windows & HVAC roof pods, plus optional night headlight cones & Golden VIP trim.
 */
export function drawIsoVehicle(
  gfx: Phaser.GameObjects.Graphics,
  wx: number,
  wy: number,
  length: number,
  width: number,
  heading: 'x' | 'y',
  dirSign: 1 | -1,
  bodyColor: number,
  isBus: boolean = false,
  options?: { isNight?: boolean; isGolden?: boolean }
): void {
  const isNight = Boolean(options?.isNight);
  const isGolden = Boolean(options?.isGolden);
  const chassisTop = isGolden ? 0xE6C24C : shadeHexColor(bodyColor, 1.06);
  const chassisLeft = isGolden ? 0xB89124 : shadeHexColor(bodyColor, 0.78);
  const chassisRight = isGolden ? 0x947218 : shadeHexColor(bodyColor, 0.62);
  const roofColor = isGolden ? 0xFFF1B8 : (isBus ? 0xD4AF37 : shadeHexColor(bodyColor, 1.12));

  const vx = heading === 'x' ? length : width;
  const vy = heading === 'y' ? length : width;
  const x0 = wx - vx * 0.5;
  const y0 = wy - vy * 0.5;

  // 1. Isometric Headlight Beam Cones during Night matches (strictly along asphalt lane axis)
  if (isNight) {
    const beamLen = isBus ? 88 : 66;
    const beamHalfSpread = isBus ? 22 : 16;
    const latOffset = (heading === 'x' ? vy : vx) * 0.27;
    const frontAxis = heading === 'x'
      ? wx + dirSign * (vx * 0.48)
      : wy + dirSign * (vy * 0.48);

    for (const side of [-1, 1]) {
      const originWx = heading === 'x' ? frontAxis : wx + side * latOffset;
      const originWy = heading === 'y' ? frontAxis : wy + side * latOffset;
      const farA = heading === 'x'
        ? worldToIso(frontAxis + dirSign * beamLen, wy + side * (latOffset + beamHalfSpread))
        : worldToIso(wx + side * (latOffset + beamHalfSpread), frontAxis + dirSign * beamLen);
      const farB = heading === 'x'
        ? worldToIso(frontAxis + dirSign * beamLen, wy + side * (latOffset - beamHalfSpread * 0.45))
        : worldToIso(wx + side * (latOffset - beamHalfSpread * 0.45), frontAxis + dirSign * beamLen);
      const p0 = worldToIso(originWx, originWy);

      gfx.fillStyle(0xFFE799, 0.14);
      gfx.fillTriangle(p0.x, p0.y - 1, farA.x, farA.y, farB.x, farB.y);
      gfx.fillStyle(0xFFF3C4, 0.18);
      gfx.fillTriangle(
        p0.x, p0.y - 1,
        (p0.x + farA.x) * 0.5, (p0.y + farA.y) * 0.5,
        (p0.x + farB.x) * 0.5, (p0.y + farB.y) * 0.5
      );
    }
  }

  // 2. Ground Drop Shadow (offset South-East matching sun direction)
  drawIsoRect(gfx, x0 + (isBus ? 6 : 4), y0 + (isBus ? 7 : 5), vx, vy, 0x0F1317, 0.44);

  // 3. Dark Rubber Tires & Alloy Hubcaps along visible curbside edge
  const tireR = isBus ? 4.2 : 3.2;
  const hubR = isBus ? 1.8 : 1.4;
  for (const tFrac of [0.22, 0.78]) {
    const tPos = heading === 'x'
      ? worldToIso(x0 + vx * tFrac, y0 + vy)
      : worldToIso(x0 + vx, y0 + vy * tFrac);
    gfx.fillStyle(0x101318, 0.98);
    fillFastCircle(gfx, tPos.x, tPos.y - 2.0, tireR, 8);
    gfx.fillStyle(0x94A3B8, 0.92);
    fillFastCircle(gfx, tPos.x, tPos.y - 2.0, hubR, 8);
  }

  if (isBus) {
    // 4-A. Tall 3D Coach Bus Body (z = 3..19px)
    drawIsoBox3D(
      gfx,
      x0, y0, vx, vy,
      3, 19,
      roofColor,
      chassisLeft,
      chassisRight,
      isGolden ? 0x7A5710 : 0x1A1E26
    );

    // Champagne-gold livery stripe along visible side & end walls
    drawIsoWallQuad(gfx, x0, y0 + vy, x0 + vx, y0 + vy, 6.5, 8.5, 0xE8C868, 0.95);
    drawIsoWallQuad(gfx, x0 + vx, y0 + vy, x0 + vx, y0, 6.5, 8.5, 0xD4AF37, 0.95);

    // Panoramic tinted windows (4 bays along long side + end windshield)
    const winCol = isNight ? 0x2B445E : 0x1E334B;
    if (heading === 'x') {
      for (let b = 0; b < 4; b++) {
        const bx0 = x0 + vx * (0.09 + b * 0.215);
        const bx1 = bx0 + vx * 0.175;
        drawIsoWallQuad(gfx, bx0, y0 + vy, bx1, y0 + vy, 10.5, 16.5, winCol, 0.96);
        if (isNight) {
          drawIsoWallQuad(gfx, bx0, y0 + vy, bx1, y0 + vy, 11.2, 15.6, 0xFFE6A3, 0.30);
        }
      }
      drawIsoWallQuad(gfx, x0 + vx, y0 + vy * 0.88, x0 + vx, y0 + vy * 0.12, 10.5, 16.5, winCol, 0.96);
    } else {
      for (let b = 0; b < 4; b++) {
        const by0 = y0 + vy * (0.09 + b * 0.215);
        const by1 = by0 + vy * 0.175;
        drawIsoWallQuad(gfx, x0 + vx, by1, x0 + vx, by0, 10.5, 16.5, winCol, 0.96);
        if (isNight) {
          drawIsoWallQuad(gfx, x0 + vx, by1, x0 + vx, by0, 11.2, 15.6, 0xFFE6A3, 0.30);
        }
      }
      drawIsoWallQuad(gfx, x0 + vx * 0.12, y0 + vy, x0 + vx * 0.88, y0 + vy, 10.5, 16.5, winCol, 0.96);
    }

    // Dual Raised Roof HVAC Pods (z = 19..22px)
    const podOffsets = [-0.22, 0.22];
    for (const off of podOffsets) {
      const pw = heading === 'x' ? length * 0.18 : width * 0.56;
      const pd = heading === 'y' ? length * 0.18 : width * 0.56;
      const px = wx + (heading === 'x' ? length * off : 0) - pw * 0.5;
      const py = wy + (heading === 'y' ? length * off : 0) - pd * 0.5;
      drawIsoBox3D(gfx, px, py, pw, pd, 19, 22, 0xE2E6EC, 0xA8B0BC, 0x87909E, 0x646D7A);
    }
  } else {
    // 4-B. Two-Tier 3D Sedan / SUV (Lower chassis z=2..9px + Raised Inset Cabin z=9..15px)
    drawIsoBox3D(gfx, x0, y0, vx, vy, 2, 9, chassisTop, chassisLeft, chassisRight, 0x181C24);

    // Direction-aware cabin inset so the sleeker longer hood faces dirSign!
    const frontMargin = 0.27;
    const rearMargin = 0.16;
    const sideMargin = 0.10;

    let cX: number;
    let cY: number;
    let cW: number;
    let cH: number;
    if (heading === 'x') {
      cX = x0 + vx * (dirSign > 0 ? rearMargin : frontMargin);
      cW = vx * (1 - frontMargin - rearMargin);
      cY = y0 + vy * sideMargin;
      cH = vy * (1 - sideMargin * 2);
    } else {
      cX = x0 + vx * sideMargin;
      cW = vx * (1 - sideMargin * 2);
      cY = y0 + vy * (dirSign > 0 ? rearMargin : frontMargin);
      cH = vy * (1 - frontMargin - rearMargin);
    }

    const glassLeft = isNight ? 0x1E334B : 0x4A79A4;
    const glassRight = isNight ? 0x152538 : 0x355C80;
    drawIsoBox3D(gfx, cX, cY, cW, cH, 9, 15, roofColor, glassLeft, glassRight, 0x1B222C);

    // Crisp windshield sky reflection accent on cabin glass walls
    drawIsoWallQuad(gfx, cX + cW * 0.14, cY + cH, cX + cW * 0.86, cY + cH, 10.5, 13.6, 0x9BD0F5, isNight ? 0.22 : 0.38);
    drawIsoWallQuad(gfx, cX + cW, cY + cH * 0.86, cX + cW, cY + cH * 0.14, 10.5, 13.6, 0x9BD0F5, isNight ? 0.18 : 0.30);
  }

  // 5. Paired Headlights & Red Taillights mounted at bumper height
  const lampLat = (heading === 'x' ? vy : vx) * 0.28;
  const lampZ = isBus ? 6.0 : 5.0;
  for (const side of [-1, 1]) {
    const frontPos = heading === 'x'
      ? worldToIso(wx + dirSign * (vx * 0.49), wy + side * lampLat)
      : worldToIso(wx + side * lampLat, wy + dirSign * (vy * 0.49));
    const rearPos = heading === 'x'
      ? worldToIso(wx - dirSign * (vx * 0.49), wy + side * lampLat)
      : worldToIso(wx + side * lampLat, wy - dirSign * (vy * 0.49));

    gfx.fillStyle(isNight ? 0xFFFBE0 : 0xFFF5C8, isNight ? 1.0 : 0.88);
    fillFastCircle(gfx, frontPos.x, frontPos.y - lampZ, isNight ? 2.1 : 1.7, 8);
    gfx.fillStyle(isNight ? 0xFF3B30 : 0xE53935, isNight ? 0.96 : 0.82);
    fillFastCircle(gfx, rearPos.x, rearPos.y - lampZ, isNight ? 2.0 : 1.6, 8);
  }
}

/**
 * Draws a single animated walking spectator strolling outside the stadium on sidewalks,
 * fan plazas, and stadium crosswalks (zero Earcut allocations).
 */
export function drawIsoWalkingPedestrian(
  gfx: Phaser.GameObjects.Graphics,
  wx: number,
  wy: number,
  walkPhase: number,
  dirX: number,
  dirY: number,
  shirtColor: number,
  pantsColor: number,
  skinColor: number,
  hairColor: number,
  hasScarf: boolean,
  isNight: boolean
): void {
  const p = worldToIso(wx, wy);
  const swing = Math.sin(walkPhase) * 2.8;
  const bob = Math.abs(Math.sin(walkPhase)) * 1.4;
  const faceShift = (dirX - dirY) * 0.45;
  const bodyAlpha = isNight ? 0.92 : 1.0;

  // Ground cast shadow
  gfx.fillStyle(0x0E1214, 0.36);
  fillFastEllipse(gfx, p.x + 1.2, p.y + 2.5, 5.2, 2.4, 8);

  // Animated stepping trousers / legs
  gfx.fillStyle(pantsColor, bodyAlpha);
  gfx.fillRect(p.x - 2.6 + swing * 0.55, p.y - 5.5 + swing * 0.35, 2.2, 6.2);
  gfx.fillRect(p.x + 0.5 - swing * 0.55, p.y - 5.5 - swing * 0.35, 2.2, 6.2);

  // Swinging arms behind/beside torso
  gfx.fillStyle(shirtColor, bodyAlpha);
  gfx.fillRect(p.x - 4.7, p.y - 11.4 - bob - swing * 0.45, 1.5, 4.8);
  gfx.fillRect(p.x + 3.2, p.y - 11.4 - bob + swing * 0.45, 1.5, 4.8);

  // Team Supporter Jacket / Jersey Torso
  gfx.fillStyle(shirtColor, bodyAlpha);
  fillFastBevelRect(gfx, p.x - 3.6, p.y - 12.2 - bob, 7.2, 6.8, 1.3);

  // Supporter Scarf draped around collar
  if (hasScarf) {
    gfx.fillStyle(0xD4AF37, 0.95);
    gfx.fillRect(p.x - 2.4 + faceShift * 0.4, p.y - 12.4 - bob, 4.8, 1.7);
    gfx.fillStyle(0xFFFFFF, 0.85);
    gfx.fillRect(p.x - 0.8 + faceShift * 0.4, p.y - 12.4 - bob, 1.6, 1.7);
  }

  // Head & Hair Crown
  gfx.fillStyle(skinColor, bodyAlpha);
  fillFastCircle(gfx, p.x + faceShift * 0.4, p.y - 15.0 - bob, 2.4, 8);
  gfx.fillStyle(hairColor, bodyAlpha);
  fillFastEllipse(gfx, p.x + faceShift * 0.4, p.y - 16.5 - bob, 2.5, 1.4, 8);
}

/**
 * Draws the stadium perimeter promenade, ring avenues, crosswalks, sidewalks,
 * parking lot, fan park with fountain, cars, team bus, trees, streetlights, and city buildings.
 */
function drawAerialCityAndStadiumExterior(
  gfx: Phaser.GameObjects.Graphics,
  timeOfDay: StadiumTimeOfDay = 'day'
): void {
  const isNoon = timeOfDay === 'noon';
  const isNight = timeOfDay === 'night';

  // ── 1. Base Urban Park / District Ground ──
  const baseParkCol = isNoon ? 0x344E39 : (isNight ? 0x111824 : 0x27382B);
  const altParkCol = isNoon ? 0x3A5840 : (isNight ? 0x151F2E : 0x2B3F30);
  gfx.fillStyle(baseParkCol, 1);
  gfx.fillRect(-CITY_LOGICAL_W * 0.5, -CITY_LOGICAL_H * 0.5, CITY_LOGICAL_W, CITY_LOGICAL_H);

  // Subtle alternating manicured outer urban district lawn quads
  for (let gx = -1500; gx < 3100; gx += 480) {
    for (let gy = -1400; gy < 2400; gy += 480) {
      if ((Math.floor(gx / 480) + Math.floor(gy / 480)) % 2 === 0) {
        drawIsoRect(gfx, gx, gy, 480, 480, altParkCol, 0.65);
      }
    }
  }

  // ── 2. Outer Sidewalk Borders + 4-Lane Ring Avenues ──
  const { aveW, nRoadY, sRoadY, wRoadX, eRoadX } = STADIUM_ROADS;
  const sideW = 52;

  // Outer sidewalk blocks flanking exterior roads
  drawIsoRect(gfx, -1650, nRoadY - sideW, 4900, sideW, 0x9E9B92, 1);
  drawIsoRect(gfx, -1650, sRoadY + aveW, 4900, sideW, 0x9E9B92, 1);
  drawIsoRect(gfx, wRoadX - sideW, -1550, sideW, 4100, 0x9E9B92, 1);
  drawIsoRect(gfx, eRoadX + aveW, -1550, sideW, 4100, 0x9E9B92, 1);

  // Inner continuous stadium block sidewalk
  drawIsoRect(gfx, -460, -460, 2520, 1920, 0xA8A49B, 1);
  strokeIsoRect(gfx, -460, -460, 2520, 1920, 0x6E6C66, 2.2, 0.9);

  // Asphalt road corridors (4 avenues around the stadium)
  drawIsoRect(gfx, -1650, nRoadY, 4900, aveW, 0x343942, 1);
  drawIsoRect(gfx, -1650, sRoadY, 4900, aveW, 0x343942, 1);
  drawIsoRect(gfx, wRoadX, -1550, aveW, 4100, 0x343942, 1);
  drawIsoRect(gfx, eRoadX, -1550, aveW, 4100, 0x343942, 1);

  // Subtle asphalt seam & curb lines
  strokeIsoRect(gfx, -1650, nRoadY, 4900, aveW, 0x5A606B, 1.5, 0.75);
  strokeIsoRect(gfx, -1650, sRoadY, 4900, aveW, 0x5A606B, 1.5, 0.75);
  strokeIsoRect(gfx, wRoadX, -1550, aveW, 4100, 0x5A606B, 1.5, 0.75);
  strokeIsoRect(gfx, eRoadX, -1550, aveW, 4100, 0x5A606B, 1.5, 0.75);

  // Helper to draw road lane markings avoiding intersections
  const xSegments: [number, number][] = [
    [-1600, wRoadX - 18],
    [wRoadX + aveW + 18, eRoadX - 18],
    [eRoadX + aveW + 18, 3200],
  ];
  const ySegments: [number, number][] = [
    [-1500, nRoadY - 18],
    [nRoadY + aveW + 18, sRoadY - 18],
    [sRoadY + aveW + 18, 2500],
  ];

  // Double yellow center lines + dashed white lane dividers on horizontal avenues
  for (const ry of [nRoadY, sRoadY]) {
    const midY = ry + aveW * 0.5;
    for (const [xStart, xEnd] of xSegments) {
      gfx.lineStyle(1.8, 0xD8A83E, 0.92);
      drawIsoLine(gfx, xStart, midY - 3, xEnd, midY - 3);
      drawIsoLine(gfx, xStart, midY + 3, xEnd, midY + 3);

      gfx.lineStyle(1.5, 0xE4E7EC, 0.62);
      for (let x = xStart + 25; x < xEnd - 35; x += 68) {
        drawIsoLine(gfx, x, midY - 38, x + 30, midY - 38);
        drawIsoLine(gfx, x, midY + 38, x + 30, midY + 38);
      }
    }
  }

  // Double yellow center lines + dashed white lane dividers on vertical avenues
  for (const rx of [wRoadX, eRoadX]) {
    const midX = rx + aveW * 0.5;
    for (const [yStart, yEnd] of ySegments) {
      gfx.lineStyle(1.8, 0xD8A83E, 0.92);
      drawIsoLine(gfx, midX - 3, yStart, midX - 3, yEnd);
      drawIsoLine(gfx, midX + 3, yStart, midX + 3, yEnd);

      gfx.lineStyle(1.5, 0xE4E7EC, 0.62);
      for (let y = yStart + 25; y < yEnd - 35; y += 68) {
        drawIsoLine(gfx, midX - 38, y, midX - 38, y + 30);
        drawIsoLine(gfx, midX + 38, y, midX + 38, y + 30);
      }
    }
  }

  // Zebra Crosswalks at all 4 intersections & all 4 Stadium Main Gate approaches
  const drawCrosswalkH = (cx: number, roadY: number) => {
    for (let s = -48; s <= 48; s += 16) {
      drawIsoRect(gfx, cx + s - 4, roadY + 10, 8, aveW - 20, 0xECEFF4, 0.85);
    }
  };
  const drawCrosswalkV = (roadX: number, cy: number) => {
    for (let s = -48; s <= 48; s += 16) {
      drawIsoRect(gfx, roadX + 10, cy + s - 4, aveW - 20, 8, 0xECEFF4, 0.85);
    }
  };

  for (const ix of [wRoadX, eRoadX]) {
    for (const iy of [nRoadY, sRoadY]) {
      drawCrosswalkH(ix - 30, iy);
      drawCrosswalkH(ix + aveW + 30, iy);
      drawCrosswalkV(ix, iy - 30);
      drawCrosswalkV(ix, iy + aveW + 30);
    }
  }
  // Main Stadium Entrance Crosswalks
  drawCrosswalkH(PITCH_HALF_W, nRoadY);
  drawCrosswalkH(PITCH_HALF_W, sRoadY);
  drawCrosswalkV(wRoadX, PITCH_HALF_H);
  drawCrosswalkV(eRoadX, PITCH_HALF_H);

  // ── 3. Stadium Concourse Plaza & Approach Gates ──
  drawIsoRect(gfx, -395, -395, 2390, 1790, 0x8F8C83, 1);
  drawIsoRect(gfx, -355, -355, 2310, 1710, 0x9F9B91, 1);
  strokeIsoRect(gfx, -395, -395, 2390, 1790, 0x6E6B62, 2.0, 0.85);

  // Paver grid lines across stadium concourse plaza
  gfx.lineStyle(1, 0x76736A, 0.28);
  for (let x = -340; x <= 1940; x += 120) {
    drawIsoLine(gfx, x, -395, x, 1395);
  }
  for (let y = -340; y <= 1340; y += 120) {
    drawIsoLine(gfx, -395, y, 1995, y);
  }

  // Wide fan entrance promenades from avenues straight into N/S/W/E stadium gates
  drawIsoRect(gfx, PITCH_HALF_W - 110, -460, 220, 240, 0xB8B3A8, 1);
  drawIsoRect(gfx, PITCH_HALF_W - 110, 1220, 220, 240, 0xB8B3A8, 1);
  drawIsoRect(gfx, -460, PITCH_HALF_H - 110, 240, 220, 0xB8B3A8, 1);
  drawIsoRect(gfx, 1820, PITCH_HALF_H - 110, 240, 220, 0xB8B3A8, 1);
  strokeIsoRect(gfx, PITCH_HALF_W - 110, -460, 220, 240, 0xB89B68, 1.5, 0.65);
  strokeIsoRect(gfx, PITCH_HALF_W - 110, 1220, 220, 240, 0xB89B68, 1.5, 0.65);
  strokeIsoRect(gfx, -460, PITCH_HALF_H - 110, 240, 220, 0xB89B68, 1.5, 0.65);
  strokeIsoRect(gfx, 1820, PITCH_HALF_H - 110, 240, 220, 0xB89B68, 1.5, 0.65);

  // Soft South-East drop shadow cast by the elevated rounded stadium dome onto the plaza
  fillIsoRoundedBowl(gfx, 258, 0x121814, 0.34, 0, 10, 32, 32);

  // ── 4. West Stadium Parking Lots ──
  const drawParkingLot = (lx: number, ly: number, lw: number, lh: number) => {
    drawIsoRect(gfx, lx - 12, ly - 12, lw + 24, lh + 24, 0x8F8C83, 1);
    drawIsoRect(gfx, lx, ly, lw, lh, 0x3D424B, 1);
    strokeIsoRect(gfx, lx, ly, lw, lh, 0x626772, 1.8, 0.9);
    // White parking stalls (left column & right column with central driving lane)
    gfx.lineStyle(1.4, 0xE6E9EE, 0.65);
    for (let y = ly + 42; y <= ly + lh - 42; y += 52) {
      drawIsoLine(gfx, lx + 8, y, lx + 115, y);
      drawIsoLine(gfx, lx + lw - 115, y, lx + lw - 8, y);
    }
    // Entry apron onto West Ave
    drawIsoRect(gfx, lx + lw, ly + lh * 0.42, 75, 76, 0x3D424B, 1);
  };
  drawParkingLot(-1120, -370, 420, 670);
  drawParkingLot(-1120, 430, 420, 640);

  // ── 5. East Urban Fan Park & Circular Water Fountain ──
  drawIsoRect(gfx, 2310, 240, 560, 520, 0x325238, 1);
  drawIsoRect(gfx, 2550, 240, 80, 520, 0xB3AEA4, 0.95);
  drawIsoRect(gfx, 2262, PITCH_HALF_H - 40, 608, 80, 0xB3AEA4, 0.95);
  const fCenter = worldToIso(2590, PITCH_HALF_H);
  gfx.fillStyle(0xBAB5AB, 1);
  fillFastCircle(gfx, fCenter.x, fCenter.y, 72, 12);
  gfx.lineStyle(2, 0x7A776F, 0.8);
  gfx.strokeCircle(fCenter.x, fCenter.y, 72);
  gfx.fillStyle(0x4682B4, 1);
  fillFastCircle(gfx, fCenter.x, fCenter.y, 52, 12);
  gfx.fillStyle(0x6AA3D5, 0.9);
  fillFastCircle(gfx, fCenter.x, fCenter.y - 2, 34, 12);
  gfx.fillStyle(0xEAF6FF, 0.85);
  fillFastCircle(gfx, fCenter.x, fCenter.y - 4, 14, 12);
  gfx.lineStyle(1.4, 0xFFFFFF, 0.65);
  gfx.strokeCircle(fCenter.x, fCenter.y - 2, 24);

  // ── 6. Depth-Sorted 3D City Buildings, Kiosks, Trees, Vehicles & Streetlights ──
  const drawQueue: { sortKey: number; draw: () => void }[] = [];

  const queueBuilding = (
    wx: number, wy: number, w: number, d: number, h: number,
    roof: number, wallL: number, wallR: number
  ) => {
    drawQueue.push({
      sortKey: wx + wy + w + d,
      draw: () => drawIsoBuilding3D(gfx, wx, wy, w, d, h, roof, wallL, wallR),
    });
  };

  const queueTree = (wx: number, wy: number, r = 24, seed = Math.round(wx + wy)) => {
    drawQueue.push({
      sortKey: wx + wy + 8,
      draw: () => drawIsoTree(gfx, wx, wy, r, seed),
    });
  };

  const queueVehicle = (
    wx: number, wy: number, len: number, wid: number,
    heading: 'x' | 'y', dirSign: 1 | -1, col: number, isBus = false
  ) => {
    drawQueue.push({
      sortKey: wx + wy + 6,
      draw: () => drawIsoVehicle(gfx, wx, wy, len, wid, heading, dirSign, col, isBus),
    });
  };

  const queueLight = (wx: number, wy: number) => {
    drawQueue.push({
      sortKey: wx + wy + 4,
      draw: () => {
        const lp = worldToIso(wx, wy);
        gfx.fillStyle(0x464B54, 1);
        gfx.fillRect(lp.x - 1.5, lp.y - 16, 3, 16);
        if (isNight) {
          gfx.fillStyle(0xFFE494, 0.22);
          fillFastCircle(gfx, lp.x, lp.y - 17, 22, 12);
          gfx.fillStyle(0xFFF1B8, 0.48);
          fillFastCircle(gfx, lp.x, lp.y - 17, 11, 8);
          gfx.fillStyle(0xFFFDF0, 1);
          fillFastCircle(gfx, lp.x, lp.y - 17, 3.6, 8);
        } else if (!isNoon) {
          gfx.fillStyle(0xFFE8A3, 0.24);
          fillFastCircle(gfx, lp.x, lp.y - 17, 8, 8);
          gfx.fillStyle(0xFFF5D1, 0.85);
          fillFastCircle(gfx, lp.x, lp.y - 17, 2.6, 8);
        } else {
          gfx.fillStyle(0xC8CCD4, 0.9);
          fillFastCircle(gfx, lp.x, lp.y - 17, 2.5, 8);
        }
      },
    });
  };

  // Architectural muted palettes
  const C_SLATE: [number, number, number] = [0x586270, 0x3D444E, 0x30363F];
  const C_SAND: [number, number, number] = [0xB3A793, 0x8F8473, 0x756B5C];
  const C_CONCRETE: [number, number, number] = [0x99958B, 0x76736B, 0x5E5B54];
  const C_BRICK: [number, number, number] = [0x946051, 0x73493D, 0x5B382F];
  const C_GLASS: [number, number, number] = [0x4B6680, 0x33475B, 0x263646];

  // North Avenue Urban Row (wy < -690)
  queueBuilding(-360, -1040, 290, 310, 48, ...C_SLATE);
  queueBuilding(10, -1060, 320, 330, 56, ...C_SAND);
  queueBuilding(410, -1000, 260, 270, 34, ...C_CONCRETE);
  queueBuilding(920, -1030, 310, 300, 44, ...C_BRICK);
  queueBuilding(1310, -1060, 340, 330, 60, ...C_GLASS);
  queueBuilding(1720, -1000, 270, 270, 38, ...C_SAND);

  // North-West & North-East Outer Corners
  queueBuilding(-1090, -1040, 330, 310, 52, ...C_GLASS);
  queueBuilding(2320, -1040, 340, 310, 58, ...C_SLATE);

  // West Outer Row South of Parking Lot (wy = 1130..1410)
  queueBuilding(-1080, 1130, 340, 270, 42, ...C_BRICK);
  // West Outer Row North near intersection
  queueBuilding(-1080, -640, 330, 210, 36, ...C_CONCRETE);

  // East Outer Blocks Flanking Fan Park
  queueBuilding(2320, -340, 360, 480, 54, ...C_GLASS);
  queueBuilding(2320, 820, 340, 540, 46, ...C_SAND);
  queueBuilding(2750, -320, 280, 440, 42, ...C_SLATE);

  // South Avenue Urban Row (wy = 1695..2090)
  queueBuilding(-380, 1705, 310, 320, 46, ...C_BRICK);
  queueBuilding(10, 1705, 320, 290, 38, ...C_SAND);
  queueBuilding(420, 1715, 290, 340, 52, ...C_SLATE);
  queueBuilding(900, 1705, 330, 310, 42, ...C_CONCRETE);
  queueBuilding(1320, 1715, 320, 340, 58, ...C_GLASS);
  queueBuilding(1720, 1705, 270, 280, 36, ...C_BRICK);

  // South-West & South-East Outer Corners
  queueBuilding(-1080, 1705, 340, 320, 44, ...C_SAND);
  queueBuilding(2320, 1705, 340, 320, 50, ...C_CONCRETE);

  // Small Entrance Ticket Kiosks on South & East Stadium Plazas
  queueBuilding(645, 1295, 58, 42, 16, 0xD4AF37, 0x2A323D, 0x1E242C);
  queueBuilding(895, 1295, 58, 42, 16, 0xD4AF37, 0x2A323D, 0x1E242C);
  queueBuilding(1885, 625, 42, 58, 16, 0xD4AF37, 0x2A323D, 0x1E242C);

  // Parked Cars Inside West Parking Lots
  const lotCarColors = [0xC94038, 0xD8DCE2, 0x2F5586, 0x4A505A, 0xD4AF37, 0x3C7A57, 0x8D95A2];
  let lotIdx = 0;
  for (const baseLy of [-310, -195, -80, 95, 210, 495, 610, 725, 895, 1005]) {
    queueVehicle(-1055, baseLy, 52, 26, 'x', 1, lotCarColors[lotIdx++ % lotCarColors.length]);
    if (lotIdx % 2 === 0) {
      queueVehicle(-755, baseLy + 12, 52, 26, 'x', -1, lotCarColors[lotIdx++ % lotCarColors.length]);
    }
  }

  // (Moving vehicles along the 4 ring asphalt avenues are rendered live in MatchScene
  // across day, noon & night so cars & buses dynamically travel in their lanes!)

  // Inner & Outer Avenue Street Trees (skipping main entrance plazas & crosswalks)
  for (let x = -380; x <= 1980; x += 170) {
    if (Math.abs(x - PITCH_HALF_W) < 165) continue;
    queueTree(x, -430, 23, x * 13);
    queueTree(x, 1430, 23, x * 17 + 9);
    queueTree(x + 65, nRoadY - 26, 25, x * 19);
    queueTree(x + 65, sRoadY + aveW + 26, 25, x * 23);
  }
  for (let y = -320; y <= 1320; y += 165) {
    if (Math.abs(y - PITCH_HALF_H) < 155) continue;
    queueTree(-430, y, 23, y * 11);
    queueTree(2030, y, 23, y * 15 + 7);
    queueTree(eRoadX + aveW + 26, y + 55, 25, y * 21);
  }

  // Park & Corner Plaza Foliage Clusters
  for (const [px, py] of [
    [-330, -330], [-280, -330], [1920, -330], [-330, 1320], [1920, 1320],
    [2375, 295], [2440, 315], [2790, 310], [2780, 680], [2380, 690], [2460, 710],
  ]) {
    queueTree(px, py, 27, px + py * 3);
  }

  // Warm Curbside Streetlights along inner avenues
  for (let x = -280; x <= 1880; x += 360) {
    queueLight(x, -455);
    queueLight(x, 1455);
  }
  for (let y = -260; y <= 1260; y += 340) {
    queueLight(-455, y);
    queueLight(2055, y);
  }

  // Paint all 3D aerial objects back-to-front in isometric order!
  drawQueue.sort((a, b) => a.sortKey - b.sortKey);
  for (const item of drawQueue) {
    item.draw();
  }

  // Global Time-of-Day Atmospheric Grade over outer city
  if (isNight) {
    gfx.fillStyle(0x091326, 0.42);
    gfx.fillRect(-CITY_LOGICAL_W * 0.5, -CITY_LOGICAL_H * 0.5, CITY_LOGICAL_W, CITY_LOGICAL_H);
    // Re-glow warm streetlights on top of the night ambient veil!
    for (let x = -280; x <= 1880; x += 360) {
      for (const ly of [-455, 1455]) {
        const lp = worldToIso(x, ly);
        gfx.fillStyle(0xFFE494, 0.20);
        fillFastCircle(gfx, lp.x, lp.y - 17, 24, 12);
        gfx.fillStyle(0xFFF5CE, 0.95);
        fillFastCircle(gfx, lp.x, lp.y - 17, 3.6, 8);
      }
    }
    for (let y = -260; y <= 1260; y += 340) {
      for (const lx of [-455, 2055]) {
        const lp = worldToIso(lx, y);
        gfx.fillStyle(0xFFE494, 0.20);
        fillFastCircle(gfx, lp.x, lp.y - 17, 24, 12);
        gfx.fillStyle(0xFFF5CE, 0.95);
        fillFastCircle(gfx, lp.x, lp.y - 17, 3.6, 8);
      }
    }
  } else if (isNoon) {
    gfx.fillStyle(0xFFFFFF, 0.08);
    gfx.fillRect(-CITY_LOGICAL_W * 0.5, -CITY_LOGICAL_H * 0.5, CITY_LOGICAL_W, CITY_LOGICAL_H);
  } else {
    gfx.fillStyle(0xFFE1A8, 0.04);
    gfx.fillRect(-CITY_LOGICAL_W * 0.5, -CITY_LOGICAL_H * 0.5, CITY_LOGICAL_W, CITY_LOGICAL_H);
  }
}
