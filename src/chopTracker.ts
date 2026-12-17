import {
  FilesetResolver,
  PoseLandmarker,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision';
import {
  type ChopBlade,
  type ChopTrackerState,
  type InputSource,
  type SliceSegment,
  type TrailPoint,
} from './types';

// MediaPipe Pose landmark indices for ultra-reliable blur-proof dual-arm/hand blade tracking
const LM = {
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_PINKY: 17,
  RIGHT_PINKY: 18,
  LEFT_INDEX: 19,
  RIGHT_INDEX: 20,
} as const;

interface BladeSlot {
  active: boolean;
  lastSeenMs: number;
  handedness: 'Left' | 'Right';
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  handAngle: number;
  speed: number;
  isFlatHand: boolean;
  trail: TrailPoint[];
}

const CHOP_SPEED_MIN = 0.24; // Responsive threshold so medium & fast chops always register!
const TRAIL_LIFETIME_SEC = 0.22;
const DROPOUT_GRACE_MS = 240;

export class ChopTracker {
  private landmarker: PoseLandmarker | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private initializing = false;
  private activeDelegate: 'GPU' | 'CPU' = 'GPU';
  private lastVideoTime = -1;
  private lastInferMs = 0;
  private hasNewVideoFrame = false;
  private vfcHandle: number | null = null;
  private slowGpuFrames = 0;
  private lastTs = 0;
  private consecutiveErrors = 0;

  private source: InputSource = 'webcam';

  // Mouse/Touch swipe blade
  private mouseDown = false;
  private mousePos = { x: 0.5, y: 0.5 };
  private mousePrev = { x: 0.5, y: 0.5 };
  private mouseTrail: TrailPoint[] = [];
  private mouseSpeed = 0;
  private mouseAngle = 0;
  private hasMouseMoved = false;

  private slots: [BladeSlot, BladeSlot] = [
    this.createSlot('Right'),
    this.createSlot('Left'),
  ];

  private state: ChopTrackerState = {
    source: 'webcam',
    ready: false,
    cameraActive: false,
    handsDetected: 0,
    blades: [],
    slicesThisFrame: [],
    rawMirroredHands: [],
    error: null,
    statusText: 'Enable webcam to chop with both arms & hands — or swipe with mouse!',
  };

  private createSlot(handedness: 'Left' | 'Right'): BladeSlot {
    return {
      active: false,
      lastSeenMs: 0,
      handedness,
      x: 0.5,
      y: 0.5,
      prevX: 0.5,
      prevY: 0.5,
      handAngle: -Math.PI / 2,
      speed: 0,
      isFlatHand: true,
      trail: [],
    };
  }

  public getState(): ChopTrackerState {
    return this.state;
  }

  public getSource(): InputSource {
    return this.source;
  }

  public setSource(source: InputSource): void {
    this.source = source;
    this.state.source = source;
    if (source === 'mouse') {
      this.state.ready = true;
      this.state.error = null;
      this.state.statusText = 'Mouse / Touch Swipe Mode — hold click & slash!';
    } else {
      this.state.statusText = this.state.cameraActive
        ? 'Blur-proof dual-arm chop tracking live!'
        : 'Camera off — enable webcam or use Mouse Swipe';
    }
  }

  public onPointerDown(nx: number, ny: number): void {
    this.mouseDown = true;
    this.mousePos = { x: clamp(nx, 0, 1), y: clamp(ny, 0, 1) };
    this.mousePrev = { ...this.mousePos };
    this.mouseTrail = [];
    this.hasMouseMoved = false;
  }

  public onPointerMove(nx: number, ny: number): void {
    this.mousePos = { x: clamp(nx, 0, 1), y: clamp(ny, 0, 1) };
    if (this.mouseDown) this.hasMouseMoved = true;
  }

  public onPointerUp(): void {
    this.mouseDown = false;
  }

  public async ensureModelLoaded(forceCpu = false): Promise<void> {
    if ((this.landmarker && !forceCpu) || this.initializing) return;
    this.initializing = true;
    this.state.statusText = forceCpu
      ? 'Switching Chop AI to safe CPU mode...'
      : 'Loading blur-proof Arm & Hand Chop AI...';

    try {
      if (this.landmarker) {
        try {
          this.landmarker.close();
        } catch {
          // ignore
        }
        this.landmarker = null;
      }

      const base = import.meta.env.BASE_URL;
      const vision = await FilesetResolver.forVisionTasks(`${base}wasm`);
      const build = async (delegate: 'GPU' | 'CPU') => {
        this.activeDelegate = delegate;
        return PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: `${base}models/pose_landmarker_lite.task`,
            delegate,
          },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.32,
          minPosePresenceConfidence: 0.32,
          minTrackingConfidence: 0.32,
        });
      };

      const isFirefox = /firefox/i.test(navigator.userAgent);
      if (forceCpu || isFirefox) {
        // Firefox's WebGL2 pipeline stalls intermittently when MediaPipe GPU delegate
        // shares the GPU with Three.js + live <video> uploads; WASM SIMD CPU runs ~8ms with zero freezes!
        this.landmarker = await build('CPU');
      } else {
        try {
          this.landmarker = await build('GPU');
        } catch {
          this.landmarker = await build('CPU');
        }
      }

      this.consecutiveErrors = 0;
      this.slowGpuFrames = 0;
      this.state.ready = true;
      this.state.error = null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.state.error = `Failed to load Chop AI: ${msg}`;
      this.state.statusText = this.state.error;
      throw err;
    } finally {
      this.initializing = false;
    }
  }

  public async startWebcam(videoEl: HTMLVideoElement): Promise<boolean> {
    this.videoEl = videoEl;
    this.source = 'webcam';
    this.state.source = 'webcam';
    this.state.error = null;
    this.state.statusText = 'Requesting 720p camera...';

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Webcam API unavailable in this browser.');
      }

      // PoseLandmarker internally downscales to 256x256 — requesting 640x360 @ 60fps
      // maximizes camera FPS, slashes motion blur, and makes MediaPipe inference 2.5x faster!
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 360 },
          frameRate: { ideal: 60 },
          facingMode: 'user',
        },
        audio: false,
      });

      this.stream = stream;
      videoEl.srcObject = stream;
      videoEl.playsInline = true;
      videoEl.muted = true;
      await videoEl.play();

      this.startVideoFramePump(videoEl);
      this.state.cameraActive = true;
      await this.ensureModelLoaded();
      this.state.statusText =
        this.activeDelegate === 'CPU'
          ? 'Dojo live (WASM SIMD)! Chop with both arms!'
          : 'Dojo live! Chop with both arms — works even from far back!';
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.state.cameraActive = false;
      this.state.error = msg;
      this.state.statusText = `Camera unavailable: ${msg}`;
      return false;
    }
  }

  private startVideoFramePump(videoEl: HTMLVideoElement): void {
    this.stopVideoFramePump();
    this.hasNewVideoFrame = true;
    const vAny = videoEl as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
    };
    if (typeof vAny.requestVideoFrameCallback === 'function') {
      const onFrame = () => {
        this.hasNewVideoFrame = true;
        if (this.videoEl === videoEl && this.stream) {
          this.vfcHandle = vAny.requestVideoFrameCallback!(onFrame);
        }
      };
      this.vfcHandle = vAny.requestVideoFrameCallback(onFrame);
    }
  }

  private stopVideoFramePump(): void {
    if (this.vfcHandle !== null && this.videoEl) {
      const vAny = this.videoEl as HTMLVideoElement & {
        cancelVideoFrameCallback?: (handle: number) => void;
      };
      if (typeof vAny.cancelVideoFrameCallback === 'function') {
        try {
          vAny.cancelVideoFrameCallback(this.vfcHandle);
        } catch {
          // ignore
        }
      }
    }
    this.vfcHandle = null;
    this.hasNewVideoFrame = false;
  }

  public stopWebcam(): void {
    this.stopVideoFramePump();
    if (this.stream) {
      for (const t of this.stream.getTracks()) t.stop();
      this.stream = null;
    }
    if (this.videoEl) this.videoEl.srcObject = null;
    this.state.cameraActive = false;
    this.state.handsDetected = 0;
    this.state.rawMirroredHands = [];
    this.slots[0].active = false;
    this.slots[1].active = false;
    this.slots[0].trail = [];
    this.slots[1].trail = [];
  }

  public update(dt: number, nowMs: number, aspect: number): ChopTrackerState {
    const nowSec = nowMs / 1000;
    const slices: SliceSegment[] = [];

    // Mouse / Touch swipe slicing always available
    this.pruneTrail(this.mouseTrail, nowSec);
    if (this.mouseDown && this.hasMouseMoved) {
      const dx = this.mousePos.x - this.mousePrev.x;
      const dy = this.mousePos.y - this.mousePrev.y;
      const pxDist = Math.hypot(dx * aspect, dy);
      this.mouseSpeed = pxDist / Math.max(dt, 0.008);
      if (pxDist > 0.004) {
        this.mouseAngle = Math.atan2(dy, dx * aspect);
        this.mouseTrail.push({
          x: this.mousePos.x,
          y: this.mousePos.y,
          t: nowSec,
          speed: this.mouseSpeed,
          flat: true,
        });
        if (this.mouseTrail.length > 18) this.mouseTrail.shift();

        if (this.mouseSpeed > 0.35) {
          slices.push({
            bladeId: 2,
            x1: this.mousePrev.x,
            y1: this.mousePrev.y,
            x2: this.mousePos.x,
            y2: this.mousePos.y,
            screenAngle: this.mouseAngle,
            speed: this.mouseSpeed,
            isFlatHand: true,
          });
        }
      }
      this.mousePrev = { ...this.mousePos };
    } else {
      this.mouseSpeed = Math.max(0, this.mouseSpeed - dt * 6);
    }

    // Blur-proof Pose-anchored Dual-Hand Blade Tracking (works at any distance & fast motion!)
    if (
      this.source === 'webcam' &&
      this.landmarker &&
      this.videoEl &&
      this.state.cameraActive &&
      this.videoEl.readyState >= 2 &&
      this.videoEl.videoWidth > 0 &&
      this.videoEl.videoHeight > 0
    ) {
      const vTime = this.videoEl.currentTime;
      const usesVfc = this.vfcHandle !== null;
      // On Firefox, videoEl.currentTime can occasionally stall on live MediaStreams.
      // Prefer requestVideoFrameCallback when available, with a 33ms fallback guard!
      const shouldInfer = usesVfc
        ? this.hasNewVideoFrame || nowMs - this.lastInferMs >= 45
        : vTime !== this.lastVideoTime || nowMs - this.lastInferMs >= 33;

      if (shouldInfer) {
        this.hasNewVideoFrame = false;
        this.lastVideoTime = vTime;
        this.lastInferMs = nowMs;
        const ts = Math.max(this.lastTs + 1, Math.floor(nowMs));
        this.lastTs = ts;

        try {
          const t0 = performance.now();
          const res = this.landmarker.detectForVideo(this.videoEl, ts);
          const inferMs = performance.now() - t0;
          this.consecutiveErrors = 0;

          // Auto-guard: only hot-swap to CPU on severe, sustained GPU stalls (>140ms for 25 straight frames)
          if (this.activeDelegate === 'GPU') {
            if (inferMs > 140) {
              this.slowGpuFrames += 1;
              if (this.slowGpuFrames >= 25) {
                this.slowGpuFrames = 0;
                console.warn(`GPU inference stalled (${inferMs.toFixed(0)}ms); switching to WASM SIMD CPU`);
                void this.ensureModelLoaded(true);
              }
            } else {
              this.slowGpuFrames = 0;
            }
          }

          this.state.rawMirroredHands = [];

          if (res.landmarks && res.landmarks.length > 0) {
            const lms = res.landmarks[0];
            let activeCount = 0;

            // Right hand blade (slot 0)
            const rSlice = this.updateArmBlade(
              this.slots[0],
              0,
              lms[LM.RIGHT_SHOULDER],
              lms[LM.RIGHT_ELBOW],
              lms[LM.RIGHT_WRIST],
              lms[LM.RIGHT_INDEX],
              lms[LM.RIGHT_PINKY],
              dt,
              nowMs,
              nowSec,
              aspect
            );
            if (rSlice) slices.push(rSlice);
            if (this.slots[0].active) activeCount++;

            // Left hand blade (slot 1)
            const lSlice = this.updateArmBlade(
              this.slots[1],
              1,
              lms[LM.LEFT_SHOULDER],
              lms[LM.LEFT_ELBOW],
              lms[LM.LEFT_WRIST],
              lms[LM.LEFT_INDEX],
              lms[LM.LEFT_PINKY],
              dt,
              nowMs,
              nowSec,
              aspect
            );
            if (lSlice) slices.push(lSlice);
            if (this.slots[1].active) activeCount++;

            this.state.handsDetected = activeCount;

            // Export arm+hand chains for PiP visualization
            for (const [label, indices, slot] of [
              ['Right', [LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW, LM.RIGHT_WRIST, LM.RIGHT_INDEX, LM.RIGHT_PINKY], this.slots[0]],
              ['Left', [LM.LEFT_SHOULDER, LM.LEFT_ELBOW, LM.LEFT_WRIST, LM.LEFT_INDEX, LM.LEFT_PINKY], this.slots[1]],
            ] as const) {
              if (slot.active) {
                this.state.rawMirroredHands.push({
                  handedness: label,
                  isFlat: slot.isFlatHand,
                  landmarks: indices.map((idx) => ({ x: 1 - lms[idx].x, y: lms[idx].y })),
                });
              }
            }

            this.state.statusText =
              activeCount === 2
                ? 'DUAL BLADE LOCKED! Slash across fruits with both arms!'
                : activeCount === 1
                  ? 'Blade locked! Swing your arm to chop!'
                  : 'Step into camera view and raise your hands!';
          } else {
            this.state.handsDetected = 0;
            this.state.statusText = 'Step into camera view — full-arm chop tracking ready!';
          }
        } catch (err) {
          this.consecutiveErrors += 1;
          console.warn('ChopTracker pose error:', err);
          if (this.consecutiveErrors >= 3 && this.activeDelegate === 'GPU') {
            void this.ensureModelLoaded(true);
          }
        }
      }
    }

    // Expire slots smoothly after dropout grace window
    const blades: ChopBlade[] = [];
    for (let s = 0; s < 2; s++) {
      const slot = this.slots[s];
      this.pruneTrail(slot.trail, nowSec);
      if (slot.active && nowMs - slot.lastSeenMs > DROPOUT_GRACE_MS) {
        slot.active = false;
        slot.speed = 0;
      }
      if (slot.active || slot.trail.length > 1) {
        blades.push({
          id: s,
          handedness: slot.handedness,
          x: slot.x,
          y: slot.y,
          handAngle: slot.handAngle,
          speed: slot.speed,
          isFlatHand: slot.isFlatHand,
          isChopping: slot.speed >= CHOP_SPEED_MIN,
          trail: slot.trail,
        });
      }
    }

    if (this.mouseDown || this.mouseTrail.length > 1) {
      blades.push({
        id: 2,
        handedness: 'Mouse',
        x: this.mousePos.x,
        y: this.mousePos.y,
        handAngle: this.mouseAngle,
        speed: this.mouseSpeed,
        isFlatHand: true,
        isChopping: this.mouseSpeed > 0.35,
        trail: this.mouseTrail,
      });
    }

    this.state.blades = blades;
    this.state.slicesThisFrame = slices;
    return this.state;
  }

  private updateArmBlade(
    slot: BladeSlot,
    slotId: number,
    shoulder: NormalizedLandmark,
    elbow: NormalizedLandmark,
    wrist: NormalizedLandmark,
    indexFinger: NormalizedLandmark,
    pinkyFinger: NormalizedLandmark,
    dt: number,
    nowMs: number,
    nowSec: number,
    aspect: number
  ): SliceSegment | null {
    const wristVis = wrist.visibility ?? 0.9;
    const tipVis = Math.max(indexFinger.visibility ?? 0, pinkyFinger.visibility ?? 0);
    // Require wrist cleanly visible inside/near camera frame
    if (wristVis < 0.25 || wrist.x < -0.1 || wrist.x > 1.1 || wrist.y < -0.1 || wrist.y > 1.15) {
      return null;
    }

    // Compute hand blade center (midpoint of wrist & fingertips if visible, else extrapolate along forearm!)
    let rawMx: number;
    let rawMy: number;
    if (tipVis > 0.25) {
      const tipX = (indexFinger.x + pinkyFinger.x) * 0.5;
      const tipY = (indexFinger.y + pinkyFinger.y) * 0.5;
      rawMx = 1 - (wrist.x * 0.35 + tipX * 0.65);
      rawMy = wrist.y * 0.35 + tipY * 0.65;
      slot.handAngle = Math.atan2(tipY - wrist.y, ((1 - tipX) - (1 - wrist.x)) * aspect);
    } else {
      // Smooth forearm extrapolation when fingers briefly blur mid-chop!
      const fx = wrist.x + (wrist.x - elbow.x) * 0.28;
      const fy = wrist.y + (wrist.y - elbow.y) * 0.28;
      rawMx = 1 - fx;
      rawMy = fy;
      slot.handAngle = Math.atan2(wrist.y - elbow.y, ((1 - wrist.x) - (1 - elbow.x)) * aspect);
    }

    // Remap comfortable play area [0.12..0.88] x [0.10..0.88] -> full screen [0..1]
    const targetX = clamp((rawMx - 0.12) / 0.76, 0.01, 0.99);
    const targetY = clamp((rawMy - 0.10) / 0.78, 0.01, 0.99);

    if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) return null;

    // Arm extension check: hand extended away from torso = crisp flat-hand karate chop ready!
    const reach = Math.hypot(wrist.x - shoulder.x, wrist.y - shoulder.y);
    slot.isFlatHand = reach > 0.12;
    slot.lastSeenMs = nowMs;

    if (!slot.active) {
      slot.x = targetX;
      slot.y = targetY;
      slot.prevX = targetX;
      slot.prevY = targetY;
      slot.speed = 0;
      slot.active = true;
      slot.trail = [{ x: targetX, y: targetY, t: nowSec, speed: 0, flat: slot.isFlatHand }];
      return null;
    }

    slot.prevX = slot.x;
    slot.prevY = slot.y;

    // Zero-lag fast-chop bypass: smooth when resting, almost instant (alpha -> 0.92) during fast chops!
    const rawDist = Math.hypot((targetX - slot.x) * aspect, targetY - slot.y);
    const rawVel = rawDist / Math.max(dt, 0.008);
    const alpha =
      rawDist > 0.045 || rawVel > 1.1
        ? 0.92
        : 1 - Math.exp(-(14 + Math.min(36, rawVel * 22)) * Math.max(dt, 0.008));

    slot.x += (targetX - slot.x) * alpha;
    slot.y += (targetY - slot.y) * alpha;

    // Slight forward lead during very fast swings to cancel ~1 frame of webcam pipeline latency!
    const dx = slot.x - slot.prevX;
    const dy = slot.y - slot.prevY;
    const stepDist = Math.hypot(dx * aspect, dy);
    slot.speed = stepDist / Math.max(dt, 0.008);

    const leadX = clamp(slot.x + dx * 0.25, 0.01, 0.99);
    const leadY = clamp(slot.y + dy * 0.25, 0.01, 0.99);

    slot.trail.push({
      x: leadX,
      y: leadY,
      t: nowSec,
      speed: slot.speed,
      flat: slot.isFlatHand,
    });
    if (slot.trail.length > 14) slot.trail.shift();

    if (slot.speed >= CHOP_SPEED_MIN && stepDist > 0.005) {
      return {
        bladeId: slotId,
        x1: slot.prevX,
        y1: slot.prevY,
        x2: leadX,
        y2: leadY,
        screenAngle: Math.atan2(dy, dx * aspect),
        speed: slot.speed,
        isFlatHand: slot.isFlatHand,
      };
    }

    return null;
  }

  private pruneTrail(trail: TrailPoint[], nowSec: number): void {
    while (trail.length > 0 && nowSec - trail[0].t > TRAIL_LIFETIME_SEC) {
      trail.shift();
    }
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
