export interface Vec2 {
  x: number;
  y: number;
}

export type CurlDirection = 'next' | 'previous';

export interface PageCurlGeometry {
  active: boolean;
  progress: number;
  corner: Vec2;
  peelPoint: Vec2;
  foldMidpoint: Vec2;
  foldNormal: Vec2;
  curlDepth: number;
  curlRadius: number;
  flatFrontPoly: Vec2[];
  revealedUnderPoly: Vec2[];
  curledBackPoly: Vec2[];
  reflectionMatrix: [number, number, number, number, number, number];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function constrainToCircle(point: Vec2, center: Vec2, radius: number): Vec2 {
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= radius || dist < 1e-6) return point;
  const scale = radius / dist;
  return {
    x: center.x + dx * scale,
    y: center.y + dy * scale,
  };
}

/**
 * Keeps a dragged corner physically bound to the left spine (x = 0)
 * so the sheet never stretches beyond inextensible paper limits.
 */
export function constrainPeelPoint(
  rawPoint: Vec2,
  width: number,
  height: number,
  corner: Vec2
): Vec2 {
  const w = Math.max(1, width);
  const h = Math.max(1, height);

  // Prevent crossing beyond the right edge where the curl would invert
  let p: Vec2 = {
    x: Math.min(w - 0.5, rawPoint.x),
    y: clamp(rawPoint.y, -h * 0.35, h * 1.35),
  };

  // Spine anchors on x = 0: same-side spine corner has radius = W, opposite spine corner has radius = diag
  const spineSame: Vec2 = { x: 0, y: corner.y };
  const spineOpposite: Vec2 = { x: 0, y: h - corner.y };
  const diag = Math.hypot(w, h) - 0.5;

  // Two relaxation passes guarantee both circle constraints hold simultaneously
  for (let i = 0; i < 2; i++) {
    p = constrainToCircle(p, spineSame, w);
    p = constrainToCircle(p, spineOpposite, diag);
  }

  return p;
}

function clipPolygonHalfPlane(
  polygon: Vec2[],
  origin: Vec2,
  normal: Vec2,
  keepPositive: boolean
): Vec2[] {
  if (polygon.length === 0) return [];
  const sign = keepPositive ? 1 : -1;
  const evalDist = (pt: Vec2) => ((pt.x - origin.x) * normal.x + (pt.y - origin.y) * normal.y) * sign;

  const output: Vec2[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const current = polygon[i];
    const prev = polygon[(i + polygon.length - 1) % polygon.length];
    const currD = evalDist(current);
    const prevD = evalDist(prev);
    const currInside = currD >= -1e-6;
    const prevInside = prevD >= -1e-6;

    if (currInside !== prevInside) {
      const denom = prevD - currD;
      const t = Math.abs(denom) < 1e-9 ? 0 : prevD / denom;
      output.push({
        x: prev.x + (current.x - prev.x) * t,
        y: prev.y + (current.y - prev.y) * t,
      });
    }
    if (currInside) {
      output.push(current);
    }
  }
  return output;
}

export function reflectPointAcrossFold(point: Vec2, foldMidpoint: Vec2, foldNormal: Vec2): Vec2 {
  const dist = (point.x - foldMidpoint.x) * foldNormal.x + (point.y - foldMidpoint.y) * foldNormal.y;
  return {
    x: point.x - 2 * dist * foldNormal.x,
    y: point.y - 2 * dist * foldNormal.y,
  };
}

/**
 * Computes the complete physical 3D page-curl crease, clipped front/under/back polygons,
 * and affine reflection matrix for a page of size (width x height) hinged on x = 0.
 */
