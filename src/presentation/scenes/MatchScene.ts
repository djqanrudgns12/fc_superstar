import Phaser from 'phaser';
import { APP_META } from '../../shared/config/appMeta';
import {
  PITCH_WIDTH,
  PITCH_HEIGHT,
  PITCH_HALF_W,
  PITCH_HALF_H,
  BALL_RADIUS,
  BALL_FRICTION,
  BALL_PASS_SPEED,
  BALL_SHOT_SPEED,
  BALL_DRIBBLE_OFFSET,
  HALF_DURATION_SECONDS,
  TIME_SCALE,
  AI_PROFILES,
  COLORS,
  SURRENDER_GOAL_DIFF,
  SURRENDER_COOLDOWN_MS,
  CAMERA_LERP,
  CAMERA_ZOOM,
  TACKLE_RANGE,
  TACKLE_LUNGE_SPEED,
  TACKLE_FOUL_CHANCE,
  TACKLE_COOLDOWN_MS,
  GOAL_Y_MIN,
  GOAL_Y_MAX,
  GOAL_AREA_WIDTH,
  PENALTY_AREA_WIDTH,
  CENTER_CIRCLE_RADIUS,
} from '../../infrastructure/config/game-config';
import {
  worldToIso,
  depthFromWorld,
  createBakedStadiumImage,
  getStadiumBackgroundHex,
  drawIsoVehicle,
  drawIsoWalkingPedestrian,
  STADIUM_ROADS,
} from './IsoUtils';
import {
  resolvePlayerVisualProfile,
  drawDetailedIsoPlayer,
  drawDetailedReferee,
  drawWorldCup2026Ball,
  drawSecurityGuard,
  drawPitchInvader,
  fillFastCircle,
  fillFastEllipse,
  fillFastBevelRect,
  type PlayerVisualProfile,
  type SecurityGuardPose,
} from './PlayerAppearance';
import type { Player, AIDifficulty, MatchResult, MatchEvent, TacticalMentality, Position } from '../../shared/types/index';
import { gameStore } from '../../infrastructure/stores/gameStore';
import {
  MAX_JUMBOTRON_IMAGES,
  optimizeImageElementToCanvas,
} from '../ui/jumbotronImageOptimizer';
import { syncJumbotronFromRemote } from '../../infrastructure/storage/jumbotronSync';
import {
  virtualTouchInput,
  resetVirtualTouchInput,
  isMobileOrTabletEnv,
  type TouchActionType,
} from '../ui/TouchControls';

const PITCH_INVADER_CHANCE = 0.30;

export interface MatchSceneInitData {
  userPlayers: Player[];
  aiPlayers: Player[];
  userLineup: { playerId: string; position: string; x: number; y: number }[];
  aiLineup: { playerId: string; position: string; x: number; y: number }[];
  difficulty: AIDifficulty;
  isPvP?: boolean;
}

interface MatchActor {
  id: string;
  name: string;
  team: 'user' | 'ai';
  position: string;
  grade: number;
  stats: any;
  specialAbility: string | null;
  specialAbilityDesc: string | null;
  skillCooldown: number;
  wx: number;
  wy: number;
  vx: number;
  vy: number;
  facingAngle: number;
  profile: PlayerVisualProfile;
  baseWx: number;
  baseWy: number;
  isControlled: boolean;
  hasBall: boolean;
  tackleCooldown: number;
  yellowCards: number;
  isSentOff: boolean;
  animTimer: number;
  container: Phaser.GameObjects.Container;
  shadow: Phaser.GameObjects.Graphics;
  bodyGfx: Phaser.GameObjects.Graphics;
  jerseyNumText: Phaser.GameObjects.Text;
  cardBadgeGfx: Phaser.GameObjects.Graphics;
  ring: Phaser.GameObjects.Graphics;
  gaugeGfx: Phaser.GameObjects.Graphics;
  tagText: Phaser.GameObjects.Text;
  nameText: Phaser.GameObjects.Text;
}

interface RefereeActor {
  wx: number;
  wy: number;
  vx: number;
  vy: number;
  animTimer: number;
  signalState: 'none' | 'whistle' | 'yellow_card' | 'red_card' | 'point_left' | 'point_right';
  signalTimerMs: number;
  isLinesman: boolean;
  flagUp: boolean;
  container: Phaser.GameObjects.Container;
  bodyGfx: Phaser.GameObjects.Graphics;
}

interface RoadVehicle {
  wx: number;
  wy: number;
  length: number;
  width: number;
  heading: 'x' | 'y';
  dirSign: 1 | -1;
  speed: number;
  color: number;
  isBus: boolean;
  isGoldenVip: boolean;
}

interface ExteriorPedestrian {
  wx: number;
  wy: number;
  startWx: number;
  startWy: number;
  endWx: number;
  endWy: number;
  progress: number;
  forward: boolean;
  speed: number;
  walkPhase: number;
  shirtColor: number;
  pantsColor: number;
  skinColor: number;
  hairColor: number;
  hasScarf: boolean;
}

interface SecurityGuardActor {
  side: 'left' | 'right';
  homeWx: number;
  homeWy: number;
  wx: number;
  wy: number;
  vx: number;
  vy: number;
  animTimer: number;
  pose: SecurityGuardPose;
  facingDir: 1 | -1;
  container: Phaser.GameObjects.Container;
  bodyGfx: Phaser.GameObjects.Graphics;
  vestText: Phaser.GameObjects.Text;
  lastDrawKey: string;
}

interface PitchInvaderActor {
  wx: number;
  wy: number;
  vx: number;
  vy: number;
  animTimer: number;
  facingDir: 1 | -1;
  isCaught: boolean;
  waypointIdx: number;
  container: Phaser.GameObjects.Container;
  bodyGfx: Phaser.GameObjects.Graphics;
  bubbleContainer: Phaser.GameObjects.Container;
  bubbleBg: Phaser.GameObjects.Graphics;
  bubbleText: Phaser.GameObjects.Text;
  lastDrawKey: string;
}

export class MatchScene extends Phaser.Scene {
  private initData!: MatchSceneInitData;
  private isPvPMode = false;
  private actors: MatchActor[] = [];

  // Controlled actors
  private controlledActorP1: MatchActor | null = null;
  private controlledActorP2: MatchActor | null = null;

  // Performance: throttle AI & radar updates
  private aiUpdateAccumulator = 0;
  private radarUpdateAccumulator = 0;

  // Ball
  private ballWx = PITCH_HALF_W;
  private ballWy = PITCH_HALF_H;
  private ballWz = 0; // World elevation height (0 = ground)
  private ballVx = 0;
  private ballVy = 0;
  private ballVz = 0; // Vertical velocity (positive = rising)
  private ballOwner: MatchActor | null = null;
  private ballGfx!: Phaser.GameObjects.Graphics;
  private ballShadow!: Phaser.GameObjects.Graphics;

  // Last touch & kick cooldown tracking for reliable ball pickup & Goal/Own-Goal detection
  private lastTouchActor: MatchActor | null = null;
  private lastKickActor: MatchActor | null = null;
  private lastKickCooldownMs = 0;
  private possessionShieldMs = 0;

  // Shot Charging (1P & 2P)
  private isChargingShotP1 = false;
  private shotChargeP1 = 0; // 0 to 1
  private isChargingShotP2 = false;
  private shotChargeP2 = 0; // 0 to 1

  // Screen-Space UI Root (Zoom-immune HUD graphics layer) & Radar / Minimap
  private screenUiRoot!: Phaser.GameObjects.Container;
  private radarGfx!: Phaser.GameObjects.Graphics;

  // ── Camera View Mode ──
  // 0: Fixed Sky View (하늘 고정 뷰 - default)
  // 1: 3rd-Person Follow View (3인칭 추적 뷰 - press X)
  private cameraViewMode: 0 | 1 = 0;

  // Isometric World Layer (Baked Single-Quad GPU Stadium Texture)
  private stadiumImage!: Phaser.GameObjects.Image;
  private jumbotronTitleText!: Phaser.GameObjects.Text;
  private fpYaw = 0;
  private fpKickAnimMs = 0;
  private fpGkDiveMs = 0;
  private ballRollAngle = 0;
  private ballSpin = 0;
  private postHitCooldownMs = 0;

  // ── Easter Egg #2: Golden Ball, Flame Shot, Night Spectacle & Crowd Wave ──
  private isGoldenBallMode = false;
  private ballFlameActiveMs = 0;
  private ballTrailGfx!: Phaser.GameObjects.Graphics;
  private ballTrailPoints: { x: number; y: number; life: number }[] = [];

  private isNightStadium = false;
  private nightFxGfx!: Phaser.GameObjects.Graphics;
  private shootingStars: { x: number; y: number; vx: number; vy: number; life: number; maxLife: number }[] = [];
  private shootingStarCooldownMs = 3200;
  private fireworks: { x: number; y: number; vx: number; vy: number; color: number; life: number; maxLife: number }[] = [];
  private roadTrafficGfx!: Phaser.GameObjects.Graphics;
  private perimeterLedGfx!: Phaser.GameObjects.Graphics;
  private perimeterLedPhase = 0;
  private perimeterLedAccumMs = 0;
  private roadVehicles: RoadVehicle[] = [];
  private exteriorPedestrians: ExteriorPedestrian[] = [];

  private crowdWaveGfx!: Phaser.GameObjects.Graphics;
  private crowdWaveTimerMs = 0;
  private readonly crowdWaveDurationMs = 4600;
  private jumbotronOverrideMs = 0;
  private userGoalStreak = 0;
  private aiGoalStreak = 0;
  private scorerGoalCounts: Map<string, number> = new Map();

  // Guaranteed Set-Piece / Kickoff Phase Progression State
  private phaseResumeTimerMs = 0;
  private phaseResumeWallDeadline = 0;
  private phaseResumeCallback: (() => void) | null = null;
  private refereeMsgHideEvent: Phaser.Time.TimerEvent | null = null;

  // On-Pitch Main Referee & 2 Touchline Assistant Referees
  private mainReferee!: RefereeActor;
  private linesmen: RefereeActor[] = [];

  // Entrance Hall Security Guards ("SECURITY") & 3-Goal Pitch Invader Event
  private securityGuards: SecurityGuardActor[] = [];
  private pitchInvader: PitchInvaderActor | null = null;
  private pitchInvaderTriggered = false;
  private pitchInvasionPhase: 'idle' | 'enter' | 'lap' | 'caught' | 'escort' | 'return_posts' | 'resume_pause' = 'idle';
  private pitchInvasionTimerMs = 0;
  private pendingInvasionKickoffTeam: 'user' | 'ai' = 'ai';

  // Substitutes & Tactical Mentality
  private userBench: Player[] = [];
  private aiBench: Player[] = [];
  private userSubsRemaining = 5;
  private aiSubsRemaining = 5;
  private userTactic: TacticalMentality = 'balanced';

  // Customizable Jumbotron Display Objects (Ordered Color-Optimized LED Slideshow)
  private jumbotronContainer!: Phaser.GameObjects.Container;
  private jumbotronFrameGfx!: Phaser.GameObjects.Graphics;
  private jumbotronImageSprite: Phaser.GameObjects.Image | null = null;
  private jumbotronSlideTextures: string[] = [];
  private jumbotronSlideIndex = 0;
  private jumbotronSlideElapsedMs = 0;
  private readonly JUMBOTRON_SLIDE_INTERVAL_MS = 4000;
  private jumbotronConfigVersion = 0;
  private jumbotronTexSeq = 0;
  private customJumbotronText = '';
  private customJumbotronImages: string[] = [];

  // ── 1P User Controls ──
  // Movement: W, A, S, D
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private wasdKeys!: {
    W: Phaser.Input.Keyboard.Key;
    A: Phaser.Input.Keyboard.Key;
    S: Phaser.Input.Keyboard.Key;
    D: Phaser.Input.Keyboard.Key;
  };
  // Actions: R (Pass), E (Shoot/Charge), Q (Tackle), C (GK Dive), X (Camera Switch)
  private p1Keys!: {
    R: Phaser.Input.Keyboard.Key;
    E: Phaser.Input.Keyboard.Key;
    Q: Phaser.Input.Keyboard.Key;
    C: Phaser.Input.Keyboard.Key;
    X: Phaser.Input.Keyboard.Key;
    SPACE: Phaser.Input.Keyboard.Key;
    SHIFT: Phaser.Input.Keyboard.Key;
    TAB: Phaser.Input.Keyboard.Key;
  };

  // ── 2P Controls (PvP Mode) ──
  private p2PassKey1!: Phaser.Input.Keyboard.Key;
  private p2PassKeyNum1!: Phaser.Input.Keyboard.Key;
  private p2ShootKey2!: Phaser.Input.Keyboard.Key;
  private p2ShootKeyNum2!: Phaser.Input.Keyboard.Key;
  private p2CrossKey3!: Phaser.Input.Keyboard.Key;
  private p2CrossKeyNum3!: Phaser.Input.Keyboard.Key;
  private p2ThroughKey4!: Phaser.Input.Keyboard.Key;
  private p2ThroughKeyNum4!: Phaser.Input.Keyboard.Key;
  private p2TackleKey5!: Phaser.Input.Keyboard.Key;
  private p2TackleKeyNum5!: Phaser.Input.Keyboard.Key;
  private p2SwitchKey0!: Phaser.Input.Keyboard.Key;
  private p2SwitchKeyNum0!: Phaser.Input.Keyboard.Key;
  private p2SwitchKeyEnter!: Phaser.Input.Keyboard.Key;
  private p2SprintKeyShift!: Phaser.Input.Keyboard.Key;

  // Match State
  private userScore = 0;
  private aiScore = 0;
  private currentHalf = 1;
  private elapsedRealSeconds = 0;
  private isMatchRunning = false;
  private isPaused = false;
  private lastSurrenderPrompt = 0;
  private matchEvents: MatchEvent[] = [];
  private refereeMsgContainer!: Phaser.GameObjects.Container;
  private refereeMsgBg!: Phaser.GameObjects.Graphics;
  private refereeMessageText!: Phaser.GameObjects.Text;

  // Skill Activation Banner UI (Fixed to Camera Viewport)
  private skillBannerContainer!: Phaser.GameObjects.Container;
  private skillBannerText!: Phaser.GameObjects.Text;

  // Stadium Jumbotron Display Objects (In-World 3D Grandstand Scoreboard)
  private jumbotronScoreText!: Phaser.GameObjects.Text;
  private jumbotronTimerText!: Phaser.GameObjects.Text;

  // Viewport Fixed Top Scoreboard Widget (Always clearly visible in-game)
  private hudScoreText!: Phaser.GameObjects.Text;
  private hudTimerText!: Phaser.GameObjects.Text;
  private hudPeriodText!: Phaser.GameObjects.Text;

  constructor() {
    super({ key: 'MatchScene' });
  }

  init(data?: MatchSceneInitData) {
    const store = gameStore.getState();
    const fallbackPlayers = store.allPlayers;
    const fallbackUserPlayers = store.getOwnedPlayers();
    const fallbackLineup = store.team.lineup;

    this.initData = {
      userPlayers: data?.userPlayers || fallbackUserPlayers,
      aiPlayers: data?.aiPlayers || fallbackPlayers.slice(0, 11),
      userLineup: data?.userLineup || fallbackLineup,
      aiLineup: data?.aiLineup || fallbackLineup,
      difficulty: data?.difficulty || 'normal',
      isPvP: data?.isPvP ?? false,
    };

    this.isPvPMode = this.initData.isPvP ?? false;
    this.userScore = 0;
    this.aiScore = 0;
    this.currentHalf = 1;
    this.elapsedRealSeconds = 0;
    this.isMatchRunning = false;
    this.isPaused = false;
    this.lastSurrenderPrompt = 0;
    this.matchEvents = [];
    this.actors = [];
    this.controlledActorP1 = null;
    this.controlledActorP2 = null;
    this.ballOwner = null;
    this.ballWz = 0;
    this.ballVz = 0;
    this.lastTouchActor = null;
    this.lastKickActor = null;
    this.lastKickCooldownMs = 0;
    this.possessionShieldMs = 0;
    this.cameraViewMode = 0;
    this.fpYaw = 0;
    this.fpKickAnimMs = 0;
    this.fpGkDiveMs = 0;
    this.ballRollAngle = 0;
    this.isGoldenBallMode = Boolean(gameStore.getState().goldenBallActive);
    this.ballFlameActiveMs = 0;
    this.ballTrailPoints = [];
    this.isNightStadium = gameStore.getState().stadiumTime === 'night';
    this.shootingStars = [];
    this.shootingStarCooldownMs = 3200;
    this.fireworks = [];
    this.roadVehicles = [];
    this.exteriorPedestrians = [];
    this.crowdWaveTimerMs = 0;
    this.jumbotronOverrideMs = 0;
    this.userGoalStreak = 0;
    this.aiGoalStreak = 0;
    this.scorerGoalCounts = new Map();
    this.linesmen = [];
    this.securityGuards = [];
    this.pitchInvader = null;
    this.pitchInvaderTriggered = false;
    this.pitchInvasionPhase = 'idle';
    this.pitchInvasionTimerMs = 0;
    this.pendingInvasionKickoffTeam = 'ai';
    this.userBench = [];
    this.aiBench = [];
    this.userSubsRemaining = 5;
    this.aiSubsRemaining = 5;
    this.userTactic = 'balanced';
    this.jumbotronImageSprite = null;
    this.jumbotronSlideTextures = [];
    this.jumbotronSlideIndex = 0;
    this.jumbotronSlideElapsedMs = 0;
    this.jumbotronConfigVersion = 0;
    const initStore = gameStore.getState();
    this.customJumbotronText = initStore.jumbotronText || '';
    this.customJumbotronImages =
      initStore.jumbotronImages && initStore.jumbotronImages.length > 0
        ? [...initStore.jumbotronImages]
        : initStore.jumbotronImageDataUrl
          ? [initStore.jumbotronImageDataUrl]
          : [];
    this.shotChargeP1 = 0;
    this.isChargingShotP1 = false;
    this.shotChargeP2 = 0;
    this.isChargingShotP2 = false;
    this.phaseResumeTimerMs = 0;
    this.phaseResumeWallDeadline = 0;
    this.phaseResumeCallback = null;
    this.refereeMsgHideEvent = null;
    if (this.time) {
      this.time.paused = false;
      this.time.timeScale = 1;
    }
    this.cameraViewMode = isMobileOrTabletEnv() ? 1 : 0;
    resetVirtualTouchInput();
  }

  private getViewScale(): number {
    return Math.min(this.scale.width / 1280, this.scale.height / 720);
  }

  create() {
    const uiScale = this.getViewScale();
    const stadiumTime = gameStore.getState().stadiumTime;

    // Sync viewport backdrop with selected stadium time of day (낮 / 정오 / 밤)
    this.cameras.main.setBackgroundColor(getStadiumBackgroundHex(stadiumTime));

    // 1. Baked Single-Quad GPU Stadium & Pitch (0 per-frame CPU tessellation -> locked 60 FPS!)
    this.stadiumImage = createBakedStadiumImage(this, stadiumTime);

    // 1-2. Live 3D Road Traffic, Animated LED Perimeter Ribbons & Exterior Spectators
    this.roadTrafficGfx = this.add.graphics().setDepth(-995);
    this.perimeterLedGfx = this.add.graphics().setDepth(-980);
    this.perimeterLedPhase = 0;
    this.perimeterLedAccumMs = 0;
    this.updatePerimeterLedBoards(0);
    this.initRoadTraffic();
    this.initExteriorPedestrians();
    this.updateRoadTraffic(0);

    // 1-3. Easter Egg Visual FX Layers (Crowd Wave, Flame Ball Trail, Night Sky / Fireworks)
    this.crowdWaveGfx = this.add.graphics().setDepth(18);
    this.ballTrailGfx = this.add.graphics().setDepth(950);
    this.nightFxGfx = this.add.graphics().setDepth(1950);

    // 2. Ball & Shadow (with fast zero-Earcut 3D sphere depth & specular highlight)
    this.ballShadow = this.add.graphics();
    this.ballShadow.fillStyle(COLORS.shadow, 0.42);
    fillFastEllipse(this.ballShadow, 0, 0, 8, 3.5, 8);

    this.ballGfx = this.add.graphics();
    this.draw3DSoccerBall(this.ballGfx, this.isGoldenBallMode);

    // 3. Spawn Detailed Players (with faces, hairstyles, GK kits & jersey numbers)
    this.spawnTeam('user', this.initData.userLineup, this.initData.userPlayers);
    this.spawnTeam('ai', this.initData.aiLineup, this.initData.aiPlayers);
    this.initSubstitutes();

    // 3-2. Spawn Main Referee (주심) & 2 Assistant Referees (부심)
    this.spawnReferees();

    // 3-3. Spawn Tunnel Security Guards ("SECURITY") flanking the Players' Entrance Hall
    this.spawnSecurityGuards();

    // Initial controlled player for 1P
    const userField = this.actors.filter((a) => a.team === 'user' && a.position !== 'GK');
    this.setControlledActorP1(userField[0] || this.actors[0]);

    // Initial controlled player for 2P (if PvP mode)
    if (this.isPvPMode) {
      const aiField = this.actors.filter((a) => a.team === 'ai' && a.position !== 'GK');
      this.setControlledActorP2(aiField[0] || this.actors[this.actors.length - 1]);
    }

    // 4. Setup Inputs (with Shot Power Charging)
    this.setupInputs();

    // 5. Screen-Space UI Root (mathematically cancels camera zoom so HUD stays 1:1!)
    this.screenUiRoot = this.add
      .container(this.scale.width * 0.5, this.scale.height * 0.5)
      .setScrollFactor(0)
      .setDepth(4500);

    // Radar / Minimap Graphic
    this.radarGfx = this.add.graphics();
    this.screenUiRoot.add(this.radarGfx);

    // 6. Referee Announcement Pill (Smooth Rounded Glassmorphic Capsule, Fixed Below Top HUD)
    this.refereeMsgContainer = this.add.container(0, -this.scale.height * 0.5 + 118 * uiScale)
      .setScale(uiScale)
      .setVisible(false);
    this.screenUiRoot.add(this.refereeMsgContainer);
    this.refereeMsgBg = this.add.graphics();
    this.refereeMsgContainer.add(this.refereeMsgBg);

    this.refereeMessageText = this.add.text(0, 0, '', {
      fontFamily: 'Pretendard, sans-serif',
      fontSize: '24px',
      color: '#F5DF9E',
      fontStyle: 'bold',
      align: 'center',
      resolution: 2,
    }).setOrigin(0.5);
    this.refereeMsgContainer.add(this.refereeMessageText);

    // 6-2. Player Special Ability Activation Banner (Smooth Rounded Gold Capsule)
    this.skillBannerContainer = this.add.container(0, -this.scale.height * 0.5 + 170 * uiScale)
      .setScale(uiScale)
      .setVisible(false);
    this.screenUiRoot.add(this.skillBannerContainer);
    const bannerBg = this.add.graphics();
    bannerBg.fillStyle(0x131722, 0.92);
    bannerBg.fillRoundedRect(-195, -21, 390, 42, 21);
    bannerBg.lineStyle(1.8, 0xD4AF37, 0.85);
    bannerBg.strokeRoundedRect(-195, -21, 390, 42, 21);
    this.skillBannerContainer.add(bannerBg);

    this.skillBannerText = this.add.text(0, 0, '', {
      fontFamily: 'Pretendard, sans-serif',
      fontSize: '14px',
      color: '#FFFCF7',
      fontStyle: 'bold',
      align: 'center',
      resolution: 2,
    }).setOrigin(0.5);
    this.skillBannerContainer.add(this.skillBannerText);

    // 6-3. In-World Grand Panoramic Stadium LED Jumbotron (Supports ordered multi-image & text!)
    const jumbotronIso = worldToIso(PITCH_HALF_W, -234);
    this.jumbotronContainer = this.add.container(jumbotronIso.x, jumbotronIso.y).setDepth(15);
    this.jumbotronFrameGfx = this.add.graphics();
    this.jumbotronContainer.add(this.jumbotronFrameGfx);

    this.jumbotronTitleText = this.add.text(0, -26, APP_META.arenaName.toUpperCase(), {
      fontFamily: 'Pretendard, sans-serif',
      fontSize: '12px',
      color: '#7CE8FF',
      fontStyle: 'bold',
      resolution: 2,
    }).setOrigin(0.5);
    this.jumbotronContainer.add(this.jumbotronTitleText);

    this.jumbotronScoreText = this.add.text(0, 3, '0  -  0', {
      fontFamily: 'Pretendard, monospace',
      fontSize: '26px',
      color: '#FFFFFF',
      fontStyle: 'bold',
      stroke: '#071A40',
      strokeThickness: 3,
      resolution: 2,
    }).setOrigin(0.5);
    this.jumbotronContainer.add(this.jumbotronScoreText);

    this.jumbotronTimerText = this.add.text(0, 27, '00:00 [1H]', {
      fontFamily: 'Pretendard, sans-serif',
      fontSize: '11px',
      color: '#5EEAD4',
      fontStyle: 'bold',
      resolution: 2,
    }).setOrigin(0.5);
    this.jumbotronContainer.add(this.jumbotronTimerText);

    this.applyJumbotronConfig(this.customJumbotronText, this.customJumbotronImages);

    // Pull latest remote jumbotron update silently if synced from another computer
    void syncJumbotronFromRemote().then((res) => {
      if (res.applied && this.scene?.isActive()) {
        const latest = gameStore.getState();
        this.applyJumbotronConfig(latest.jumbotronText, latest.jumbotronImages);
      }
    });

    const onJumbotronUpdated = ((e: CustomEvent) => {
      const detail = e.detail || {};
      const nextImages: string[] = Array.isArray(detail.images)
        ? detail.images
        : detail.imageDataUrl
          ? [detail.imageDataUrl]
          : [];
      this.applyJumbotronConfig(detail.text || '', nextImages);
    }) as EventListener;
    window.addEventListener('app:jumbotron-updated', onJumbotronUpdated);

    const onTouchAction = ((e: CustomEvent<{ action: TouchActionType }>) => {
      if (!this.scene.isActive() || this.isPaused) return;
      const action = e.detail?.action;
      if (!action) return;

      if (action === 'pass') {
        if (!this.isMatchRunning && this.ballOwner && this.ballOwner.team === 'user') {
          this.flushPendingPhaseResume();
        }
        if (this.controlledActorP1 && this.ballOwner === this.controlledActorP1) {
          this.handleP1Pass();
        } else {
          this.switchControlledPlayerP1();
        }
      } else if (action === 'shoot-start') {
        if (!this.isMatchRunning && this.ballOwner && this.ballOwner.team === 'user') {
          this.flushPendingPhaseResume();
        }
        if (this.controlledActorP1 && this.ballOwner === this.controlledActorP1) {
          this.isChargingShotP1 = true;
          this.shotChargeP1 = 0;
        } else {
          this.handleP1StandingTackle();
        }
      } else if (action === 'shoot-end') {
        if (this.isChargingShotP1) {
          this.isChargingShotP1 = false;
          this.executeP1Shoot(Math.max(0.2, this.shotChargeP1));
          this.shotChargeP1 = 0;
        }
      } else if (action === 'tackle') {
        this.handleP1Tackle();
      } else if (action === 'gk-dive') {
        this.handleGoalkeeperDive('user');
      } else if (action === 'toggle-camera') {
        this.toggleCameraViewMode();
      }
    }) as EventListener;
    window.addEventListener('app:touch-action', onTouchAction);

    const onMobileTabletDetected = () => {
      if (!this.scene.isActive()) return;
      if (isMobileOrTabletEnv() && this.cameraViewMode !== 1) {
        this.cameraViewMode = 1;
        this.updateCameraInstant();
        this.renderRadar();
      }
    };
    window.addEventListener('app:mobile-tablet-detected', onMobileTabletDetected);

    // Keep viewport layout crisp on window resize
    const onResize = () => {
      if (!this.scene.isActive()) return;
      if (isMobileOrTabletEnv()) {
        this.cameraViewMode = 1;
      }
      this.updateCameraInstant();
      this.syncScreenUiLayout();
      this.renderRadar();
    };
    this.scale.on('resize', onResize);
    this.events.once('shutdown', () => {
      this.scale.off('resize', onResize);
      window.removeEventListener('app:jumbotron-updated', onJumbotronUpdated);
      window.removeEventListener('app:touch-action', onTouchAction);
      window.removeEventListener('app:mobile-tablet-detected', onMobileTabletDetected);
      resetVirtualTouchInput();
      this.clearJumbotronMedia();
    });

    // 7. Camera Setup (Default: Fixed Sky View scaled cleanly for HiDPI)
    this.updateCameraInstant();
    this.syncScreenUiLayout();

    // 8. Start Kickoff Sequence
    this.startKickoff('user');

    // Emit initial status
    this.emitEvent('score-update', { userScore: 0, aiScore: 0 });
    this.emitEvent('time-update', { minutes: 0, seconds: 0, half: 1 });
    this.emitEvent('tactic-update', { tactic: this.userTactic });
    this.emitSquadStatus();
  }

