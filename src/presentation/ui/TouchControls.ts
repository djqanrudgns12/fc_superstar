export type TouchActionType =
  | 'pass'
  | 'shoot-start'
  | 'shoot-end'
  | 'tackle'
  | 'gk-dive'
  | 'toggle-camera';

export const virtualTouchInput = {
  moveX: 0,
  moveY: 0,
  sprinting: false,
};

export function resetVirtualTouchInput(): void {
  virtualTouchInput.moveX = 0;
  virtualTouchInput.moveY = 0;
  virtualTouchInput.sprinting = false;
}

let runtimeTouchDetected = false;

export function isMobileOrTabletEnv(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const platform = typeof navigator !== 'undefined' ? navigator.platform || '' : '';
  const maxTouch = typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0;
  const hasTouchApi = maxTouch > 0 || 'ontouchstart' in window;
  const isWindows = /Windows/i.test(ua);

  // Explicit mobile/tablet & Samsung Galaxy Tab user agents
  if (/Android|iPhone|iPad|iPod|Mobile|Tablet|SamsungBrowser|SM-T|SM-X|SM-P|Silk|Kindle/i.test(ua)) {
    return true;
  }
  // iPadOS Safari Desktop Mode
  if (platform === 'MacIntel' && maxTouch > 1) {
    return true;
  }
  // Samsung Galaxy Tab running Samsung Internet Desktop Mode (spoofs X11; Linux with touch)
  if (/Linux/i.test(ua) && !isWindows && (hasTouchApi || Boolean(window.matchMedia?.('(any-pointer: coarse)').matches))) {
    return true;
  }
  if (window.matchMedia?.('(pointer: coarse)').matches) {
    return true;
  }
  if (runtimeTouchDetected && !isWindows) {
    return true;
  }
  return (window.innerWidth || 1280) <= 1024;
}

export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  if (runtimeTouchDetected) return true;
  if ('ontouchstart' in window) return true;
  if ((navigator.maxTouchPoints || 0) > 0) return true;
  if (window.matchMedia?.('(pointer: coarse)').matches) return true;
  if (window.matchMedia?.('(any-pointer: coarse)').matches) return true;
  if (isMobileOrTabletEnv()) return true;
  return (window.innerWidth || 1280) <= 1024;
}

/**
 * Multi-touch virtual gamepad overlay for phones AND Samsung Galaxy Tabs
 * (Samsung Internet / Android Chrome / Desktop-Site mode / S-Pen):
 * - Left 360-degree analog joystick (tracks independent pointerId / touch identifier on window)
 * - Right action buttons (hold-to-charge Shoot, Pass, Tackle, GK Dive, Camera Switch; Sprint in training)
 */
export class TouchControls {
  private hostContainer: HTMLElement;
  private rootEl: HTMLElement;
  private mode: 'hidden' | 'match' | 'training' = 'hidden';
  private userOverride: boolean | null = null;

  private joyZoneEl: HTMLElement | null = null;
  private joyKnobEl: HTMLElement | null = null;
  private activeJoyPointerId: number | null = null;
  private activeJoyTouchId: number | null = null;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private readonly joyMaxRadius = 42;
  private readonly joyDeadzone = 0.12;

  private activeShootPointerId: number | null = null;
  private activeShootTouchId: number | null = null;
  private activeSprintPointerId: number | null = null;
  private activeSprintTouchId: number | null = null;

  private lastPointerEventMs = -1000;

  constructor(hostContainerId = 'game-container') {
    const el = document.getElementById(hostContainerId);
    if (!el) throw new Error(`Container #${hostContainerId} not found`);
    this.hostContainer = el;

    this.rootEl = document.createElement('div');
    this.rootEl.id = 'mobile-touch-controls';
    this.rootEl.style.display = 'none';
    this.rootEl.addEventListener('contextmenu', (e) => e.preventDefault());
    this.hostContainer.appendChild(this.rootEl);

    this.bindGlobalListeners();
  }

