/**
 * High-Performance Single-Draw-Call GPU Instanced Point/SDF Batch Renderer.
 * Performs strict View Frustum Culling on CPU and streams all visible
 * structures, plants, animals, walkers, and boats in a single Float32Array.
 */
class BatchRenderer {
  constructor(maxSprites = 28000) {
    this.maxSprites = maxSprites;
    this.stride = 7; // [relX, relY, r, g, b, baseSize, shapeType]
    this.data = new Float32Array(maxSprites * this.stride);

    this.gl = null;
    this.isWebGL2 = false;
    this.program = null;
    this.vbo = null;
    this.vao = null;
    this.ready = false;
    this.failed = false;

    this.locRelPos = -1;
    this.locColor = -1;
    this.locSize = -1;
    this.locShape = -1;
    this.uZoom = null;
    this.uViewport = null;
    this.uPixelRatio = null;

    // Terrain fullscreen-quad pass (shares exact camera math with sprites)
    this.terrainProgram = null;
    this.terrainTex = null;
    this.quadVbo = null;
    this.quadVao = null;
    this.terrainTexW = 0;
    this.terrainTexH = 0;
    this.locQuadPos = -1;
    this.uTerrainCamPos = null;
    this.uTerrainZoom = null;
    this.uTerrainViewport = null;
    this.uTerrainWorldSize = null;
    this.uTerrainTex = null;

    this.lastRenderedCount = 0;
    this.lastRenderedWalkers = 0;
  }

