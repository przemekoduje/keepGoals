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

const STROKE_SWATCHES = [
  { value: "#191C23", label: "Grafit" },
  { value: "#005BBF", label: "Granat" },
  { value: "#DC2626", label: "Czerwień" },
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
  { value: "transparent", label: "Brak tła" },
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

function renderSceneToCanvas(
  scene: EditableDiagramScene,
  showGrid: boolean
): HTMLCanvasElement {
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

  if (showGrid) {
    ctx.fillStyle = "#D5DCE6";
    for (let gx = 20; gx < width; gx += 20) {
      for (let gy = 20; gy < height; gy += 20) {
        ctx.beginPath();
        ctx.arc(gx, gy, 0.85, 0, Math.PI * 2);
        ctx.fill();
      }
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
      drawRoundedRectPath(ctx, el.x, el.y, w, h, 12);
      if (fill && fill !== "transparent") {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      ctx.stroke();

      if (el.label) {
        ctx.setLineDash([]);
        ctx.fillStyle = "#191C23";
        ctx.font = `500 ${fs}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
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
        ctx.fillStyle = "#191C23";
        ctx.font = `500 ${fs}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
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
        const my = (el.y + y2) / 2 - 10;
        ctx.font = `500 ${Math.min(13, fs)}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
        const tw = ctx.measureText(el.label).width;
        ctx.fillStyle = "rgba(255,255,255,0.92)";
        ctx.fillRect(mx - tw / 2 - 5, my - 9, tw + 10, 18);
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

export const EditableAiDiagram = forwardRef<EditableAiDiagramHandle, EditableAiDiagramProps>(
  ({ noteId, initialScene, onSceneChange, compact = false }, ref) => {
    const [scene, setScene] = useState<EditableDiagramScene>(initialScene);
    const [history, setHistory] = useState<EditableDiagramScene[]>([]);
    const [redoStack, setRedoStack] = useState<EditableDiagramScene[]>([]);
    const [tool, setTool] = useState<EditorTool>("select");
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [showGrid, setShowGrid] = useState(true);
    const [activeColor, setActiveColor] = useState("#191C23");
    const [draftElement, setDraftElement] = useState<EditableDiagramElement | null>(null);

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
        x: Math.min((scene.width || 800) - 40, orig.x + 22),
        y: Math.min((scene.height || 440) - 30, orig.y + 22),
        ...(orig.x2 !== undefined ? { x2: Math.min((scene.width || 800) - 20, orig.x2 + 22) } : {}),
        ...(orig.y2 !== undefined ? { y2: Math.min((scene.height || 440) - 20, orig.y2 + 22) } : {}),
        ...(orig.points ? { points: orig.points.map((p) => ({ x: p.x + 20, y: p.y + 20 })) } : {}),
      };
      commitScene({ ...scene, elements: [...scene.elements, cloned] });
      setSelectedId(copyId);
    }, [selectedId, scene, commitScene]);

    // Delete key shortcut when element is selected
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        if (!selectedId) return;
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable)
        ) {
          return;
        }
        if (e.key === "Delete" || e.key === "Backspace") {
          e.preventDefault();
          deleteSelected();
        }
      };
      window.addEventListener("keydown", onKeyDown);
      return () => window.removeEventListener("keydown", onKeyDown);
    }, [selectedId, deleteSelected]);

    useImperativeHandle(
      ref,
      () => ({
        getScene: () => scene,
        exportPngBlob: async () => {
          const canvas = renderSceneToCanvas(scene, showGrid);
          return new Promise<Blob | null>((resolve) => {
            canvas.toBlob((blob) => resolve(blob), "image/png");
          });
        },
      }),
      [scene, showGrid]
    );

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
          updated = { ...el, x2: pt.x, y2: pt.y };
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
        updateElement(drag.id, {
          x: Math.max(4, Math.min(maxW - 4, pt.x)),
          y: Math.max(4, Math.min(maxH - 4, pt.y)),
        });
      } else if (drag.kind === "endpoint-end") {
        updateElement(drag.id, {
          x2: Math.max(4, Math.min(maxW - 4, pt.x)),
          y2: Math.max(4, Math.min(maxH - 4, pt.y)),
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
        if (
          finalEl.type === "freehand" &&
          (!finalEl.points || finalEl.points.length < 2)
        ) {
          return;
        }
        const normalized: EditableDiagramElement =
          (finalEl.type === "rect" || finalEl.type === "ellipse") &&
          ((finalEl.w ?? 0) < 30 || (finalEl.h ?? 0) < 24)
            ? { ...finalEl, w: 150, h: 72 }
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

    const handleUndo = () => {
      if (history.length === 0) return;
      const prev = history[history.length - 1];
      setHistory((h) => h.slice(0, -1));
      setRedoStack((r) => [...r, scene]);
      setScene(prev);
      setSelectedId(null);
    };

    const handleRedo = () => {
      if (redoStack.length === 0) return;
      const next = redoStack[redoStack.length - 1];
      setRedoStack((r) => r.slice(0, -1));
      setHistory((h) => [...h, scene]);
      setScene(next);
      setSelectedId(null);
    };

    const handleAiIterate = async () => {
      const trimmed = aiPrompt.trim();
      if (!trimmed || isRefiningAi) return;
      setIsRefiningAi(true);
      setAiError(null);
      try {
        const updated = await refineSketchWithAi(noteId, null, trimmed, scene);
        commitScene(updated);
        setSelectedId(null);
        setAiPrompt("");
      } catch (err) {
        setAiError(err instanceof Error ? err.message : "Nie udało się zastosować poprawki AI.");
      } finally {
        setIsRefiningAi(false);
      }
    };

    const selectedEl = scene.elements.find((e) => e.id === selectedId) || null;

    const toolBtn = (active: boolean) =>
      `inline-flex items-center justify-center w-8 h-8 rounded-lg transition-colors cursor-pointer ${
        active
          ? "bg-ws-primary-container text-ws-primary dark:bg-[#005BBF]/30 dark:text-blue-200"
          : "text-ws-on-surface-variant dark:text-neutral-300 hover:bg-ws-surface-container dark:hover:bg-neutral-800 hover:text-ws-on-surface"
      }`;

    const renderElementSvg = (el: EditableDiagramElement, isDraft = false) => {
      const isSelected = !isDraft && selectedId === el.id;
      const stroke = el.stroke || "#191C23";
      const fill = el.fill || "transparent";
      const sw = el.strokeWidth || 2;
      const fs = el.fontSize || 14;
      const dash = el.dashed ? "6 5" : undefined;
      const cursorCls = tool === "select" ? "cursor-move" : "pointer-events-none";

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
              window.setTimeout(() => labelInputRef.current?.focus(), 10);
            }}
          >
            <rect
              x={el.x}
              y={el.y}
              width={w}
              height={h}
              rx={12}
              fill={fill === "transparent" ? "none" : fill}
              stroke={stroke}
              strokeWidth={sw}
              strokeDasharray={dash}
            />
            {el.label && (
              <foreignObject x={el.x + 8} y={el.y + 4} width={Math.max(20, w - 16)} height={Math.max(18, h - 8)}>
                <div
                  style={{ fontSize: `${fs}px`, lineHeight: 1.3 }}
                  className="w-full h-full flex items-center justify-center text-center font-medium text-[#191C23] select-none break-words overflow-hidden"
                >
                  {el.label}
                </div>
              </foreignObject>
            )}
            {isSelected && (
              <>
                <rect
                  x={el.x - 3}
                  y={el.y - 3}
                  width={w + 6}
                  height={h + 6}
                  rx={14}
                  fill="none"
                  stroke="#005BBF"
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                  className="pointer-events-none"
                />
                <circle
                  cx={el.x + w}
                  cy={el.y + h}
                  r={6}
                  fill="#FFFFFF"
                  stroke="#005BBF"
                  strokeWidth={2}
                  className="cursor-nwse-resize"
                  onPointerDown={(e) => startElementDrag(e, el, "resize-se")}
                />
              </>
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
              window.setTimeout(() => labelInputRef.current?.focus(), 10);
            }}
          >
            <ellipse
              cx={el.x + w / 2}
              cy={el.y + h / 2}
              rx={Math.max(8, w / 2)}
              ry={Math.max(8, h / 2)}
              fill={fill === "transparent" ? "none" : fill}
              stroke={stroke}
              strokeWidth={sw}
              strokeDasharray={dash}
            />
            {el.label && (
              <foreignObject x={el.x + 12} y={el.y + 6} width={Math.max(20, w - 24)} height={Math.max(18, h - 12)}>
                <div
                  style={{ fontSize: `${fs}px`, lineHeight: 1.25 }}
                  className="w-full h-full flex items-center justify-center text-center font-medium text-[#191C23] select-none break-words overflow-hidden"
                >
                  {el.label}
                </div>
              </foreignObject>
            )}
            {isSelected && (
              <>
                <rect
                  x={el.x - 3}
                  y={el.y - 3}
                  width={w + 6}
                  height={h + 6}
                  rx={6}
                  fill="none"
                  stroke="#005BBF"
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                  className="pointer-events-none"
                />
                <circle
                  cx={el.x + w}
                  cy={el.y + h}
                  r={6}
                  fill="#FFFFFF"
                  stroke="#005BBF"
                  strokeWidth={2}
                  className="cursor-nwse-resize"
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
        const angle = Math.atan2(dy, dx);
        const head = Math.max(10, sw * 4.5);
        const ax1 = x2 - head * Math.cos(angle - Math.PI / 6);
        const ay1 = y2 - head * Math.sin(angle - Math.PI / 6);
        const ax2 = x2 - head * Math.cos(angle + Math.PI / 6);
        const ay2 = y2 - head * Math.sin(angle + Math.PI / 6);
        const mx = (el.x + x2) / 2;
        const my = (el.y + y2) / 2 - 10;

        return (
          <g
            key={el.id}
            className={cursorCls}
            onPointerDown={(e) => startElementDrag(e, el, "move")}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setSelectedId(el.id);
              window.setTimeout(() => labelInputRef.current?.focus(), 10);
            }}
          >
            {/* Invisible thicker hit area for effortless clicking */}
            <line x1={el.x} y1={el.y} x2={x2} y2={y2} stroke="transparent" strokeWidth={14} />
            <line
              x1={el.x}
              y1={el.y}
              x2={x2}
              y2={y2}
              stroke={isSelected ? "#005BBF" : stroke}
              strokeWidth={sw}
              strokeDasharray={dash}
              strokeLinecap="round"
            />
            {el.type === "arrow" && Math.hypot(dx, dy) > 4 && (
              <path
                d={`M ${ax1} ${ay1} L ${x2} ${y2} L ${ax2} ${ay2}`}
                fill="none"
                stroke={isSelected ? "#005BBF" : stroke}
                strokeWidth={sw}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {el.label && (
              <g>
                <rect
                  x={mx - Math.max(24, el.label.length * 3.8)}
                  y={my - 9}
                  width={Math.max(48, el.label.length * 7.6)}
                  height={18}
                  rx={4}
                  fill="rgba(255,255,255,0.92)"
                />
                <text
                  x={mx}
                  y={my + 4}
                  textAnchor="middle"
                  fontSize={Math.min(13, fs)}
                  fontWeight={500}
                  fill={stroke}
                  className="select-none"
                >
                  {el.label}
                </text>
              </g>
            )}
            {isSelected && (
              <>
                <circle
                  cx={el.x}
                  cy={el.y}
                  r={6}
                  fill="#FFFFFF"
                  stroke="#005BBF"
                  strokeWidth={2}
                  className="cursor-grab"
                  onPointerDown={(e) => startElementDrag(e, el, "endpoint-start")}
                />
                <circle
                  cx={x2}
                  cy={y2}
                  r={6}
                  fill="#FFFFFF"
                  stroke="#005BBF"
                  strokeWidth={2}
                  className="cursor-grab"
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
              window.setTimeout(() => labelInputRef.current?.focus(), 10);
            }}
          >
            {isSelected && (
              <rect
                x={el.x - 5}
                y={el.y - fs}
                width={Math.max(40, el.label.length * (fs * 0.6) + 12)}
                height={fs * 1.45}
                rx={5}
                fill="rgba(0,91,191,0.08)"
                stroke="#005BBF"
                strokeWidth={1.2}
                strokeDasharray="4 3"
              />
            )}
            <text
              x={el.x}
              y={el.y}
              fontSize={fs}
              fontWeight={600}
              fill={stroke}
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
            <path d={d} fill="none" stroke="transparent" strokeWidth={12} />
            <path
              d={d}
              fill="none"
              stroke={isSelected ? "#005BBF" : stroke}
              strokeWidth={sw}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        );
      }

      return null;
    };

    return (
      <div className="space-y-3">
        {/* AI summary line */}
        {scene.summary && (
          <div className="flex items-center justify-between gap-2 text-xs text-ws-on-surface-variant dark:text-neutral-400">
            <span>
              <strong className="text-ws-on-surface dark:text-neutral-200">{scene.title}:</strong>{" "}
              {scene.summary}
            </span>
            <span className="shrink-0 text-[11px] opacity-80">
              Kliknij element, aby przesunąć, zmienić rozmiar lub edytować tekst
            </span>
          </div>
        )}

        <div className="rounded-2xl border border-ws-outline-variant/85 dark:border-neutral-800 bg-white dark:bg-[#191B20] overflow-hidden">
          {/* Top Vector Toolbar */}
          <div
            className={`flex flex-wrap items-center justify-between gap-2 bg-ws-surface-low/90 dark:bg-neutral-900/80 border-b border-ws-outline-variant/70 dark:border-neutral-800 ${
              compact ? "px-2.5 py-1.5" : "px-3 py-2"
            }`}
          >
            <div className="flex flex-wrap items-center gap-0.5">
              <button
                type="button"
                onClick={() => setTool("select")}
                className={toolBtn(tool === "select")}
                title="Zaznacz, przesuwaj i edytuj elementy"
              >
                <MousePointer2 className="w-4 h-4 stroke-[1.75]" />
              </button>

              <div className="w-px h-4 bg-ws-outline-variant/70 dark:bg-neutral-700 mx-1" />

              <button
                type="button"
                onClick={() => setTool("rect")}
                className={toolBtn(tool === "rect")}
                title="Dodaj blok / prostokąt"
              >
                <Square className="w-4 h-4 stroke-[1.75]" />
              </button>
              <button
                type="button"
                onClick={() => setTool("ellipse")}
                className={toolBtn(tool === "ellipse")}
                title="Dodaj owal / okrąg"
              >
                <Circle className="w-4 h-4 stroke-[1.75]" />
              </button>
              <button
                type="button"
                onClick={() => setTool("arrow")}
                className={toolBtn(tool === "arrow")}
                title="Dodaj strzałkę"
              >
                <MoveUpRight className="w-4 h-4 stroke-[1.75]" />
              </button>
              <button
                type="button"
                onClick={() => setTool("line")}
                className={toolBtn(tool === "line")}
                title="Dodaj linię"
              >
                <Minus className="w-4 h-4 stroke-[1.75]" />
              </button>
              <button
                type="button"
                onClick={() => setTool("text")}
                className={toolBtn(tool === "text")}
                title="Dodaj napis"
              >
                <Type className="w-4 h-4 stroke-[1.75]" />
              </button>
              <button
                type="button"
                onClick={() => setTool("freehand")}
                className={toolBtn(tool === "freehand")}
                title="Dorysuj odręcznie piórem"
              >
                <PenTool className="w-4 h-4 stroke-[1.75]" />
              </button>

              <div className="w-px h-4 bg-ws-outline-variant/70 dark:bg-neutral-700 mx-1.5" />

              <div className="flex items-center gap-1.5 px-0.5">
                {STROKE_SWATCHES.map((s) => (
                  <button
                    key={s.value}
                    type="button"
                    onClick={() => {
                      setActiveColor(s.value);
                      if (selectedId) {
                        updateElement(selectedId, { stroke: s.value }, true);
                      }
                    }}
                    style={{ backgroundColor: s.value }}
                    className={`w-4 h-4 rounded-full cursor-pointer transition-transform ${
                      (selectedEl?.stroke || activeColor) === s.value
                        ? "ring-2 ring-offset-2 ring-ws-primary scale-110"
                        : "opacity-80 hover:opacity-100"
                    }`}
                    title={`Kolor linii/tekstu: ${s.label}`}
                  />
                ))}
              </div>
            </div>

            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => setShowGrid((g) => !g)}
                className={toolBtn(showGrid)}
                title="Siatka kropkowa"
              >
                <Grid3x3 className="w-4 h-4 stroke-[1.75]" />
              </button>
              <button
                type="button"
                onClick={handleUndo}
                disabled={history.length === 0}
                className={`${toolBtn(false)} disabled:opacity-35 disabled:cursor-not-allowed`}
                title="Cofnij"
              >
                <Undo2 className="w-4 h-4 stroke-[1.75]" />
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={redoStack.length === 0}
                className={`${toolBtn(false)} disabled:opacity-35 disabled:cursor-not-allowed`}
                title="Ponów"
              >
                <Redo2 className="w-4 h-4 stroke-[1.75]" />
              </button>
            </div>
          </div>

          {/* Live Selected Element Property Strip */}
          {selectedEl && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-ws-primary-container/25 dark:bg-[#005BBF]/15 border-b border-ws-outline-variant/60 dark:border-neutral-800">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[200px]">
                {selectedEl.type !== "freehand" && (
                  <input
                    ref={labelInputRef}
                    type="text"
                    value={selectedEl.label || ""}
                    onChange={(e) => updateElement(selectedEl.id, { label: e.target.value })}
                    placeholder="Wpisz etykietę elementu..."
                    className="h-7 px-2.5 flex-1 min-w-[160px] max-w-xs rounded-lg bg-white dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 text-xs text-ws-on-surface dark:text-neutral-100 outline-none focus:border-ws-primary"
                  />
                )}

                {(selectedEl.type === "rect" || selectedEl.type === "ellipse") && (
                  <div className="flex items-center gap-1">
                    <span className="text-[11px] text-ws-on-surface-variant dark:text-neutral-400 mr-0.5">
                      Tło:
                    </span>
                    {FILL_SWATCHES.map((f) => (
                      <button
                        key={f.value}
                        type="button"
                        onClick={() => updateElement(selectedEl.id, { fill: f.value }, true)}
                        style={{
                          backgroundColor: f.value === "transparent" ? "#FFFFFF" : f.value,
                        }}
                        className={`w-4 h-4 rounded border border-slate-300 cursor-pointer ${
                          selectedEl.fill === f.value ? "ring-2 ring-ws-primary" : ""
                        }`}
                        title={`Wypełnienie: ${f.label}`}
                      />
                    ))}
                  </div>
                )}

                {selectedEl.type !== "text" && selectedEl.type !== "freehand" && (
                  <button
                    type="button"
                    onClick={() =>
                      updateElement(selectedEl.id, { dashed: !selectedEl.dashed }, true)
                    }
                    className={`h-7 px-2 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                      selectedEl.dashed
                        ? "bg-ws-primary text-white border-ws-primary"
                        : "bg-white dark:bg-neutral-900 text-ws-on-surface-variant border-ws-outline-variant dark:border-neutral-700"
                    }`}
                  >
                    Przerywana
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={duplicateSelected}
                  className={toolBtn(false)}
                  title="Duplikuj element"
                >
                  <Copy className="w-3.5 h-3.5 stroke-[1.75]" />
                </button>
                <button
                  type="button"
                  onClick={deleteSelected}
                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                  title="Usuń element (Delete)"
                >
                  <Trash2 className="w-3.5 h-3.5 stroke-[1.75]" />
                </button>
              </div>
            </div>
          )}

          {/* Interactive SVG Surface */}
          <div className="w-full bg-white relative select-none">
            <svg
              ref={svgRef}
              viewBox={`0 0 ${scene.width || 800} ${scene.height || 440}`}
              style={{ touchAction: "none" }}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={handleCanvasPointerUp}
              onPointerCancel={handleCanvasPointerUp}
              className={`w-full h-auto block ${
                tool === "select" ? "cursor-default" : "cursor-crosshair"
              }`}
            >
              {showGrid && (
                <defs>
                  <pattern
                    id="kg-ai-dot-grid"
                    width="20"
                    height="20"
                    patternUnits="userSpaceOnUse"
                  >
                    <circle cx="10" cy="10" r="0.9" fill="#CBD5E1" />
                  </pattern>
                </defs>
              )}
              <rect
                x="0"
                y="0"
                width={scene.width || 800}
                height={scene.height || 440}
                fill={showGrid ? "url(#kg-ai-dot-grid)" : "#FFFFFF"}
              />

              {scene.elements.map((el) => renderElementSvg(el))}
              {draftElement && renderElementSvg(draftElement, true)}
            </svg>
          </div>
        </div>

        {/* Live Iterative AI Refinement Bar */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <input
            type="text"
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleAiIterate();
              }
            }}
            placeholder="Poproś AI o korektę na żywo (np. wyrównaj w 2 kolumnach, dodaj blok 'Balkon', połącz strzałką)..."
            className="flex-1 h-9 px-3.5 rounded-xl bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant/80 dark:border-neutral-800 text-xs text-ws-on-surface dark:text-neutral-100 outline-none focus:border-ws-primary"
          />
          <button
            type="button"
            disabled={!aiPrompt.trim() || isRefiningAi}
            onClick={handleAiIterate}
            className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-xl bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 text-xs font-medium text-ws-on-surface dark:text-neutral-100 hover:bg-ws-surface-container dark:hover:bg-neutral-800 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
          >
            {isRefiningAi ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin stroke-[1.75]" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 stroke-[1.75]" />
            )}
            <span>{isRefiningAi ? "Poprawiam..." : "Popraw przez AI"}</span>
          </button>
        </div>

        {aiError && (
          <div className="text-xs text-rose-600 dark:text-rose-400">{aiError}</div>
        )}
      </div>
    );
  }
);

EditableAiDiagram.displayName = "EditableAiDiagram";
