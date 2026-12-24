import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  PenTool,
  Highlighter,
  Minus,
  MoveUpRight,
  Square,
  Eraser,
  Undo2,
  Redo2,
  Trash2,
  Grid3x3,
  X,
  Check,
  Sparkles,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import {
  appendNoteSketch,
  refineSketchWithAi,
  type EditableDiagramScene,
  type Note,
} from "../services/api";
import { EditableAiDiagram, type EditableAiDiagramHandle } from "./EditableAiDiagram";

export type SketchTool = "pen" | "highlighter" | "line" | "arrow" | "rect" | "eraser";

interface Point {
  x: number;
  y: number;
}

interface Stroke {
  tool: SketchTool;
  color: string;
  size: number;
  points: Point[];
}

export interface SketchPadHandle {
  isEmpty: () => boolean;
  exportPngBlob: () => Promise<Blob | null>;
  clear: () => void;
}

interface SketchPadProps {
  height?: number;
  onHasDrawingChange?: (hasDrawing: boolean) => void;
  compact?: boolean;
}

const INK_COLORS = [
  { id: "graphite", value: "#191C23", label: "Grafit" },
  { id: "blue", value: "#005BBF", label: "Granat techniczny" },
  { id: "red", value: "#DC2626", label: "Czerwień uwagowa" },
  { id: "green", value: "#15803D", label: "Zieleń" },
  { id: "amber", value: "#D97706", label: "Bursztyn" },
];

const STROKE_SIZES = [
  { value: 2, label: "Cienka" },
  { value: 4, label: "Średnia" },
  { value: 8, label: "Gruba" },
];

function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke) {
  const { tool, color, size, points } = stroke;
  if (points.length === 0) return;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (tool === "eraser") {
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = Math.max(14, size * 4);
  } else if (tool === "highlighter") {
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.28;
    ctx.lineWidth = Math.max(14, size * 3.5);
  } else {
    ctx.strokeStyle = color;
    ctx.lineWidth = size;
  }

  if (tool === "pen" || tool === "highlighter" || tool === "eraser") {
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    if (points.length === 1) {
      ctx.lineTo(points[0].x + 0.1, points[0].y + 0.1);
    } else {
      for (let i = 1; i < points.length - 1; i++) {
        const midX = (points[i].x + points[i + 1].x) / 2;
        const midY = (points[i].y + points[i + 1].y) / 2;
        ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
      }
      const last = points[points.length - 1];
      ctx.lineTo(last.x, last.y);
    }
    ctx.stroke();
  } else if (tool === "line" || tool === "arrow") {
    const start = points[0];
    const end = points[points.length - 1];
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();

    if (tool === "arrow") {
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const len = Math.hypot(dx, dy);
      if (len > 4) {
        const angle = Math.atan2(dy, dx);
        const headLen = Math.max(11, size * 3.2);
        ctx.beginPath();
        ctx.moveTo(end.x, end.y);
        ctx.lineTo(
          end.x - headLen * Math.cos(angle - Math.PI / 6),
          end.y - headLen * Math.sin(angle - Math.PI / 6)
        );
        ctx.moveTo(end.x, end.y);
        ctx.lineTo(
          end.x - headLen * Math.cos(angle + Math.PI / 6),
          end.y - headLen * Math.sin(angle + Math.PI / 6)
        );
        ctx.stroke();
      }
    }
  } else if (tool === "rect") {
    const start = points[0];
    const end = points[points.length - 1];
    ctx.strokeRect(start.x, start.y, end.x - start.x, end.y - start.y);
  }

  ctx.restore();
}

