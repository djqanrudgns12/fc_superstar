export const MAX_JUMBOTRON_IMAGES = 8;

const LED_BG_TOP = '#07132B';
const LED_BG_BOTTOM = '#0E2452';
const LED_BG_RGB = { r: 7, g: 19, b: 43 };

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function rgbDist(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function pixelLuminance(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function pixelSaturation(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  if (max === 0) return 0;
  const min = Math.min(r, g, b);
  return (max - min) / max;
}

function canvasToOptimizedDataUrl(canvas: HTMLCanvasElement): string {
  try {
    const webp = canvas.toDataURL('image/webp', 0.86);
    if (webp.startsWith('data:image/webp')) {
      return webp;
    }
  } catch {
    // Fallback below
  }
  return canvas.toDataURL('image/jpeg', 0.88);
}

function drawVignetteAndScanlines(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  edgeAlpha = 0.42
): void {
  // Subtle horizontal LED scanlines
  ctx.fillStyle = 'rgba(255, 255, 255, 0.024)';
  for (let y = 0; y < h; y += 4) {
    ctx.fillRect(0, y, w, 1);
  }

  // Smooth perimeter vignette into #0B0E16 frame
  const grad = ctx.createRadialGradient(
    w * 0.5,
    h * 0.5,
    Math.min(w, h) * 0.34,
    w * 0.5,
    h * 0.5,
    Math.max(w, h) * 0.72
  );
  grad.addColorStop(0, 'rgba(11, 14, 22, 0)');
  grad.addColorStop(1, `rgba(11, 14, 22, ${edgeAlpha})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
}

function paintDarkLedBackdrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  accent?: { r: number; g: number; b: number }
): void {
  const bgGrad = ctx.createLinearGradient(0, 0, w, h);
  bgGrad.addColorStop(0, LED_BG_TOP);
  bgGrad.addColorStop(0.55, LED_BG_BOTTOM);
  bgGrad.addColorStop(1, '#09183B');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle diagonal stadium LED light ribbons (electric cyan & neon magenta)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(-w * 0.08, h * 0.9);
  ctx.lineTo(w * 0.24, -h * 0.05);
  ctx.lineTo(w * 0.42, -h * 0.05);
  ctx.lineTo(w * 0.1, h * 0.95);
  ctx.closePath();
  ctx.fillStyle = 'rgba(0, 212, 255, 0.14)';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(w * 0.64, h * 1.05);
  ctx.lineTo(w * 0.92, -h * 0.05);
  ctx.lineTo(w * 1.08, -h * 0.05);
  ctx.lineTo(w * 0.8, h * 1.05);
  ctx.closePath();
  ctx.fillStyle = 'rgba(200, 75, 255, 0.12)';
  ctx.fill();

  ctx.fillStyle = 'rgba(0, 212, 255, 0.22)';
  ctx.fillRect(0, h - 2, w, 2);
  ctx.restore();

  if (accent) {
    const glow = ctx.createRadialGradient(
      w * 0.5,
      h * 0.5,
      4,
      w * 0.5,
      h * 0.5,
      Math.max(w, h) * 0.56
    );
    glow.addColorStop(0, `rgba(${accent.r}, ${accent.g}, ${accent.b}, 0.16)`);
    glow.addColorStop(1, `rgba(${accent.r}, ${accent.g}, ${accent.b}, 0)`);
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
  }
}

/**
 * Optimizes any sponsor logo, transparent PNG, solid banner, or photograph to blend
 * seamlessly into the stadium's dark #0B0E16 LED jumbotron without white glare or black bars.
 */
export function optimizeImageElementToCanvas(
  img: HTMLImageElement,
  targetW = 280,
  targetH = 192
): HTMLCanvasElement {
  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetW;
  outCanvas.height = targetH;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return outCanvas;

  const naturalW = Math.max(1, img.naturalWidth || img.width || targetW);
  const naturalH = Math.max(1, img.naturalHeight || img.height || targetH);

  // Build working canvas at manageable resolution for fast border/pixel analysis
  const workScale = Math.min(360 / naturalW, 240 / naturalH, 1);
  const workW = Math.max(2, Math.round(naturalW * workScale));
  const workH = Math.max(2, Math.round(naturalH * workScale));

  const workCanvas = document.createElement('canvas');
  workCanvas.width = workW;
  workCanvas.height = workH;
  const workCtx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!workCtx) {
    paintDarkLedBackdrop(outCtx, targetW, targetH);
    const s = Math.min(targetW / naturalW, targetH / naturalH);
    outCtx.drawImage(img, (targetW - naturalW * s) * 0.5, (targetH - naturalH * s) * 0.5, naturalW * s, naturalH * s);
    return outCanvas;
  }

  workCtx.imageSmoothingEnabled = true;
  workCtx.imageSmoothingQuality = 'high';
  workCtx.drawImage(img, 0, 0, workW, workH);

  let imageData: ImageData;
  try {
    imageData = workCtx.getImageData(0, 0, workW, workH);
  } catch {
    // Tainted cross-origin canvas fallback: draw centered on dark LED backdrop
    paintDarkLedBackdrop(outCtx, targetW, targetH);
    const s = Math.min(targetW / naturalW, targetH / naturalH);
    outCtx.drawImage(img, (targetW - naturalW * s) * 0.5, (targetH - naturalH * s) * 0.5, naturalW * s, naturalH * s);
    drawVignetteAndScanlines(outCtx, targetW, targetH, 0.35);
    return outCanvas;
  }

  const data = imageData.data;

  // 1. Sample 2px-deep perimeter border pixels across all 4 edges
  const borderIndices: number[] = [];
  for (let y = 0; y < workH; y++) {
    for (let x = 0; x < workW; x++) {
      if (x < 2 || x >= workW - 2 || y < 2 || y >= workH - 2) {
        borderIndices.push(y * workW + x);
      }
    }
  }

  let transparentBorderCount = 0;
  const bucketMap = new Map<number, { count: number; sumR: number; sumG: number; sumB: number }>();

  for (const idx of borderIndices) {
    const p = idx * 4;
    const a = data[p + 3];
    if (a < 30) {
      transparentBorderCount++;
      continue;
    }
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const bucketKey = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const entry = bucketMap.get(bucketKey);
    if (entry) {
      entry.count++;
      entry.sumR += r;
      entry.sumG += g;
      entry.sumB += b;
    } else {
      bucketMap.set(bucketKey, { count: 1, sumR: r, sumG: g, sumB: b });
    }
  }

  const transparentRatio = borderIndices.length > 0 ? transparentBorderCount / borderIndices.length : 0;

  let bgR = 11;
  let bgG = 14;
  let bgB = 22;
  let opaqueBorderCount = borderIndices.length - transparentBorderCount;
  let dominantCount = 0;

  for (const entry of bucketMap.values()) {
    if (entry.count > dominantCount) {
      dominantCount = entry.count;
      bgR = Math.round(entry.sumR / entry.count);
      bgG = Math.round(entry.sumG / entry.count);
      bgB = Math.round(entry.sumB / entry.count);
    }
  }

  let uniformMatches = 0;
  if (opaqueBorderCount > 0) {
    for (const idx of borderIndices) {
      const p = idx * 4;
      if (data[p + 3] < 30) continue;
      if (rgbDist(data[p], data[p + 1], data[p + 2], bgR, bgG, bgB) <= 52) {
        uniformMatches++;
      }
    }
  }
  const edgeUniformity = opaqueBorderCount > 0 ? uniformMatches / opaqueBorderCount : 0;
  const edgeLum = pixelLuminance(bgR, bgG, bgB);

  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';

  // ── Branch 1: Already Dark-LED Harmonized ──
  if (
    transparentRatio < 0.4 &&
    edgeUniformity >= 0.72 &&
    bgR <= 36 &&
    bgG <= 52 &&
    bgB <= 96
  ) {
    outCtx.fillStyle = LED_BG_TOP;
    outCtx.fillRect(0, 0, targetW, targetH);
    const scale = Math.min(targetW / naturalW, targetH / naturalH);
    const dw = naturalW * scale;
    const dh = naturalH * scale;
    outCtx.drawImage(img, (targetW - dw) * 0.5, (targetH - dh) * 0.5, dw, dh);
    drawVignetteAndScanlines(outCtx, targetW, targetH, 0.35);
    return outCanvas;
  }

  // ── Branch 2: Uniform Light/White Background Logo OR Transparent PNG ──
  const isLightLogoBg = transparentRatio < 0.4 && edgeUniformity >= 0.55 && edgeLum >= 170;
  const isTransparentPng = transparentRatio >= 0.4;

  if (isLightLogoBg || isTransparentPng) {
    const totalPixels = workW * workH;
    const bgMask = new Uint8Array(totalPixels);

    if (isLightLogoBg) {
      // 4-connected BFS flood fill from uniform light border pixels
      const queue = new Int32Array(totalPixels);
      let head = 0;
      let tail = 0;

      const matchesEdgeBg = (p: number, tol: number): boolean => {
        if (data[p + 3] < 24) return true;
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];
        if (rgbDist(r, g, b, bgR, bgG, bgB) <= tol) return true;
        const lum = pixelLuminance(r, g, b);
        const sat = pixelSaturation(r, g, b);
        return lum >= 225 && sat <= 0.14;
      };

      for (const idx of borderIndices) {
        if (bgMask[idx] === 0 && matchesEdgeBg(idx * 4, 58)) {
          bgMask[idx] = 1;
          queue[tail++] = idx;
        }
      }

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % workW;
        const cy = (cur - cx) / workW;

        if (cx > 0) {
          const n = cur - 1;
          if (bgMask[n] === 0 && matchesEdgeBg(n * 4, 54)) {
            bgMask[n] = 1;
            queue[tail++] = n;
          }
        }
        if (cx + 1 < workW) {
          const n = cur + 1;
          if (bgMask[n] === 0 && matchesEdgeBg(n * 4, 54)) {
            bgMask[n] = 1;
            queue[tail++] = n;
          }
        }
        if (cy > 0) {
          const n = cur - workW;
          if (bgMask[n] === 0 && matchesEdgeBg(n * 4, 54)) {
            bgMask[n] = 1;
            queue[tail++] = n;
          }
        }
        if (cy + 1 < workH) {
          const n = cur + workW;
          if (bgMask[n] === 0 && matchesEdgeBg(n * 4, 54)) {
            bgMask[n] = 1;
            queue[tail++] = n;
          }
        }
      }

      // Knock out enclosed pure-white letter counters (e.g., inside R, d, B)
      if (edgeLum >= 215) {
        let nonMaskedCount = 0;
        const interiorWhiteIndices: number[] = [];
        for (let i = 0; i < totalPixels; i++) {
          if (bgMask[i] === 1) continue;
          nonMaskedCount++;
          const p = i * 4;
          const r = data[p];
          const g = data[p + 1];
          const b = data[p + 2];
          if (
            rgbDist(r, g, b, bgR, bgG, bgB) <= 28 &&
            pixelLuminance(r, g, b) >= 232 &&
            pixelSaturation(r, g, b) <= 0.09
          ) {
            interiorWhiteIndices.push(i);
          }
        }
        if (nonMaskedCount > 0 && interiorWhiteIndices.length / nonMaskedCount < 0.22) {
          for (const idx of interiorWhiteIndices) {
            bgMask[idx] = 1;
          }
        }
      }

      // Feather anti-aliased fringe pixels adjacent to background and de-fringe edge matte
      for (let i = 0; i < totalPixels; i++) {
        if (bgMask[i] === 1) continue;
        const x = i % workW;
        const y = (i - x) / workW;
        const hasBgNeighbor =
          (x > 0 && bgMask[i - 1] === 1) ||
          (x + 1 < workW && bgMask[i + 1] === 1) ||
          (y > 0 && bgMask[i - workW] === 1) ||
          (y + 1 < workH && bgMask[i + workW] === 1);
        if (!hasBgNeighbor) continue;

        const p = i * 4;
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];
        const dist = rgbDist(r, g, b, bgR, bgG, bgB);
        const sat = pixelSaturation(r, g, b);
        if (dist <= 95 && sat < 0.35) {
          const alphaFactor = Math.max(0.18, Math.min(1, dist / 95));
          data[p + 3] = clampByte(data[p + 3] * alphaFactor);
          // Un-premultiply matte color out of RGB
          data[p] = clampByte((r - (1 - alphaFactor) * bgR) / alphaFactor);
          data[p + 1] = clampByte((g - (1 - alphaFactor) * bgG) / alphaFactor);
          data[p + 2] = clampByte((b - (1 - alphaFactor) * bgB) / alphaFactor);
        }
      }

      for (let i = 0; i < totalPixels; i++) {
        if (bgMask[i] === 1) {
          data[i * 4 + 3] = 0;
        }
      }
    }

    // Tight foreground bounding box & foreground stats
    let minX = workW;
    let minY = workH;
    let maxX = -1;
    let maxY = -1;
    let fgTotal = 0;
    let fgDarkLowSat = 0;
    let accR = 0;
    let accG = 0;
    let accB = 0;
    let accWeight = 0;

    for (let y = 0; y < workH; y++) {
      for (let x = 0; x < workW; x++) {
        const i = y * workW + x;
        const p = i * 4;
        const a = data[p + 3];
        if (a <= 24) continue;

        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;

        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];
        const lum = pixelLuminance(r, g, b);
        const sat = pixelSaturation(r, g, b);

        fgTotal++;
        if (lum < 75 && sat < 0.22) {
          fgDarkLowSat++;
        }
        if (sat > 0.28 && lum > 45) {
          const w = sat * (a / 255);
          accR += r * w;
          accG += g * w;
          accB += b * w;
          accWeight += w;
        }
      }
    }

    // Fallback if flood fill eliminated everything
    if (maxX < minX || maxY < minY || fgTotal === 0) {
      paintDarkLedBackdrop(outCtx, targetW, targetH, { r: 212, g: 175, b: 55 });
      const s = Math.min(targetW / naturalW, targetH / naturalH);
      outCtx.drawImage(img, (targetW - naturalW * s) * 0.5, (targetH - naturalH * s) * 0.5, naturalW * s, naturalH * s);
      drawVignetteAndScanlines(outCtx, targetW, targetH, 0.35);
      return outCanvas;
    }

    const fgDarkLowSatRatio = fgDarkLowSat / fgTotal;
    const accentColor =
      accWeight > 0
        ? {
            r: clampByte(accR / accWeight),
            g: clampByte(accG / accWeight),
            b: clampByte(accB / accWeight),
          }
        : { r: 212, g: 175, b: 55 };

    // Enhance foreground colors specifically for dark stadium LED contrast
    for (let i = 0; i < totalPixels; i++) {
      const p = i * 4;
      if (data[p + 3] <= 0) continue;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const lum = pixelLuminance(r, g, b);
      const sat = pixelSaturation(r, g, b);

      if (fgDarkLowSatRatio > 0.58) {
        // Mostly dark monochrome logo -> convert to crisp warm-white LED typography
        if (sat < 0.25 && lum < 140) {
          const newLum = 245 - lum * 0.85;
          data[p] = clampByte(newLum);
          data[p + 1] = clampByte(newLum * 0.99);
          data[p + 2] = clampByte(newLum * 0.97);
        }
      } else {
        // Colored logo: boost saturation 1.12x & micro-contrast 1.06x, lift deep shadows slightly
        const avg = (r + g + b) / 3;
        let sr = avg + (r - avg) * 1.12;
        let sg = avg + (g - avg) * 1.12;
        let sb = avg + (b - avg) * 1.12;
        sr = 128 + (sr - 128) * 1.06;
        sg = 128 + (sg - 128) * 1.06;
        sb = 128 + (sb - 128) * 1.06;
        if (lum < 45) {
          const lift = (45 - lum) * 0.25;
          sr += lift;
          sg += lift;
          sb += lift;
        }
        data[p] = clampByte(sr);
        data[p + 1] = clampByte(sg);
        data[p + 2] = clampByte(sb);
      }
    }

    workCtx.putImageData(imageData, 0, 0);

    // Draw trimmed logo centered onto rich dark LED panel
    paintDarkLedBackdrop(outCtx, targetW, targetH, accentColor);
    drawVignetteAndScanlines(outCtx, targetW, targetH, 0.25);

    const cropW = maxX - minX + 1;
    const cropH = maxY - minY + 1;
    const fitW = targetW * 0.88;
    const fitH = targetH * 0.84;
    const drawScale = Math.min(fitW / cropW, fitH / cropH);
    const dw = Math.max(1, cropW * drawScale);
    const dh = Math.max(1, cropH * drawScale);
    const dx = (targetW - dw) * 0.5;
    const dy = (targetH - dh) * 0.5;

    outCtx.save();
    outCtx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    outCtx.shadowBlur = 8;
    outCtx.drawImage(workCanvas, minX, minY, cropW, cropH, dx, dy, dw, dh);
    outCtx.restore();

    return outCanvas;
  }

  // ── Branch 3: Uniform Colored Background Banner ──
  if (edgeUniformity >= 0.55 && edgeLum < 170) {
    const mixR = clampByte(bgR * 0.7 + LED_BG_RGB.r * 0.3);
    const mixG = clampByte(bgG * 0.7 + LED_BG_RGB.g * 0.3);
    const mixB = clampByte(bgB * 0.7 + LED_BG_RGB.b * 0.3);
    outCtx.fillStyle = `rgb(${mixR}, ${mixG}, ${mixB})`;
    outCtx.fillRect(0, 0, targetW, targetH);

    const scale = Math.min((targetW * 0.96) / naturalW, (targetH * 0.96) / naturalH);
    const dw = naturalW * scale;
    const dh = naturalH * scale;
    outCtx.save();
    outCtx.filter = 'contrast(1.06) saturate(1.08)';
    outCtx.drawImage(img, (targetW - dw) * 0.5, (targetH - dh) * 0.5, dw, dh);
    outCtx.restore();

    drawVignetteAndScanlines(outCtx, targetW, targetH, 0.55);
    return outCanvas;
  }

  // ── Branch 4: Full Photograph / Multi-Color Graphic ──
  // Darkened cover-fit ambient fill eliminates black letterbox bars
  const coverScale = Math.max(targetW / naturalW, targetH / naturalH);
  const cw = naturalW * coverScale;
  const ch = naturalH * coverScale;
  outCtx.save();
  outCtx.filter = 'blur(8px) brightness(0.42) saturate(1.1)';
  outCtx.drawImage(img, (targetW - cw) * 0.5, (targetH - ch) * 0.5, cw, ch);
  outCtx.restore();

  const containScale = Math.min(targetW / naturalW, targetH / naturalH);
  const dw = naturalW * containScale;
  const dh = naturalH * containScale;
  outCtx.save();
  outCtx.filter = 'contrast(1.05) saturate(1.07)';
  outCtx.drawImage(img, (targetW - dw) * 0.5, (targetH - dh) * 0.5, dw, dh);
  outCtx.restore();

  drawVignetteAndScanlines(outCtx, targetW, targetH, 0.52);
  return outCanvas;
}

export function optimizeJumbotronImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('파일을 읽을 수 없습니다.'));
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      if (!src) {
        reject(new Error('빈 이미지 데이터입니다.'));
        return;
      }
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = optimizeImageElementToCanvas(img, 280, 192);
          resolve(canvasToOptimizedDataUrl(canvas));
        } catch {
          resolve(src);
        }
      };
      img.onerror = () => reject(new Error('이미지 형식을 불러올 수 없습니다.'));
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

export function optimizeJumbotronImageUrl(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const cleanUrl = url.trim();
    if (!cleanUrl) {
      reject(new Error('유효한 이미지 주소를 입력해 주세요.'));
      return;
    }
    const img = new Image();
    if (/^https?:\/\//i.test(cleanUrl)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      try {
        const canvas = optimizeImageElementToCanvas(img, 280, 192);
        // Verify canvas is not tainted before exporting data URL
        const ctx = canvas.getContext('2d');
        ctx?.getImageData(0, 0, 1, 1);
        resolve(canvasToOptimizedDataUrl(canvas));
      } catch {
        // CORS blocked pixel extraction: fall back to raw URL so preview still renders
        resolve(cleanUrl);
      }
    };
    img.onerror = () => {
      // Allow preview fallback cleanly if CORS probe blocks anonymous fetch
      resolve(cleanUrl);
    };
    img.src = cleanUrl;
  });
}
