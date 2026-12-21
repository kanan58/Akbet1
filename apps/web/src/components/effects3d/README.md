# effects3d: optional, lightweight 3D for AKbet

3D here is a **bonus**. Every effect has a flat version, nothing heavy is loaded unless the device can handle it, and no 3D engine is part of the normal bundle.

| File | What it is |
| --- | --- |
| `useDeviceCapability.ts` | `useDeviceCapability()` hook, `detectCapability()`, `hasWebGL()`, `setEffects3d()`. Decides `"3d"` or `"flat"`. |
| `Card3D.tsx` | `<Card3D>` (CSS 3D tilt toward the pointer) and `<Layer3D>` (a child that floats above the card). No library. |
| `Scene3D.tsx` | `<Scene3D>`: lazy wrapper for a WebGL / three.js scene. Loads only when 3D is allowed and the scene is near the screen. |
| `types.ts` | `Capability`, `FlatReason`, `SceneProps`. |
| `effects3d.css` | Styles for `Card3D`. Plain CSS. |
| `index.ts` | Import everything from `"../effects3d"`. |

## When the flat version is used

`useDeviceCapability()` returns `mode: "flat"` (and the reasons) when any of these is true:

- `prefers-reduced-motion: reduce` is on
- WebGL cannot be created
- low-end phone: `deviceMemory <= 2` GB or `hardwareConcurrency <= 2`
- Data Saver, a 2G link, or the app's lite mode (`<html data-lite="1">`, set by `NetworkMode`)
- the person switched effects off: `setEffects3d("off")` (stored in `localStorage` key `akbet.effects3d`; `setEffects3d("auto")` undoes it)

The server render and the first client render are always flat, so there is no hydration mismatch. `ready` turns true once the browser has been checked.
While testing, `console.log(useDeviceCapability())` shows `mode` and `reasons`.

## Use what exists

```tsx
import { Card3D, Layer3D, Scene3D } from "../effects3d";

// CSS 3D card: tilts toward the mouse, a small press tilt on touch, plain <div> when flat
<Card3D className="card" maxTilt={8}>
  <h3>Crash</h3>
  <Layer3D z={30}><span className="badge">HOT</span></Layer3D>
</Card3D>

// WebGL scene: fallback is the flat version (an image, an SVG, a normal card ...)
const loadHeroScene = () => import("../effects3d/scenes/HeroScene"); // module level, not inside the component
<Scene3D load={loadHeroScene} fallback={<img src="/hero-flat.webp" alt="" />} aspectRatio={16 / 9} />
```

## How to add a new 3D effect

1. **Pick the cheapest tool.** Tilt, flip, depth, parallax, rotating cube: CSS 3D (`transform`, `perspective`, `translateZ`). Only use WebGL when CSS cannot do it.
2. **CSS effect** (new file `MyEffect.tsx` in this folder):
   - call `const { mode } = useDeviceCapability();`
   - `if (mode !== "3d") return <div className={className}>{children}</div>;` (the flat version must look right on its own)
   - animate with CSS variables or `transform`/`opacity` only; no re-render per mouse move (see how `Card3D` sets variables on the element inside `requestAnimationFrame`)
   - add `@media (prefers-reduced-motion: reduce)` and `html[data-lite="1"]` rules that turn transitions off
   - export it from `index.ts`
3. **WebGL / three.js effect:**
   1. add the library only now, in `apps/web`: `npm i three` (and `npm i -D @types/three`). Do not import it anywhere except inside a scene file.
   2. create `scenes/MyScene.tsx` with a **default export** that takes `SceneProps` (`paused`, `dpr`):

      ```tsx
      "use client";
      import { useEffect, useRef } from "react";
      import * as THREE from "three";
      import type { SceneProps } from "../types";

      export default function MyScene({ paused, dpr }: SceneProps) {
        const host = useRef<HTMLDivElement | null>(null);
        const pausedRef = useRef(paused);
        pausedRef.current = paused;
        useEffect(() => {
          const el = host.current!;
          const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: "low-power" });
          renderer.setPixelRatio(dpr);
          renderer.setSize(el.clientWidth, el.clientHeight);
          el.appendChild(renderer.domElement);
          const scene = new THREE.Scene();
          const camera = new THREE.PerspectiveCamera(45, el.clientWidth / el.clientHeight, 0.1, 100);
          camera.position.z = 4;
          const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshNormalMaterial());
          scene.add(mesh);
          let raf = 0;
          const tick = () => {
            raf = requestAnimationFrame(tick);
            if (pausedRef.current) return;            // off screen / tab hidden: do no work
            mesh.rotation.y += 0.01;
            renderer.render(scene, camera);
          };
          tick();
          return () => {                               // always clean up
            cancelAnimationFrame(raf);
            mesh.geometry.dispose();
            (mesh.material as THREE.Material).dispose();
            renderer.dispose();
            renderer.domElement.remove();
          };
        }, [dpr]);
        return <div ref={host} style={{ width: "100%", height: "100%" }} />;
      }
      ```
   3. use it with a module-level loader and a real flat fallback:
      `const load = () => import("../effects3d/scenes/MyScene");` then `<Scene3D load={load} fallback={...} />`
4. **Rules of thumb (2G / low-end friendly)**
   - the flat version is the default design; 3D only adds on top
   - no textures or models over ~100 KB; prefer procedural shapes and gradients
   - cap pixel ratio (`maxDpr`, default 1.5), no antialiasing, no shadows
   - stop rendering when `paused` is true; dispose geometries, materials and the renderer on unmount
   - never put an effect where it hides money or odds: balances, stakes and buttons stay readable and tappable
5. **Test checklist**
   - DevTools > Rendering > "Emulate CSS prefers-reduced-motion: reduce": you see the flat version
   - DevTools > Network > Slow 3G / "Save data": flat version, and no `three` chunk is downloaded
   - disable WebGL (Chrome flag `--disable-gpu`, or Firefox `webgl.disabled`): flat version
   - `setEffects3d("off")` in the console: flat version; `setEffects3d("auto")`: back to automatic
   - scroll the scene off screen: `paused` becomes true (CPU drops to idle)
