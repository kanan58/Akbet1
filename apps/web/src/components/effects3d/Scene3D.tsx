"use client";
import { Component, useEffect, useRef, useState, type ComponentType, type CSSProperties, type ReactNode } from "react";
import { useDeviceCapability } from "./useDeviceCapability";
import type { SceneProps } from "./types";

export interface Scene3DProps {
  /**
   * Loads the scene module: `() => import("./scenes/MyScene")`. The module's default export is the scene component (it receives SceneProps).
   * Define this function ONCE at module level (not inline in render), so the 3D library is fetched a single time and only when needed.
   */
  load: () => Promise<{ default: ComponentType<SceneProps> }>;
  /** The flat version: shown when 3D is off, while the scene is not ready (unless `loading` is given) and if the scene fails to load or crashes. */
  fallback: ReactNode;
  /** Optional placeholder while the scene loads. Defaults to `fallback`. */
  loading?: ReactNode;
  className?: string;
  style?: CSSProperties;
  /** Space reserved for the scene so the page does not jump when it loads. Default 16 / 9. */
  aspectRatio?: number | string;
  /** Start loading right away instead of when the scene is about to scroll into view. Default false. */
  eager?: boolean;
  /** Highest device pixel ratio the scene may use (lower = faster on weak GPUs). Default 1.5. */
  maxDpr?: number;
  /** Called once if the scene fails to load or throws while rendering. The fallback is shown. */
  onError?: (error: unknown) => void;
}

class SceneBoundary extends Component<{ fallback: ReactNode; onError?: (e: unknown) => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { this.props.onError?.(error); }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

/**
 * A lazy, optional home for a WebGL / three.js scene. Nothing is downloaded unless ALL of these hold:
 *   1. useDeviceCapability() says "3d" (WebGL present, not low-end, no reduced motion, no Data Saver / 2G, not switched off), and
 *   2. the scene is within ~200px of the screen (or `eager`), and
 *   3. the `load()` import resolves.
 * Otherwise it renders `fallback` (the flat version). While the scene is off screen or the tab is hidden it is told `paused` so it can stop rendering.
 */
export function Scene3D({ load, fallback, loading, className, style, aspectRatio = 16 / 9, eager = false, maxDpr = 1.5, onError }: Scene3DProps) {
  const cap = useDeviceCapability();
  const box = useRef<HTMLDivElement | null>(null);
  const [near, setNear] = useState(eager);
  const [inView, setInView] = useState(false);
  const [tabVisible, setTabVisible] = useState(true);
  const [Scene, setScene] = useState<ComponentType<SceneProps> | null>(null);
  const [failed, setFailed] = useState(false);
  const wanted = cap.ready && cap.mode === "3d" && !failed;

  useEffect(() => { // near the screen -> start loading; on the screen -> keep rendering
    if (!wanted) return;
    const node = box.current;
    if (!node || typeof IntersectionObserver === "undefined") { setNear(true); setInView(true); return; }
    const nearObs = new IntersectionObserver((e) => { if (e[0]?.isIntersecting) setNear(true); }, { rootMargin: "200px" });
    const viewObs = new IntersectionObserver((e) => setInView(!!e[0]?.isIntersecting), { threshold: 0.01 });
    nearObs.observe(node);
    viewObs.observe(node);
    return () => { nearObs.disconnect(); viewObs.disconnect(); };
  }, [wanted]);

  useEffect(() => { // pause while the tab is hidden
    const f = () => setTabVisible(!document.hidden);
    f();
    document.addEventListener("visibilitychange", f);
    return () => document.removeEventListener("visibilitychange", f);
  }, []);

  useEffect(() => { // fetch the scene (and with it the 3D library) once
    if (!wanted || !near || Scene) return;
    let alive = true;
    load().then((m) => { if (alive) setScene(() => m.default); }).catch((e) => { if (alive) { setFailed(true); onError?.(e); } });
    return () => { alive = false; };
  }, [wanted, near, Scene, load, onError]);

  const dpr = Math.min(typeof window === "undefined" ? 1 : window.devicePixelRatio || 1, maxDpr);
  const state = !wanted ? "flat" : Scene ? "ready" : "loading";
  const fail = (e: unknown) => { setFailed(true); onError?.(e); };
  return (
    <div ref={box} className={className} style={{ position: "relative", aspectRatio, ...style }} data-scene3d={state}>
      {state === "flat" ? fallback : state === "ready" && Scene ? (
        <SceneBoundary fallback={fallback} onError={fail}>
          <Scene paused={!inView || !tabVisible} dpr={dpr} />
        </SceneBoundary>
      ) : (loading ?? fallback)}
    </div>
  );
}
