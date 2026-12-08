/**
 * Dual-Mode Camera & Level-Of-Detail (LOD) Controller.
 * Seamlessly transitions between Orbit View (3D macro globe) and
 * Surface View (pan/zoom micro simulation with view frustum culling).
 */
class CameraLOD {
  constructor(terrain) {
    this.terrain = terrain;
    this.mode = "ORBIT"; // "ORBIT" | "SURFACE"

    // Orbit View parameters
    this.orbitYaw = 0.0;
    this.orbitPitch = 0.18;
    this.orbitDist = 560;
    this.planetRotY = 0.0;
    this.autoRotate = true;

    // Surface View parameters (world coordinates)
    this.surfX = terrain.worldW * 0.5;
    this.surfY = terrain.worldH * 0.5;
    this.surfZoom = 1.6;

    // Pointer interaction state attached strictly to canvas
    this._dragging = false;
    this._lastX = 0;
    this._lastY = 0;
  }

  attach(canvasElt) {
    canvasElt.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      this._dragging = true;
      this._lastX = e.clientX;
      this._lastY = e.clientY;
    });

    window.addEventListener("mousemove", (e) => {
      if (!this._dragging) return;
      const dx = e.clientX - this._lastX;
      const dy = e.clientY - this._lastY;
      this._lastX = e.clientX;
      this._lastY = e.clientY;

      if (this.mode === "ORBIT") {
        this.autoRotate = false;
        this.orbitYaw -= dx * 0.006;
        this.orbitPitch = Math.max(-1.35, Math.min(1.35, this.orbitPitch - dy * 0.006));
      } else {
        this.surfX = this.terrain.wrapX(this.surfX - dx / this.surfZoom);
        this.surfY = Math.max(0, Math.min(this.terrain.worldH, this.surfY - dy / this.surfZoom));
      }
    });

    window.addEventListener("mouseup", () => {
      this._dragging = false;
    });

    canvasElt.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const factor = Math.exp(e.deltaY * 0.0014);

        if (this.mode === "ORBIT") {
          this.orbitDist = Math.max(265, Math.min(1150, this.orbitDist * factor));
          if (this.orbitDist <= 285) {
            this.enterSurfaceFromOrbit();
          }
        } else {
          // Zoom toward mouse cursor in Surface Mode (unclamped worldY avoids pole jumps)
          const rect = canvasElt.getBoundingClientRect();
          const sx = e.clientX - rect.left;
          const sy = e.clientY - rect.top;
          const prevZoom = this.surfZoom;
          const beforeX = this.surfX + (sx - width * 0.5) / prevZoom;
          const beforeY = this.surfY + (sy - height * 0.5) / prevZoom;

          this.surfZoom = Math.max(0.55, Math.min(16.0, prevZoom / factor));

          if (this.surfZoom <= 0.58) {
            this.enterOrbitFromSurface();
          } else {
            this.surfX = this.terrain.wrapX(beforeX - (sx - width * 0.5) / this.surfZoom);
            this.surfY = Math.max(0, Math.min(this.terrain.worldH, beforeY - (sy - height * 0.5) / this.surfZoom));
          }
        }
      },
      { passive: false }
    );

    canvasElt.addEventListener("dblclick", () => {
      this.toggleMode();
    });
  }

  enterSurfaceFromOrbit() {
    if (this.mode === "SURFACE") return;
    // Estimate facing longitude/latitude roughly onto terrain coordinates
    const u = (((this.orbitYaw - this.planetRotY) / (Math.PI * 2)) % 1 + 1) % 1;
    const v = Math.max(0.15, Math.min(0.85, 0.5 + this.orbitPitch / Math.PI));
    this.surfX = this.terrain.wrapX(u * this.terrain.worldW);
    this.surfY = v * this.terrain.worldH;
    this.surfZoom = 1.6;
    this.mode = "SURFACE";
  }

  enterOrbitFromSurface() {
    if (this.mode === "ORBIT") return;
    const u = this.surfX / this.terrain.worldW;
    const v = this.surfY / this.terrain.worldH;
    this.orbitYaw = this.planetRotY + u * Math.PI * 2;
    this.orbitPitch = Math.max(-1.25, Math.min(1.25, (v - 0.5) * Math.PI));
    this.orbitDist = 520;
    this.mode = "ORBIT";
  }

  toggleMode() {
    if (this.mode === "ORBIT") {
      this.enterSurfaceFromOrbit();
    } else {
      this.enterOrbitFromSurface();
    }
  }

  update(isPaused) {
    if (this.mode === "ORBIT" && this.autoRotate && !isPaused) {
      this.planetRotY += 0.0022;
    }
  }

  screenToWorld(sx, sy) {
    const dx = (sx - width * 0.5) / this.surfZoom;
    const dy = (sy - height * 0.5) / this.surfZoom;
    return {
      x: this.terrain.wrapX(this.surfX + dx),
      y: Math.max(0, Math.min(this.terrain.worldH - 0.01, this.surfY + dy)),
    };
  }
}
