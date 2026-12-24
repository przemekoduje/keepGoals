import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  MousePointer2,
  Square,
  Circle,
  MoveUpRight,
  Minus,
  Type,
  PenTool,
  Undo2,
  Redo2,
  Trash2,
  Copy,
  Grid3x3,
  Sparkles,
  Loader2,
  Plus,
  Download,
  Layers,
} from "lucide-react";
import {
  refineSketchWithAi,
  type EditableDiagramElement,
  type EditableDiagramScene,
} from "../services/api";

export interface EditableAiDiagramHandle {
  exportPngBlob: () => Promise<Blob | null>;
  getScene: () => EditableDiagramScene;
}

interface EditableAiDiagramProps {
  noteId: string;
  initialScene: EditableDiagramScene;
  onSceneChange?: (scene: EditableDiagramScene) => void;
  compact?: boolean;
  /** Gdy false — czysta edycja ręczna bez paska poprawek AI */
  allowAiIteration?: boolean;
  /** Opcjonalny podkład PNG (dla starszych zapisanych szkiców bez zapisanej sceny wektorowej) */
  backgroundImageUrl?: string | null;
}

type EditorTool = "select" | "rect" | "ellipse" | "arrow" | "line" | "text" | "freehand";

type DragState =
  | {
      kind: "move";
      id: string;
      startX: number;
      startY: number;
      orig: EditableDiagramElement;
    }
  | {
      kind: "resize-se";
      id: string;
      startX: number;
      startY: number;
      orig: EditableDiagramElement;
    }
  | {
      kind: "endpoint-start" | "endpoint-end";
      id: string;
      orig: EditableDiagramElement;
    }
  | {
      kind: "create";
      element: EditableDiagramElement;
    };

const TOOL_LABELS: Record<Exclude<EditorTool, "select">, string> = {
  rect: "Blok / prostokąt",
  ellipse: "Owal / okrąg",
  arrow: "Strzałka",
  line: "Linia prosta",
  text: "Napis tekstowy",
  freehand: "Rysunek odręczny",
};

const ELEMENT_TYPE_LABELS: Record<EditableDiagramElement["type"], string> = {
  rect: "Blok / Prostokąt",
  ellipse: "Owal / Okrąg",
  arrow: "Strzałka",
  line: "Linia prosta",
  text: "Napis tekstowy",
  freehand: "Rysunek odręczny",
};

const STROKE_SWATCHES = [
  { value: "#191C23", label: "Grafit" },
  { value: "#0B57D0", label: "Granat techniczny" },
  { value: "#DC2626", label: "Czerwień uwagowa" },
  { value: "#15803D", label: "Zieleń" },
  { value: "#D97706", label: "Bursztyn" },
];

