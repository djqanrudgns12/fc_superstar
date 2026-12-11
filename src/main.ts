import Phaser from 'phaser';
import './presentation/styles/global.css';

import { APP_META } from './shared/config/appMeta';
import { gameStore } from './infrastructure/stores/gameStore';
import { readSyncParamsFromUrl, syncJumbotronFromRemote } from './infrastructure/storage/jumbotronSync';
import { showToast } from './presentation/ui/components';
import { Router } from './presentation/ui/Router';
import { renderHomeScreen } from './presentation/ui/screens/HomeScreen';
import { renderShopScreen } from './presentation/ui/screens/ShopScreen';
import { renderSquadScreen } from './presentation/ui/screens/SquadScreen';
import { renderFormationScreen } from './presentation/ui/screens/FormationScreen';
import { renderTrainingScreen } from './presentation/ui/screens/TrainingScreen';
import { renderMatchResultScreen } from './presentation/ui/screens/MatchResultScreen';
import { renderAcquisitionScreen } from './presentation/ui/screens/AcquisitionScreen';
import { InGameHUD } from './presentation/ui/HUD';
import { TouchControls, isTouchDevice } from './presentation/ui/TouchControls';

import { BootScene } from './presentation/scenes/BootScene';
import { MatchScene } from './presentation/scenes/MatchScene';
import { TrainingScene } from './presentation/scenes/TrainingScene';

// 0. Apply Global App Metadata (FC Superstar v1.0.0)
document.title = APP_META.name;
document.documentElement.dataset.appName = APP_META.name;
document.documentElement.dataset.appVersion = APP_META.version;
window.__APP_META__ = APP_META;

// 1. Initialize Game Store & Cross-Computer Jumbotron Sync
gameStore.getState().initialize();

const urlSync = readSyncParamsFromUrl();
if (urlSync.payload) {
  gameStore
    .getState()
    .setJumbotronConfig(urlSync.payload.text, urlSync.payload.images, urlSync.payload.updatedAt);
  setTimeout(() => {
    showToast('다른 컴퓨터의 전광판 설정이 연동되었습니다.', 'success');
  }, 300);
} else {
  void syncJumbotronFromRemote();
}

// 2. Setup Router & Register Screens
const router = new Router('menu-ui');
router.register('home', renderHomeScreen);
router.register('shop', renderShopScreen);
router.register('squad', renderSquadScreen);
router.register('formation', renderFormationScreen);
router.register('training', renderTrainingScreen);
router.register('matchResult', renderMatchResultScreen);
router.register('acquisition', renderAcquisitionScreen);

// 3. Setup Crisp HiDPI Phaser Game (caps tablet/mobile backbuffer safely within GPU limits)
function getHiDPICanvasSize(): { width: number; height: number } {
  const mobileOrTablet = isTouchDevice();
  const rawDpr = window.devicePixelRatio || 1;
  const maxDpr = mobileOrTablet ? 1.6 : 2;
  const minDpr = mobileOrTablet ? 1 : 1.5;
  const dpr = Math.min(Math.max(rawDpr, minDpr), maxDpr);

  const cssW = Math.max(320, window.innerWidth || 1280);
  const cssH = Math.max(320, window.innerHeight || 720);
  let w = Math.round(cssW * dpr);
  let h = Math.round(cssH * dpr);

  const maxCanvasDim = mobileOrTablet ? 1920 : 3840;
  if (w > maxCanvasDim || h > maxCanvasDim) {
    const scale = Math.min(maxCanvasDim / w, maxCanvasDim / h);
    w = Math.max(320, Math.round(w * scale));
    h = Math.max(320, Math.round(h * scale));
  }
  return { width: w, height: h };
}

const initialSize = getHiDPICanvasSize();

const phaserConfig: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'game-container',
  width: initialSize.width,
  height: initialSize.height,
  backgroundColor: '#27382B',
  render: {
    antialias: true,
    antialiasGL: true,
    pixelArt: false,
    roundPixels: false,
    powerPreference: 'high-performance',
  },
  physics: {
    default: 'arcade',
    arcade: {
      gravity: { x: 0, y: 0 },
      debug: false,
    },
  },
  scale: {
    mode: Phaser.Scale.NONE,
  },
  scene: [BootScene, MatchScene, TrainingScene],
};

const game = new Phaser.Game(phaserConfig);

