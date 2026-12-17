import { ChopTracker } from './chopTracker';
import {
  DojoStageRenderer,
  FRUIT_SPECS,
  type FlyingFruit,
  PLAYABLE_FRUITS,
} from './dojoStage';
import { DojoSoundFx } from './soundFx';
import { type GameMode } from './types';

type AppPhase = 'menu' | 'playing' | 'gameover';

const BEST_SCORE_KEY = 'chop_fruity_best_v1';

const HAND_EDGES: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

class ChopFruityApp {
  private readonly canvas = document.getElementById('dojo-canvas') as HTMLCanvasElement;
  private readonly stage: DojoStageRenderer;
  private readonly tracker = new ChopTracker();
  private readonly sfx = new DojoSoundFx();

  // DOM
  private readonly videoEl = document.getElementById('webcam-video') as HTMLVideoElement;
  private readonly handCanvas = document.getElementById('hand-canvas') as HTMLCanvasElement;
  private readonly handCtx = this.handCanvas.getContext('2d')!;
  private readonly pipPlaceholder = document.getElementById('pip-placeholder')!;
  private readonly pipDot = document.getElementById('pip-dot')!;
  private readonly pipStatus = document.getElementById('pip-status')!;
  private readonly bladeBadge = document.getElementById('blade-badge')!;

  private readonly hudScore = document.getElementById('hud-score')!;
  private readonly hudBest = document.getElementById('hud-best')!;
  private readonly hudComboPill = document.getElementById('hud-combo-pill')!;
  private readonly hudModeBadge = document.getElementById('hud-mode-badge')!;
  private readonly hudTimer = document.getElementById('hud-timer')!;
  private readonly hudLives = document.getElementById('hud-lives')!;

  private readonly titleBanner = document.getElementById('title-banner')!;
  private readonly gameoverBanner = document.getElementById('gameover-banner')!;
  private readonly goRibbon = document.getElementById('go-ribbon')!;
  private readonly goTitle = document.getElementById('go-title')!;
  private readonly goScore = document.getElementById('go-score')!;
  private readonly goSliced = document.getElementById('go-sliced')!;
  private readonly goCombo = document.getElementById('go-combo')!;
  private readonly goBest = document.getElementById('go-best')!;

  private readonly btnCamToggle = document.getElementById('btn-cam-toggle') as HTMLButtonElement;
  private readonly btnMute = document.getElementById('btn-mute') as HTMLButtonElement;
  private readonly btnMenu = document.getElementById('btn-menu') as HTMLButtonElement;

  // Game State
  private phase: AppPhase = 'menu';
  private mode: GameMode = 'classic';
  private score = 0;
  private bestScore = 0;
  private slicedCount = 0;
  private maxCombo = 0;
  private lives = 3;
  private zenTimeLeft = 60;
  private waveTimer = 0.8;
  private elapsedPlay = 0;
  private nextUid = 1;

  // Per-sweep combo tracking (multiple fruits sliced within 260ms!)
  private comboCount = 0;
  private comboWindow = 0;
  private comboAnchor = { x: 0, y: 0 };

  private fruits: FlyingFruit[] = [];
  private lastFrameMs = performance.now();

  constructor() {
    this.stage = new DojoStageRenderer(this.canvas);
    this.bestScore = Number(localStorage.getItem(BEST_SCORE_KEY) || '0') || 0;
    this.hudBest.textContent = String(this.bestScore);

    this.bindUI();
    this.spawnMenuFruits();

    requestAnimationFrame(this.loop);
  }

