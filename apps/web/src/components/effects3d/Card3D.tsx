"use client";
import { useEffect, useRef, type CSSProperties, type HTMLAttributes, type PointerEvent, type ReactNode } from "react";
import { useDeviceCapability } from "./useDeviceCapability";
import "./effects3d.css";

export interface Card3DProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  children: ReactNode;
  /** Largest tilt in degrees on each axis. Default 8. */
  maxTilt?: number;
  /** CSS perspective in px; smaller = stronger depth. Default 900. */
  perspective?: number;
  /** Scale while the pointer is on the card. Default 1.02. */
  hoverScale?: number;
  /** Moving light reflection on top of the card. Default true. */
  glare?: boolean;
  /** Always render the flat version (for example while something is loading). */
  disabled?: boolean;
}

/**
 * A card that tilts toward the pointer using CSS 3D transforms (no library, no canvas, no re-renders while it moves).
 * Mouse / pen: follows the pointer. Touch: a small "press" tilt toward the finger, so scrolling is never blocked.
 * Flat fallback: when `useDeviceCapability()` says "flat" (reduced motion, low-end, no WebGL, lite mode ...) this renders a plain <div className={className}>.
 */
export function Card3D({ children, className, style, maxTilt = 8, perspective = 900, hoverScale = 1.02, glare = true, disabled = false, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onPointerLeave, ...rest }: Card3DProps) {
  const { mode } = useDeviceCapability();
  const el = useRef<HTMLDivElement | null>(null);
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  if (disabled || mode !== "3d") {
    return <div className={className} style={style} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel} onPointerLeave={onPointerLeave} {...rest}>{children}</div>;
  }

  const tiltTo = (e: PointerEvent<HTMLDivElement>) => {
    const node = el.current;
    if (!node) return;
    const { clientX, clientY } = e;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const r = node.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const px = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
      const py = Math.min(1, Math.max(0, (clientY - r.top) / r.height));
      node.classList.add("fx3d-live");
      node.style.setProperty("--fx-ry", `${((px - 0.5) * 2 * maxTilt).toFixed(2)}deg`);
      node.style.setProperty("--fx-rx", `${(-(py - 0.5) * 2 * maxTilt).toFixed(2)}deg`);
      node.style.setProperty("--fx-s", String(hoverScale));
      node.style.setProperty("--fx-gx", `${(px * 100).toFixed(1)}%`);
      node.style.setProperty("--fx-gy", `${(py * 100).toFixed(1)}%`);
    });
  };
  const reset = () => {
    cancelAnimationFrame(frame.current);
    const node = el.current;
    if (!node) return;
    node.classList.remove("fx3d-live");
    node.style.setProperty("--fx-rx", "0deg");
    node.style.setProperty("--fx-ry", "0deg");
    node.style.setProperty("--fx-s", "1");
  };

  const cardStyle = { "--fx-p": `${perspective}px`, ...style } as CSSProperties;
  return (
    <div
      ref={el}
      className={"fx3d" + (className ? " " + className : "")}
      style={cardStyle}
      onPointerDown={(e) => { tiltTo(e); onPointerDown?.(e); }}
      onPointerMove={(e) => { if (e.pointerType !== "touch") tiltTo(e); onPointerMove?.(e); }}
      onPointerUp={(e) => { reset(); onPointerUp?.(e); }}
      onPointerCancel={(e) => { reset(); onPointerCancel?.(e); }}
      onPointerLeave={(e) => { reset(); onPointerLeave?.(e); }}
      {...rest}
    >
      {children}
      {glare && <span className="fx3d-glare" aria-hidden="true" />}
    </div>
  );
}

export interface Layer3DProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  children: ReactNode;
  /** How far the layer floats above the card, in px. Default 24. Ignored in the flat version. */
  z?: number;
}

/** A direct child of <Card3D> that floats above it (logo, price, badge ...). In the flat version it is just a <div>. */
export function Layer3D({ children, z = 24, className, style, ...rest }: Layer3DProps) {
  return (
    <div className={"fx3d-layer" + (className ? " " + className : "")} style={{ "--fx-z": `${z}px`, ...style } as CSSProperties} {...rest}>
      {children}
    </div>
  );
}
