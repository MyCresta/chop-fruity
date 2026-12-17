export type GameMode = 'classic' | 'timed' | 'zen';
export type InputSource = 'webcam' | 'mouse';

export interface TrailPoint {
  x: number; // 0..1 normalized screen coords
  y: number;
  t: number; // timestamp seconds
  speed: number;
  flat: boolean;
}

export interface ChopBlade {
  id: number; // 0 = Right/Mouse (cyan-gold), 1 = Left (magenta-gold)
  handedness: 'Left' | 'Right' | 'Mouse';
  x: number;
  y: number;
  /** Physical blade orientation angle (wrist -> fingertips) in radians */
  handAngle: number;
  /** Motion sweep speed in screen-heights/sec */
  speed: number;
  /** True when fingers are extended flat like a karate-chop blade */
  isFlatHand: boolean;
  /** True when moving fast enough to slice */
  isChopping: boolean;
  trail: TrailPoint[];
}

export interface SliceSegment {
  bladeId: number;
  x1: number; // normalized 0..1
  y1: number;
  x2: number;
  y2: number;
  /** True screen-space angle in radians (aspect-ratio corrected!) */
  screenAngle: number;
  speed: number;
  isFlatHand: boolean;
}

export interface ChopTrackerState {
  source: InputSource;
  ready: boolean;
  cameraActive: boolean;
  handsDetected: number;
  blades: ChopBlade[];
  /** Fresh slicing segments produced on this exact frame */
  slicesThisFrame: SliceSegment[];
  rawMirroredHands: Array<{
    handedness: 'Left' | 'Right';
    isFlat: boolean;
    landmarks: Array<{ x: number; y: number }>;
  }>;
  error: string | null;
  statusText: string;
}