  _initGL(gl) {
    this.gl = gl;
    this.isWebGL2 = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;

    const vertSrc = `
      precision highp float;
      attribute vec2 aRelPos;
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aShape;

      uniform float uZoom;
      uniform vec2 uViewport;
      uniform float uPixelRatio;

      varying vec3 vColor;
      varying float vShape;

      void main() {
        vColor = aColor;
        vShape = aShape;
        vec2 ndc = (aRelPos * uZoom) / (uViewport * 0.5);
        gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
        gl_PointSize = clamp(aSize * uZoom * uPixelRatio, 2.0 * uPixelRatio, 40.0 * uPixelRatio);
      }
    `;

    const fragSrc = `
      precision mediump float;
      varying vec3 vColor;
      varying float vShape;

      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float alpha = 1.0;
        vec3 col = vColor;

        if (vShape < 0.5) {
          // Shape 0: Walker (crisp shaded circle)
          float r2 = dot(p, p);
          if (r2 > 1.0) discard;
          alpha = smoothstep(1.0, 0.55, r2);
        } else if (vShape < 1.8) {
          // Shape 1: Animal diamond (1.5 = domesticated bright ring)
          float d = abs(p.x) + abs(p.y);
          if (d > 1.0) discard;
          if (vShape > 1.25 && d > 0.62) {
            col = mix(col, vec3(1.0, 0.96, 0.72), 0.75);
          }
          alpha = smoothstep(1.0, 0.75, d);
        } else if (vShape < 2.5) {
          // Shape 2: Plant cross/leaf
          float c = min(abs(p.x), abs(p.y));
          float r2 = dot(p, p);
          if (r2 > 0.95 || c > 0.38) discard;
          alpha = 0.9;
        } else if (vShape < 3.5) {
          // Shape 3: Architectural Structure square with rim
          float m = max(abs(p.x), abs(p.y));
          if (m > 0.94) discard;
          if (m > 0.72) {
            col *= 0.45;
          }
          alpha = 0.96;
        } else {
          // Shape 4: Trader Boat chevron
          float hull = abs(p.x) * 1.15 - (p.y + 0.75);
          if (hull > 0.0 || p.y > 0.72 || p.y < -0.8) discard;
          col = mix(col, vec3(1.0), 0.25);
          alpha = 0.98;
        }

        gl_FragColor = vec4(col, alpha);
      }
    `;

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        console.warn("BatchRenderer shader compile error:", gl.getShaderInfoLog(s));
        gl.deleteShader(s);
        return null;
      }
      return s;
    };

    const vs = compile(gl.VERTEX_SHADER, vertSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fragSrc);
    if (!vs || !fs) {
      this.failed = true;
      return false;
    }

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn("BatchRenderer program link error:", gl.getProgramInfoLog(prog));
      gl.deleteProgram(prog);
      this.failed = true;
      return false;
    }

    this.program = prog;
    this.locRelPos = gl.getAttribLocation(prog, "aRelPos");
    this.locColor = gl.getAttribLocation(prog, "aColor");
    this.locSize = gl.getAttribLocation(prog, "aSize");
    this.locShape = gl.getAttribLocation(prog, "aShape");

    this.uZoom = gl.getUniformLocation(prog, "uZoom");
    this.uViewport = gl.getUniformLocation(prog, "uViewport");
    this.uPixelRatio = gl.getUniformLocation(prog, "uPixelRatio");

    this.vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);

    if (this.isWebGL2) {
      const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);
      this._bindAttributes(gl);
      gl.bindVertexArray(prevVao);
    }

    // Terrain fullscreen-quad shader (inverse of sprite vertex shader)
    const tVertSrc = `
      precision highp float;
      attribute vec2 aPos;
      varying vec2 vNdc;
      void main() {
        vNdc = aPos;
        gl_Position = vec4(aPos, 0.0, 1.0);
      }
    `;

    const tFragSrc = `
      precision highp float;
      varying vec2 vNdc;
      uniform vec2 uCamPos;
      uniform float uZoom;
      uniform vec2 uViewport;
      uniform vec2 uWorldSize;
      uniform sampler2D uTerrainTex;
      void main() {
        vec2 relPos = vec2(vNdc.x * uViewport.x * 0.5 / uZoom, -vNdc.y * uViewport.y * 0.5 / uZoom);
        vec2 worldPos = uCamPos + relPos;
        if (worldPos.y < 0.0 || worldPos.y > uWorldSize.y) {
          gl_FragColor = vec4(0.016, 0.024, 0.047, 1.0);
          return;
        }
        vec2 uv = vec2(fract(worldPos.x / uWorldSize.x), worldPos.y / uWorldSize.y);
        gl_FragColor = texture2D(uTerrainTex, uv);
      }
    `;

    const tvs = compile(gl.VERTEX_SHADER, tVertSrc);
    const tfs = compile(gl.FRAGMENT_SHADER, tFragSrc);
    if (!tvs || !tfs) {
      this.failed = true;
      return false;
    }

    const tProg = gl.createProgram();
    gl.attachShader(tProg, tvs);
    gl.attachShader(tProg, tfs);
    gl.linkProgram(tProg);
    gl.deleteShader(tvs);
    gl.deleteShader(tfs);

    if (!gl.getProgramParameter(tProg, gl.LINK_STATUS)) {
      console.warn("BatchRenderer terrain program link error:", gl.getProgramInfoLog(tProg));
      gl.deleteProgram(tProg);
      this.failed = true;
      return false;
    }

    this.terrainProgram = tProg;
    this.locQuadPos = gl.getAttribLocation(tProg, "aPos");
    this.uTerrainCamPos = gl.getUniformLocation(tProg, "uCamPos");
    this.uTerrainZoom = gl.getUniformLocation(tProg, "uZoom");
    this.uTerrainViewport = gl.getUniformLocation(tProg, "uViewport");
    this.uTerrainWorldSize = gl.getUniformLocation(tProg, "uWorldSize");
    this.uTerrainTex = gl.getUniformLocation(tProg, "uTerrainTex");

    this.quadVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    if (this.isWebGL2) {
      const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
      this.quadVao = gl.createVertexArray();
      gl.bindVertexArray(this.quadVao);
      if (this.locQuadPos >= 0) {
        gl.enableVertexAttribArray(this.locQuadPos);
        gl.vertexAttribPointer(this.locQuadPos, 2, gl.FLOAT, false, 0, 0);
      }
      gl.bindVertexArray(prevVao);
    }

    this.terrainTex = gl.createTexture();
    const prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.bindTexture(gl.TEXTURE_2D, this.terrainTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D, prevTex);

    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this.ready = true;
    return true;
  }

  _bindAttributes(gl) {
    const strideBytes = this.stride * 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);

    if (this.locRelPos >= 0) {
      gl.enableVertexAttribArray(this.locRelPos);
      gl.vertexAttribPointer(this.locRelPos, 2, gl.FLOAT, false, strideBytes, 0);
    }
    if (this.locColor >= 0) {
      gl.enableVertexAttribArray(this.locColor);
      gl.vertexAttribPointer(this.locColor, 3, gl.FLOAT, false, strideBytes, 8);
    }
    if (this.locSize >= 0) {
      gl.enableVertexAttribArray(this.locSize);
      gl.vertexAttribPointer(this.locSize, 1, gl.FLOAT, false, strideBytes, 20);
    }
    if (this.locShape >= 0) {
      gl.enableVertexAttribArray(this.locShape);
      gl.vertexAttribPointer(this.locShape, 1, gl.FLOAT, false, strideBytes, 24);
    }
  }

  renderSurface(cameraLOD, terrain, planetMesh, pool, plants, animals) {
    const camX = cameraLOD.surfX;
    const camY = cameraLOD.surfY;
    const zoom = cameraLOD.surfZoom;

    const halfW = width / (2.0 * zoom) + 24;
    const halfH = height / (2.0 * zoom) + 24;

    const data = this.data;
    const maxSprites = this.maxSprites;
    let count = 0;

    // 1. Frustum-culled Structures (iterate visible tile bounds only!)
    const ts = terrain.tileSize;
    const W = terrain.gridW;
    const H = terrain.gridH;
    const minTy = Math.max(0, Math.floor((camY - halfH) / ts));
    const maxTy = Math.min(H - 1, Math.ceil((camY + halfH) / ts));
    const txSpan = Math.min(W, Math.ceil((halfW * 2) / ts) + 2);
    const startTx = Math.floor((camX - halfW) / ts);

    for (let ty = minTy; ty <= maxTy; ty++) {
      const cy = (ty + 0.5) * ts;
      const relY = cy - camY;
      for (let ox = 0; ox < txSpan; ox++) {
        let tx = (startTx + ox) % W;
        if (tx < 0) tx += W;
        const t = ty * W + tx;
        const s = terrain.structure[t];
        if (s === STRUCT.NONE) continue;

        const cx = (tx + 0.5) * ts;
        const relX = terrain.shortestDx(camX, cx);
        if (Math.abs(relX) > halfW) continue;

        if (count >= maxSprites) break;
        const off = count * 7;
        data[off + 0] = relX;
        data[off + 1] = relY;

        if (s === STRUCT.HUT) {
          data[off + 2] = 0.78; data[off + 3] = 0.56; data[off + 4] = 0.36; data[off + 5] = 4.6;
        } else if (s === STRUCT.GRANARY) {
          data[off + 2] = 0.96; data[off + 3] = 0.78; data[off + 4] = 0.22; data[off + 5] = 6.2;
        } else if (s === STRUCT.PORT) {
          data[off + 2] = 0.15; data[off + 3] = 0.88; data[off + 4] = 0.95; data[off + 5] = 6.6;
        } else if (s === STRUCT.CASTLE) {
          data[off + 2] = 0.74; data[off + 3] = 0.45; data[off + 4] = 1.00; data[off + 5] = 7.4;
        } else {
          // SANCTUARY
          data[off + 2] = 0.80; data[off + 3] = 0.94; data[off + 4] = 1.00; data[off + 5] = 6.8;
        }
        data[off + 6] = 3.0;
        count++;
      }
    }

    // 2. Frustum-culled Plants
    for (let i = 0; i <= plants.highestActive && count < maxSprites; i++) {
      if (!plants.active[i]) continue;
      const relY = plants.y[i] - camY;
      if (relY < -halfH || relY > halfH) continue;
      const relX = terrain.shortestDx(camX, plants.x[i]);
      if (relX < -halfW || relX > halfW) continue;

      const pt = plants.type[i];
      const off = count * 7;
      data[off + 0] = relX;
      data[off + 1] = relY;
      if (pt === PLANT_TYPE.EDIBLE) {
        data[off + 2] = 0.35; data[off + 3] = 0.92; data[off + 4] = 0.42;
      } else if (pt === PLANT_TYPE.POISONOUS) {
        data[off + 2] = 0.58; data[off + 3] = 0.98; data[off + 4] = 0.18;
      } else {
        // HALLUCINOGENIC
        data[off + 2] = 0.84; data[off + 3] = 0.42; data[off + 4] = 1.00;
      }
      data[off + 5] = 2.4;
      data[off + 6] = 2.0;
      count++;
    }

    // 3. Frustum-culled Animals
    for (let i = 0; i <= animals.highestActive && count < maxSprites; i++) {
      if (!animals.active[i]) continue;
      const relY = animals.y[i] - camY;
      if (relY < -halfH || relY > halfH) continue;
      const relX = terrain.shortestDx(camX, animals.x[i]);
      if (relX < -halfW || relX > halfW) continue;

      const dom = animals.domesticated[i];
      const off = count * 7;
      data[off + 0] = relX;
      data[off + 1] = relY;
      if (dom) {
        data[off + 2] = 1.00; data[off + 3] = 0.88; data[off + 4] = 0.55;
        data[off + 5] = 3.2;
        data[off + 6] = 1.5;
      } else {
        data[off + 2] = 0.82; data[off + 3] = 0.62; data[off + 4] = 0.42;
        data[off + 5] = 2.8;
        data[off + 6] = 1.0;
      }
      count++;
    }

    // 4. Frustum-culled Walkers & Boats
    let walkerRendered = 0;
    for (let i = 0; i <= pool.highestActive && count < maxSprites; i++) {
      if (!pool.active[i]) continue;
      const relY = pool.y[i] - camY;
      if (relY < -halfH || relY > halfH) continue;
      const relX = terrain.shortestDx(camX, pool.x[i]);
      if (relX < -halfW || relX > halfW) continue;

      const off = count * 7;
      data[off + 0] = relX;
      data[off + 1] = relY;
      data[off + 2] = pool.r[i];
      data[off + 3] = pool.g[i];
      data[off + 4] = pool.b[i];

      if (pool.inBoat[i]) {
        data[off + 5] = 4.6;
        data[off + 6] = 4.0;
      } else {
        data[off + 5] = pool.domTrait[i] === TRAIT.ROYAL ? 4.2 : 3.2;
        data[off + 6] = 0.0;
      }
      count++;
      walkerRendered++;
    }

    this.lastRenderedCount = count;
    this.lastRenderedWalkers = walkerRendered;

    const gl = drawingContext;
    if (!this.ready && !this.failed) {
      this._initGL(gl);
    }

    if (this.failed || !this.ready) {
      if (planetMesh && planetMesh.renderSurfaceTerrain) {
        planetMesh.renderSurfaceTerrain(cameraLOD, terrain);
      }
      if (count > 0) this._fallbackRender(count);
      return;
    }

    // Save p5 WebGL state cleanly before issuing terrain + sprite passes
    const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM);
    const prevArrayBuffer = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    const prevVao = this.isWebGL2 ? gl.getParameter(gl.VERTEX_ARRAY_BINDING) : null;
    const prevActiveTex = gl.getParameter(gl.ACTIVE_TEXTURE);
    gl.activeTexture(gl.TEXTURE0);
    const prevTex2D = gl.getParameter(gl.TEXTURE_BINDING_2D);
    const prevFlipY = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
    const prevDepth = gl.isEnabled(gl.DEPTH_TEST);
    const prevBlend = gl.isEnabled(gl.BLEND);
    const prevCull = gl.isEnabled(gl.CULL_FACE);
    const prevSrcRgb = gl.getParameter(gl.BLEND_SRC_RGB);
    const prevDstRgb = gl.getParameter(gl.BLEND_DST_RGB);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    // Pass 1: Terrain fullscreen quad locked to (camX, camY, zoom, width, height)
    if (planetMesh && planetMesh.img && planetMesh.img.pixels) {
      gl.disable(gl.BLEND);
      gl.bindTexture(gl.TEXTURE_2D, this.terrainTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

      const px = planetMesh.img.pixels;
      const texData = px instanceof Uint8Array ? px : new Uint8Array(px.buffer, px.byteOffset, px.byteLength);
      if (this.terrainTexW !== planetMesh.texW || this.terrainTexH !== planetMesh.texH) {
        this.terrainTexW = planetMesh.texW;
        this.terrainTexH = planetMesh.texH;
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          this.terrainTexW,
          this.terrainTexH,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          texData
        );
      } else {
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          0,
          this.terrainTexW,
          this.terrainTexH,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          texData
        );
      }

      gl.useProgram(this.terrainProgram);
      gl.uniform2f(this.uTerrainCamPos, camX, camY);
      gl.uniform1f(this.uTerrainZoom, zoom);
      gl.uniform2f(this.uTerrainViewport, width, height);
      gl.uniform2f(this.uTerrainWorldSize, terrain.worldW, terrain.worldH);
      gl.uniform1i(this.uTerrainTex, 0);

      if (this.isWebGL2) {
        gl.bindVertexArray(this.quadVao);
      } else {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo);
        if (this.locQuadPos >= 0) {
          gl.enableVertexAttribArray(this.locQuadPos);
          gl.vertexAttribPointer(this.locQuadPos, 2, gl.FLOAT, false, 0, 0);
        }
      }

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      if (!this.isWebGL2 && this.locQuadPos >= 0) {
        gl.disableVertexAttribArray(this.locQuadPos);
      }
    }

    // Pass 2: Single batched GPU point-sprite draw call for all visible entities
    if (count > 0) {
      gl.useProgram(this.program);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      gl.uniform1f(this.uZoom, zoom);
      gl.uniform2f(this.uViewport, width, height);
      gl.uniform1f(this.uPixelRatio, pixelDensity());

      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, count * 7));

      if (this.isWebGL2) {
        gl.bindVertexArray(this.vao);
      } else {
        this._bindAttributes(gl);
      }

      gl.drawArrays(gl.POINTS, 0, count);

      if (!this.isWebGL2) {
        if (this.locRelPos >= 0) gl.disableVertexAttribArray(this.locRelPos);
        if (this.locColor >= 0) gl.disableVertexAttribArray(this.locColor);
        if (this.locSize >= 0) gl.disableVertexAttribArray(this.locSize);
        if (this.locShape >= 0) gl.disableVertexAttribArray(this.locShape);
      }
    }

    // Restore p5 WebGL state completely
    if (this.isWebGL2) {
      gl.bindVertexArray(prevVao);
    }
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, prevFlipY);
    gl.bindTexture(gl.TEXTURE_2D, prevTex2D);
    gl.activeTexture(prevActiveTex);
    gl.bindBuffer(gl.ARRAY_BUFFER, prevArrayBuffer);
    gl.useProgram(prevProgram);
    if (prevDepth) gl.enable(gl.DEPTH_TEST);
    else gl.disable(gl.DEPTH_TEST);
    if (prevBlend) gl.enable(gl.BLEND);
    else gl.disable(gl.BLEND);
    if (prevCull) gl.enable(gl.CULL_FACE);
    else gl.disable(gl.CULL_FACE);
    gl.blendFunc(prevSrcRgb, prevDstRgb);
  }

  _fallbackRender(count) {
    push();
    noLights();
    strokeWeight(3);
    const data = this.data;
    beginShape(POINTS);
    for (let i = 0; i < count; i++) {
      const off = i * 7;
      stroke(data[off + 2] * 255, data[off + 3] * 255, data[off + 4] * 255);
      vertex(data[off], data[off + 1], 0);
    }
    endShape();
    pop();
  }
}
