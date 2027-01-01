import {
  AcidMonsterAnimKey,
  BatAnimKey,
  GaryAnimKey,
  GreenMutantAnimKey,
  PurpleHoundAnimKey,
  SpriteFrame,
} from './types';

export interface ProcessedSpriteSheets {
  garyGrid: SpriteFrame[][];
  batGrid: SpriteFrame[][];
  garyAnims: Record<GaryAnimKey, SpriteFrame[]>;
  batAnims: Record<BatAnimKey, SpriteFrame[]>;
  waterBeastAnims: Record<AcidMonsterAnimKey, SpriteFrame[]>;
  swampSpitterAnims: Record<AcidMonsterAnimKey, SpriteFrame[]>;
  greenMutantAnims: Record<GreenMutantAnimKey, SpriteFrame[]>;
  purpleHoundAnims: Record<PurpleHoundAnimKey, SpriteFrame[]>;
  garyPortrait: string;
  batPortrait: string;
}

const GARY_SHEET_URL = '/assets/aistudio/1797150544856_8dffb5e9.jpg';
const BAT_SHEET_URL = '/assets/aistudio/1797150553245_6595efe4.jpg';
const WATER_BEAST_SHEET_URL = '/assets/aistudio/1797406634943_80b171cc.jpg';
const SWAMP_SPITTER_SHEET_URL = '/assets/aistudio/1797406642060_bf8ec9d9.jpg';
const GREEN_MUTANT_SHEET_URL = '/assets/aistudio/1797409813266_16668dbe.jpg';
const PURPLE_HOUND_SHEET_URL = '/assets/aistudio/1797409914730_850adef9.jpg';

interface ClearRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const yieldFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 16));

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

function isBackgroundOrShadow(r: number, g: number, b: number): boolean {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = max - min;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;

  if (lum >= 172 && chroma <= 32 && b >= r - 2) {
    return true;
  }

  if (lum >= 134 && lum < 172 && chroma <= 26 && b >= r - 2 && b >= g - 3) {
    return true;
  }

  return false;
}

function isInteriorBackgroundGap(r: number, g: number, b: number): boolean {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = max - min;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  return lum >= 182 && lum <= 228 && chroma <= 26 && b - r >= 6;
}

// Reusable scratch buffers to keep mobile browser memory low across sheets
let scratchMask: Uint8Array | null = null;
let scratchQueue: Int32Array | null = null;

function getScratchBuffers(total: number): { bgMask: Uint8Array; queue: Int32Array } {
  if (!scratchMask || scratchMask.length < total) {
    scratchMask = new Uint8Array(total);
  } else {
    scratchMask.fill(0, 0, total);
  }
  if (!scratchQueue || scratchQueue.length < total) {
    scratchQueue = new Int32Array(total);
  }
  return { bgMask: scratchMask, queue: scratchQueue };
}

function findRowBandsFromData(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  startY: number
): Array<[number, number]> {
  const rowCounts = new Int32Array(h);

  for (let y = startY; y < h; y++) {
    let count = 0;
    const rowOffset = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (data[rowOffset + x * 4 + 3] > 25) count++;
    }
    rowCounts[y] = count;
  }

  const rawBands: Array<[number, number]> = [];
  let inBand = false;
  let bandStart = 0;
  for (let y = startY; y < h; y++) {
    if (rowCounts[y] > 6) {
      if (!inBand) {
        inBand = true;
        bandStart = y;
      }
    } else if (inBand) {
      if (y - bandStart >= 25) {
        rawBands.push([bandStart, y - 1]);
      }
      inBand = false;
    }
  }
  if (inBand && h - bandStart >= 25) {
    rawBands.push([bandStart, h - 1]);
  }

  if (rawBands.length === 4) {
    return rawBands;
  }

  const usable = h - startY;
  const bandH = usable / 4;
  return [0, 1, 2, 3].map((r) => [
    Math.floor(startY + r * bandH),
    Math.floor(startY + (r + 1) * bandH) - 1,
  ]);
}

