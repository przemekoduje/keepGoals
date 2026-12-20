import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Compass,
  Download,
  ImagePlus,
  LayoutTemplate,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Wand2,
  AlertCircle,
  Check,
  Maximize2,
  MousePointer2,
  Minus,
  PenLine,
  ArrowLeftRight,
  Undo2,
} from "lucide-react";
import type {
  FloorPlanData,
  FloorPlanOpening,
  FloorPlanRoom,
  FloorPlanRoomType,
  FloorPlanWall,
  FloorPlanWallKind,
  WallSide,
} from "../services/api";
import {
  detectClosedRoomFromWalls,
  getRoomAreaM2,
  getRoomLabelCenterLocal,
  scaleRoomPolygon,
} from "../utils/floorPlanGeometry";

const PX_PER_METER = 56;
const PAD_PX = 48;

type EditorTool = "select" | "wall" | "partition" | "line";

const ROOM_STYLES: Record<
  FloorPlanRoomType,
  { fill: string; stroke: string; label: string; isExterior?: boolean }
> = {
  living: { fill: "#FEF7E0", stroke: "#3C4043", label: "Salon" },
  bedroom: { fill: "#EBF3FE", stroke: "#3C4043", label: "Sypialnia / Pokój" },
  kitchen: { fill: "#E6F4EA", stroke: "#3C4043", label: "Kuchnia" },
  bathroom: { fill: "#E4F7FB", stroke: "#3C4043", label: "Łazienka" },
  wc: { fill: "#E8F5F8", stroke: "#3C4043", label: "WC" },
  hallway: { fill: "#F1F3F4", stroke: "#3C4043", label: "Przedpokój" },
  balcony: { fill: "#EEF7EE", stroke: "#5F6368", label: "Balkon / Loggia", isExterior: true },
  storage: { fill: "#F3E8FD", stroke: "#3C4043", label: "Garderoba / Pom." },
  other: { fill: "#F8F9FA", stroke: "#3C4043", label: "Inne pomieszczenie" },
};

const WALL_KIND_META: Record<
  FloorPlanWallKind,
  { label: string; stroke: string; width: number; dash?: string }
> = {
  wall: { label: "Ściana gruba", stroke: "#202124", width: 5 },
  partition: { label: "Ścianka działowa", stroke: "#4B5563", width: 2.8 },
  line: { label: "Linia pomocnicza", stroke: "#0B57D0", width: 2, dash: "6 4" },
};

const WALL_LABELS: { id: WallSide; label: string }[] = [
  { id: "top", label: "Góra" },
  { id: "right", label: "Prawo" },
  { id: "bottom", label: "Dół" },
  { id: "left", label: "Lewo" },
];

function snapQuarter(v: number): number {
  return Math.round(v * 4) / 4;
}

function fmtNum(v: number): string {
  return v.toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1").replace(".", ",");
}

function wallLengthMeters(w: { x1: number; y1: number; x2: number; y2: number }): number {
  return Math.round(Math.hypot(w.x2 - w.x1, w.y2 - w.y1) * 100) / 100;
}

function escapeXml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function computeFloorPlanStats(plan: FloorPlanData) {
  let livingArea = 0;
  let balconyArea = 0;
  for (const r of plan.rooms || []) {
    const a = getRoomAreaM2(r);
    if (r.type === "balcony") balconyArea += a;
    else livingArea += a;
  }
  return {
    livingArea: Math.round(livingArea * 10) / 10,
    balconyArea: Math.round(balconyArea * 10) / 10,
  };
}

function computeCanvasMetrics(rooms: FloorPlanRoom[], walls: FloorPlanWall[] = []) {
  const allX = [
    0,
    ...(rooms || []).flatMap((r) => [r.x, r.x + r.width]),
    ...(walls || []).flatMap((w) => [w.x1, w.x2]),
  ];
  const allY = [
    0,
    ...(rooms || []).flatMap((r) => [r.y, r.y + r.height]),
    ...(walls || []).flatMap((w) => [w.y1, w.y2]),
  ];
  const minX = Math.min(0, ...allX);
  const minY = Math.min(0, ...allY);
  const maxX = Math.max(8, ...allX);
  const maxY = Math.max(6, ...allY);
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  return {
    minX,
    minY,
    maxX,
    maxY,
    widthPx: Math.round(spanX * PX_PER_METER + PAD_PX * 2),
    heightPx: Math.round(spanY * PX_PER_METER + PAD_PX * 2),
  };
}

function getDoorDirectionSign(wall: WallSide, swing?: "in" | "out"): number {
  const baseIn = wall === "top" || wall === "left" ? 1 : -1;
  return swing === "out" ? -baseIn : baseIn;
}

/**
 * Buduje czysty, samodzielny łańcuch SVG rzutu 2D — wykorzystywany przy:
 * 1) druku A4 (`buildPrintableHtml`),
 * 2) eksporcie do PNG (pobieranie + dodanie do galerii A4),
 * 3) wysłaniu jako referencyjny szkic do Nano Banana (Wariant B).
 */
