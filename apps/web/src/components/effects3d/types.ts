/** Shared types for the optional 3D effects. */

/** "3d": effects may run. "flat": render the plain version. */
export type EffectsMode = "3d" | "flat";

/** Why the flat version was chosen (handy in the console while testing). */
export type FlatReason =
  | "server"          // first render / server render: always flat so the page hydrates cleanly
  | "user-off"        // the person switched effects off (setEffects3d("off"))
  | "reduced-motion"  // prefers-reduced-motion: reduce
  | "lite-mode"       // <html data-lite="1">: Data Saver or a 2G link (set by NetworkMode)
  | "save-data"       // navigator.connection.saveData
  | "slow-network"    // navigator.connection.effectiveType is 2g / slow-2g
  | "low-memory"      // navigator.deviceMemory <= 2 GB
  | "few-cores"       // navigator.hardwareConcurrency <= 2
  | "no-webgl";       // a WebGL context cannot be created

export interface Capability {
  /** Use this to decide between the 3D and the flat version. */
  mode: EffectsMode;
  /** False until the browser has been checked (server render and first client render). While false, mode is always "flat". */
  ready: boolean;
  /** A WebGL context can be created (needed by WebGL scenes; Card3D follows `mode` too so the app stays consistent). */
  webgl: boolean;
  /** Empty when mode is "3d". */
  reasons: FlatReason[];
}

/** Props every scene given to <Scene3D load={...}> receives. */
export interface SceneProps {
  /** True while the scene is off screen or the tab is hidden: stop your render loop (cancelAnimationFrame) and start it again when this turns false. */
  paused: boolean;
  /** Device pixel ratio to render at, already capped by <Scene3D maxDpr>. */
  dpr: number;
}