const FILL_SWATCHES = [
  { value: "#FFFFFF", label: "Białe" },
  { value: "#EDF4FF", label: "Błękit" },
  { value: "#EDF7F0", label: "Mięta" },
  { value: "#FEF6E0", label: "Krem" },
  { value: "#FDEFEF", label: "Koral" },
  { value: "#F4F6FA", label: "Szare" },
  { value: "transparent", label: "Przezroczyste" },
];

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function loadImageElement(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function renderSceneToCanvas(
  scene: EditableDiagramScene,
  showGrid: boolean,
  backgroundImageSrc?: string | null
): Promise<HTMLCanvasElement> {
  const width = scene.width || 800;
  const height = scene.height || 440;
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, width, height);

  if (backgroundImageSrc) {
    const bgImg = await loadImageElement(backgroundImageSrc);
    if (bgImg && bgImg.naturalWidth > 0 && bgImg.naturalHeight > 0) {
      const imgAspect = bgImg.naturalWidth / bgImg.naturalHeight;
      const boxAspect = width / height;
      let drawW = width;
      let drawH = height;
      let dx = 0;
      let dy = 0;
      if (imgAspect > boxAspect) {
        drawW = width;
        drawH = width / imgAspect;
        dy = (height - drawH) / 2;
      } else {
        drawH = height;
        drawW = height * imgAspect;
        dx = (width - drawW) / 2;
      }
      ctx.drawImage(bgImg, dx, dy, drawW, drawH);
    }
  }

  if (showGrid) {
    ctx.strokeStyle = "#EEF2F6";
    ctx.lineWidth = 1;
    for (let gx = 40; gx < width; gx += 40) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, height);
      ctx.stroke();
    }
    for (let gy = 40; gy < height; gy += 40) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(width, gy);
      ctx.stroke();
    }
  }

  for (const el of scene.elements) {
    ctx.save();
    const stroke = el.stroke || "#191C23";
    const fill = el.fill || "transparent";
    const sw = el.strokeWidth || 2;
    const fs = el.fontSize || 14;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = sw;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (el.dashed) {
      ctx.setLineDash([6, 5]);
    }

    if (el.type === "rect") {
      const w = el.w ?? 160;
      const h = el.h ?? 80;
      if (el.rounded) {
        drawRoundedRectPath(ctx, el.x, el.y, w, h, 10);
      } else {
        ctx.beginPath();
        ctx.rect(el.x, el.y, w, h);
      }
      if (fill && fill !== "transparent") {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      ctx.stroke();

      if (el.label) {
        ctx.setLineDash([]);
        ctx.fillStyle = "#1F2328";
        ctx.font = `600 ${fs}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const lines = wrapTextLines(ctx, el.label, Math.max(40, w - 20));
        const lh = fs * 1.32;
        const startY = el.y + h / 2 - ((lines.length - 1) * lh) / 2;
        lines.forEach((line, idx) => {
          ctx.fillText(line, el.x + w / 2, startY + idx * lh);
        });
      }
    } else if (el.type === "ellipse") {
      const w = el.w ?? 140;
      const h = el.h ?? 80;
      const cx = el.x + w / 2;
      const cy = el.y + h / 2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.max(8, w / 2), Math.max(8, h / 2), 0, 0, Math.PI * 2);
      if (fill && fill !== "transparent") {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      ctx.stroke();

      if (el.label) {
        ctx.setLineDash([]);
        ctx.fillStyle = "#1F2328";
        ctx.font = `600 ${fs}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const lines = wrapTextLines(ctx, el.label, Math.max(40, w - 26));
        const lh = fs * 1.3;
        const startY = cy - ((lines.length - 1) * lh) / 2;
        lines.forEach((line, idx) => {
          ctx.fillText(line, cx, startY + idx * lh);
        });
      }
    } else if (el.type === "arrow" || el.type === "line") {
      const x2 = el.x2 ?? el.x + 100;
      const y2 = el.y2 ?? el.y;
      ctx.beginPath();
      ctx.moveTo(el.x, el.y);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      if (el.type === "arrow") {
        ctx.setLineDash([]);
        const dx = x2 - el.x;
        const dy = y2 - el.y;
        const len = Math.hypot(dx, dy);
        if (len > 4) {
          const angle = Math.atan2(dy, dx);
          const head = Math.max(11, sw * 4.5);
          ctx.beginPath();
          ctx.moveTo(x2, y2);
          ctx.lineTo(
            x2 - head * Math.cos(angle - Math.PI / 6),
            y2 - head * Math.sin(angle - Math.PI / 6)
          );
          ctx.moveTo(x2, y2);
          ctx.lineTo(
            x2 - head * Math.cos(angle + Math.PI / 6),
            y2 - head * Math.sin(angle + Math.PI / 6)
          );
          ctx.stroke();
        }
      }

      if (el.label) {
        ctx.setLineDash([]);
        const mx = (el.x + x2) / 2;
        const my = (el.y + y2) / 2 - 11;
        ctx.font = `600 ${Math.min(13, fs)}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
        const tw = ctx.measureText(el.label).width;
        ctx.fillStyle = "rgba(255,255,255,0.95)";
        ctx.fillRect(mx - tw / 2 - 6, my - 9, tw + 12, 18);
        ctx.fillStyle = stroke;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(el.label, mx, my);
      }
    } else if (el.type === "text" && el.label) {
      ctx.setLineDash([]);
      ctx.fillStyle = stroke;
      ctx.font = `600 ${fs}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(el.label, el.x, el.y);
    } else if (el.type === "freehand" && el.points && el.points.length > 1) {
      ctx.beginPath();
      ctx.moveTo(el.points[0].x, el.points[0].y);
      for (let i = 1; i < el.points.length; i++) {
        ctx.lineTo(el.points[i].x, el.points[i].y);
      }
      ctx.stroke();
    }

    ctx.restore();
  }

  return canvas;
}

function snapAxisIfShift(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  shiftKey: boolean
): { x: number; y: number } {
  if (!shiftKey) return { x: endX, y: endY };
  const dx = Math.abs(endX - startX);
  const dy = Math.abs(endY - startY);
  return dx >= dy ? { x: endX, y: startY } : { x: startX, y: endY };
}

export const EditableAiDiagram = forwardRef<EditableAiDiagramHandle, EditableAiDiagramProps>(
  (
    {
      noteId,
      initialScene,
      onSceneChange,
      compact = false,
      allowAiIteration = true,
      backgroundImageUrl = null,
    },
    ref
  ) => {
    const [scene, setScene] = useState<EditableDiagramScene>(initialScene);
    const [history, setHistory] = useState<EditableDiagramScene[]>([]);
    const [redoStack, setRedoStack] = useState<EditableDiagramScene[]>([]);
    const [tool, setTool] = useState<EditorTool>("select");
    const [selectedId, setSelectedId] = useState<string | null>(
      () => initialScene.elements[0]?.id ?? null
    );
    const [showGrid, setShowGrid] = useState(!backgroundImageUrl);
    const [activeColor, setActiveColor] = useState("#191C23");
    const [draftElement, setDraftElement] = useState<EditableDiagramElement | null>(null);
    const [safeBgUrl, setSafeBgUrl] = useState<string | null>(backgroundImageUrl);

    useEffect(() => {
      if (!backgroundImageUrl) {
        setSafeBgUrl(null);
        return;
      }
      if (backgroundImageUrl.startsWith("data:") || backgroundImageUrl.startsWith("blob:")) {
        setSafeBgUrl(backgroundImageUrl);
        return;
      }
      let cancelled = false;
      let objectUrl: string | null = null;
      fetch(backgroundImageUrl)
        .then((r) => (r.ok ? r.blob() : null))
        .then((blob) => {
          if (cancelled || !blob) return;
          objectUrl = URL.createObjectURL(blob);
          setSafeBgUrl(objectUrl);
        })
        .catch(() => {
          if (!cancelled) setSafeBgUrl(backgroundImageUrl);
        });
      return () => {
        cancelled = true;
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      };
    }, [backgroundImageUrl]);

    const [aiPrompt, setAiPrompt] = useState("");
    const [isRefiningAi, setIsRefiningAi] = useState(false);
    const [aiError, setAiError] = useState<string | null>(null);

    const svgRef = useRef<SVGSVGElement | null>(null);
    const labelInputRef = useRef<HTMLInputElement | null>(null);
    const dragRef = useRef<DragState | null>(null);
    const sceneBeforeDragRef = useRef<EditableDiagramScene | null>(null);

    useEffect(() => {
      onSceneChange?.(scene);
    }, [scene, onSceneChange]);

    const commitScene = useCallback((nextScene: EditableDiagramScene) => {
      setScene((prev) => {
        setHistory((h) => [...h.slice(-30), prev]);
        setRedoStack([]);
        return nextScene;
      });
    }, []);

    const updateElement = useCallback(
      (id: string, patch: Partial<EditableDiagramElement>, pushHistory = false) => {
        setScene((prev) => {
          if (pushHistory) {
            setHistory((h) => [...h.slice(-30), prev]);
            setRedoStack([]);
          }
          return {
            ...prev,
            elements: prev.elements.map((el) => (el.id === id ? { ...el, ...patch } : el)),
          };
        });
      },
      []
    );

    const deleteSelected = useCallback(() => {
      if (!selectedId) return;
      commitScene({
        ...scene,
        elements: scene.elements.filter((el) => el.id !== selectedId),
      });
      setSelectedId(null);
    }, [selectedId, scene, commitScene]);

    const duplicateSelected = useCallback(() => {
      if (!selectedId) return;
      const orig = scene.elements.find((e) => e.id === selectedId);
      if (!orig) return;
      const copyId = `el_${Date.now().toString(36)}`;
      const cloned: EditableDiagramElement = {
        ...orig,
        id: copyId,
        x: Math.min((scene.width || 800) - 40, orig.x + 24),
        y: Math.min((scene.height || 440) - 30, orig.y + 24),
        ...(orig.x2 !== undefined ? { x2: Math.min((scene.width || 800) - 20, orig.x2 + 24) } : {}),
        ...(orig.y2 !== undefined ? { y2: Math.min((scene.height || 440) - 20, orig.y2 + 24) } : {}),
        ...(orig.points ? { points: orig.points.map((p) => ({ x: p.x + 20, y: p.y + 20 })) } : {}),
      };
      commitScene({ ...scene, elements: [...scene.elements, cloned] });
      setSelectedId(copyId);
    }, [selectedId, scene, commitScene]);

    const handleQuickAddBlock = useCallback(() => {
      const newId = `el_${Date.now().toString(36)}`;
      const offset = (scene.elements.length % 5) * 18;
      const created: EditableDiagramElement = {
        id: newId,
        type: "rect",
        x: Math.min(580, 120 + offset),
        y: Math.min(310, 90 + offset),
        w: 170,
        h: 82,
        label: `Element ${scene.elements.length + 1}`,
        stroke: "#191C23",
        fill: "#EDF4FF",
        strokeWidth: 2,
        fontSize: 14,
        dashed: false,
        rounded: false,
      };
      commitScene({ ...scene, elements: [...scene.elements, created] });
      setSelectedId(newId);
      setTool("select");
      window.setTimeout(() => labelInputRef.current?.select(), 20);
    }, [scene, commitScene]);

    const handleUndo = useCallback(() => {
      if (history.length === 0) return;
      const prev = history[history.length - 1];
      setHistory((h) => h.slice(0, -1));
      setRedoStack((r) => [...r, scene]);
      setScene(prev);
      setSelectedId(null);
    }, [history, scene]);

    const handleRedo = useCallback(() => {
      if (redoStack.length === 0) return;
      const next = redoStack[redoStack.length - 1];
      setRedoStack((r) => r.slice(0, -1));
      setHistory((h) => [...h, scene]);
      setScene(next);
      setSelectedId(null);
    }, [redoStack, scene]);

    // Keyboard shortcuts (Delete, Escape to exit draw mode, Cmd/Ctrl+Z)
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        const target = e.target as HTMLElement | null;
        const inInput =
          target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable);

        if (e.key === "Escape" && tool !== "select") {
          e.preventDefault();
          e.stopPropagation();
          setTool("select");
          return;
        }
        if (inInput) return;

        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
          return;
        }
        if ((e.key === "Delete" || e.key === "Backspace") && selectedId) {
          e.preventDefault();
          deleteSelected();
        }
      };
      window.addEventListener("keydown", onKeyDown);
      return () => window.removeEventListener("keydown", onKeyDown);
    }, [selectedId, tool, deleteSelected, handleUndo, handleRedo]);

    useImperativeHandle(
      ref,
      () => ({
        getScene: () => scene,
        exportPngBlob: async () => {
          const canvas = await renderSceneToCanvas(scene, showGrid, safeBgUrl);
          return new Promise<Blob | null>((resolve) => {
            canvas.toBlob((blob) => resolve(blob), "image/png");
          });
        },
      }),
      [scene, showGrid, safeBgUrl]
    );

    const handleDownloadPng = async () => {
      const canvas = await renderSceneToCanvas(scene, showGrid, safeBgUrl);
      const url = canvas.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = url;
      const safeTitle = (scene.title || "grafika").replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 48);
      a.download = `${safeTitle || "grafika"}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    };

    const toSvgPoint = (e: React.PointerEvent) => {
      const svg = svgRef.current;
      if (!svg) return { x: 0, y: 0 };
      const rect = svg.getBoundingClientRect();
      const scaleX = (scene.width || 800) / Math.max(1, rect.width);
      const scaleY = (scene.height || 440) / Math.max(1, rect.height);
      return {
        x: Math.round((e.clientX - rect.left) * scaleX),
        y: Math.round((e.clientY - rect.top) * scaleY),
      };
    };

    const handleCanvasPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      const pt = toSvgPoint(e);

      if (tool === "select") {
        setSelectedId(null);
        return;
      }

      e.preventDefault();
      svgRef.current?.setPointerCapture(e.pointerId);

      const newId = `el_${Date.now().toString(36)}`;
      if (tool === "text") {
        const created: EditableDiagramElement = {
          id: newId,
          type: "text",
          x: pt.x,
          y: pt.y,
          label: "Nowy napis",
          stroke: activeColor,
          fill: "transparent",
          fontSize: 15,
        };
        commitScene({ ...scene, elements: [...scene.elements, created] });
        setSelectedId(newId);
        setTool("select");
        window.setTimeout(() => labelInputRef.current?.select(), 20);
        return;
      }

      let created: EditableDiagramElement;
      if (tool === "rect" || tool === "ellipse") {
        created = {
          id: newId,
          type: tool,
          x: pt.x,
          y: pt.y,
          w: 10,
          h: 10,
          label: tool === "rect" ? "Nowy blok" : "Element",
          stroke: activeColor,
          fill: tool === "rect" ? "#EDF4FF" : "#FFFFFF",
          strokeWidth: 2,
          fontSize: 14,
          dashed: false,
        };
      } else if (tool === "arrow" || tool === "line") {
        created = {
          id: newId,
          type: tool,
          x: pt.x,
          y: pt.y,
          x2: pt.x + 2,
          y2: pt.y + 2,
          label: "",
          stroke: activeColor,
          fill: "transparent",
          strokeWidth: 2,
          fontSize: 13,
          dashed: false,
        };
      } else {
        created = {
          id: newId,
          type: "freehand",
          x: pt.x,
          y: pt.y,
          points: [pt],
          stroke: activeColor,
          fill: "transparent",
          strokeWidth: 2.5,
        };
      }

      dragRef.current = { kind: "create", element: created };
      setDraftElement(created);
    };

    const startElementDrag = (
      e: React.PointerEvent,
      el: EditableDiagramElement,
      kind: "move" | "resize-se" | "endpoint-start" | "endpoint-end"
    ) => {
      if (tool !== "select") return;
      e.stopPropagation();
      e.preventDefault();
      svgRef.current?.setPointerCapture(e.pointerId);
      const pt = toSvgPoint(e);
      setSelectedId(el.id);
      sceneBeforeDragRef.current = scene;
      if (kind === "move") {
        dragRef.current = { kind: "move", id: el.id, startX: pt.x, startY: pt.y, orig: el };
      } else if (kind === "resize-se") {
        dragRef.current = { kind: "resize-se", id: el.id, startX: pt.x, startY: pt.y, orig: el };
      } else {
        dragRef.current = { kind, id: el.id, orig: el };
      }
    };

    const handleCanvasPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
      const drag = dragRef.current;
      if (!drag) return;
      e.preventDefault();
      const pt = toSvgPoint(e);
      const maxW = scene.width || 800;
      const maxH = scene.height || 440;

      if (drag.kind === "create") {
        const el = drag.element;
        let updated: EditableDiagramElement = el;
        if (el.type === "rect" || el.type === "ellipse") {
          const x = Math.min(el.x, pt.x);
          const y = Math.min(el.y, pt.y);
          const w = Math.max(24, Math.abs(pt.x - el.x));
          const h = Math.max(20, Math.abs(pt.y - el.y));
          updated = { ...el, x, y, w, h };
        } else if (el.type === "arrow" || el.type === "line") {
          const snapped = snapAxisIfShift(el.x, el.y, pt.x, pt.y, e.shiftKey);
          updated = { ...el, x2: snapped.x, y2: snapped.y };
        } else if (el.type === "freehand") {
          const pts = [...(el.points || []), pt];
          updated = { ...el, points: pts };
        }
        setDraftElement(updated);
        return;
      }

      if (drag.kind === "move") {
        const dx = pt.x - drag.startX;
        const dy = pt.y - drag.startY;
        const o = drag.orig;
        if (o.type === "rect" || o.type === "ellipse") {
          const w = o.w ?? 140;
          const h = o.h ?? 70;
          updateElement(drag.id, {
            x: Math.max(4, Math.min(maxW - w - 4, o.x + dx)),
            y: Math.max(4, Math.min(maxH - h - 4, o.y + dy)),
          });
        } else if (o.type === "arrow" || o.type === "line") {
          updateElement(drag.id, {
            x: Math.max(4, Math.min(maxW - 4, o.x + dx)),
            y: Math.max(4, Math.min(maxH - 4, o.y + dy)),
            x2: Math.max(4, Math.min(maxW - 4, (o.x2 ?? o.x + 80) + dx)),
            y2: Math.max(4, Math.min(maxH - 4, (o.y2 ?? o.y) + dy)),
          });
        } else if (o.type === "text") {
          updateElement(drag.id, {
            x: Math.max(8, Math.min(maxW - 24, o.x + dx)),
            y: Math.max(16, Math.min(maxH - 12, o.y + dy)),
          });
        } else if (o.type === "freehand" && o.points) {
          updateElement(drag.id, {
            x: o.x + dx,
            y: o.y + dy,
            points: o.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
          });
        }
      } else if (drag.kind === "resize-se") {
        const dx = pt.x - drag.startX;
        const dy = pt.y - drag.startY;
        const o = drag.orig;
        updateElement(drag.id, {
          w: Math.max(44, Math.min(maxW - o.x - 6, (o.w ?? 140) + dx)),
          h: Math.max(28, Math.min(maxH - o.y - 6, (o.h ?? 70) + dy)),
        });
      } else if (drag.kind === "endpoint-start") {
        const snapped = snapAxisIfShift(
          drag.orig.x2 ?? drag.orig.x + 100,
          drag.orig.y2 ?? drag.orig.y,
          pt.x,
          pt.y,
          e.shiftKey
        );
        updateElement(drag.id, {
          x: Math.max(4, Math.min(maxW - 4, snapped.x)),
          y: Math.max(4, Math.min(maxH - 4, snapped.y)),
        });
      } else if (drag.kind === "endpoint-end") {
        const snapped = snapAxisIfShift(drag.orig.x, drag.orig.y, pt.x, pt.y, e.shiftKey);
        updateElement(drag.id, {
          x2: Math.max(4, Math.min(maxW - 4, snapped.x)),
          y2: Math.max(4, Math.min(maxH - 4, snapped.y)),
        });
      }
    };

    const handleCanvasPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
      const drag = dragRef.current;
      if (!drag) return;
      if (svgRef.current?.hasPointerCapture(e.pointerId)) {
        svgRef.current.releasePointerCapture(e.pointerId);
      }

      if (drag.kind === "create") {
        const finalEl = draftElement || drag.element;
        setDraftElement(null);
        dragRef.current = null;
        if (finalEl.type === "freehand" && (!finalEl.points || finalEl.points.length < 2)) {
          return;
        }
        const normalized: EditableDiagramElement =
          (finalEl.type === "rect" || finalEl.type === "ellipse") &&
          ((finalEl.w ?? 0) < 30 || (finalEl.h ?? 0) < 24)
            ? { ...finalEl, w: 160, h: 76 }
            : finalEl;
        commitScene({ ...scene, elements: [...scene.elements, normalized] });
        if (normalized.type !== "freehand") {
          setSelectedId(normalized.id);
          setTool("select");
        }
        return;
      }

      if (sceneBeforeDragRef.current) {
        const before = sceneBeforeDragRef.current;
        sceneBeforeDragRef.current = null;
        if (JSON.stringify(before.elements) !== JSON.stringify(scene.elements)) {
          setHistory((h) => [...h.slice(-30), before]);
          setRedoStack([]);
        }
      }
      dragRef.current = null;
    };

    const handleAiIterate = async (e?: React.FormEvent) => {
      e?.preventDefault();
      const trimmed = aiPrompt.trim();
      if (!trimmed || isRefiningAi) return;
      setIsRefiningAi(true);
      setAiError(null);
      try {
        const updated = await refineSketchWithAi(noteId, null, trimmed, scene);
        commitScene(updated);
        setSelectedId(updated.elements[0]?.id ?? null);
        setAiPrompt("");
      } catch (err) {
        setAiError(err instanceof Error ? err.message : "Nie udało się zastosować poprawki AI.");
      } finally {
        setIsRefiningAi(false);
      }
    };

    const selectedEl = scene.elements.find((e) => e.id === selectedId) || null;
    const width = scene.width || 800;
    const height = scene.height || 440;

    const pillToolCls = (active: boolean) =>
      `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
        active
          ? "bg-ws-primary text-white shadow-xs"
          : "text-ws-on-surface-variant hover:text-ws-on-surface dark:text-neutral-300 dark:hover:text-white"
      }`;

    const actionPillCls =
      "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ws-surface-lowest dark:bg-neutral-800 border border-ws-outline-variant dark:border-neutral-700 hover:border-ws-primary text-xs font-medium text-ws-on-surface dark:text-neutral-200 cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed";

    const renderElementSvg = (el: EditableDiagramElement, isDraft = false) => {
      const isSelected = !isDraft && selectedId === el.id;
      const stroke = el.stroke || "#191C23";
      const fill = el.fill || "transparent";
      const sw = el.strokeWidth || 2;
      const fs = el.fontSize || 14;
      const dash = el.dashed ? "6 4" : undefined;
      const cursorCls = tool === "select" ? "cursor-grab active:cursor-grabbing" : "pointer-events-none";

      if (el.type === "rect") {
        const w = el.w ?? 160;
        const h = el.h ?? 80;
        return (
          <g
            key={el.id}
            className={cursorCls}
            onPointerDown={(e) => startElementDrag(e, el, "move")}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setSelectedId(el.id);
              window.setTimeout(() => labelInputRef.current?.select(), 10);
            }}
          >
            <rect
              x={el.x}
              y={el.y}
              width={w}
              height={h}
              rx={el.rounded ? 10 : 0}
              fill={fill === "transparent" ? "none" : fill}
              stroke={isSelected ? "#0B57D0" : stroke}
              strokeWidth={isSelected ? Math.max(sw + 1, 3) : sw}
              strokeDasharray={dash}
            />
            {el.label && (
              <foreignObject
                x={el.x + 8}
                y={el.y + 4}
                width={Math.max(20, w - 16)}
                height={Math.max(18, h - 8)}
                className="pointer-events-none"
              >
                <div
                  style={{ fontSize: `${fs}px`, lineHeight: 1.3 }}
                  className="w-full h-full flex items-center justify-center text-center font-semibold text-[#1F2328] select-none break-words overflow-hidden"
                >
                  {el.label}
                </div>
              </foreignObject>
            )}
            {isSelected && tool === "select" && (
              <rect
                x={el.x + w - 9}
                y={el.y + h - 9}
                width={16}
                height={16}
                rx={4}
                fill="#0B57D0"
                stroke="#FFFFFF"
                strokeWidth={2}
                style={{ cursor: "nwse-resize" }}
                onPointerDown={(e) => startElementDrag(e, el, "resize-se")}
              />
            )}
          </g>
        );
      }

      if (el.type === "ellipse") {
        const w = el.w ?? 140;
        const h = el.h ?? 80;
        return (
          <g
            key={el.id}
            className={cursorCls}
            onPointerDown={(e) => startElementDrag(e, el, "move")}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setSelectedId(el.id);
              window.setTimeout(() => labelInputRef.current?.select(), 10);
            }}
          >
            <ellipse
              cx={el.x + w / 2}
              cy={el.y + h / 2}
              rx={Math.max(8, w / 2)}
              ry={Math.max(8, h / 2)}
              fill={fill === "transparent" ? "none" : fill}
              stroke={isSelected ? "#0B57D0" : stroke}
              strokeWidth={isSelected ? Math.max(sw + 1, 3) : sw}
              strokeDasharray={dash}
            />
            {el.label && (
              <foreignObject
                x={el.x + 12}
                y={el.y + 6}
                width={Math.max(20, w - 24)}
                height={Math.max(18, h - 12)}
                className="pointer-events-none"
              >
                <div
                  style={{ fontSize: `${fs}px`, lineHeight: 1.25 }}
                  className="w-full h-full flex items-center justify-center text-center font-semibold text-[#1F2328] select-none break-words overflow-hidden"
                >
                  {el.label}
                </div>
              </foreignObject>
            )}
            {isSelected && tool === "select" && (
              <>
                <rect
                  x={el.x - 2}
                  y={el.y - 2}
                  width={w + 4}
                  height={h + 4}
                  rx={6}
                  fill="none"
                  stroke="#0B57D0"
                  strokeWidth={1.25}
                  strokeDasharray="4 3"
                  className="pointer-events-none"
                />
                <rect
                  x={el.x + w - 9}
                  y={el.y + h - 9}
                  width={16}
                  height={16}
                  rx={4}
                  fill="#0B57D0"
                  stroke="#FFFFFF"
                  strokeWidth={2}
                  style={{ cursor: "nwse-resize" }}
                  onPointerDown={(e) => startElementDrag(e, el, "resize-se")}
                />
              </>
            )}
          </g>
        );
      }

      if (el.type === "arrow" || el.type === "line") {
        const x2 = el.x2 ?? el.x + 100;
        const y2 = el.y2 ?? el.y;
        const dx = x2 - el.x;
        const dy = y2 - el.y;
        const lenPx = Math.round(Math.hypot(dx, dy));
        const angle = Math.atan2(dy, dx);
        const head = Math.max(10, sw * 4.5);
        const ax1 = x2 - head * Math.cos(angle - Math.PI / 6);
        const ay1 = y2 - head * Math.sin(angle - Math.PI / 6);
        const ax2 = x2 - head * Math.cos(angle + Math.PI / 6);
        const ay2 = y2 - head * Math.sin(angle + Math.PI / 6);
        const mx = (el.x + x2) / 2;
        const my = (el.y + y2) / 2;

        return (
          <g
            key={el.id}
            className={tool === "select" ? "cursor-move" : "pointer-events-none"}
            onPointerDown={(e) => startElementDrag(e, el, "move")}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setSelectedId(el.id);
              window.setTimeout(() => labelInputRef.current?.select(), 10);
            }}
          >
            <line x1={el.x} y1={el.y} x2={x2} y2={y2} stroke="transparent" strokeWidth={16} />
            <line
              x1={el.x}
              y1={el.y}
              x2={x2}
              y2={y2}
              stroke={isSelected ? "#0B57D0" : stroke}
              strokeWidth={isSelected ? sw + 1.2 : sw}
              strokeDasharray={dash}
              strokeLinecap="round"
              pointerEvents="none"
            />
            {el.type === "arrow" && lenPx > 4 && (
              <path
                d={`M ${ax1} ${ay1} L ${x2} ${y2} L ${ax2} ${ay2}`}
                fill="none"
                stroke={isSelected ? "#0B57D0" : stroke}
                strokeWidth={isSelected ? sw + 1 : sw}
                strokeLinecap="round"
                strokeLinejoin="round"
                pointerEvents="none"
              />
            )}
            {el.label && (
              <g pointerEvents="none">
                <rect
                  x={mx - Math.max(26, el.label.length * 3.9)}
                  y={my - 20}
                  width={Math.max(52, el.label.length * 7.8)}
                  height={18}
                  rx={9}
                  fill="rgba(255,255,255,0.95)"
                  stroke="#E2E8F0"
                  strokeWidth={1}
                />
                <text
                  x={mx}
                  y={my - 7}
                  textAnchor="middle"
                  fontSize={Math.min(12.5, fs)}
                  fontWeight={600}
                  fill={isSelected ? "#0B57D0" : stroke}
                >
                  {el.label}
                </text>
              </g>
            )}
            {(isSelected || isDraft) && (
              <>
                {!el.label && lenPx > 10 && (
                  <g pointerEvents="none">
                    <rect
                      x={mx - 24}
                      y={my - 22}
                      width={48}
                      height={16}
                      rx={8}
                      fill="#0B57D0"
                    />
                    <text
                      x={mx}
                      y={my - 11}
                      textAnchor="middle"
                      fontSize={9.5}
                      fontWeight={700}
                      fill="#FFFFFF"
                      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    >
                      {lenPx}px
                    </text>
                  </g>
                )}
                <circle
                  cx={el.x}
                  cy={el.y}
                  r={6.5}
                  fill="#0B57D0"
                  stroke="#FFFFFF"
                  strokeWidth={2}
                  style={{ cursor: "pointer" }}
                  onPointerDown={(e) => startElementDrag(e, el, "endpoint-start")}
                />
                <circle
                  cx={x2}
                  cy={y2}
                  r={6.5}
                  fill="#0B57D0"
                  stroke="#FFFFFF"
                  strokeWidth={2}
                  style={{ cursor: "pointer" }}
                  onPointerDown={(e) => startElementDrag(e, el, "endpoint-end")}
                />
              </>
            )}
          </g>
        );
      }

      if (el.type === "text" && el.label) {
        return (
          <g
            key={el.id}
            className={cursorCls}
            onPointerDown={(e) => startElementDrag(e, el, "move")}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setSelectedId(el.id);
              window.setTimeout(() => labelInputRef.current?.select(), 10);
            }}
          >
            {isSelected && (
              <rect
                x={el.x - 6}
                y={el.y - fs}
                width={Math.max(44, el.label.length * (fs * 0.6) + 14)}
                height={fs * 1.45}
                rx={6}
                fill="rgba(11,87,208,0.08)"
                stroke="#0B57D0"
                strokeWidth={1.4}
                strokeDasharray="4 3"
              />
            )}
            <text
              x={el.x}
              y={el.y}
              fontSize={fs}
              fontWeight={600}
              fill={isSelected ? "#0B57D0" : stroke}
              className="select-none"
            >
              {el.label}
            </text>
          </g>
        );
      }

      if (el.type === "freehand" && el.points && el.points.length > 1) {
        const d = el.points
          .map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x} ${p.y}`)
          .join(" ");
        return (
          <g
            key={el.id}
            className={cursorCls}
            onPointerDown={(e) => startElementDrag(e, el, "move")}
          >
            <path d={d} fill="none" stroke="transparent" strokeWidth={14} />
            <path
              d={d}
              fill="none"
              stroke={isSelected ? "#0B57D0" : stroke}
              strokeWidth={isSelected ? sw + 1 : sw}
              strokeLinecap="round"
              strokeLinejoin="round"
              pointerEvents="none"
            />
          </g>
        );
      }

      return null;
    };

    const selectedLineLen =
      selectedEl && (selectedEl.type === "arrow" || selectedEl.type === "line")
        ? Math.round(
            Math.hypot(
              (selectedEl.x2 ?? selectedEl.x + 100) - selectedEl.x,
              (selectedEl.y2 ?? selectedEl.y) - selectedEl.y
            )
          )
        : 0;

    return (
      <div className="space-y-3">
        {/* Górny pasek narzędzi w stylu FloorPlanEditor (pigułki + korekta AI) */}
        <div className="p-2.5 rounded-2xl bg-ws-surface-low dark:bg-neutral-900/60 border border-ws-outline-variant/65 dark:border-neutral-800 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Pigułkowy przełącznik narzędzi */}
            <div className="inline-flex flex-wrap items-center gap-0.5 bg-ws-surface-lowest dark:bg-neutral-900 rounded-full border border-ws-outline-variant dark:border-neutral-700 p-0.5">
              <button
                type="button"
                onClick={() => setTool("select")}
                className={pillToolCls(tool === "select")}
                title="Zaznacz, przesuwaj i zmieniaj rozmiary elementów"
              >
                <MousePointer2 className="w-3.5 h-3.5 stroke-[1.75]" />
                <span>Przesuń</span>
              </button>
              <button
                type="button"
                onClick={() => setTool("rect")}
                className={pillToolCls(tool === "rect")}
                title="Przeciągnij na płótnie, aby narysować blok / prostokąt"
              >
                <Square className="w-3.5 h-3.5 stroke-[1.75]" />
                <span>Blok</span>
              </button>
              <button
                type="button"
                onClick={() => setTool("ellipse")}
                className={pillToolCls(tool === "ellipse")}
                title="Przeciągnij na płótnie, aby narysować owal / okrąg"
              >
                <Circle className="w-3.5 h-3.5 stroke-[1.75]" />
                <span>Owal</span>
              </button>
              <button
                type="button"
                onClick={() => setTool("arrow")}
                className={pillToolCls(tool === "arrow")}
                title="Przeciągnij na płótnie, aby narysować strzałkę (Shift = pion/poziom)"
              >
                <MoveUpRight className="w-3.5 h-3.5 stroke-[1.75]" />
                <span>Strzałka</span>
              </button>
              <button
                type="button"
                onClick={() => setTool("line")}
                className={pillToolCls(tool === "line")}
                title="Przeciągnij na płótnie, aby narysować linię (Shift = pion/poziom)"
              >
                <Minus className="w-3.5 h-3.5 stroke-[1.75]" />
                <span>Linia</span>
              </button>
              <button
                type="button"
                onClick={() => setTool("text")}
                className={pillToolCls(tool === "text")}
                title="Kliknij na płótnie, aby dodać napis"
              >
                <Type className="w-3.5 h-3.5 stroke-[1.75]" />
                <span>Tekst</span>
              </button>
              <button
                type="button"
                onClick={() => setTool("freehand")}
                className={pillToolCls(tool === "freehand")}
                title="Dorysuj odręcznie piórem"
              >
                <PenTool className="w-3.5 h-3.5 stroke-[1.75]" />
                <span>Rysuj</span>
              </button>
            </div>

            {/* Pigułki akcji */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button" onClick={handleQuickAddBlock} className={actionPillCls}>
                <Plus className="w-3.5 h-3.5 stroke-[1.75]" />
                <span>Dodaj blok</span>
              </button>
              <button
                type="button"
                onClick={() => setShowGrid((g) => !g)}
                className={`${actionPillCls} ${showGrid ? "border-ws-primary/50" : ""}`}
                title="Pokaż lub ukryj siatkę"
              >
                <Grid3x3 className="w-3.5 h-3.5 stroke-[1.75]" />
                {!compact && <span>Siatka</span>}
              </button>
              <button
                type="button"
                onClick={handleUndo}
                disabled={history.length === 0}
                className={actionPillCls}
                title="Cofnij (Ctrl/Cmd+Z)"
              >
                <Undo2 className="w-3.5 h-3.5 stroke-[1.75]" />
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={redoStack.length === 0}
                className={actionPillCls}
                title="Ponów (Ctrl/Cmd+Shift+Z)"
              >
                <Redo2 className="w-3.5 h-3.5 stroke-[1.75]" />
              </button>
              <button
                type="button"
                onClick={() => void handleDownloadPng()}
                className={actionPillCls}
                title="Pobierz grafikę w jakości 2× PNG"
              >
                <Download className="w-3.5 h-3.5 stroke-[1.75]" />
                <span>PNG</span>
              </button>
            </div>
          </div>

          {tool !== "select" && (
            <div className="px-3 py-1.5 rounded-xl bg-ws-primary-container/60 dark:bg-[#005BBF]/20 text-[11px] text-ws-on-primary-container dark:text-blue-200 flex items-center justify-between gap-2">
              <span>
                Tryb rysowania: <strong>{TOOL_LABELS[tool]}</strong> — kliknij i przeciągnij na
                płótnie (<code>Shift</code> = idealny pion/poziom, <code>Esc</code> = zakończ).
              </span>
              <button
                type="button"
                onClick={() => setTool("select")}
                className="text-xs font-semibold underline shrink-0 cursor-pointer"
              >
                Zakończ rysowanie
              </button>
            </div>
          )}

          {/* Szybka korekta AI tekstem — tylko gdy dozwolona (nigdy przy ręcznej edycji zapisanej grafiki) */}
          {allowAiIteration && (
            <>
              <form onSubmit={(e) => void handleAiIterate(e)} className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder="Popraw grafikę przez AI (np. wyrównaj bloki w 2 kolumnach, dodaj sekcję filtrów, zamień kolory)..."
                  className="flex-1 px-3.5 py-1.5 text-xs rounded-full border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-lowest dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 placeholder:text-ws-outline outline-none focus:border-ws-primary"
                />
                <button
                  type="submit"
                  disabled={isRefiningAi || !aiPrompt.trim()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-ws-primary hover:bg-[#004A9F] text-white text-xs font-medium cursor-pointer disabled:opacity-45 shrink-0 transition-colors"
                >
                  {isRefiningAi ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin stroke-[1.75]" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 stroke-[1.75]" />
                  )}
                  <span>{isRefiningAi ? "Poprawiam..." : "Popraw AI"}</span>
                </button>
              </form>

              {aiError && <div className="text-xs text-rose-600 dark:text-rose-400 px-1">{aiError}</div>}
            </>
          )}
        </div>

        {/* Główna dwukolumnowa strefa robocza: Kanwa SVG + Panel właściwości (290px jak FloorPlanEditor) */}
        <div
          className={`grid grid-cols-1 ${
            compact ? "lg:grid-cols-[minmax(0,1fr)_250px]" : "lg:grid-cols-[minmax(0,1fr)_280px]"
          } gap-4 items-start`}
        >
          {/* Lewa kolumna: Interaktywna kanwa SVG */}
          <div className="rounded-2xl border border-ws-outline-variant/80 dark:border-neutral-700 bg-white overflow-hidden p-2 select-none shadow-xs">
            <svg
              ref={svgRef}
              viewBox={`0 0 ${width} ${height}`}
              style={{
                touchAction: "none",
                cursor: tool === "select" ? "default" : "crosshair",
              }}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={handleCanvasPointerUp}
              onPointerCancel={handleCanvasPointerUp}
              className="w-full h-auto max-h-[500px] block"
            >
              {/* Opcjonalny statyczny podkład PNG dla starszych zapisanych szkiców (czysta edycja ręczna bez AI) */}
              {safeBgUrl && (
                <image
                  href={safeBgUrl}
                  x={0}
                  y={0}
                  width={width}
                  height={height}
                  preserveAspectRatio="xMidYMid meet"
                  pointerEvents="none"
                />
              )}

              {/* Architektoniczna siatka 40px (#EEF2F6 jak w FloorPlanEditor) */}
              {showGrid && (
                <g pointerEvents="none">
                  {Array.from({ length: Math.floor(width / 40) }).map((_, i) => {
                    const x = (i + 1) * 40;
                    return (
                      <line
                        key={`gx_${x}`}
                        x1={x}
                        y1={0}
                        x2={x}
                        y2={height}
                        stroke="#EEF2F6"
                        strokeWidth={1}
                      />
                    );
                  })}
                  {Array.from({ length: Math.floor(height / 40) }).map((_, i) => {
                    const y = (i + 1) * 40;
                    return (
                      <line
                        key={`gy_${y}`}
                        x1={0}
                        y1={y}
                        x2={width}
                        y2={y}
                        stroke="#EEF2F6"
                        strokeWidth={1}
                      />
                    );
                  })}
                </g>
              )}

              {scene.elements.map((el) => renderElementSvg(el))}
              {draftElement && renderElementSvg(draftElement, true)}
            </svg>
          </div>

          {/* Prawa kolumna: Panel właściwości (Inspektor jak w FloorPlanEditor) */}
          <div className="rounded-2xl border border-ws-outline-variant/75 dark:border-neutral-800 bg-ws-surface-low dark:bg-neutral-900/50 p-4 space-y-3">
            {selectedEl ? (
              <>
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-ws-outline-variant/60 dark:border-neutral-800">
                  <span className="text-xs font-semibold text-ws-on-surface dark:text-neutral-100 truncate">
                    {ELEMENT_TYPE_LABELS[selectedEl.type]}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={duplicateSelected}
                      className="p-1 rounded-full text-ws-on-surface-variant hover:text-ws-on-surface hover:bg-ws-surface-container dark:hover:bg-neutral-800 cursor-pointer transition-colors"
                      title="Duplikuj element"
                    >
                      <Copy className="w-3.5 h-3.5 stroke-[1.75]" />
                    </button>
                    <button
                      type="button"
                      onClick={deleteSelected}
                      className="p-1 rounded-full text-ws-on-surface-variant hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer transition-colors"
                      title="Usuń element (Del)"
                    >
                      <Trash2 className="w-3.5 h-3.5 stroke-[1.75]" />
                    </button>
                  </div>
                </div>

                {/* Badge wymiarów / długości */}
                {(selectedEl.type === "rect" || selectedEl.type === "ellipse") && (
                  <div className="text-[11px] font-wsmono text-ws-primary dark:text-blue-300 bg-ws-primary-container/45 dark:bg-[#005BBF]/20 px-2.5 py-1.5 rounded-xl flex items-center justify-between">
                    <span>Wymiary:</span>
                    <strong>
                      {Math.round(selectedEl.w ?? 160)} × {Math.round(selectedEl.h ?? 80)} px
                    </strong>
                  </div>
                )}

                {(selectedEl.type === "arrow" || selectedEl.type === "line") && (
                  <div className="text-[11px] font-wsmono text-ws-primary dark:text-blue-300 bg-ws-primary-container/45 dark:bg-[#005BBF]/20 px-2.5 py-1.5 rounded-xl flex items-center justify-between">
                    <span>Długość odcinka:</span>
                    <strong>{selectedLineLen} px</strong>
                  </div>
                )}

                {/* Etykieta / tekst */}
                {selectedEl.type !== "freehand" && (
                  <div>
                    <label className="block text-[11px] font-medium text-ws-on-surface-variant mb-1">
                      Tekst / etykieta
                    </label>
                    <input
                      ref={labelInputRef}
                      type="text"
                      value={selectedEl.label || ""}
                      onChange={(e) => updateElement(selectedEl.id, { label: e.target.value })}
                      placeholder="Wpisz opis elementu..."
                      className="w-full px-3 py-1.5 text-xs rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-lowest dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 outline-none focus:border-ws-primary"
                    />
                  </div>
                )}

                {/* Przełącznik kształtu / typu linii */}
                {(selectedEl.type === "rect" || selectedEl.type === "ellipse") && (
                  <div>
                    <label className="block text-[11px] font-medium text-ws-on-surface-variant mb-1">
                      Kształt
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(["rect", "ellipse"] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => updateElement(selectedEl.id, { type: t }, true)}
                          className={`px-2.5 py-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                            selectedEl.type === t
                              ? "bg-ws-primary text-white border-ws-primary"
                              : "bg-ws-surface-lowest dark:bg-neutral-900 border-ws-outline-variant dark:border-neutral-700 text-ws-on-surface dark:text-neutral-200 hover:border-ws-primary"
                          }`}
                        >
                          {t === "rect" ? "Prostokąt" : "Owal"}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {(selectedEl.type === "arrow" || selectedEl.type === "line") && (
                  <div>
                    <label className="block text-[11px] font-medium text-ws-on-surface-variant mb-1">
                      Typ połączenia
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(["arrow", "line"] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => updateElement(selectedEl.id, { type: t }, true)}
                          className={`px-2.5 py-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                            selectedEl.type === t
                              ? "bg-ws-primary text-white border-ws-primary"
                              : "bg-ws-surface-lowest dark:bg-neutral-900 border-ws-outline-variant dark:border-neutral-700 text-ws-on-surface dark:text-neutral-200 hover:border-ws-primary"
                          }`}
                        >
                          {t === "arrow" ? "Strzałka" : "Linia prosta"}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Narożniki (tylko dla prostokąta — domyślnie ostre 90° jak w rysunku budowlanym) */}
                {selectedEl.type === "rect" && (
                  <div>
                    <label className="block text-[11px] font-medium text-ws-on-surface-variant mb-1">
                      Narożniki
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateElement(selectedEl.id, { rounded: false }, true)}
                        className={`px-2.5 py-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                          !selectedEl.rounded
                            ? "bg-ws-primary text-white border-ws-primary"
                            : "bg-ws-surface-lowest dark:bg-neutral-900 border-ws-outline-variant dark:border-neutral-700 text-ws-on-surface dark:text-neutral-200 hover:border-ws-primary"
                        }`}
                      >
                        Ostre 90°
                      </button>
                      <button
                        type="button"
                        onClick={() => updateElement(selectedEl.id, { rounded: true }, true)}
                        className={`px-2.5 py-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                          selectedEl.rounded
                            ? "bg-ws-primary text-white border-ws-primary"
                            : "bg-ws-surface-lowest dark:bg-neutral-900 border-ws-outline-variant dark:border-neutral-700 text-ws-on-surface dark:text-neutral-200 hover:border-ws-primary"
                        }`}
                      >
                        Zaokrąglone
                      </button>
                    </div>
                  </div>
                )}

                {/* Wymiary liczbowe */}
                {(selectedEl.type === "rect" || selectedEl.type === "ellipse") && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-ws-on-surface-variant mb-1">
                        Szerokość (px)
                      </label>
                      <input
                        type="number"
                        step="10"
                        min="44"
                        max={width - 20}
                        value={Math.round(selectedEl.w ?? 160)}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10);
                          if (!Number.isNaN(v) && v >= 44 && v <= width - 20) {
                            updateElement(selectedEl.id, { w: v }, true);
                          }
                        }}
                        className="w-full px-2.5 py-1.5 text-xs font-wsmono rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-lowest dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 outline-none focus:border-ws-primary"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-ws-on-surface-variant mb-1">
                        Wysokość (px)
                      </label>
                      <input
                        type="number"
                        step="10"
                        min="28"
                        max={height - 20}
                        value={Math.round(selectedEl.h ?? 80)}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10);
                          if (!Number.isNaN(v) && v >= 28 && v <= height - 20) {
                            updateElement(selectedEl.id, { h: v }, true);
                          }
                        }}
                        className="w-full px-2.5 py-1.5 text-xs font-wsmono rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-lowest dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 outline-none focus:border-ws-primary"
                      />
                    </div>
                  </div>
                )}

                {/* Rozmiar czcionki & styl linii */}
                <div className="grid grid-cols-2 gap-2">
                  {selectedEl.type !== "freehand" && (
                    <div>
                      <label className="block text-[11px] font-medium text-ws-on-surface-variant mb-1">
                        Czcionka (px)
                      </label>
                      <input
                        type="number"
                        min="10"
                        max="28"
                        value={Math.round(selectedEl.fontSize ?? 14)}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10);
                          if (!Number.isNaN(v) && v >= 10 && v <= 28) {
                            updateElement(selectedEl.id, { fontSize: v }, true);
                          }
                        }}
                        className="w-full px-2.5 py-1.5 text-xs font-wsmono rounded-xl border border-ws-outline-variant dark:border-neutral-700 bg-ws-surface-lowest dark:bg-neutral-900 text-ws-on-surface dark:text-neutral-100 outline-none focus:border-ws-primary"
                      />
                    </div>
                  )}
                  {selectedEl.type !== "text" && (
                    <div>
                      <label className="block text-[11px] font-medium text-ws-on-surface-variant mb-1">
                        Styl linii
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          updateElement(selectedEl.id, { dashed: !selectedEl.dashed }, true)
                        }
                        className={`w-full px-2.5 py-1.5 text-xs font-medium rounded-xl border transition-colors cursor-pointer ${
                          selectedEl.dashed
                            ? "bg-ws-primary text-white border-ws-primary"
                            : "bg-ws-surface-lowest dark:bg-neutral-900 border-ws-outline-variant dark:border-neutral-700 text-ws-on-surface dark:text-neutral-200 hover:border-ws-primary"
                        }`}
                      >
                        {selectedEl.dashed ? "Przerywana" : "Ciągła"}
                      </button>
                    </div>
                  )}
                </div>

                {/* Kolor obramowania / tekstu */}
                <div>
                  <label className="block text-[11px] font-medium text-ws-on-surface-variant mb-1.5">
                    Kolor obramowania / tekstu
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    {STROKE_SWATCHES.map((s) => (
                      <button
                        key={s.value}
                        type="button"
                        onClick={() => {
                          setActiveColor(s.value);
                          updateElement(selectedEl.id, { stroke: s.value }, true);
                        }}
                        style={{ backgroundColor: s.value }}
                        className={`w-5 h-5 rounded-full cursor-pointer transition-transform ${
                          (selectedEl.stroke || "#191C23") === s.value
                            ? "ring-2 ring-offset-2 ring-ws-primary scale-110"
                            : "opacity-80 hover:opacity-100"
                        }`}
                        title={s.label}
                      />
                    ))}
                  </div>
                </div>

                {/* Kolor wypełnienia */}
                {(selectedEl.type === "rect" || selectedEl.type === "ellipse") && (
                  <div>
                    <label className="block text-[11px] font-medium text-ws-on-surface-variant mb-1.5">
                      Wypełnienie tła
                    </label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {FILL_SWATCHES.map((f) => (
                        <button
                          key={f.value}
                          type="button"
                          onClick={() => updateElement(selectedEl.id, { fill: f.value }, true)}
                          style={{
                            backgroundColor: f.value === "transparent" ? "#FFFFFF" : f.value,
                          }}
                          className={`w-5 h-5 rounded-md border border-slate-300 cursor-pointer transition-transform ${
                            selectedEl.fill === f.value
                              ? "ring-2 ring-offset-1 ring-ws-primary scale-110"
                              : "hover:scale-105"
                          }`}
                          title={f.label}
                        />
                      ))}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={deleteSelected}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-full bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-medium hover:bg-rose-100 dark:hover:bg-rose-950/60 cursor-pointer transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5 stroke-[1.75]" />
                  <span>Usuń ten element</span>
                </button>
              </>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-ws-outline-variant/60 dark:border-neutral-800">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ws-on-surface dark:text-neutral-100">
                    <Layers className="w-3.5 h-3.5 text-ws-on-surface-variant stroke-[1.75]" />
                    <span>Elementy grafiki ({scene.elements.length})</span>
                  </span>
                </div>

                {scene.summary && (
                  <p className="text-[11px] text-ws-on-surface-variant dark:text-neutral-400 leading-relaxed">
                    {scene.summary}
                  </p>
                )}

                {/* Klikalna lista warstw */}
                <div className="space-y-1 max-h-56 overflow-y-auto pr-0.5">
                  {scene.elements.map((el, idx) => (
                    <button
                      key={el.id}
                      type="button"
                      onClick={() => {
                        setTool("select");
                        setSelectedId(el.id);
                      }}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant/65 dark:border-neutral-800 hover:border-ws-primary text-left text-xs text-ws-on-surface dark:text-neutral-200 transition-colors cursor-pointer"
                    >
                      <span className="truncate font-medium">
                        {el.label?.trim() || `${ELEMENT_TYPE_LABELS[el.type]} #${idx + 1}`}
                      </span>
                      <span className="text-[10px] text-ws-on-surface-variant shrink-0">
                        {ELEMENT_TYPE_LABELS[el.type].split(" ")[0]}
                      </span>
                    </button>
                  ))}
                </div>

                <p className="text-[11px] text-ws-on-surface-variant leading-relaxed pt-1 border-t border-ws-outline-variant/50 dark:border-neutral-800">
                  Kliknij dowolny element na płótnie lub z listy powyżej, aby zmienić jego napis,
                  wymiary, kolor lub przesunąć.
                </p>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }
);

EditableAiDiagram.displayName = "EditableAiDiagram";