  private bindGlobalListeners(): void {
    const markTouchCapable = () => {
      if (!runtimeTouchDetected) {
        runtimeTouchDetected = true;
        if (this.mode !== 'hidden') {
          this.syncVisibility();
        }
        if (isMobileOrTabletEnv()) {
          window.dispatchEvent(new CustomEvent('app:mobile-tablet-detected'));
        }
      }
    };

    window.addEventListener('touchstart', markTouchCapable, { passive: true, capture: true });
    window.addEventListener(
      'pointerdown',
      (e: PointerEvent) => {
        if (e.pointerType === 'touch' || e.pointerType === 'pen') {
          markTouchCapable();
        }
      },
      { passive: true, capture: true }
    );

    const onViewportChange = () => {
      if (this.mode !== 'hidden') {
        this.syncVisibility();
      }
    };
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('orientationchange', onViewportChange);
    window.addEventListener('blur', () => this.releaseAllPointers());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.releaseAllPointers();
    });

    // Global PointerEvents move/up tracking (survives finger leaving joystick hit area on Samsung Internet)
    window.addEventListener('pointermove', (e: PointerEvent) => {
      if (this.activeJoyPointerId !== null && e.pointerId === this.activeJoyPointerId) {
        this.updateJoyPosition(e.clientX, e.clientY);
      }
    });

    const handleGlobalPointerEnd = (e: PointerEvent) => {
      if (this.activeJoyPointerId !== null && e.pointerId === this.activeJoyPointerId) {
        this.resetJoystick();
      }
      if (this.activeShootPointerId !== null && e.pointerId === this.activeShootPointerId) {
        this.finishShootPress();
      }
      if (this.activeSprintPointerId !== null && e.pointerId === this.activeSprintPointerId) {
        this.finishSprintPress();
      }
    };

    window.addEventListener('pointerup', handleGlobalPointerEnd);
    window.addEventListener('pointercancel', handleGlobalPointerEnd);

    // TouchEvent fallback tracking when browser delivers touch without active pointer capture
    window.addEventListener(
      'touchmove',
      (e: TouchEvent) => {
        if (this.activeJoyTouchId === null) return;
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === this.activeJoyTouchId) {
            if (e.cancelable) e.preventDefault();
            this.updateJoyPosition(t.clientX, t.clientY);
            break;
          }
        }
      },
      { passive: false }
    );

    const handleGlobalTouchEnd = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        const id = e.changedTouches[i].identifier;
        if (this.activeJoyTouchId !== null && id === this.activeJoyTouchId) {
          this.resetJoystick();
        }
        if (this.activeShootTouchId !== null && id === this.activeShootTouchId) {
          this.finishShootPress();
        }
        if (this.activeSprintTouchId !== null && id === this.activeSprintTouchId) {
          this.finishSprintPress();
        }
      }
    };

    window.addEventListener('touchend', handleGlobalTouchEnd, { passive: true });
    window.addEventListener('touchcancel', handleGlobalTouchEnd, { passive: true });
  }

  public isVisible(): boolean {
    if (this.mode === 'hidden') return false;
    return this.userOverride !== null ? this.userOverride : isTouchDevice();
  }

  public toggleManual(): boolean {
    const next = !this.isVisible();
    this.userOverride = next;
    this.syncVisibility();
    return this.isVisible();
  }

  public setMode(mode: 'hidden' | 'match' | 'training'): void {
    this.mode = mode;
    this.releaseAllPointers();

    if (mode === 'hidden') {
      this.rootEl.style.display = 'none';
      this.rootEl.innerHTML = '';
      document.body.classList.remove('touch-controls-active');
      window.dispatchEvent(new CustomEvent('app:touch-visibility-changed', { detail: { visible: false } }));
      return;
    }

    this.renderForMode(mode);
    this.syncVisibility();
  }

  private syncVisibility(): void {
    const visible = this.isVisible();
    this.rootEl.style.display = visible ? 'flex' : 'none';
    document.body.classList.toggle('touch-controls-active', visible);
    if (!visible) {
      this.releaseAllPointers();
    }
    window.dispatchEvent(new CustomEvent('app:touch-visibility-changed', { detail: { visible } }));
  }

  private updateJoyPosition(clientX: number, clientY: number): void {
    const dx = clientX - this.joyOriginX;
    const dy = clientY - this.joyOriginY;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(dist, this.joyMaxRadius);
    const angle = Math.atan2(dy, dx);
    const kx = dist > 0 ? Math.cos(angle) * clampedDist : 0;
    const ky = dist > 0 ? Math.sin(angle) * clampedDist : 0;

    if (this.joyKnobEl) {
      this.joyKnobEl.style.transform = `translate3d(${kx.toFixed(1)}px, ${ky.toFixed(1)}px, 0px)`;
    }

    const norm = clampedDist / this.joyMaxRadius;
    if (norm < this.joyDeadzone) {
      virtualTouchInput.moveX = 0;
      virtualTouchInput.moveY = 0;
    } else {
      const rescaled = (norm - this.joyDeadzone) / (1 - this.joyDeadzone);
      virtualTouchInput.moveX = Math.cos(angle) * rescaled;
      virtualTouchInput.moveY = Math.sin(angle) * rescaled;
    }
  }

  private resetJoystick(): void {
    this.activeJoyPointerId = null;
    this.activeJoyTouchId = null;
    virtualTouchInput.moveX = 0;
    virtualTouchInput.moveY = 0;
    this.joyZoneEl?.classList.remove('active');
    if (this.joyKnobEl) {
      this.joyKnobEl.style.transform = 'translate3d(0px, 0px, 0px)';
    }
  }

  private finishShootPress(): void {
    if (this.activeShootPointerId === null && this.activeShootTouchId === null) return;
    this.activeShootPointerId = null;
    this.activeShootTouchId = null;
    this.rootEl.querySelector('.touch-btn-shoot')?.classList.remove('charging');
    this.dispatchMatchAction('shoot-end');
  }

  private finishSprintPress(): void {
    this.activeSprintPointerId = null;
    this.activeSprintTouchId = null;
    virtualTouchInput.sprinting = false;
    this.rootEl.querySelector('.touch-btn-sprint')?.classList.remove('pressed');
  }

  private releaseAllPointers(): void {
    this.finishShootPress();
    this.finishSprintPress();
    this.resetJoystick();
    resetVirtualTouchInput();
    this.rootEl.querySelectorAll('.charging, .pressed').forEach((node) => {
      node.classList.remove('charging', 'pressed');
    });
  }

  private dispatchMatchAction(action: TouchActionType): void {
    window.dispatchEvent(new CustomEvent('app:touch-action', { detail: { action } }));
  }

  private renderForMode(mode: 'match' | 'training'): void {
    const rightPadHtml =
      mode === 'match'
        ? `
          <div class="touch-actions-pad touch-actions-match">
            <div class="touch-btn-row touch-btn-row-top">
              <button type="button" class="touch-btn touch-btn-gk" data-action="gk-dive">GK</button>
            </div>
            <div class="touch-btn-row touch-btn-row-bottom">
              <button type="button" class="touch-btn touch-btn-tackle" data-action="tackle">태클</button>
              <button type="button" class="touch-btn touch-btn-pass" data-action="pass">패스</button>
              <button type="button" class="touch-btn touch-btn-shoot" data-action="shoot">슛</button>
            </div>
          </div>
        `
        : `
          <div class="touch-actions-pad touch-actions-training">
            <button type="button" class="touch-btn touch-btn-sprint" data-action="sprint">질주</button>
          </div>
        `;

    this.rootEl.innerHTML = `
      <div class="touch-joy-zone" id="touch-joy-zone" aria-label="이동 조이스틱">
        <div class="touch-joy-base">
          <div class="touch-joy-ring"></div>
          <div class="touch-joy-knob" id="touch-joy-knob"></div>
        </div>
      </div>
      ${rightPadHtml}
    `;

    this.joyZoneEl = this.rootEl.querySelector('#touch-joy-zone');
    this.joyKnobEl = this.rootEl.querySelector('#touch-joy-knob');

    this.bindJoystick();
    if (mode === 'match') {
      this.bindMatchButtons();
    } else {
      this.bindTrainingButtons();
    }
  }

  private startJoystickAt(clientX: number, clientY: number): void {
    const zone = this.joyZoneEl;
    if (!zone) return;
    const baseEl = zone.querySelector('.touch-joy-base') as HTMLElement | null;
    const rect = (baseEl || zone).getBoundingClientRect();
    this.joyOriginX = rect.left + rect.width * 0.5;
    this.joyOriginY = rect.top + rect.height * 0.5;
    zone.classList.add('active');
    this.updateJoyPosition(clientX, clientY);
  }

  private bindJoystick(): void {
    const zone = this.joyZoneEl;
    if (!zone) return;

    zone.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      this.lastPointerEventMs = performance.now();
      if (this.activeJoyPointerId !== null || this.activeJoyTouchId !== null) return;
      this.activeJoyPointerId = e.pointerId;
      try {
        zone.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic/mobile browsers without capture fall back to window listeners
      }
      this.startJoystickAt(e.clientX, e.clientY);
    });

    zone.addEventListener(
      'touchstart',
      (e: TouchEvent) => {
        if (performance.now() - this.lastPointerEventMs < 450) {
          if (e.cancelable) e.preventDefault();
          return;
        }
        if (this.activeJoyPointerId !== null || this.activeJoyTouchId !== null) return;
        const touch = e.changedTouches[0];
        if (!touch) return;
        if (e.cancelable) e.preventDefault();
        e.stopPropagation();
        this.activeJoyTouchId = touch.identifier;
        this.startJoystickAt(touch.clientX, touch.clientY);
      },
      { passive: false }
    );
  }

  private bindMatchButtons(): void {
    const shootBtn = this.rootEl.querySelector('.touch-btn-shoot') as HTMLButtonElement | null;
    if (shootBtn) {
      shootBtn.addEventListener('pointerdown', (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        this.lastPointerEventMs = performance.now();
        if (this.activeShootPointerId !== null || this.activeShootTouchId !== null) return;
        this.activeShootPointerId = e.pointerId;
        shootBtn.classList.add('charging');
        try {
          shootBtn.setPointerCapture(e.pointerId);
        } catch {
          // Handled by window pointerup
        }
        this.dispatchMatchAction('shoot-start');
      });

      shootBtn.addEventListener(
        'touchstart',
        (e: TouchEvent) => {
          if (performance.now() - this.lastPointerEventMs < 450) {
            if (e.cancelable) e.preventDefault();
            return;
          }
          if (this.activeShootPointerId !== null || this.activeShootTouchId !== null) return;
          const touch = e.changedTouches[0];
          if (!touch) return;
          if (e.cancelable) e.preventDefault();
          e.stopPropagation();
          this.activeShootTouchId = touch.identifier;
          shootBtn.classList.add('charging');
          this.dispatchMatchAction('shoot-start');
        },
        { passive: false }
      );
    }

    const tapActions: { selector: string; action: TouchActionType }[] = [
      { selector: '.touch-btn-pass', action: 'pass' },
      { selector: '.touch-btn-tackle', action: 'tackle' },
      { selector: '.touch-btn-gk', action: 'gk-dive' },
    ];

    for (const item of tapActions) {
      const btn = this.rootEl.querySelector(item.selector) as HTMLButtonElement | null;
      if (!btn) continue;

      btn.addEventListener('pointerdown', (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        this.lastPointerEventMs = performance.now();
        btn.classList.add('pressed');
        this.dispatchMatchAction(item.action);
      });

      btn.addEventListener(
        'touchstart',
        (e: TouchEvent) => {
          if (performance.now() - this.lastPointerEventMs < 450) {
            if (e.cancelable) e.preventDefault();
            return;
          }
          if (e.cancelable) e.preventDefault();
          e.stopPropagation();
          btn.classList.add('pressed');
          this.dispatchMatchAction(item.action);
        },
        { passive: false }
      );

      const releaseVisual = () => btn.classList.remove('pressed');
      btn.addEventListener('pointerup', releaseVisual);
      btn.addEventListener('pointercancel', releaseVisual);
      btn.addEventListener('pointerleave', releaseVisual);
      btn.addEventListener('touchend', releaseVisual);
      btn.addEventListener('touchcancel', releaseVisual);
    }
  }

  private bindTrainingButtons(): void {
    const sprintBtn = this.rootEl.querySelector('.touch-btn-sprint') as HTMLButtonElement | null;
    if (!sprintBtn) return;

    sprintBtn.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      this.lastPointerEventMs = performance.now();
      if (this.activeSprintPointerId !== null || this.activeSprintTouchId !== null) return;
      this.activeSprintPointerId = e.pointerId;
      virtualTouchInput.sprinting = true;
      sprintBtn.classList.add('pressed');
      try {
        sprintBtn.setPointerCapture(e.pointerId);
      } catch {
        // Handled by window pointerup
      }
    });

    sprintBtn.addEventListener(
      'touchstart',
      (e: TouchEvent) => {
        if (performance.now() - this.lastPointerEventMs < 450) {
          if (e.cancelable) e.preventDefault();
          return;
        }
        if (this.activeSprintPointerId !== null || this.activeSprintTouchId !== null) return;
        const touch = e.changedTouches[0];
        if (!touch) return;
        if (e.cancelable) e.preventDefault();
        e.stopPropagation();
        this.activeSprintTouchId = touch.identifier;
        virtualTouchInput.sprinting = true;
        sprintBtn.classList.add('pressed');
      },
      { passive: false }
    );
  }
}
