import * as THREE from 'three';
import { ChopTracker } from './chopTracker';
import {
  Dojo3DStage,
  FRUIT_SPECS,
  type FlyingFruit3D,
  PLAYABLE_FRUITS,
} from './dojo3D';
import { DojoSoundFx } from './soundFx';
import { type GameMode } from './types';

type AppPhase = 'menu' | 'playing' | 'gameover';

const MODES = { classic: 'Classic', timed: 'Timed', zen: 'Zen' } as const;

function bestKey(mode: GameMode): string {
  return `chop_fruity_best_${mode}_v2`;
}

// Arm + Hand Blade edges (indices 0=shoulder, 1=elbow, 2=wrist, 3=index, 4=pinky)
const ARM_BLADE_EDGES: Array<[number, number]> = [
  [0, 1],
  [1, 2],
  [2, 3],
  [2, 4],
  [3, 4],
];

class ChopFruityApp {
  private readonly stageContainer = document.getElementById('stage-container')!;
  private readonly fxCanvas = document.getElementById('fx-canvas') as HTMLCanvasElement;
  private readonly stage: Dojo3DStage;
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
  private timeLeft = 60;
  private protectedUntil = 0;
  private menuUnlockMs = 0;
  private waveTimer = 0.7;
  private elapsedPlay = 0;
  private nextUid = 1;
  private bobTime = 0;

  // Per-sweep combo tracking (multiple fruits sliced within 300ms!)
  private comboCount = 0;
  private comboWindow = 0;
  private comboAnchor = { x: 0, y: 0 };

  private fruits: FlyingFruit3D[] = [];
  private lastFrameMs = performance.now();

  constructor() {
    this.stage = new Dojo3DStage(this.stageContainer, this.fxCanvas);
    this.refreshRecords();

    this.bindUI();
    this.spawnMenuFruits();

    requestAnimationFrame(this.loop);
  }