  private bindUI(): void {
    this.btnCamToggle.addEventListener('click', () => {
      void this.toggleCamera();
    });

    this.btnMute.addEventListener('click', () => {
      const muted = this.sfx.toggleMute();
      this.btnMute.textContent = muted ? '🔇' : '🔊';
    });

    this.btnMenu.addEventListener('click', () => {
      this.enterMenu();
    });

    document.getElementById('btn-start-classic')!.addEventListener('click', () => {
      this.startMatch('classic');
    });
    document.getElementById('btn-start-zen')!.addEventListener('click', () => {
      this.startMatch('zen');
    });

    // Mouse / Touch swiping directly on canvas
    const toNorm = (e: PointerEvent) => ({
      x: e.clientX / Math.max(1, window.innerWidth),
      y: e.clientY / Math.max(1, window.innerHeight),
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      const p = toNorm(e);
      this.tracker.onPointerDown(p.x, p.y);
    });
    window.addEventListener('pointermove', (e) => {
      const p = toNorm(e);
      this.tracker.onPointerMove(p.x, p.y);
    });
    window.addEventListener('pointerup', () => {
      this.tracker.onPointerUp();
    });
  }

  private async toggleCamera(): Promise<void> {
    if (this.tracker.getState().cameraActive) {
      this.tracker.stopWebcam();
      this.btnCamToggle.textContent = '📷 Camera: Off';
      this.btnCamToggle.classList.remove('hw-on');
      this.btnCamToggle.classList.add('primary');
      this.pipPlaceholder.classList.remove('hidden');
      return;
    }

    this.btnCamToggle.disabled = true;
    this.btnCamToggle.textContent = 'Loading Hand AI...';
    const ok = await this.tracker.startWebcam(this.videoEl);
    this.btnCamToggle.disabled = false;

    if (ok) {
      this.btnCamToggle.textContent = '🟢 Camera: ON (Turn Off)';
      this.btnCamToggle.classList.remove('primary');
      this.btnCamToggle.classList.add('hw-on');
      this.pipPlaceholder.classList.add('hidden');
    } else {
      this.btnCamToggle.textContent = '📷 Retry Camera';
    }
  }

  private spawnMenuFruits(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const y = Math.max(360, h * 0.68);
    this.fruits = [
      {
        uid: this.nextUid++,
        kind: 'watermelon',
        x: w * 0.34,
        y,
        vx: 0,
        vy: 0,
        depth: 1.05,
        vDepth: 0,
        rot: 0,
        vRot: 0.75,
        sliced: false,
        menuAction: 'classic',
        menuLabel: 'CHOP FOR CLASSIC 🍉',
      },
      {
        uid: this.nextUid++,
        kind: 'pineapple',
        x: w * 0.66,
        y,
        vx: 0,
        vy: 0,
        depth: 1.05,
        vDepth: 0,
        rot: 0,
        vRot: -0.75,
        sliced: false,
        menuAction: 'zen',
        menuLabel: 'CHOP FOR ZEN 60s 🍍',
      },
    ];
  }

  private spawnGameOverFruits(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const y = Math.max(380, h * 0.72);
    this.fruits = [
      {
        uid: this.nextUid++,
        kind: 'watermelon',
        x: w * 0.36,
        y,
        vx: 0,
        vy: 0,
        depth: 1.02,
        vDepth: 0,
        rot: 0,
        vRot: 0.85,
        sliced: false,
        menuAction: 'rematch',
        menuLabel: 'CHOP FOR REMATCH! 🍉',
      },
      {
        uid: this.nextUid++,
        kind: 'orange',
        x: w * 0.64,
        y,
        vx: 0,
        vy: 0,
        depth: 0.98,
        vDepth: 0,
        rot: 0,
        vRot: -0.85,
        sliced: false,
        menuAction: 'menu',
        menuLabel: 'CHOP FOR MENU 🍊',
      },
    ];
  }

  private enterMenu(): void {
    this.phase = 'menu';
    this.titleBanner.classList.remove('hidden');
    this.gameoverBanner.classList.add('hidden');
    this.hudModeBadge.classList.add('hidden');
    this.hudTimer.classList.add('hidden');
    this.hudLives.classList.add('hidden');
    this.btnMenu.classList.add('hidden');
    this.hudComboPill.classList.add('hidden');
    this.spawnMenuFruits();
  }