export function computePageCurlGeometry(
  width: number,
  height: number,
  rawPeelPoint: Vec2,
  anchorTop = false
): PageCurlGeometry {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const corner: Vec2 = { x: w, y: anchorTop ? 0 : h };
  const pageRect: Vec2[] = [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ];

  const peelPoint = constrainPeelPoint(rawPeelPoint, w, h, corner);
  const dx = corner.x - peelPoint.x;
  const dy = corner.y - peelPoint.y;
  const curlDepth = Math.hypot(dx, dy);

  if (curlDepth < 1.2) {
    return {
      active: false,
      progress: 0,
      corner,
      peelPoint: corner,
      foldMidpoint: corner,
      foldNormal: { x: 1, y: 0 },
      curlDepth: 0,
      curlRadius: 0,
      flatFrontPoly: pageRect,
      revealedUnderPoly: [],
      curledBackPoly: [],
      reflectionMatrix: [1, 0, 0, 1, 0, 0],
    };
  }

  const foldMidpoint: Vec2 = {
    x: (corner.x + peelPoint.x) * 0.5,
    y: (corner.y + peelPoint.y) * 0.5,
  };
  const foldNormal: Vec2 = {
    x: dx / curlDepth,
    y: dy / curlDepth,
  };

  const flatFrontPoly = clipPolygonHalfPlane(pageRect, foldMidpoint, foldNormal, false);
  const revealedUnderPoly = clipPolygonHalfPlane(pageRect, foldMidpoint, foldNormal, true);
  const curledBackPoly = revealedUnderPoly.map((pt) =>
    reflectPointAcrossFold(pt, foldMidpoint, foldNormal)
  );

  // Closed-form 2D reflection across the fold line passing through foldMidpoint with normal (nx, ny)
  const nx = foldNormal.x;
  const ny = foldNormal.y;
  const dotM = foldMidpoint.x * nx + foldMidpoint.y * ny;
  const a = 1 - 2 * nx * nx;
  const b = -2 * nx * ny;
  const c = -2 * nx * ny;
  const d = 1 - 2 * ny * ny;
  const e = 2 * nx * dotM;
  const f = 2 * ny * dotM;

  // Progress 0 = flat on right (x = W), 1 = fully turned past left spine (x = -W)
  const progress = clamp((w - peelPoint.x) / (2 * w), 0, 1);
  // Physical bend radius peaks mid-turn and tightens cleanly near start & spine
  const archFactor = Math.sin(Math.PI * clamp(progress, 0.05, 0.95));
  const curlRadius = clamp(w * (0.075 + 0.145 * archFactor), 14, w * 0.24);

  return {
    active: true,
    progress,
    corner,
    peelPoint,
    foldMidpoint,
    foldNormal,
    curlDepth,
    curlRadius,
    flatFrontPoly,
    revealedUnderPoly,
    curledBackPoly,
    reflectionMatrix: [a, b, c, d, e, f],
  };
}

/**
 * Generates a realistic human finger-turn curve for animated page flips
 * (t = 0 -> flat right corner, t = 1 -> fully turned past left spine).
 */
export function sampleAutoCurlPoint(
  width: number,
  height: number,
  t: number,
  anchorTop = false
): Vec2 {
  const progress = clamp(t, 0, 1);
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  // Sweep x smoothly from W to -W so the fold crease travels cleanly across the entire page
  const x = w * (1 - 2.04 * progress);
  // Subtle natural vertical corner lift peaking near mid-page, flattening gently at the spine
  const lift = Math.sin(Math.PI * Math.pow(progress, 0.85)) * h * 0.22;
  const y = anchorTop ? lift : h - lift;
  return { x, y };
}

