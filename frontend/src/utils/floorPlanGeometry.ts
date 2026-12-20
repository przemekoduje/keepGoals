import type {
  FloorPlanPoint,
  FloorPlanRoom,
  FloorPlanWall,
  FloorPlanWallKind,
} from "../services/api";

function snapQuarter(v: number): number {
  return Math.round(v * 4) / 4;
}

function ptKey(x: number, y: number): string {
  return `${Math.round(x * 100)}:${Math.round(y * 100)}`;
}

export function polygonSignedArea(pts: FloorPlanPoint[]): number {
  if (!pts || pts.length < 3) return 0;
  let acc = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    acc += a.x * b.y - b.x * a.y;
  }
  return acc * 0.5;
}

export function getRoomAreaM2(room: FloorPlanRoom): number {
  if (room.polygon && room.polygon.length >= 3) {
    return Math.round(Math.abs(polygonSignedArea(room.polygon)) * 10) / 10;
  }
  return Math.round((room.width || 0) * (room.height || 0) * 10) / 10;
}

/**
 * Zwraca środek etykiety w układzie lokalnym pokoju (0..width, 0..height).
 * Dla wielokątów wylicza centroid (z bezpiecznym fallbackiem do środka bounding boxa).
 */
export function getRoomLabelCenterLocal(room: FloorPlanRoom): FloorPlanPoint {
  if (!room.polygon || room.polygon.length < 3) {
    return { x: room.width / 2, y: room.height / 2 };
  }
  const pts = room.polygon;
  const signedA = polygonSignedArea(pts);
  if (Math.abs(signedA) < 0.05) {
    return { x: room.width / 2, y: room.height / 2 };
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const cross = a.x * b.y - b.x * a.y;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  cx /= 6 * signedA;
  cy /= 6 * signedA;
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    cx < 0.15 ||
    cx > room.width - 0.15 ||
    cy < 0.15 ||
    cy > room.height - 0.15
  ) {
    return { x: room.width / 2, y: room.height / 2 };
  }
  return { x: cx, y: cy };
}

export function scaleRoomPolygon(
  polygon: FloorPlanPoint[] | undefined,
  oldW: number,
  oldH: number,
  newW: number,
  newH: number
): FloorPlanPoint[] | undefined {
  if (!polygon || polygon.length < 3) return undefined;
  const sx = oldW > 0 ? newW / oldW : 1;
  const sy = oldH > 0 ? newH / oldH : 1;
  return polygon.map((p) => ({
    x: Math.max(0, Math.min(newW, snapQuarter(p.x * sx))),
    y: Math.max(0, Math.min(newH, snapQuarter(p.y * sy))),
  }));
}

