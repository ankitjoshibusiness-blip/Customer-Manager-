import React, { useEffect, useRef } from 'react';

type Props = {
  currentCanvas: HTMLCanvasElement | null;
  nextPageDataUrl: string | null;
  progress: number;
  phase: 'dragging' | 'settling';
  direction: 'next' | 'previous';
  pointerX: number;
  pointerY: number;
  width: number;
  height: number;
};

/**
 * WebGL page curl surface. The PDF canvases remain the source of truth;
 * this component only displays a temporary, GPU-deformed page during a drag.
 */
export const PdfPageCurlWebGL: React.FC<Props> = ({
  currentCanvas, nextPageDataUrl, progress, phase, direction, pointerX, pointerY, width, height,
}) => {
  const outputRef = useRef<HTMLCanvasElement | null>(null);
  const drawRef = useRef<(() => void) | null>(null);
  const animatedProgressRef = useRef(progress);
  const latestRef = useRef({ direction, pointerX, pointerY });
  latestRef.current = { direction, pointerX, pointerY };

  useEffect(() => {
    const output = outputRef.current;
    if (!output || !currentCanvas || !nextPageDataUrl || width <= 0 || height <= 0) return;
    const gl = output.getContext('webgl', {
      alpha: true, antialias: true, premultipliedAlpha: false,
      preserveDrawingBuffer: false, powerPreference: 'high-performance',
    });
    if (!gl) return;

    const vertexSource = `
      attribute vec2 a_position;
      attribute vec2 a_uv;
      uniform float u_progress;
      uniform float u_direction;
      uniform vec2 u_pointer;
      uniform float u_aspect;
      varying vec2 v_uv;
      varying float v_light;
      varying float v_curl;
      varying float v_turn;
      void main() {
        float p = clamp(u_progress, 0.0, 1.0);
        float x = a_position.x;
        float y = a_position.y;
        float fromEdge = u_direction > 0.0 ? (1.0 - x) : x;
        float anchor = clamp(u_direction > 0.0 ? (1.0 - p * 0.94) : (p * 0.94), 0.0, 1.0);
        float curlWidth = 0.28;
        float distanceFromCrease = max(0.0, (u_direction > 0.0 ? x - anchor : anchor - x));
        float t = clamp(distanceFromCrease / curlWidth, 0.0, 1.0);
        float pointerInfluence = clamp(1.0 - abs(y - (1.0 - u_pointer.y)) * 1.35, 0.0, 1.0);
        float horizontalPull = clamp(1.0 - abs(x - u_pointer.x) * 1.4, 0.0, 1.0);
        float bend = t * 3.14159265;
        float radius = curlWidth * 0.5;
        float curvedX = radius * sin(bend);
        float depth = radius * (1.0 - cos(bend));
        float influence = smoothstep(0.0, 0.18, p) * (0.62 + pointerInfluence * 0.24 + horizontalPull * 0.14);
        float finalX = x;
        if (u_direction > 0.0) {
          finalX = x - curvedX * influence;
        } else {
          finalX = x + curvedX * influence;
        }
        float verticalWarp = ((u_pointer.y - (1.0 - y)) * 0.055 + (u_pointer.x - x) * 0.018) * t * influence;
        float finalY = y + verticalWarp;
        float z = depth * influence * 1.7;
        vec2 clip = vec2(finalX * 2.0 - 1.0, (1.0 - finalY) * 2.0 - 1.0);
        clip.x *= 1.0;
        clip.y += z * 0.22;
        gl_Position = vec4(clip, -z, 1.0);
        v_uv = a_uv;
        v_curl = t * influence;
        v_turn = u_direction > 0.0 ? smoothstep(anchor - 0.012, anchor + 0.012, x) : (1.0 - smoothstep(anchor - 0.012, anchor + 0.012, x));
        v_light = 0.72 + 0.28 * cos(bend) + pointerInfluence * 0.08;
      }`;

    const fragmentSource = `
      precision mediump float;
      uniform sampler2D u_current;
      uniform sampler2D u_next;
      varying vec2 v_uv;
      varying float v_curl;
      varying float v_turn;
      void main() {
        vec4 front = texture2D(u_current, v_uv);
        // The next page is a separate, already-rendered layer behind this
        // transparent WebGL canvas. Remove the portion that has turned away
        // so the real next-page pixels can show through.
        // Keep only the narrow, physically visible curl strip opaque.
        // Everything behind the turned-away sheet must be transparent so the
        // already-rendered next PDF page (the layer below this canvas) shows
        // continuously during the gesture, not only after the page settles.
        float backSide = smoothstep(0.025, 0.13, v_curl);
        if (v_curl > 0.19) discard;
        vec3 paperBack = vec3(0.985, 0.981, 0.966);
        vec3 page = mix(front.rgb, paperBack, backSide);
        float foldShadow = exp(-abs(v_curl - 0.045) * 48.0) * 0.30;
        float foldHighlight = exp(-pow((v_curl - 0.105) * 24.0, 2.0)) * 0.18;
        float foldShade = 1.0 - v_curl * 0.42 - foldShadow;
        vec3 lit = page * foldShade + vec3(foldHighlight);
        gl_FragColor = vec4(lit, 1.0);
      }`;

    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type);
      if (!shader) throw new Error('WebGL shader allocation failed');
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const message = gl.getShaderInfoLog(shader) || 'WebGL shader compilation failed';
        gl.deleteShader(shader);
        throw new Error(message);
      }
      return shader;
    };

    let program: WebGLProgram | null = null;
    let currentTexture: WebGLTexture | null = null;
    let nextTexture: WebGLTexture | null = null;
    let buffer: WebGLBuffer | null = null;
    let indexBuffer: WebGLBuffer | null = null;
    let nextImage: HTMLImageElement | null = null;
    let draw: () => void = () => {};

    try {
      const vs = compile(gl.VERTEX_SHADER, vertexSource);
      const fs = compile(gl.FRAGMENT_SHADER, fragmentSource);
      program = gl.createProgram();
      if (!program) throw new Error('WebGL program allocation failed');
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'WebGL link failed');

      const columns = 64;
      const rows = 64;
      const vertices = new Float32Array((columns + 1) * (rows + 1) * 4);
      let v = 0;
      for (let row = 0; row <= rows; row++) {
        for (let col = 0; col <= columns; col++) {
          const x = col / columns;
          const y = row / rows;
          vertices[v++] = x;
          vertices[v++] = y;
          vertices[v++] = x;
          vertices[v++] = 1 - y;
        }
      }
      const indices = new Uint16Array(columns * rows * 6);
      let k = 0;
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < columns; col++) {
          const a = row * (columns + 1) + col;
          const b = a + 1;
          const c = a + columns + 1;
          const d = c + 1;
          indices[k++] = a; indices[k++] = c; indices[k++] = b;
          indices[k++] = b; indices[k++] = c; indices[k++] = d;
        }
      }
      buffer = gl.createBuffer();
      indexBuffer = gl.createBuffer();
      if (!buffer || !indexBuffer) throw new Error('WebGL buffer allocation failed');
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

      const makeTexture = () => {
        const texture = gl.createTexture();
        if (!texture) throw new Error('WebGL texture allocation failed');
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return texture;
      };
      currentTexture = makeTexture();
      nextTexture = makeTexture();
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
      gl.bindTexture(gl.TEXTURE_2D, currentTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, currentCanvas);

      nextImage = new Image();
      nextImage.onload = () => {
        if (!gl || !nextTexture) return;
        gl.bindTexture(gl.TEXTURE_2D, nextTexture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, nextImage!);
        draw();
      };
      nextImage.src = nextPageDataUrl;

      const position = gl.getAttribLocation(program, 'a_position');
      const uv = gl.getAttribLocation(program, 'a_uv');
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.enableVertexAttribArray(position);
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(uv);
      gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 16, 8);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
      gl.uniform1i(gl.getUniformLocation(program, 'u_current'), 0);
      gl.uniform1i(gl.getUniformLocation(program, 'u_next'), 1);

      draw = () => {
        if (!program || !currentTexture || !nextTexture) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        output.width = Math.max(1, Math.round(width * dpr));
        output.height = Math.max(1, Math.round(height * dpr));
        output.style.width = width + 'px';
        output.style.height = height + 'px';
        gl.viewport(0, 0, output.width, output.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(program);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, currentTexture);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, nextTexture);
        gl.uniform1f(gl.getUniformLocation(program, 'u_progress'), animatedProgressRef.current);
        const live = latestRef.current;
        gl.uniform1f(gl.getUniformLocation(program, 'u_direction'), live.direction === 'next' ? 1 : -1);
        gl.uniform2f(gl.getUniformLocation(program, 'u_pointer'), live.pointerX, live.pointerY);
        gl.uniform1f(gl.getUniformLocation(program, 'u_aspect'), width / Math.max(1, height));
        gl.drawElements(gl.TRIANGLES, 64 * 64 * 6, gl.UNSIGNED_SHORT, 0);
      };
      drawRef.current = draw;
      draw();
    } catch (error) {
      // A WebGL failure leaves the regular PDF canvas visible as a safe fallback.
      console.warn('PDF page curl WebGL renderer unavailable:', error);
    }

    return () => {
      drawRef.current = null;
      if (currentTexture) gl.deleteTexture(currentTexture);
      if (nextTexture) gl.deleteTexture(nextTexture);
      if (buffer) gl.deleteBuffer(buffer);
      if (indexBuffer) gl.deleteBuffer(indexBuffer);
      if (program) gl.deleteProgram(program);
      nextImage = null;
    };
  }, [currentCanvas, nextPageDataUrl, width, height]);

  useEffect(() => {
    if (phase === 'dragging') {
      animatedProgressRef.current = progress;
      drawRef.current?.();
      return;
    }
    const from = animatedProgressRef.current;
    const startedAt = performance.now();
    let raf = 0;
    const animate = (now: number) => {
      const t = Math.min(1, (now - startedAt) / 300);
      const eased = 1 - Math.pow(1 - t, 3);
      animatedProgressRef.current = from + (progress - from) * eased;
      drawRef.current?.();
      if (t < 1) raf = requestAnimationFrame(animate);
    };
    raf = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(raf);
  }, [progress, phase, direction, pointerX, pointerY]);

  return <canvas ref={outputRef} aria-hidden="true" className="pointer-events-none absolute inset-0 z-[3]" />;
};