function drawDotGrid(ctx: CanvasRenderingContext2D, width: number, height: number) {
  ctx.save();
  ctx.fillStyle = "#CBD5E1";
  const step = 20;
  for (let x = step; x < width; x += step) {
    for (let y = step; y < height; y += step) {
      ctx.beginPath();
      ctx.arc(x, y, 0.9, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

export const SketchPad = forwardRef<SketchPadHandle, SketchPadProps>(
  ({ height = 340, onHasDrawingChange, compact = false }, ref) => {
    const [tool, setTool] = useState<SketchTool>("pen");
    const [color, setColor] = useState<string>(INK_COLORS[0].value);
    const [strokeSize, setStrokeSize] = useState<number>(4);
    const [showGrid, setShowGrid] = useState<boolean>(true);
    const [strokes, setStrokes] = useState<Stroke[]>([]);
    const [redoStack, setRedoStack] = useState<Stroke[]>([]);

    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const wrapRef = useRef<HTMLDivElement | null>(null);
    const activeStrokeRef = useRef<Stroke | null>(null);
    const isDrawingRef = useRef(false);
    const canvasCssWidthRef = useRef<number>(720);

    const hasRealDrawing = strokes.some((s) => s.tool !== "eraser");

    useEffect(() => {
      onHasDrawingChange?.(hasRealDrawing);
    }, [hasRealDrawing, onHasDrawingChange]);

    const redraw = useCallback(
      (list: Stroke[], draft?: Stroke | null) => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        const dpr = window.devicePixelRatio || 1;
        const w = canvasCssWidthRef.current;
        const h = height;

        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(h * dpr);
        }

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, w, h);

        if (showGrid) {
          drawDotGrid(ctx, w, h);
        }

        for (const s of list) {
          drawStroke(ctx, s);
        }
        if (draft) {
          drawStroke(ctx, draft);
        }
        ctx.restore();
      },
      [height, showGrid]
    );

    useEffect(() => {
      const updateSize = () => {
        const w = wrapRef.current?.clientWidth || 720;
        if (w > 40) {
          canvasCssWidthRef.current = w;
          redraw(strokes, activeStrokeRef.current);
        }
      };
      updateSize();
      const observer =
        typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateSize) : null;
      if (observer && wrapRef.current) {
        observer.observe(wrapRef.current);
      }
      window.addEventListener("resize", updateSize);
      return () => {
        observer?.disconnect();
        window.removeEventListener("resize", updateSize);
      };
    }, [redraw, strokes]);

    useEffect(() => {
      redraw(strokes, activeStrokeRef.current);
    }, [strokes, showGrid, redraw]);

    useImperativeHandle(
      ref,
      () => ({
        isEmpty: () => !strokes.some((s) => s.tool !== "eraser"),
        clear: () => {
          setStrokes([]);
          setRedoStack([]);
          activeStrokeRef.current = null;
        },
        exportPngBlob: async () => {
          if (!strokes.some((s) => s.tool !== "eraser")) return null;
          const w = canvasCssWidthRef.current || 720;
          const h = height;
          const scale = 2;
          const off = document.createElement("canvas");
          off.width = Math.round(w * scale);
          off.height = Math.round(h * scale);
          const ctx = off.getContext("2d");
          if (!ctx) return null;

          ctx.setTransform(scale, 0, 0, scale, 0, 0);
          ctx.fillStyle = "#FFFFFF";
          ctx.fillRect(0, 0, w, h);
          if (showGrid) {
            drawDotGrid(ctx, w, h);
          }
          for (const s of strokes) {
            drawStroke(ctx, s);
          }

          return new Promise<Blob | null>((resolve) => {
            off.toBlob((blob) => resolve(blob), "image/png");
          });
        },
      }),
      [strokes, height, showGrid]
    );

    const getPoint = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
      const rect = e.currentTarget.getBoundingClientRect();
      return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const pt = getPoint(e);
      isDrawingRef.current = true;
      activeStrokeRef.current = {
        tool,
        color,
        size: strokeSize,
        points: [pt],
      };
      redraw(strokes, activeStrokeRef.current);
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!isDrawingRef.current || !activeStrokeRef.current) return;
      e.preventDefault();
      const pt = getPoint(e);
      const curr = activeStrokeRef.current;
      if (curr.tool === "line" || curr.tool === "arrow" || curr.tool === "rect") {
        curr.points = [curr.points[0], pt];
      } else {
        const last = curr.points[curr.points.length - 1];
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 1.5) {
          curr.points.push(pt);
        }
      }
      redraw(strokes, curr);
    };

    const finishStroke = (e?: React.PointerEvent<HTMLCanvasElement>) => {
      if (!isDrawingRef.current || !activeStrokeRef.current) return;
      if (e && e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      const completed = activeStrokeRef.current;
      activeStrokeRef.current = null;
      isDrawingRef.current = false;
      setStrokes((prev) => [...prev, completed]);
      setRedoStack([]);
    };

    const handleUndo = () => {
      if (strokes.length === 0) return;
      const last = strokes[strokes.length - 1];
      setStrokes((prev) => prev.slice(0, -1));
      setRedoStack((prev) => [...prev, last]);
    };

    const handleRedo = () => {
      if (redoStack.length === 0) return;
      const restored = redoStack[redoStack.length - 1];
      setRedoStack((prev) => prev.slice(0, -1));
      setStrokes((prev) => [...prev, restored]);
    };

    const toolBtnCls = (active: boolean) =>
      `inline-flex items-center justify-center w-8 h-8 rounded-lg transition-colors cursor-pointer ${
        active
          ? "bg-ws-primary-container text-ws-primary dark:bg-[#005BBF]/30 dark:text-blue-200"
          : "text-ws-on-surface-variant dark:text-neutral-300 hover:bg-ws-surface-container dark:hover:bg-neutral-800 hover:text-ws-on-surface"
      }`;

    return (
      <div className="rounded-2xl border border-ws-outline-variant/85 dark:border-neutral-800 bg-white dark:bg-[#191B20] overflow-hidden">
        {/* Monochrome Sketch Toolbar */}
        <div
          className={`flex flex-wrap items-center justify-between gap-2 bg-ws-surface-low/90 dark:bg-neutral-900/80 border-b border-ws-outline-variant/70 dark:border-neutral-800 ${
            compact ? "px-2.5 py-1.5" : "px-3 py-2"
          }`}
        >
          {/* Drawing tools */}
          <div className="flex flex-wrap items-center gap-0.5">
            <button
              type="button"
              onClick={() => setTool("pen")}
              className={toolBtnCls(tool === "pen")}
              title="Pióro (rysunek odręczny)"
            >
              <PenTool className="w-4 h-4 stroke-[1.75]" />
            </button>
            <button
              type="button"
              onClick={() => setTool("highlighter")}
              className={toolBtnCls(tool === "highlighter")}
              title="Zakreślacz"
            >
              <Highlighter className="w-4 h-4 stroke-[1.75]" />
            </button>
            <button
              type="button"
              onClick={() => setTool("line")}
              className={toolBtnCls(tool === "line")}
              title="Linia prosta"
            >
              <Minus className="w-4 h-4 stroke-[1.75]" />
            </button>
            <button
              type="button"
              onClick={() => setTool("arrow")}
              className={toolBtnCls(tool === "arrow")}
              title="Strzałka"
            >
              <MoveUpRight className="w-4 h-4 stroke-[1.75]" />
            </button>
            <button
              type="button"
              onClick={() => setTool("rect")}
              className={toolBtnCls(tool === "rect")}
              title="Prostokąt / ramka"
            >
              <Square className="w-4 h-4 stroke-[1.75]" />
            </button>
            <button
              type="button"
              onClick={() => setTool("eraser")}
              className={toolBtnCls(tool === "eraser")}
              title="Gumka"
            >
              <Eraser className="w-4 h-4 stroke-[1.75]" />
            </button>

            <div className="w-px h-4 bg-ws-outline-variant/70 dark:bg-neutral-700 mx-1.5" />

            {/* Stroke widths */}
            <div className="flex items-center gap-1">
              {STROKE_SIZES.map((s) => (
                <button
                  key={s.value}
                  type="button"
                  onClick={() => setStrokeSize(s.value)}
                  className={`w-7 h-7 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer ${
                    strokeSize === s.value
                      ? "bg-ws-primary-container dark:bg-[#005BBF]/30"
                      : "hover:bg-ws-surface-container dark:hover:bg-neutral-800"
                  }`}
                  title={`Grubość: ${s.label}`}
                >
                  <span
                    style={{
                      width: `${Math.min(12, s.value + 3)}px`,
                      height: `${Math.min(12, s.value + 3)}px`,
                    }}
                    className="rounded-full bg-ws-on-surface dark:bg-neutral-200 block"
                  />
                </button>
              ))}
            </div>

            <div className="w-px h-4 bg-ws-outline-variant/70 dark:bg-neutral-700 mx-1.5" />

            {/* Ink color dots */}
            <div className="flex items-center gap-1.5 px-0.5">
              {INK_COLORS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setColor(c.value);
                    if (tool === "eraser") setTool("pen");
                  }}
                  style={{ backgroundColor: c.value }}
                  className={`w-4 h-4 rounded-full transition-transform cursor-pointer ${
                    color === c.value && tool !== "eraser"
                      ? "ring-2 ring-offset-2 ring-ws-primary scale-110"
                      : "opacity-80 hover:opacity-100"
                  }`}
                  title={`Kolor: ${c.label}`}
                />
              ))}
            </div>
          </div>

          {/* Grid / Undo / Redo / Clear */}
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setShowGrid((g) => !g)}
              className={toolBtnCls(showGrid)}
              title={showGrid ? "Ukryj siatkę kropkową" : "Pokaż siatkę kropkową"}
            >
              <Grid3x3 className="w-4 h-4 stroke-[1.75]" />
            </button>
            <button
              type="button"
              onClick={handleUndo}
              disabled={strokes.length === 0}
              className={`${toolBtnCls(false)} disabled:opacity-35 disabled:cursor-not-allowed`}
              title="Cofnij kreskę"
            >
              <Undo2 className="w-4 h-4 stroke-[1.75]" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              className={`${toolBtnCls(false)} disabled:opacity-35 disabled:cursor-not-allowed`}
              title="Ponów kreskę"
            >
              <Redo2 className="w-4 h-4 stroke-[1.75]" />
            </button>
            <button
              type="button"
              onClick={() => {
                setStrokes([]);
                setRedoStack([]);
              }}
              disabled={strokes.length === 0}
              className={`${toolBtnCls(false)} disabled:opacity-35 disabled:cursor-not-allowed`}
              title="Wyczyść płótno"
            >
              <Trash2 className="w-4 h-4 stroke-[1.75]" />
            </button>
          </div>
        </div>

        {/* Drawing surface */}
        <div ref={wrapRef} className="w-full bg-white select-none relative">
          <canvas
            ref={canvasRef}
            style={{ width: "100%", height: `${height}px`, touchAction: "none" }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishStroke}
            onPointerCancel={finishStroke}
            className="block cursor-crosshair"
          />
          {!hasRealDrawing && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <span className="text-xs text-slate-400">
                Rysuj myszką, gładzikiem, palcem lub rysikiem…
              </span>
            </div>
          )}
        </div>
      </div>
    );
  }
);