  private startMatch(mode: GameMode): void {
    this.mode = mode;
    this.phase = 'playing';
    this.score = 0;
    this.slicedCount = 0;
    this.maxCombo = 0;
    this.lives = 3;
    this.zenTimeLeft = 60;
    this.elapsedPlay = 0;
    this.waveTimer = 0.65;
    this.comboCount = 0;
    this.comboWindow = 0;
    this.fruits = [];

    this.titleBanner.classList.add('hidden');
    this.gameoverBanner.classList.add('hidden');
    this.hudModeBadge.classList.remove('hidden');
    this.hudModeBadge.textContent = mode === 'classic' ? '⚔️ CLASSIC DOJO' : '🧘 ZEN FRENZY';
    this.hudTimer.classList.toggle('hidden', mode !== 'zen');
    this.hudLives.classList.toggle('hidden', mode !== 'classic');
    this.btnMenu.classList.remove('hidden');

    this.sfx.playGong();
    this.updateHud();
  }

  private triggerGameOver(reason: 'bomb' | 'lives' | 'time'): void {
    this.phase = 'gameover';
    this.hudModeBadge.classList.add('hidden');
    this.hudTimer.classList.add('hidden');
    this.hudLives.classList.add('hidden');
    this.hudComboPill.classList.add('hidden');

    this.goRibbon.textContent =
      reason === 'bomb' ? '💣 KABOOM! SLICED A BOMB!' : reason === 'time' ? '⏱️ TIME UP!' : '🍉 3 FRUITS DROPPED!';
    this.goRibbon.classList.toggle('danger', reason !== 'time');
    this.goTitle.textContent = reason === 'bomb' ? 'WATCH THE BOMBS!' : 'FRUIT SALAD MASTER!';
    this.goScore.textContent = String(this.score);
    this.goSliced.textContent = String(this.slicedCount);
    this.goCombo.textContent = `x${this.maxCombo}`;
    this.goBest.textContent = String(this.bestScore);

    this.gameoverBanner.classList.remove('hidden');
    this.spawnGameOverFruits();
  }

  private spawnFruitWave(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const difficultyFactor = Math.min(1, this.elapsedPlay / 55);
    const count =
      this.mode === 'zen'
        ? 2 + Math.floor(Math.random() * 3)
        : 1 + Math.floor(Math.random() * (2 + difficultyFactor * 2.2));

    for (let i = 0; i < count; i++) {
      const isBomb =
        this.mode === 'classic' &&
        this.elapsedPlay > 4 &&
        Math.random() < 0.14 + difficultyFactor * 0.1;

      const kind = isBomb
        ? 'bomb'
        : PLAYABLE_FRUITS[Math.floor(Math.random() * PLAYABLE_FRUITS.length)];

      // Launch gently from lower mid-screen, arcing slowly UP & TOWARD the player (depth 0.48 -> 1.12)!
      const startX = w * (0.18 + Math.random() * 0.64);
      const startY = h + 55 + i * 32;
      const aimX = w * (0.24 + Math.random() * 0.52);

      // Slow, satisfying floaty gravity (310 px/s^2) so you can wind up clean karate chops!
      const peakY = h * (0.18 + Math.random() * 0.28);
      const riseDist = Math.max(220, startY - peakY);
      const gravity = 310;
      const vy = -Math.sqrt(2 * gravity * riseDist);
      const flightTime = (2 * Math.abs(vy)) / gravity;
      const vx = ((aimX - startX) / Math.max(1.2, flightTime)) * 1.1;

      this.fruits.push({
        uid: this.nextUid++,
        kind,
        x: startX,
        y: startY,
        vx,
        vy,
        depth: 0.52,
        vDepth: 0.34 + Math.random() * 0.12, // Flies smoothly closer toward you!
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 2.6,
        sliced: false,
      });
    }
  }

  private updateHud(): void {
    this.hudScore.textContent = String(this.score);
    this.hudBest.textContent = String(this.bestScore);
    this.hudLives.textContent = '🍉'.repeat(Math.max(0, this.lives)) + '✖️'.repeat(Math.max(0, 3 - this.lives));
    this.hudTimer.textContent = `${Math.ceil(this.zenTimeLeft)}s`;
  }

