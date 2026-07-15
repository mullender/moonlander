/**
 * input.ts — Unified input for keyboard, gamepad, touch, and mouse.
 *
 * Gameplay:
 *   - Keyboard: A = left thruster, L = right thruster (binary)
 *   - Gamepad: left/right triggers, analog (or binary via options)
 *   - Touch: hold left/right half of the screen
 *   - Esc / gamepad B: pause
 *
 * Menus expose edge-triggered navigation events (up/down/left/right/
 * confirm/back) sourced from keyboard, gamepad, and mouse position/clicks.
 */

import { TRIGGER_DEADZONE } from '../config/tuning';

export interface MenuEvents {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  confirm: boolean;
  back: boolean;
}

interface MouseState {
  x: number; // client px — screens convert via renderer.screenToWorld
  y: number;
  moved: boolean;
  clicked: boolean;
  down: boolean;
}

export class Input {
  /** 0..1 throttle for each thruster after mode handling. */
  leftThrottle = 0;
  rightThrottle = 0;
  /** true if analog triggers should be treated as binary (options). */
  binaryTriggers = false;

  private keys = new Set<string>();
  private keysPressed = new Set<string>(); // edge-triggered, cleared per frame
  private padButtonsPrev: boolean[] = [];
  private padPressed = new Set<number>();
  private padAxisPrev = { x: 0, y: 0 };
  private padNavPressed = new Set<string>();
  readonly mouse: MouseState = { x: 0, y: 0, moved: false, clicked: false, down: false };

  private touchLeft = false;
  private touchRight = false;
  /** True once any touch has been seen — used to show touch hints. */
  touchActive = false;

  constructor(canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      this.keysPressed.add(e.code);
      // don't let arrows/space scroll the page
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    canvas.addEventListener('mousemove', (e) => {
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
      this.mouse.moved = true;
    });
    canvas.addEventListener('mousedown', () => {
      this.mouse.down = true;
    });
    canvas.addEventListener('mouseup', () => {
      if (this.mouse.down) this.mouse.clicked = true;
      this.mouse.down = false;
    });

    const touch = (e: TouchEvent): void => {
      e.preventDefault();
      this.touchActive = true;
      this.touchLeft = false;
      this.touchRight = false;
      for (const t of Array.from(e.touches)) {
        if (t.clientX < window.innerWidth / 2) this.touchLeft = true;
        else this.touchRight = true;
      }
      // let touches drive menus as clicks
      if (e.type === 'touchstart' && e.touches.length > 0) {
        this.mouse.x = e.touches[0].clientX;
        this.mouse.y = e.touches[0].clientY;
        this.mouse.moved = true;
        this.mouse.clicked = true;
      }
    };
    canvas.addEventListener('touchstart', touch, { passive: false });
    canvas.addEventListener('touchmove', touch, { passive: false });
    canvas.addEventListener('touchend', touch, { passive: false });
    canvas.addEventListener('touchcancel', touch, { passive: false });
  }

  private firstGamepad(): Gamepad | null {
    for (const p of navigator.getGamepads?.() ?? []) {
      if (p && p.connected) return p;
    }
    return null;
  }

  /**
   * Poll gamepad and compute thruster throttles. Call once per frame before
   * reading state; call `endFrame()` after the frame is done.
   */
  poll(): void {
    const pad = this.firstGamepad();

    // --- thrusters ---
    let left = 0;
    let right = 0;
    if (this.keys.has('KeyA')) left = 1;
    if (this.keys.has('KeyL')) right = 1;
    if (this.touchLeft) left = 1;
    if (this.touchRight) right = 1;

    if (pad) {
      // triggers: buttons 6/7 on standard mapping
      const lt = pad.buttons[6]?.value ?? 0;
      const rt = pad.buttons[7]?.value ?? 0;
      const lv = lt > TRIGGER_DEADZONE ? lt : 0;
      const rv = rt > TRIGGER_DEADZONE ? rt : 0;
      left = Math.max(left, this.binaryTriggers && lv > 0 ? 1 : lv);
      right = Math.max(right, this.binaryTriggers && rv > 0 ? 1 : rv);

      // --- edge detection for pad buttons ---
      const cur = pad.buttons.map((b) => b.pressed);
      this.padPressed.clear();
      cur.forEach((pressed, i) => {
        if (pressed && !this.padButtonsPrev[i]) this.padPressed.add(i);
      });
      this.padButtonsPrev = cur;

      // d-pad + left stick → menu nav edges
      const ax = pad.axes[0] ?? 0;
      const ay = pad.axes[1] ?? 0;
      this.padNavPressed.clear();
      const TH = 0.55;
      if (ax < -TH && this.padAxisPrev.x >= -TH) this.padNavPressed.add('left');
      if (ax > TH && this.padAxisPrev.x <= TH) this.padNavPressed.add('right');
      if (ay < -TH && this.padAxisPrev.y >= -TH) this.padNavPressed.add('up');
      if (ay > TH && this.padAxisPrev.y <= TH) this.padNavPressed.add('down');
      this.padAxisPrev = { x: ax, y: ay };
    } else {
      this.padPressed.clear();
      this.padNavPressed.clear();
      this.padButtonsPrev = [];
    }

    this.leftThrottle = left;
    this.rightThrottle = right;
  }

  /** Edge-triggered pause request (Esc or gamepad B). */
  pausePressed(): boolean {
    return this.keysPressed.has('Escape') || this.padPressed.has(1);
  }

  /** Edge-triggered menu events for the current frame. */
  menuEvents(): MenuEvents {
    const k = this.keysPressed;
    const p = this.padPressed;
    const n = this.padNavPressed;
    return {
      up: k.has('ArrowUp') || k.has('KeyW') || p.has(12) || n.has('up'),
      down: k.has('ArrowDown') || k.has('KeyS') || p.has(13) || n.has('down'),
      left: k.has('ArrowLeft') || p.has(14) || n.has('left'),
      right: k.has('ArrowRight') || p.has(15) || n.has('right'),
      confirm: k.has('Enter') || k.has('Space') || p.has(0),
      back: k.has('Escape') || p.has(1),
    };
  }

  keyPressed(code: string): boolean {
    return this.keysPressed.has(code);
  }

  /** Clear edge-triggered state; call at the very end of each frame. */
  endFrame(): void {
    this.keysPressed.clear();
    this.mouse.clicked = false;
    this.mouse.moved = false;
  }
}
