/**
 * Frontier Motion Smash — Unified Camera & MediaPipe Vision Manager
 *
 * Single owner of getUserMedia + lazy MediaPipe Pose/HandLandmarker loading
 * with automatic GPU -> CPU fallback across all pages.
 */
import { PoseOneEuroFilter } from "./engine.js";

const MP_VERSION = "0.10.14";
const MP_BUNDLE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/vision_bundle.mjs`;
const MP_WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`;
const MODEL_URLS = {
  pose: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
  hands: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
};

export class VisionManager {
  constructor(videoEl) {
    this.video = videoEl;
    this.stream = null;
    this.active = false;
    this.delegate = null;
    this.lastVideoTime = -1;
    this._vision = null;
    this._fileset = null;
    this._models = { pose: null, hands: null };
    this.bodyFilter = new PoseOneEuroFilter(1.4, 0.08);
  }

  async ensureCamera() {
    if (this.active) return true;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Camera API unavailable in this browser/context.");
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60 } },
      audio: false,
    });
    this.video.srcObject = this.stream;
    this.video.muted = true;
    this.video.setAttribute("playsinline", "");
    this.video.setAttribute("webkit-playsinline", "");
    await this.video.play();
    this.active = true;
    this.lastVideoTime = -1;
    return true;
  }

  async ensureModel(kind /* "pose" | "hands" */) {
    if (this._models[kind]) return this._models[kind];
    if (!this._vision) {
      this._vision = await import(MP_BUNDLE);
      this._fileset = await this._vision.FilesetResolver.forVisionTasks(MP_WASM);
    }
    const cls = kind === "pose" ? this._vision.PoseLandmarker : this._vision.HandLandmarker;
    const makeOpts = (delegate) => ({
      baseOptions: { modelAssetPath: MODEL_URLS[kind], delegate },
      runningMode: "VIDEO",
      ...(kind === "pose" ? { numPoses: 1 } : { numHands: 2 }),
    });
    let inst;
    try {
      inst = await cls.createFromOptions(this._fileset, makeOpts("GPU"));
      this.delegate = "GPU";
    } catch {
      inst = await cls.createFromOptions(this._fileset, makeOpts("CPU"));
      this.delegate = "CPU";
    }
    this._models[kind] = inst;
    return inst;
  }

  detectFrame(kind, nowMs) {
    if (!this.active || !this.video || this.video.readyState < 2 || this.video.videoWidth === 0) {
      return null;
    }
    if (this.video.currentTime === this.lastVideoTime) return null;
    this.lastVideoTime = this.video.currentTime;
    const model = this._models[kind];
    if (!model) return null;
    const t0 = performance.now();
    const res = model.detectForVideo(this.video, t0);
    const ms = performance.now() - t0;
    if (kind === "pose") {
      const raw = res.landmarks && res.landmarks[0];
      const landmarks = raw ? this.bodyFilter.apply(raw, nowMs) : null;
      return { kind: "pose", landmarks, raw, ms };
    }
    const hands = res.landmarks || [];
    const handednesses = res.handednesses || res.handedness || [];
    return { kind: "hands", hands, handednesses, ms };
  }

  stopCamera() {
    this.active = false;
    this.lastVideoTime = -1;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.video) this.video.srcObject = null;
    this.bodyFilter.reset();
  }

  dispose() {
    this.stopCamera();
    for (const k of ["pose", "hands"]) {
      if (this._models[k]) {
        try { this._models[k].close(); } catch {}
        this._models[k] = null;
      }
    }
  }
}