  private drawHandPiP(): void {
    const st = this.tracker.getState();
    const w = this.handCanvas.width;
    const h = this.handCanvas.height;
    this.handCtx.clearRect(0, 0, w, h);

    this.pipDot.classList.toggle('live', st.handsDetected > 0);
    this.pipStatus.textContent = st.statusText;

    const anyFlat = st.blades.some((b) => b.handedness !== 'Mouse' && b.isFlatHand);
    this.bladeBadge.classList.toggle('flat', anyFlat);
    if (!st.cameraActive) {
      this.bladeBadge.textContent = 'MOUSE SWIPE';
    } else if (st.handsDetected === 2) {
      this.bladeBadge.textContent = anyFlat ? '⚔️ DUAL FLAT CHOP' : '2 HANDS';
    } else if (st.handsDetected === 1) {
      this.bladeBadge.textContent = anyFlat ? '⚔️ FLAT BLADE' : 'OPEN HAND';
    } else {
      this.bladeBadge.textContent = 'SHOW HAND';
    }

    st.rawMirroredHands.forEach((hand, idx) => {
      const col = idx === 1 ? '#f472b6' : hand.isFlat ? '#38bdf8' : '#facc15';
      this.handCtx.strokeStyle = col;
      this.handCtx.lineWidth = hand.isFlat ? 3 : 2;
      for (const [a, b] of HAND_EDGES) {
        const pa = hand.landmarks[a];
        const pb = hand.landmarks[b];
        this.handCtx.beginPath();
        this.handCtx.moveTo(pa.x * w, pa.y * h);
        this.handCtx.lineTo(pb.x * w, pb.y * h);
        this.handCtx.stroke();
      }
    });
  }

  private loop = (nowMs: number): void => {
    requestAnimationFrame(this.loop);

    try {
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
      this.lastFrameMs = nowMs;

      const w = window.innerWidth;
      const h = window.innerHeight;
      const aspect = w / Math.max(1, h);

      const tState = this.tracker.update(dt, nowMs, aspect);

      if (tState.slicesThisFrame.length > 0) {
        const maxSpd = Math.max(...tState.slicesThisFrame.map((s) => s.speed));
        if (maxSpd > 0.95) this.sfx.playWhoosh(maxSpd);
      }

      // Check chop collisions against all active fruits (including Chop-To-Play menu fruits!)
      for (const seg of tState.slicesThisFrame) {
        for (const f of this.fruits) {
          if (f.sliced) continue;
          const hit = this.stage.testSliceHit(f, seg);
          if (!hit) continue;

          f.sliced = true;
          this.stage.sliceFruitVisual(hit, seg);

          // Menu chop-to-play trigger!
          if (f.menuAction) {
            this.sfx.playSlice(true);
            const action = f.menuAction;
            window.setTimeout(() => {
              if (action === 'classic') this.startMatch('classic');
              else if (action === 'zen') this.startMatch('zen');
              else if (action === 'rematch') this.startMatch(this.mode);
              else this.enterMenu();
            }, 340);
            continue;
          }

          // Bomb hit in Classic mode!
          if (f.kind === 'bomb') {
            this.sfx.playBombBoom();
            this.stage.spawnLabel(hit.hitX, hit.hitY, 'BOOM!! 💣', '#ff3b30', 1.5);
            this.triggerGameOver('bomb');
            break;
          }

          // Juicy Fruit Score + Exact-Center Perfect Split Bonus!
          const spec = FRUIT_SPECS[f.kind];
          const isPerfectSplit = hit.centerDistRatio < 0.22;
          const pts = spec.points + (isPerfectSplit ? 10 : 0);
          this.score += pts;
          this.slicedCount += 1;

          // Combo sweep accumulator
          this.comboCount += 1;
          this.comboWindow = 0.28;
          this.comboAnchor = { x: hit.hitX, y: hit.hitY };

          this.sfx.playSlice(isPerfectSplit);
          this.stage.spawnLabel(
            hit.hitX,
            hit.hitY - 12,
            isPerfectSplit ? `PERFECT SPLIT! +${pts}` : `+${pts}`,
            isPerfectSplit ? '#fde047' : spec.fleshColor,
            isPerfectSplit ? 1.12 : 0.92
          );

          if (this.score > this.bestScore) {
            this.bestScore = this.score;
            localStorage.setItem(BEST_SCORE_KEY, String(this.bestScore));
          }
          this.updateHud();
        }
      }

      // Resolve multi-fruit chop combos!
      if (this.comboWindow > 0) {
        this.comboWindow -= dt;
        if (this.comboWindow <= 0) {
          if (this.comboCount >= 3) {
            const bonus = this.comboCount * 20;
            this.score += bonus;
            this.maxCombo = Math.max(this.maxCombo, this.comboCount);
            if (this.score > this.bestScore) {
              this.bestScore = this.score;
              localStorage.setItem(BEST_SCORE_KEY, String(this.bestScore));
            }
            this.sfx.playCombo(this.comboCount);
            this.stage.spawnLabel(
              this.comboAnchor.x,
              Math.max(120, this.comboAnchor.y - 45),
              `🔥 ${this.comboCount}x FRUIT COMBO! +${bonus}`,
              '#facc15',
              1.35
            );
            this.hudComboPill.classList.remove('hidden');
            this.hudComboPill.querySelector('.value')!.textContent = `${this.comboCount}x CHOP!`;
            this.updateHud();
          }
          this.comboCount = 0;
        }
      }

      // Update fruit physics
      this.updateFruits(dt, w, h);

      // Render Dojo & Hand PiP
      this.stage.render(dt, this.fruits, tState.blades);
      this.drawHandPiP();
    } catch (err) {
      console.error('ChopFruity frame recovered:', err);
    }
  };

