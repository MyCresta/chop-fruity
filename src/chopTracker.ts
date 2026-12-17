import {
  FilesetResolver,
  HandLandmarker,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision';
import {
  type ChopBlade,
  type ChopTrackerState,
  type InputSource,
  type SliceSegment,
  type TrailPoint,
} from './types';

interface BladeSlot {
  active: boolean;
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

const CHOP_SPEED_MIN = 0.52; // Screen units per sec to register a crisp chop
const TRAIL_LIFETIME_SEC = 0.24;

export class ChopTracker {
  private landmarker: HandLandmarker | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private initializing = false;
  private activeDelegate: 'GPU' | 'CPU' = 'GPU';
  private lastVideoTime = -1;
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
    statusText: 'Enable webcam to chop with flat hands — or swipe with mouse!',
  };

  private createSlot(handedness: 'Left' | 'Right'): BladeSlot {
    return {
      active: false,
      handedness,
      x: 0.5,
      y: 0.5,
      prevX: 0.5,
      prevY: 0.5,
      handAngle: -Math.PI / 2,
      speed: 0,
      isFlatHand: false,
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
        ? 'Chop with flat hands! Both hands tracked.'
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
      ? 'Switching Hand AI to safe CPU mode...'
      : 'Loading MediaPipe Hand Chop AI...';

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
        return HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: `${base}models/hand_landmarker.task`,
            delegate,
          },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.45,
          minHandPresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });
      };

      if (forceCpu) {
        this.landmarker = await build('CPU');
      } else {
        try {
          this.landmarker = await build('GPU');
        } catch {
          this.landmarker = await build('CPU');
        }
      }

      this.consecutiveErrors = 0;
      this.state.ready = true;
      this.state.error = null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.state.error = `Failed to load Hand AI: ${msg}`;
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
    this.state.statusText = 'Requesting camera permission...';

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Webcam API unavailable in this browser.');
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          facingMode: 'user',
        },
        audio: false,
      });

      this.stream = stream;
      videoEl.srcObject = stream;
      videoEl.playsInline = true;
      videoEl.muted = true;
      await videoEl.play();

      this.state.cameraActive = true;
      await this.ensureModelLoaded();
      this.state.statusText = 'Dojo live! Chop with flat hands — both hands ready!';
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.state.cameraActive = false;
      this.state.error = msg;
      this.state.statusText = `Camera unavailable: ${msg}`;
      return false;
    }
  }

  public stopWebcam(): void {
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

    // Always allow mouse swipe slicing when pointer is held down (even alongside webcam!)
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
            bladeId: 0,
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

    // Webcam dual-hand karate chop detection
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
      if (vTime !== this.lastVideoTime) {
        this.lastVideoTime = vTime;
        const ts = Math.max(this.lastTs + 1, Math.floor(nowMs));
        this.lastTs = ts;

        try {
          const res = this.landmarker.detectForVideo(this.videoEl, ts);
          this.consecutiveErrors = 0;
          const count = Math.min(2, res.landmarks?.length ?? 0);
          this.state.handsDetected = count;
          this.state.rawMirroredHands = [];

          const seen = new Set<number>();

          for (let i = 0; i < count; i++) {
            const lms = res.landmarks[i];
            const rawLabel = res.handedness?.[i]?.[0]?.categoryName ?? (i === 0 ? 'Right' : 'Left');
            const userHand: 'Left' | 'Right' = rawLabel === 'Left' ? 'Right' : 'Left';
            let slotIdx = userHand === 'Right' ? 0 : 1;
            if (seen.has(slotIdx)) slotIdx = slotIdx === 0 ? 1 : 0;
            seen.add(slotIdx);

            const slice = this.updateSlot(this.slots[slotIdx], slotIdx, lms, userHand, dt, nowSec, aspect);
            if (slice) slices.push(slice);

            this.state.rawMirroredHands.push({
              handedness: userHand,
              isFlat: this.slots[slotIdx].isFlatHand,
              landmarks: lms.map((p) => ({ x: 1 - p.x, y: p.y })),
            });
          }

          for (let s = 0; s < 2; s++) {
            if (!seen.has(s)) {
              this.slots[s].active = false;
              this.slots[s].speed = 0;
            }
          }

          this.state.statusText =
            count === 0
              ? 'Hold up 1 or 2 flat hands and CHOP!'
              : count === 2
                ? 'DUAL KARATE CHOP ACTIVE! Slash with both hands!'
                : 'Flat-hand blade ready — chop across the fruits!';
        } catch (err) {
          this.consecutiveErrors += 1;
          console.warn('ChopTracker error:', err);
          if (this.consecutiveErrors >= 3 && this.activeDelegate === 'GPU') {
            void this.ensureModelLoaded(true);
          }
        }
      }
    }

    // Build active blade descriptors
    const blades: ChopBlade[] = [];
    for (let s = 0; s < 2; s++) {
      const slot = this.slots[s];
      this.pruneTrail(slot.trail, nowSec);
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

  private updateSlot(
    slot: BladeSlot,
    slotId: number,
    lms: NormalizedLandmark[],
    handedness: 'Left' | 'Right',
    dt: number,
    nowSec: number,
    aspect: number
  ): SliceSegment | null {
    const wrist = lms[0];
    const indexPip = lms[6];
    const indexTip = lms[8];
    const middleMcp = lms[9];
    const middlePip = lms[10];
    const middleTip = lms[12];
    const ringPip = lms[14];
    const ringTip = lms[16];

    // Use the karate-chop blade center (midpoint between knuckle & fingertip)
    const rawMx = 1 - (middleMcp.x * 0.45 + middleTip.x * 0.55);
    const rawMy = middleMcp.y * 0.45 + middleTip.y * 0.55;

    // Expand comfortable webcam active area [0.09..0.91] x [0.09..0.91] -> full screen [0..1]
    const targetX = clamp((rawMx - 0.09) / 0.82, 0.01, 0.99);
    const targetY = clamp((rawMy - 0.09) / 0.82, 0.01, 0.99);

    if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) return null;

    // Flat-hand check: fingers extended straight like a karate chop blade
    const d2 = (a: NormalizedLandmark, b: NormalizedLandmark) => Math.hypot(a.x - b.x, a.y - b.y);
    const indexOpen = d2(wrist, indexTip) > d2(wrist, indexPip) * 1.1;
    const middleOpen = d2(wrist, middleTip) > d2(wrist, middlePip) * 1.1;
    const ringOpen = d2(wrist, ringTip) > d2(wrist, ringPip) * 1.08;
    slot.isFlatHand = middleOpen && (indexOpen || ringOpen);

    // Physical blade angle from wrist -> middle fingertip
    const wMx = 1 - wrist.x;
    const tMx = 1 - middleTip.x;
    slot.handAngle = Math.atan2(middleTip.y - wrist.y, (tMx - wMx) * aspect);
    slot.handedness = handedness;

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

    // Low-latency velocity-adaptive smoothing so rapid chops stay razor-responsive!
    const rawDist = Math.hypot((targetX - slot.x) * aspect, targetY - slot.y);
    const rawVel = rawDist / Math.max(dt, 0.008);
    const cutoff = 12 + Math.min(42, rawVel * 18);
    const alpha = 1 - Math.exp(-cutoff * Math.max(dt, 0.008));

    slot.x += (targetX - slot.x) * alpha;
    slot.y += (targetY - slot.y) * alpha;

    const dx = slot.x - slot.prevX;
    const dy = slot.y - slot.prevY;
    const stepDist = Math.hypot(dx * aspect, dy);
    slot.speed = stepDist / Math.max(dt, 0.008);

    slot.trail.push({
      x: slot.x,
      y: slot.y,
      t: nowSec,
      speed: slot.speed,
      flat: slot.isFlatHand,
    });
    if (slot.trail.length > 16) slot.trail.shift();

    // Slightly easier chop threshold when holding a flat karate-chop hand!
    const threshold = slot.isFlatHand ? CHOP_SPEED_MIN * 0.82 : CHOP_SPEED_MIN * 1.15;
    if (slot.speed >= threshold && stepDist > 0.008) {
      return {
        bladeId: slotId,
        x1: slot.prevX,
        y1: slot.prevY,
        x2: slot.x,
        y2: slot.y,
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