function syncGameHiDPISize() {
  const { width, height } = getHiDPICanvasSize();
  if (game.scale.width !== width || game.scale.height !== height) {
    game.scale.resize(width, height);
  }
}

window.addEventListener('resize', syncGameHiDPISize);
window.addEventListener('orientationchange', () => {
  setTimeout(syncGameHiDPISize, 80);
});
window.visualViewport?.addEventListener('resize', syncGameHiDPISize);

// 4. Setup HUD & Multi-Touch Virtual Gamepad
const hud = new InGameHUD('game-hud');
const touchControls = new TouchControls('game-container');
hud.init({
  onPause: () => {
    const matchScene = game.scene.getScene('MatchScene') as MatchScene;
    if (matchScene && matchScene.scene.isActive()) {
      matchScene.setPaused(true);
    }
  },
  onResume: () => {
    const matchScene = game.scene.getScene('MatchScene') as MatchScene;
    if (matchScene && matchScene.scene.isActive()) {
      matchScene.setPaused(false);
    }
  },
  onSurrender: () => {
    const matchScene = game.scene.getScene('MatchScene') as MatchScene;
    if (matchScene && matchScene.scene.isActive()) {
      matchScene.handleMatchEnd('surrender');
    }
  },
  onQuit: () => {
    game.scene.stop('MatchScene');
    game.scene.stop('TrainingScene');
    hud.hide();
    touchControls.setMode('hidden');

    const gameContainer = document.getElementById('game-container');
    const menuUI = document.getElementById('menu-ui');
    if (gameContainer) gameContainer.style.display = 'none';
    if (menuUI) menuUI.style.display = 'flex';

    gameStore.getState().navigate('home');
  },
  onGetSubState: () => {
    const matchScene = game.scene.getScene('MatchScene') as MatchScene;
    if (matchScene && matchScene.scene.isActive()) {
      return matchScene.getSubstitutionState();
    }
    return null;
  },
  onSubstitute: (outActorId: string, inPlayerId: string) => {
    const matchScene = game.scene.getScene('MatchScene') as MatchScene;
    if (matchScene && matchScene.scene.isActive()) {
      return matchScene.substitutePlayer(outActorId, inPlayerId);
    }
    return false;
  },
  onCycleTactic: () => {
    const matchScene = game.scene.getScene('MatchScene') as MatchScene;
    if (matchScene && matchScene.scene.isActive()) {
      return matchScene.cycleTacticalMentality();
    }
    return 'balanced';
  },
  onToggleTouchControls: () => touchControls.toggleManual(),
});

// 5. Custom Event Listeners for Game Transitions
window.addEventListener('app:start-match', ((e: CustomEvent) => {
  const gameEl = document.getElementById('game-container');
  const menuEl = document.getElementById('menu-ui');
  if (menuEl) menuEl.style.display = 'none';
  if (gameEl) gameEl.style.display = 'block';
  syncGameHiDPISize();
  requestAnimationFrame(() => syncGameHiDPISize());
  hud.show();
  touchControls.setMode('match');
  game.scene.stop('TrainingScene');
  game.scene.start('MatchScene', e.detail);
}) as EventListener);

window.addEventListener('app:start-training', ((e: CustomEvent) => {
  const gameEl = document.getElementById('game-container');
  const menuEl = document.getElementById('menu-ui');
  if (menuEl) menuEl.style.display = 'none';
  if (gameEl) gameEl.style.display = 'block';
  syncGameHiDPISize();
  requestAnimationFrame(() => syncGameHiDPISize());
  hud.hide();
  touchControls.setMode('training');
  game.scene.stop('MatchScene');
  game.scene.start('TrainingScene', e.detail);
}) as EventListener);

window.addEventListener('app:exit-gameplay', () => {
  touchControls.setMode('hidden');
});

// 6. Initial Render (Fast-Boot from L3 Snapshot)
router.renderCurrentScreen('home');

// 7. Async L2 IndexedDB Reconciliation (Stale-While-Revalidate Hydration)
void gameStore.getState().hydrateFromLocalDb().then((updated) => {
  if (updated) {
    const gameContainer = document.getElementById('game-container');
    const isInMenu = !gameContainer || gameContainer.style.display === 'none';
    if (isInMenu) {
      router.renderCurrentScreen();
    }
  }
});

// 8. Register Production Service Worker for GitHub Pages Static Asset Caching
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      // Service Worker unavailable or blocked — app works normally without it
    });
  });
}
