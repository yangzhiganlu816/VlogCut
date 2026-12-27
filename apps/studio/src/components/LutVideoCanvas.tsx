import React, { useEffect, useRef, useState } from 'react';
import { fetchAndParseCubeLut, type ParsedCubeLut } from '../utils/lut';

interface LutVideoCanvasProps {
  mediaEl: HTMLVideoElement | HTMLImageElement | null;
  lutUrl: string;
  intensity: number;
  width: number;
  height: number;
  objectFit: 'contain' | 'cover' | 'fill';
  isPlaying: boolean;
  onReady: (ready: boolean) => void;
}

const VERT_SRC = `
attribute vec2 aPos;
attribute vec2 aUv;
varying vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision highp float;
uniform sampler2D uVideoTex;
uniform sampler2D uLutTex;
uniform float uLutSize;
uniform float uIntensity;
uniform vec2 uAtlasGrid;
uniform vec3 uDomainMin;
uniform vec3 uInvDomain;
varying vec2 vUv;

vec3 sampleLutSlice(vec3 c, float bIdx) {
  float n = uLutSize;
  vec2 tile = vec2(mod(bIdx, uAtlasGrid.x), floor(bIdx / uAtlasGrid.x));
  vec2 uv = (tile * n + 0.5 + c.rg * (n - 1.0)) / (uAtlasGrid * n);
  return texture2D(uLutTex, uv).rgb;
}

void main() {
  if (vUv.x < 0.0 || vUv.x > 1.0 || vUv.y < 0.0 || vUv.y > 1.0) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 0.0);
    return;
  }
  vec4 src = texture2D(uVideoTex, vUv);
  vec3 coord = clamp((src.rgb - uDomainMin) * uInvDomain, 0.0, 1.0);
  float bScaled = coord.b * (uLutSize - 1.0);
  float b0 = floor(bScaled);
  float b1 = min(uLutSize - 1.0, b0 + 1.0);
  float bf = bScaled - b0;
  vec3 c0 = sampleLutSlice(coord, b0);
  vec3 c1 = sampleLutSlice(coord, b1);
  vec3 graded = mix(c0, c1, bf);
  gl_FragColor = vec4(mix(src.rgb, graded, clamp(uIntensity, 0.0, 1.0)), src.a);
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    gl.deleteShader(s);
    return null;
  }
  return s;
}

function buildLutAtlas(lut: ParsedCubeLut) {
  const n = lut.size;
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const width = cols * n;
  const height = rows * n;
  const bytes = new Uint8Array(width * height * 4);
  for (let b = 0; b < n; b++) {
    const tileX = (b % cols) * n;
    const tileY = Math.floor(b / cols) * n;
    for (let g = 0; g < n; g++) {
      for (let r = 0; r < n; r++) {
        const src = ((b * n + g) * n + r) * 3;
        const dst = ((tileY + g) * width + tileX + r) * 4;
        for (let c = 0; c < 3; c++) bytes[dst + c] = Math.round(Math.min(1, Math.max(0, lut.data[src + c])) * 255);
        bytes[dst + 3] = 255;
      }
    }
  }
  return { bytes, cols, rows, width, height };
}

function computeFittedUvs(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  objectFit: 'contain' | 'cover' | 'fill'
): Float32Array {
  let uMin = 0;
  let uMax = 1;
  let vMin = 0;
  let vMax = 1;
  if (srcW > 0 && srcH > 0 && dstW > 0 && dstH > 0 && objectFit !== 'fill') {
    const srcRatio = srcW / srcH;
    const dstRatio = dstW / dstH;
    if (objectFit === 'contain') {
      if (srcRatio > dstRatio) {
        const scale = srcRatio / dstRatio;
        const pad = (scale - 1) / 2;
        vMin = -pad;
        vMax = 1 + pad;
      } else {
        const scale = dstRatio / srcRatio;
        const pad = (scale - 1) / 2;
        uMin = -pad;
        uMax = 1 + pad;
      }
    } else if (objectFit === 'cover') {
      if (srcRatio > dstRatio) {
        const keep = dstRatio / srcRatio;
        const inset = (1 - keep) / 2;
        uMin = inset;
        uMax = 1 - inset;
      } else {
        const keep = srcRatio / dstRatio;
        const inset = (1 - keep) / 2;
        vMin = inset;
        vMax = 1 - inset;
      }
    }
  }
  return new Float32Array([
    uMin, vMin,
    uMax, vMin,
    uMin, vMax,
    uMax, vMax,
  ]);
}

export const LutVideoCanvas: React.FC<LutVideoCanvasProps> = ({
  mediaEl,
  lutUrl,
  intensity,
  width,
  height,
  objectFit,
  isPlaying,
  onReady,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [loaded, setLoaded] = useState<{ url: string; lut: ParsedCubeLut } | null>(null);
  const lut = loaded?.url === lutUrl ? loaded.lut : null;
  const [contextVersion, setContextVersion] = useState(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const lost = (event: Event) => { event.preventDefault(); onReady(false); };
    const restored = () => setContextVersion((v) => v + 1);
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', restored);
    return () => {
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restored);
    };
  }, [onReady]);
  const glStateRef = useRef<{
    gl: WebGLRenderingContext;
    program: WebGLProgram;
    videoTex: WebGLTexture;
    lutTex: WebGLTexture;
    uvBuf: WebGLBuffer;
    uLutSize: WebGLUniformLocation | null;
    uIntensity: WebGLUniformLocation | null;
    loadedLutUrl: string;
  } | null>(null);
  const glRef = useRef<WebGLRenderingContext | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchAndParseCubeLut(lutUrl)
      .then((parsed) => {
        if (!cancelled) setLoaded({ url: lutUrl, lut: parsed });
      })
      .catch(() => {
        if (!cancelled) setLoaded(null);
      });
    return () => {
      cancelled = true;
    };
  }, [lutUrl]);

  // Initialize WebGL1 once for this canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: false });
    if (!gl) return;
    glRef.current = gl;
    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return;
    }
    const program = gl.createProgram();
    if (!program) { gl.deleteShader(vs); gl.deleteShader(fs); return; }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return;
    }

    gl.useProgram(program);
    const posBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const uvBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.DYNAMIC_DRAW);
    const aUv = gl.getAttribLocation(program, 'aUv');
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0);

    const videoTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, videoTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const lutTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, lutTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    gl.uniform1i(gl.getUniformLocation(program, 'uVideoTex'), 0);
    gl.uniform1i(gl.getUniformLocation(program, 'uLutTex'), 1);

    glStateRef.current = {
      gl,
      program,
      videoTex,
      lutTex,
      uvBuf,
      uLutSize: gl.getUniformLocation(program, 'uLutSize'),
      uIntensity: gl.getUniformLocation(program, 'uIntensity'),
      loadedLutUrl: '',
    };

    return () => {
      glStateRef.current = null;
      gl.deleteTexture(videoTex);
      gl.deleteTexture(lutTex);
      gl.deleteBuffer(posBuf);
      gl.deleteBuffer(uvBuf);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, [contextVersion]);

  // Release the WebGL context only when the canvas is truly removed. Deferring the
  // check keeps React StrictMode's dev double-mount from losing a live context.
  useEffect(() => {
    const canvas = canvasRef.current;
    return () => {
      const gl = glRef.current;
      glRef.current = null;
      if (!canvas || !gl) return;
      setTimeout(() => {
        if (canvas.isConnected) return;
        try {
          gl.getExtension('WEBGL_lose_context')?.loseContext();
        } catch {
          // ignore context release failure
        }
      }, 0);
    };
  }, []);

  // Upload LUT texture whenever `lut` changes
  useEffect(() => {
    const st = glStateRef.current;
    if (!st || !lut) return;
    const { gl, program, lutTex } = st;
    st.loadedLutUrl = '';
    const atlas = buildLutAtlas(lut);
    if (Math.max(atlas.width, atlas.height) > gl.getParameter(gl.MAX_TEXTURE_SIZE)) return;
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, lutTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, atlas.width, atlas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, atlas.bytes);
    gl.uniform2f(gl.getUniformLocation(program, 'uAtlasGrid'), atlas.cols, atlas.rows);
    gl.uniform3fv(gl.getUniformLocation(program, 'uDomainMin'), lut.domainMin);
    gl.uniform3fv(gl.getUniformLocation(program, 'uInvDomain'), lut.domainMax.map((v, i) => 1 / ((v - lut.domainMin[i]) || 1)));
    if (gl.getError() === gl.NO_ERROR) st.loadedLutUrl = lutUrl;
    else console.warn('LUT 纹理上传失败:', lutUrl);
  }, [lut, lutUrl, contextVersion]);

  // Draw helper
  useEffect(() => {
    const canvas = canvasRef.current;
    const st = glStateRef.current;
    if (!canvas || !mediaEl || !lut || !st || st.loadedLutUrl !== lutUrl) {
      onReady(false);
      return;
    }

    const ratio = Math.min(1, 960 / Math.max(width, height));
    const targetW = Math.max(2, Math.round(width * ratio));
    const targetH = Math.max(2, Math.round(height * ratio));
    if (canvas.width !== targetW) canvas.width = targetW;
    if (canvas.height !== targetH) canvas.height = targetH;
    const video = mediaEl instanceof HTMLVideoElement ? mediaEl : null;
    const { gl, program, videoTex, uvBuf, uLutSize, uIntensity } = st;
    let lastSrcSize = '';
    let allocatedSize = '';
    const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const drawFrame = () => {
      if (gl.isContextLost() || (video && video.readyState < 2)) return;
      const srcW = video ? video.videoWidth : (mediaEl as HTMLImageElement).naturalWidth;
      const srcH = video ? video.videoHeight : (mediaEl as HTMLImageElement).naturalHeight;
      if (!srcW || !srcH) return;
      if (Math.max(srcW, srcH) > maxTextureSize) { onReady(false); return; }
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(program);
      const size = `${srcW}x${srcH}`;
      if (size !== lastSrcSize) {
        gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
        gl.bufferData(gl.ARRAY_BUFFER, computeFittedUvs(srcW, srcH, width, height, objectFit), gl.DYNAMIC_DRAW);
        lastSrcSize = size;
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, videoTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
      try {
        if (allocatedSize !== size) {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, mediaEl);
          allocatedSize = size;
        } else {
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, mediaEl);
        }
        gl.uniform1f(uLutSize, lut.size);
        gl.uniform1f(uIntensity, intensity);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        onReady(gl.getError() === gl.NO_ERROR);
      } catch {
        onReady(false);
      }
    };
    const onEmpty = () => onReady(false);
    drawFrame();
    const events = video ? ['loadeddata', 'seeked'] : ['load'];
    for (const event of events) mediaEl.addEventListener(event, drawFrame);
    mediaEl.addEventListener('emptied', onEmpty);
    mediaEl.addEventListener('error', onEmpty);
    let frameId = 0;
    let rafId = 0;
    if (isPlaying && video) {
      if (typeof video.requestVideoFrameCallback === 'function') {
        const tick = () => { drawFrame(); frameId = video.requestVideoFrameCallback(tick); };
        frameId = video.requestVideoFrameCallback(tick);
      } else {
        const tick = () => { drawFrame(); rafId = requestAnimationFrame(tick); };
        rafId = requestAnimationFrame(tick);
      }
    }
    return () => {
      for (const event of events) mediaEl.removeEventListener(event, drawFrame);
      mediaEl.removeEventListener('emptied', onEmpty);
      mediaEl.removeEventListener('error', onEmpty);
      if (frameId) video?.cancelVideoFrameCallback(frameId);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [mediaEl, lut, lutUrl, intensity, width, height, objectFit, isPlaying, contextVersion, onReady]);

  return (
    <canvas
      ref={canvasRef}
      data-lut-canvas="true"
      className="w-full h-full block pointer-events-none"
    />
  );
};

interface FilmGrainOverlayProps {
  intensity: number;
  playhead: number;
}

export const FilmGrainOverlay: React.FC<FilmGrainOverlayProps> = ({ intensity, playhead }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pixels = useRef<ImageData | null>(null);
  const grainFrame = Math.floor(playhead * 24);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const img = pixels.current ??= ctx.createImageData(w, h);
    const data = img.data;

    // Deterministic 24fps film grain seed so scrubbing & pausing feel authentic
    let seed = ((grainFrame + 1) * 2654435761) >>> 0;
    const nextRand = () => {
      seed = (1664525 * seed + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = 0; i < data.length; i += 4) {
      const n = nextRand();
      const val = Math.round(128 + (n - 0.5) * 180);
      data[i] = val;
      data[i + 1] = val;
      data[i + 2] = val;
      data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, [grainFrame]);

  return (
    <canvas
      ref={canvasRef}
      data-film-grain="true"
      width={192}
      height={192}
      style={{
        opacity: Math.min(0.55, Math.max(0, intensity * 0.45)),
        mixBlendMode: 'overlay',
      }}
      className="absolute inset-0 w-full h-full pointer-events-none"
    />
  );
};