  private updateFruits(dt: number, w: number, h: number): void {
    if (this.phase === 'menu' || this.phase === 'gameover') {
      // Gentle bobbing & spinning for chop-to-play menu fruits
      for (const f of this.fruits) {
        if (f.sliced) continue;
        f.rot += f.vRot * dt;
      }
      return;
    }

    // Active Gameplay
    this.elapsedPlay += dt;

    if (this.mode === 'zen') {
      this.zenTimeLeft = Math.max(0, this.zenTimeLeft - dt);
      this.hudTimer.textContent = `${Math.ceil(this.zenTimeLeft)}s`;
      if (this.zenTimeLeft <= 0) {
        this.sfx.playGong();
        this.triggerGameOver('time');
        return;
      }
    }

    this.waveTimer -= dt;
    if (this.waveTimer <= 0) {
      this.spawnFruitWave();
      const pace = Math.max(1.15, 2.35 - this.elapsedPlay * 0.018);
      this.waveTimer = this.mode === 'zen' ? Math.max(0.95, pace * 0.8) : pace;
    }

    const gravity = 310;
    for (let i = this.fruits.length - 1; i >= 0; i--) {
      const f = this.fruits[i];
      if (f.sliced) {
        this.fruits.splice(i, 1);
        continue;
      }

      f.vy += gravity * dt;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.rot += f.vRot * dt;
      // Gently scale closer toward you until reaching big prime chopping size (~1.12x)
      f.depth = Math.min(1.14, f.depth + f.vDepth * dt);

      // Keep fruits nicely inside horizontal walls with a soft bounce
      const margin = 65;
      if (f.x < margin && f.vx < 0) f.vx *= -0.7;
      if (f.x > w - margin && f.vx > 0) f.vx *= -0.7;

      // Dropped off bottom of screen
      if (f.y > h + 130 && f.vy > 0) {
        this.fruits.splice(i, 1);
        if (this.mode === 'classic' && f.kind !== 'bomb') {
          this.lives -= 1;
          this.sfx.playMiss();
          this.stage.spawnLabel(Math.max(80, Math.min(w - 80, f.x)), h - 70, 'MISSED! ✖️', '#ef4444', 1.0);
          this.updateHud();
          if (this.lives <= 0) {
            this.triggerGameOver('lives');
            return;
          }
        }
      }
    }
  }
}

new ChopFruityApp();