function tracePoly(ctx: CanvasRenderingContext2D, poly: Vec2[]): void {
  if (poly.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(poly[0].x, poly[0].y);
  for (let i = 1; i < poly.length; i++) {
    ctx.lineTo(poly[i].x, poly[i].y);
  }
  ctx.closePath();
}

/**
 * Renders one 60fps frame of the physical 3D page curl onto `ctx`.
 * Coordinates are in CSS pixels (page occupies [0, width] x [0, height]) with optional `overflowPad`.
 */
export function renderPageCurl3D(
  ctx: CanvasRenderingContext2D,
  frontPage: HTMLCanvasElement,
  underPage: HTMLCanvasElement | null,
  width: number,
  height: number,
  geometry: PageCurlGeometry,
  overflowPad = 0
): void {
  const totalW = width + overflowPad * 2;
  const totalH = height + overflowPad * 2;
  ctx.clearRect(0, 0, totalW, totalH);

  ctx.save();
  ctx.translate(overflowPad, overflowPad);

  if (!geometry.active || geometry.revealedUnderPoly.length < 3) {
    ctx.drawImage(frontPage, 0, 0, width, height);
    ctx.restore();
    return;
  }

  const { foldMidpoint, foldNormal, curlRadius, flatFrontPoly, revealedUnderPoly, curledBackPoly } =
    geometry;
  const nx = foldNormal.x;
  const ny = foldNormal.y;

  // 1. Underlying revealed page + real directional cast shadow from the curled leaf
  ctx.save();
  tracePoly(ctx, revealedUnderPoly);
  ctx.clip();
  if (underPage) {
    ctx.drawImage(underPage, 0, 0, width, height);
  } else {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
  }

  const underShadowDist = Math.min(width * 0.44, Math.max(26, curlRadius * 2.35));
  const underGrad = ctx.createLinearGradient(
    foldMidpoint.x,
    foldMidpoint.y,
    foldMidpoint.x + nx * underShadowDist,
    foldMidpoint.y + ny * underShadowDist
  );
  const shadowStrength = clamp(0.28 + Math.sin(Math.PI * geometry.progress) * 0.24, 0.16, 0.52);
  underGrad.addColorStop(0, `rgba(15, 23, 42, ${shadowStrength.toFixed(3)})`);
  underGrad.addColorStop(0.2, `rgba(15, 23, 42, ${(shadowStrength * 0.52).toFixed(3)})`);
  underGrad.addColorStop(0.55, `rgba(15, 23, 42, ${(shadowStrength * 0.16).toFixed(3)})`);
  underGrad.addColorStop(1, 'rgba(15, 23, 42, 0)');
  ctx.fillStyle = underGrad;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();

  // 2. Flat (unturned) section of front page + gentle cylindrical bend shading near the fold
  if (flatFrontPoly.length >= 3) {
    ctx.save();
    tracePoly(ctx, flatFrontPoly);
    ctx.clip();
    ctx.drawImage(frontPage, 0, 0, width, height);

    const bendShadeDist = Math.max(16, curlRadius * 0.72);
    const bendGrad = ctx.createLinearGradient(
      foldMidpoint.x,
      foldMidpoint.y,
      foldMidpoint.x - nx * bendShadeDist,
      foldMidpoint.y - ny * bendShadeDist
    );
    bendGrad.addColorStop(0, 'rgba(15, 23, 42, 0.15)');
    bendGrad.addColorStop(0.45, 'rgba(15, 23, 42, 0.04)');
    bendGrad.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = bendGrad;
    ctx.fillRect(0, 0, width, height);

    // Subtle book-spine depth gradient on left edge
    const spineGrad = ctx.createLinearGradient(0, 0, Math.min(20, width * 0.05), 0);
    spineGrad.addColorStop(0, 'rgba(15, 23, 42, 0.16)');
    spineGrad.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = spineGrad;
    ctx.fillRect(0, 0, Math.min(20, width * 0.05), height);
    ctx.restore();
  }

  // 3. Soft ambient drop shadow cast by the elevated curled flap onto the page below
  if (curledBackPoly.length >= 3) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(-overflowPad, -overflowPad, totalW, totalH);
    ctx.clip();
    tracePoly(ctx, curledBackPoly);
    ctx.shadowColor = `rgba(2, 6, 23, ${(0.22 + Math.sin(Math.PI * geometry.progress) * 0.18).toFixed(3)})`;
    ctx.shadowBlur = Math.min(30, Math.max(10, curlRadius * 0.78));
    ctx.shadowOffsetX = -nx * Math.min(12, curlRadius * 0.24);
    ctx.shadowOffsetY = -ny * Math.min(12, curlRadius * 0.24) + 3;
    ctx.fillStyle = '#F8F7F2';
    ctx.fill();
    ctx.restore();

    // 4. Curled back-face paper with translucent mirrored print bleed-through + 3D cylindrical specular highlight
    ctx.save();
    tracePoly(ctx, curledBackPoly);
    ctx.clip();

    // Warm paper stock reverse side
    ctx.fillStyle = '#FBFBF8';
    ctx.fillRect(-overflowPad, -overflowPad, totalW, totalH);

    // Faint mirrored show-through of front page text/images (physical paper translucency)
    ctx.save();
    const [a, b, c, d, e, f] = geometry.reflectionMatrix;
    ctx.transform(a, b, c, d, e, f);
    ctx.globalAlpha = 0.22;
    ctx.drawImage(frontPage, 0, 0, width, height);
    ctx.restore();

    // 3D Cylindrical Phong shading perpendicular to the fold crease
    const cylDist = Math.max(28, curlRadius * 1.95);
    const cylGrad = ctx.createLinearGradient(
      foldMidpoint.x,
      foldMidpoint.y,
      foldMidpoint.x - nx * cylDist,
      foldMidpoint.y - ny * cylDist
    );
    cylGrad.addColorStop(0, 'rgba(15, 23, 42, 0.28)');
    cylGrad.addColorStop(0.14, 'rgba(15, 23, 42, 0.08)');
    cylGrad.addColorStop(0.32, 'rgba(255, 255, 255, 0.68)');
    cylGrad.addColorStop(0.54, 'rgba(241, 245, 249, 0.18)');
    cylGrad.addColorStop(0.84, 'rgba(15, 23, 42, 0.06)');
    cylGrad.addColorStop(1, 'rgba(15, 23, 42, 0.14)');
    ctx.fillStyle = cylGrad;
    ctx.fillRect(-overflowPad, -overflowPad, totalW, totalH);

    // Crisp outer paper edge rim
    tracePoly(ctx, curledBackPoly);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}