interface SubSegment {
  id: string;
  sourceWallId: string;
  kind: FloorPlanWallKind;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function pointOnSegmentParam(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number | null {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return null;
  const t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  if (t <= 0.01 || t >= 0.99) return null;
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  const dist = Math.hypot(px - projX, py - projY);
  return dist <= 0.08 ? t : null;
}

function segmentIntersection(a: FloorPlanWall, b: FloorPlanWall): FloorPlanPoint | null {
  const d1x = a.x2 - a.x1;
  const d1y = a.y2 - a.y1;
  const d2x = b.x2 - b.x1;
  const d2y = b.y2 - b.y1;
  const denom = d1x * d2y - d1y * d2x;
  if (Math.abs(denom) < 1e-6) return null;
  const t = ((b.x1 - a.x1) * d2y - (b.y1 - a.y1) * d2x) / denom;
  const u = ((b.x1 - a.x1) * d1y - (b.y1 - a.y1) * d1x) / denom;
  if (t >= -0.01 && t <= 1.01 && u >= -0.01 && u <= 1.01) {
    return {
      x: snapQuarter(a.x1 + t * d1x),
      y: snapQuarter(a.y1 + t * d1y),
    };
  }
  return null;
}

function splitStructuralWalls(walls: FloorPlanWall[]): SubSegment[] {
  const result: SubSegment[] = [];

  for (let i = 0; i < walls.length; i += 1) {
    const w = walls[i];
    const splits: { t: number; x: number; y: number }[] = [
      { t: 0, x: w.x1, y: w.y1 },
      { t: 1, x: w.x2, y: w.y2 },
    ];

    for (let j = 0; j < walls.length; j += 1) {
      if (i === j) continue;
      const o = walls[j];
      const t1 = pointOnSegmentParam(o.x1, o.y1, w.x1, w.y1, w.x2, w.y2);
      if (t1 !== null) splits.push({ t: t1, x: o.x1, y: o.y1 });
      const t2 = pointOnSegmentParam(o.x2, o.y2, w.x1, w.y1, w.x2, w.y2);
      if (t2 !== null) splits.push({ t: t2, x: o.x2, y: o.y2 });

      const inter = segmentIntersection(w, o);
      if (inter) {
        const ti = pointOnSegmentParam(inter.x, inter.y, w.x1, w.y1, w.x2, w.y2);
        if (ti !== null) splits.push({ t: ti, x: inter.x, y: inter.y });
      }
    }

    splits.sort((a, b) => a.t - b.t);
    const dedup: { t: number; x: number; y: number }[] = [];
    for (const s of splits) {
      const prev = dedup[dedup.length - 1];
      if (!prev || Math.hypot(s.x - prev.x, s.y - prev.y) > 0.05) {
        dedup.push(s);
      }
    }

    for (let k = 0; k < dedup.length - 1; k += 1) {
      const pA = dedup[k];
      const pB = dedup[k + 1];
      if (Math.hypot(pB.x - pA.x, pB.y - pA.y) < 0.1) continue;
      result.push({
        id: `${w.id}__${k}`,
        sourceWallId: w.id,
        kind: w.kind,
        x1: snapQuarter(pA.x),
        y1: snapQuarter(pA.y),
        x2: snapQuarter(pB.x),
        y2: snapQuarter(pB.y),
      });
    }
  }

  return result;
}

function simplifyCollinearPolygon(pts: FloorPlanPoint[]): FloorPlanPoint[] {
  if (pts.length <= 3) return pts;
  const cleaned: FloorPlanPoint[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i += 1) {
    const prev = pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const cross = (curr.x - prev.x) * (next.y - curr.y) - (curr.y - prev.y) * (next.x - curr.x);
    if (Math.abs(cross) > 1e-4) {
      cleaned.push(curr);
    }
  }
  return cleaned.length >= 3 ? cleaned : pts;
}

function isAxisAlignedRectangle(pts: FloorPlanPoint[]): boolean {
  if (pts.length !== 4) return false;
  const xs = Array.from(new Set(pts.map((p) => Math.round(p.x * 100))));
  const ys = Array.from(new Set(pts.map((p) => Math.round(p.y * 100))));
  if (xs.length !== 2 || ys.length !== 2) return false;
  for (let i = 0; i < 4; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    const sameX = Math.abs(a.x - b.x) < 1e-4;
    const sameY = Math.abs(a.y - b.y) < 1e-4;
    if (!sameX && !sameY) return false;
  }
  return true;
}

export interface ClosedRoomDetectionResult {
  room: FloorPlanRoom;
  remainingWalls: FloorPlanWall[];
  areaM2: number;
}

/**
 * Sprawdza, czy narysowana (lub przesunięta) ściana (`triggerWallId`) domknęła figurę
 * zamkniętą z innymi ścianami (`wall` / `partition`).
 * Jeśli tak:
 *  - zamienia zamknięty obrys w pełnoprawne pomieszczenie (`FloorPlanRoom`: prostokątne lub wielokątne),
 *  - usuwa z puli `walls` tylko odcinki należące do tego zamkniętego obrysu (niezużyte fragmenty ścian i linie `line` zostają!).
 */
export function detectClosedRoomFromWalls(
  allWalls: FloorPlanWall[],
  triggerWallId: string,
  nextRoomNumber: number
): ClosedRoomDetectionResult | null {
  const structural = allWalls.filter((w) => w.kind === "wall" || w.kind === "partition");
  const helperLines = allWalls.filter((w) => w.kind === "line");
  if (structural.length < 3) return null;

  const subSegments = splitStructuralWalls(structural);
  const triggerSegs = subSegments.filter((s) => s.sourceWallId === triggerWallId);
  if (triggerSegs.length === 0) return null;

  // Zbuduj graf nieskierowany ze wszystkich pod-odcinków
  const coordsByKey = new Map<string, FloorPlanPoint>();
  const adj = new Map<string, { to: string; segId: string }[]>();

  const addNode = (x: number, y: number) => {
    const k = ptKey(x, y);
    if (!coordsByKey.has(k)) coordsByKey.set(k, { x, y });
    if (!adj.has(k)) adj.set(k, []);
    return k;
  };

  for (const s of subSegments) {
    const k1 = addNode(s.x1, s.y1);
    const k2 = addNode(s.x2, s.y2);
    if (k1 === k2) continue;
    adj.get(k1)!.push({ to: k2, segId: s.id });
    adj.get(k2)!.push({ to: k1, segId: s.id });
  }

  let bestCycle: { pts: FloorPlanPoint[]; segIds: Set<string>; area: number } | null = null;

  for (const trig of triggerSegs) {
    const startKey = ptKey(trig.x1, trig.y1);
    const targetKey = ptKey(trig.x2, trig.y2);
    if (startKey === targetKey) continue;

    // BFS od startKey do targetKey bez użycia krawędzi `trig.id`
    const visited = new Set<string>([startKey]);
    const parent = new Map<string, { prevKey: string; segId: string }>();
    const queue: string[] = [startKey];
    let found = false;

    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (curr === targetKey) {
        found = true;
        break;
      }
      for (const edge of adj.get(curr) || []) {
        if (edge.segId === trig.id) continue;
        if (visited.has(edge.to)) continue;
        visited.add(edge.to);
        parent.set(edge.to, { prevKey: curr, segId: edge.segId });
        queue.push(edge.to);
      }
    }

    if (!found) continue;

    // Odtwórz ścieżkę wierzchołków i użytych pod-odcinków
    const pathKeys: string[] = [];
    const usedSegIds = new Set<string>([trig.id]);
    let cur: string | undefined = targetKey;
    while (cur) {
      pathKeys.push(cur);
      const p = parent.get(cur);
      if (!p) break;
      usedSegIds.add(p.segId);
      cur = p.prevKey;
    }

    if (pathKeys.length < 3) continue;
    const rawPts = pathKeys.map((k) => coordsByKey.get(k)!);
    const pts = simplifyCollinearPolygon(rawPts);
    const area = Math.abs(polygonSignedArea(pts));
    if (area < 0.5) continue;

    if (!bestCycle || area < bestCycle.area) {
      bestCycle = { pts, segIds: usedSegIds, area };
    }
  }

  if (!bestCycle) return null;

  const { pts, segIds, area } = bestCycle;
  const minX = Math.min(...pts.map((p) => p.x));
  const minY = Math.min(...pts.map((p) => p.y));
  const maxX = Math.max(...pts.map((p) => p.x));
  const maxY = Math.max(...pts.map((p) => p.y));
  const width = Math.max(0.75, snapQuarter(maxX - minX));
  const height = Math.max(0.75, snapQuarter(maxY - minY));

  const isRect = isAxisAlignedRectangle(pts);
  const newRoomId = `room_${Date.now().toString(36)}`;

  const room: FloorPlanRoom = {
    id: newRoomId,
    name: `Nowe pomieszczenie ${nextRoomNumber}`,
    type: "bedroom",
    x: snapQuarter(minX),
    y: snapQuarter(minY),
    width,
    height,
    ...(isRect
      ? {}
      : {
          polygon: pts.map((p) => ({
            x: snapQuarter(p.x - minX),
            y: snapQuarter(p.y - minY),
          })),
        }),
    windows: [],
    doors: [],
  };

  // Pozostaw nieużyte pod-odcinki ścian strukturalnych + wszystkie linie pomocnicze
  const remainingStructural: FloorPlanWall[] = [];
  for (const s of subSegments) {
    if (segIds.has(s.id)) continue;
    remainingStructural.push({
      id: `wall_${Date.now().toString(36)}_${remainingStructural.length}`,
      x1: s.x1,
      y1: s.y1,
      x2: s.x2,
      y2: s.y2,
      kind: s.kind,
    });
  }

  return {
    room,
    remainingWalls: [...remainingStructural, ...helperLines],
    areaM2: Math.round(area * 10) / 10,
  };
}