export function buildStandaloneFloorPlanSvg(plan: FloorPlanData): string {
  const rooms = plan.rooms || [];
  const customWalls = plan.walls || [];
  const m = computeCanvasMetrics(rooms, customWalls);
  const stats = computeFloorPlanStats(plan);
  const headerH = 44;
  const footerH = 34;
  const totalH = m.heightPx + headerH + footerH;
  const toX = (xM: number) => PAD_PX + (xM - m.minX) * PX_PER_METER;
  const toY = (yM: number) => headerH + PAD_PX + (yM - m.minY) * PX_PER_METER;

  const gridLines: string[] = [];
  for (let gx = Math.floor(m.minX); gx <= Math.ceil(m.maxX); gx += 1) {
    const px = toX(gx);
    gridLines.push(
      `<line x1="${px}" y1="${headerH + PAD_PX - 12}" x2="${px}" y2="${headerH + m.heightPx - PAD_PX + 12}" stroke="#E5E9F0" stroke-width="1" />`
    );
  }
  for (let gy = Math.floor(m.minY); gy <= Math.ceil(m.maxY); gy += 1) {
    const py = toY(gy);
    gridLines.push(
      `<line x1="${PAD_PX - 12}" y1="${py}" x2="${m.widthPx - PAD_PX + 12}" y2="${py}" stroke="#E5E9F0" stroke-width="1" />`
    );
  }

  const roomElements: string[] = [];
  for (const r of rooms) {
    const rx = toX(r.x);
    const ry = toY(r.y);
    const rw = r.width * PX_PER_METER;
    const rh = r.height * PX_PER_METER;
    const st = ROOM_STYLES[r.type] || ROOM_STYLES.other;
    const area = getRoomAreaM2(r);
    const dashAttr = st.isExterior ? ' stroke-dasharray="6 4"' : "";

    if (r.polygon && r.polygon.length >= 3) {
      const polyPts = r.polygon
        .map((p) => `${toX(r.x + p.x)},${toY(r.y + p.y)}`)
        .join(" ");
      roomElements.push(
        `<polygon points="${polyPts}" fill="${st.fill}" stroke="${st.stroke}" stroke-width="${st.isExterior ? 2 : 3}" stroke-linejoin="round"${dashAttr} />`
      );
    } else {
      roomElements.push(
        `<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" fill="${st.fill}" stroke="${st.stroke}" stroke-width="${st.isExterior ? 2 : 3}"${dashAttr} />`
      );
    }

    // Okna
    for (const w of r.windows || []) {
      const len =
        Math.min(
          w.width_m || 1.4,
          w.wall === "top" || w.wall === "bottom" ? r.width - 0.3 : r.height - 0.3
        ) * PX_PER_METER;
      if (len <= 6) continue;
      if (w.wall === "top" || w.wall === "bottom") {
        const cy = w.wall === "top" ? ry : ry + rh;
        const cx = rx + Math.max(len / 2 + 4, Math.min(rw - len / 2 - 4, w.offset * rw));
        roomElements.push(
          `<rect x="${cx - len / 2}" y="${cy - 4}" width="${len}" height="8" fill="#FFFFFF" stroke="#0B57D0" stroke-width="1.5" />` +
            `<line x1="${cx - len / 2}" y1="${cy}" x2="${cx + len / 2}" y2="${cy}" stroke="#0B57D0" stroke-width="1" />`
        );
      } else {
        const cx = w.wall === "left" ? rx : rx + rw;
        const cy = ry + Math.max(len / 2 + 4, Math.min(rh - len / 2 - 4, w.offset * rh));
        roomElements.push(
          `<rect x="${cx - 4}" y="${cy - len / 2}" width="8" height="${len}" fill="#FFFFFF" stroke="#0B57D0" stroke-width="1.5" />` +
            `<line x1="${cx}" y1="${cy - len / 2}" x2="${cx}" y2="${cy + len / 2}" stroke="#0B57D0" stroke-width="1" />`
        );
      }
    }

    // Drzwi (przerwa w ścianie + łuk otwierania)
    for (const d of r.doors || []) {
      const len = Math.min(d.width_m || 0.9, 1.3) * PX_PER_METER;
      const dir = getDoorDirectionSign(d.wall, d.swing);
      if (d.wall === "top" || d.wall === "bottom") {
        const cy = d.wall === "top" ? ry : ry + rh;
        const cx = rx + Math.max(len / 2 + 4, Math.min(rw - len / 2 - 4, d.offset * rw));
        const x1 = cx - len / 2;
        const x2 = cx + len / 2;
        roomElements.push(
          `<line x1="${x1}" y1="${cy}" x2="${x2}" y2="${cy}" stroke="${st.fill}" stroke-width="5" />` +
            `<line x1="${x1}" y1="${cy}" x2="${x1}" y2="${cy + dir * len * 0.78}" stroke="#5F6368" stroke-width="1.6" />` +
            `<path d="M ${x1} ${cy + dir * len * 0.78} A ${len * 0.78} ${len * 0.78} 0 0 ${dir > 0 ? 0 : 1} ${x2} ${cy}" fill="none" stroke="#80868B" stroke-width="1" stroke-dasharray="3 2" />`
        );
      } else {
        const cx = d.wall === "left" ? rx : rx + rw;
        const cy = ry + Math.max(len / 2 + 4, Math.min(rh - len / 2 - 4, d.offset * rh));
        const y1 = cy - len / 2;
        const y2 = cy + len / 2;
        roomElements.push(
          `<line x1="${cx}" y1="${y1}" x2="${cx}" y2="${y2}" stroke="${st.fill}" stroke-width="5" />` +
            `<line x1="${cx}" y1="${y1}" x2="${cx + dir * len * 0.78}" y2="${y1}" stroke="#5F6368" stroke-width="1.6" />` +
            `<path d="M ${cx + dir * len * 0.78} ${y1} A ${len * 0.78} ${len * 0.78} 0 0 ${dir > 0 ? 1 : 0} ${cx} ${y2}" fill="none" stroke="#80868B" stroke-width="1" stroke-dasharray="3 2" />`
        );
      }
    }

    // Etykieta + wymiary + m² (w centroidzie dla wielokątów lub w środku prostokąta)
    const labelLocal = getRoomLabelCenterLocal(r);
    const cx = toX(r.x + labelLocal.x);
    const cy = toY(r.y + labelLocal.y);
    const nameSize = rw < 95 ? 11 : 13;
    roomElements.push(
      `<text x="${cx}" y="${cy - 6}" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif" font-size="${nameSize}" font-weight="700" fill="#1F2328">${escapeXml(r.name)}</text>` +
        `<text x="${cx}" y="${cy + 10}" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" font-weight="600" fill="#0B57D0">${fmtNum(area)} m²</text>` +
        `<text x="${cx}" y="${cy + 24}" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="9.5" fill="#5F6368">${fmtNum(r.width)} × ${fmtNum(r.height)} m</text>`
    );
  }

  // Własne narysowane ściany / ścianki działowe / linie pomocnicze
  const wallElements: string[] = [];
  for (const cw of customWalls) {
    const meta = WALL_KIND_META[cw.kind] || WALL_KIND_META.wall;
    const dashAttr = meta.dash ? ` stroke-dasharray="${meta.dash}"` : "";
    wallElements.push(
      `<line x1="${toX(cw.x1)}" y1="${toY(cw.y1)}" x2="${toX(cw.x2)}" y2="${toY(cw.y2)}" stroke="${meta.stroke}" stroke-width="${meta.width}" stroke-linecap="round"${dashAttr} />`
    );
  }

  // Kompas północy
  const compX = m.widthPx - 36;
  const compY = headerH + 34;
  const northDeg = plan.north_deg || 0;
  const compassSvg = `
    <g transform="translate(${compX}, ${compY})">
      <circle cx="0" cy="0" r="18" fill="#FFFFFF" stroke="#DADCE0" stroke-width="1.5" />
      <g transform="rotate(${northDeg})">
        <polygon points="0,-13 4,2 0,-1 -4,2" fill="#D93025" />
        <polygon points="0,13 4,2 0,4 -4,2" fill="#9AA0A6" />
      </g>
      <text x="0" y="-21" text-anchor="middle" font-family="sans-serif" font-size="9" font-weight="700" fill="#5F6368">N</text>
    </g>
  `;

  const titleStr = plan.title || "Rzut poglądowy mieszkania";
  const summaryStr = `Pow. użytkowa (z rzutu): ${fmtNum(stats.livingArea)} m²${
    stats.balconyArea > 0 ? ` · Balkon/Loggia: ${fmtNum(stats.balconyArea)} m²` : ""
  }${plan.total_area_declared ? ` · Deklarowana: ${plan.total_area_declared}` : ""}`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${m.widthPx}" height="${totalH}" viewBox="0 0 ${m.widthPx} ${totalH}">
    <rect x="0" y="0" width="${m.widthPx}" height="${totalH}" fill="#FFFFFF" />
    <text x="${PAD_PX}" y="28" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif" font-size="15" font-weight="700" fill="#1F2328">${escapeXml(titleStr)}</text>
    ${gridLines.join("\n")}
    ${roomElements.join("\n")}
    ${wallElements.join("\n")}
    ${compassSvg}
    <text x="${PAD_PX}" y="${totalH - 12}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="10.5" fill="#5F6368">${escapeXml(summaryStr)}</text>
  </svg>`;
}

async function svgStringToPngDataUrl(svgString: string, scale = 2): Promise<string> {
  return new Promise((resolve, reject) => {
    const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          URL.revokeObjectURL(url);
          reject(new Error("Brak kontekstu Canvas 2D."));
          return;
        }
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL("image/png"));
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Nie udało się skonwertować rzutu SVG na PNG."));
    };
    img.src = url;
  });
}

type DragState =
  | {
      mode: "move_room" | "resize_room";
      roomId: string;
      startClientX: number;
      startClientY: number;
      origX: number;
      origY: number;
      origW: number;
      origH: number;
    }
  | {
      mode: "move_opening";
      roomId: string;
      kind: "doors" | "windows";
      openingId: string;
      wall: WallSide;
      roomX: number;
      roomY: number;
      roomW: number;
      roomH: number;
    }
  | {
      mode: "move_wall_point";
      wallId: string;
      endpoint: "p1" | "p2" | "both";
      startXM: number;
      startYM: number;
      origX1: number;
      origY1: number;
      origX2: number;
      origY2: number;
    }
  | {
      mode: "draw_wall";
      kind: FloorPlanWallKind;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    };

interface FloorPlanEditorProps {
  floorPlan: FloorPlanData | null | undefined;
  protocolTitle: string;
  onSaveFloorPlan: (updated: FloorPlanData) => Promise<void>;
  onGenerateFloorPlan: (refinementInstruction?: string, currentPlan?: FloorPlanData | null) => Promise<void>;
  onRenderVisualFloorPlan: (options: {
    floorPlan: FloorPlanData;
    sketchDataUrl: string;
    style: "2d_furnished" | "3d_isometric";
    extraNotes?: string;
    addToGallery: boolean;
  }) => Promise<void>;
  onSavePngToGallery: (pngDataUrl: string, caption?: string) => Promise<void>;
  onImageClick?: (src: string, alt?: string) => void;
}

export const FloorPlanEditor: React.FC<FloorPlanEditorProps> = ({
  floorPlan,
  protocolTitle,
  onSaveFloorPlan,
  onGenerateFloorPlan,
  onRenderVisualFloorPlan,
  onSavePngToGallery,
  onImageClick,
}) => {
  const [plan, setPlan] = useState<FloorPlanData | null>(floorPlan || null);
  const [isDirty, setIsDirty] = useState(false);
  const [activeTool, setActiveTool] = useState<EditorTool>("select");
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [selectedWallId, setSelectedWallId] = useState<string | null>(null);
  const [drawingPreview, setDrawingPreview] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    kind: FloorPlanWallKind;
  } | null>(null);
  const [newlyClosedRoomPrompt, setNewlyClosedRoomPrompt] = useState<{
    roomId: string;
    name: string;
    type: FloorPlanRoomType;
    areaM2: number;
    previousWalls: FloorPlanWall[];
  } | null>(null);
  const newRoomNameInputRef = useRef<HTMLInputElement | null>(null);

  const [refinementText, setRefinementText] = useState("");
  const [visualStyle, setVisualStyle] = useState<"2d_furnished" | "3d_isometric">("2d_furnished");
  const [visualNotes, setVisualNotes] = useState("");

  const [isSaving, setIsSaving] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isRenderingVisual, setIsRenderingVisual] = useState(false);
  const [isExportingPng, setIsExportingPng] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragStateRef = useRef<DragState | null>(null);

  useEffect(() => {
    setPlan(floorPlan || null);
    setIsDirty(false);
    if (floorPlan?.rooms?.length && !floorPlan.rooms.some((r) => r.id === selectedRoomId)) {
      setSelectedRoomId(floorPlan.rooms[0].id);
    }
  }, [floorPlan]);

  // Obsługa skrótów: Escape kończy rysowanie, Delete usuwa zaznaczoną ścianę/linię
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "Escape") {
        setActiveTool("select");
        setDrawingPreview(null);
        dragStateRef.current = null;
      } else if ((e.key === "Delete" || e.key === "Backspace") && selectedWallId) {
        e.preventDefault();
        handleDeleteWall(selectedWallId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedWallId]);

  const customWalls = plan?.walls || [];
  const metrics = useMemo(
    () => computeCanvasMetrics(plan?.rooms || [], customWalls),
    [plan?.rooms, customWalls]
  );
  const stats = useMemo(
    () => (plan ? computeFloorPlanStats(plan) : { livingArea: 0, balconyArea: 0 }),
    [plan]
  );

  const selectedRoom = useMemo(
    () => plan?.rooms.find((r) => r.id === selectedRoomId) || null,
    [plan?.rooms, selectedRoomId]
  );

  const selectedWall = useMemo(
    () => customWalls.find((w) => w.id === selectedWallId) || null,
    [customWalls, selectedWallId]
  );

  const updatePlanLocal = (updater: (prev: FloorPlanData) => FloorPlanData) => {
    setPlan((prev) => {
      if (!prev) return prev;
      return updater(prev);
    });
    setIsDirty(true);
    setStatusNotice(null);
  };

  const updateSelectedRoom = (patch: Partial<FloorPlanRoom>) => {
    if (!selectedRoomId) return;
    updatePlanLocal((prev) => ({
      ...prev,
      rooms: prev.rooms.map((r) => (r.id === selectedRoomId ? { ...r, ...patch } : r)),
    }));
  };

  const updateOpening = (
    roomId: string,
    kind: "doors" | "windows",
    openingId: string,
    patch: Partial<FloorPlanOpening>
  ) => {
    updatePlanLocal((prev) => ({
      ...prev,
      rooms: prev.rooms.map((r) => {
        if (r.id !== roomId) return r;
        return {
          ...r,
          [kind]: (r[kind] || []).map((op) =>
            op.id === openingId ? { ...op, ...patch } : op
          ),
        };
      }),
    }));
  };

  const updateSelectedWall = (patch: Partial<FloorPlanWall>) => {
    if (!selectedWallId) return;
    updatePlanLocal((prev) => ({
      ...prev,
      walls: (prev.walls || []).map((w) =>
        w.id === selectedWallId ? { ...w, ...patch } : w
      ),
    }));
  };

  const handleDeleteWall = (wallId: string) => {
    updatePlanLocal((prev) => ({
      ...prev,
      walls: (prev.walls || []).filter((w) => w.id !== wallId),
    }));
    setSelectedWallId((curr) => (curr === wallId ? null : curr));
  };

  const toggleWallOpening = (kind: "windows" | "doors", wall: WallSide) => {
    if (!selectedRoom) return;
    const list = [...(selectedRoom[kind] || [])];
    const existingIdx = list.findIndex((o) => o.wall === wall);
    if (existingIdx >= 0) {
      list.splice(existingIdx, 1);
    } else {
      const newOp: FloorPlanOpening = {
        id: `${kind[0]}_${Date.now().toString(36)}`,
        wall,
        offset: 0.5,
        width_m: kind === "windows" ? 1.5 : 0.9,
        ...(kind === "doors" ? { swing: "in" as const } : {}),
      };
      list.push(newOp);
    }
    updateSelectedRoom({ [kind]: list });
  };

  const handleAddRoom = () => {
    if (!plan) return;
    const maxRight = plan.rooms.reduce((acc, r) => Math.max(acc, r.x + r.width), 0);
    const newId = `room_${Date.now().toString(36)}`;
    const newRoom: FloorPlanRoom = {
      id: newId,
      name: `Pokój ${plan.rooms.length + 1}`,
      type: "bedroom",
      x: snapQuarter(maxRight),
      y: 0,
      width: 3.0,
      height: 3.0,
      windows: [{ id: `w_${newId}`, wall: "top", offset: 0.5, width_m: 1.4 }],
      doors: [{ id: `d_${newId}`, wall: "left", offset: 0.5, width_m: 0.9, swing: "in" }],
    };
    updatePlanLocal((prev) => ({ ...prev, rooms: [...prev.rooms, newRoom] }));
    setSelectedWallId(null);
    setSelectedRoomId(newId);
    setActiveTool("select");
  };

  const handleDeleteRoom = (roomId: string) => {
    if (!plan || plan.rooms.length <= 1) return;
    updatePlanLocal((prev) => ({
      ...prev,
      rooms: prev.rooms.filter((r) => r.id !== roomId),
    }));
    setSelectedRoomId(plan.rooms.find((r) => r.id !== roomId)?.id || null);
  };

  const clientToMeters = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { xM: 0, yM: 0 };
    const rect = svg.getBoundingClientRect();
    const scaleX = rect.width > 0 ? metrics.widthPx / rect.width : 1;
    const scaleY = rect.height > 0 ? metrics.heightPx / rect.height : 1;
    const svgX = (clientX - rect.left) * scaleX;
    const svgY = (clientY - rect.top) * scaleY;
    return {
      xM: (svgX - PAD_PX) / PX_PER_METER + metrics.minX,
      yM: (svgY - PAD_PX) / PX_PER_METER + metrics.minY,
    };
  };

  const startRoomPointerAction = (
    e: React.PointerEvent,
    mode: "move_room" | "resize_room",
    room: FloorPlanRoom
  ) => {
    if (activeTool !== "select") return;
    e.stopPropagation();
    e.preventDefault();
    setSelectedWallId(null);
    setSelectedRoomId(room.id);
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    dragStateRef.current = {
      mode,
      roomId: room.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: room.x,
      origY: room.y,
      origW: room.width,
      origH: room.height,
    };
  };

  const startOpeningPointerAction = (
    e: React.PointerEvent,
    room: FloorPlanRoom,
    kind: "doors" | "windows",
    opening: FloorPlanOpening
  ) => {
    if (activeTool !== "select") return;
    e.stopPropagation();
    e.preventDefault();
    setSelectedWallId(null);
    setSelectedRoomId(room.id);
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    dragStateRef.current = {
      mode: "move_opening",
      roomId: room.id,
      kind,
      openingId: opening.id,
      wall: opening.wall,
      roomX: room.x,
      roomY: room.y,
      roomW: room.width,
      roomH: room.height,
    };
  };

  const startWallPointerAction = (
    e: React.PointerEvent,
    wall: FloorPlanWall,
    endpoint: "p1" | "p2" | "both"
  ) => {
    if (activeTool !== "select") return;
    e.stopPropagation();
    e.preventDefault();
    setSelectedRoomId(null);
    setSelectedWallId(wall.id);
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const { xM, yM } = clientToMeters(e.clientX, e.clientY);
    dragStateRef.current = {
      mode: "move_wall_point",
      wallId: wall.id,
      endpoint,
      startXM: xM,
      startYM: yM,
      origX1: wall.x1,
      origY1: wall.y1,
      origX2: wall.x2,
      origY2: wall.y2,
    };
  };

  useEffect(() => {
    if (newlyClosedRoomPrompt) {
      window.setTimeout(() => {
        newRoomNameInputRef.current?.focus();
        newRoomNameInputRef.current?.select();
      }, 30);
    }
  }, [newlyClosedRoomPrompt?.roomId]);

  const snapPointWithVertices = (
    xM: number,
    yM: number,
    ignoreWallId?: string
  ): { x: number; y: number } => {
    const wallsList = plan?.walls || [];
    let bestDist = 0.35;
    let snapped: { x: number; y: number } | null = null;
    for (const w of wallsList) {
      if (ignoreWallId && w.id === ignoreWallId) continue;
      if (w.kind === "line") continue;
      for (const pt of [
        { x: w.x1, y: w.y1 },
        { x: w.x2, y: w.y2 },
      ]) {
        const d = Math.hypot(pt.x - xM, pt.y - yM);
        if (d <= bestDist) {
          bestDist = d;
          snapped = pt;
        }
      }
    }
    if (snapped) return snapped;
    return { x: Math.max(0, snapQuarter(xM)), y: Math.max(0, snapQuarter(yM)) };
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (activeTool === "select") {
      setSelectedRoomId(null);
      setSelectedWallId(null);
      return;
    }
    e.preventDefault();
    svgRef.current?.setPointerCapture?.(e.pointerId);
    const { xM, yM } = clientToMeters(e.clientX, e.clientY);
    const startPt =
      activeTool === "line"
        ? { x: Math.max(0, snapQuarter(xM)), y: Math.max(0, snapQuarter(yM)) }
        : snapPointWithVertices(xM, yM);
    dragStateRef.current = {
      mode: "draw_wall",
      kind: activeTool,
      x1: startPt.x,
      y1: startPt.y,
      x2: startPt.x,
      y2: startPt.y,
    };
    setDrawingPreview({ x1: startPt.x, y1: startPt.y, x2: startPt.x, y2: startPt.y, kind: activeTool });
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragStateRef.current;
    const svg = svgRef.current;
    if (!drag || !svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    if (drag.mode === "move_room" || drag.mode === "resize_room") {
      const scaleX = metrics.widthPx / rect.width;
      const scaleY = metrics.heightPx / rect.height;
      const dxMeters = ((e.clientX - drag.startClientX) * scaleX) / PX_PER_METER;
      const dyMeters = ((e.clientY - drag.startClientY) * scaleY) / PX_PER_METER;

      updatePlanLocal((prev) => ({
        ...prev,
        rooms: prev.rooms.map((r) => {
          if (r.id !== drag.roomId) return r;
          if (drag.mode === "move_room") {
            return {
              ...r,
              x: Math.max(0, snapQuarter(drag.origX + dxMeters)),
              y: Math.max(0, snapQuarter(drag.origY + dyMeters)),
            };
          }
          const nextW = Math.max(0.75, Math.min(18, snapQuarter(drag.origW + dxMeters)));
          const nextH = Math.max(0.75, Math.min(18, snapQuarter(drag.origH + dyMeters)));
          return {
            ...r,
            width: nextW,
            height: nextH,
            ...(r.polygon
              ? { polygon: scaleRoomPolygon(r.polygon, r.width, r.height, nextW, nextH) }
              : {}),
          };
        }),
      }));
      return;
    }

    if (drag.mode === "move_opening") {
      const { xM, yM } = clientToMeters(e.clientX, e.clientY);
      const isHorizontal = drag.wall === "top" || drag.wall === "bottom";
      const rawOffset = isHorizontal
        ? (xM - drag.roomX) / Math.max(0.5, drag.roomW)
        : (yM - drag.roomY) / Math.max(0.5, drag.roomH);
      const clamped = Math.round(Math.max(0.12, Math.min(0.88, rawOffset)) * 50) / 50;
      updateOpening(drag.roomId, drag.kind, drag.openingId, { offset: clamped });
      return;
    }

    if (drag.mode === "move_wall_point") {
      const { xM, yM } = clientToMeters(e.clientX, e.clientY);
      const dx = xM - drag.startXM;
      const dy = yM - drag.startYM;
      updatePlanLocal((prev) => ({
        ...prev,
        walls: (prev.walls || []).map((w) => {
          if (w.id !== drag.wallId) return w;
          if (drag.endpoint === "p1") {
            let nx = Math.max(0, snapQuarter(xM));
            let ny = Math.max(0, snapQuarter(yM));
            if (e.shiftKey) {
              if (Math.abs(nx - w.x2) > Math.abs(ny - w.y2)) ny = w.y2;
              else nx = w.x2;
            }
            return { ...w, x1: nx, y1: ny };
          }
          if (drag.endpoint === "p2") {
            let nx = Math.max(0, snapQuarter(xM));
            let ny = Math.max(0, snapQuarter(yM));
            if (e.shiftKey) {
              if (Math.abs(nx - w.x1) > Math.abs(ny - w.y1)) ny = w.y1;
              else nx = w.x1;
            }
            return { ...w, x2: nx, y2: ny };
          }
          const sdx = snapQuarter(dx);
          const sdy = snapQuarter(dy);
          const shiftX = Math.max(-Math.min(drag.origX1, drag.origX2), sdx);
          const shiftY = Math.max(-Math.min(drag.origY1, drag.origY2), sdy);
          return {
            ...w,
            x1: Math.round((drag.origX1 + shiftX) * 100) / 100,
            y1: Math.round((drag.origY1 + shiftY) * 100) / 100,
            x2: Math.round((drag.origX2 + shiftX) * 100) / 100,
            y2: Math.round((drag.origY2 + shiftY) * 100) / 100,
          };
        }),
      }));
      return;
    }

    if (drag.mode === "draw_wall") {
      const { xM, yM } = clientToMeters(e.clientX, e.clientY);
      const snappedPt =
        drag.kind === "line"
          ? { x: Math.max(0, snapQuarter(xM)), y: Math.max(0, snapQuarter(yM)) }
          : snapPointWithVertices(xM, yM);
      let x2 = snappedPt.x;
      let y2 = snappedPt.y;
      if (e.shiftKey) {
        if (Math.abs(x2 - drag.x1) >= Math.abs(y2 - drag.y1)) y2 = drag.y1;
        else x2 = drag.x1;
      }
      drag.x2 = x2;
      drag.y2 = y2;
      setDrawingPreview({ x1: drag.x1, y1: drag.y1, x2, y2, kind: drag.kind });
    }
  };

  const tryConvertClosedWallsToRoom = (
    currentPlan: FloorPlanData,
    candidateWalls: FloorPlanWall[],
    triggerWallId: string
  ) => {
    const detected = detectClosedRoomFromWalls(
      candidateWalls,
      triggerWallId,
      (currentPlan.rooms?.length || 0) + 1
    );
    if (!detected) return null;
    return {
      nextPlan: {
        ...currentPlan,
        rooms: [...(currentPlan.rooms || []), detected.room],
        walls: detected.remainingWalls,
      },
      room: detected.room,
      areaM2: detected.areaM2,
      previousWalls: candidateWalls,
    };
  };

  const endPointerAction = () => {
    const drag = dragStateRef.current;
    dragStateRef.current = null;
    if (drag && drag.mode === "draw_wall") {
      setDrawingPreview(null);
      if (drag.x1 !== drag.x2 || drag.y1 !== drag.y2) {
        const newWall: FloorPlanWall = {
          id: `wall_${Date.now().toString(36)}`,
          x1: drag.x1,
          y1: drag.y1,
          x2: drag.x2,
          y2: drag.y2,
          kind: drag.kind,
        };
        if (plan) {
          const nextWalls = [...(plan.walls || []), newWall];
          const converted =
            drag.kind !== "line"
              ? tryConvertClosedWallsToRoom(plan, nextWalls, newWall.id)
              : null;
          if (converted) {
            setPlan(converted.nextPlan);
            setIsDirty(true);
            setSelectedWallId(null);
            setSelectedRoomId(converted.room.id);
            setActiveTool("select");
            setNewlyClosedRoomPrompt({
              roomId: converted.room.id,
              name: converted.room.name,
              type: converted.room.type,
              areaM2: converted.areaM2,
              previousWalls: converted.previousWalls,
            });
            setStatusNotice(
              `Zamknięto figurę ze ścian — utworzono nowe pomieszczenie (${fmtNum(converted.areaM2)} m²).`
            );
            return;
          }
        }
        updatePlanLocal((prev) => ({
          ...prev,
          walls: [...(prev.walls || []), newWall],
        }));
        setSelectedRoomId(null);
        setSelectedWallId(newWall.id);
      }
    } else if (drag && drag.mode === "move_wall_point" && plan) {
      const movedWall = (plan.walls || []).find((w) => w.id === drag.wallId);
      if (movedWall && movedWall.kind !== "line") {
        const converted = tryConvertClosedWallsToRoom(plan, plan.walls || [], movedWall.id);
        if (converted) {
          setPlan(converted.nextPlan);
          setIsDirty(true);
          setSelectedWallId(null);
          setSelectedRoomId(converted.room.id);
          setNewlyClosedRoomPrompt({
            roomId: converted.room.id,
            name: converted.room.name,
            type: converted.room.type,
            areaM2: converted.areaM2,
            previousWalls: converted.previousWalls,
          });
          setStatusNotice(
            `Domknięto figurę ze ścian — utworzono pomieszczenie (${fmtNum(converted.areaM2)} m²).`
          );
        }
      }
    }
  };

  const handleConfirmNewlyClosedRoom = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!newlyClosedRoomPrompt) return;
    const finalName = newlyClosedRoomPrompt.name.trim() || "Nowe pomieszczenie";
    const finalType = newlyClosedRoomPrompt.type;
    updatePlanLocal((prev) => ({
      ...prev,
      rooms: prev.rooms.map((r) =>
        r.id === newlyClosedRoomPrompt.roomId
          ? { ...r, name: finalName, type: finalType }
          : r
      ),
    }));
    setSelectedRoomId(newlyClosedRoomPrompt.roomId);
    setNewlyClosedRoomPrompt(null);
    setStatusNotice(`Utworzono pomieszczenie „${finalName}” (${fmtNum(newlyClosedRoomPrompt.areaM2)} m²).`);
  };

  const handleUndoClosedRoomToWalls = () => {
    if (!newlyClosedRoomPrompt) return;
    const { roomId, previousWalls } = newlyClosedRoomPrompt;
    updatePlanLocal((prev) => ({
      ...prev,
      rooms: prev.rooms.filter((r) => r.id !== roomId),
      walls: previousWalls,
    }));
    setSelectedRoomId(null);
    setNewlyClosedRoomPrompt(null);
    setStatusNotice("Cofnięto zamianę — przywrócono narysowane ściany.");
  };

  const handleSave = async () => {
    if (!plan) return;
    setIsSaving(true);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      await onSaveFloorPlan(plan);
      setIsDirty(false);
      setStatusNotice("Zapisano poprawki rzutu 2D w protokole.");
    } catch (err: any) {
      setErrorMsg(err?.message || "Nie udało się zapisać rzutu.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleGenerateOrRefine = async (customInstruction?: string) => {
    setIsGenerating(true);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      await onGenerateFloorPlan(customInstruction, plan);
      setRefinementText("");
      setIsDirty(false);
      setStatusNotice(
        customInstruction
          ? "AI zaktualizowało układ rzutu według Twojej wskazówki."
          : "AI wygenerowało edytowalny rzut mieszkania 2D."
      );
    } catch (err: any) {
      setErrorMsg(err?.message || "Nie udało się wygenerować rzutu 2D.");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDownloadPng = async () => {
    if (!plan) return;
    setIsExportingPng(true);
    setErrorMsg(null);
    try {
      const svg = buildStandaloneFloorPlanSvg(plan);
      const pngUrl = await svgStringToPngDataUrl(svg, 2);
      const a = document.createElement("a");
      a.href = pngUrl;
      a.download = `${(protocolTitle || "rzut-mieszkania").replace(/[^a-zA-Z0-9ąćęłńóśźżĄĆĘŁŃÓŚŹŻ_-]+/g, "_")}_rzut_2D.png`;
      a.click();
    } catch (err: any) {
      setErrorMsg(err?.message || "Nie udało się pobrać PNG.");
    } finally {
      setIsExportingPng(false);
    }
  };

  const handleAdd2DToGallery = async () => {
    if (!plan) return;
    setIsExportingPng(true);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      if (isDirty) {
        await onSaveFloorPlan(plan);
        setIsDirty(false);
      }
      const svg = buildStandaloneFloorPlanSvg(plan);
      const pngUrl = await svgStringToPngDataUrl(svg, 2);
      await onSavePngToGallery(
        pngUrl,
        `Rzut techniczny 2D (${fmtNum(stats.livingArea)} m²) — ${protocolTitle}`
      );
      setStatusNotice("Dodano rzut 2D (PNG) do galerii A4 oraz eksportu AgentOS.");
    } catch (err: any) {
      setErrorMsg(err?.message || "Nie udało się zapisać rzutu 2D w galerii A4.");
    } finally {
      setIsExportingPng(false);
    }
  };

  const handleRenderFurnishedVisual = async () => {
    if (!plan) return;
    setIsRenderingVisual(true);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      const svg = buildStandaloneFloorPlanSvg(plan);
      const sketchPng = await svgStringToPngDataUrl(svg, 2);
      await onRenderVisualFloorPlan({
        floorPlan: plan,
        sketchDataUrl: sketchPng,
        style: visualStyle,
        extraNotes: visualNotes.trim() || undefined,
        addToGallery: true,
      });
      setIsDirty(false);
      setStatusNotice(
        "Gotowe! Wyrenderowano rzut z meblami (AI) i dodano go automatycznie do galerii A4 oraz oferty AgentOS."
      );
    } catch (err: any) {
      setErrorMsg(err?.message || "Nie udało się wyrenderować wizualizacji z meblami.");
    } finally {
      setIsRenderingVisual(false);
    }
  };

  const toX = (xM: number) => PAD_PX + (xM - metrics.minX) * PX_PER_METER;
  const toY = (yM: number) => PAD_PX + (yM - metrics.minY) * PX_PER_METER;

  return (
    <section className="rounded-[24px] border border-ws-outline-variant/80 dark:border-neutral-800 bg-ws-surface-lowest dark:bg-[#1B1D22] p-5 space-y-4 font-body">
      {/* Nagłówek sekcji */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-ws-outline-variant/60 dark:border-neutral-800">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-full bg-ws-primary-container dark:bg-[#005BBF]/25 text-ws-primary flex items-center justify-center shrink-0 mt-0.5">
            <LayoutTemplate className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-headline text-base font-semibold text-ws-on-surface dark:text-neutral-100">
                Edytowalny rzut mieszkania (AI 2D + wizualizacja z meblami)
              </h3>
              {plan && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-ws-primary-container/70 dark:bg-[#005BBF]/25 text-ws-on-primary-container dark:text-blue-200 text-xs font-medium font-wsmono tabular-nums">
                  {fmtNum(stats.livingArea)} m²
                  {stats.balconyArea > 0 ? ` + balkon ${fmtNum(stats.balconyArea)} m²` : ""}
                </span>
              )}
              {isDirty && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-ws-warning-container text-ws-on-warning-container text-[11px] font-medium">
                  Niezapisane zmiany
                </span>
              )}
            </div>
            <p className="text-xs text-ws-on-surface-variant dark:text-neutral-400 mt-0.5">
              Przeciągaj pomieszczenia, <strong>drzwi i okna wzdłuż ścian</strong> oraz rysuj własne{" "}
              <strong>ściany, ścianki działowe i linie</strong>. Przytrzymaj <code>Shift</code> dla idealnego pionu/poziomu.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isGenerating}
            onClick={() => void handleGenerateOrRefine()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-ws-primary-container dark:bg-[#005BBF]/25 hover:bg-ws-surface-high text-ws-on-primary-container dark:text-blue-200 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
          >
            {isGenerating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>{plan ? "Wygeneruj od nowa (AI)" : "Wygeneruj rzut mieszkania (AI)"}</span>
          </button>

          {plan && (
            <button
              type="button"
              disabled={isSaving || !isDirty}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-ws-primary hover:bg-[#004A9F] text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-45"
            >
              {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>Zapisz rzut</span>
            </button>
          )}
        </div>
      </div>

      {/* Komunikaty */}
      {statusNotice && (
        <div className="px-4 py-2.5 rounded-2xl bg-ws-success-container dark:bg-emerald-950/30 border border-ws-success/20 text-xs text-ws-on-success-container dark:text-emerald-200 flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{statusNotice}</span>
        </div>
      )}
      {errorMsg && (
        <div className="px-4 py-2.5 rounded-2xl bg-ws-error-container dark:bg-rose-950/30 border border-ws-error/25 text-xs text-ws-on-error-container dark:text-rose-300 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Pusty stan */}
      {!plan ? (
        <div className="py-10 px-6 rounded-2xl border border-dashed border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-low dark:bg-neutral-900/40 text-center space-y-3">
          <p className="text-sm font-medium text-ws-on-surface dark:text-neutral-200">
            Ten protokół nie ma jeszcze rzutu mieszkania.
          </p>
          <p className="text-xs text-ws-on-surface-variant dark:text-neutral-400 max-w-md mx-auto">
            Kliknij poniżej, aby AI ułożyło edytowalny plan 2D na podstawie Twojej notatki, transkrypcji i opisu pomieszczeń.
          </p>
          <button
            type="button"
            disabled={isGenerating}
            onClick={() => void handleGenerateOrRefine()}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-ws-primary hover:bg-[#004A9F] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
          >
            {isGenerating ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            <span>{isGenerating ? "AI rysuje rzut..." : "Wygeneruj rzut mieszkania AI"}</span>
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Pasek narzędzi: Tryby rysowania + Akcje + Poprawka AI */}
          <div className="space-y-2.5 bg-ws-surface-low dark:bg-neutral-900/60 p-3 rounded-2xl border border-ws-outline-variant/60 dark:border-neutral-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* Przełącznik narzędzi CAD */}
              <div className="inline-flex flex-wrap items-center gap-1 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 p-1 border border-ws-outline-variant/80 dark:border-neutral-700">
                <button
                  type="button"
                  onClick={() => setActiveTool("select")}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                    activeTool === "select"
                      ? "bg-ws-primary text-white"
                      : "text-ws-on-surface-variant hover:text-ws-on-surface dark:text-neutral-300"
                  }`}
                  title="Zaznaczaj i przesuwaj pokoje, drzwi, okna oraz końce ścian"
                >
                  <MousePointer2 className="w-3.5 h-3.5" />
                  <span>Zaznacz / Przesuń</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTool("wall")}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                    activeTool === "wall"
                      ? "bg-ws-primary text-white"
                      : "text-ws-on-surface-variant hover:text-ws-on-surface dark:text-neutral-300"
                  }`}
                  title="Przeciągnij na planie, aby narysować grubą ścianę (Shift = pion/poziom)"
                >
                  <Minus className="w-3.5 h-3.5 stroke-[3]" />
                  <span>Rysuj ścianę</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTool("partition")}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                    activeTool === "partition"
                      ? "bg-ws-primary text-white"
                      : "text-ws-on-surface-variant hover:text-ws-on-surface dark:text-neutral-300"
                  }`}
                  title="Przeciągnij na planie, aby narysować ściankę działową"
                >
                  <PenLine className="w-3.5 h-3.5" />
                  <span>Ścianka</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTool("line")}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                    activeTool === "line"
                      ? "bg-ws-primary text-white"
                      : "text-ws-on-surface-variant hover:text-ws-on-surface dark:text-neutral-300"
                  }`}
                  title="Przeciągnij na planie, aby narysować przerywaną linię strefy / pomocniczą"
                >
                  <span className="inline-block w-3.5 border-t-2 border-dashed border-current" />
                  <span>Linia</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleAddRoom}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ws-surface-lowest dark:bg-neutral-800 border border-ws-outline-variant dark:border-neutral-700 hover:border-ws-primary text-xs font-medium text-ws-on-surface dark:text-neutral-200 cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5 text-ws-primary" />
                  <span>Dodaj pokój</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    updatePlanLocal((prev) => ({
                      ...prev,
                      north_deg: ((prev.north_deg || 0) + 45) % 360,
                    }))
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ws-surface-lowest dark:bg-neutral-800 border border-ws-outline-variant dark:border-neutral-700 hover:border-ws-primary text-xs font-medium text-ws-on-surface dark:text-neutral-200 cursor-pointer transition-colors"
                  title="Obróć kierunek północy (N) o 45°"
                >
                  <Compass className="w-3.5 h-3.5 text-ws-primary" />
                  <span>N: {plan.north_deg || 0}°</span>
                </button>

                <button
                  type="button"
                  disabled={isExportingPng}
                  onClick={() => void handleAdd2DToGallery()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ws-surface-lowest dark:bg-neutral-800 border border-ws-outline-variant dark:border-neutral-700 hover:border-ws-primary text-xs font-medium text-ws-on-surface dark:text-neutral-200 cursor-pointer transition-colors disabled:opacity-50"
                >
                  {isExportingPng ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-ws-primary" />
                  ) : (
                    <ImagePlus className="w-3.5 h-3.5 text-ws-primary" />
                  )}
                  <span>Dodaj 2D do A4</span>
                </button>

                <button
                  type="button"
                  disabled={isExportingPng}
                  onClick={() => void handleDownloadPng()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ws-surface-lowest dark:bg-neutral-800 border border-ws-outline-variant dark:border-neutral-700 hover:border-ws-primary text-xs font-medium text-ws-on-surface dark:text-neutral-200 cursor-pointer transition-colors disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5 text-ws-on-surface-variant" />
                  <span>PNG</span>
                </button>
              </div>
            </div>

            {activeTool !== "select" && (
              <div className="px-3 py-1.5 rounded-xl bg-ws-primary-container/60 dark:bg-[#005BBF]/20 text-[11px] text-ws-on-primary-container dark:text-blue-200 flex items-center justify-between gap-2">
                <span>
                  Tryb rysowania:{" "}
                  <strong>{WALL_KIND_META[activeTool].label}</strong> — kliknij i przeciągnij na planie.{" "}
                  {activeTool !== "line" && (
                    <strong>Zamknięcie obrysu ścian automatycznie zamieni go w nowe pomieszczenie!</strong>
                  )}{" "}
                  (<code>Shift</code> = pion/poziom, <code>Esc</code> = zakończ).
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTool("select")}
                  className="text-xs font-semibold underline shrink-0 cursor-pointer"
                >
                  Zakończ rysowanie
                </button>
              </div>
            )}

            {/* Szybkie nadanie nazwy i typu nowo zamkniętemu pomieszczeniu */}
            {newlyClosedRoomPrompt && (
              <form
                onSubmit={handleConfirmNewlyClosedRoom}
                className="p-3 rounded-2xl bg-ws-primary-container/75 dark:bg-[#005BBF]/25 border border-ws-primary/35 flex flex-wrap items-center gap-2"
              >
                <div className="text-xs font-semibold text-ws-on-primary-container dark:text-blue-100 mr-1">
                  Nowe pomieszczenie ({fmtNum(newlyClosedRoomPrompt.areaM2)} m²):
                </div>
                <input
                  ref={newRoomNameInputRef}
                  type="text"
                  value={newlyClosedRoomPrompt.name}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setNewlyClosedRoomPrompt((prev) => (prev ? { ...prev, name: nextName } : prev));
                    updatePlanLocal((prev) => ({
                      ...prev,
                      rooms: prev.rooms.map((r) =>
                        r.id === newlyClosedRoomPrompt.roomId ? { ...r, name: nextName } : r
                      ),
                    }));
                  }}
                  placeholder="Nazwa (np. Garderoba, Gabinet, Kuchnia)"
                  className="flex-1 min-w-[160px] px-3 py-1.5 text-xs rounded-full border border-ws-primary/40 bg-ws-surface-lowest dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 outline-none focus:border-ws-primary"
                />
                <select
                  value={newlyClosedRoomPrompt.type}
                  onChange={(e) => {
                    const nextType = e.target.value as FloorPlanRoomType;
                    setNewlyClosedRoomPrompt((prev) => (prev ? { ...prev, type: nextType } : prev));
                    updatePlanLocal((prev) => ({
                      ...prev,
                      rooms: prev.rooms.map((r) =>
                        r.id === newlyClosedRoomPrompt.roomId ? { ...r, type: nextType } : r
                      ),
                    }));
                  }}
                  className="px-3 py-1.5 text-xs rounded-full border border-ws-primary/40 bg-ws-surface-lowest dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 outline-none focus:border-ws-primary cursor-pointer"
                >
                  {(Object.keys(ROOM_STYLES) as FloorPlanRoomType[]).map((t) => (
                    <option key={t} value={t}>
                      {ROOM_STYLES[t].label}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full bg-ws-primary hover:bg-[#004A9F] text-white text-xs font-medium cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Zatwierdź</span>
                </button>
                <button
                  type="button"
                  onClick={handleUndoClosedRoomToWalls}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 hover:border-ws-primary text-xs font-medium text-ws-on-surface-variant cursor-pointer"
                  title="Zostaw jako zwykłe ściany zamiast pomieszczenia"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>Cofnij do ścian</span>
                </button>
              </form>
            )}

            {/* Szybka korekta AI tekstem */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!refinementText.trim() || isGenerating) return;
                void handleGenerateOrRefine(refinementText.trim());
              }}
              className="flex items-center gap-1.5"
            >
              <input
                type="text"
                value={refinementText}
                onChange={(e) => setRefinementText(e.target.value)}
                placeholder="Popraw rzut przez AI (np. zamień kuchnię z sypialnią, powiększ salon do 5×5 m)..."
                className="flex-1 px-3.5 py-1.5 text-xs rounded-full border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-lowest dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 placeholder:text-ws-outline outline-none focus:border-ws-primary"
              />
              <button
                type="submit"
                disabled={isGenerating || !refinementText.trim()}
                className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full bg-ws-primary hover:bg-[#004A9F] text-white text-xs font-medium cursor-pointer disabled:opacity-45 shrink-0"
              >
                {isGenerating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                <span>Popraw AI</span>
              </button>
            </form>
          </div>

          {/* Główna strefa robocza: Kanwa SVG + Panel właściwości */}
          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_290px] gap-4 items-start">
            {/* Interaktywna kanwa SVG */}
            <div className="rounded-2xl border border-ws-outline-variant/80 dark:border-neutral-700 bg-white overflow-x-auto p-2 select-none">
              <svg
                ref={svgRef}
                viewBox={`0 0 ${metrics.widthPx} ${metrics.heightPx}`}
                className="w-full h-auto max-h-[540px] touch-none"
                style={{ cursor: activeTool === "select" ? "default" : "crosshair" }}
                onPointerDown={handleSvgPointerDown}
                onPointerMove={handleSvgPointerMove}
                onPointerUp={endPointerAction}
                onPointerCancel={endPointerAction}
              >
                {/* Siatka 1 m */}
                {Array.from({ length: Math.ceil(metrics.maxX - metrics.minX) + 1 }).map((_, idx) => {
                  const xM = Math.floor(metrics.minX) + idx;
                  const px = toX(xM);
                  return (
                    <line
                      key={`gx_${xM}`}
                      x1={px}
                      y1={PAD_PX - 12}
                      x2={px}
                      y2={metrics.heightPx - PAD_PX + 12}
                      stroke="#EEF2F6"
                      strokeWidth={1}
                    />
                  );
                })}
                {Array.from({ length: Math.ceil(metrics.maxY - metrics.minY) + 1 }).map((_, idx) => {
                  const yM = Math.floor(metrics.minY) + idx;
                  const py = toY(yM);
                  return (
                    <line
                      key={`gy_${yM}`}
                      x1={PAD_PX - 12}
                      y1={py}
                      x2={metrics.widthPx - PAD_PX + 12}
                      y2={py}
                      stroke="#EEF2F6"
                      strokeWidth={1}
                    />
                  );
                })}

                {/* Pomieszczenia */}
                {plan.rooms.map((room) => {
                  const rx = toX(room.x);
                  const ry = toY(room.y);
                  const rw = room.width * PX_PER_METER;
                  const rh = room.height * PX_PER_METER;
                  const st = ROOM_STYLES[room.type] || ROOM_STYLES.other;
                  const isSelected = room.id === selectedRoomId;
                  const area = getRoomAreaM2(room);
                  const labelLocal = getRoomLabelCenterLocal(room);
                  const labelX = toX(room.x + labelLocal.x);
                  const labelY = toY(room.y + labelLocal.y);
                  const polyPointsAttr =
                    room.polygon && room.polygon.length >= 3
                      ? room.polygon
                          .map((p) => `${toX(room.x + p.x)},${toY(room.y + p.y)}`)
                          .join(" ")
                      : null;

                  return (
                    <g key={room.id}>
                      {polyPointsAttr ? (
                        <polygon
                          points={polyPointsAttr}
                          fill={st.fill}
                          stroke={isSelected ? "#0B57D0" : st.stroke}
                          strokeWidth={isSelected ? 3.5 : st.isExterior ? 2 : 3}
                          strokeLinejoin="round"
                          strokeDasharray={st.isExterior ? "6 4" : undefined}
                          style={{ cursor: activeTool === "select" ? "grab" : "crosshair" }}
                          onPointerDown={(e) => startRoomPointerAction(e, "move_room", room)}
                        />
                      ) : (
                        <rect
                          x={rx}
                          y={ry}
                          width={rw}
                          height={rh}
                          fill={st.fill}
                          stroke={isSelected ? "#0B57D0" : st.stroke}
                          strokeWidth={isSelected ? 3.5 : st.isExterior ? 2 : 3}
                          strokeDasharray={st.isExterior ? "6 4" : undefined}
                          style={{ cursor: activeTool === "select" ? "grab" : "crosshair" }}
                          onPointerDown={(e) => startRoomPointerAction(e, "move_room", room)}
                        />
                      )}

                      {/* Okna (przeciągalne wzdłuż ściany) */}
                      {(room.windows || []).map((w) => {
                        const isHoriz = w.wall === "top" || w.wall === "bottom";
                        const maxSpan = isHoriz ? room.width : room.height;
                        const len = Math.max(14, Math.min(w.width_m || 1.4, maxSpan - 0.25) * PX_PER_METER);
                        const cursor =
                          activeTool === "select" ? (isHoriz ? "ew-resize" : "ns-resize") : "crosshair";

                        if (isHoriz) {
                          const cy = w.wall === "top" ? ry : ry + rh;
                          const cx = rx + Math.max(len / 2 + 4, Math.min(rw - len / 2 - 4, w.offset * rw));
                          return (
                            <g
                              key={w.id}
                              style={{ cursor }}
                              onPointerDown={(e) => startOpeningPointerAction(e, room, "windows", w)}
                            >
                              <title>Przeciągnij okno wzdłuż ściany</title>
                              <rect x={cx - len / 2} y={cy - 9} width={len} height={18} fill="transparent" />
                              <rect x={cx - len / 2} y={cy - 4} width={len} height={8} fill="#FFFFFF" stroke="#0B57D0" strokeWidth={1.6} />
                              <line x1={cx - len / 2} y1={cy} x2={cx + len / 2} y2={cy} stroke="#0B57D0" strokeWidth={1} />
                              {isSelected && activeTool === "select" && (
                                <circle cx={cx} cy={cy} r={3.5} fill="#0B57D0" stroke="#FFFFFF" strokeWidth={1.2} />
                              )}
                            </g>
                          );
                        }
                        const cx = w.wall === "left" ? rx : rx + rw;
                        const cy = ry + Math.max(len / 2 + 4, Math.min(rh - len / 2 - 4, w.offset * rh));
                        return (
                          <g
                            key={w.id}
                            style={{ cursor }}
                            onPointerDown={(e) => startOpeningPointerAction(e, room, "windows", w)}
                          >
                            <title>Przeciągnij okno wzdłuż ściany</title>
                            <rect x={cx - 9} y={cy - len / 2} width={18} height={len} fill="transparent" />
                            <rect x={cx - 4} y={cy - len / 2} width={8} height={len} fill="#FFFFFF" stroke="#0B57D0" strokeWidth={1.6} />
                            <line x1={cx} y1={cy - len / 2} x2={cx} y2={cy + len / 2} stroke="#0B57D0" strokeWidth={1} />
                            {isSelected && activeTool === "select" && (
                              <circle cx={cx} cy={cy} r={3.5} fill="#0B57D0" stroke="#FFFFFF" strokeWidth={1.2} />
                            )}
                          </g>
                        );
                      })}

                      {/* Drzwi (przeciągalne wzdłuż ściany!) */}
                      {(room.doors || []).map((d) => {
                        const isHoriz = d.wall === "top" || d.wall === "bottom";
                        const len = Math.min(d.width_m || 0.9, 1.3) * PX_PER_METER;
                        const dir = getDoorDirectionSign(d.wall, d.swing);
                        const cursor =
                          activeTool === "select" ? (isHoriz ? "ew-resize" : "ns-resize") : "crosshair";

                        if (isHoriz) {
                          const cy = d.wall === "top" ? ry : ry + rh;
                          const cx = rx + Math.max(len / 2 + 4, Math.min(rw - len / 2 - 4, d.offset * rw));
                          const x1 = cx - len / 2;
                          const x2 = cx + len / 2;
                          return (
                            <g
                              key={d.id}
                              style={{ cursor }}
                              onPointerDown={(e) => startOpeningPointerAction(e, room, "doors", d)}
                            >
                              <title>Przeciągnij drzwi wzdłuż ściany</title>
                              {/* Szeroka strefa chwytania myszką */}
                              <rect x={x1 - 4} y={cy - 12} width={len + 8} height={24} fill="transparent" />
                              <line x1={x1} y1={cy} x2={x2} y2={cy} stroke={st.fill} strokeWidth={5.5} />
                              <line x1={x1} y1={cy} x2={x1} y2={cy + dir * len * 0.78} stroke="#202124" strokeWidth={2} />
                              <path
                                d={`M ${x1} ${cy + dir * len * 0.78} A ${len * 0.78} ${len * 0.78} 0 0 ${dir > 0 ? 0 : 1} ${x2} ${cy}`}
                                fill="none"
                                stroke="#5F6368"
                                strokeWidth={1.2}
                                strokeDasharray="3 2"
                              />
                              {activeTool === "select" && (
                                <circle
                                  cx={cx}
                                  cy={cy}
                                  r={isSelected ? 5 : 3.5}
                                  fill={isSelected ? "#0B57D0" : "#5F6368"}
                                  stroke="#FFFFFF"
                                  strokeWidth={1.5}
                                />
                              )}
                            </g>
                          );
                        }
                        const cx = d.wall === "left" ? rx : rx + rw;
                        const cy = ry + Math.max(len / 2 + 4, Math.min(rh - len / 2 - 4, d.offset * rh));
                        const y1 = cy - len / 2;
                        const y2 = cy + len / 2;
                        return (
                          <g
                            key={d.id}
                            style={{ cursor }}
                            onPointerDown={(e) => startOpeningPointerAction(e, room, "doors", d)}
                          >
                            <title>Przeciągnij drzwi wzdłuż ściany</title>
                            <rect x={cx - 12} y={y1 - 4} width={24} height={len + 8} fill="transparent" />
                            <line x1={cx} y1={y1} x2={cx} y2={y2} stroke={st.fill} strokeWidth={5.5} />
                            <line x1={cx} y1={y1} x2={cx + dir * len * 0.78} y2={y1} stroke="#202124" strokeWidth={2} />
                            <path
                              d={`M ${cx + dir * len * 0.78} ${y1} A ${len * 0.78} ${len * 0.78} 0 0 ${dir > 0 ? 1 : 0} ${cx} ${y2}`}
                              fill="none"
                              stroke="#5F6368"
                              strokeWidth={1.2}
                              strokeDasharray="3 2"
                            />
                            {activeTool === "select" && (
                              <circle
                                cx={cx}
                                cy={cy}
                                r={isSelected ? 5 : 3.5}
                                fill={isSelected ? "#0B57D0" : "#5F6368"}
                                stroke="#FFFFFF"
                                strokeWidth={1.5}
                              />
                            )}
                          </g>
                        );
                      })}

                      {/* Etykiety */}
                      <text
                        x={labelX}
                        y={labelY - 6}
                        textAnchor="middle"
                        fontSize={rw < 95 ? 11 : 13}
                        fontWeight={700}
                        fill="#1F2328"
                        pointerEvents="none"
                      >
                        {room.name}
                      </text>
                      <text
                        x={labelX}
                        y={labelY + 10}
                        textAnchor="middle"
                        fontSize={11}
                        fontWeight={600}
                        fill="#0B57D0"
                        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                        pointerEvents="none"
                      >
                        {fmtNum(area)} m²
                      </text>
                      <text
                        x={labelX}
                        y={labelY + 24}
                        textAnchor="middle"
                        fontSize={9.5}
                        fill="#5F6368"
                        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                        pointerEvents="none"
                      >
                        {fmtNum(room.width)} × {fmtNum(room.height)} m
                      </text>

                      {/* Uchwyt zmiany rozmiaru pokoju */}
                      {isSelected && activeTool === "select" && (
                        <rect
                          x={rx + rw - 9}
                          y={ry + rh - 9}
                          width={16}
                          height={16}
                          rx={4}
                          fill="#0B57D0"
                          stroke="#FFFFFF"
                          strokeWidth={2}
                          style={{ cursor: "nwse-resize" }}
                          onPointerDown={(e) => startRoomPointerAction(e, "resize_room", room)}
                        />
                      )}
                    </g>
                  );
                })}

                {/* Własne narysowane ściany / ścianki działowe / linie */}
                {customWalls.map((cw) => {
                  const meta = WALL_KIND_META[cw.kind] || WALL_KIND_META.wall;
                  const isSel = cw.id === selectedWallId;
                  const x1 = toX(cw.x1);
                  const y1 = toY(cw.y1);
                  const x2 = toX(cw.x2);
                  const y2 = toY(cw.y2);
                  const midX = (x1 + x2) / 2;
                  const midY = (y1 + y2) / 2;
                  const lenM = wallLengthMeters(cw);

                  return (
                    <g key={cw.id}>
                      {/* Szeroka niewidoczna strefa kliknięcia */}
                      <line
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke="transparent"
                        strokeWidth={16}
                        style={{ cursor: activeTool === "select" ? "move" : "crosshair" }}
                        onPointerDown={(e) => startWallPointerAction(e, cw, "both")}
                      />
                      {/* Właściwa linia/ściana */}
                      <line
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke={isSel ? "#0B57D0" : meta.stroke}
                        strokeWidth={isSel ? meta.width + 1.5 : meta.width}
                        strokeLinecap="round"
                        strokeDasharray={meta.dash}
                        pointerEvents="none"
                      />
                      {/* Etykieta długości i uchwyty końców dla zaznaczonej ściany */}
                      {isSel && activeTool === "select" && (
                        <>
                          <rect
                            x={midX - 24}
                            y={midY - 22}
                            width={48}
                            height={16}
                            rx={8}
                            fill="#0B57D0"
                            pointerEvents="none"
                          />
                          <text
                            x={midX}
                            y={midY - 11}
                            textAnchor="middle"
                            fontSize={9.5}
                            fontWeight={700}
                            fill="#FFFFFF"
                            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                            pointerEvents="none"
                          >
                            {fmtNum(lenM)} m
                          </text>
                          <circle
                            cx={x1}
                            cy={y1}
                            r={6.5}
                            fill="#0B57D0"
                            stroke="#FFFFFF"
                            strokeWidth={2}
                            style={{ cursor: "pointer" }}
                            onPointerDown={(e) => startWallPointerAction(e, cw, "p1")}
                          />
                          <circle
                            cx={x2}
                            cy={y2}
                            r={6.5}
                            fill="#0B57D0"
                            stroke="#FFFFFF"
                            strokeWidth={2}
                            style={{ cursor: "pointer" }}
                            onPointerDown={(e) => startWallPointerAction(e, cw, "p2")}
                          />
                        </>
                      )}
                    </g>
                  );
                })}

                {/* Podgląd na żywo podczas rysowania nowej ściany/linii */}
                {drawingPreview && (
                  <g pointerEvents="none">
                    <line
                      x1={toX(drawingPreview.x1)}
                      y1={toY(drawingPreview.y1)}
                      x2={toX(drawingPreview.x2)}
                      y2={toY(drawingPreview.y2)}
                      stroke="#0B57D0"
                      strokeWidth={(WALL_KIND_META[drawingPreview.kind] || WALL_KIND_META.wall).width}
                      strokeLinecap="round"
                      strokeDasharray={
                        (WALL_KIND_META[drawingPreview.kind] || WALL_KIND_META.wall).dash || "6 3"
                      }
                      opacity={0.85}
                    />
                    <circle cx={toX(drawingPreview.x1)} cy={toY(drawingPreview.y1)} r={4.5} fill="#0B57D0" />
                    <circle cx={toX(drawingPreview.x2)} cy={toY(drawingPreview.y2)} r={4.5} fill="#0B57D0" />
                    {wallLengthMeters(drawingPreview) > 0 && (
                      <>
                        <rect
                          x={(toX(drawingPreview.x1) + toX(drawingPreview.x2)) / 2 - 26}
                          y={(toY(drawingPreview.y1) + toY(drawingPreview.y2)) / 2 - 24}
                          width={52}
                          height={18}
                          rx={9}
                          fill="#0B57D0"
                        />
                        <text
                          x={(toX(drawingPreview.x1) + toX(drawingPreview.x2)) / 2}
                          y={(toY(drawingPreview.y1) + toY(drawingPreview.y2)) / 2 - 12}
                          textAnchor="middle"
                          fontSize={10}
                          fontWeight={700}
                          fill="#FFFFFF"
                          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                        >
                          {fmtNum(wallLengthMeters(drawingPreview))} m
                        </text>
                      </>
                    )}
                  </g>
                )}

                {/* Kompas północy */}
                <g
                  transform={`translate(${metrics.widthPx - 34}, 34)`}
                  style={{ cursor: "pointer" }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    updatePlanLocal((prev) => ({
                      ...prev,
                      north_deg: ((prev.north_deg || 0) + 45) % 360,
                    }));
                  }}
                >
                  <circle cx={0} cy={0} r={18} fill="#FFFFFF" stroke="#DADCE0" strokeWidth={1.5} />
                  <g transform={`rotate(${plan.north_deg || 0})`}>
                    <polygon points="0,-13 4,2 0,-1 -4,2" fill="#D93025" />
                    <polygon points="0,13 4,2 0,4 -4,2" fill="#9AA0A6" />
                  </g>
                  <text x={0} y={-21} textAnchor="middle" fontSize={9} fontWeight={700} fill="#5F6368">
                    N
                  </text>
                </g>
              </svg>
            </div>

            {/* Panel właściwości: Zaznaczona ściana/linia LUB zaznaczone pomieszczenie */}
            <div className="rounded-2xl border border-ws-outline-variant/75 dark:border-neutral-800 bg-ws-surface-low dark:bg-neutral-900/50 p-4 space-y-3">
              {selectedWall ? (
                <>
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-ws-outline-variant/60 dark:border-neutral-800">
                    <span className="text-xs font-semibold text-ws-on-surface dark:text-neutral-100">
                      Edycja ściany / linii
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDeleteWall(selectedWall.id)}
                      className="p-1 rounded-full text-ws-on-surface-variant hover:text-ws-error hover:bg-ws-error-container/50 cursor-pointer transition-colors"
                      title="Usuń ścianę / linię (Del)"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="text-[11px] font-wsmono text-ws-primary dark:text-blue-300 bg-ws-primary-container/45 dark:bg-[#005BBF]/20 px-2.5 py-1.5 rounded-xl flex items-center justify-between">
                    <span>Długość odcinka:</span>
                    <strong>{fmtNum(wallLengthMeters(selectedWall))} m</strong>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-ws-on-surface-variant mb-1">
                      Typ linii / ściany
                    </label>
                    <div className="grid grid-cols-1 gap-1.5">
                      {(["wall", "partition", "line"] as FloorPlanWallKind[]).map((k) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => updateSelectedWall({ kind: k })}
                          className={`text-left px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                            selectedWall.kind === k
                              ? "bg-ws-primary text-white border-ws-primary"
                              : "bg-ws-surface-lowest dark:bg-neutral-900 border-ws-outline-variant dark:border-neutral-700 text-ws-on-surface dark:text-neutral-200 hover:border-ws-primary"
                          }`}
                        >
                          {WALL_KIND_META[k].label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <p className="text-[11px] text-ws-on-surface-variant leading-relaxed">
                    Przeciągaj <strong>niebieskie kółka</strong> na końcach ściany, aby zmienić jej
                    długość lub kąt, albo przeciągnij środek ściany, aby ją przesunąć.
                  </p>

                  <button
                    type="button"
                    onClick={() => handleDeleteWall(selectedWall.id)}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-full bg-ws-error-container/70 text-ws-error text-xs font-medium hover:bg-ws-error-container cursor-pointer transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Usuń tę ścianę / linię</span>
                  </button>
                </>
              ) : selectedRoom ? (
                <>
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-ws-outline-variant/60 dark:border-neutral-800">
                    <span className="text-xs font-semibold text-ws-on-surface dark:text-neutral-100 truncate">
                      Edycja pomieszczenia
                    </span>
                    {plan.rooms.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleDeleteRoom(selectedRoom.id)}
                        className="p-1 rounded-full text-ws-on-surface-variant hover:text-ws-error hover:bg-ws-error-container/50 cursor-pointer transition-colors"
                        title="Usuń to pomieszczenie"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-ws-on-surface-variant mb-1">
                        Nazwa
                      </label>
                      <input
                        type="text"
                        value={selectedRoom.name}
                        onChange={(e) => updateSelectedRoom({ name: e.target.value })}
                        className="w-full px-3 py-1.5 text-xs rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-lowest dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 outline-none focus:border-ws-primary"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-ws-on-surface-variant mb-1">
                        Typ pomieszczenia
                      </label>
                      <select
                        value={selectedRoom.type}
                        onChange={(e) =>
                          updateSelectedRoom({ type: e.target.value as FloorPlanRoomType })
                        }
                        className="w-full px-3 py-1.5 text-xs rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-lowest dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 outline-none focus:border-ws-primary cursor-pointer"
                      >
                        {(Object.keys(ROOM_STYLES) as FloorPlanRoomType[]).map((t) => (
                          <option key={t} value={t}>
                            {ROOM_STYLES[t].label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-medium text-ws-on-surface-variant mb-1">
                          Szerokość (m)
                        </label>
                        <input
                          type="number"
                          step="0.25"
                          min="0.75"
                          max="18"
                          value={selectedRoom.width}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            if (!Number.isNaN(val) && val >= 0.75 && val <= 18) {
                              const nextW = snapQuarter(val);
                              updateSelectedRoom({
                                width: nextW,
                                ...(selectedRoom.polygon
                                  ? {
                                      polygon: scaleRoomPolygon(
                                        selectedRoom.polygon,
                                        selectedRoom.width,
                                        selectedRoom.height,
                                        nextW,
                                        selectedRoom.height
                                      ),
                                    }
                                  : {}),
                              });
                            }
                          }}
                          className="w-full px-2.5 py-1.5 text-xs font-wsmono rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-lowest dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 outline-none focus:border-ws-primary"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-ws-on-surface-variant mb-1">
                          Długość (m)
                        </label>
                        <input
                          type="number"
                          step="0.25"
                          min="0.75"
                          max="18"
                          value={selectedRoom.height}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            if (!Number.isNaN(val) && val >= 0.75 && val <= 18) {
                              const nextH = snapQuarter(val);
                              updateSelectedRoom({
                                height: nextH,
                                ...(selectedRoom.polygon
                                  ? {
                                      polygon: scaleRoomPolygon(
                                        selectedRoom.polygon,
                                        selectedRoom.width,
                                        selectedRoom.height,
                                        selectedRoom.width,
                                        nextH
                                      ),
                                    }
                                  : {}),
                              });
                            }
                          }}
                          className="w-full px-2.5 py-1.5 text-xs font-wsmono rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-lowest dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 outline-none focus:border-ws-primary"
                        />
                      </div>
                    </div>

                    <div className="text-[11px] font-wsmono text-ws-primary dark:text-blue-300 bg-ws-primary-container/45 dark:bg-[#005BBF]/20 px-2.5 py-1.5 rounded-xl flex items-center justify-between">
                      <span>Powierzchnia:</span>
                      <strong>{fmtNum(getRoomAreaM2(selectedRoom))} m²</strong>
                    </div>

                    {/* Okna */}
                    <div>
                      <div className="text-[11px] font-medium text-ws-on-surface-variant mb-1">
                        Okna na ścianach (przeciągaj na planie)
                      </div>
                      <div className="grid grid-cols-4 gap-1">
                        {WALL_LABELS.map((w) => {
                          const has = (selectedRoom.windows || []).some((op) => op.wall === w.id);
                          return (
                            <button
                              key={`win_${w.id}`}
                              type="button"
                              onClick={() => toggleWallOpening("windows", w.id)}
                              className={`py-1 rounded-lg text-[10px] font-medium border transition-colors cursor-pointer ${
                                has
                                  ? "bg-ws-primary text-white border-ws-primary"
                                  : "bg-ws-surface-lowest dark:bg-neutral-900 border-ws-outline-variant dark:border-neutral-700 text-ws-on-surface-variant hover:border-ws-primary"
                              }`}
                            >
                              {w.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Drzwi + precyzyjne przesuwanie i kierunek otwierania */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-ws-on-surface-variant">
                        Drzwi na ścianach (przeciągaj na planie)
                      </div>
                      <div className="grid grid-cols-4 gap-1">
                        {WALL_LABELS.map((w) => {
                          const has = (selectedRoom.doors || []).some((op) => op.wall === w.id);
                          return (
                            <button
                              key={`door_${w.id}`}
                              type="button"
                              onClick={() => toggleWallOpening("doors", w.id)}
                              className={`py-1 rounded-lg text-[10px] font-medium border transition-colors cursor-pointer ${
                                has
                                  ? "bg-ws-on-surface text-white border-ws-on-surface dark:bg-neutral-200 dark:text-neutral-900"
                                  : "bg-ws-surface-lowest dark:bg-neutral-900 border-ws-outline-variant dark:border-neutral-700 text-ws-on-surface-variant hover:border-ws-primary"
                              }`}
                            >
                              {w.label}
                            </button>
                          );
                        })}
                      </div>

                      {(selectedRoom.doors || []).length > 0 && (
                        <div className="space-y-2 pt-1.5">
                          {(selectedRoom.doors || []).map((door) => {
                            const wallLbl =
                              WALL_LABELS.find((w) => w.id === door.wall)?.label || door.wall;
                            return (
                              <div
                                key={door.id}
                                className="rounded-xl border border-ws-outline-variant/70 dark:border-neutral-700 bg-ws-surface-lowest dark:bg-neutral-900 p-2 space-y-1.5"
                              >
                                <div className="flex items-center justify-between gap-1 text-[10px] font-medium text-ws-on-surface dark:text-neutral-200">
                                  <span>Drzwi ({wallLbl})</span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateOpening(selectedRoom.id, "doors", door.id, {
                                        swing: door.swing === "out" ? "in" : "out",
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-ws-surface-low dark:bg-neutral-800 hover:bg-ws-primary-container text-ws-primary cursor-pointer"
                                    title="Zmień stronę otwierania skrzydła drzwi"
                                  >
                                    <ArrowLeftRight className="w-2.5 h-2.5" />
                                    <span>{door.swing === "out" ? "Na zewn." : "Do wewn."}</span>
                                  </button>
                                </div>
                                <div className="flex items-center gap-2">
                                  <span className="text-[10px] text-ws-on-surface-variant shrink-0">
                                    Pozycja
                                  </span>
                                  <input
                                    type="range"
                                    min={0.12}
                                    max={0.88}
                                    step={0.02}
                                    value={door.offset}
                                    onChange={(e) =>
                                      updateOpening(selectedRoom.id, "doors", door.id, {
                                        offset: parseFloat(e.target.value),
                                      })
                                    }
                                    className="flex-1 accent-ws-primary h-1.5 cursor-pointer"
                                  />
                                  <span className="text-[10px] font-wsmono text-ws-on-surface-variant w-7 text-right">
                                    {Math.round(door.offset * 100)}%
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <div className="py-6 text-center text-xs text-ws-on-surface-variant space-y-1.5">
                  <p className="font-medium text-ws-on-surface dark:text-neutral-200">
                    Kliknij pomieszczenie, drzwi lub ścianę
                  </p>
                  <p>
                    Możesz przesuwać pokoje i drzwi wzdłuż ścian, rozciągać narożniki albo wybrać
                    narzędzie <strong>Rysuj ścianę / Ścianka / Linia</strong> na pasku powyżej.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* WARIANT B: Marketingowa wizualizacja rzutu z meblami (AI Image / Nano Banana) */}
          <div className="rounded-2xl border border-ws-primary/25 dark:border-blue-800/60 bg-ws-primary-container/35 dark:bg-[#005BBF]/10 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-ws-on-primary-container dark:text-blue-100">
                  <Wand2 className="w-4 h-4 text-ws-primary" />
                  <span>Wizualizacja sprzedażowa rzutu z meblami (AI)</span>
                </div>
                <p className="text-[11px] text-ws-on-primary-container/80 dark:text-blue-200/80 mt-0.5">
                  Na podstawie powyższego, poprawionego układu 2D (razem z przesuniętymi drzwiami i
                  dorysowanymi ścianami) wygeneruj katalogowy rzut z meblami do ogłoszenia i AgentOS.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div className="inline-flex rounded-full bg-ws-surface-lowest dark:bg-neutral-900 p-0.5 border border-ws-outline-variant/80 dark:border-neutral-700 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setVisualStyle("2d_furnished")}
                    className={`px-3 py-1 rounded-full font-medium transition-colors cursor-pointer ${
                      visualStyle === "2d_furnished"
                        ? "bg-ws-primary text-white"
                        : "text-ws-on-surface-variant hover:text-ws-on-surface"
                    }`}
                  >
                    2D z meblami
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisualStyle("3d_isometric")}
                    className={`px-3 py-1 rounded-full font-medium transition-colors cursor-pointer ${
                      visualStyle === "3d_isometric"
                        ? "bg-ws-primary text-white"
                        : "text-ws-on-surface-variant hover:text-ws-on-surface"
                    }`}
                  >
                    3D izometryczny
                  </button>
                </div>

                <button
                  type="button"
                  disabled={isRenderingVisual}
                  onClick={() => void handleRenderFurnishedVisual()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-ws-primary hover:bg-[#004A9F] text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isRenderingVisual ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isRenderingVisual
                      ? "Renderowanie (15–30 s)..."
                      : plan.rendered_image_url
                        ? "Wyrenderuj ponownie (AI)"
                        : "Wyrenderuj rzut z meblami"}
                  </span>
                </button>
              </div>
            </div>

            <input
              type="text"
              value={visualNotes}
              onChange={(e) => setVisualNotes(e.target.value)}
              placeholder="Opcjonalne uwagi do stylu (np. styl skandynawski, jasny dąb, wanna w łazience, stół w salonie)..."
              className="w-full px-3.5 py-2 text-xs rounded-xl border border-ws-outline-variant/80 dark:border-neutral-700 bg-ws-surface-lowest dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 placeholder:text-ws-outline outline-none focus:border-ws-primary"
            />

            {plan.rendered_image_url && (
              <div className="rounded-2xl border border-ws-outline-variant/80 dark:border-neutral-700 bg-ws-surface-lowest dark:bg-neutral-950 p-3 flex flex-col sm:flex-row items-start sm:items-center gap-4">
                <button
                  type="button"
                  onClick={() =>
                    onImageClick?.(
                      plan.rendered_image_url!,
                      plan.rendered_image_style === "3d_isometric"
                        ? "Wizualizacja rzutu mieszkania 3D (AI)"
                        : "Rzut mieszkania 2D z meblami (AI)"
                    )
                  }
                  className="relative group rounded-xl overflow-hidden border border-ws-outline-variant dark:border-neutral-700 shrink-0 cursor-zoom-in"
                >
                  <img
                    src={plan.rendered_image_url}
                    alt="Wyrenderowany rzut mieszkania z meblami"
                    className="w-full sm:w-64 h-44 object-contain bg-white"
                  />
                  <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 px-2 py-1 rounded-full bg-black/65 text-white text-[10px] font-medium opacity-90 group-hover:opacity-100">
                    <Maximize2 className="w-3 h-3" />
                    <span>Powiększ</span>
                  </span>
                </button>

                <div className="space-y-2 text-xs">
                  <div className="font-semibold text-ws-on-surface dark:text-neutral-100">
                    {plan.rendered_image_style === "3d_isometric"
                      ? "Gotowy rzut 3D izometryczny z meblami"
                      : "Gotowy rzut 2D z umeblowaniem"}
                  </div>
                  <p className="text-ws-on-surface-variant dark:text-neutral-400 leading-relaxed">
                    Obraz został zapisany w chmurze, dodany automatycznie do{" "}
                    <strong>galerii A4</strong> poniżej oraz zostanie dołączony do oferty przy
                    eksporcie do <strong>AgentOS</strong>.
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <a
                      href={plan.rendered_image_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      download
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ws-surface-low dark:bg-neutral-800 border border-ws-outline-variant dark:border-neutral-700 hover:border-ws-primary text-xs font-medium text-ws-on-surface dark:text-neutral-200"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Otwórz / pobierz pełny obraz</span>
                    </a>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