function processSheetToAtlas(
  img: HTMLImageElement,
  headerCutY: number,
  clearRects: ClearRect[] = [],
  explicitRowBands?: Array<[number, number]>,
  cols = 8,
  startX = 0,
  endX?: number
): SpriteFrame[][] {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const total = w * h;
  const { bgMask, queue } = getScratchBuffers(total);
  let qHead = 0;
  let qTail = 0;

  // Clear top title banner cleanly
  for (let y = 0; y < headerCutY; y++) {
    const rowOffset = y * w;
    for (let x = 0; x < w; x++) {
      bgMask[rowOffset + x] = 1;
    }
  }

  // Clear inline section label boxes
  for (const rect of clearRects) {
    const rx0 = Math.max(0, rect.x0);
    const ry0 = Math.max(headerCutY, rect.y0);
    const rx1 = Math.min(w - 1, rect.x1);
    const ry1 = Math.min(h - 1, rect.y1);
    for (let y = ry0; y <= ry1; y++) {
      const rowOffset = y * w;
      for (let x = rx0; x <= rx1; x++) {
        bgMask[rowOffset + x] = 1;
      }
    }
  }

  const enqueueIfBg = (x: number, y: number) => {
    if (x < 0 || x >= w || y < headerCutY || y >= h) return;
    const idx = y * w + x;
    if (bgMask[idx]) return;
    const p = idx * 4;
    if (isBackgroundOrShadow(data[p], data[p + 1], data[p + 2])) {
      bgMask[idx] = 1;
      queue[qTail++] = idx;
    }
  };

  for (let x = 0; x < w; x++) {
    enqueueIfBg(x, headerCutY);
    enqueueIfBg(x, h - 1);
  }
  for (let y = headerCutY; y < h; y++) {
    enqueueIfBg(0, y);
    enqueueIfBg(w - 1, y);
  }
  for (let c = 1; c < 8; c++) {
    const gx = Math.round((w / 8) * c);
    for (let y = headerCutY; y < h; y += 2) {
      enqueueIfBg(gx, y);
    }
  }

  while (qHead < qTail) {
    const idx = queue[qHead++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0) enqueueIfBg(x - 1, y);
    if (x < w - 1) enqueueIfBg(x + 1, y);
    if (y > headerCutY) enqueueIfBg(x, y - 1);
    if (y < h - 1) enqueueIfBg(x, y + 1);
  }

  for (let y = headerCutY; y < h; y++) {
    const rowOffset = y * w;
    for (let x = 0; x < w; x++) {
      const idx = rowOffset + x;
      if (bgMask[idx]) continue;
      const p = idx * 4;
      if (isInteriorBackgroundGap(data[p], data[p + 1], data[p + 2])) {
        bgMask[idx] = 1;
      }
    }
  }

  for (let i = 0; i < total; i++) {
    if (bgMask[i]) {
      data[i * 4 + 3] = 0;
    } else {
      const x = i % w;
      const y = (i - x) / w;
      let bgNeighbors = 0;
      if (x > 0 && bgMask[i - 1]) bgNeighbors++;
      if (x < w - 1 && bgMask[i + 1]) bgNeighbors++;
      if (y > 0 && bgMask[i - w]) bgNeighbors++;
      if (y < h - 1 && bgMask[i + w]) bgNeighbors++;
      if (bgNeighbors > 0) {
        const p = i * 4;
        const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
        if (lum > 155) {
          data[p + 3] = bgNeighbors >= 2 ? 90 : 185;
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);

  // Slice frame coordinates directly from the single atlas canvas (zero extra canvas allocations!)
  const rowBands = explicitRowBands ?? findRowBandsFromData(data, w, h, headerCutY);
  const grid: SpriteFrame[][] = [];

  for (let r = 0; r < 4; r++) {
    const [y0, y1] = rowBands[r];
    const rowFrames: SpriteFrame[] = [];
    const maxUsableX = endX !== undefined ? Math.min(w, endX) : w;
    const usableW = maxUsableX - startX;
    const cellW = usableW / cols;

    const colBounds: number[] = [startX];
    for (let c = 1; c < cols; c++) {
      const nominalX = Math.round(startX + c * cellW);
      let bestX = nominalX;
      let bestCount = Number.POSITIVE_INFINITY;
      for (
        let x = Math.max(startX + 4, nominalX - 24);
        x <= Math.min(maxUsableX - 8, nominalX + 24);
        x++
      ) {
        let count = 0;
        for (let y = y0; y <= y1; y++) {
          if (data[(y * w + x) * 4 + 3] > 30) count++;
        }
        if (count < bestCount) {
          bestCount = count;
          bestX = x;
        }
      }
      colBounds.push(bestX);
    }
    colBounds.push(maxUsableX);

    for (let c = 0; c < cols; c++) {
      const x0 = colBounds[c];
      const x1 = colBounds[c + 1] - 1;

      let minX = x1;
      let maxX = x0;
      let minY = y1;
      let maxY = y0;
      let found = false;
      let footY = y0;

      for (let y = y0; y <= y1; y++) {
        const rowOffset = y * w;
        for (let x = x0; x <= x1; x++) {
          const a = data[(rowOffset + x) * 4 + 3];
          if (a > 35) {
            found = true;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
            if (a > 180) {
              footY = Math.max(footY, y);
            }
          }
        }
      }

      if (!found || maxX <= minX || maxY <= minY) {
        rowFrames.push({
          atlas: canvas,
          sx: 0,
          sy: 0,
          w: 1,
          h: 1,
          footOffsetY: 1,
        });
        continue;
      }

      const pad = 2;
      const sx = Math.max(0, minX - pad);
      const sy = Math.max(0, minY - pad);
      const sw = Math.min(w - sx, maxX - minX + 1 + pad * 2);
      const sh = Math.min(h - sy, maxY - minY + 1 + pad * 2);

      rowFrames.push({
        atlas: canvas,
        sx,
        sy,
        w: sw,
        h: sh,
        footOffsetY: Math.max(1, footY - sy),
      });
    }

    grid.push(rowFrames);
  }

  return grid;
}

function makePortraitDataUrl(frame: SpriteFrame): string {
  const c = document.createElement('canvas');
  c.width = 120;
  c.height = 120;
  const ctx = c.getContext('2d')!;
  const scale = Math.min(104 / frame.w, 104 / frame.h);
  const dw = frame.w * scale;
  const dh = frame.h * scale;
  ctx.drawImage(
    frame.atlas,
    frame.sx,
    frame.sy,
    frame.w,
    frame.h,
    (120 - dw) / 2,
    (120 - dh) / 2,
    dw,
    dh
  );
  const url = c.toDataURL('image/png');
  c.width = 0;
  c.height = 0;
  return url;
}

let cachedPromise: Promise<ProcessedSpriteSheets> | null = null;

export function loadProcessedSprites(): Promise<ProcessedSpriteSheets> {
  if (cachedPromise) return cachedPromise;

  cachedPromise = (async () => {
    // Process sheets sequentially with frame yields so mobile browsers never spike RAM
    const garyImg = await loadImage(GARY_SHEET_URL);
    const garyGrid = processSheetToAtlas(garyImg, 78);
    await yieldFrame();

    const batImg = await loadImage(BAT_SHEET_URL);
    const batGrid = processSheetToAtlas(batImg, 95);
    await yieldFrame();

    const waterBeastImg = await loadImage(WATER_BEAST_SHEET_URL);
    const waterGrid = processSheetToAtlas(
      waterBeastImg,
      95,
      [
        { x0: 0, y0: 110, x1: 420, y1: 137 },
        { x0: 0, y0: 262, x1: 420, y1: 292 },
        { x0: 0, y0: 422, x1: 420, y1: 450 },
        { x0: 0, y0: 580, x1: 620, y1: 610 },
      ],
      [
        [138, 256],
        [295, 416],
        [452, 576],
        [612, 740],
      ]
    );
    await yieldFrame();

    const swampSpitterImg = await loadImage(SWAMP_SPITTER_SHEET_URL);
    const spitterGrid = processSheetToAtlas(
      swampSpitterImg,
      95,
      [
        { x0: 0, y0: 112, x1: 420, y1: 141 },
        { x0: 0, y0: 266, x1: 420, y1: 296 },
        { x0: 0, y0: 414, x1: 520, y1: 444 },
        { x0: 0, y0: 580, x1: 620, y1: 610 },
      ],
      [
        [133, 256],
        [297, 408],
        [446, 572],
        [612, 740],
      ]
    );
    await yieldFrame();

    const greenMutantImg = await loadImage(GREEN_MUTANT_SHEET_URL);
    const greenGrid = processSheetToAtlas(
      greenMutantImg,
      95,
      [{ x0: 0, y0: 95, x1: 205, y1: 755 }],
      [
        [115, 254],
        [272, 412],
        [424, 578],
        [596, 738],
      ],
      7,
      210
    );
    await yieldFrame();

    const purpleHoundImg = await loadImage(PURPLE_HOUND_SHEET_URL);
    const houndGrid = processSheetToAtlas(
      purpleHoundImg,
      100,
      [{ x0: 0, y0: 100, x1: 213, y1: 755 }],
      [
        [115, 275],
        [285, 435],
        [440, 585],
        [590, 745],
      ],
      7,
      214,
      1300
    );

    // Free large scratch buffers once all sheets are processed
    scratchMask = null;
    scratchQueue = null;

    const garyAnims: Record<GaryAnimKey, SpriteFrame[]> = {
      idle: [garyGrid[0][0], garyGrid[0][3], garyGrid[0][4], garyGrid[0][6]],
      idleBat: [garyGrid[0][5], garyGrid[0][0]],
      run: [
        garyGrid[1][0],
        garyGrid[1][1],
        garyGrid[1][2],
        garyGrid[1][3],
        garyGrid[1][4],
        garyGrid[1][5],
        garyGrid[1][6],
        garyGrid[1][7],
      ],
      sprint: [
        garyGrid[1][2],
        garyGrid[1][3],
        garyGrid[1][4],
        garyGrid[1][5],
        garyGrid[1][7],
      ],
      jump: [garyGrid[2][6]],
      fall: [garyGrid[2][7]],
      batSwing: [garyGrid[2][0], garyGrid[2][1]],
      wrenchSwing: [garyGrid[2][2]],
      tinker: [garyGrid[2][3], garyGrid[2][4]],
      scan: [garyGrid[3][0], garyGrid[3][1]],
      hurt: [garyGrid[3][2], garyGrid[3][4]],
      victory: [garyGrid[3][7], garyGrid[3][6]],
      exhausted: [garyGrid[0][2], garyGrid[3][3]],
    };

    const batAnims: Record<BatAnimKey, SpriteFrame[]> = {
      fly: [
        batGrid[1][0],
        batGrid[1][1],
        batGrid[1][2],
        batGrid[1][4],
        batGrid[1][5],
        batGrid[1][6],
      ],
      hoverLove: [batGrid[0][4], batGrid[0][5], batGrid[0][6], batGrid[0][3]],
      chargeAcid: [batGrid[2][1], batGrid[2][2]],
      spitAcid: [batGrid[2][3], batGrid[2][4]],
      spitDive: [batGrid[2][6], batGrid[2][7]],
      alert: [batGrid[2][0], batGrid[3][0]],
      hurt: [batGrid[3][1]],
      carryWrench: [batGrid[3][4], batGrid[3][3]],
      cheer: [batGrid[0][6], batGrid[3][5], batGrid[3][7]],
      sleep: [batGrid[0][7]],
    };

    const waterBeastAnims: Record<AcidMonsterAnimKey, SpriteFrame[]> = {
      submerged: [waterGrid[0][0], waterGrid[0][1]],
      emerge: [
        waterGrid[0][2],
        waterGrid[0][3],
        waterGrid[0][4],
        waterGrid[0][5],
        waterGrid[0][6],
        waterGrid[0][7],
      ],
      idle: [
        waterGrid[1][0],
        waterGrid[1][1],
        waterGrid[1][2],
        waterGrid[1][3],
        waterGrid[1][4],
        waterGrid[1][5],
        waterGrid[1][6],
        waterGrid[1][7],
      ],
      attack: [
        waterGrid[2][0],
        waterGrid[2][1],
        waterGrid[2][2],
        waterGrid[2][3],
        waterGrid[2][5],
        waterGrid[2][6],
        waterGrid[2][7],
      ],
      spit: [waterGrid[2][1], waterGrid[2][4], waterGrid[2][4], waterGrid[2][5]],
      hurt: [waterGrid[3][0], waterGrid[3][1]],
      death: [
        waterGrid[3][2],
        waterGrid[3][3],
        waterGrid[3][4],
        waterGrid[3][5],
        waterGrid[3][6],
        waterGrid[3][7],
      ],
    };

    const swampSpitterAnims: Record<AcidMonsterAnimKey, SpriteFrame[]> = {
      submerged: [spitterGrid[0][0], spitterGrid[0][1]],
      emerge: [
        spitterGrid[0][2],
        spitterGrid[0][3],
        spitterGrid[0][4],
        spitterGrid[0][5],
        spitterGrid[0][6],
        spitterGrid[0][7],
      ],
      idle: [
        spitterGrid[1][0],
        spitterGrid[1][1],
        spitterGrid[1][2],
        spitterGrid[1][3],
        spitterGrid[1][4],
        spitterGrid[1][5],
        spitterGrid[1][6],
        spitterGrid[1][7],
      ],
      attack: [spitterGrid[2][0], spitterGrid[2][6], spitterGrid[2][7]],
      spit: [
        spitterGrid[2][1],
        spitterGrid[2][2],
        spitterGrid[2][3],
        spitterGrid[2][4],
        spitterGrid[2][5],
      ],
      hurt: [spitterGrid[3][0], spitterGrid[3][1], spitterGrid[3][2]],
      death: [
        spitterGrid[3][3],
        spitterGrid[3][4],
        spitterGrid[3][5],
        spitterGrid[3][6],
        spitterGrid[3][7],
      ],
    };

    const greenMutantAnims: Record<GreenMutantAnimKey, SpriteFrame[]> = {
      idle: [
        greenGrid[0][0],
        greenGrid[0][1],
        greenGrid[0][4],
        greenGrid[0][5],
        greenGrid[0][6],
      ],
      roar: [greenGrid[0][2], greenGrid[0][3]],
      walk: [
        greenGrid[1][0],
        greenGrid[1][1],
        greenGrid[1][2],
        greenGrid[1][3],
        greenGrid[1][4],
        greenGrid[1][5],
        greenGrid[1][6],
      ],
      swipe: [greenGrid[2][0], greenGrid[2][5]],
      smash: [greenGrid[2][6], greenGrid[2][1], greenGrid[2][2]],
      spit: [greenGrid[0][2], greenGrid[2][3], greenGrid[2][4], greenGrid[2][3]],
      hurt: [greenGrid[3][0], greenGrid[3][1], greenGrid[3][2]],
      death: [
        greenGrid[3][3],
        greenGrid[3][4],
        greenGrid[3][5],
        greenGrid[3][6],
      ],
    };

    const purpleHoundAnims: Record<PurpleHoundAnimKey, SpriteFrame[]> = {
      idle: [houndGrid[0][0], houndGrid[0][1], houndGrid[0][4], houndGrid[0][0]],
      bark: [houndGrid[0][2], houndGrid[0][3], houndGrid[0][5], houndGrid[0][6]],
      run: [
        houndGrid[1][0],
        houndGrid[1][1],
        houndGrid[1][2],
        houndGrid[1][3],
        houndGrid[1][4],
        houndGrid[1][5],
        houndGrid[1][6],
      ],
      lunge: [
        houndGrid[2][0],
        houndGrid[2][1],
        houndGrid[2][2],
        houndGrid[2][5],
        houndGrid[2][6],
        houndGrid[2][4],
        houndGrid[2][3],
      ],
      hurt: [houndGrid[3][0], houndGrid[3][1], houndGrid[3][2]],
      death: [
        houndGrid[3][3],
        houndGrid[3][4],
        houndGrid[3][5],
        houndGrid[3][6],
      ],
    };

    return {
      garyGrid,
      batGrid,
      garyAnims,
      batAnims,
      waterBeastAnims,
      swampSpitterAnims,
      greenMutantAnims,
      purpleHoundAnims,
      garyPortrait: makePortraitDataUrl(garyGrid[0][5]),
      batPortrait: makePortraitDataUrl(batGrid[0][4]),
    };
  })();

  return cachedPromise;
}