  private setupInputs() {
    if (!this.input.keyboard) return;

    // ── 1P Movement: W, A, S, D & Arrow Keys ──
    this.cursors = this.input.keyboard.createCursorKeys();
    this.wasdKeys = this.input.keyboard.addKeys('W,A,S,D') as any;

    // ── 1P Dedicated Actions: R(Pass), E(Shoot/Charge), Q(Tackle), C(GK Dive), X(Camera Switch) ──
    this.p1Keys = {
      R: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.R),
      E: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.E),
      Q: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.Q),
      C: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.C),
      X: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.X),
      SPACE: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE),
      SHIFT: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.SHIFT),
      TAB: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.TAB),
    };

    // ── 1P Key Events ──
    // [R]: Pass (also immediately starts play if pressed during user's set-piece/kickoff!)
    this.p1Keys.R.on('down', () => {
      if (!this.isMatchRunning && this.ballOwner && this.ballOwner.team === 'user') {
        this.flushPendingPhaseResume();
      }
      if (this.controlledActorP1 && this.ballOwner === this.controlledActorP1) {
        this.handleP1Pass();
      } else {
        this.switchControlledPlayerP1();
      }
    });

    // [E]: Shoot (Hold to charge power, release to shoot)
    this.p1Keys.E.on('down', () => {
      if (!this.isMatchRunning && this.ballOwner && this.ballOwner.team === 'user') {
        this.flushPendingPhaseResume();
      }
      if (this.controlledActorP1 && this.ballOwner === this.controlledActorP1) {
        this.isChargingShotP1 = true;
        this.shotChargeP1 = 0;
      } else {
        this.handleP1StandingTackle();
      }
    });
    this.p1Keys.E.on('up', () => {
      if (this.isChargingShotP1) {
        this.isChargingShotP1 = false;
        this.executeP1Shoot(Math.max(0.2, this.shotChargeP1));
        this.shotChargeP1 = 0;
      }
    });

    // [Q]: Tackle
    this.p1Keys.Q.on('down', () => {
      this.handleP1Tackle();
    });

    // [C]: Goalkeeper Dive
    this.p1Keys.C.on('down', () => {
      this.handleGoalkeeperDive('user');
    });

    // [X]: Camera View Switch (하늘 고정 뷰 -> 3인칭 추적 뷰 -> 1인칭 밀착 뷰 -> 반복)
    this.p1Keys.X.on('down', () => {
      this.toggleCameraViewMode();
    });

    // [Space]: Slide Tackle
    this.p1Keys.SPACE.on('down', () => {
      this.handleP1SlideTackle();
    });

    // [Tab]: Switch Controlled Player
    this.p1Keys.TAB.on('down', (e: any) => {
      if (e && e.preventDefault) e.preventDefault();
      this.switchControlledPlayerP1();
    });

    // ── 2P Keys (PvP Mode) ──
    this.p2PassKey1 = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.ONE);
    this.p2PassKeyNum1 = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.NUMPAD_ONE);
    this.p2ShootKey2 = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.TWO);
    this.p2ShootKeyNum2 = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.NUMPAD_TWO);
    this.p2CrossKey3 = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.THREE);
    this.p2CrossKeyNum3 = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.NUMPAD_THREE);
    this.p2ThroughKey4 = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.FOUR);
    this.p2ThroughKeyNum4 = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.NUMPAD_FOUR);
    this.p2TackleKey5 = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.FIVE);
    this.p2TackleKeyNum5 = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.NUMPAD_FIVE);
    this.p2SwitchKey0 = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.ZERO);
    this.p2SwitchKeyNum0 = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.NUMPAD_ZERO);
    this.p2SwitchKeyEnter = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.ENTER);
    this.p2SprintKeyShift = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.SHIFT);

    const onP2Pass = () => { if (this.isPvPMode) this.handleP2Pass(); };
    const onP2Cross = () => { if (this.isPvPMode) this.handleP2Cross(); };
    const onP2Through = () => { if (this.isPvPMode) this.handleP2ThroughPass(); };
    const onP2Tackle = () => { if (this.isPvPMode) this.handleP2Tackle(); };
    const onP2Switch = () => { if (this.isPvPMode) this.switchControlledPlayerP2(); };

    this.p2PassKey1.on('down', onP2Pass);
    this.p2PassKeyNum1.on('down', onP2Pass);
    this.p2CrossKey3.on('down', onP2Cross);
    this.p2CrossKeyNum3.on('down', onP2Cross);
    this.p2ThroughKey4.on('down', onP2Through);
    this.p2ThroughKeyNum4.on('down', onP2Through);
    this.p2TackleKey5.on('down', onP2Tackle);
    this.p2TackleKeyNum5.on('down', onP2Tackle);
    this.p2SwitchKey0.on('down', onP2Switch);
    this.p2SwitchKeyNum0.on('down', onP2Switch);
    this.p2SwitchKeyEnter.on('down', onP2Switch);

    // 2P Shot Charging (2 or Numpad 2)
    const onP2ShootDown = () => {
      if (this.isPvPMode && this.controlledActorP2 && this.ballOwner === this.controlledActorP2) {
        this.isChargingShotP2 = true;
        this.shotChargeP2 = 0;
      }
    };
    const onP2ShootUp = () => {
      if (this.isPvPMode && this.isChargingShotP2) {
        this.isChargingShotP2 = false;
        this.executeP2Shoot(Math.max(0.2, this.shotChargeP2));
        this.shotChargeP2 = 0;
      }
    };

    this.p2ShootKey2.on('down', onP2ShootDown);
    this.p2ShootKeyNum2.on('down', onP2ShootDown);
    this.p2ShootKey2.on('up', onP2ShootUp);
    this.p2ShootKeyNum2.on('up', onP2ShootUp);
  }

  /**
   * Spawns detailed human football players with faces, hairstyles, GK gloves, and jersey back numbers
   */
  private spawnTeam(
    team: 'user' | 'ai',
    lineup: { playerId: string; position: string; x: number; y: number }[],
    players: Player[]
  ) {
    const isUser = team === 'user';
    const primaryColor = isUser ? 0x245484 : 0xBA2D2D;
    const accentTrim = isUser ? 0xD4AF37 : 0xEFEFEF;
    const shortsColor = isUser ? 0xF2EFE9 : 0x1E1E22;
    const usedNumbers = new Set<number>();

    for (let i = 0; i < lineup.length; i++) {
      const slot = lineup[i];
      const player = players.find((p) => p.id === slot.playerId) || players[i % players.length];
      if (!player) continue;

      const profile = resolvePlayerVisualProfile(player.id, slot.position, usedNumbers);

      let wx: number;
      let wy: number;
      if (slot.position === 'GK') {
        wx = isUser ? 34 : PITCH_WIDTH - 34;
        wy = PITCH_HALF_H;
      } else {
        const forwardRatio = Phaser.Math.Clamp((100 - slot.y) / 100, 0.08, 0.90);
        wx = forwardRatio * (PITCH_WIDTH * 0.47);
        if (!isUser) {
          wx = PITCH_WIDTH - wx;
        }
        wy = 70 + (slot.x / 100) * (PITCH_HEIGHT - 140);
        if (!isUser) {
          wy = PITCH_HEIGHT - wy;
        }
      }

      const container = this.add.container(0, 0);
      container.setScale(1.16, 1.16);

      // 1. Realistic 3D Ground Cast Shadow (Zero-Earcut Fast Ellipse)
      const shadow = this.add.graphics();
      shadow.fillStyle(COLORS.shadow, 0.42);
      fillFastEllipse(shadow, 0, 4, 11, 5, 8);
      container.add(shadow);

      // 2. Detailed Human Model Graphics (face, hairstyle, limbs, GK gloves)
      const bodyGfx = this.add.graphics();
      drawDetailedIsoPlayer(bodyGfx, {
        primaryColor,
        accentTrim,
        shortsColor,
        profile,
        animPhase: 0,
        isMoving: false,
        showFrontFace: true,
      });
      container.add(bodyGfx);

      // 2-2. Crisp Jersey Squad Number printed directly onto shirt!
      const jerseyNumText = this.add.text(0, -17.5, `${profile.jerseyNumber}`, {
        fontFamily: 'Pretendard, Impact, sans-serif',
        fontSize: '9px',
        fontStyle: 'bold',
        color: isUser ? '#FFD54F' : '#FFFFFF',
        stroke: '#111114',
        strokeThickness: 2.2,
        resolution: 2,
      }).setOrigin(0.5);
      container.add(jerseyNumText);

      // 3. Highlight Ring
      const ring = this.add.graphics();
      ring.lineStyle(2.8, isUser ? COLORS.accentGold : 0xff3b30, 1);
      ring.strokeCircle(0, 2, 17);
      ring.setVisible(false);
      container.add(ring);

      // 4. Shot Gauge Bar (Above head)
      const gaugeGfx = this.add.graphics();
      gaugeGfx.setVisible(false);
      container.add(gaugeGfx);

      // 5. Player Tag ([1P] / [2P])
      const tagText = this.add.text(0, -54, isUser ? '1P' : '2P', {
        fontFamily: 'Pretendard, sans-serif',
        fontSize: '10px',
        fontStyle: 'bold',
        color: isUser ? '#B89B68' : '#FF6B6B',
        backgroundColor: 'rgba(27,26,24,0.9)',
        padding: { x: 4, y: 1 },
        resolution: 2,
      }).setOrigin(0.5);
      tagText.setVisible(false);
      container.add(tagText);

      // 6. Crisp HiDPI Squad Number + Name Badge
      const nameText = this.add.text(0, -42, `#${profile.jerseyNumber} ${player.name}`, {
        fontFamily: 'Pretendard, sans-serif',
        fontSize: '10.5px',
        fontStyle: 'bold',
        color: '#FFFCF7',
        backgroundColor: 'rgba(20,20,24,0.74)',
        padding: { x: 4, y: 1 },
        resolution: 2,
      }).setOrigin(0.5);
      container.add(nameText);

      const cardBadgeGfx = this.add.graphics();
      container.add(cardBadgeGfx);

      const actor: MatchActor = {
        id: `${team}_${i}_${player.id}`,
        name: player.name,
        team,
        position: slot.position,
        grade: player.grade,
        stats: player.stats,
        specialAbility: player.specialAbility,
        specialAbilityDesc: player.specialAbilityDesc,
        skillCooldown: 0,
        wx,
        wy,
        vx: 0,
        vy: 0,
        facingAngle: isUser ? 0 : Math.PI,
        profile,
        baseWx: wx,
        baseWy: wy,
        isControlled: false,
        hasBall: false,
        tackleCooldown: 0,
        yellowCards: 0,
        isSentOff: false,
        animTimer: Math.random() * 10,
        container,
        shadow,
        bodyGfx,
        jerseyNumText,
        cardBadgeGfx,
        ring,
        gaugeGfx,
        tagText,
        nameText,
      };

      this.actors.push(actor);
    }
  }

  private buildReservePlayer(id: string, name: string, position: Position, grade: 1 | 2 | 3 | 4 | 5): Player {
    const base = grade === 3 ? 79 : 74;
    const isGK = position === 'GK';
    return {
      id,
      name,
      grade,
      position,
      isHidden: false,
      shopPrice: null,
      stats: {
        speed: isGK ? 62 : base + 4,
        shooting: isGK ? 35 : (position === 'ST' || position === 'RW' ? base + 5 : base - 4),
        passing: base + 2,
        dribbling: isGK ? 45 : base + 3,
        defense: position === 'CB' ? base + 6 : (isGK ? 55 : base - 4),
        physical: base + 2,
        strength: base + 1,
        stamina: base + 5,
        goalkeeping: isGK ? base + 7 : 25,
      },
      specialAbility: null,
      specialAbilityDesc: null,
      overall: base + 2,
    };
  }

  private initSubstitutes() {
    const usedUserIds = new Set(this.initData.userLineup.map((s) => s.playerId));
    this.userBench = this.initData.userPlayers.filter((p) => !usedUserIds.has(p.id)).slice(0, 7);

    const clubReserves: Player[] = [
      this.buildReservePlayer('sub_res_st', '강태오', 'ST', 3),
      this.buildReservePlayer('sub_res_rw', '민서준', 'RW', 3),
      this.buildReservePlayer('sub_res_cm', '윤도현', 'CM', 3),
      this.buildReservePlayer('sub_res_cb', '박건우', 'CB', 4),
      this.buildReservePlayer('sub_res_gk', '정해성', 'GK', 4),
    ];
    for (const r of clubReserves) {
      if (this.userBench.length >= 5) break;
      if (!usedUserIds.has(r.id) && !this.userBench.some((b) => b.id === r.id)) {
        this.userBench.push(r);
      }
    }

    const usedAiIds = new Set(this.initData.aiLineup.map((s) => s.playerId));
    this.aiBench = this.initData.aiPlayers.filter((p) => !usedAiIds.has(p.id)).slice(0, 5);
    const aiReserves: Player[] = [
      this.buildReservePlayer('ai_res_st', '루카스', 'ST', 3),
      this.buildReservePlayer('ai_res_cm', '마테오', 'CM', 3),
      this.buildReservePlayer('ai_res_cb', '디에고', 'CB', 4),
      this.buildReservePlayer('ai_res_gk', '올리버', 'GK', 4),
    ];
    for (const r of aiReserves) {
      if (this.aiBench.length >= 4) break;
      if (!usedAiIds.has(r.id) && !this.aiBench.some((b) => b.id === r.id)) {
        this.aiBench.push(r);
      }
    }
  }

  public getSubstitutionState() {
    const starters = this.actors
      .filter((a) => a.team === 'user')
      .map((a) => ({
        actorId: a.id,
        name: a.name,
        position: a.position,
        grade: a.grade,
        jerseyNumber: a.profile.jerseyNumber,
        yellowCards: a.yellowCards,
        isSentOff: a.isSentOff,
      }));
    return {
      starters,
      bench: this.userBench.map((b) => ({
        id: b.id,
        name: b.name,
        position: b.position,
        grade: b.grade,
        overall: b.overall,
      })),
      subsRemaining: this.userSubsRemaining,
      userTactic: this.userTactic,
    };
  }

  private emitSquadStatus() {
    const st = this.getSubstitutionState();
    const hasCardAlert = st.starters.some((s) => s.yellowCards > 0 || s.isSentOff);
    this.emitEvent('squad-status', { ...st, hasCardAlert });
  }

  private drawActorCardBadge(actor: MatchActor) {
    actor.cardBadgeGfx.clear();
    if (actor.yellowCards <= 0) return;
    actor.cardBadgeGfx.fillStyle(0x16181D, 0.92);
    actor.cardBadgeGfx.fillRect(-4, -5.5, 8, 11);
    actor.cardBadgeGfx.fillStyle(actor.yellowCards >= 2 ? 0xEF4444 : 0xFFE600, 1);
    actor.cardBadgeGfx.fillRect(-3, -4.5, 6, 9);
  }

  private applyActorReplacement(
    outActor: MatchActor,
    inPlayer: Player,
    wasSentOff: boolean
  ) {
    const oldName = outActor.name;
    const isUser = outActor.team === 'user';
    const usedNums = new Set(
      this.actors
        .filter((a) => a.team === outActor.team && a !== outActor)
        .map((a) => a.profile.jerseyNumber)
    );
    const newProfile = resolvePlayerVisualProfile(inPlayer.id, outActor.position, usedNums);

    outActor.id = `${outActor.team}_sub_${Date.now()}_${inPlayer.id}`;
    outActor.name = inPlayer.name;
    outActor.grade = inPlayer.grade;
    outActor.stats = inPlayer.stats;
    outActor.specialAbility = inPlayer.specialAbility;
    outActor.specialAbilityDesc = inPlayer.specialAbilityDesc;
    outActor.profile = newProfile;
    outActor.yellowCards = 0;
    outActor.isSentOff = false;
    outActor.tackleCooldown = 0;
    outActor.vx = 0;
    outActor.vy = 0;
    outActor.cardBadgeGfx.clear();
    (outActor as any)._lastDrawKey = '';

    const primaryColor = isUser ? 0x245484 : 0xBA2D2D;
    const accentTrim = isUser ? 0xD4AF37 : 0xEFEFEF;
    const shortsColor = isUser ? 0xF2EFE9 : 0x1E1E22;
    drawDetailedIsoPlayer(outActor.bodyGfx, {
      primaryColor,
      accentTrim,
      shortsColor,
      profile: newProfile,
      animPhase: outActor.animTimer,
      isMoving: false,
      showFrontFace: true,
    });
    outActor.jerseyNumText.setText(`${newProfile.jerseyNumber}`);
    outActor.nameText.setText(`#${newProfile.jerseyNumber} ${inPlayer.name}`);

    if (wasSentOff) {
      outActor.wx = PITCH_HALF_W + (isUser ? -58 : 58);
      outActor.wy = 42;
    }
    outActor.container.setVisible(true);

    return oldName;
  }

  public substitutePlayer(outActorId: string, inPlayerId: string): boolean {
    if (this.userSubsRemaining <= 0) return false;
    const outActor = this.actors.find((a) => a.team === 'user' && a.id === outActorId);
    const benchIdx = this.userBench.findIndex((p) => p.id === inPlayerId);
    if (!outActor || benchIdx < 0) return false;

    const inPlayer = this.userBench.splice(benchIdx, 1)[0];
    this.userSubsRemaining--;

    const wasSentOff = outActor.isSentOff;
    const oldName = this.applyActorReplacement(outActor, inPlayer, wasSentOff);

    if (outActor === this.controlledActorP1) {
      this.emitEvent('player-switch', {
        name: outActor.name,
        grade: outActor.grade,
        position: outActor.position,
        playerNum: 1,
        jerseyNumber: outActor.profile.jerseyNumber,
      });
    }

    this.matchEvents.push({
      type: 'sub',
      minute: Math.floor((this.elapsedRealSeconds / HALF_DURATION_SECONDS) * 45),
      team: 'user',
      description: `교체: ${oldName} OUT -> ${inPlayer.name} IN`,
    });

    this.showSkillBanner(`[교체] OUT ${oldName} -> IN ${inPlayer.name} (남은 교체 ${this.userSubsRemaining}회)`);
    this.setJumbotronSpecialText(`SUB IN : ${inPlayer.name}`, `OUT : ${oldName}`, 2800);
    this.emitSquadStatus();
    return true;
  }

  private performAISubstitution(outActor: MatchActor) {
    if (this.aiSubsRemaining <= 0 || this.aiBench.length === 0) return;
    let pickIdx = this.aiBench.findIndex((p) => p.position === outActor.position);
    if (pickIdx < 0) pickIdx = 0;
    const inPlayer = this.aiBench.splice(pickIdx, 1)[0];
    this.aiSubsRemaining--;

    const oldName = this.applyActorReplacement(outActor, inPlayer, true);
    this.matchEvents.push({
      type: 'sub',
      minute: Math.floor((this.elapsedRealSeconds / HALF_DURATION_SECONDS) * 45),
      team: 'ai',
      description: `상대 교체: ${oldName} OUT -> ${inPlayer.name} IN`,
    });
    this.showSkillBanner(`[상대 교체] OUT ${oldName} -> IN ${inPlayer.name}`);
  }

  public cycleTacticalMentality(): TacticalMentality {
    const order: TacticalMentality[] = ['balanced', 'attack', 'defense'];
    const next = order[(order.indexOf(this.userTactic) + 1) % order.length];
    this.userTactic = next;
    const labels: Record<TacticalMentality, string> = {
      balanced: '균형 (점유율 & 밸런스)',
      attack: '공격 (전방 압박 & 오버래핑)',
      defense: '수비 (라인 내림 & 역습 대기)',
    };
    this.showSkillBanner(`[전술 변경] ${labels[next]}`);
    this.emitEvent('tactic-update', { tactic: next });
    return next;
  }

  private clearJumbotronMedia() {
    if (this.jumbotronImageSprite) {
      this.jumbotronImageSprite.destroy();
      this.jumbotronImageSprite = null;
    }
    for (const key of this.jumbotronSlideTextures) {
      if (key && this.textures.exists(key)) {
        this.textures.remove(key);
      }
    }
    this.jumbotronSlideTextures = [];
    this.jumbotronSlideIndex = 0;
    this.jumbotronSlideElapsedMs = 0;
  }

  public applyJumbotronConfig(text: string, imagesInput: string[] | string | null) {
    this.customJumbotronText = (text || '').trim().slice(0, 36);
    const rawList = Array.isArray(imagesInput)
      ? imagesInput
      : imagesInput
        ? [imagesInput]
        : [];
    this.customJumbotronImages = rawList
      .filter((img): img is string => typeof img === 'string' && img.trim().length > 0)
      .map((img) => img.trim())
      .slice(0, MAX_JUMBOTRON_IMAGES);

    if (!this.jumbotronContainer || !this.jumbotronFrameGfx) return;

    const configVersion = ++this.jumbotronConfigVersion;
    const urls = [...this.customJumbotronImages];
    const hasImage = urls.length > 0;
    const frameW = hasImage ? 308 : 238;
    const frameH = 96;

    this.jumbotronFrameGfx.clear();

    // Outer electric-cyan LED aura
    this.jumbotronFrameGfx.fillStyle(0x00D4FF, 0.18);
    fillFastBevelRect(this.jumbotronFrameGfx, -frameW * 0.5 - 3, -frameH * 0.5 - 3, frameW + 6, frameH + 6, 10);

    // Main panoramic LED screen chassis (matches stadium perimeter & upper LED display aesthetic)
    this.jumbotronFrameGfx.fillStyle(0x07132B, 0.97);
    fillFastBevelRect(this.jumbotronFrameGfx, -frameW * 0.5, -frameH * 0.5, frameW, frameH, 8);

    // Translucent diagonal royal-blue / neon-magenta energy ribbons
    this.jumbotronFrameGfx.fillStyle(0x1D6BFF, 0.24);
    this.jumbotronFrameGfx.fillTriangle(
      -frameW * 0.5 + 8, frameH * 0.5 - 2,
      -frameW * 0.15, -frameH * 0.5 + 2,
      frameW * 0.08, -frameH * 0.5 + 2
    );
    this.jumbotronFrameGfx.fillStyle(0xC84BFF, 0.18);
    this.jumbotronFrameGfx.fillTriangle(
      frameW * 0.14, frameH * 0.5 - 2,
      frameW * 0.42, -frameH * 0.5 + 2,
      frameW * 0.5 - 8, frameH * 0.5 - 2
    );

    // Glowing top electric-cyan header bar & crisp border
    this.jumbotronFrameGfx.fillStyle(0x00D4FF, 0.72);
    this.jumbotronFrameGfx.fillRect(-frameW * 0.5 + 12, -frameH * 0.5 + 2, frameW - 24, 2.5);
    this.jumbotronFrameGfx.lineStyle(2.2, 0x38BDF8, 0.94);
    this.jumbotronFrameGfx.strokeRoundedRect(-frameW * 0.5, -frameH * 0.5, frameW, frameH, 8);

    if (hasImage) {
      // Wide LED media display panel on left with subtle cyan frame & divider
      this.jumbotronFrameGfx.fillStyle(0x07132B, 1);
      fillFastBevelRect(this.jumbotronFrameGfx, -144, -38, 128, 76, 5);
      this.jumbotronFrameGfx.lineStyle(1.2, 0x38BDF8, 0.42);
      this.jumbotronFrameGfx.strokeRoundedRect(-144, -38, 128, 76, 5);
      this.jumbotronFrameGfx.lineBetween(-11, -34, -11, 34);
    }

    const textCenterX = hasImage ? 68 : 0;
    if (this.jumbotronTitleText) {
      this.jumbotronTitleText.setPosition(textCenterX, -26);
      if (this.jumbotronOverrideMs <= 0) {
        this.jumbotronTitleText.setText(this.customJumbotronText || APP_META.arenaName.toUpperCase());
        this.jumbotronTitleText.setColor('#7CE8FF');
      }
      this.jumbotronTitleText.setFontSize(hasImage ? '10.5px' : '12px');
    }
    if (this.jumbotronScoreText) {
      this.jumbotronScoreText.setPosition(textCenterX, 3);
      this.jumbotronScoreText.setFontSize(hasImage ? '23px' : '27px');
    }
    if (this.jumbotronTimerText) {
      this.jumbotronTimerText.setPosition(textCenterX, 27);
    }

    this.clearJumbotronMedia();

    if (!hasImage) return;

    const orderedKeys: (string | null)[] = new Array(urls.length).fill(null);

    urls.forEach((targetUrl, idx) => {
      const img = new Image();
      if (/^https?:\/\//i.test(targetUrl)) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = () => {
        if (
          configVersion !== this.jumbotronConfigVersion ||
          !this.scene ||
          !this.scene.isActive() ||
          !this.jumbotronContainer
        ) {
          return;
        }

        const canvas = optimizeImageElementToCanvas(img, 280, 192);
        const key = `fc_custom_jumbo_tex_${++this.jumbotronTexSeq}`;
        this.textures.addCanvas(key, canvas);
        orderedKeys[idx] = key;

        // Rebuild ordered texture playlist strictly matching user's selection order
        this.jumbotronSlideTextures = orderedKeys.filter((k): k is string => Boolean(k));

        if (!this.jumbotronImageSprite) {
          this.jumbotronSlideIndex = 0;
          this.jumbotronSlideElapsedMs = 0;
          this.jumbotronImageSprite = this.add
            .image(-80, 0, this.jumbotronSlideTextures[0])
            .setDisplaySize(126, 74);
          this.jumbotronContainer.add(this.jumbotronImageSprite);
        } else if (idx === 0 && this.jumbotronSlideIndex === 0) {
          // Ensure index 0 takes precedence immediately once loaded
          this.jumbotronImageSprite.setTexture(key);
        }
      };
      img.src = targetUrl;
    });
  }

  /**
   * Spawns Main On-Pitch Referee (주심) & 2 Touchline Assistant Referees (부심)
   */
  private spawnReferees() {
    const createRef = (wx: number, wy: number, isLinesman: boolean): RefereeActor => {
      const container = this.add.container(0, 0);
      container.setScale(1.14, 1.14);

      const shadow = this.add.graphics();
      shadow.fillStyle(COLORS.shadow, 0.38);
      fillFastEllipse(shadow, 0, 4, 10, 4.5, 8);
      container.add(shadow);

      const bodyGfx = this.add.graphics();
      drawDetailedReferee(bodyGfx, 0, false, 'none', isLinesman, false);
      container.add(bodyGfx);

      if (!isLinesman) {
        const refTag = this.add.text(0, -41, '주심', {
          fontFamily: 'Pretendard, sans-serif',
          fontSize: '9.5px',
          fontStyle: 'bold',
          color: '#E6F542',
          backgroundColor: 'rgba(20,20,24,0.72)',
          padding: { x: 4, y: 1 },
          resolution: 2,
        }).setOrigin(0.5);
        container.add(refTag);
      }

      return {
        wx,
        wy,
        vx: 0,
        vy: 0,
        animTimer: 0,
        signalState: 'none',
        signalTimerMs: 0,
        isLinesman,
        flagUp: false,
        container,
        bodyGfx,
      };
    };

    this.mainReferee = createRef(PITCH_HALF_W - 65, PITCH_HALF_H - 95, false);
    this.linesmen = [
      createRef(PITCH_HALF_W - 120, -18, true),
      createRef(PITCH_HALF_W + 120, PITCH_HEIGHT + 18, true),
    ];
  }

  /**
   * Spawns 2 Security Guards wearing English "SECURITY" vests flanking
   * the left and right sides of the Players' Entrance Hall.
   */
  private spawnSecurityGuards() {
    const specs: { side: 'left' | 'right'; wx: number; wy: number; dir: 1 | -1 }[] = [
      { side: 'left', wx: PITCH_HALF_W - 44, wy: -36, dir: 1 },
      { side: 'right', wx: PITCH_HALF_W + 44, wy: -36, dir: -1 },
    ];

    this.securityGuards = specs.map((spec) => {
      const iso = worldToIso(spec.wx, spec.wy);
      const container = this.add.container(iso.x, iso.y);
      container.setDepth(depthFromWorld(spec.wx, spec.wy));
      container.setScale(spec.dir * 1.12, 1.12);

      const bodyGfx = this.add.graphics();
      drawSecurityGuard(bodyGfx, 0, false, 'guard');
      container.add(bodyGfx);

      const vestText = this.add.text(0, -17.0, 'SECURITY', {
        fontFamily: 'Pretendard, sans-serif',
        fontSize: '5.6px',
        fontStyle: 'bold',
        color: '#FFFFFF',
        backgroundColor: '#101620',
        padding: { x: 1, y: 1 },
        resolution: 3,
      }).setOrigin(0.5);
      vestText.setScale(spec.dir, 1);
      container.add(vestText);

      return {
        side: spec.side,
        homeWx: spec.wx,
        homeWy: spec.wy,
        wx: spec.wx,
        wy: spec.wy,
        vx: 0,
        vy: 0,
        animTimer: 0,
        pose: 'guard' as SecurityGuardPose,
        facingDir: spec.dir,
        container,
        bodyGfx,
        vestText,
        lastDrawKey: '0_0_guard',
      };
    });
  }

  private setInvaderSpeech(text: string) {
    if (!this.pitchInvader) return;
    const { bubbleBg, bubbleText } = this.pitchInvader;
    bubbleText.setText(text);
    const padX = 11;
    const padY = 6;
    const bw = Math.max(88, bubbleText.width + padX * 2);
    const bh = bubbleText.height + padY * 2;
    bubbleBg.clear();
    bubbleBg.fillStyle(0xFFFFFF, 0.97);
    bubbleBg.fillRoundedRect(-bw * 0.5, -bh * 0.5, bw, bh, 8);
    bubbleBg.lineStyle(1.8, 0x161B24, 0.94);
    bubbleBg.strokeRoundedRect(-bw * 0.5, -bh * 0.5, bw, bh, 8);
    // Speech bubble tail pointing down toward invader's head
    bubbleBg.fillStyle(0xFFFFFF, 0.97);
    bubbleBg.fillTriangle(-5, bh * 0.5 - 1, 5, bh * 0.5 - 1, 0, bh * 0.5 + 7);
    bubbleBg.lineStyle(1.6, 0x161B24, 0.94);
    bubbleBg.lineBetween(-5, bh * 0.5, 0, bh * 0.5 + 7);
    bubbleBg.lineBetween(5, bh * 0.5, 0, bh * 0.5 + 7);
  }

  private startPitchInvasion(kickoffTeam: 'user' | 'ai') {
    this.isMatchRunning = false;
    for (const actor of this.actors) {
      actor.vx = 0;
      actor.vy = 0;
    }

    this.pendingInvasionKickoffTeam = kickoffTeam;
    this.pitchInvasionPhase = 'enter';
    this.pitchInvasionTimerMs = 0;
    this.jumbotronOverrideMs = 20000;
    if (this.jumbotronTimerText) {
      this.jumbotronTimerText.setText('MATCH SUSPENDED');
    }

    this.setRefereeSignal('whistle', 2400, true);
    this.showRefereeMessage('경기 일시 중단 — 관중 난입! 보안요원 출동!', 22000);

    if (!this.pitchInvader) {
      const startIso = worldToIso(PITCH_HALF_W, -92);
      const container = this.add.container(startIso.x, startIso.y);
      container.setDepth(depthFromWorld(PITCH_HALF_W, -92) + 1);
      container.setScale(1.14, 1.14);

      const bodyGfx = this.add.graphics();
      drawPitchInvader(bodyGfx, 0, true, false);
      container.add(bodyGfx);

      const bubbleContainer = this.add.container(0, -54);
      const bubbleBg = this.add.graphics();
      const bubbleText = this.add.text(0, 0, '', {
        fontFamily: 'Pretendard, sans-serif',
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#111622',
        align: 'center',
        resolution: 2,
      }).setOrigin(0.5);
      bubbleContainer.add(bubbleBg);
      bubbleContainer.add(bubbleText);
      container.add(bubbleContainer);

      this.pitchInvader = {
        wx: PITCH_HALF_W,
        wy: -92,
        vx: 0,
        vy: 0,
        animTimer: 0,
        facingDir: 1,
        isCaught: false,
        waypointIdx: 0,
        container,
        bodyGfx,
        bubbleContainer,
        bubbleBg,
        bubbleText,
        lastDrawKey: '0_1_0',
      };
    }

    this.pitchInvader.wx = PITCH_HALF_W;
    this.pitchInvader.wy = -92;
    this.pitchInvader.vx = 0;
    this.pitchInvader.vy = 0;
    this.pitchInvader.animTimer = 0;
    this.pitchInvader.facingDir = 1;
    this.pitchInvader.isCaught = false;
    this.pitchInvader.waypointIdx = 0;
    this.pitchInvader.container.setVisible(true);
    this.setInvaderSpeech('이게 게임이야?!!!!');

    for (const guard of this.securityGuards) {
      guard.wx = guard.homeWx;
      guard.wy = guard.homeWy;
      guard.vx = 0;
      guard.vy = 0;
      guard.pose = 'guard';
    }

    this.matchEvents.push({
      type: 'foul',
      minute: Math.floor((this.elapsedRealSeconds / HALF_DURATION_SECONDS) * 45),
      team: 'ai',
      description: '관중 난입으로 경기 일시 중단',
    });
  }

  private moveTowardTarget(
    ent: { wx: number; wy: number; vx: number; vy: number; facingDir: 1 | -1 },
    tx: number,
    ty: number,
    speed: number,
    dt: number
  ): number {
    const dx = tx - ent.wx;
    const dy = ty - ent.wy;
    const dist = Math.hypot(dx, dy);
    if (dist <= 0.001) {
      ent.vx = 0;
      ent.vy = 0;
      return 0;
    }
    const step = Math.min(dist, speed * dt);
    const nx = dx / dist;
    const ny = dy / dist;
    ent.vx = nx * speed;
    ent.vy = ny * speed;
    ent.wx += nx * step;
    ent.wy += ny * step;
    const isoDx = nx - ny;
    if (Math.abs(isoDx) > 0.08) {
      ent.facingDir = isoDx >= 0 ? 1 : -1;
    }
    return dist - step;
  }

  private updatePitchInvasion(delta: number) {
    if (this.pitchInvasionPhase === 'idle' || !this.pitchInvader) return;
    const dt = delta / 1000;
    const inv = this.pitchInvader;
    const lapWaypoints: [number, number][] = [
      [PITCH_HALF_W, 110],
      [230, 145],
      [145, PITCH_HALF_H],
      [230, PITCH_HEIGHT - 145],
      [PITCH_HALF_W, PITCH_HEIGHT - 110],
      [PITCH_WIDTH - 230, PITCH_HEIGHT - 145],
      [PITCH_WIDTH - 145, PITCH_HALF_H],
      [PITCH_WIDTH - 230, 145],
      [PITCH_HALF_W + 40, 165],
    ];

    this.pitchInvasionTimerMs += delta;

    if (this.pitchInvasionPhase === 'enter') {
      const [tx, ty] = lapWaypoints[0];
      const rem = this.moveTowardTarget(inv, tx, ty, 390, dt);

      if (this.pitchInvasionTimerMs >= 260) {
        for (const guard of this.securityGuards) {
          guard.pose = 'chase';
          const offsetX = guard.side === 'left' ? -18 : 18;
          this.moveTowardTarget(guard, inv.wx + offsetX, inv.wy - 10, 420, dt);
        }
      }

      if (rem <= 8) {
        this.pitchInvasionPhase = 'lap';
        this.pitchInvasionTimerMs = 0;
        inv.waypointIdx = 1;
      }
    } else if (this.pitchInvasionPhase === 'lap') {
      const doneWaypoints = inv.waypointIdx >= lapWaypoints.length;
      const targetPt = doneWaypoints
        ? lapWaypoints[lapWaypoints.length - 1]
        : lapWaypoints[inv.waypointIdx];
      const invSpeed = doneWaypoints ? 110 : 470;
      const rem = this.moveTowardTarget(inv, targetPt[0], targetPt[1], invSpeed, dt);
      if (!doneWaypoints && rem <= 18) {
        inv.waypointIdx++;
      }

      const finalLeg = inv.waypointIdx >= lapWaypoints.length - 1;
      const guardSpeed = finalLeg ? 610 : 445;
      let anyCaught = false;
      for (const guard of this.securityGuards) {
        guard.pose = 'chase';
        const offsetX = guard.side === 'left' ? -20 : 20;
        const offsetY = finalLeg ? 0 : -14;
        this.moveTowardTarget(guard, inv.wx + offsetX, inv.wy + offsetY, guardSpeed, dt);
        if (finalLeg && Math.hypot(guard.wx - inv.wx, guard.wy - inv.wy) <= 34) {
          anyCaught = true;
        }
      }

      if (anyCaught) {
        this.pitchInvasionPhase = 'caught';
        this.pitchInvasionTimerMs = 0;
        inv.isCaught = true;
        inv.vx = 0;
        inv.vy = 0;
        this.setInvaderSpeech('놔라!! 이게 게임이야?!!');
        this.showRefereeMessage('보안요원이 난입 관중을 제압했습니다!', 10000);
        for (const guard of this.securityGuards) {
          guard.pose = 'hold';
          guard.wx = inv.wx + (guard.side === 'left' ? -20 : 20);
          guard.wy = inv.wy;
          guard.vx = 0;
          guard.vy = 0;
        }
      }
    } else if (this.pitchInvasionPhase === 'caught') {
      for (const guard of this.securityGuards) {
        guard.pose = 'hold';
        guard.wx = inv.wx + (guard.side === 'left' ? -20 : 20);
        guard.wy = inv.wy;
        guard.vx = 0;
        guard.vy = 0;
      }
      if (this.pitchInvasionTimerMs >= 1400) {
        this.pitchInvasionPhase = 'escort';
        this.pitchInvasionTimerMs = 0;
      }
    } else if (this.pitchInvasionPhase === 'escort') {
      const rem = this.moveTowardTarget(inv, PITCH_HALF_W, -92, 285, dt);
      for (const guard of this.securityGuards) {
        guard.pose = 'hold';
        guard.wx = inv.wx + (guard.side === 'left' ? -20 : 20);
        guard.wy = inv.wy;
        guard.vx = inv.vx;
        guard.vy = inv.vy;
        guard.facingDir = inv.facingDir;
      }
      if (inv.wy <= -86 || rem <= 6) {
        inv.container.setVisible(false);
        inv.vx = 0;
        inv.vy = 0;
        this.pitchInvasionPhase = 'return_posts';
        this.pitchInvasionTimerMs = 0;
        this.showRefereeMessage('보안 정리 완료 — 잠시 후 경기를 재개합니다!', 10000);
      }
    } else if (this.pitchInvasionPhase === 'return_posts') {
      let allReturned = true;
      for (const guard of this.securityGuards) {
        guard.pose = 'chase';
        const rem = this.moveTowardTarget(guard, guard.homeWx, guard.homeWy, 240, dt);
        if (rem <= 5) {
          guard.wx = guard.homeWx;
          guard.wy = guard.homeWy;
          guard.vx = 0;
          guard.vy = 0;
          guard.pose = 'guard';
          guard.facingDir = guard.side === 'left' ? 1 : -1;
        } else {
          allReturned = false;
        }
      }
      if (allReturned) {
        this.pitchInvasionPhase = 'resume_pause';
        this.pitchInvasionTimerMs = 0;
        this.jumbotronOverrideMs = 0;
        this.setRefereeSignal('whistle', 1200, false);
      }
    } else if (this.pitchInvasionPhase === 'resume_pause') {
      if (this.pitchInvasionTimerMs >= 1350) {
        this.pitchInvasionPhase = 'idle';
        this.pitchInvasionTimerMs = 0;
        if (this.refereeMsgHideEvent) {
          this.refereeMsgHideEvent.remove(false);
          this.refereeMsgHideEvent = null;
        }
        this.refereeMsgContainer.setVisible(false);
        this.startKickoff(this.pendingInvasionKickoffTeam);
      }
    }
  }

  private setRefereeSignal(
    state: 'none' | 'whistle' | 'yellow_card' | 'red_card' | 'point_left' | 'point_right',
    durationMs = 1500,
    raiseLinesmanFlags = false
  ) {
    if (!this.mainReferee) return;
    this.mainReferee.signalState = state;
    this.mainReferee.signalTimerMs = durationMs;
    for (const lm of this.linesmen) {
      lm.flagUp = raiseLinesmanFlags;
      lm.signalTimerMs = raiseLinesmanFlags ? durationMs : 0;
    }
  }

  /**
   * Draws a stylized 2026 FIFA World Cup ("adidas Trionda") 3D soccer ball
   * using zero-Earcut GPU triangles. Supports Golden Ball Easter Egg mode (Trionda Final).
   */
  private draw3DSoccerBall(gfx: Phaser.GameObjects.Graphics, isGolden = false) {
    gfx.clear();
    drawWorldCup2026Ball(gfx, 0, 0, BALL_RADIUS, 0, isGolden);
  }

  private setControlledActorP1(actor: MatchActor) {
    if (this.controlledActorP1) {
      this.controlledActorP1.isControlled = false;
      this.controlledActorP1.ring.setVisible(false);
      this.controlledActorP1.tagText.setVisible(false);
      this.controlledActorP1.gaugeGfx.setVisible(false);
    }
    this.controlledActorP1 = actor;
    actor.isControlled = true;
    actor.ring.setVisible(true);
    actor.tagText.setVisible(true);

    this.emitEvent('player-switch', {
      name: actor.name,
      grade: actor.grade,
      position: actor.position,
      playerNum: 1,
      jerseyNumber: actor.profile.jerseyNumber,
    });
  }

  private setControlledActorP2(actor: MatchActor) {
    if (this.controlledActorP2) {
      this.controlledActorP2.isControlled = false;
      this.controlledActorP2.ring.setVisible(false);
      this.controlledActorP2.tagText.setVisible(false);
      this.controlledActorP2.gaugeGfx.setVisible(false);
    }
    this.controlledActorP2 = actor;
    actor.isControlled = true;
    actor.ring.setVisible(true);
    actor.tagText.setVisible(true);

    this.emitEvent('player-switch', {
      name: actor.name,
      grade: actor.grade,
      position: actor.position,
      playerNum: 2,
      jerseyNumber: actor.profile.jerseyNumber,
    });
  }

  private switchControlledPlayerP1() {
    const userField = this.actors.filter((a) => a.team === 'user' && !a.isSentOff);
    let closest: MatchActor | null = null;
    let minDist = Infinity;

    for (const actor of userField) {
      if (actor === this.controlledActorP1) continue;
      const dist = Phaser.Math.Distance.Between(actor.wx, actor.wy, this.ballWx, this.ballWy);
      if (dist < minDist) {
        minDist = dist;
        closest = actor;
      }
    }

    if (closest) {
      this.setControlledActorP1(closest);
    }
  }

  private switchControlledPlayerP2() {
    const aiField = this.actors.filter((a) => a.team === 'ai' && !a.isSentOff);
    let closest: MatchActor | null = null;
    let minDist = Infinity;

    for (const actor of aiField) {
      if (actor === this.controlledActorP2) continue;
      const dist = Phaser.Math.Distance.Between(actor.wx, actor.wy, this.ballWx, this.ballWy);
      if (dist < minDist) {
        minDist = dist;
        closest = actor;
      }
    }

    if (closest) {
      this.setControlledActorP2(closest);
    }
  }

  private startKickoff(team: 'user' | 'ai') {
    this.isMatchRunning = false;
    this.ballVx = 0;
    this.ballVy = 0;
    this.ballVz = 0;
    this.ballWx = PITCH_HALF_W;
    this.ballWy = PITCH_HALF_H;
    this.ballWz = 0;
    this.ballOwner = null;
    this.lastKickActor = null;
    this.lastKickCooldownMs = 0;

    for (const a of this.actors) {
      if (a.isSentOff) continue;
      a.wx = a.baseWx;
      a.wy = a.baseWy;
      a.vx = 0;
      a.vy = 0;
      a.hasBall = false;
    }

    // Push opposing players outside the center circle so kickoff is never swarmed
    for (const a of this.actors) {
      if (a.isSentOff) continue;
      if (a.team !== team) {
        const dx = a.wx - PITCH_HALF_W;
        const dy = a.wy - PITCH_HALF_H;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < CENTER_CIRCLE_RADIUS + 30) {
          const pushDir = a.team === 'user' ? -1 : 1;
          a.wx = PITCH_HALF_W + pushDir * (CENTER_CIRCLE_RADIUS + 40);
        }
      }
    }

    const kickers = this.actors.filter((a) => a.team === team && !a.isSentOff && a.position !== 'GK');
    // Prefer striker or forwardmost player as kickoff taker
    kickers.sort((a, b) => (team === 'user' ? b.baseWx - a.baseWx : a.baseWx - b.baseWx));
    const kicker = kickers[0];
    if (kicker) {
      kicker.wx = PITCH_HALF_W + (team === 'user' ? -12 : 12);
      kicker.wy = PITCH_HALF_H;
      // Directly grant ball possession so our team's kickoff immediately holds the ball!
      this.takePossession(kicker);
    }

    if (this.mainReferee) {
      this.mainReferee.wx = PITCH_HALF_W - 45;
      this.mainReferee.wy = PITCH_HALF_H - 95;
      this.mainReferee.vx = 0;
      this.mainReferee.vy = 0;
      this.setRefereeSignal('whistle', 1400, false);
    }

    const msg = team === 'user'
      ? (this.isPvPMode ? '1P 킥오프!' : '주심 휘슬 — 우리 팀 킥오프!')
      : (this.isPvPMode ? '2P 킥오프!' : '주심 휘슬 — 상대 팀 킥오프!');

    this.showRefereeMessage(msg, 1200, () => {
      if (kicker && !this.ballOwner) {
        this.takePossession(kicker);
      }
      this.possessionShieldMs = 700;
      this.isMatchRunning = true;
    });
  }

  private flushPendingPhaseResume() {
    if (!this.phaseResumeCallback) return;
    const cb = this.phaseResumeCallback;
    this.phaseResumeCallback = null;
    this.phaseResumeTimerMs = 0;
    this.phaseResumeWallDeadline = 0;
    if (this.refereeMsgHideEvent) {
      this.refereeMsgHideEvent.remove(false);
      this.refereeMsgHideEvent = null;
    }
    this.refereeMsgContainer.setVisible(false);
    cb();
  }

  private showRefereeMessage(msg: string, duration = 1800, onDone?: () => void) {
    this.syncScreenUiLayout();
    this.refereeMessageText.setText(msg);
    const padX = 28;
    const padY = 14;
    const bw = Math.max(220, this.refereeMessageText.width + padX * 2);
    const bh = this.refereeMessageText.height + padY * 2;
    this.refereeMsgBg.clear();
    this.refereeMsgBg.fillStyle(0x131722, 0.90);
    this.refereeMsgBg.fillRoundedRect(-bw * 0.5, -bh * 0.5, bw, bh, bh * 0.5);
    this.refereeMsgBg.lineStyle(1.8, 0xD4AF37, 0.78);
    this.refereeMsgBg.strokeRoundedRect(-bw * 0.5, -bh * 0.5, bw, bh, bh * 0.5);
    this.refereeMsgContainer.setVisible(true);

    if (this.refereeMsgHideEvent) {
      this.refereeMsgHideEvent.remove(false);
      this.refereeMsgHideEvent = null;
    }

    if (onDone) {
      // Driven directly by update() + wall-clock safety so kickoff/set-pieces NEVER get stuck!
      this.phaseResumeTimerMs = duration;
      this.phaseResumeWallDeadline = performance.now() + duration + 200;
      this.phaseResumeCallback = onDone;
    } else {
      this.refereeMsgHideEvent = this.time.delayedCall(duration, () => {
        this.refereeMsgHideEvent = null;
        if (!this.phaseResumeCallback) {
          this.refereeMsgContainer.setVisible(false);
        }
      });
    }
  }

  public showSkillBanner(text: string) {
    if (!this.skillBannerContainer || !this.skillBannerText) return;
    this.syncScreenUiLayout();
    const baseScale = this.getViewScale();
    this.skillBannerText.setText(text);
    this.skillBannerContainer.setVisible(true);
    this.skillBannerContainer.setAlpha(1);
    this.skillBannerContainer.setScale(baseScale);
    this.tweens.killTweensOf(this.skillBannerContainer);
    this.tweens.add({
      targets: this.skillBannerContainer,
      scaleX: { from: baseScale * 0.88, to: baseScale * 1.05 },
      scaleY: { from: baseScale * 0.88, to: baseScale * 1.05 },
      duration: 160,
      yoyo: true,
      ease: 'Back.easeOut',
      onComplete: () => {
        if (!this.skillBannerContainer) return;
        this.skillBannerContainer.setScale(baseScale);
        this.time.delayedCall(1600, () => {
          if (!this.skillBannerContainer) return;
          this.tweens.add({
            targets: this.skillBannerContainer,
            alpha: 0,
            duration: 250,
            onComplete: () => this.skillBannerContainer.setVisible(false),
          });
        });
      },
    });
  }

  // ── 1P Actions ──
  private handleP1Pass() {
    if (!this.controlledActorP1 || this.ballOwner !== this.controlledActorP1) return;
    const actor = this.controlledActorP1;
    this.lastTouchActor = actor;
    this.fpKickAnimMs = 220;

    const teammates = this.actors.filter((a) => a.team === 'user' && !a.isSentOff && a !== actor);
    let bestTarget: MatchActor | null = null;
    let maxScore = -Infinity;

    const aimDirX = actor.vx !== 0 || actor.vy !== 0 ? Math.cos(actor.facingAngle) : 1;
    const aimDirY = actor.vx !== 0 || actor.vy !== 0 ? Math.sin(actor.facingAngle) : 0;

    for (const tm of teammates) {
      const dx = tm.wx - actor.wx;
      const dy = tm.wy - actor.wy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < 25 || dist > 920) continue;

      const alignment = (dx * aimDirX + dy * aimDirY) / dist;
      const score = alignment * 100 - dist * 0.07;
      if (score > maxScore) {
        maxScore = score;
        bestTarget = tm;
      }
    }

    // Special Ability: 비전 패스 / 택배 킬패스
    let passSpeed = BALL_PASS_SPEED;
    if (actor.specialAbility === '비전 패스' || actor.specialAbility === '택배 킬패스') {
      passSpeed *= 1.35;
      this.showSkillBanner(`[SKILL] ${actor.name} — ${actor.specialAbility}! 칼날 킬패스!`);
    }

    this.releaseBall();
    if (bestTarget) {
      const angle = Phaser.Math.Angle.Between(actor.wx, actor.wy, bestTarget.wx, bestTarget.wy);
      this.ballVx = Math.cos(angle) * passSpeed;
      this.ballVy = Math.sin(angle) * passSpeed;
      this.time.delayedCall(150, () => {
        if (bestTarget) this.setControlledActorP1(bestTarget);
      });
    } else {
      this.ballVx = aimDirX * passSpeed;
      this.ballVy = aimDirY * passSpeed;
    }
  }

  // FIFA Online W-Key Through Pass (침투 스루패스)
  private handleP1ThroughPass() {
    if (!this.controlledActorP1 || this.ballOwner !== this.controlledActorP1) return;
    const actor = this.controlledActorP1;
    this.lastTouchActor = actor;

    const teammates = this.actors.filter((a) => a.team === 'user' && !a.isSentOff && a !== actor && a.position !== 'GK');
    let bestTarget: MatchActor | null = null;
    let maxScore = -Infinity;

    for (const tm of teammates) {
      const dx = tm.wx - actor.wx;
      if (dx < 30) continue;
      const dy = tm.wy - actor.wy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < 40 || dist > 820) continue;

      const score = dx * 1.6 - Math.abs(dy) * 0.7;
      if (score > maxScore) {
        maxScore = score;
        bestTarget = tm;
      }
    }

    let speed = BALL_PASS_SPEED * 1.28;
    if (actor.specialAbility === '비전 패스' || actor.specialAbility === '택배 킬패스') {
      speed *= 1.35;
      this.showSkillBanner(`[SKILL] ${actor.name} — ${actor.specialAbility}! 수비벽을 허무는 킬패스!`);
    }

    this.releaseBall();
    if (bestTarget) {
      const leadX = bestTarget.wx + (bestTarget.vx !== 0 ? Math.sign(bestTarget.vx) * 65 : 60);
      const leadY = bestTarget.wy + bestTarget.vy * 0.25;
      const angle = Phaser.Math.Angle.Between(actor.wx, actor.wy, leadX, leadY);
      this.ballVx = Math.cos(angle) * speed;
      this.ballVy = Math.sin(angle) * speed;
      this.time.delayedCall(160, () => {
        if (bestTarget) this.setControlledActorP1(bestTarget);
      });
    } else {
      this.ballVx = speed;
      this.ballVy = 0;
    }
  }

  private executeP1Shoot(powerRatio: number) {
    if (!this.controlledActorP1 || this.ballOwner !== this.controlledActorP1) return;
    const actor = this.controlledActorP1;
    this.lastTouchActor = actor;
    this.fpKickAnimMs = 220;
    this.releaseBall();

    const goalX = PITCH_WIDTH;
    let goalY = Phaser.Math.Between(GOAL_Y_MIN + 10, GOAL_Y_MAX - 10);

    const shotStat = (actor.stats.shooting || 70) / 100;
    let speed = BALL_SHOT_SPEED * (0.65 + powerRatio * 0.7) * (0.8 + shotStat * 0.35);
    let verticalBoost = 90 + powerRatio * 210;

    // Special Ability Check: 슈팅 스킬
    if (actor.specialAbility === '로켓 슈팅') {
      speed *= 1.35;
      this.showSkillBanner(`[SKILL] ${actor.name} — 로켓 슈팅! 시속 140km 대포알 슛!`);
    } else if (actor.specialAbility === '에어리얼 킹') {
      speed *= 1.25;
      verticalBoost *= 1.4;
      this.showSkillBanner(`[SKILL] ${actor.name} — 에어리얼 킹! 압도적 타점 슈팅!`);
    } else if (actor.specialAbility === '양발잡이') {
      speed *= 1.2;
      goalY = (GOAL_Y_MIN + GOAL_Y_MAX) / 2 + (Math.random() > 0.5 ? 24 : -24);
      this.showSkillBanner(`[SKILL] ${actor.name} — 양발잡이! 구석을 찌르는 완벽한 슛!`);
    } else if (actor.specialAbility === '컷인 마스터') {
      speed *= 1.25;
      goalY = (GOAL_Y_MIN + GOAL_Y_MAX) / 2 + (actor.wy > PITCH_HALF_H ? -26 : 26);
      this.showSkillBanner(`[SKILL] ${actor.name} — 컷인 마스터! 예술적 바나나 킥!`);
    }

    const angle = Phaser.Math.Angle.Between(actor.wx, actor.wy, goalX, goalY);

    this.ballVx = Math.cos(angle) * speed;
    this.ballVy = Math.sin(angle) * speed;
    this.ballVz = verticalBoost;

    // Induce aerodynamic Magnus spin (amplified for curve specialists or angled shots)
    const latSign = actor.wy > PITCH_HALF_H ? 1 : -1;
    if (actor.specialAbility === '컷인 마스터') {
      this.ballSpin = latSign * 2.25;
    } else if (actor.specialAbility === '양발잡이') {
      this.ballSpin = latSign * 1.45;
    } else {
      this.ballSpin = Phaser.Math.Clamp((actor.vy / 180) * 1.15, -1.35, 1.35);
    }

    // Easter Egg #2: Full-charged shot (>= 82%) or Golden Ball triggers blazing Flame Shot!
    if (powerRatio >= 0.82 || this.isGoldenBallMode) {
      this.ballFlameActiveMs = 1550;
      if (powerRatio >= 0.92) {
        this.showSkillBanner(`[FLAME SHOT] ${actor.name} — 풀차징 불꽃 캐논 슛!`);
      }
    }
  }

  private handleP1Cross() {
    if (!this.controlledActorP1 || this.ballOwner !== this.controlledActorP1) return;
    const actor = this.controlledActorP1;
    this.lastTouchActor = actor;
    this.releaseBall();
    this.ballSpin = (actor.wy < PITCH_HALF_H ? 1 : -1) * (actor.specialAbility === '황금 크로스' ? 2.1 : 1.3);

    const teammates = this.actors.filter((a) => a.team === 'user' && !a.isSentOff && a !== actor && a.position !== 'GK');
    let bestTarget: MatchActor | null = null;
    let minTargetDist = Infinity;

    for (const tm of teammates) {
      const _dx = tm.wx - (PITCH_WIDTH - 120), _dy = tm.wy - PITCH_HALF_H;
      const distToBox = Math.sqrt(_dx * _dx + _dy * _dy);
      // Special target bonus for ST
      const priorityBonus = tm.position === 'ST' ? -50 : 0;
      if (distToBox + priorityBonus < minTargetDist) {
        minTargetDist = distToBox + priorityBonus;
        bestTarget = tm;
      }
    }

    // Special Ability: 황금 크로스
    let crossSpeed = 440;
    this.ballVz = 330;
    if (actor.specialAbility === '황금 크로스') {
      this.ballVz = 360;
      crossSpeed = 470;
      this.showSkillBanner(`[SKILL] ${actor.name} — 황금 크로스! 자로 잰 듯한 택배 배달!`);
    }

    if (bestTarget) {
      const angle = Phaser.Math.Angle.Between(actor.wx, actor.wy, bestTarget.wx, bestTarget.wy);
      this.ballVx = Math.cos(angle) * crossSpeed;
      this.ballVy = Math.sin(angle) * crossSpeed;
      this.time.delayedCall(150, () => {
        if (bestTarget) this.setControlledActorP1(bestTarget);
      });
    } else {
      const angle = Phaser.Math.Angle.Between(actor.wx, actor.wy, PITCH_WIDTH - 120, PITCH_HALF_H);
      this.ballVx = Math.cos(angle) * crossSpeed;
      this.ballVy = Math.sin(angle) * crossSpeed;
    }
  }

  private handleP1Tackle() {
    if (!this.controlledActorP1) return;
    const actor = this.controlledActorP1;
    if (this.ballOwner === actor) {
      this.handleP1ThroughPass();
      return;
    }
    const speed = Math.sqrt(actor.vx * actor.vx + actor.vy * actor.vy);
    if (speed > 60) {
      this.handleP1SlideTackle();
    } else {
      this.handleP1StandingTackle();
    }
  }

  private handleGoalkeeperDive(team: 'user' | 'ai') {
    if (team === 'user') {
      this.fpGkDiveMs = 420;
    }
    const gk = this.actors.find((a) => a.team === team && a.position === 'GK');
    if (!gk) return;

    const dx = this.ballWx - gk.wx;
    const dy = this.ballWy - gk.wy;
    const dist = Math.sqrt(dx * dx + dy * dy);

    // GK lunges towards ball trajectory
    const isCasillas = gk.specialAbility === '성 카시야스 기적의 반사신경' || gk.name.includes('카시야스');
    const isEliteGK = isCasillas || gk.specialAbility === '스위퍼 키퍼 세이브' || gk.specialAbility === '거미손 레전드';
    const diveSpeed = isEliteGK ? 540 : 400;

    if (dist > 2) {
      gk.vx = (dx / dist) * diveSpeed;
      gk.vy = (dy / dist) * diveSpeed;
    }

    // Dynamic Dive Tilt & Ground Slide Animation
    this.tweens.killTweensOf(gk.container);
    this.tweens.add({
      targets: gk.container,
      angle: dx >= 0 ? 32 : -32,
      duration: 220,
      yoyo: true,
      ease: 'Cubic.easeOut',
      onComplete: () => {
        gk.container.setAngle(0);
      },
    });

    // Save Resolution
    const maxSaveDist = isEliteGK ? 160 : 100;
    if (dist < maxSaveDist && !this.ballOwner) {
      const saveChance = isEliteGK ? 0.94 : 0.78;
      if (Math.random() < saveChance) {
        if (isEliteGK) {
          this.showSkillBanner(`[GK] ${gk.name} — ${gk.specialAbility || '성 카시야스 기적의 반사신경'}! 환상적인 다이빙 슈퍼세이브!`);
        } else {
          this.showSkillBanner(`[GK] ${gk.name} — 전광석화 다이빙 슈퍼세이브!`);
        }

        this.lastTouchActor = gk;
        if (dist < 48 && this.ballWz < 55) {
          // Clean catch
          this.takePossession(gk);
        } else {
          // Parry / punch ball away safely from user goal
          const clearDir = team === 'user' ? 1 : -1;
          this.ballVx = clearDir * (280 + Math.random() * 100);
          this.ballVy = (Math.random() - 0.5) * 260;
          this.ballVz = 100 + Math.random() * 60;
        }
        return;
      }
    }

    if (isCasillas) {
      this.showSkillBanner(`[GK] ${gk.name} — 성 카시야스 다이빙 세이브 태세!`);
    } else {
      this.showSkillBanner(`[GK] ${gk.name} — 골키퍼 다이빙!`);
    }
  }

  private handleP1SlideTackle() {
    if (!this.controlledActorP1 || this.ballOwner === this.controlledActorP1) return;
    const actor = this.controlledActorP1;
    if (actor.tackleCooldown > 0) return;

    actor.tackleCooldown = TACKLE_COOLDOWN_MS;
    const facingX = actor.vx !== 0 ? Math.sign(actor.vx) : 1;
    actor.vx = facingX * TACKLE_LUNGE_SPEED;

    // Defender Special Ability
    let reach = TACKLE_RANGE;
    let foulChance = TACKLE_FOUL_CHANCE;
    if (actor.specialAbility === '괴물 태클' || actor.specialAbility === '에어리얼 월') {
      reach += 18;
      foulChance *= 0.35;
      this.showSkillBanner(`[SKILL] ${actor.name} — ${actor.specialAbility}! 철벽 클린 태클!`);
    }

    const distBall = Phaser.Math.Distance.Between(actor.wx, actor.wy, this.ballWx, this.ballWy);
    if (distBall < reach) {
      // Attacker Dribble Resistance Check: 황소 돌파 / 신의 드리블
      if (this.ballOwner && (this.ballOwner.specialAbility === '황소 돌파' || this.ballOwner.specialAbility === '신의 드리블')) {
        if (Math.random() < 0.65) {
          this.showSkillBanner(`[SKILL] ${this.ballOwner.name} — ${this.ballOwner.specialAbility}! 태클을 튕겨내고 돌파!`);
          actor.vx = -facingX * 120; // 수비수가 튕겨나감
          return;
        }
      }

      this.lastTouchActor = actor;
      if (Math.random() < foulChance && this.ballOwner && this.ballOwner.team === 'ai') {
        this.callFoul('user', actor, true);
      } else {
        this.takePossession(actor);
      }
    }
  }

  private handleP1StandingTackle() {
    if (!this.controlledActorP1 || this.ballOwner === this.controlledActorP1) return;
    const actor = this.controlledActorP1;
    if (actor.tackleCooldown > 0) return;

    actor.tackleCooldown = 600;
    let reach = TACKLE_RANGE;
    if (actor.specialAbility === '괴물 태클' || actor.specialAbility === '에어리얼 월') {
      reach += 15;
    }

    const distBall = Phaser.Math.Distance.Between(actor.wx, actor.wy, this.ballWx, this.ballWy);
    if (distBall < reach) {
      if (this.ballOwner && (this.ballOwner.specialAbility === '황소 돌파' || this.ballOwner.specialAbility === '신의 드리블')) {
        if (Math.random() < 0.6) {
          this.showSkillBanner(`[SKILL] ${this.ballOwner.name} — ${this.ballOwner.specialAbility}! 몸싸움 압승!`);
          return;
        }
      }
      this.lastTouchActor = actor;
      if (Math.random() < TACKLE_FOUL_CHANCE * 0.45 && this.ballOwner && this.ballOwner.team === 'ai') {
        this.callFoul('user', actor, false);
      } else {
        this.takePossession(actor);
      }
    }
  }

  // ── 2P Actions ──
  private handleP2Pass() {
    if (!this.controlledActorP2 || this.ballOwner !== this.controlledActorP2) return;
    const actor = this.controlledActorP2;
    this.lastTouchActor = actor;

    const teammates = this.actors.filter((a) => a.team === 'ai' && !a.isSentOff && a !== actor);
    let bestTarget: MatchActor | null = null;
    let maxScore = -Infinity;
    const facingX = actor.vx !== 0 ? Math.sign(actor.vx) : -1;

    for (const tm of teammates) {
      const dx = tm.wx - actor.wx;
      const dy = tm.wy - actor.wy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < 30 || dist > 880) continue;

      const forwardness = (dx * facingX) / dist;
      const score = forwardness * 100 - dist * 0.07;
      if (score > maxScore) {
        maxScore = score;
        bestTarget = tm;
      }
    }

    let passSpeed = BALL_PASS_SPEED;
    if (actor.specialAbility === '비전 패스' || actor.specialAbility === '택배 킬패스') {
      passSpeed *= 1.35;
      this.showSkillBanner(`[SKILL] 2P ${actor.name} — ${actor.specialAbility}! 칼날 킬패스!`);
    }

    this.releaseBall();
    if (bestTarget) {
      const angle = Phaser.Math.Angle.Between(actor.wx, actor.wy, bestTarget.wx, bestTarget.wy);
      this.ballVx = Math.cos(angle) * passSpeed;
      this.ballVy = Math.sin(angle) * passSpeed;
      this.time.delayedCall(150, () => {
        if (bestTarget) this.setControlledActorP2(bestTarget);
      });
    } else {
      this.ballVx = facingX * passSpeed;
      this.ballVy = 0;
    }
  }

  // 2P FIFA Online Style Through Pass
  private handleP2ThroughPass() {
    if (!this.controlledActorP2 || this.ballOwner !== this.controlledActorP2) return;
    const actor = this.controlledActorP2;
    this.lastTouchActor = actor;

    const teammates = this.actors.filter((a) => a.team === 'ai' && !a.isSentOff && a !== actor && a.position !== 'GK');
    let bestTarget: MatchActor | null = null;
    let maxScore = -Infinity;

    for (const tm of teammates) {
      const dx = actor.wx - tm.wx;
      if (dx < 30) continue;
      const dy = tm.wy - actor.wy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < 40 || dist > 480) continue;

      const score = dx * 1.6 - Math.abs(dy) * 0.7;
      if (score > maxScore) {
        maxScore = score;
        bestTarget = tm;
      }
    }

    let speed = BALL_PASS_SPEED * 1.28;
    if (actor.specialAbility === '비전 패스' || actor.specialAbility === '택배 킬패스') {
      speed *= 1.35;
      this.showSkillBanner(`[SKILL] 2P ${actor.name} — ${actor.specialAbility}! 스루패스 찔러주기!`);
    }

    this.releaseBall();
    if (bestTarget) {
      const leadX = bestTarget.wx + (bestTarget.vx !== 0 ? Math.sign(bestTarget.vx) * 65 : -60);
      const leadY = bestTarget.wy + bestTarget.vy * 0.25;
      const angle = Phaser.Math.Angle.Between(actor.wx, actor.wy, leadX, leadY);
      this.ballVx = Math.cos(angle) * speed;
      this.ballVy = Math.sin(angle) * speed;
      this.time.delayedCall(160, () => {
        if (bestTarget) this.setControlledActorP2(bestTarget);
      });
    } else {
      this.ballVx = -speed;
      this.ballVy = 0;
    }
  }

  private executeP2Shoot(powerRatio: number) {
    if (!this.controlledActorP2 || this.ballOwner !== this.controlledActorP2) return;
    const actor = this.controlledActorP2;
    this.lastTouchActor = actor;
    this.releaseBall();

    const goalX = 0;
    let goalY = Phaser.Math.Between(GOAL_Y_MIN + 10, GOAL_Y_MAX - 10);

    const shotStat = (actor.stats.shooting || 70) / 100;
    let speed = BALL_SHOT_SPEED * (0.65 + powerRatio * 0.7) * (0.8 + shotStat * 0.35);
    let verticalBoost = 90 + powerRatio * 210;

    if (actor.specialAbility === '로켓 슈팅') {
      speed *= 1.35;
      this.showSkillBanner(`[SKILL] 2P ${actor.name} — 로켓 슈팅! 대포알 슛!`);
    } else if (actor.specialAbility === '에어리얼 킹') {
      speed *= 1.25;
      verticalBoost *= 1.4;
      this.showSkillBanner(`[SKILL] 2P ${actor.name} — 에어리얼 킹! 압도적 타점!`);
    } else if (actor.specialAbility === '양발잡이') {
      speed *= 1.2;
      goalY = (GOAL_Y_MIN + GOAL_Y_MAX) / 2 + (Math.random() > 0.5 ? 24 : -24);
      this.showSkillBanner(`[SKILL] 2P ${actor.name} — 양발잡이! 정밀 슛!`);
    }

    const angle = Phaser.Math.Angle.Between(actor.wx, actor.wy, goalX, goalY);
    this.ballVx = Math.cos(angle) * speed;
    this.ballVy = Math.sin(angle) * speed;
    this.ballVz = verticalBoost;

    if (powerRatio >= 0.82 || this.isGoldenBallMode) {
      this.ballFlameActiveMs = 1550;
    }
  }

  private handleP2Cross() {
    if (!this.controlledActorP2 || this.ballOwner !== this.controlledActorP2) return;
    const actor = this.controlledActorP2;
    this.lastTouchActor = actor;
    this.releaseBall();

    const teammates = this.actors.filter((a) => a.team === 'ai' && !a.isSentOff && a !== actor && a.position !== 'GK');
    let bestTarget: MatchActor | null = null;
    let minTargetDist = Infinity;

    for (const tm of teammates) {
      const _dx = tm.wx - 120, _dy = tm.wy - PITCH_HALF_H;
      const distToBox = Math.sqrt(_dx * _dx + _dy * _dy);
      const priorityBonus = tm.position === 'ST' ? -50 : 0;
      if (distToBox + priorityBonus < minTargetDist) {
        minTargetDist = distToBox + priorityBonus;
        bestTarget = tm;
      }
    }

    let crossSpeed = 440;
    this.ballVz = 330;
    if (actor.specialAbility === '황금 크로스') {
      this.ballVz = 360;
      crossSpeed = 470;
      this.showSkillBanner(`[SKILL] 2P ${actor.name} — 황금 크로스! 자로 잰 듯한 택배 배달!`);
    }

    if (bestTarget) {
      const angle = Phaser.Math.Angle.Between(actor.wx, actor.wy, bestTarget.wx, bestTarget.wy);
      this.ballVx = Math.cos(angle) * crossSpeed;
      this.ballVy = Math.sin(angle) * crossSpeed;
      this.time.delayedCall(150, () => {
        if (bestTarget) this.setControlledActorP2(bestTarget);
      });
    } else {
      const angle = Phaser.Math.Angle.Between(actor.wx, actor.wy, 120, PITCH_HALF_H);
      this.ballVx = Math.cos(angle) * crossSpeed;
      this.ballVy = Math.sin(angle) * crossSpeed;
    }
  }

  private handleP2Tackle() {
    if (!this.controlledActorP2 || this.ballOwner === this.controlledActorP2) return;
    const actor = this.controlledActorP2;
    if (actor.tackleCooldown > 0) return;

    actor.tackleCooldown = TACKLE_COOLDOWN_MS;
    const facingX = actor.vx !== 0 ? Math.sign(actor.vx) : -1;
    actor.vx = facingX * TACKLE_LUNGE_SPEED;

    let reach = TACKLE_RANGE;
    let foulChance = TACKLE_FOUL_CHANCE;
    if (actor.specialAbility === '괴물 태클' || actor.specialAbility === '에어리얼 월') {
      reach += 18;
      foulChance *= 0.35;
      this.showSkillBanner(`[SKILL] 2P ${actor.name} — ${actor.specialAbility}! 철벽 태클!`);
    }

    const distBall = Phaser.Math.Distance.Between(actor.wx, actor.wy, this.ballWx, this.ballWy);
    if (distBall < reach) {
      if (this.ballOwner && (this.ballOwner.specialAbility === '황소 돌파' || this.ballOwner.specialAbility === '신의 드리블')) {
        if (Math.random() < 0.65) {
          this.showSkillBanner(`[SKILL] ${this.ballOwner.name} — ${this.ballOwner.specialAbility}! 태클을 튕겨내고 돌파!`);
          actor.vx = -facingX * 120;
          return;
        }
      }

      this.lastTouchActor = actor;
      if (Math.random() < foulChance && this.ballOwner && this.ballOwner.team === 'user') {
        this.callFoul('ai', actor, true);
      } else {
        this.takePossession(actor);
      }
    }
  }

  private takePossession(actor: MatchActor) {
    if (this.ballOwner) {
      this.ballOwner.hasBall = false;
    }
    this.ballOwner = actor;
    this.lastTouchActor = actor;
    this.possessionShieldMs = 500;
    actor.hasBall = true;
    this.ballVx = 0;
    this.ballVy = 0;
    this.ballVz = 0;
    this.ballWz = 0;

    const facingX = actor.vx !== 0 ? Math.sign(actor.vx) : actor.team === 'user' ? 1 : -1;
    this.ballWx = actor.wx + facingX * BALL_DRIBBLE_OFFSET;
    this.ballWy = actor.wy + 4;

    if (actor.team === 'user') {
      this.setControlledActorP1(actor);
    } else if (this.isPvPMode) {
      this.setControlledActorP2(actor);
    }
  }

  private releaseBall() {
    if (this.ballOwner) {
      this.lastKickActor = this.ballOwner;
      this.lastKickCooldownMs = 260;
      this.ballOwner.hasBall = false;
      this.ballOwner = null;
    }
  }

  private callFoul(foulTeam: 'user' | 'ai', actor: MatchActor, isSlideTackle = false) {
    if (actor.isSentOff) return;
    this.isMatchRunning = false;
    this.releaseBall();
    const fkTeam: 'user' | 'ai' = foulTeam === 'user' ? 'ai' : 'user';
    this.ballWx = Phaser.Math.Clamp(this.ballWx, 60, PITCH_WIDTH - 60);
    this.ballWy = Phaser.Math.Clamp(this.ballWy, 50, PITCH_HEIGHT - 50);
    this.ballVx = 0;
    this.ballVy = 0;
    this.ballVz = 0;
    this.ballWz = 0;

    // Evaluate Yellow Card vs Second-Yellow / Direct Red Card Dismissal
    const recklessRed = isSlideTackle && Math.random() < 0.15;
    actor.yellowCards = recklessRed ? 2 : Math.min(2, actor.yellowCards + 1);
    const isRedCard = actor.yellowCards >= 2;
    this.drawActorCardBadge(actor);

    if (isRedCard) {
      actor.isSentOff = true;
      actor.hasBall = false;
      actor.vx = 0;
      actor.vy = 0;
      actor.container.setVisible(false);
      if (actor === this.controlledActorP1) {
        this.switchControlledPlayerP1();
      } else if (actor === this.controlledActorP2) {
        this.switchControlledPlayerP2();
      }
    }

    // Push fouling team away from free kick spot & give ball to awarded team
    let kicker: MatchActor | null = null;
    let minD = Infinity;
    for (const a of this.actors) {
      if (a.isSentOff) continue;
      a.vx = 0;
      a.vy = 0;
      const d = Phaser.Math.Distance.Between(a.wx, a.wy, this.ballWx, this.ballWy);
      if (a.team === fkTeam && a.position !== 'GK' && d < minD) {
        minD = d;
        kicker = a;
      } else if (a.team !== fkTeam && d < 140) {
        const ang = Phaser.Math.Angle.Between(this.ballWx, this.ballWy, a.wx, a.wy);
        a.wx = Phaser.Math.Clamp(this.ballWx + Math.cos(ang) * 150, 25, PITCH_WIDTH - 25);
        a.wy = Phaser.Math.Clamp(this.ballWy + Math.sin(ang) * 150, 25, PITCH_HEIGHT - 25);
      }
    }
    if (kicker) {
      kicker.wx = this.ballWx + (fkTeam === 'user' ? -10 : 10);
      kicker.wy = this.ballWy;
      this.takePossession(kicker);
    }

    // Main Referee rushes near foul spot and holds up Yellow or Red Card!
    if (this.mainReferee) {
      this.mainReferee.wx = Phaser.Math.Clamp(this.ballWx - 28, 40, PITCH_WIDTH - 40);
      this.mainReferee.wy = Phaser.Math.Clamp(this.ballWy - 42, 40, PITCH_HEIGHT - 40);
      this.mainReferee.vx = 0;
      this.mainReferee.vy = 0;
      this.setRefereeSignal(isRedCard ? 'red_card' : 'yellow_card', 2400, true);
    }

    const msg = isRedCard
      ? `[퇴장] ${actor.name} 레드카드 퇴장! ${foulTeam === 'user' ? '상단 [교체] 버튼으로 선수 교체 가능!' : '상대 팀 교체 준비!'}`
      : `[경고] ${actor.name} 옐로카드 (1장)! ${fkTeam === 'user' ? '우리 팀 프리킥!' : '상대 팀 프리킥!'}`;

    if (isRedCard) {
      this.setJumbotronSpecialText(`RED CARD : ${actor.name}`, 'PLAYER SENT OFF', 3200);
    }

    const needAiSub = isRedCard && foulTeam === 'ai' && this.aiSubsRemaining > 0 && this.aiBench.length > 0;
    this.emitSquadStatus();

    this.showRefereeMessage(msg, isRedCard ? 1900 : 1350, () => {
      if (needAiSub) {
        this.performAISubstitution(actor);
      }
      if (kicker && !kicker.isSentOff && !this.ballOwner) {
        this.takePossession(kicker);
      }
      this.possessionShieldMs = 650;
      this.isMatchRunning = true;
    });

    this.matchEvents.push({
      type: 'card',
      minute: Math.floor((this.elapsedRealSeconds / HALF_DURATION_SECONDS) * 45),
      team: foulTeam,
      description: isRedCard ? `${actor.name} 레드카드 퇴장` : `${actor.name} 옐로카드 경고`,
    });
  }

  // ── Main Update Loop ──
  override update(_time: number, delta: number) {
    if (this.isPaused) {
      if (this.phaseResumeCallback) {
        this.phaseResumeWallDeadline = performance.now() + Math.max(100, this.phaseResumeTimerMs);
      }
      return;
    }

    // 0. Guaranteed Kickoff / Set-Piece Progression (delta + wall-clock fallback + quick WASD start)
    if (this.phaseResumeCallback) {
      this.phaseResumeTimerMs -= delta;
      const touchMoving = Math.hypot(virtualTouchInput.moveX, virtualTouchInput.moveY) > 0.15;
      const movePressed = Boolean(
        touchMoving ||
        (this.wasdKeys &&
        (this.wasdKeys.W.isDown || this.wasdKeys.A.isDown || this.wasdKeys.S.isDown || this.wasdKeys.D.isDown ||
         this.cursors?.up?.isDown || this.cursors?.down?.isDown || this.cursors?.left?.isDown || this.cursors?.right?.isDown))
      );
      const canQuickStart = Boolean(
        this.pitchInvasionPhase === 'idle' &&
        movePressed &&
        this.ballOwner &&
        this.ballOwner.team === 'user' &&
        this.phaseResumeTimerMs < 850
      );

      if (this.phaseResumeTimerMs <= 0 || performance.now() >= this.phaseResumeWallDeadline || canQuickStart) {
        this.flushPendingPhaseResume();
      }
    }

    if (this.fpKickAnimMs > 0) this.fpKickAnimMs = Math.max(0, this.fpKickAnimMs - delta);
    if (this.fpGkDiveMs > 0) this.fpGkDiveMs = Math.max(0, this.fpGkDiveMs - delta);

    // 1. Update Match Timer
    if (this.isMatchRunning) {
      this.elapsedRealSeconds += delta / 1000;
      const gameMinutes = Math.min(
        90,
        Math.floor((this.elapsedRealSeconds / HALF_DURATION_SECONDS) * 45) + (this.currentHalf === 2 ? 45 : 0)
      );
      const gameSeconds = Math.floor(((this.elapsedRealSeconds * TIME_SCALE) % 60));

      this.emitEvent('time-update', {
        minutes: gameMinutes,
        seconds: gameSeconds,
        half: this.currentHalf,
      });

      // Update Stadium Jumbotron Scoreboard
      if (this.jumbotronScoreText) {
        this.jumbotronScoreText.setText(`${this.userScore}  -  ${this.aiScore}`);
        const mStr = String(gameMinutes).padStart(2, '0');
        const sStr = String(gameSeconds).padStart(2, '0');
        if (this.jumbotronOverrideMs <= 0) {
          this.jumbotronTimerText.setText(`${mStr}:${sStr} [${this.currentHalf}H]`);
        }
      }

      if (this.elapsedRealSeconds >= HALF_DURATION_SECONDS) {
        if (this.currentHalf === 1) {
          this.handleHalftime();
        } else {
          this.handleMatchEnd('normal');
          return;
        }
      }

      // Surrender check: 5 goals deficit
      if (
        !this.isPvPMode &&
        this.aiScore - this.userScore >= SURRENDER_GOAL_DIFF &&
        Date.now() - this.lastSurrenderPrompt > SURRENDER_COOLDOWN_MS
      ) {
        this.lastSurrenderPrompt = Date.now();
        this.emitEvent('surrender-prompt', {});
      }
    }

    // 2. Shot Charging
    this.updateShotCharging(delta);

    // 3. Controlled Players Movement
    if (this.isMatchRunning) {
      if (this.controlledActorP1) {
        this.updateControlledPlayerP1(delta);
      }
      if (this.isPvPMode && this.controlledActorP2) {
        this.updateControlledPlayerP2(delta);
      }
    }

    // 4. Tactical AI, Player-to-Player Body Collision Physics & Referee Positioning Updates
    if (this.isMatchRunning) {
      this.aiUpdateAccumulator += delta;
      if (this.aiUpdateAccumulator >= 100) {
        this.updateTacticalAI(this.aiUpdateAccumulator);
        this.aiUpdateAccumulator = 0;
      }
      this.updateNPCMovement(delta);
      this.resolvePlayerBodyPhysics(delta);
    }
    this.updateReferees(delta);
    this.updatePitchInvasion(delta);

    // 5. Ball Physics & Possession
    this.updateBall(delta);

    // 6. Goal Line & Boundary Checks (with Own Goal Detection)
    if (this.isMatchRunning) {
      this.checkBoundaries();
    }

    // 7. Camera Follow
    this.updateCamera();

    // 8. Render Positions, 3D Running Bounce & Depth Sort
    this.renderEntities(delta);

    // 8-2. Exterior Asphalt Road Traffic (all times of day) & Easter Egg Visual Effects
    this.updateRoadTraffic(delta);
    this.updateEasterEggEffects(delta);

    // 9. Update Radar Minimap — throttled to ~5Hz
    this.radarUpdateAccumulator += delta;
    if (this.radarUpdateAccumulator >= 200) {
      this.renderRadar();
      this.radarUpdateAccumulator = 0;
    }
  }

  private updateShotCharging(delta: number) {
    // 1P Shot Charging
    if (this.isChargingShotP1 && this.controlledActorP1) {
      this.shotChargeP1 = Math.min(1.0, this.shotChargeP1 + (delta / 550));
      this.drawShotGauge(this.controlledActorP1.gaugeGfx, this.shotChargeP1);
      if (this.shotChargeP1 >= 1.0) {
        this.isChargingShotP1 = false;
        this.executeP1Shoot(1.0);
        this.shotChargeP1 = 0;
        this.controlledActorP1.gaugeGfx.setVisible(false);
      }
    } else if (this.controlledActorP1) {
      this.controlledActorP1.gaugeGfx.setVisible(false);
    }

    // 2P Shot Charging
    if (this.isChargingShotP2 && this.controlledActorP2) {
      this.shotChargeP2 = Math.min(1.0, this.shotChargeP2 + (delta / 550));
      this.drawShotGauge(this.controlledActorP2.gaugeGfx, this.shotChargeP2);
      if (this.shotChargeP2 >= 1.0) {
        this.isChargingShotP2 = false;
        this.executeP2Shoot(1.0);
        this.shotChargeP2 = 0;
        this.controlledActorP2.gaugeGfx.setVisible(false);
      }
    } else if (this.controlledActorP2) {
      this.controlledActorP2.gaugeGfx.setVisible(false);
    }
  }

  private drawShotGauge(gfx: Phaser.GameObjects.Graphics, ratio: number) {
    gfx.clear();
    gfx.setVisible(true);

    const w = 32;
    const h = 5;
    const x = -w / 2;
    const y = -48;

    gfx.fillStyle(0x1B1A18, 0.85);
    gfx.fillRect(x, y, w, h);

    let color = 0x4A7C59;
    if (ratio > 0.75) color = 0xD9534F;
    else if (ratio > 0.4) color = 0xF0AD4E;

    gfx.fillStyle(color, 1);
    gfx.fillRect(x + 1, y + 1, Math.max(2, (w - 2) * ratio), h - 2);
  }

  private updateControlledPlayerP1(delta: number) {
    const actor = this.controlledActorP1!;
    let vx = 0;
    let vy = 0;
    const speedStat = (actor.stats.speed || 75) / 100;
    const gradeBonus = 1.0 - (actor.grade - 1) * 0.025;
    let speed = 200 * (0.74 + speedStat * 0.34) * gradeBonus;
    if (actor.hasBall) {
      speed *= 0.94;
    }

    // Sprint Boost: Shift key
    const isSprinting = Boolean(this.p1Keys?.SHIFT?.isDown);
    if (isSprinting) {
      if (actor.specialAbility === '치타 스프린트') {
        speed *= 1.50;
      } else {
        speed *= 1.34;
      }
    }

    // Directional Input: Standard 8-way screen/pitch directional movement (Sky / 3rd-Person)
    const dt = delta / 1000;
    const allowArrows = !this.isPvPMode;
    const leftDown = Boolean(this.wasdKeys?.A?.isDown || (allowArrows && this.cursors?.left?.isDown));
    const rightDown = Boolean(this.wasdKeys?.D?.isDown || (allowArrows && this.cursors?.right?.isDown));
    const upDown = Boolean(this.wasdKeys?.W?.isDown || (allowArrows && this.cursors?.up?.isDown));
    const downDown = Boolean(this.wasdKeys?.S?.isDown || (allowArrows && this.cursors?.down?.isDown));

    if (leftDown) vx -= 1;
    if (rightDown) vx += 1;
    if (upDown) vy -= 1;
    if (downDown) vy += 1;

    vx += virtualTouchInput.moveX;
    vy += virtualTouchInput.moveY;

    const len = Math.hypot(vx, vy);
    if (len > 0.01) {
      const mag = Math.min(1, len);
      actor.vx = (vx / len) * speed * mag;
      actor.vy = (vy / len) * speed * mag;
      actor.facingAngle = Math.atan2(actor.vy, actor.vx);
    } else {
      actor.vx *= 0.8;
      actor.vy *= 0.8;
    }

    actor.wx += actor.vx * dt;
    actor.wy += actor.vy * dt;

    actor.wx = Phaser.Math.Clamp(actor.wx, 15, PITCH_WIDTH - 15);
    actor.wy = Phaser.Math.Clamp(actor.wy, 15, PITCH_HEIGHT - 15);

    if (actor.tackleCooldown > 0) {
      actor.tackleCooldown -= delta;
    }

    // Close body-check challenge when running directly into opponent ball carrier
    if (this.ballOwner && this.ballOwner.team === 'ai' && this.possessionShieldMs <= 0 && actor.tackleCooldown <= 0) {
      const distCarrier = Phaser.Math.Distance.Between(actor.wx, actor.wy, this.ballOwner.wx, this.ballOwner.wy);
      if (distCarrier < 20) {
        actor.tackleCooldown = 450;
        this.takePossession(actor);
      }
    }
  }

  private updateControlledPlayerP2(delta: number) {
    const actor = this.controlledActorP2!;
    let vx = 0;
    let vy = 0;
    const speedStat = (actor.stats.speed || 75) / 100;
    const gradeBonus = 1.0 - (actor.grade - 1) * 0.025;
    let speed = 200 * (0.74 + speedStat * 0.34) * gradeBonus;
    if (actor.hasBall) {
      speed *= 0.94;
    }

    // 2P Sprint
    if (this.p2SprintKeyShift?.isDown) {
      speed *= 1.34;
    }

    if (this.cursors?.left?.isDown) vx -= 1;
    if (this.cursors?.right?.isDown) vx += 1;
    if (this.cursors?.up?.isDown) vy -= 1;
    if (this.cursors?.down?.isDown) vy += 1;

    if (vx !== 0 || vy !== 0) {
      const len = Math.sqrt(vx * vx + vy * vy);
      actor.vx = (vx / len) * speed;
      actor.vy = (vy / len) * speed;
    } else {
      actor.vx *= 0.8;
      actor.vy *= 0.8;
    }

    actor.wx += actor.vx * (delta / 1000);
    actor.wy += actor.vy * (delta / 1000);

    actor.wx = Phaser.Math.Clamp(actor.wx, 15, PITCH_WIDTH - 15);
    actor.wy = Phaser.Math.Clamp(actor.wy, 15, PITCH_HEIGHT - 15);

    if (actor.tackleCooldown > 0) {
      actor.tackleCooldown -= delta;
    }
  }

  /**
   * Checks whether an opposing player stands inside a passing/shooting corridor.
   */
  private isPassLaneBlocked(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    oppTeam: 'user' | 'ai',
    corridorRadius = 34
  ): boolean {
    const abx = x2 - x1;
    const aby = y2 - y1;
    const abLenSq = abx * abx + aby * aby;
    if (abLenSq < 1) return false;

    for (const opp of this.actors) {
      if (opp.isSentOff || opp.team !== oppTeam) continue;
      const t = Phaser.Math.Clamp(((opp.wx - x1) * abx + (opp.wy - y1) * aby) / abLenSq, 0, 1);
      if (t < 0.08 || t > 0.92) continue;
      const px = x1 + t * abx;
      const py = y1 + t * aby;
      if (Math.hypot(opp.wx - px, opp.wy - py) < corridorRadius) {
        return true;
      }
    }
    return false;
  }

  /**
   * Tactical Football AI Strategy Engine — Runs at 10Hz
   * Uses Press+Cover defending, passing-lane vision, triangle support runs,
   * overlaps, angle-narrowing GK positioning, and adaptive match mentality.
   */
  private updateTacticalAI(delta: number) {
    const diffProfile = AI_PROFILES[this.initData.difficulty] || AI_PROFILES.normal;
    const aiTactic: TacticalMentality =
      this.userScore > this.aiScore
        ? 'attack'
        : this.aiScore - this.userScore >= 2 && this.elapsedRealSeconds >= HALF_DURATION_SECONDS * 0.5
          ? 'defense'
          : 'balanced';

    // 1. Identify closest presser + 2nd cover defender per team
    const userFieldCandidates: { actor: MatchActor; d: number }[] = [];
    const aiFieldCandidates: { actor: MatchActor; d: number }[] = [];

    for (const actor of this.actors) {
      if (actor.isSentOff || actor.position === 'GK') continue;
      if (actor === this.controlledActorP1) continue;
      if (this.isPvPMode && actor === this.controlledActorP2) continue;
      const d = Phaser.Math.Distance.Between(actor.wx, actor.wy, this.ballWx, this.ballWy);
      if (actor.team === 'user') userFieldCandidates.push({ actor, d });
      else aiFieldCandidates.push({ actor, d });
    }

    userFieldCandidates.sort((a, b) => a.d - b.d);
    aiFieldCandidates.sort((a, b) => a.d - b.d);
    const closestUserPresser = userFieldCandidates[0]?.actor || null;
    const coverUserDefender = userFieldCandidates[1]?.actor || null;
    const closestAIPresser = aiFieldCandidates[0]?.actor || null;
    const coverAIDefender = aiFieldCandidates[1]?.actor || null;

    // 2. Evaluate tactical decision per non-human active player
    for (const actor of this.actors) {
      if (actor.isSentOff) continue;
      if (actor === this.controlledActorP1) continue;
      if (this.isPvPMode && actor === this.controlledActorP2) continue;

      if (actor.tackleCooldown > 0) actor.tackleCooldown -= delta;

      const isUserTeam = actor.team === 'user';
      const oppTeam: 'user' | 'ai' = isUserTeam ? 'ai' : 'user';
      const tactic = isUserTeam ? this.userTactic : aiTactic;
      const isGK = actor.position === 'GK';

      // ── Goalkeeper AI (Angle Narrowing + Clean Distribution) ──
      if (isGK) {
        if (actor.hasBall) {
          const mates = this.actors.filter((m) => m.team === actor.team && !m.isSentOff && m !== actor);
          let bestMate: MatchActor | null = null;
          let bestScore = -Infinity;
          for (const m of mates) {
            const forwardDist = isUserTeam ? m.wx - actor.wx : actor.wx - m.wx;
            const blocked = this.isPassLaneBlocked(actor.wx, actor.wy, m.wx, m.wy, oppTeam, 38);
            const score = forwardDist * 0.6 - (blocked ? 450 : 0);
            if (score > bestScore) {
              bestScore = score;
              bestMate = m;
            }
          }
          this.releaseBall();
          if (bestMate) {
            const ang = Phaser.Math.Angle.Between(actor.wx, actor.wy, bestMate.wx, bestMate.wy);
            this.ballVx = Math.cos(ang) * (BALL_PASS_SPEED * 1.05);
            this.ballVy = Math.sin(ang) * (BALL_PASS_SPEED * 1.05);
            this.ballVz = bestScore < 120 ? 185 : 55;
          } else {
            this.ballVx = (isUserTeam ? 1 : -1) * BALL_PASS_SPEED * 1.1;
            this.ballVy = (Math.random() - 0.5) * 140;
            this.ballVz = 180;
          }
          continue;
        }

        const ballThreatClose = isUserTeam ? this.ballWx < 420 : this.ballWx > PITCH_WIDTH - 420;
        const stepOut = ballThreatClose
          ? Phaser.Math.Clamp((isUserTeam ? this.ballWx : PITCH_WIDTH - this.ballWx) * 0.2, 26, 78)
          : 30;
        const goalCenterX = isUserTeam ? stepOut : PITCH_WIDTH - stepOut;
        const targetY = Phaser.Math.Clamp(this.ballWy, GOAL_Y_MIN + 14, GOAL_Y_MAX - 14);
        actor.vx = (goalCenterX - actor.wx) * 3.8;
        actor.vy = (targetY - actor.wy) * 4.2;

        const ballSpeed = Math.hypot(this.ballVx, this.ballVy);
        const distToBall = Phaser.Math.Distance.Between(actor.wx, actor.wy, this.ballWx, this.ballWy);
        const isCasillas = actor.specialAbility === '성 카시야스 기적의 반사신경' || actor.name.includes('카시야스');
        const isEliteGK = isCasillas || actor.specialAbility === '스위퍼 키퍼 세이브' || actor.specialAbility === '거미손 레전드';

        if ((isEliteGK || actor.specialAbility === '빛현우 슈퍼세이브') && ballSpeed > 240 && distToBall < (isEliteGK ? 150 : 115) && !this.ballOwner) {
          const saveChance = isEliteGK ? 0.94 : 0.75;
          if (Math.random() < saveChance) {
            if (isEliteGK) {
              this.showSkillBanner(`[GK] ${actor.name} — ${actor.specialAbility || '성 카시야스 기적의 반사신경'}! 환상적인 다이빙 슈퍼세이브!`);
            } else {
              this.showSkillBanner(`[GK] ${actor.name} — 빛현우 슈퍼세이브! 기적의 다이빙 선방!`);
            }
            this.ballVx = (isUserTeam ? 1 : -1) * (240 + Math.random() * 140);
            this.ballVy = (Math.random() - 0.5) * 280;
            this.ballVz = 120;
            this.lastTouchActor = actor;
            continue;
          }
        }

        if (!this.ballOwner && this.ballWz < 50 && distToBall < 30 && (actor !== this.lastKickActor || this.lastKickCooldownMs <= 0)) {
          this.takePossession(actor);
        }
        continue;
      }

      // ── Ball Carrier Tactical Brain (Shoot / Cross / Through-Pass / Evasive Dribble) ──
      if (actor.hasBall) {
        if (!isUserTeam && this.isPvPMode) {
          this.setControlledActorP2(actor);
          continue;
        }

        const forwardDir = isUserTeam ? 1 : -1;
        const targetGoalX = isUserTeam ? PITCH_WIDTH : 0;
        const distToGoal = Math.hypot(targetGoalX - actor.wx, PITCH_HALF_H - actor.wy);
        const oppGK = this.actors.find((o) => o.team === oppTeam && !o.isSentOff && o.position === 'GK');

        // A) Smart Shooting: Check clear angle inside attacking third & aim away from GK
        if (distToGoal < 380) {
          const aimY = oppGK && oppGK.wy > PITCH_HALF_H ? GOAL_Y_MIN + 16 : GOAL_Y_MAX - 16;
          const laneBlocked = this.isPassLaneBlocked(actor.wx, actor.wy, targetGoalX, aimY, oppTeam, 24);
          const shootProb = (distToGoal < 240 ? 0.36 : 0.14) * (laneBlocked ? 0.35 : 1.0) * diffProfile.shotAccuracy;
          if (Math.random() < shootProb) {
            this.releaseBall();
            this.lastTouchActor = actor;
            const spread = (Math.random() - 0.5) * 24;
            const shotAng = Phaser.Math.Angle.Between(actor.wx, actor.wy, targetGoalX, aimY + spread);
            const shotSpd = BALL_SHOT_SPEED * (0.86 + Math.random() * 0.14);
            this.ballVx = Math.cos(shotAng) * shotSpd;
            this.ballVy = Math.sin(shotAng) * shotSpd;
            this.ballVz = 95 + Math.random() * 115;
            continue;
          }
        }

        // B) Wing Cross when deep wide near touchline
        const inWingCorridor = Math.abs(actor.wy - PITCH_HALF_H) > 235 && ((isUserTeam && actor.wx > PITCH_WIDTH - 420) || (!isUserTeam && actor.wx < 420));
        if (inWingCorridor && Math.random() < 0.24 * diffProfile.passAccuracy) {
          const boxTarget = this.actors.find(
            (m) =>
              m.team === actor.team &&
              !m.isSentOff &&
              m !== actor &&
              (m.position === 'ST' || m.position === 'CAM' || m.position === 'LW' || m.position === 'RW') &&
              Math.abs(m.wy - PITCH_HALF_H) < 210
          );
          if (boxTarget) {
            this.releaseBall();
            this.lastTouchActor = actor;
            const crossAng = Phaser.Math.Angle.Between(actor.wx, actor.wy, boxTarget.wx + forwardDir * 24, boxTarget.wy);
            this.ballVx = Math.cos(crossAng) * (BALL_PASS_SPEED * 0.98);
            this.ballVy = Math.sin(crossAng) * (BALL_PASS_SPEED * 0.98);
            this.ballVz = 185;
            continue;
          }
        }

        // C) Evaluate nearest defender pressure & best open passing outlet
        let nearestOppDist = Infinity;
        let nearestOpp: MatchActor | null = null;
        for (const opp of this.actors) {
          if (opp.isSentOff || opp.team !== oppTeam) continue;
          const d = Math.hypot(opp.wx - actor.wx, opp.wy - actor.wy);
          if (d < nearestOppDist) {
            nearestOppDist = d;
            nearestOpp = opp;
          }
        }

        let bestPassTarget: MatchActor | null = null;
        let bestPassScore = -Infinity;
        for (const mate of this.actors) {
          if (mate.isSentOff || mate.team !== actor.team || mate === actor || mate.position === 'GK') continue;
          const dMate = Math.hypot(mate.wx - actor.wx, mate.wy - actor.wy);
          if (dMate < 60 || dMate > 640) continue;

          const forwardGain = (mate.wx - actor.wx) * forwardDir;
          const blocked = this.isPassLaneBlocked(actor.wx, actor.wy, mate.wx, mate.wy, oppTeam, 32);

          let minOppToMate = Infinity;
          for (const opp of this.actors) {
            if (opp.isSentOff || opp.team !== oppTeam) continue;
            const dm = Math.hypot(opp.wx - mate.wx, opp.wy - mate.wy);
            if (dm < minOppToMate) minOppToMate = dm;
          }

          const score =
            forwardGain * 1.15 +
            Math.min(minOppToMate, 180) * 0.85 -
            dMate * 0.14 -
            (blocked ? 320 : 0);
          if (score > bestPassScore) {
            bestPassScore = score;
            bestPassTarget = mate;
          }
        }

        const underPressure = nearestOppDist < 110;
        const passTrigger =
          bestPassTarget &&
          bestPassScore > (underPressure ? 20 : 145) &&
          Math.random() < (underPressure ? 0.38 : 0.14) * diffProfile.passAccuracy;

        if (passTrigger && bestPassTarget) {
          this.releaseBall();
          this.lastTouchActor = actor;
          const leadX = Phaser.Math.Clamp(bestPassTarget.wx + bestPassTarget.vx * 0.28, 30, PITCH_WIDTH - 30);
          const leadY = Phaser.Math.Clamp(bestPassTarget.wy + bestPassTarget.vy * 0.28, 30, PITCH_HEIGHT - 30);
          const pAng = Phaser.Math.Angle.Between(actor.wx, actor.wy, leadX, leadY);
          const pSpd = BALL_PASS_SPEED * (underPressure ? 0.98 : 1.06);
          this.ballVx = Math.cos(pAng) * pSpd;
          this.ballVy = Math.sin(pAng) * pSpd;
          continue;
        }

        // D) Evasive Dribble: steer into open channel around any defender ahead
        let targetX = targetGoalX;
        let targetY = PITCH_HALF_H;
        if (nearestOpp && nearestOppDist < 120) {
          const toOppX = nearestOpp.wx - actor.wx;
          if (toOppX * forwardDir > -10) {
            const evadeSign = actor.wy >= nearestOpp.wy ? 1 : -1;
            targetY = Phaser.Math.Clamp(actor.wy + evadeSign * 145, 70, PITCH_HEIGHT - 70);
          }
        }

        const dx = targetX - actor.wx;
        const dy = targetY - actor.wy;
        const dist = Math.hypot(dx, dy) || 1;
        const carrierSpeed = isUserTeam ? 168 : 144 * diffProfile.speedMultiplier;
        actor.vx = (dx / dist) * carrierSpeed;
        actor.vy = (dy / dist) * carrierSpeed;
        continue;
      }

      // ── Outfield Tactical Roles: Press, Cover, Attack Runs, & Zonal Compact Block ──
      const ourTeamHasBall = Boolean(this.ballOwner && this.ballOwner.team === actor.team);
      const opponentHasBall = Boolean(this.ballOwner && this.ballOwner.team !== actor.team);
      const isDesignatedPresser =
        (!isUserTeam && actor === closestAIPresser && (!this.ballOwner || opponentHasBall)) ||
        (isUserTeam && actor === closestUserPresser && (!this.ballOwner || opponentHasBall));
      const isCoverDefender =
        opponentHasBall &&
        ((!isUserTeam && actor === coverAIDefender) || (isUserTeam && actor === coverUserDefender));

      if (isDesignatedPresser) {
        const ownGoalX = isUserTeam ? 0 : PITCH_WIDTH;
        const pressTargetX = Phaser.Math.Linear(this.ballWx, ownGoalX, 0.04);
        const pressTargetY = Phaser.Math.Linear(this.ballWy, PITCH_HALF_H, 0.04);
        const angle = Phaser.Math.Angle.Between(actor.wx, actor.wy, pressTargetX, pressTargetY);
        const pressSpeed = (isUserTeam ? 170 : 150 * diffProfile.speedMultiplier) * (tactic === 'attack' ? 1.07 : 1.0);
        actor.vx = Math.cos(angle) * pressSpeed;
        actor.vy = Math.sin(angle) * pressSpeed;

        const distToBall = Phaser.Math.Distance.Between(actor.wx, actor.wy, this.ballWx, this.ballWy);
        if (!this.ballOwner && distToBall < 22 && this.ballWz < 30 && (actor !== this.lastKickActor || this.lastKickCooldownMs <= 0)) {
          this.takePossession(actor);
        } else if (opponentHasBall && !isUserTeam && distToBall < 18 && this.possessionShieldMs <= 0 && actor.tackleCooldown <= 0) {
          actor.tackleCooldown = 1400;
          if (Math.random() < 0.22 * diffProfile.speedMultiplier) {
            if (Math.random() < 0.14 && this.ballOwner && this.ballOwner.team === 'user') {
              this.callFoul('ai', actor, false);
            } else {
              this.takePossession(actor);
            }
          }
        }
        continue;
      }

      if (isCoverDefender && this.ballOwner) {
        // Cut passing lane to the most dangerous open opponent near the ball
        let dangerOpp: MatchActor | null = null;
        let bestDanger = Infinity;
        for (const opp of this.actors) {
          if (opp.isSentOff || opp.team !== oppTeam || opp === this.ballOwner || opp.position === 'GK') continue;
          const ownGoalDist = Math.hypot(opp.wx - (isUserTeam ? 0 : PITCH_WIDTH), opp.wy - PITCH_HALF_H);
          if (ownGoalDist < bestDanger) {
            bestDanger = ownGoalDist;
            dangerOpp = opp;
          }
        }
        const coverX = dangerOpp
          ? Phaser.Math.Linear(this.ballOwner.wx, dangerOpp.wx, 0.55)
          : Phaser.Math.Linear(this.ballOwner.wx, isUserTeam ? 0 : PITCH_WIDTH, 0.24);
        const coverY = dangerOpp
          ? Phaser.Math.Linear(this.ballOwner.wy, dangerOpp.wy, 0.55)
          : Phaser.Math.Linear(this.ballOwner.wy, PITCH_HALF_H, 0.35);

        const cdx = coverX - actor.wx;
        const cdy = coverY - actor.wy;
        const cdist = Math.hypot(cdx, cdy);
        const coverSpd = isUserTeam ? 162 : 138 * diffProfile.speedMultiplier;
        if (cdist > 16) {
          actor.vx = (cdx / cdist) * coverSpd;
          actor.vy = (cdy / cdist) * coverSpd;
        } else {
          actor.vx *= 0.6;
          actor.vy *= 0.6;
        }
        continue;
      }

      // Tactical line shift & role positioning
      const forwardSign = isUserTeam ? 1 : -1;
      const tacticLineOffset = tactic === 'attack' ? 135 * forwardSign : tactic === 'defense' ? -125 * forwardSign : 0;
      const shiftX = (this.ballWx - PITCH_HALF_W) * 0.38 + tacticLineOffset;
      const verticalCompress = opponentHasBall ? 0.76 : 1.04;
      const baseOffsetY = (actor.baseWy - PITCH_HALF_H) * verticalCompress;
      const shiftY = (this.ballWy - PITCH_HALF_H) * 0.28;

      let targetX = actor.baseWx + shiftX;
      let targetY = PITCH_HALF_H + baseOffsetY + shiftY;

      if (ourTeamHasBall) {
        if (actor.position === 'ST') {
          targetX = Phaser.Math.Clamp(this.ballWx + forwardSign * 260, 120, PITCH_WIDTH - 120);
          targetY = PITCH_HALF_H + (actor.baseWy < PITCH_HALF_H ? -95 : 95);
        } else if (actor.position === 'LW' || actor.position === 'RW') {
          targetX = Phaser.Math.Clamp(this.ballWx + forwardSign * 195, 110, PITCH_WIDTH - 110);
          targetY = actor.baseWy < PITCH_HALF_H ? 120 : PITCH_HEIGHT - 120;
        } else if (actor.position === 'CAM' || actor.position === 'CM') {
          targetX = Phaser.Math.Clamp(this.ballWx + forwardSign * 120, 140, PITCH_WIDTH - 140);
          targetY = Phaser.Math.Clamp(this.ballWy + (actor.baseWy < PITCH_HALF_H ? -140 : 140), 90, PITCH_HEIGHT - 90);
        } else if ((actor.position === 'LB' || actor.position === 'RB') && tactic === 'attack') {
          targetX += forwardSign * 165;
        }
      } else if (opponentHasBall && (actor.position === 'CB' || actor.position === 'LB' || actor.position === 'RB' || actor.position === 'CDM')) {
        // Hold compact defensive block behind ball
        const minDefenseX = isUserTeam
          ? Math.min(actor.baseWx, this.ballWx - 110)
          : Math.max(actor.baseWx, this.ballWx + 110);
        targetX = Phaser.Math.Linear(targetX, minDefenseX, 0.5);
      }

      targetX = Phaser.Math.Clamp(targetX, 60, PITCH_WIDTH - 60);
      targetY = Phaser.Math.Clamp(targetY, 55, PITCH_HEIGHT - 55);

      const dx = targetX - actor.wx;
      const dy = targetY - actor.wy;
      const distToTarget = Math.hypot(dx, dy);
      const maxFollowSpeed = (isUserTeam ? 164 : 134 * diffProfile.speedMultiplier) * (tactic === 'attack' ? 1.06 : 1.0);

      if (distToTarget > 18) {
        actor.vx = (dx / distToTarget) * maxFollowSpeed;
        actor.vy = (dy / distToTarget) * maxFollowSpeed;
      } else {
        actor.vx *= 0.6;
        actor.vy *= 0.6;
      }

      // Anti-Clumping Boids Repulsion Force (keeps spacious passing triangles)
      for (const other of this.actors) {
        if (other.isSentOff || other === actor || other.team !== actor.team) continue;
        const odx = actor.wx - other.wx;
        const ody = actor.wy - other.wy;
        const distSq = odx * odx + ody * ody;
        if (distSq < 7225 && distSq > 1) {
          const dist = Math.sqrt(distSq);
          const repulseFactor = (85 - dist) / 85;
          actor.vx += (odx / dist) * 105 * repulseFactor;
          actor.vy += (ody / dist) * 105 * repulseFactor;
        }
      }
    }
  }

  /**
   * Smooth 60FPS Physics Integrator for All NPC Characters
   * Ensures players never freeze or stutter on screen!
   */
  private updateNPCMovement(delta: number) {
    const dt = delta / 1000;
    for (const actor of this.actors) {
      if (actor.isSentOff) continue;
      if (actor === this.controlledActorP1) continue;
      if (this.isPvPMode && actor === this.controlledActorP2) continue;

      actor.wx += actor.vx * dt;
      actor.wy += actor.vy * dt;
      actor.wx = Phaser.Math.Clamp(actor.wx, 15, PITCH_WIDTH - 15);
      actor.wy = Phaser.Math.Clamp(actor.wy, 15, PITCH_HEIGHT - 15);
      if (actor.position === 'GK') {
        actor.facingAngle = Phaser.Math.Angle.Between(actor.wx, actor.wy, this.ballWx, this.ballWy);
      } else if (Math.hypot(actor.vx, actor.vy) > 10) {
        actor.facingAngle = Math.atan2(actor.vy, actor.vx);
      }
    }
  }

  /**
   * Intelligent On-Pitch Referee (주심) & Touchline Assistant Referees (부심) Movement
   */
  private updateReferees(delta: number) {
    if (!this.mainReferee) return;
    const dt = delta / 1000;

    if (this.mainReferee.signalTimerMs > 0) {
      this.mainReferee.signalTimerMs = Math.max(0, this.mainReferee.signalTimerMs - delta);
      if (this.mainReferee.signalTimerMs === 0) {
        this.mainReferee.signalState = 'none';
      }
    }

    if (this.isMatchRunning) {
      // Main referee tracks play along a realistic diagonal corridor ~115px from the ball
      const offsetX = this.ballWx > PITCH_HALF_W ? -105 : 105;
      const offsetY = this.ballWy > PITCH_HALF_H ? -95 : 95;
      const targetWx = Phaser.Math.Clamp(this.ballWx + offsetX, 80, PITCH_WIDTH - 80);
      const targetWy = Phaser.Math.Clamp(this.ballWy + offsetY, 65, PITCH_HEIGHT - 65);

      const dx = targetWx - this.mainReferee.wx;
      const dy = targetWy - this.mainReferee.wy;
      const d = Math.hypot(dx, dy);

      if (d > 16) {
        const refSpeed = Math.min(185, d * 2.2);
        this.mainReferee.vx = (dx / d) * refSpeed;
        this.mainReferee.vy = (dy / d) * refSpeed;
      } else {
        this.mainReferee.vx *= 0.75;
        this.mainReferee.vy *= 0.75;
      }

      // Step out of the ball's direct path so referee never blocks play
      const dBall = Phaser.Math.Distance.Between(this.mainReferee.wx, this.mainReferee.wy, this.ballWx, this.ballWy);
      if (dBall < 48 && dBall > 0.1) {
        const pushAng = Phaser.Math.Angle.Between(this.ballWx, this.ballWy, this.mainReferee.wx, this.mainReferee.wy);
        this.mainReferee.vx += Math.cos(pushAng) * 140;
        this.mainReferee.vy += Math.sin(pushAng) * 140;
      }

      this.mainReferee.wx = Phaser.Math.Clamp(this.mainReferee.wx + this.mainReferee.vx * dt, 40, PITCH_WIDTH - 40);
      this.mainReferee.wy = Phaser.Math.Clamp(this.mainReferee.wy + this.mainReferee.vy * dt, 35, PITCH_HEIGHT - 35);
    } else {
      this.mainReferee.vx *= 0.7;
      this.mainReferee.vy *= 0.7;
    }

    // 2 Assistant Referees patrol top & bottom touchlines tracking the play
    for (let i = 0; i < this.linesmen.length; i++) {
      const lm = this.linesmen[i];
      if (lm.signalTimerMs > 0) {
        lm.signalTimerMs = Math.max(0, lm.signalTimerMs - delta);
        if (lm.signalTimerMs === 0) lm.flagUp = false;
      }
      if (this.isMatchRunning) {
        const targetX = i === 0
          ? Phaser.Math.Clamp(this.ballWx, 60, PITCH_HALF_W + 120)
          : Phaser.Math.Clamp(this.ballWx, PITCH_HALF_W - 120, PITCH_WIDTH - 60);
        const dx = targetX - lm.wx;
        lm.vx = Math.abs(dx) > 10 ? Phaser.Math.Clamp(dx * 2.5, -170, 170) : 0;
        lm.wx += lm.vx * dt;
      } else {
        lm.vx = 0;
      }
    }
  }

  /**
   * 60FPS Player-to-Player Physical Body Collisions & Shoulder-to-Shoulder Momentum Challenges
   * Resolves body overlap using each player's Physical & Strength stats (mass),
   * and triggers physical ball dislodging when a strong defender body-checks a carrier!
   */
  private resolvePlayerBodyPhysics(delta: number) {
    const dt = delta / 1000;
    const MIN_BODY_DIST = 16.5;
    const n = this.actors.length;

    for (let i = 0; i < n; i++) {
      const a = this.actors[i];
      if (a.isSentOff) continue;
      const massA =
        50 +
        ((a.stats.physical || 70) * 0.38 + (a.stats.strength || 70) * 0.48) *
          (a.specialAbility === '황소 돌파' || a.specialAbility === '에어리얼 월' ? 1.38 : 1.0);

      for (let j = i + 1; j < n; j++) {
        const b = this.actors[j];
        if (b.isSentOff) continue;
        const dx = b.wx - a.wx;
        const dy = b.wy - a.wy;
        const distSq = dx * dx + dy * dy;
        if (distSq >= MIN_BODY_DIST * MIN_BODY_DIST || distSq < 0.001) continue;

        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const ny = dy / dist;
        const overlap = MIN_BODY_DIST - dist;

        const massB =
          50 +
          ((b.stats.physical || 70) * 0.38 + (b.stats.strength || 70) * 0.48) *
            (b.specialAbility === '황소 돌파' || b.specialAbility === '에어리얼 월' ? 1.38 : 1.0);
        const totalMass = massA + massB;
        const ratioA = massB / totalMass;
        const ratioB = massA / totalMass;

        // Positional separation weighted by inverse physical mass
        a.wx = Phaser.Math.Clamp(a.wx - nx * overlap * ratioA * 0.85, 15, PITCH_WIDTH - 15);
        a.wy = Phaser.Math.Clamp(a.wy - ny * overlap * ratioA * 0.85, 15, PITCH_HEIGHT - 15);
        b.wx = Phaser.Math.Clamp(b.wx + nx * overlap * ratioB * 0.85, 15, PITCH_WIDTH - 15);
        b.wy = Phaser.Math.Clamp(b.wy + ny * overlap * ratioB * 0.85, 15, PITCH_HEIGHT - 15);

        // Relative velocity impulse along collision normal
        const rvx = b.vx - a.vx;
        const rvy = b.vy - a.vy;
        const velAlongNormal = rvx * nx + rvy * ny;
        if (velAlongNormal < 0) {
          const restitution = a.team !== b.team ? 0.42 : 0.18;
          const jImpulse = -(1 + restitution) * velAlongNormal;
          a.vx -= nx * jImpulse * ratioA;
          a.vy -= ny * jImpulse * ratioA;
          b.vx += nx * jImpulse * ratioB;
          b.vy += ny * jImpulse * ratioB;
        }

        // Shoulder-to-shoulder physical challenge on the ball carrier!
        if (a.team !== b.team && this.possessionShieldMs <= 0 && (this.ballOwner === a || this.ballOwner === b)) {
          const carrier = this.ballOwner === a ? a : b;
          const challenger = carrier === a ? b : a;
          const carrierMass = carrier === a ? massA : massB;
          const challengerMass = challenger === a ? massA : massB;
          const carrierBalance =
            carrierMass + (carrier.stats.dribbling || 70) * 0.42 + (carrier.specialAbility === '볼 키핑' ? 28 : 0);
          const challengerForce =
            challengerMass + (challenger.stats.defense || 70) * 0.38 + Math.hypot(challenger.vx, challenger.vy) * 0.08;

          if (challenger.tackleCooldown <= 0 && challengerForce > carrierBalance * 1.12) {
            challenger.tackleCooldown = 900;
            this.takePossession(challenger);
          } else if (challenger.tackleCooldown <= 0 && challengerForce > carrierBalance * 0.96 && dt > 0) {
            // Heavy shoulder clash pops the ball slightly loose!
            challenger.tackleCooldown = 750;
            const popAng = Math.atan2(carrier.wy - challenger.wy, carrier.wx - challenger.wx);
            this.releaseBall();
            this.ballVx = Math.cos(popAng) * 145 + carrier.vx * 0.5;
            this.ballVy = Math.sin(popAng) * 145 + carrier.vy * 0.5;
            this.ballVz = 38;
          }
        }
      }
    }
  }

  private updateBall(delta: number) {
    if (this.lastKickCooldownMs > 0) {
      this.lastKickCooldownMs = Math.max(0, this.lastKickCooldownMs - delta);
    }
    if (this.possessionShieldMs > 0) {
      this.possessionShieldMs = Math.max(0, this.possessionShieldMs - delta);
    }
    if (this.postHitCooldownMs > 0) {
      this.postHitCooldownMs = Math.max(0, this.postHitCooldownMs - delta);
    }

    if (!this.isMatchRunning && !this.ballOwner) {
      this.ballVx = 0;
      this.ballVy = 0;
      this.ballVz = 0;
      this.ballSpin = 0;
      return;
    }

    const dt = delta / 1000;

    if (this.ballOwner) {
      const carrier = this.ballOwner;
      const carrierSpeed = Math.hypot(carrier.vx, carrier.vy);
      const isMoving = carrierSpeed > 14;
      const dribbleAng = isMoving ? carrier.facingAngle : (carrier.team === 'user' ? 0 : Math.PI);

      // Rhythmic stride foot-touch lead & micro turf bounce while dribbling
      const stridePulse = isMoving ? Math.max(0, Math.sin(carrier.animTimer * 13)) : 0;
      const leadDist = BALL_DRIBBLE_OFFSET + stridePulse * 6.5;

      const targetBx = carrier.wx + Math.cos(dribbleAng) * leadDist;
      const targetBy = carrier.wy + Math.sin(dribbleAng) * leadDist;
      const springFollow = Math.min(1, 22 * dt);

      this.ballWx = Phaser.Math.Linear(this.ballWx, targetBx, springFollow);
      this.ballWy = Phaser.Math.Linear(this.ballWy, targetBy, springFollow);
      this.ballWz = isMoving ? stridePulse * 2.6 : 0;
      this.ballVx = carrier.vx;
      this.ballVy = carrier.vy;
      this.ballVz = 0;
      this.ballSpin = 0;
      this.lastTouchActor = carrier;
      this.ballRollAngle += carrierSpeed * dt * 0.052;
    } else {
      // 1) Aerodynamic Magnus Effect Curve Force (Spin perpendicular to velocity)
      if (Math.abs(this.ballSpin) > 0.02) {
        const magAx = -this.ballVy * this.ballSpin * 0.72;
        const magAy = this.ballVx * this.ballSpin * 0.72;
        this.ballVx += magAx * dt;
        this.ballVy += magAy * dt;
        this.ballSpin *= Math.pow(0.42, dt);
      }

      // 2) Integrate position & apply height-dependent Air Drag vs. Turf Rolling Resistance
      this.ballWx += this.ballVx * dt;
      this.ballWy += this.ballVy * dt;
      const dragFactor = this.ballWz > 2.5 ? Math.pow(0.68, dt) : Math.pow(0.26, dt);
      this.ballVx *= dragFactor;
      this.ballVy *= dragFactor;
      const ballSpeed = Math.hypot(this.ballVx, this.ballVy);
      this.ballRollAngle += ballSpeed * dt * 0.048;

      // 3) 3D Vertical Physics (Gravity & Multi-Bounce Restitution on Pitch Grass)
      if (this.ballWz > 0 || this.ballVz > 0) {
        this.ballVz -= 680 * dt;
        this.ballWz += this.ballVz * dt;

        if (this.ballWz <= 0) {
          this.ballWz = 0;
          if (Math.abs(this.ballVz) > 36) {
            this.ballVz = -this.ballVz * 0.52; // Turf restitution
            this.ballVx *= 0.87;
            this.ballVy *= 0.87;
            this.ballSpin *= 0.72;
          } else {
            this.ballVz = 0;
          }
        }
      } else {
        this.ballWz = 0;
        this.ballVz = 0;
      }

      // 4) 60FPS Loose Ball Pickup & High-Velocity Shot Body Deflection / Blocking Physics!
      if (this.isMatchRunning && this.ballWz < 38) {
        // A) High-speed shot body deflection off opposing field defenders (realistic shot blocking!)
        if (ballSpeed > 430 && this.lastTouchActor) {
          for (const actor of this.actors) {
            if (actor.isSentOff) continue;
            if (actor === this.lastKickActor && this.lastKickCooldownMs > 0) continue;
            if (actor.team === this.lastTouchActor.team || actor.position === 'GK') continue;
            const d = Phaser.Math.Distance.Between(actor.wx, actor.wy, this.ballWx, this.ballWy);
            if (d <= 15.5 && this.ballWz < 34) {
              const nx = (this.ballWx - actor.wx) / (d || 1);
              const ny = (this.ballWy - actor.wy) / (d || 1);
              this.ballWx = actor.wx + nx * 17;
              this.ballWy = actor.wy + ny * 17;
              this.ballVx = nx * ballSpeed * 0.46 + actor.vx * 0.3;
              this.ballVy = ny * ballSpeed * 0.46 + actor.vy * 0.3;
              this.ballVz = Math.max(this.ballVz, 82);
              this.ballSpin = (nx - ny) * 1.4;
              this.lastKickActor = actor;
              this.lastKickCooldownMs = 220;
              this.lastTouchActor = actor;
              return;
            }
          }
        }

        // B) Priority check for human-controlled players so user never walks over a ball without picking it up
        const humanControllers = [this.controlledActorP1, this.isPvPMode ? this.controlledActorP2 : null].filter(Boolean) as MatchActor[];
        for (const hc of humanControllers) {
          if (hc === this.lastKickActor && this.lastKickCooldownMs > 0) continue;
          const d = Phaser.Math.Distance.Between(hc.wx, hc.wy, this.ballWx, this.ballWy);
          if (d <= 28) {
            this.takePossession(hc);
            return;
          }
        }

        // C) Check all other players on the pitch
        let closestPickup: MatchActor | null = null;
        let closestDist = Infinity;
        for (const actor of this.actors) {
          if (actor.isSentOff) continue;
          if (actor === this.lastKickActor && this.lastKickCooldownMs > 0) continue;
          const d = Phaser.Math.Distance.Between(actor.wx, actor.wy, this.ballWx, this.ballWy);
          const pickupRadius = actor.position === 'GK' ? 28 : (actor.team === 'user' ? 24 : 20);
          if (d <= pickupRadius && d < closestDist) {
            closestDist = d;
            closestPickup = actor;
          }
        }
        if (closestPickup) {
          this.takePossession(closestPickup);
          return;
        }
      }
    }
  }

  /**
   * 3D Goalpost & Crossbar Metallic Ricochet Physics + Accurate Goal & Own Goal (자책골) Detection
   */
  private checkBoundaries() {
    // ── 0. 3D Goalpost & Crossbar Elastic Ricochet Check (Left Goal x=0, Right Goal x=PITCH_WIDTH) ──
    if (!this.ballOwner && this.postHitCooldownMs <= 0) {
      const goalXs = [0, PITCH_WIDTH];
      const postYs = [GOAL_Y_MIN, GOAL_Y_MAX];

      for (const gx of goalXs) {
        if (Math.abs(this.ballWx - gx) <= 9.5) {
          // 1) Check Left & Right Vertical Goalposts (0 <= ballWz <= 55)
          for (const py of postYs) {
            const distPost = Math.hypot(this.ballWx - gx, this.ballWy - py);
            if (distPost <= 8.2 && this.ballWz <= 55) {
              const nx = (this.ballWx - gx) / (distPost || 1);
              const ny = (this.ballWy - py) / (distPost || 1);
              const dot = this.ballVx * nx + this.ballVy * ny;
              this.ballVx = (this.ballVx - 2 * dot * nx) * 0.78;
              this.ballVy = (this.ballVy - 2 * dot * ny) * 0.78;
              if (gx === 0 && this.ballVx < 60) this.ballVx = Math.abs(this.ballVx) + 95;
              if (gx === PITCH_WIDTH && this.ballVx > -60) this.ballVx = -Math.abs(this.ballVx) - 95;
              this.ballWx = gx === 0 ? 9.5 : PITCH_WIDTH - 9.5;
              this.ballVz = Math.max(this.ballVz, 65);
              this.postHitCooldownMs = 320;
              this.cameras.main.shake(110, 0.004);
              this.showSkillBanner('[POST] 골포스트 강타!! (GOALPOST!)');
              return;
            }
          }

          // 2) Check Horizontal Crossbar (GOAL_Y_MIN <= ballWy <= GOAL_Y_MAX, 48 <= ballWz <= 58)
          if (this.ballWy >= GOAL_Y_MIN && this.ballWy <= GOAL_Y_MAX && this.ballWz >= 48 && this.ballWz <= 58) {
            this.ballVx = -this.ballVx * 0.68;
            if (gx === 0 && this.ballVx < 70) this.ballVx = 120;
            if (gx === PITCH_WIDTH && this.ballVx > -70) this.ballVx = -120;
            this.ballWx = gx === 0 ? 9.5 : PITCH_WIDTH - 9.5;
            this.ballVz = Math.abs(this.ballVz) * 0.65 + 105;
            this.ballWz = 58.5;
            this.postHitCooldownMs = 320;
            this.cameras.main.shake(110, 0.004);
            this.showSkillBanner('[POST] 크로스바 강타!! (CROSSBAR!)');
            return;
          }
        }
      }
    }
    // ── Left Goal (User's goal) ──
    if (this.ballWx <= 0) {
      if (this.ballWy >= GOAL_Y_MIN && this.ballWy <= GOAL_Y_MAX) {
        if (this.ballWz < 55) {
          const isOwnGoal = Boolean(this.lastTouchActor && this.lastTouchActor.team === 'user');
          this.handleLeftGoal(isOwnGoal);
          return;
        } else {
          // Ball flew over crossbar
          this.handleOut('left');
          return;
        }
      } else {
        this.handleOut('left');
        return;
      }
    }

    // ── Right Goal (AI/2P's goal) ──
    if (this.ballWx >= PITCH_WIDTH) {
      if (this.ballWy >= GOAL_Y_MIN && this.ballWy <= GOAL_Y_MAX) {
        if (this.ballWz < 55) {
          const isOwnGoal = Boolean(this.lastTouchActor && this.lastTouchActor.team === 'ai');
          this.handleRightGoal(isOwnGoal);
          return;
        } else {
          // Ball flew over crossbar
          this.handleOut('right');
          return;
        }
      } else {
        this.handleOut('right');
        return;
      }
    }

    // Touchline
    if (this.ballWy < 0 || this.ballWy > PITCH_HEIGHT) {
      this.handleThrowIn();
    }
  }

  private handleLeftGoal(isOwnGoal: boolean) {
    this.isMatchRunning = false;
    this.releaseBall();
    // Rest ball safely inside the goal net — prevents flying out of arena!
    this.ballVx = 0; this.ballVy = 0; this.ballVz = 0; this.ballWz = 0;
    this.ballWx = -12; this.ballWy = Phaser.Math.Clamp(this.ballWy, GOAL_Y_MIN + 8, GOAL_Y_MAX - 8);
    this.aiScore++;

    let msg = '';
    const scorerName = this.lastTouchActor ? this.lastTouchActor.name : '상대팀';

    if (isOwnGoal) {
      msg = `[자책골] ${scorerName} 자책골 (Own Goal)!`;
    } else {
      msg = this.isPvPMode ? `2P 득점! (${scorerName})` : `상대 팀 득점 (${scorerName})!`;
    }

    this.emitEvent('score-update', {
      userScore: this.userScore,
      aiScore: this.aiScore,
    });

    this.matchEvents.push({
      type: 'goal',
      minute: Math.floor((this.elapsedRealSeconds / HALF_DURATION_SECONDS) * 45),
      team: 'ai',
      description: isOwnGoal ? `${scorerName} 자책골` : `${scorerName} 득점`,
    });

    // ── Left Goal (User's goal) ──
    this.onGoalEasterEggs('ai', isOwnGoal ? null : this.lastTouchActor);

    if (this.aiScore >= 5) {
      const endMsg = this.isPvPMode ? '5점 선취! 2P 승리!' : '5점 선취! 상대팀 승리!';
      this.setRefereeSignal('whistle', 2400, true);
      this.showRefereeMessage(endMsg, 2400, () => {
        this.handleMatchEnd('5goal_limit');
      });
      return;
    }

    const triggerInvasion =
      !this.isPvPMode &&
      !this.pitchInvaderTriggered &&
      this.aiScore === 3 &&
      Math.random() < PITCH_INVADER_CHANCE;
    if (triggerInvasion) {
      this.pitchInvaderTriggered = true;
    }

    this.setRefereeSignal('point_right', 2200, true);
    this.showRefereeMessage(msg, triggerInvasion ? 1800 : 2200, () => {
      if (triggerInvasion) {
        this.startPitchInvasion('user');
      } else {
        this.startKickoff('user');
      }
    });
  }

  private handleRightGoal(isOwnGoal: boolean) {
    this.isMatchRunning = false;
    this.releaseBall();
    // Rest ball safely inside the goal net — prevents flying out of arena!
    this.ballVx = 0; this.ballVy = 0; this.ballVz = 0; this.ballWz = 0;
    this.ballWx = PITCH_WIDTH + 12; this.ballWy = Phaser.Math.Clamp(this.ballWy, GOAL_Y_MIN + 8, GOAL_Y_MAX - 8);
    this.userScore++;

    let msg = '';
    const scorerName = this.lastTouchActor ? this.lastTouchActor.name : '우리팀';

    if (isOwnGoal) {
      msg = `상대 팀 자책골 (${scorerName})!`;
    } else {
      msg = this.isPvPMode ? `1P 득점! (${scorerName})` : `골! ${scorerName} 득점!`;
    }

    this.emitEvent('score-update', {
      userScore: this.userScore,
      aiScore: this.aiScore,
    });

    this.matchEvents.push({
      type: 'goal',
      minute: Math.floor((this.elapsedRealSeconds / HALF_DURATION_SECONDS) * 45),
      team: 'user',
      description: isOwnGoal ? `상대 팀 자책골 (${scorerName})` : `${scorerName} 득점`,
    });

    // 5-Goal First-to-Win Rule (5점 선취 즉시 승리)
    this.onGoalEasterEggs('user', isOwnGoal ? null : this.lastTouchActor);

    if (this.userScore >= 5) {
      const endMsg = this.isPvPMode ? '5점 선취! 1P 승리!' : '5점 선취! 우리 팀 승리!';
      this.setRefereeSignal('whistle', 2400, true);
      this.showRefereeMessage(endMsg, 2400, () => {
        this.handleMatchEnd('5goal_limit');
      });
      return;
    }

    const triggerInvasion =
      !this.isPvPMode &&
      !this.pitchInvaderTriggered &&
      this.userScore === 3 &&
      Math.random() < PITCH_INVADER_CHANCE;
    if (triggerInvasion) {
      this.pitchInvaderTriggered = true;
    }

    this.setRefereeSignal('point_left', 2400, true);
    this.showRefereeMessage(msg, triggerInvasion ? 1800 : 2400, () => {
      if (triggerInvasion) {
        this.startPitchInvasion('ai');
      } else {
        this.startKickoff('ai');
      }
    });
  }

  private handleOut(side: 'left' | 'right') {
    this.isMatchRunning = false;
    const lastTeam = this.lastTouchActor?.team;
    this.releaseBall();
    this.ballVx = 0;
    this.ballVy = 0;
    this.ballVz = 0;
    this.ballWz = 0;

    let awardedTeam: 'user' | 'ai';
    let label: string;

    if (side === 'left') {
      if (lastTeam === 'user') {
        awardedTeam = 'ai';
        label = '상대 팀 코너킥!';
        this.ballWx = 42;
        this.ballWy = this.ballWy < PITCH_HALF_H ? 42 : PITCH_HEIGHT - 42;
      } else {
        awardedTeam = 'user';
        label = '우리 팀 골킥!';
        this.ballWx = GOAL_AREA_WIDTH + 24;
        this.ballWy = PITCH_HALF_H;
      }
    } else {
      if (lastTeam === 'ai') {
        awardedTeam = 'user';
        label = '우리 팀 코너킥!';
        this.ballWx = PITCH_WIDTH - 42;
        this.ballWy = this.ballWy < PITCH_HALF_H ? 42 : PITCH_HEIGHT - 42;
      } else {
        awardedTeam = 'ai';
        label = '상대 팀 골킥!';
        this.ballWx = PITCH_WIDTH - GOAL_AREA_WIDTH - 24;
        this.ballWy = PITCH_HALF_H;
      }
    }

    let taker: MatchActor | null = null;
    let minD = Infinity;
    for (const a of this.actors) {
      a.vx = 0;
      a.vy = 0;
      const d = Phaser.Math.Distance.Between(a.wx, a.wy, this.ballWx, this.ballWy);
      if (a.team === awardedTeam && a.position !== 'GK' && d < minD) {
        minD = d;
        taker = a;
      } else if (a.team !== awardedTeam) {
        if (label.includes('골킥')) {
          if (awardedTeam === 'user' && a.wx < PENALTY_AREA_WIDTH + 60) {
            a.wx = PENALTY_AREA_WIDTH + 75;
          } else if (awardedTeam === 'ai' && a.wx > PITCH_WIDTH - PENALTY_AREA_WIDTH - 60) {
            a.wx = PITCH_WIDTH - PENALTY_AREA_WIDTH - 75;
          }
        } else if (d < 130) {
          const ang = Phaser.Math.Angle.Between(this.ballWx, this.ballWy, a.wx, a.wy);
          a.wx = Phaser.Math.Clamp(this.ballWx + Math.cos(ang) * 140, 25, PITCH_WIDTH - 25);
          a.wy = Phaser.Math.Clamp(this.ballWy + Math.sin(ang) * 140, 25, PITCH_HEIGHT - 25);
        }
      }
    }

    if (taker) {
      taker.wx = this.ballWx + (awardedTeam === 'user' ? -8 : 8);
      taker.wy = this.ballWy;
      this.takePossession(taker);
    }

    this.setRefereeSignal(awardedTeam === 'user' ? 'point_right' : 'point_left', 1300, true);
    this.showRefereeMessage(`${label}`, 1100, () => {
      if (taker && !this.ballOwner) {
        this.takePossession(taker);
      }
      this.possessionShieldMs = 650;
      this.isMatchRunning = true;
    });
  }

  private handleThrowIn() {
    this.isMatchRunning = false;
    const lastTeam = this.lastTouchActor?.team;
    const throwTeam: 'user' | 'ai' = lastTeam === 'user' ? 'ai' : 'user';
    this.releaseBall();
    this.ballVx = 0;
    this.ballVy = 0;
    this.ballVz = 0;
    this.ballWz = 0;
    this.ballWx = Phaser.Math.Clamp(this.ballWx, 45, PITCH_WIDTH - 45);
    this.ballWy = this.ballWy <= 0 ? 30 : PITCH_HEIGHT - 30;

    let thrower: MatchActor | null = null;
    let minD = Infinity;
    for (const a of this.actors) {
      a.vx = 0;
      a.vy = 0;
      const d = Phaser.Math.Distance.Between(a.wx, a.wy, this.ballWx, this.ballWy);
      if (a.team === throwTeam && a.position !== 'GK' && d < minD) {
        minD = d;
        thrower = a;
      } else if (a.team !== throwTeam && d < 120) {
        const ang = Phaser.Math.Angle.Between(this.ballWx, this.ballWy, a.wx, a.wy);
        a.wx = Phaser.Math.Clamp(this.ballWx + Math.cos(ang) * 130, 25, PITCH_WIDTH - 25);
        a.wy = Phaser.Math.Clamp(this.ballWy + Math.sin(ang) * 130, 40, PITCH_HEIGHT - 40);
      }
    }

    if (thrower) {
      thrower.wx = this.ballWx;
      thrower.wy = this.ballWy;
      this.takePossession(thrower);
    }

    this.setRefereeSignal(throwTeam === 'user' ? 'point_right' : 'point_left', 1200, true);
    const msg = throwTeam === 'user' ? '우리 팀 스로인!' : '상대 팀 스로인!';
    this.showRefereeMessage(msg, 1000, () => {
      if (thrower && !this.ballOwner) {
        this.takePossession(thrower);
      }
      this.possessionShieldMs = 650;
      this.isMatchRunning = true;
    });
  }

  private handleHalftime() {
    this.isMatchRunning = false;
    this.currentHalf = 2;
    this.elapsedRealSeconds = 0;
    this.setRefereeSignal('whistle', 2500, false);
    this.showRefereeMessage('전반전 종료 — 하프타임', 2500, () => {
      this.startKickoff('ai');
    });
  }

  public handleMatchEnd(reason: 'normal' | 'surrender' | '5goal_limit') {
    this.isMatchRunning = false;
    let result: MatchResult = 'draw';
    if (reason === 'surrender') {
      result = 'surrender';
    } else if (this.userScore > this.aiScore) {
      result = 'win';
    } else if (this.userScore < this.aiScore) {
      result = 'loss';
    }

    this.emitEvent('match-end', {
      userScore: this.userScore,
      aiScore: this.aiScore,
      result,
      events: this.matchEvents,
      isPvP: this.isPvPMode,
    });
  }

  private getHudTopSafeCanvasY(): number {
    const barEl = document.querySelector('#game-hud .hud-top-bar') as HTMLElement | null;
    const cssBottom = barEl ? barEl.getBoundingClientRect().bottom : 64;
    const dprY = this.scale.height / Math.max(1, window.innerHeight || 720);
    return Math.max(64 * dprY, (cssBottom + 10) * dprY);
  }

  private syncScreenUiLayout() {
    if (!this.screenUiRoot) return;
    const W = this.scale.width;
    const H = this.scale.height;
    const camZoom = Math.max(0.1, this.cameras?.main?.zoom || 1);
    const uiScale = this.getViewScale();
    const safeTopY = this.getHudTopSafeCanvasY();

    // Cancel camera zoom on screenUiRoot so HUD banners & radar never scale or drift on X-key toggle!
    this.screenUiRoot.setPosition(W * 0.5, H * 0.5).setScale(1 / camZoom);

    if (this.radarGfx) {
      this.radarGfx.setPosition(-W * 0.5, -H * 0.5);
    }
    if (this.refereeMsgContainer) {
      this.refereeMsgContainer
        .setPosition(0, safeTopY + 30 * uiScale - H * 0.5)
        .setScale(uiScale);
    }
    if (this.skillBannerContainer) {
      this.skillBannerContainer.setPosition(0, safeTopY + 84 * uiScale - H * 0.5);
      if (!this.tweens.isTweening(this.skillBannerContainer)) {
        this.skillBannerContainer.setScale(uiScale);
      }
    }
  }

  private getCameraZoomForMode(mode: 0 | 1): number {
    const vs = this.getViewScale();
    const isPortrait = this.scale.width < this.scale.height;
    if (mode === 0) {
      return isPortrait ? Math.max(0.42, 0.62 * vs) : 0.52 * vs;
    }
    return isPortrait ? Math.max(0.86, 1.18 * vs) : 0.98 * vs;
  }

  public toggleCameraViewMode() {
    // Mobile phones and tablets (including Samsung Galaxy Tab) are locked strictly to 3rd-Person Follow View
    if (isMobileOrTabletEnv()) {
      this.cameraViewMode = 1;
      this.cameras.main.setZoom(this.getCameraZoomForMode(1));
      this.syncScreenUiLayout();
      this.showRefereeMessage('[시점] 모바일/태블릿은 3인칭 추적 뷰 고정', 1300);
      this.renderRadar();
      return;
    }

    // Desktop toggles strictly between 0 (하늘 고정 뷰) and 1 (3인칭 추적 뷰)
    this.cameraViewMode = (this.cameraViewMode === 0 ? 1 : 0) as 0 | 1;
    this.cameras.main.setZoom(this.getCameraZoomForMode(this.cameraViewMode));
    this.syncScreenUiLayout();

    if (this.cameraViewMode === 0) {
      this.showRefereeMessage('[시점] 하늘 고정 뷰 (Sky View)', 1300);
    } else {
      this.showRefereeMessage('[시점] 3인칭 추적 뷰 (3rd-Person)', 1300);
    }
    this.renderRadar();
  }

  private updateCamera() {
    if (isMobileOrTabletEnv() && this.cameraViewMode !== 1) {
      this.cameraViewMode = 1;
    }
    this.cameras.main.setZoom(this.getCameraZoomForMode(this.cameraViewMode));
    if (this.cameraViewMode === 0) {
      const targetX = -this.scale.width / 2;
      const targetY = -this.scale.height / 2;
      this.cameras.main.scrollX = Phaser.Math.Linear(this.cameras.main.scrollX, targetX, 0.14);
      this.cameras.main.scrollY = Phaser.Math.Linear(this.cameras.main.scrollY, targetY, 0.14);
    } else {
      const focus =
        this.pitchInvasionPhase !== 'idle' && this.pitchInvader?.container.visible
          ? { wx: this.pitchInvader.wx, wy: this.pitchInvader.wy }
          : (this.controlledActorP1 || { wx: this.ballWx, wy: this.ballWy });
      const iso = worldToIso(focus.wx, focus.wy);
      const targetX = iso.x - this.scale.width / 2;
      const targetY = iso.y - this.scale.height / 2;
      this.cameras.main.scrollX = Phaser.Math.Linear(this.cameras.main.scrollX, targetX, CAMERA_LERP);
      this.cameras.main.scrollY = Phaser.Math.Linear(this.cameras.main.scrollY, targetY, CAMERA_LERP);
    }
    this.syncScreenUiLayout();
  }

  private updateCameraInstant() {
    if (isMobileOrTabletEnv() && this.cameraViewMode !== 1) {
      this.cameraViewMode = 1;
    }
    this.cameras.main.setZoom(this.getCameraZoomForMode(this.cameraViewMode));
    if (this.cameraViewMode === 0) {
      this.cameras.main.scrollX = -this.scale.width / 2;
      this.cameras.main.scrollY = -this.scale.height / 2;
    } else {
      const focus =
        this.pitchInvasionPhase !== 'idle' && this.pitchInvader?.container.visible
          ? { wx: this.pitchInvader.wx, wy: this.pitchInvader.wy }
          : (this.controlledActorP1 || { wx: this.ballWx, wy: this.ballWy });
      const iso = worldToIso(focus.wx, focus.wy);
      this.cameras.main.scrollX = iso.x - this.scale.width / 2;
      this.cameras.main.scrollY = iso.y - this.scale.height / 2;
    }
    this.syncScreenUiLayout();
  }

  /**
   * Renders Detailed Isometric Players (faces + jersey numbers) & Referees (Modes 0 & 1)
   */
  private renderEntities(delta: number) {
    const dt = delta / 1000;

    // Advance animation timers for all players & referees
    for (const actor of this.actors) {
      if (Math.hypot(actor.vx, actor.vy) > 12) {
        actor.animTimer += dt;
      }
    }
    if (this.mainReferee && Math.hypot(this.mainReferee.vx, this.mainReferee.vy) > 10) {
      this.mainReferee.animTimer += dt;
    }
    for (const lm of this.linesmen) {
      if (Math.abs(lm.vx) > 8) lm.animTimer += dt;
    }

    // ── Modes 0 & 1: Crisp Detailed Isometric Rendering ──
    for (const actor of this.actors) {
      if (actor.isSentOff) {
        actor.container.setVisible(false);
        continue;
      }
      const speed = Math.hypot(actor.vx, actor.vy);
      const isMoving = speed > 12;

      // Goalkeepers always face the pitch/play; field players show front face unless sprinting away toward back-top
      const isoViewDot = Math.cos(actor.facingAngle) + Math.sin(actor.facingAngle);
      const isGK = actor.position === 'GK';
      const showFrontFace = isGK ? true : (isoViewDot >= -0.62 || !isMoving);
      const bounceY = isMoving ? -Math.abs(Math.sin(actor.animTimer * 13)) * 2.4 : 0;

      const stateKey = `${Math.round(actor.animTimer * 10)}_${isMoving ? 1 : 0}_${showFrontFace ? 1 : 0}`;
      if ((actor as any)._lastDrawKey !== stateKey) {
        const primaryColor = actor.team === 'user' ? 0x245484 : 0xBA2D2D;
        const accentTrim = actor.team === 'user' ? 0xD4AF37 : 0xEFEFEF;
        const shortsColor = actor.team === 'user' ? 0xF2EFE9 : 0x1E1E22;

        drawDetailedIsoPlayer(actor.bodyGfx, {
          primaryColor,
          accentTrim,
          shortsColor,
          profile: actor.profile,
          animPhase: actor.animTimer,
          isMoving,
          showFrontFace,
        });
        (actor as any)._lastDrawKey = stateKey;
      }

      // Position jersey number prominently on back when turned away, or neat chest number when facing front
      if (showFrontFace) {
        actor.jerseyNumText.setPosition(-2.6, -16.8 + bounceY);
        actor.jerseyNumText.setScale(0.76);
        actor.jerseyNumText.setAlpha(0.92);
      } else {
        actor.jerseyNumText.setPosition(0, -17.6 + bounceY);
        actor.jerseyNumText.setScale(1.05);
        actor.jerseyNumText.setAlpha(1.0);
      }

      // Horizontal screen facing (isoX = cx - cy); Goalkeepers always orient toward pitch center
      const isoDirX = Math.cos(actor.facingAngle) - Math.sin(actor.facingAngle);
      const dir = isGK
        ? (actor.wx < PITCH_HALF_W ? 1 : -1)
        : (isoDirX >= -0.05 ? 1 : -1);
      actor.container.setScale(dir * 1.16, 1.16);
      actor.nameText.setScale(dir, 1);
      actor.tagText.setScale(dir, 1);
      actor.cardBadgeGfx.setPosition(dir * (actor.nameText.width * 0.5 + 7), -42);
      actor.cardBadgeGfx.setScale(dir, 1);
      actor.jerseyNumText.setScale(dir * Math.abs(actor.jerseyNumText.scaleX), Math.abs(actor.jerseyNumText.scaleY));

      const iso = worldToIso(actor.wx, actor.wy);
      actor.container.setPosition(iso.x, iso.y);
      actor.container.setDepth(depthFromWorld(actor.wx, actor.wy));
    }

    // Render Main Referee & 2 Touchline Assistant Referees (cached per animation/signal frame!)
    const allRefs = this.mainReferee ? [this.mainReferee, ...this.linesmen] : this.linesmen;
    for (const ref of allRefs) {
      const refMoving = Math.hypot(ref.vx, ref.vy) > 10;
      const refKey = `${Math.round(ref.animTimer * 10)}_${refMoving ? 1 : 0}_${ref.signalState}_${ref.flagUp ? 1 : 0}`;
      if ((ref as any)._lastRefKey !== refKey) {
        drawDetailedReferee(ref.bodyGfx, ref.animTimer, refMoving, ref.signalState, ref.isLinesman, ref.flagUp);
        (ref as any)._lastRefKey = refKey;
      }
      const refIso = worldToIso(ref.wx, ref.wy);
      ref.container.setPosition(refIso.x, refIso.y);
      ref.container.setDepth(depthFromWorld(ref.wx, ref.wy));
    }

    // Render Entrance Hall Security Guards ("SECURITY")
    for (const guard of this.securityGuards) {
      const guardMoving = Math.hypot(guard.vx, guard.vy) > 10;
      if (guardMoving) guard.animTimer += dt;
      const guardKey = `${Math.round(guard.animTimer * 12)}_${guardMoving ? 1 : 0}_${guard.pose}`;
      if (guard.lastDrawKey !== guardKey) {
        drawSecurityGuard(guard.bodyGfx, guard.animTimer, guardMoving, guard.pose);
        guard.lastDrawKey = guardKey;
      }
      const strideBounce = guardMoving ? -Math.abs(Math.sin(guard.animTimer * 15)) * 2.2 : 0;
      const guardIso = worldToIso(guard.wx, guard.wy);
      guard.container.setPosition(guardIso.x, guardIso.y);
      guard.container.setScale(guard.facingDir * 1.12, 1.12);
      guard.vestText.setPosition(0, -17.0 + strideBounce);
      guard.vestText.setScale(guard.facingDir, 1);
      guard.container.setDepth(depthFromWorld(guard.wx, guard.wy));
    }

    // Render 3-Goal Pitch Invader & Speech Bubble ("이게 게임이야?!!!!")
    if (this.pitchInvader && this.pitchInvader.container.visible) {
      const inv = this.pitchInvader;
      const invMoving = Math.hypot(inv.vx, inv.vy) > 10;
      if (invMoving) inv.animTimer += dt;
      const invKey = `${Math.round(inv.animTimer * 14)}_${invMoving ? 1 : 0}_${inv.isCaught ? 1 : 0}`;
      if (inv.lastDrawKey !== invKey) {
        drawPitchInvader(inv.bodyGfx, inv.animTimer, invMoving, inv.isCaught);
        inv.lastDrawKey = invKey;
      }
      const invBounce = invMoving ? -Math.abs(Math.sin(inv.animTimer * 19)) * 2.8 : 0;
      const invIso = worldToIso(inv.wx, inv.wy);
      inv.container.setPosition(invIso.x, invIso.y);
      inv.container.setScale(inv.facingDir * 1.14, 1.14);
      inv.bubbleContainer.setPosition(0, -54 + invBounce);
      inv.bubbleContainer.setScale(inv.facingDir, 1);
      inv.container.setDepth(depthFromWorld(inv.wx, inv.wy) + 1);
    }

    // 3D Ball Position with elevation & dynamic ground shadow
    const ballIso = worldToIso(this.ballWx, this.ballWy);
    const screenBallY = ballIso.y - this.ballWz * 0.9;
    this.ballGfx.setPosition(ballIso.x, screenBallY);
    this.ballGfx.setRotation(this.ballRollAngle);
    this.ballGfx.setDepth(depthFromWorld(this.ballWx, this.ballWy) + 15);

    this.ballShadow.setPosition(ballIso.x, ballIso.y + 7);
    this.ballShadow.setDepth(depthFromWorld(this.ballWx, this.ballWy) - 1);

    const heightRatio = Math.min(1.0, this.ballWz / 180);
    const shadowScale = Math.max(0.35, 1.0 - heightRatio * 0.65);
    const shadowAlpha = Math.max(0.12, 0.42 * (1.0 - heightRatio * 0.7));
    this.ballShadow.setScale(shadowScale, shadowScale * 0.65);
    this.ballShadow.setAlpha(shadowAlpha);
  }

  /**
   * Crisp HiDPI Radar Minimap Overlay (shows Players, Referee, Ball & 1st-Person FOV Cone!)
   */
  private renderRadar() {
    this.syncScreenUiLayout();
    this.radarGfx.clear();

    const s = this.getViewScale();
    const dprX = this.scale.width / Math.max(1, window.innerWidth || 720);
    const safeTopY = this.getHudTopSafeCanvasY();
    const isPortrait = this.scale.width < this.scale.height;
    const targetW = isPortrait
      ? Math.min(this.scale.width * 0.26, Math.max(124 * s, 96 * dprX))
      : Math.min(162 * s, this.scale.width * 0.28);
    const rw = targetW;
    const rh = rw * (102 / 162);
    const rs = rw / 162;
    const rx = this.scale.width - rw - 14 * rs;
    const ry = Math.max(safeTopY + 6 * dprX, 60 * s);

    // Pitch backdrop (fast beveled rect, zero Earcut)
    this.radarGfx.fillStyle(0xB89B68, 0.88);
    fillFastBevelRect(this.radarGfx, rx - 1.6 * rs, ry - 1.6 * rs, rw + 3.2 * rs, rh + 3.2 * rs, 6 * rs);
    this.radarGfx.fillStyle(0x16181C, 0.88);
    fillFastBevelRect(this.radarGfx, rx, ry, rw, rh, 5 * rs);

    // Halfway line & Center circle
    this.radarGfx.lineStyle(1 * rs, 0xffffff, 0.35);
    this.radarGfx.lineBetween(rx + rw / 2, ry, rx + rw / 2, ry + rh);
    this.radarGfx.strokeCircle(rx + rw / 2, ry + rh / 2, 14 * rs);

    // Goal boxes
    this.radarGfx.strokeRect(rx, ry + rh * 0.28, 22 * rs, rh * 0.44);
    this.radarGfx.strokeRect(rx + rw - 22 * rs, ry + rh * 0.28, 22 * rs, rh * 0.44);

    // Main Referee dot (Neon Yellow)
    if (this.mainReferee) {
      const refX = rx + (this.mainReferee.wx / PITCH_WIDTH) * rw;
      const refY = ry + (this.mainReferee.wy / PITCH_HEIGHT) * rh;
      this.radarGfx.fillStyle(0xE6F542, 0.95);
      fillFastCircle(this.radarGfx, refX, refY, 2.3 * rs, 8);
    }

    // Players dots
    for (const actor of this.actors) {
      if (actor.isSentOff) continue;
      const px = rx + (actor.wx / PITCH_WIDTH) * rw;
      const py = ry + (actor.wy / PITCH_HEIGHT) * rh;

      if (actor.isControlled) {
        this.radarGfx.fillStyle(0xD4AF37, 0.95);
        fillFastCircle(this.radarGfx, px, py, 5.0 * rs, 8);
      }

      this.radarGfx.fillStyle(actor.team === 'user' ? 0x4A90E2 : 0xE74C3C, 1);
      fillFastCircle(this.radarGfx, px, py, 2.8 * rs, 8);
    }

    // Ball dot
    const bx = rx + (this.ballWx / PITCH_WIDTH) * rw;
    const by = ry + (this.ballWy / PITCH_HEIGHT) * rh;
    this.radarGfx.fillStyle(0xffffff, 1);
    fillFastCircle(this.radarGfx, bx, by, 3.2 * rs, 8);
  }

  // ================================================================
  // EASTER EGG #2 — Golden Ball, Flame Shot, Night Spectacle & Crowd Wave
  // ================================================================

  private onGoalEasterEggs(scoringTeam: 'user' | 'ai', scorer: MatchActor | null) {
    if (scoringTeam === 'user') {
      this.userGoalStreak++;
      this.aiGoalStreak = 0;
    } else {
      this.aiGoalStreak++;
      this.userGoalStreak = 0;
    }

    // Track per-player goals for Hat-Trick detection
    let playerGoals = 0;
    if (scorer && scorer.team === scoringTeam) {
      playerGoals = (this.scorerGoalCounts.get(scorer.id) || 0) + 1;
      this.scorerGoalCounts.set(scorer.id, playerGoals);
    }

    // Night Stadium Fireworks on every goal!
    if (this.isNightStadium) {
      this.launchFireworksBurst(3);
    }

    const isPerfectShutout =
      (this.userScore >= 5 && this.aiScore === 0) || (this.aiScore >= 5 && this.userScore === 0);
    const isHatTrick = playerGoals === 3;
    const isTripleStreak = this.userGoalStreak === 3 || this.aiGoalStreak === 3;

    if (isPerfectShutout) {
      this.triggerCrowdWave();
      this.launchFireworksBurst(5);
      const unlockedSecret = this.userScore >= 5 && this.aiScore === 0
        ? gameStore.getState().unlockSecretLegend()
        : false;
      this.setJumbotronSpecialText(
        unlockedSecret ? 'SECRET LEGEND UNLOCKED' : 'PERFECT 5-0 SHUTOUT',
        unlockedSecret ? 'DIEGO MARADONA' : 'CROWD WAVE CELEBRATION',
        5000
      );
      this.showSkillBanner(
        unlockedSecret
          ? '[SECRET] 5:0 무실점 완승! 시크릿 레전드 [디에고 마라도나]가 해금되었습니다!'
          : '[SPECIAL] 5:0 완벽한 무실점 완승! 관중석 파도타기 세리머니!'
      );
      return;
    }

    if (isHatTrick && scorer) {
      this.activateGoldenBallMode();
      this.triggerCrowdWave();
      this.launchFireworksBurst(4);
      this.setJumbotronSpecialText(`HAT-TRICK : ${scorer.name}`, 'GOLDEN BALL UNLOCKED', 4600);
      this.showSkillBanner(`[HAT-TRICK] ${scorer.name} 해트트릭 달성! 관중석 파도타기 & 황금 축구공 발동!`);
      return;
    }

    if (isTripleStreak) {
      this.activateGoldenBallMode();
      this.triggerCrowdWave();
      this.setJumbotronSpecialText('3 GOALS IN A ROW', 'GOLDEN BALL & FLAME SHOT', 4200);
      this.showSkillBanner('[STREAK] 3연속 득점 폭발! 황금 축구공 & 불꽃 슛 모드 발동!');
    }
  }

  private activateGoldenBallMode() {
    if (!this.isGoldenBallMode) {
      this.isGoldenBallMode = true;
      this.draw3DSoccerBall(this.ballGfx, true);
    }
  }

  private triggerCrowdWave() {
    this.crowdWaveTimerMs = this.crowdWaveDurationMs;
  }

  private setJumbotronSpecialText(title: string, sub: string, durationMs: number) {
    this.jumbotronOverrideMs = durationMs;
    if (this.jumbotronTitleText) {
      this.jumbotronTitleText.setText(title);
      this.jumbotronTitleText.setColor('#FFD86B');
      this.tweens.killTweensOf(this.jumbotronTitleText);
      this.tweens.add({
        targets: this.jumbotronTitleText,
        scale: { from: 1.0, to: 1.18 },
        duration: 280,
        yoyo: true,
        repeat: 2,
      });
    }
    if (this.jumbotronTimerText) {
      this.jumbotronTimerText.setText(sub);
      this.jumbotronTimerText.setColor('#FFF0B8');
    }
  }

  private launchFireworksBurst(count: number) {
    const palette = [0xFFD54F, 0xFF7B54, 0x5EEAD4, 0x93C5FD, 0xF9A8D4, 0xFFF7D6];
    const anchors = [
      worldToIso(PITCH_HALF_W - 260, -250),
      worldToIso(PITCH_HALF_W, -270),
      worldToIso(PITCH_HALF_W + 260, -250),
      worldToIso(PITCH_WIDTH + 210, PITCH_HALF_H - 120),
      worldToIso(-210, PITCH_HALF_H - 120),
    ];

    for (let b = 0; b < count; b++) {
      const origin = anchors[b % anchors.length];
      const cx = origin.x + (Math.random() - 0.5) * 140;
      const cy = origin.y - 35 - Math.random() * 75;
      const color = palette[Math.floor(Math.random() * palette.length)];
      const sparks = 18;
      for (let i = 0; i < sparks; i++) {
        const ang = (Math.PI * 2 * i) / sparks + (Math.random() - 0.5) * 0.18;
        const spd = 75 + Math.random() * 115;
        this.fireworks.push({
          x: cx,
          y: cy,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 20,
          color,
          life: 1050 + Math.random() * 350,
          maxLife: 1400,
        });
      }
    }
  }

  private updatePerimeterLedBoards(delta: number) {
    if (!this.perimeterLedGfx) return;
    this.perimeterLedAccumMs += delta;
    if (delta > 0 && this.perimeterLedAccumMs < 48) return;
    this.perimeterLedAccumMs = 0;
    this.perimeterLedPhase = (this.perimeterLedPhase + Math.max(0.02, (delta / 1000) * 1.15)) % 1;

    const gfx = this.perimeterLedGfx;
    gfx.clear();

    const pad = 50;
    const ledW = 14;
    const tunnelMinX = PITCH_HALF_W - 60;
    const tunnelMaxX = PITCH_HALF_W + 60;
    const segSpan = 110;
    const segW = 68;
    const offset = this.perimeterLedPhase * segSpan;
    const colors = [0x00D4FF, 0x2563EB, 0xD946EF, 0xE0F2FE];

    const drawRibbonStrip = (x1: number, y1: number, x2: number, y2: number, color: number, alpha: number) => {
      const a = worldToIso(x1, y1);
      const b = worldToIso(x2, y1);
      const c = worldToIso(x2, y2);
      const d = worldToIso(x1, y2);
      gfx.fillStyle(color, alpha);
      gfx.fillTriangle(a.x, a.y, b.x, b.y, c.x, c.y);
      gfx.fillTriangle(a.x, a.y, c.x, c.y, d.x, d.y);
    };

    // Animated flowing electric LED bars along North and South touchlines
    for (let i = -1; i <= Math.ceil(PITCH_WIDTH / segSpan) + 1; i++) {
      const startX = i * segSpan + offset;
      const endX = startX + segW;
      const col = colors[((i % colors.length) + colors.length) % colors.length];

      // North touchline (split around Players' Entrance Hall)
      if (endX > 6 && startX < tunnelMinX - 4) {
        const sx = Math.max(6, startX);
        const ex = Math.min(tunnelMinX - 4, endX);
        if (ex - sx > 8) {
          drawRibbonStrip(sx, -pad - ledW + 3, ex, -pad - 3, col, 0.85);
          drawRibbonStrip(sx + 2, -pad - ledW + 4.5, sx + Math.min(22, ex - sx - 2), -pad - ledW + 6.8, 0xFFFFFF, 0.72);
        }
      }
      if (endX > tunnelMaxX + 4 && startX < PITCH_WIDTH - 6) {
        const sx = Math.max(tunnelMaxX + 4, startX);
        const ex = Math.min(PITCH_WIDTH - 6, endX);
        if (ex - sx > 8) {
          drawRibbonStrip(sx, -pad - ledW + 3, ex, -pad - 3, col, 0.85);
          drawRibbonStrip(sx + 2, -pad - ledW + 4.5, sx + Math.min(22, ex - sx - 2), -pad - ledW + 6.8, 0xFFFFFF, 0.72);
        }
      }

      // South touchline counter-scroll glow
      const sStart = PITCH_WIDTH - endX;
      const sEnd = PITCH_WIDTH - startX;
      if (sEnd > 6 && sStart < PITCH_WIDTH - 6) {
        const sx = Math.max(6, sStart);
        const ex = Math.min(PITCH_WIDTH - 6, sEnd);
        if (ex - sx > 8) {
          const sCol = colors[(((i + 2) % colors.length) + colors.length) % colors.length];
          drawRibbonStrip(sx, PITCH_HEIGHT + pad + 3, ex, PITCH_HEIGHT + pad + ledW - 3, sCol, 0.85);
          drawRibbonStrip(sx + 2, PITCH_HEIGHT + pad + 4.5, sx + Math.min(22, ex - sx - 2), PITCH_HEIGHT + pad + 6.8, 0xFFFFFF, 0.72);
        }
      }
    }
  }

  private updateEasterEggEffects(delta: number) {
    const dt = delta / 1000;
    this.updatePerimeterLedBoards(delta);

    // 1. Jumbotron Special Marquee Timer Restore & Ordered Image Slideshow
    if (this.jumbotronSlideTextures.length > 1 && this.jumbotronImageSprite) {
      this.jumbotronSlideElapsedMs += delta;
      if (this.jumbotronSlideElapsedMs >= this.JUMBOTRON_SLIDE_INTERVAL_MS) {
        this.jumbotronSlideElapsedMs = 0;
        this.jumbotronSlideIndex = (this.jumbotronSlideIndex + 1) % this.jumbotronSlideTextures.length;
        const nextKey = this.jumbotronSlideTextures[this.jumbotronSlideIndex];
        if (nextKey && this.textures.exists(nextKey)) {
          this.jumbotronImageSprite.setTexture(nextKey);
          this.jumbotronImageSprite.setAlpha(0.28);
          this.tweens.add({
            targets: this.jumbotronImageSprite,
            alpha: 1,
            duration: 240,
            ease: 'Sine.easeOut',
          });
        }
      }
    }

    if (this.jumbotronOverrideMs > 0) {
      this.jumbotronOverrideMs -= delta;
      if (this.jumbotronOverrideMs <= 0) {
        this.jumbotronOverrideMs = 0;
        if (this.jumbotronTitleText) {
          this.jumbotronTitleText.setText(this.customJumbotronText || APP_META.arenaName.toUpperCase());
          this.jumbotronTitleText.setColor('#7CE8FF');
          this.jumbotronTitleText.setScale(1);
        }
        if (this.jumbotronTimerText) {
          this.jumbotronTimerText.setColor('#5EEAD4');
        }
      }
    }

    // 2. Flame Shot & Golden Ball Comet Trail
    this.ballTrailGfx.clear();
    if (this.ballFlameActiveMs > 0) {
      this.ballFlameActiveMs = Math.max(0, this.ballFlameActiveMs - delta);
    }
    const ballSpeed = Math.hypot(this.ballVx, this.ballVy);
    const shouldEmitTrail =
      !this.ballOwner &&
      ballSpeed > 260 &&
      (this.ballFlameActiveMs > 0 || (this.isGoldenBallMode && ballSpeed > 340));

    if (shouldEmitTrail) {
      const bIso = worldToIso(this.ballWx, this.ballWy);
      this.ballTrailPoints.push({
        x: bIso.x,
        y: bIso.y - this.ballWz * 0.9,
        life: 320,
      });
      if (this.ballTrailPoints.length > 16) {
        this.ballTrailPoints.shift();
      }
    }

    for (let i = this.ballTrailPoints.length - 1; i >= 0; i--) {
      const pt = this.ballTrailPoints[i];
      pt.life -= delta;
      if (pt.life <= 0) {
        this.ballTrailPoints.splice(i, 1);
        continue;
      }
      const ratio = pt.life / 320;
      const r = 2.2 + ratio * 6.8;
      // Outer flame orange-red glow
      this.ballTrailGfx.fillStyle(this.ballFlameActiveMs > 0 ? 0xFF5A1F : 0xD4AF37, ratio * 0.42);
      fillFastCircle(this.ballTrailGfx, pt.x, pt.y, r * 1.35, 8);
      // Inner molten gold core
      this.ballTrailGfx.fillStyle(this.ballFlameActiveMs > 0 ? 0xFFD95A : 0xFFF3B0, ratio * 0.78);
      fillFastCircle(this.ballTrailGfx, pt.x, pt.y, r * 0.72, 8);
    }

    // 3. Crowd Wave (관중석 파도타기) around all 4 stadium stands
    this.crowdWaveGfx.clear();
    if (this.crowdWaveTimerMs > 0) {
      this.crowdWaveTimerMs = Math.max(0, this.crowdWaveTimerMs - delta);
      const progress = 1 - this.crowdWaveTimerMs / this.crowdWaveDurationMs;
      // 2 full laps around the stadium perimeter
      const lapPhase = (progress * 2) % 1;
      const totalSegments = 48;

      for (let i = 0; i < totalSegments; i++) {
        const segT = i / totalSegments;
        let d = Math.abs(segT - lapPhase);
        if (d > 0.5) d = 1 - d;
        if (d > 0.14) continue;

        const intensity = 1 - d / 0.14;
        const lift = Math.sin(intensity * Math.PI) * 16;

        // Perimeter coordinates along North -> East -> South -> West stands
        let wx = 0;
        let wy = 0;
        if (segT < 0.25) {
          const u = segT / 0.25;
          wx = u * PITCH_WIDTH;
          wy = -115;
        } else if (segT < 0.5) {
          const u = (segT - 0.25) / 0.25;
          wx = PITCH_WIDTH + 115;
          wy = u * PITCH_HEIGHT;
        } else if (segT < 0.75) {
          const u = (segT - 0.5) / 0.25;
          wx = (1 - u) * PITCH_WIDTH;
          wy = PITCH_HEIGHT + 115;
        } else {
          const u = (segT - 0.75) / 0.25;
          wx = -115;
          wy = (1 - u) * PITCH_HEIGHT;
        }

        const iso = worldToIso(wx, wy);
        this.crowdWaveGfx.fillStyle(0xFFD966, intensity * 0.55);
        fillFastCircle(this.crowdWaveGfx, iso.x, iso.y - lift, 7 + intensity * 6, 8);
        this.crowdWaveGfx.fillStyle(0xFFFDF2, intensity * 0.85);
        fillFastCircle(this.crowdWaveGfx, iso.x, iso.y - lift - 3, 3.2 + intensity * 2.5, 8);
      }
    }

    // 4. Night Stadium Spectacle: Shooting Stars + Golden VIP Team Bus + Fireworks
    this.nightFxGfx.clear();

    if (this.isNightStadium) {
      // 4-1. Periodic Shooting Stars across the night sky backdrop
      this.shootingStarCooldownMs -= delta;
      if (this.shootingStarCooldownMs <= 0) {
        this.shootingStarCooldownMs = 4500 + Math.random() * 4500;
        const startX = -780 + Math.random() * 1100;
        const startY = -520 + Math.random() * 220;
        this.shootingStars.push({
          x: startX,
          y: startY,
          vx: 420 + Math.random() * 180,
          vy: 150 + Math.random() * 90,
          life: 680,
          maxLife: 680,
        });
      }

      for (let i = this.shootingStars.length - 1; i >= 0; i--) {
        const s = this.shootingStars[i];
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.life -= delta;
        if (s.life <= 0) {
          this.shootingStars.splice(i, 1);
          continue;
        }
        const a = Math.min(1, s.life / s.maxLife);
        this.nightFxGfx.lineStyle(2.2, 0xFFF3C4, a * 0.85);
        this.nightFxGfx.lineBetween(s.x, s.y, s.x - s.vx * 0.085, s.y - s.vy * 0.085);
        this.nightFxGfx.fillStyle(0xFFFFFF, a);
        fillFastCircle(this.nightFxGfx, s.x, s.y, 2.4, 8);
      }
    }

    // 4-2. Stadium Fireworks particles (Night goals & 5:0 Shutouts)
    for (let i = this.fireworks.length - 1; i >= 0; i--) {
      const f = this.fireworks[i];
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.vy += 110 * dt; // gentle gravity arc
      f.vx *= 0.985;
      f.life -= delta;
      if (f.life <= 0) {
        this.fireworks.splice(i, 1);
        continue;
      }
      const a = Math.max(0, Math.min(1, f.life / f.maxLife));
      this.nightFxGfx.fillStyle(f.color, a);
      fillFastCircle(this.nightFxGfx, f.x, f.y, 1.6 + a * 2.4, 8);
    }
  }

  /**
   * Populates cars and team buses strictly inside the 4 asphalt avenue lanes
   * surrounding the stadium block (active across 낮 / 정오 / 밤).
   */
  private initRoadTraffic() {
    const { nRoadY, sRoadY, wRoadX, eRoadX } = STADIUM_ROADS;
    this.roadVehicles = [
      // North Ave — Eastbound asphalt lane (wy = nRoadY + 112 = -498, dir = +1)
      {
        wx: -120,
        wy: nRoadY + 112,
        length: 124,
        width: 34,
        heading: 'x',
        dirSign: 1,
        speed: 82,
        color: this.isNightStadium ? 0xD4AF37 : 0x1E3A5F,
        isBus: true,
        isGoldenVip: this.isNightStadium,
      },
      { wx: 620, wy: nRoadY + 112, length: 56, width: 26, heading: 'x', dirSign: 1, speed: 82, color: 0xD8DCE2, isBus: false, isGoldenVip: false },
      { wx: 1480, wy: nRoadY + 112, length: 56, width: 26, heading: 'x', dirSign: 1, speed: 82, color: 0xC94038, isBus: false, isGoldenVip: false },

      // North Ave — Westbound asphalt lane (wy = nRoadY + 38 = -572, dir = -1)
      { wx: 180, wy: nRoadY + 38, length: 56, width: 26, heading: 'x', dirSign: -1, speed: 98, color: 0x2E5B8E, isBus: false, isGoldenVip: false },
      { wx: 960, wy: nRoadY + 38, length: 56, width: 26, heading: 'x', dirSign: -1, speed: 98, color: 0x525864, isBus: false, isGoldenVip: false },
      { wx: 1820, wy: nRoadY + 38, length: 56, width: 26, heading: 'x', dirSign: -1, speed: 98, color: 0xE2C15A, isBus: false, isGoldenVip: false },

      // South Ave — Eastbound asphalt lane (wy = sRoadY + 38 = 1498, dir = +1)
      { wx: 140, wy: sRoadY + 38, length: 118, width: 34, heading: 'x', dirSign: 1, speed: 80, color: 0x7A2424, isBus: true, isGoldenVip: false },
      { wx: 860, wy: sRoadY + 38, length: 56, width: 26, heading: 'x', dirSign: 1, speed: 80, color: 0xE2C15A, isBus: false, isGoldenVip: false },
      { wx: 1740, wy: sRoadY + 38, length: 56, width: 26, heading: 'x', dirSign: 1, speed: 80, color: 0xC94038, isBus: false, isGoldenVip: false },

      // South Ave — Westbound asphalt lane (wy = sRoadY + 112 = 1572, dir = -1)
      { wx: -180, wy: sRoadY + 112, length: 56, width: 26, heading: 'x', dirSign: -1, speed: 104, color: 0x3C7A57, isBus: false, isGoldenVip: false },
      { wx: 560, wy: sRoadY + 112, length: 56, width: 26, heading: 'x', dirSign: -1, speed: 104, color: 0xD8DCE2, isBus: false, isGoldenVip: false },
      { wx: 1420, wy: sRoadY + 112, length: 56, width: 26, heading: 'x', dirSign: -1, speed: 104, color: 0x2E5B8E, isBus: false, isGoldenVip: false },

      // West Ave — Southbound asphalt lane (wx = wRoadX + 38 = -572, dir = +1)
      { wx: wRoadX + 38, wy: -260, length: 56, width: 26, heading: 'y', dirSign: 1, speed: 94, color: 0xD8DCE2, isBus: false, isGoldenVip: false },
      { wx: wRoadX + 38, wy: 680, length: 56, width: 26, heading: 'y', dirSign: 1, speed: 94, color: 0x525864, isBus: false, isGoldenVip: false },

      // West Ave — Northbound asphalt lane (wx = wRoadX + 112 = -498, dir = -1)
      { wx: wRoadX + 112, wy: 180, length: 56, width: 26, heading: 'y', dirSign: -1, speed: 92, color: 0x2E5B8E, isBus: false, isGoldenVip: false },
      { wx: wRoadX + 112, wy: 1120, length: 56, width: 26, heading: 'y', dirSign: -1, speed: 92, color: 0xC94038, isBus: false, isGoldenVip: false },

      // East Ave — Southbound asphalt lane (wx = eRoadX + 38 = 2098, dir = +1)
      { wx: eRoadX + 38, wy: -160, length: 56, width: 26, heading: 'y', dirSign: 1, speed: 96, color: 0x3C7A57, isBus: false, isGoldenVip: false },
      { wx: eRoadX + 38, wy: 780, length: 56, width: 26, heading: 'y', dirSign: 1, speed: 96, color: 0xD8DCE2, isBus: false, isGoldenVip: false },

      // East Ave — Northbound asphalt lane (wx = eRoadX + 112 = 2172, dir = -1)
      { wx: eRoadX + 112, wy: 220, length: 56, width: 26, heading: 'y', dirSign: -1, speed: 90, color: 0xE2C15A, isBus: false, isGoldenVip: false },
      { wx: eRoadX + 112, wy: 1180, length: 56, width: 26, heading: 'y', dirSign: -1, speed: 90, color: 0x2E5B8E, isBus: false, isGoldenVip: false },
    ];
  }

  /**
   * Populates 38 animated walking fans along sidewalks, stadium concourse plazas,
   * the Fan Park walkways, and the 4 main gate crosswalks.
   */
  private initExteriorPedestrians() {
    const shirts = [0x245484, 0x2E6BE6, 0xC9302C, 0xF4F4F6, 0xD4AF37, 0x2ECC71, 0x2C3E50, 0xE67E22];
    const pants = [0x1C2029, 0x242A36, 0x333B4A, 0x161920];
    const skins = [0xF6D7B2, 0xEAC096, 0xD29B6E, 0x8D5A36];
    const hairs = [0x181310, 0x2F2015, 0x5A3E28, 0xC89D46, 0x1E3A5F];

    const routes: { x0: number; y0: number; x1: number; y1: number; progress: number; forward: boolean; speed: number }[] = [
      // South Main Gate Promenade & Crosswalk (centered at PITCH_HALF_W = 800, strictly wy >= 1285!)
      { x0: 752, y0: 1285, x1: 752, y1: 1645, progress: 0.14, forward: true, speed: 34 },
      { x0: 782, y0: 1285, x1: 782, y1: 1645, progress: 0.36, forward: false, speed: 31 },
      { x0: 816, y0: 1285, x1: 816, y1: 1645, progress: 0.58, forward: true, speed: 36 },
      { x0: 846, y0: 1285, x1: 846, y1: 1645, progress: 0.78, forward: false, speed: 29 },
      { x0: 768, y0: 1445, x1: 832, y1: 1645, progress: 0.25, forward: true, speed: 33 },
      { x0: 740, y0: 1292, x1: 860, y1: 1442, progress: 0.62, forward: false, speed: 35 },

      // South Concourse Plaza & Inner Sidewalk (strictly wy = 1316..1446, clear of dome y<=1248, kiosks & trees)
      { x0: -280, y0: 1358, x1: 1880, y1: 1358, progress: 0.22, forward: true, speed: 32 },
      { x0: -280, y0: 1372, x1: 1880, y1: 1372, progress: 0.24, forward: true, speed: 32 }, // Walking pair
      { x0: -240, y0: 1316, x1: 610, y1: 1316, progress: 0.45, forward: true, speed: 30 },
      { x0: 990, y0: 1316, x1: 1840, y1: 1316, progress: 0.35, forward: false, speed: 35 },
      { x0: -380, y0: 1404, x1: 1980, y1: 1404, progress: 0.68, forward: false, speed: 38 },
      { x0: -380, y0: 1404, x1: 1980, y1: 1404, progress: 0.16, forward: true, speed: 33 },
      { x0: -380, y0: 1446, x1: 1980, y1: 1446, progress: 0.42, forward: true, speed: 40 },
      { x0: -380, y0: 1446, x1: 1980, y1: 1446, progress: 0.84, forward: false, speed: 37 },

      // North Main Gate Crosswalk, Concourse Plaza & Inner Sidewalk (centered at 800, strictly wy <= -300!)
      { x0: 762, y0: -648, x1: 762, y1: -300, progress: 0.28, forward: true, speed: 34 },
      { x0: 800, y0: -648, x1: 800, y1: -300, progress: 0.72, forward: false, speed: 32 },
      { x0: 838, y0: -648, x1: 838, y1: -300, progress: 0.51, forward: true, speed: 37 },
      { x0: -280, y0: -345, x1: 1880, y1: -345, progress: 0.31, forward: true, speed: 34 },
      { x0: -280, y0: -360, x1: 1880, y1: -360, progress: 0.33, forward: true, speed: 34 }, // Walking pair
      { x0: -380, y0: -402, x1: 1980, y1: -402, progress: 0.64, forward: true, speed: 31 },
      { x0: -380, y0: -448, x1: 1980, y1: -448, progress: 0.16, forward: false, speed: 39 },
      { x0: -380, y0: -448, x1: 1980, y1: -448, progress: 0.88, forward: false, speed: 35 },

      // West Gate Crosswalk, Concourse Plaza & Inner Sidewalk (centered at PITCH_HALF_H = 500, strictly wx <= -300!)
      { x0: -648, y0: 472, x1: -300, y1: 472, progress: 0.35, forward: true, speed: 33 },
      { x0: -648, y0: 528, x1: -300, y1: 528, progress: 0.75, forward: false, speed: 36 },
      { x0: -345, y0: -260, x1: -345, y1: 1260, progress: 0.25, forward: true, speed: 31 },
      { x0: -360, y0: -260, x1: -360, y1: 1260, progress: 0.72, forward: false, speed: 35 },
      { x0: -402, y0: -360, x1: -402, y1: 1360, progress: 0.85, forward: false, speed: 30 },
      { x0: -448, y0: -360, x1: -448, y1: 1360, progress: 0.42, forward: true, speed: 38 },

      // East Gate Crosswalk, Concourse Plaza & Fan Park Fountain Walkways (strictly wx >= 1885, clear of dome x<=1848 & kiosk!)
      { x0: 1885, y0: 474, x1: 2465, y1: 474, progress: 0.22, forward: true, speed: 36 },
      { x0: 1885, y0: 526, x1: 2465, y1: 526, progress: 0.70, forward: false, speed: 34 },
      { x0: 1955, y0: -260, x1: 1955, y1: 1260, progress: 0.38, forward: true, speed: 32 },
      { x0: 2002, y0: -340, x1: 2002, y1: 1340, progress: 0.18, forward: true, speed: 35 },
      { x0: 2048, y0: -340, x1: 2048, y1: 1340, progress: 0.62, forward: false, speed: 39 },
      { x0: 2590, y0: 255, x1: 2590, y1: 405, progress: 0.40, forward: true, speed: 28 },
      { x0: 2590, y0: 595, x1: 2590, y1: 745, progress: 0.55, forward: false, speed: 28 },
      { x0: 2705, y0: 500, x1: 2855, y1: 500, progress: 0.50, forward: false, speed: 27 },

      // Outer City Sidewalks flanking North & South Ring Avenues
      { x0: -380, y0: 1636, x1: 1980, y1: 1636, progress: 0.20, forward: true, speed: 35 },
      { x0: -380, y0: 1636, x1: 1980, y1: 1636, progress: 0.66, forward: false, speed: 31 },
      { x0: -380, y0: -636, x1: 1980, y1: -636, progress: 0.38, forward: false, speed: 36 },
      { x0: -380, y0: -636, x1: 1980, y1: -636, progress: 0.79, forward: true, speed: 33 },
    ];

    this.exteriorPedestrians = routes.map((r, i) => ({
      wx: Phaser.Math.Linear(r.x0, r.x1, r.progress),
      wy: Phaser.Math.Linear(r.y0, r.y1, r.progress),
      startWx: r.x0,
      startWy: r.y0,
      endWx: r.x1,
      endWy: r.y1,
      progress: r.progress,
      forward: r.forward,
      speed: r.speed,
      walkPhase: i * 1.37,
      shirtColor: shirts[i % shirts.length],
      pantsColor: pants[(i * 3) % pants.length],
      skinColor: skins[(i * 5) % skins.length],
      hairColor: hairs[(i * 7) % hairs.length],
      hasScarf: i % 3 === 0,
    }));
  }

  /**
   * Advances and depth-sorts live 3D vehicles (strictly inside asphalt lanes) and walking
   * exterior spectators across sidewalks, plazas & crosswalks.
   */
  private updateRoadTraffic(delta: number) {
    if (!this.roadTrafficGfx) return;
    const dt = delta / 1000;
    const { horizMinX, horizMaxX, vertMinY, vertMaxY } = STADIUM_ROADS;

    if (dt > 0) {
      for (const v of this.roadVehicles) {
        if (v.heading === 'x') {
          v.wx += v.dirSign * v.speed * dt;
          if (v.dirSign > 0 && v.wx > horizMaxX) v.wx = horizMinX;
          else if (v.dirSign < 0 && v.wx < horizMinX) v.wx = horizMaxX;
        } else {
          v.wy += v.dirSign * v.speed * dt;
          if (v.dirSign > 0 && v.wy > vertMaxY) v.wy = vertMinY;
          else if (v.dirSign < 0 && v.wy < vertMinY) v.wy = vertMaxY;
        }
      }

      for (const ped of this.exteriorPedestrians) {
        const dx = ped.endWx - ped.startWx;
        const dy = ped.endWy - ped.startWy;
        const segLen = Math.hypot(dx, dy) || 1;
        const step = (ped.speed * dt) / segLen;
        ped.progress += ped.forward ? step : -step;
        if (ped.progress >= 1) {
          ped.progress = 1;
          ped.forward = false;
        } else if (ped.progress <= 0) {
          ped.progress = 0;
          ped.forward = true;
        }
        ped.wx = ped.startWx + dx * ped.progress;
        ped.wy = ped.startWy + dy * ped.progress;
        ped.walkPhase += dt * (ped.speed * 0.24);
      }
    }

    const drawList: { sortKey: number; draw: () => void }[] = [];

    for (const v of this.roadVehicles) {
      drawList.push({
        sortKey: v.wx + v.wy,
        draw: () =>
          drawIsoVehicle(
            this.roadTrafficGfx,
            v.wx,
            v.wy,
            v.length,
            v.width,
            v.heading,
            v.dirSign,
            v.color,
            v.isBus,
            { isNight: this.isNightStadium, isGolden: v.isGoldenVip }
          ),
      });
    }

    for (const ped of this.exteriorPedestrians) {
      const segDx = ped.endWx - ped.startWx;
      const segDy = ped.endWy - ped.startWy;
      const segLen = Math.hypot(segDx, segDy) || 1;
      const sign = ped.forward ? 1 : -1;
      const dirX = (segDx / segLen) * sign;
      const dirY = (segDy / segLen) * sign;
      drawList.push({
        sortKey: ped.wx + ped.wy,
        draw: () =>
          drawIsoWalkingPedestrian(
            this.roadTrafficGfx,
            ped.wx,
            ped.wy,
            ped.walkPhase,
            dirX,
            dirY,
            ped.shirtColor,
            ped.pantsColor,
            ped.skinColor,
            ped.hairColor,
            ped.hasScarf,
            this.isNightStadium
          ),
      });
    }

    drawList.sort((a, b) => a.sortKey - b.sortKey);
    this.roadTrafficGfx.clear();
    for (const item of drawList) {
      item.draw();
    }
  }

  public setPaused(paused: boolean) {
    this.isPaused = paused;
  }

  private emitEvent(eventName: string, data: any) {
    window.dispatchEvent(new CustomEvent(`game:${eventName}`, { detail: data }));
  }
}