  private refreshRecords(): void {
    for (const mode of Object.keys(MODES) as GameMode[]) {
      const best = Number(localStorage.getItem(bestKey(mode)) || 0);
      document.getElementById(`best-${mode}`)!.textContent = String(best);
      if (mode === this.mode) this.bestScore = best;
    }
    this.hudBest.textContent = String(this.bestScore);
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

    for (const mode of Object.keys(MODES) as GameMode[]) {
      document.getElementById(`btn-start-${mode}`)!.addEventListener('click', () => this.startMatch(mode));
    }

    // Mouse / Touch swiping directly on 3D stage
    const toNorm = (e: PointerEvent) => ({
      x: e.clientX / Math.max(1, window.innerWidth),
      y: e.clientY / Math.max(1, window.innerHeight),
    });

    this.stageContainer.addEventListener('pointerdown', (e) => {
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

  private clearActiveFruits(): void {
    for (const f of this.fruits) {
      this.stage.removeFruitFromScene(f);
    }
    this.fruits = [];
  }

  private spawnMenuFruits(): void {
    this.clearActiveFruits();

    const makeMenuFruit = (
      kind: 'watermelon' | 'pineapple' | 'orange',
      x: number,
      y: number,
      action: GameMode,
      label: string
    ): FlyingFruit3D => {
      const mesh = this.stage.createFruitMesh(kind);
      mesh.position.set(x, y, 0.7);
      const fruit: FlyingFruit3D = {
        uid: this.nextUid++,
        kind,
        mesh,
        vel: new THREE.Vector3(),
        rotVel: new THREE.Vector3(0.4, action === 'zen' ? -1.1 : 1.1, 0.25),
        sliced: false,
        menuAction: action,
        menuLabel: label,
        baseY: y,
      };
      this.stage.addFruitToScene(fruit);
      return fruit;
    };

    this.fruits = [
      makeMenuFruit('watermelon', -1.65, 0.42, 'classic', 'CLASSIC'),
      makeMenuFruit('orange', 0, 0.42, 'timed', 'TIMED'),
      makeMenuFruit('pineapple', 1.65, 0.42, 'zen', 'ZEN'),
    ];
  }

  private spawnGameOverFruits(): void {
    this.clearActiveFruits();
    const makeMenuFruit = (
      kind: 'watermelon' | 'orange',
      x: number,
      y: number,
      action: 'rematch' | 'menu',
      label: string
    ): FlyingFruit3D => {
      const mesh = this.stage.createFruitMesh(kind);
      mesh.position.set(x, y, 0.7);
      const fruit: FlyingFruit3D = {
        uid: this.nextUid++,
        kind,
        mesh,
        vel: new THREE.Vector3(),
        rotVel: new THREE.Vector3(0.45, action === 'menu' ? -1.15 : 1.15, 0.2),
        sliced: false,
        menuAction: action,
        menuLabel: label,
        baseY: y,
      };
      this.stage.addFruitToScene(fruit);
      return fruit;
    };

    this.fruits = [
      makeMenuFruit('watermelon', -1.2, 0.45, 'rematch', 'CHOP FOR REMATCH! 🍉'),
      makeMenuFruit('orange', 1.2, 0.45, 'menu', 'CHOP FOR MENU 🍊'),
    ];
  }

  private enterMenu(): void {
    this.phase = 'menu';
    this.breakCombo();
    this.stage.clearEffects();
    this.refreshRecords();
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
    this.refreshRecords();
    this.protectedUntil = 0;
    this.hudLives.classList.remove('protected');
    this.stage.clearEffects();
    this.hudComboPill.classList.add('hidden');
    this.phase = 'playing';
    this.score = 0;
    this.slicedCount = 0;
    this.maxCombo = 0;
    this.lives = 3;
    this.timeLeft = 60;
    this.elapsedPlay = 0;
    this.waveTimer = 0.55;
    this.comboCount = 0;
    this.comboWindow = 0;
    this.clearActiveFruits();

    this.titleBanner.classList.add('hidden');
    this.gameoverBanner.classList.add('hidden');
    this.hudModeBadge.classList.remove('hidden');
    this.hudModeBadge.textContent = MODES[mode].toUpperCase();
    this.hudTimer.classList.toggle('hidden', mode === 'classic');
    this.hudLives.classList.toggle('hidden', mode !== 'classic');
    this.btnMenu.classList.remove('hidden');

    this.sfx.playGong();
    this.updateHud();
  }

  private breakCombo(): void {
    this.comboCount = 0;
    this.comboWindow = 0;
    this.hudComboPill.classList.add('hidden');
  }

  private loseLife(reason: 'BOMB' | 'MISS', x: number, y: number): void {
    if (this.elapsedPlay < this.protectedUntil) return;
    this.protectedUntil = this.elapsedPlay + 1.2;
    this.lives--;
    this.breakCombo();
    this.stage.spawnLabel(x, y, `${reason}  −1 LIFE`, '#ff665b', 1.1);
    this.updateHud();
    if (this.lives === 0) this.triggerGameOver('lives');
  }

  private triggerGameOver(reason: 'lives' | 'time'): void {
    this.phase = 'gameover';
    this.menuUnlockMs = performance.now() + 900;
    this.breakCombo();
    this.hudModeBadge.classList.add('hidden');
    this.hudTimer.classList.add('hidden');
    this.hudLives.classList.add('hidden');
    // Timed scores can go down. Only completed rounds count as records.
    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      localStorage.setItem(bestKey(this.mode), String(this.score));
    }
    this.refreshRecords();
    this.goRibbon.textContent = MODES[this.mode].toUpperCase();
    this.goRibbon.classList.toggle('danger', reason !== 'time');
    this.goTitle.textContent = reason === 'time' ? 'TIME UP!' : 'OUT OF LIVES';
    this.goScore.textContent = String(this.score);
    this.goSliced.textContent = String(this.slicedCount);
    this.goCombo.textContent = `x${this.maxCombo}`;
    this.goBest.textContent = String(this.bestScore);

    this.gameoverBanner.classList.remove('hidden');
    this.spawnGameOverFruits();
  }

  /**
   * Launch 3D fruits from deep inside the dojo (z = -14) flying slowly TOWARD YOU into the prime chop zone!
   */
  private spawnFruitWave(): void {
    const diff = Math.min(1, this.elapsedPlay / 55);
    // Use separate flight paths and space out bomb waves.
    const lanes = [-2.25, -0.75, 0.75, 2.25];
    const count = this.mode === 'zen' ? 2 + Math.floor(Math.random() * 2)
      : 2 + Math.floor(Math.random() * (1 + diff * 1.99));
    const withBomb = this.mode !== 'zen' && this.elapsedPlay > 4.5 &&
      !this.fruits.some((f) => f.kind === 'bomb' && !f.sliced && f.mesh.position.z < -2) &&
      Math.random() < 0.42 + diff * 0.35;
    const flightSec = 3.25 - diff * 0.55 + Math.random() * 0.2;

    for (let i = 0; i < count; i++) {
      const isBomb = withBomb && i === 0;
      const kind = isBomb
        ? 'bomb'
        : PLAYABLE_FRUITS[Math.floor(Math.random() * PLAYABLE_FRUITS.length)];

      const mesh = this.stage.createFruitMesh(kind);

      // Start deep down the 3D dojo hall and glide slowly toward the camera!
      const lane = lanes.splice(Math.floor(Math.random() * lanes.length), 1)[0];
      const targetX = lane * Math.min(1, window.innerWidth / window.innerHeight * 0.8);
      const targetY = 0.95 + Math.random() * 1.3;
      const targetZ = 0.5;
      const startZ = -13.5;
      const startX = targetX * 2.65;
      const startY = -0.3 + Math.random() * 0.7;
      const gravity = 2.05;

      const vz = (targetZ - startZ) / flightSec;
      const vx = (targetX - startX) / flightSec;
      // Solve y(T) = startY + vy*T - 0.5*g*T^2 = targetY
      const vy = (targetY - startY + 0.5 * gravity * flightSec * flightSec) / flightSec;

      mesh.position.set(startX, startY, startZ);
      mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);

      const fruit: FlyingFruit3D = {
        uid: this.nextUid++,
        kind,
        mesh,
        vel: new THREE.Vector3(vx, vy, vz),
        rotVel: new THREE.Vector3(
          (Math.random() - 0.5) * 2.8,
          (Math.random() - 0.5) * 3.0,
          (Math.random() - 0.5) * 2.4
        ),
        sliced: false,
      };

      this.stage.addFruitToScene(fruit);
      this.fruits.push(fruit);
    }
  }

  private updateHud(): void {
    this.hudScore.textContent = String(this.score);
    this.hudBest.textContent = String(this.bestScore);
    this.hudLives.textContent = `LIVES ${this.lives} / 3`;
    this.hudTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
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
      this.handCtx.lineWidth = 3.2;
      this.handCtx.lineCap = 'round';
      for (const [a, b] of ARM_BLADE_EDGES) {
        const pa = hand.landmarks[a];
        const pb = hand.landmarks[b];
        if (!pa || !pb) continue;
        this.handCtx.beginPath();
        this.handCtx.moveTo(pa.x * w, pa.y * h);
        this.handCtx.lineTo(pb.x * w, pb.y * h);
        this.handCtx.stroke();
      }
      // Highlight chopping hand blade tip
      const idxPt = hand.landmarks[3];
      if (idxPt) {
        this.handCtx.fillStyle = '#ffffff';
        this.handCtx.beginPath();
        this.handCtx.arc(idxPt.x * w, idxPt.y * h, 5, 0, Math.PI * 2);
        this.handCtx.fill();
      }
    });
  }

  private loop = (nowMs: number): void => {
    requestAnimationFrame(this.loop);

    try {
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
      this.lastFrameMs = nowMs;
      this.bobTime += dt;

      const w = window.innerWidth;
      const h = window.innerHeight;
      const aspect = w / Math.max(1, h);

      const tState = this.tracker.update(dt, nowMs, aspect);

      if (tState.slicesThisFrame.length > 0) {
        const maxSpd = Math.max(...tState.slicesThisFrame.map((s) => s.speed));
        if (maxSpd > 0.95) this.sfx.playWhoosh(maxSpd);
      }

      // Resolve contacts in stroke order so the result does not depend on spawn order.
      segments: for (const seg of tState.slicesThisFrame) {
        if (this.phase !== 'playing' && nowMs < this.menuUnlockMs) break;
        const hits = this.fruits
          .map((fruit) => this.stage.testSliceHit(fruit, seg))
          .filter((hit) => hit !== null);
        const along = (hit: typeof hits[number]) =>
          hit.screenX * (seg.x2 - seg.x1) * w + hit.screenY * (seg.y2 - seg.y1) * h;
        for (const hit of hits.sort((a, b) => along(a) - along(b))) {
          const f = hit.fruit;

          f.sliced = true;
          this.stage.sliceFruit3D(hit, seg);

          if (f.menuAction) {
            this.sfx.playSlice(true);
            const action = f.menuAction;
            this.menuUnlockMs = nowMs + 380;
            window.setTimeout(() => {
              if (this.phase === 'playing') return;
              if (action === 'rematch') this.startMatch(this.mode);
              else if (action === 'menu') this.enterMenu();
              else this.startMatch(action);
            }, 380);
            break segments;
          }

          if (f.kind === 'bomb') {
            this.sfx.playBombBoom();
            this.breakCombo();
            if (this.mode === 'classic') {
              this.loseLife('BOMB', hit.screenX, hit.screenY);
              if (this.phase === 'gameover') break segments;
            } else {
              this.score = Math.max(0, this.score - 50);
              this.stage.spawnLabel(hit.screenX, hit.screenY, 'BOMB  −50', '#ff665b', 1.1);
              this.updateHud();
            }
            // The bomb stops this stroke before it can earn another combo.
            break;
          }

          const spec = FRUIT_SPECS[f.kind];
          const isPerfectSplit = hit.centerDistRatio < 0.24;
          const pts = spec.points + (isPerfectSplit ? 10 : 0);
          this.score += pts;
          this.slicedCount += 1;

          this.comboCount += 1;
          this.comboWindow = 0.3;
          this.comboAnchor = { x: hit.screenX, y: hit.screenY };

          this.sfx.playSlice(isPerfectSplit);
          this.stage.spawnLabel(
            hit.screenX,
            hit.screenY - 12,
            isPerfectSplit ? `PERFECT SPLIT! +${pts}` : `+${pts}`,
            isPerfectSplit ? '#fde047' : spec.fleshHex,
            isPerfectSplit ? 1.12 : 0.92
          );

          this.updateHud();
        }
      }

      // Multi-fruit chop combos
      if (this.comboWindow > 0) {
        this.comboWindow -= dt;
        if (this.mode !== 'classic' && this.timeLeft <= dt) this.comboWindow = 0;
        if (this.comboWindow <= 0) {
          if (this.comboCount >= 2) {
            const bonus = (this.comboCount - 1) * 15;
            this.score += bonus;
            this.maxCombo = Math.max(this.maxCombo, this.comboCount);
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

      this.updateFruits3D(dt);
      this.stage.render(dt, this.fruits, tState.blades);
      this.drawHandPiP();
    } catch (err) {
      console.error('ChopFruity 3D frame recovered:', err);
    }
  };

  private updateFruits3D(dt: number): void {
    if (this.phase === 'menu' || this.phase === 'gameover') {
      for (const f of this.fruits) {
        if (f.sliced) continue;
        f.mesh.rotation.x += f.rotVel.x * dt;
        f.mesh.rotation.y += f.rotVel.y * dt;
        f.mesh.rotation.z += f.rotVel.z * dt;
        if (f.baseY !== undefined) {
          f.mesh.position.y = f.baseY + Math.sin(this.bobTime * 2.2 + f.uid) * 0.1;
        }
      }
      return;
    }

    this.elapsedPlay += dt;
    this.hudLives.classList.toggle('protected', this.elapsedPlay < this.protectedUntil);

    if (this.mode !== 'classic') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      this.hudTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.timeLeft <= 0) {
        this.sfx.playGong();
        this.triggerGameOver('time');
        return;
      }
    }

    this.waveTimer -= dt;
    if (this.waveTimer <= 0) {
      this.spawnFruitWave();
      const pace = Math.max(1.25, 2.5 - this.elapsedPlay * 0.018);
      this.waveTimer = this.mode === 'zen' ? Math.max(1.0, pace * 0.8) : pace;
    }

    const gravity = 2.05;
    for (let i = this.fruits.length - 1; i >= 0; i--) {
      const f = this.fruits[i];
      if (f.sliced) {
        this.fruits.splice(i, 1);
        continue;
      }

      f.vel.y -= gravity * dt;
      f.mesh.position.addScaledVector(f.vel, dt);
      f.mesh.rotation.x += f.rotVel.x * dt;
      f.mesh.rotation.y += f.rotVel.y * dt;
      f.mesh.rotation.z += f.rotVel.z * dt;

      // Fruit flew right past you (z > 4.6) or fell below the floor (y < -2.2) without being chopped!
      if (f.mesh.position.z > 4.6 || f.mesh.position.y < -2.2) {
        const proj = this.stage.projectFruit(f);
        this.stage.removeFruitFromScene(f);
        this.fruits.splice(i, 1);

        if (this.mode === 'classic' && f.kind !== 'bomb') {
          if (this.elapsedPlay >= this.protectedUntil) {
            this.sfx.playMiss();
            const x = proj.visible ? proj.x : window.innerWidth * 0.5;
            this.loseLife('MISS', x, window.innerHeight - 85);
            if (this.lives === 0) return;
          }
        }
      }
    }
  }
}

new ChopFruityApp();
