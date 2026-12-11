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

export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  const hasTouchPoints = (navigator.maxTouchPoints || 0) > 0;
  const compactViewport = (window.innerWidth || 1280) <= 900;
  return coarse || hasTouchPoints || compactViewport;
}

/**
 * Multi-touch virtual gamepad overlay for mobile match play and 3D cone training:
 * - Left 360-degree analog joystick (tracks independent pointerId)
 * - Right action buttons (hold-to-charge Shoot, Pass, Tackle, GK Dive, Camera Switch; Sprint in training)
 */
export class TouchControls {
  private hostContainer: HTMLElement;
  private rootEl: HTMLElement;
  private mode: 'hidden' | 'match' | 'training' = 'hidden';

  private joyZoneEl: HTMLElement | null = null;
  private joyKnobEl: HTMLElement | null = null;
  private activeJoyPointerId: number | null = null;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private readonly joyMaxRadius = 42;
  private readonly joyDeadzone = 0.12;

  private activeShootPointerId: number | null = null;
  private activeSprintPointerId: number | null = null;

  constructor(hostContainerId = 'game-container') {
    const el = document.getElementById(hostContainerId);
    if (!el) throw new Error(`Container #${hostContainerId} not found`);
    this.hostContainer = el;

    this.rootEl = document.createElement('div');
    this.rootEl.id = 'mobile-touch-controls';
    this.rootEl.style.display = 'none';
    this.rootEl.addEventListener('contextmenu', (e) => e.preventDefault());
    this.hostContainer.appendChild(this.rootEl);

    const onViewportChange = () => {
      if (this.mode !== 'hidden') {
        this.syncVisibility();
      }
    };
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('orientationchange', onViewportChange);
    window.addEventListener('blur', () => {
      this.releaseAllPointers();
    });
  }

  public setMode(mode: 'hidden' | 'match' | 'training'): void {
    this.mode = mode;
    this.releaseAllPointers();

    if (mode === 'hidden') {
      this.rootEl.style.display = 'none';
      this.rootEl.innerHTML = '';
      return;
    }

    this.renderForMode(mode);
    this.syncVisibility();
  }

  private syncVisibility(): void {
    const visible = this.mode !== 'hidden' && isTouchDevice();
    this.rootEl.style.display = visible ? 'flex' : 'none';
    if (!visible) {
      this.releaseAllPointers();
    }
  }

  private releaseAllPointers(): void {
    if (this.activeShootPointerId !== null) {
      this.activeShootPointerId = null;
      this.dispatchMatchAction('shoot-end');
    }
    this.activeSprintPointerId = null;
    this.activeJoyPointerId = null;
    resetVirtualTouchInput();
    if (this.joyKnobEl) {
      this.joyKnobEl.style.transform = 'translate3d(0px, 0px, 0px)';
    }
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
              <button type="button" class="touch-btn touch-btn-cam" data-action="toggle-camera">시점</button>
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

  private bindJoystick(): void {
    const zone = this.joyZoneEl;
    if (!zone) return;

    const updateKnob = (clientX: number, clientY: number) => {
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
    };

    const resetKnob = () => {
      this.activeJoyPointerId = null;
      virtualTouchInput.moveX = 0;
      virtualTouchInput.moveY = 0;
      zone.classList.remove('active');
      if (this.joyKnobEl) {
        this.joyKnobEl.style.transform = 'translate3d(0px, 0px, 0px)';
      }
    };

    zone.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      if (this.activeJoyPointerId !== null) return;
      this.activeJoyPointerId = e.pointerId;
      const baseEl = zone.querySelector('.touch-joy-base') as HTMLElement | null;
      const rect = (baseEl || zone).getBoundingClientRect();
      this.joyOriginX = rect.left + rect.width * 0.5;
      this.joyOriginY = rect.top + rect.height * 0.5;
      zone.classList.add('active');
      try {
        zone.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic events may lack capture support
      }
      updateKnob(e.clientX, e.clientY);
    });

    zone.addEventListener('pointermove', (e: PointerEvent) => {
      if (this.activeJoyPointerId !== e.pointerId) return;
      e.preventDefault();
      updateKnob(e.clientX, e.clientY);
    });

    zone.addEventListener('pointerup', (e: PointerEvent) => {
      if (this.activeJoyPointerId !== e.pointerId) return;
      e.preventDefault();
      resetKnob();
    });

    zone.addEventListener('pointercancel', (e: PointerEvent) => {
      if (this.activeJoyPointerId !== e.pointerId) return;
      resetKnob();
    });
  }

  private bindMatchButtons(): void {
    const shootBtn = this.rootEl.querySelector('.touch-btn-shoot') as HTMLButtonElement | null;
    if (shootBtn) {
      shootBtn.addEventListener('pointerdown', (e: PointerEvent) => {
        e.preventDefault();
        if (this.activeShootPointerId !== null) return;
        this.activeShootPointerId = e.pointerId;
        shootBtn.classList.add('charging');
        try {
          shootBtn.setPointerCapture(e.pointerId);
        } catch {
          // Ignore capture failures
        }
        this.dispatchMatchAction('shoot-start');
      });

      const endShoot = (e: PointerEvent) => {
        if (this.activeShootPointerId !== e.pointerId) return;
        e.preventDefault();
        this.activeShootPointerId = null;
        shootBtn.classList.remove('charging');
        this.dispatchMatchAction('shoot-end');
      };

      shootBtn.addEventListener('pointerup', endShoot);
      shootBtn.addEventListener('pointercancel', endShoot);
    }

    const tapActions: { selector: string; action: TouchActionType }[] = [
      { selector: '.touch-btn-pass', action: 'pass' },
      { selector: '.touch-btn-tackle', action: 'tackle' },
      { selector: '.touch-btn-gk', action: 'gk-dive' },
      { selector: '.touch-btn-cam', action: 'toggle-camera' },
    ];

    for (const item of tapActions) {
      const btn = this.rootEl.querySelector(item.selector) as HTMLButtonElement | null;
      if (!btn) continue;
      btn.addEventListener('pointerdown', (e: PointerEvent) => {
        e.preventDefault();
        btn.classList.add('pressed');
        this.dispatchMatchAction(item.action);
      });
      const releaseVisual = () => btn.classList.remove('pressed');
      btn.addEventListener('pointerup', releaseVisual);
      btn.addEventListener('pointercancel', releaseVisual);
      btn.addEventListener('pointerleave', releaseVisual);
    }
  }

  private bindTrainingButtons(): void {
    const sprintBtn = this.rootEl.querySelector('.touch-btn-sprint') as HTMLButtonElement | null;
    if (!sprintBtn) return;

    sprintBtn.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      if (this.activeSprintPointerId !== null) return;
      this.activeSprintPointerId = e.pointerId;
      virtualTouchInput.sprinting = true;
      sprintBtn.classList.add('pressed');
      try {
        sprintBtn.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failures
      }
    });

    const endSprint = (e: PointerEvent) => {
      if (this.activeSprintPointerId !== e.pointerId) return;
      e.preventDefault();
      this.activeSprintPointerId = null;
      virtualTouchInput.sprinting = false;
      sprintBtn.classList.remove('pressed');
    };

    sprintBtn.addEventListener('pointerup', endSprint);
    sprintBtn.addEventListener('pointercancel', endSprint);
  }
}