SketchPad.displayName = "SketchPad";

export interface SketchEditSubnoteTarget {
  subnoteId: string;
  url: string;
  caption: string;
  scene?: EditableDiagramScene | null;
}

interface NoteSketchModalProps {
  note: Note;
  onClose: () => void;
  onSaved: (updatedNote: Note, revisionId: string) => void;
  onSendToAiSupplement: (sketchBlob: Blob, caption: string) => void;
  /** Gdy przekazane — czysta edycja ręczna istniejącego szkicu (ZERO wywołań AI) */
  editingSubnote?: SketchEditSubnoteTarget | null;
}

export const NoteSketchModal: React.FC<NoteSketchModalProps> = ({
  note,
  onClose,
  onSaved,
  onSendToAiSupplement,
  editingSubnote = null,
}) => {
  const isManualSavedEdit = Boolean(editingSubnote);
  const sketchRef = useRef<SketchPadHandle>(null);
  const aiDiagramRef = useRef<EditableAiDiagramHandle>(null);
  const [caption, setCaption] = useState(editingSubnote?.caption ?? "");
  const [hasDrawing, setHasDrawing] = useState(false);
  const [activeView, setActiveView] = useState<"sketch" | "ai">(
    isManualSavedEdit ? "ai" : "sketch"
  );
  const [aiScene, setAiScene] = useState<EditableDiagramScene | null>(() => {
    if (!editingSubnote) return null;
    if (editingSubnote.scene && Array.isArray(editingSubnote.scene.elements)) {
      return editingSubnote.scene;
    }
    // Starszy zapisany szkic bez zapisanej sceny wektorowej — otwieramy w edytorze ręcznym na podkładzie PNG (bez AI!)
    return {
      width: 800,
      height: 440,
      title: editingSubnote.caption || "Szkic",
      summary:
        "Ręczne nanoszenie poprawek na zapisaną grafikę — dodaj bloki, napisy, linie, strzałki lub odręczne oznaczenia.",
      elements: [],
    };
  });
  const [aiSceneGenId, setAiSceneGenId] = useState(0);
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const manualBackgroundUrl =
    isManualSavedEdit && !(editingSubnote?.scene && editingSubnote.scene.elements?.length)
      ? editingSubnote?.url ?? null
      : null;

  const exportActiveBlob = async (): Promise<Blob | null> => {
    if (activeView === "ai" && aiDiagramRef.current) {
      return await aiDiagramRef.current.exportPngBlob();
    }
    return (await sketchRef.current?.exportPngBlob()) ?? null;
  };

  const handleGenerateAiVersion = async () => {
    if (isManualSavedEdit) return;
    const blob = await sketchRef.current?.exportPngBlob();
    if (!blob) {
      setErrorMsg("Narysuj najpierw szkic na płótnie.");
      return;
    }
    setIsGeneratingAi(true);
    setErrorMsg(null);
    try {
      const scene = await refineSketchWithAi(note.id, blob, caption);
      setAiScene(scene);
      setAiSceneGenId((n) => n + 1);
      if (!caption.trim() && scene.title) {
        setCaption(scene.title);
      }
      setActiveView("ai");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Nie udało się wygenerować edytowalnej wersji AI."
      );
    } finally {
      setIsGeneratingAi(false);
    }
  };

  const handleSaveDirect = async () => {
    const blob = await exportActiveBlob();
    if (!blob) {
      setErrorMsg("Narysuj najpierw szkic na płótnie.");
      return;
    }
    setIsSaving(true);
    setErrorMsg(null);
    try {
      // Zapisz też edytowalną scenę wektorową (jeśli nie korzystamy z rastrowego podkładu PNG)
      const sceneToSave =
        activeView === "ai" && !manualBackgroundUrl
          ? (aiDiagramRef.current?.getScene() ?? aiScene)
          : null;
      const res = await appendNoteSketch(note.id, blob, caption, {
        sketchScene: sceneToSave,
        subnoteId: editingSubnote?.subnoteId ?? null,
      });
      onSaved(res.note, res.revision_id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Nie udało się zapisać szkicu.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleAnalyzeWithAi = async () => {
    const blob = await exportActiveBlob();
    if (!blob) {
      setErrorMsg("Narysuj najpierw szkic na płótnie.");
      return;
    }
    onSendToAiSupplement(blob, caption);
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving && !isGeneratingAi) onClose();
      }}
    >
      <div
        className={`w-full ${
          activeView === "ai" ? "max-w-6xl" : "max-w-4xl"
        } max-h-[92vh] flex flex-col rounded-3xl bg-ws-surface-lowest dark:bg-[#191B20] border border-ws-outline-variant/85 dark:border-neutral-800 shadow-2xl overflow-hidden transition-[max-width] duration-200`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-ws-outline-variant/70 dark:border-neutral-800 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-ws-surface-container dark:bg-neutral-800 flex items-center justify-center text-ws-on-surface dark:text-neutral-100 shrink-0">
              <PenTool className="w-4 h-4 stroke-[1.75]" />
            </div>
            <div className="min-w-0">
              <h2 className="font-headline text-base sm:text-lg font-semibold text-ws-on-surface dark:text-neutral-50 truncate">
                {isManualSavedEdit ? "Edycja ręczna grafiki" : "Szkic i edytowalna wersja AI"}
              </h2>
              <p className="text-xs text-ws-on-surface-variant dark:text-neutral-400 truncate">
                {note.title || "Wybrana notatka"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving || isGeneratingAi}
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-ws-on-surface-variant hover:text-ws-on-surface hover:bg-ws-surface-container dark:hover:bg-neutral-800 transition-colors cursor-pointer shrink-0"
            title="Zamknij"
          >
            <X className="w-4 h-4 stroke-[1.75]" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-2xl bg-ws-surface-low dark:bg-neutral-900/70 border border-ws-outline-variant/70 dark:border-neutral-800 text-xs text-ws-on-surface-variant dark:text-neutral-300">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-ws-primary dark:text-blue-300 shrink-0 stroke-[1.75]" />
              <span>
                {isManualSavedEdit
                  ? manualBackgroundUrl
                    ? "Tryb wyłącznie ręcznej edycji (bez AI) — dodawaj bloki, napisy, linie, strzałki lub odręczne poprawki na zapisanej grafice."
                    : "Tryb wyłącznie ręcznej edycji (bez AI) — przesuwaj i modyfikuj zapisane elementy, wymiary, napisy oraz kolory."
                  : "Naszkicuj odręcznie, a AI może od razu przygotować czystą, edytowalną wersję wektorową (z przesuwaniem, zmianą rozmiarów i napisów na bieżąco)."}
              </span>
            </div>
            {!isManualSavedEdit && aiScene && (
              <div className="inline-flex items-center rounded-full bg-ws-surface-container dark:bg-neutral-800 p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveView("ai")}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                    activeView === "ai"
                      ? "bg-white dark:bg-neutral-950 text-ws-on-surface dark:text-white shadow-xs"
                      : "text-ws-on-surface-variant hover:text-ws-on-surface"
                  }`}
                >
                  Wersja AI (edytowalna)
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView("sketch")}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                    activeView === "sketch"
                      ? "bg-white dark:bg-neutral-950 text-ws-on-surface dark:text-white shadow-xs"
                      : "text-ws-on-surface-variant hover:text-ws-on-surface"
                  }`}
                >
                  Szkic odręczny
                </button>
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="px-4 py-2.5 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/60 text-xs text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="text"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder={
                isManualSavedEdit
                  ? "Tytuł zapisanej grafiki..."
                  : "Tytuł szkicu lub wskazówka dla AI (np. Układ pokoju, Schemat dashboardu)..."
              }
              className="flex-1 h-10 px-4 rounded-xl bg-ws-surface-low dark:bg-neutral-900 border border-ws-outline-variant/80 dark:border-neutral-800 text-sm text-ws-on-surface dark:text-neutral-100 outline-none focus:border-ws-primary"
            />
            {!isManualSavedEdit && (
              <button
                type="button"
                onClick={handleGenerateAiVersion}
                disabled={!hasDrawing || isGeneratingAi || isSaving}
                className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-xl bg-ws-primary-container dark:bg-[#005BBF]/30 text-ws-primary dark:text-blue-200 hover:bg-ws-surface-high disabled:opacity-45 disabled:cursor-not-allowed text-xs sm:text-sm font-medium transition-colors cursor-pointer shrink-0"
              >
                {isGeneratingAi ? (
                  <Loader2 className="w-4 h-4 animate-spin stroke-[1.75]" />
                ) : (
                  <Sparkles className="w-4 h-4 stroke-[1.75]" />
                )}
                <span>
                  {isGeneratingAi
                    ? "AI porządkuje szkic..."
                    : aiScene
                      ? "Wygeneruj ponownie z odręcznego"
                      : "Zaproponuj wersję AI (edytowalną)"}
                </span>
              </button>
            )}
          </div>

          <>
            {!isManualSavedEdit && (
              <div className={activeView === "sketch" ? "" : "hidden"}>
                <SketchPad ref={sketchRef} height={380} onHasDrawingChange={setHasDrawing} />
              </div>
            )}

            {activeView === "ai" && aiScene && (
              <EditableAiDiagram
                key={aiSceneGenId}
                ref={aiDiagramRef}
                noteId={note.id}
                initialScene={aiScene}
                onSceneChange={setAiScene}
                allowAiIteration={!isManualSavedEdit}
                backgroundImageUrl={manualBackgroundUrl}
              />
            )}
          </>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-6 py-4 border-t border-ws-outline-variant/70 dark:border-neutral-800 bg-ws-surface-low/60 dark:bg-neutral-900/40 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving || isGeneratingAi}
            className="px-4 py-2 rounded-full text-xs sm:text-sm font-medium text-ws-on-surface-variant hover:bg-ws-surface-container dark:hover:bg-neutral-800 transition-colors cursor-pointer"
          >
            Anuluj
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {!isManualSavedEdit && (
              <button
                type="button"
                onClick={handleAnalyzeWithAi}
                disabled={(!hasDrawing && !aiScene) || isSaving || isGeneratingAi}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-ws-surface-lowest dark:bg-neutral-900 border border-ws-outline-variant dark:border-neutral-700 text-xs sm:text-sm font-medium text-ws-on-surface dark:text-neutral-100 hover:bg-ws-surface-container dark:hover:bg-neutral-800 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Sparkles className="w-4 h-4 stroke-[1.75]" />
                <span>Dodaj głos / analizuj AI</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleSaveDirect}
              disabled={(!hasDrawing && !aiScene) || isSaving || isGeneratingAi}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-ws-primary hover:bg-[#004A9F] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-medium transition-colors cursor-pointer"
            >
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin stroke-[1.75]" />
              ) : (
                <Check className="w-4 h-4 stroke-[2]" />
              )}
              <span>
                {isSaving
                  ? "Zapisywanie..."
                  : isManualSavedEdit
                    ? "Zapisz zmiany"
                    : activeView === "ai"
                      ? "Dopisz wersję AI do notatki"
                      : "Dopisz szkic do notatki"}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
