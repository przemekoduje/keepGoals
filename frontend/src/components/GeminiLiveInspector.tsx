import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  GoogleGenAI,
  Modality,
  FunctionResponseScheduling,
  type LiveServerMessage,
  type Session,
  type UsageMetadata,
} from '@google/genai';
import {
  fetchLiveToken,
  uploadLiveInspectionPhoto,
  uploadLiveArchiveVideo,
  saveLiveInspectionReport,
  type LiveChecklistItemPayload,
  type LiveDefectPayload,
  type LiveEvidencePhotoPayload,
  type LiveTranscriptTurnPayload,
  type LiveUsageSummary,
  type InspectionProtocolType,
} from '../services/api';
import { LiveAudioEngine } from '../services/liveAudioEngine';
import {
  INSPECTION_PROTOCOL_LIST,
  INSPECTION_TOOL_DECLARATIONS,
  buildInspectionSystemInstruction,
  getChecklistForProtocol,
  getProtocolMeta,
  getSubItemsForChecklistId,
  type LiveHintsMode,
} from '../services/inspectionTemplate';
import {
  Loader2,
  Camera,
  Volume2,
  VolumeX,
  Mic,
  MicOff,
  Video,
  VideoOff,
  Pause,
  Play,
  ShieldAlert,
  X,
  RefreshCw,
  Send,
  ClipboardCheck,
  CheckCircle2,
  AlertTriangle,
  Eye,
  EyeOff,
  Building2,
  Radio,
  Trash2,
  Coins,
  Lightbulb,
  MapPin,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Check,
  Download,
  Minus,
  Square,
} from 'lucide-react';

interface GeminiLiveInspectorProps {
  isOpen: boolean;
  onClose: () => void;
  onReportCreated?: () => void;
}

type ConnectionState = 'setup' | 'connecting' | 'live' | 'reconnecting' | 'disconnected' | 'error';
type ArchiveRecState = 'idle' | 'recording' | 'paused';

interface ActiveInspectionZone {
  checklistItemId: string;
  detectedLocation: string;
  priorityHints: string[];
  updatedAt: string;
}

// Optymalizacja kosztu #2: 0.5 fps (1 klatka co 2 s — idealne do spokojnych oględzin, -50% tokenów wideo)
const VIDEO_FRAME_INTERVAL_MS = 2000;

// Cennik Gemini 4 Live (USD za 1M tokenów)
const RATES_USD_PER_1M = {
  inputText: 0.75,
  inputAudio: 3.0,
  inputVisual: 1.0,
  outputText: 4.5,
  outputAudio: 12.0,
};
const USD_TO_PLN = 4.0;

function computeTurnCostUsd(usage: UsageMetadata): {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
} {
  let inputTokens = usage.promptTokenCount || 0;
  let outputTokens = (usage.responseTokenCount || 0) + (usage.thoughtsTokenCount || 0);
  let costUsd = 0;

  if (usage.promptTokensDetails && usage.promptTokensDetails.length > 0) {
    let detailedIn = 0;
    for (const d of usage.promptTokensDetails) {
      const cnt = d.tokenCount || 0;
      detailedIn += cnt;
      const mod = String(d.modality || '').toUpperCase();
      if (mod === 'AUDIO') costUsd += (cnt / 1_000_000) * RATES_USD_PER_1M.inputAudio;
      else if (mod === 'IMAGE' || mod === 'VIDEO')
        costUsd += (cnt / 1_000_000) * RATES_USD_PER_1M.inputVisual;
      else costUsd += (cnt / 1_000_000) * RATES_USD_PER_1M.inputText;
    }
    if (detailedIn > inputTokens) inputTokens = detailedIn;
  } else if (inputTokens > 0) {
    // Szacunkowy miks 70% obraz/wideo + 20% audio + 10% tekst
    costUsd += (inputTokens / 1_000_000) * 1.38;
  }

  if (usage.responseTokensDetails && usage.responseTokensDetails.length > 0) {
    let detailedOut = 0;
    for (const d of usage.responseTokensDetails) {
      const cnt = d.tokenCount || 0;
      detailedOut += cnt;
      const mod = String(d.modality || '').toUpperCase();
      if (mod === 'AUDIO') costUsd += (cnt / 1_000_000) * RATES_USD_PER_1M.outputAudio;
      else costUsd += (cnt / 1_000_000) * RATES_USD_PER_1M.outputText;
    }
    if (usage.thoughtsTokenCount) {
      costUsd += (usage.thoughtsTokenCount / 1_000_000) * RATES_USD_PER_1M.outputText;
    }
    if (detailedOut > outputTokens) outputTokens = detailedOut;
  } else if (outputTokens > 0) {
    costUsd += (outputTokens / 1_000_000) * RATES_USD_PER_1M.outputAudio;
  }

  return { inputTokens, outputTokens, costUsd };
}

function cloneDefaultChecklist(
  protocolType: InspectionProtocolType = 'annual_building_inspection'
): LiveChecklistItemPayload[] {
  return getChecklistForProtocol(protocolType);
}

function nowTimeStr(): string {
  return new Date().toLocaleTimeString('pl-PL', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function pickArchiveVideoMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || '';
}

export const GeminiLiveInspector: React.FC<GeminiLiveInspectorProps> = ({
  isOpen,
  onClose,
  onReportCreated,
}) => {
  // ─── Stan sesji i konfiguracji ───────────────────────────────────────────
  const [connState, setConnState] = useState<ConnectionState>('setup');
  const [inspectionType, setInspectionType] = useState<InspectionProtocolType>(
    'annual_building_inspection'
  );
  const [propertyLabel, setPropertyLabel] = useState('');
  const [proactiveVideo, setProactiveVideo] = useState(true);
  const [hintsMode, setHintsMode] = useState<LiveHintsMode>('voice_and_hud');
  const [isHintsCardVisible, setIsHintsCardVisible] = useState(true);
  const [isHintsCardCollapsed, setIsHintsCardCollapsed] = useState(false);
  const [activeZone, setActiveZone] = useState<ActiveInspectionZone | null>(null);
  const [checkedSubItems, setCheckedSubItems] = useState<Record<string, string[]>>({});
  const [checklistFilter, setChecklistFilter] = useState<'all' | 'pending'>('all');
  const [autoRecordVideo, setAutoRecordVideo] = useState(true);
  const [markAsRealEstate, setMarkAsRealEstate] = useState(true);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');

  // ─── Stan audio/wideo/kosztu/archiwum ────────────────────────────────────
  const [isMicMuted, setIsMicMuted] = useState(false);
  const [isSpeakerMuted, setIsSpeakerMuted] = useState(false);
  const [isCameraPausedForAI, setIsCameraPausedForAI] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [maxDurationSec, setMaxDurationSec] = useState<number | null>(null);
  const [recState, setRecState] = useState<ArchiveRecState>('idle');
  const [recElapsedSec, setRecElapsedSec] = useState(0);
  const [usageSummary, setUsageSummary] = useState<LiveUsageSummary>({
    input_tokens: 0,
    output_tokens: 0,
    total_tokens: 0,
    estimated_cost_usd: 0,
    estimated_cost_pln: 0,
  });

  const [isShutterFlash, setIsShutterFlash] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeDrawer, setActiveDrawer] = useState<'none' | 'checklist' | 'defects'>('none');
  const [inputText, setInputText] = useState('');
  const [isSavingReport, setIsSavingReport] = useState(false);
  const [savingStatusText, setSavingStatusText] = useState('Zapisywanie protokołu...');
  const [uploadProgressPercent, setUploadProgressPercent] = useState<number | null>(null);
  const [failedVideoBlob, setFailedVideoBlob] = useState<Blob | null>(null);
  const [failedVideoError, setFailedVideoError] = useState<string | null>(null);

  // ─── Dane przeglądu technicznego ─────────────────────────────────────────
  const [checklist, setChecklist] = useState<LiveChecklistItemPayload[]>(cloneDefaultChecklist);
  const [defects, setDefects] = useState<LiveDefectPayload[]>([]);
  const [photos, setPhotos] = useState<LiveEvidencePhotoPayload[]>([]);
  const [transcript, setTranscript] = useState<LiveTranscriptTurnPayload[]>([]);
  const [liveUserSubtitle, setLiveUserSubtitle] = useState('');
  const [liveAiSubtitle, setLiveAiSubtitle] = useState('');

  // ─── Refy techniczne (bez stale closures!) ───────────────────────────────
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const audioEngineRef = useRef<LiveAudioEngine | null>(null);
  const frameIntervalRef = useRef<number | null>(null);
  const timerIntervalRef = useRef<number | null>(null);
  const maxDurationSecRef = useRef<number | null>(null);
  const autoLimitTriggeredRef = useRef<boolean>(false);
  const handleSaveReportRef = useRef<(() => void) | null>(null);
  const resumptionHandleRef = useRef<string | null>(null);
  const isClosingRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const isCameraPausedRef = useRef<boolean>(false);
  const checklistRef = useRef<LiveChecklistItemPayload[]>(checklist);
  const hintsModeRef = useRef<LiveHintsMode>(hintsMode);
  const userDraftRef = useRef<string>('');
  const aiDraftRef = useRef<string>('');
  const toastTimerRef = useRef<number | null>(null);

  // ─── Refy archiwalnego nagrywania wideo ──────────────────────────────────
  const archiveRecorderRef = useRef<MediaRecorder | null>(null);
  const archiveChunksRef = useRef<Blob[]>([]);
  const archiveMimeRef = useRef<string>('video/mp4');
  const completedVideoBlobsRef = useRef<Blob[]>([]);
  const recStateRef = useRef<ArchiveRecState>('idle');

  useEffect(() => {
    checklistRef.current = checklist;
  }, [checklist]);

  useEffect(() => {
    hintsModeRef.current = hintsMode;
  }, [hintsMode]);

  useEffect(() => {
    isCameraPausedRef.current = isCameraPausedForAI;
  }, [isCameraPausedForAI]);

  useEffect(() => {
    recStateRef.current = recState;
  }, [recState]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      if (isMountedRef.current) setToastMsg(null);
    }, 3200);
  }, []);

  // ─── Archiwalne nagrywanie wideo (start / pause / resume / stop) ─────────
  const startArchiveRecording = useCallback(
    (camStream: MediaStream, engine: LiveAudioEngine | null) => {
      if (typeof MediaRecorder === 'undefined') {
        showToast('Ta przeglądarka nie obsługuje lokalnego nagrywania wideo.');
        return;
      }
      if (archiveRecorderRef.current && archiveRecorderRef.current.state !== 'inactive') {
        return;
      }

      try {
        const videoTracks = camStream.getVideoTracks();
        const mixedAudio = engine?.getMixedRecordingAudioTrack(camStream) || null;
        const audioTracks = mixedAudio ? [mixedAudio] : camStream.getAudioTracks();
        const recordStream = new MediaStream([...videoTracks, ...audioTracks]);

        const mime = pickArchiveVideoMime();
        archiveMimeRef.current = mime || 'video/mp4';

        const mrOptions: MediaRecorderOptions = {};
        if (mime) mrOptions.mimeType = mime;
        mrOptions.videoBitsPerSecond = 850_000; // ~6,5 MB/min — dobra jakość i szybki upload z telefonu

        let mr: MediaRecorder;
        try {
          mr = new MediaRecorder(recordStream, mrOptions);
        } catch {
          mr = new MediaRecorder(camStream);
        }

        archiveChunksRef.current = [];
        mr.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            archiveChunksRef.current.push(ev.data);
          }
        };

        mr.start(1000);
        archiveRecorderRef.current = mr;
        setRecState('recording');
      } catch (err) {
        console.warn('Nie udało się uruchomić archiwalnego nagrywania wideo:', err);
        setRecState('idle');
      }
    },
    [showToast]
  );

  const stopArchiveRecordingAndCollectBlob = useCallback(async (): Promise<Blob | null> => {
    const mr = archiveRecorderRef.current;
    if (mr && mr.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        const onStop = () => resolve();
        mr.addEventListener('stop', onStop, { once: true });
        try {
          if (mr.state === 'paused') {
            mr.resume();
          }
          mr.stop();
        } catch {
          resolve();
        }
        window.setTimeout(resolve, 1500);
      });
    }
    archiveRecorderRef.current = null;
    setRecState('idle');

    if (archiveChunksRef.current.length > 0) {
      const mimeType = mr?.mimeType || archiveMimeRef.current || 'video/mp4';
      const segmentBlob = new Blob(archiveChunksRef.current, { type: mimeType });
      archiveChunksRef.current = [];
      if (segmentBlob.size > 0) {
        completedVideoBlobsRef.current.push(segmentBlob);
      }
    }

    if (completedVideoBlobsRef.current.length === 0) return null;
    // Zwracamy główny (największy) plik wideo, aby zachować poprawny nagłówek kontenera MP4/WebM
    const sorted = [...completedVideoBlobsRef.current].sort((a, b) => b.size - a.size);
    return sorted[0];
  }, []);

  const toggleArchivePause = () => {
    const mr = archiveRecorderRef.current;
    if (!mr || mr.state === 'inactive') {
      if (streamRef.current) {
        startArchiveRecording(streamRef.current, audioEngineRef.current);
        showToast('Wznowiono archiwalne nagrywanie wideo');
      }
      return;
    }

    if (mr.state === 'recording') {
      try {
        mr.pause();
        setRecState('paused');
        showToast('Wstrzymano nagrywanie archiwum wideo');
      } catch {
        // Fallback dla starszego Safari bez pause(): zamknij bieżący segment
        void stopArchiveRecordingAndCollectBlob().then(() => {
          setRecState('paused');
          showToast('Wstrzymano nagrywanie archiwum wideo');
        });
      }
    } else if (mr.state === 'paused') {
      try {
        mr.resume();
        setRecState('recording');
        showToast('Wznowiono nagrywanie archiwum wideo');
      } catch {
        if (streamRef.current) {
          startArchiveRecording(streamRef.current, audioEngineRef.current);
        }
      }
    }
  };

  // ─── Przechwytywanie klatek z kamery ─────────────────────────────────────
  const captureVideoBlob = useCallback(
    async (maxWidth = 1440, quality = 0.88): Promise<Blob | null> => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        return null;
      }
      const scale = Math.min(1, maxWidth / video.videoWidth);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((b) => resolve(b), 'image/jpeg', quality);
      });
      if (blob) return blob;

      try {
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        const res = await fetch(dataUrl);
        return await res.blob();
      } catch {
        return null;
      }
    },
    []
  );

  const captureVideoFrameBase64 = useCallback((maxWidth = 768, quality = 0.62): string | null => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      return null;
    }
    const scale = Math.min(1, maxWidth / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const idx = dataUrl.indexOf(',');
    return idx >= 0 ? dataUrl.slice(idx + 1) : null;
  }, []);

  const triggerShutterFeedback = useCallback(() => {
    setIsShutterFlash(true);
    window.setTimeout(() => {
      if (isMountedRef.current) setIsShutterFlash(false);
    }, 150);
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(35);
      } catch {}
    }
  }, []);

  // ─── Zapisywanie zbuforowanej transkrypcji do historii ───────────────────
  const flushDraftTranscripts = useCallback((who: 'user' | 'assistant' | 'both') => {
    const t = nowTimeStr();
    if (who === 'user' || who === 'both') {
      const text = userDraftRef.current.trim();
      if (text) {
        setTranscript((prev) => [...prev, { role: 'user', text, time: t }]);
        userDraftRef.current = '';
      }
    }
    if (who === 'assistant' || who === 'both') {
      const text = aiDraftRef.current.trim();
      if (text) {
        setTranscript((prev) => [...prev, { role: 'assistant', text, time: t }]);
        aiDraftRef.current = '';
      }
    }
  }, []);

  // ─── Sprzątanie zasobów Live (WebSocket + audio + kamera + timery) ───────
  const teardownLiveSession = useCallback((keepCamera = false, keepArchive = false) => {
    if (frameIntervalRef.current) {
      window.clearInterval(frameIntervalRef.current);
      frameIntervalRef.current = null;
    }
    if (timerIntervalRef.current) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (!keepArchive && archiveRecorderRef.current) {
      try {
        if (archiveRecorderRef.current.state !== 'inactive') {
          archiveRecorderRef.current.stop();
        }
      } catch {}
      archiveRecorderRef.current = null;
      archiveChunksRef.current = [];
      completedVideoBlobsRef.current = [];
      setRecState('idle');
    }
    if (sessionRef.current) {
      const s = sessionRef.current;
      sessionRef.current = null;
      try {
        s.close();
      } catch {}
    }
    if (audioEngineRef.current) {
      audioEngineRef.current.destroy();
      audioEngineRef.current = null;
    }
    if (!keepCamera && streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setIsSpeaking(false);
    setMicLevel(0);
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    if (!isOpen) {
      isClosingRef.current = true;
      teardownLiveSession(false, false);
      setConnState('setup');
      setErrorMsg(null);
      setActiveDrawer('none');
      setLiveUserSubtitle('');
      setLiveAiSubtitle('');
      setIsCameraPausedForAI(false);
      setActiveZone(null);
      setCheckedSubItems({});
      setIsHintsCardCollapsed(false);
      setChecklistFilter('all');
      setUploadProgressPercent(null);
      setFailedVideoBlob(null);
      setFailedVideoError(null);
      setRecElapsedSec(0);
      setUsageSummary({
        input_tokens: 0,
        output_tokens: 0,
        total_tokens: 0,
        estimated_cost_usd: 0,
        estimated_cost_pln: 0,
      });
      resumptionHandleRef.current = null;
    } else {
      isClosingRef.current = false;
    }
    return () => {
      isMountedRef.current = false;
      isClosingRef.current = true;
      teardownLiveSession(false, false);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [isOpen, teardownLiveSession]);

  // ─── Otwarcie kamery + mikrofonu z echoCancellation ──────────────────────
  const ensureMediaStream = useCallback(
    async (targetFacing: 'environment' | 'user'): Promise<MediaStream> => {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error(
          'Brak dostępu do kamery/mikrofonu. Na telefonie wymagane jest połączenie HTTPS.'
        );
      }

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1280, max: 1920 },
            height: { ideal: 720, max: 1080 },
          },
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: true,
        });
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.setAttribute('playsinline', 'true');
        videoRef.current.setAttribute('webkit-playsinline', 'true');
        await videoRef.current.play().catch(() => {});
      }
      return stream;
    },
    []
  );

  // ─── Obsługa narzędzi (NON_BLOCKING Function Calling) z Gemini 4 Live ────
  const handleToolCalls = useCallback(
    async (session: Session, message: LiveServerMessage) => {
      const calls = message.toolCall?.functionCalls;
      if (!calls || calls.length === 0) return;

      const responses: Array<{
        id?: string;
        name?: string;
        response: Record<string, unknown>;
        scheduling?: FunctionResponseScheduling;
      }> = [];

      for (const fc of calls) {
        const args = (fc.args || {}) as Record<string, any>;
        const callName = fc.name || '';

        if (callName === 'set_active_inspection_zone') {
          const rawItemId = String(args.checklist_item_id || '').trim();
          const detectedLocation = String(args.detected_location || '').trim();
          const rawHints = Array.isArray(args.priority_hints)
            ? args.priority_hints.map((h: unknown) => String(h || '').trim()).filter(Boolean)
            : [];
          const rawCheckedSubs = Array.isArray(args.checked_sub_items)
            ? args.checked_sub_items.map((s: unknown) => String(s || '').trim().toLowerCase()).filter(Boolean)
            : [];

          const currentChecklist = checklistRef.current;
          const matchedItem =
            currentChecklist.find((item) => item.id === rawItemId) ||
            currentChecklist.find(
              (item) =>
                detectedLocation &&
                item.section.toLowerCase().includes(detectedLocation.toLowerCase().split(' ')[0])
            ) ||
            currentChecklist[0];

          if (matchedItem && isMountedRef.current) {
            const subDefs = getSubItemsForChecklistId(matchedItem.id);
            const fallbackHints = subDefs.slice(0, 3).map((s) => s.label);
            const finalHints = rawHints.length > 0 ? rawHints.slice(0, 4) : fallbackHints;

            setActiveZone((prev) => {
              const changedZone = prev?.checklistItemId !== matchedItem.id;
              if (changedZone && hintsModeRef.current !== 'off') {
                showToast(`Strefa: ${matchedItem.section} — podpowiedzi kompletności`);
              }
              return {
                checklistItemId: matchedItem.id,
                detectedLocation: detectedLocation || matchedItem.section,
                priorityHints: finalHints,
                updatedAt: nowTimeStr(),
              };
            });

            if (rawCheckedSubs.length > 0 && subDefs.length > 0) {
              const matchedSubIds = subDefs
                .filter((sub) =>
                  rawCheckedSubs.some(
                    (phrase) =>
                      sub.label.toLowerCase().includes(phrase) ||
                      phrase.includes(sub.label.toLowerCase().slice(0, 14))
                  )
                )
                .map((sub) => sub.id);
              if (matchedSubIds.length > 0) {
                setCheckedSubItems((prev) => {
                  const existing = new Set(prev[matchedItem.id] || []);
                  matchedSubIds.forEach((sid) => existing.add(sid));
                  return { ...prev, [matchedItem.id]: Array.from(existing) };
                });
              }
            }
          }

          responses.push({
            id: fc.id,
            name: fc.name,
            response: {
              result: {
                ok: Boolean(matchedItem),
                checklist_item_id: matchedItem?.id || rawItemId,
                hints_visible: hintsModeRef.current !== 'off',
              },
            },
            scheduling: FunctionResponseScheduling.SILENT,
          });
        } else if (callName === 'log_defect') {
          const room = String(args.room || 'Ogólne').trim();
          const category = String(args.category || 'Ogólne').trim();
          const rawSev = String(args.severity || 'medium').toLowerCase();
          const severity = (
            ['low', 'medium', 'high', 'critical'].includes(rawSev) ? rawSev : 'medium'
          ) as LiveDefectPayload['severity'];
          const title = String(args.title || 'Wykryta usterka').trim();
          const description = String(args.description || title).trim();
          const recommendation = String(args.recommendation || '').trim();
          const ts = nowTimeStr();

          triggerShutterFeedback();
          let photoUrl: string | undefined;
          try {
            const blob = await captureVideoBlob(1440, 0.88);
            if (blob) {
              const uploaded = await uploadLiveInspectionPhoto(blob, `${title} (${room})`);
              photoUrl = uploaded.url;
            }
          } catch (uploadErr) {
            console.warn('Nie udało się zapisać zdjęcia usterki:', uploadErr);
          }

          const newDefect: LiveDefectPayload = {
            id: `def_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            room,
            category,
            severity,
            title,
            description,
            recommendation,
            photo_url: photoUrl,
            timestamp: ts,
          };

          if (isMountedRef.current) {
            setDefects((prev) => [newDefect, ...prev]);
            showToast(
              photoUrl
                ? `Zarejestrowano usterkę + zdjęcie: ${title}`
                : `Zarejestrowano usterkę: ${title}`
            );
          }

          responses.push({
            id: fc.id,
            name: fc.name,
            response: {
              result: {
                ok: true,
                defect_id: newDefect.id,
                photo_saved: Boolean(photoUrl),
              },
            },
            scheduling: FunctionResponseScheduling.SILENT,
          });
        } else if (callName === 'update_checklist') {
          const itemId = String(args.item_id || '').trim();
          const rawStatus = String(args.status || 'ok').toLowerCase();
          const nextStatus = (
            ['ok', 'issue', 'na', 'pending'].includes(rawStatus) ? rawStatus : 'ok'
          ) as LiveChecklistItemPayload['status'];
          const notes = String(args.notes || '').trim();

          let matchedLabel = itemId;
          if (isMountedRef.current) {
            setChecklist((prev) =>
              prev.map((item) => {
                if (item.id === itemId) {
                  matchedLabel = item.section;
                  return {
                    ...item,
                    status: nextStatus,
                    notes: notes || item.notes,
                  };
                }
                return item;
              })
            );
            showToast(
              nextStatus === 'ok'
                ? `Checklista: ${matchedLabel} — bez uwag`
                : nextStatus === 'issue'
                  ? `Checklista: ${matchedLabel} — wykryto uwagi`
                  : `Checklista zaktualizowana: ${matchedLabel}`
            );
          }

          responses.push({
            id: fc.id,
            name: fc.name,
            response: { result: { ok: true, item_id: itemId, status: nextStatus } },
            scheduling: FunctionResponseScheduling.SILENT,
          });
        } else if (callName === 'capture_evidence_photo') {
          const room = String(args.room || '').trim();
          const caption = String(args.caption || 'Zdjęcie dowodowe').trim();
          const ts = nowTimeStr();

          triggerShutterFeedback();
          let photoUrl: string | undefined;
          try {
            const blob = await captureVideoBlob(1600, 0.9);
            if (blob) {
              const uploaded = await uploadLiveInspectionPhoto(
                blob,
                room ? `${room}: ${caption}` : caption
              );
              photoUrl = uploaded.url;
            }
          } catch (uploadErr) {
            console.warn('Nie udało się zapisać zdjęcia dowodowego:', uploadErr);
          }

          if (photoUrl && isMountedRef.current) {
            const photoItem: LiveEvidencePhotoPayload = {
              id: `ph_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              room,
              caption,
              url: photoUrl,
              timestamp: ts,
            };
            setPhotos((prev) => [photoItem, ...prev]);
            showToast(`Zapisano zdjęcie: ${caption}`);
          }

          responses.push({
            id: fc.id,
            name: fc.name,
            response: {
              result: {
                ok: Boolean(photoUrl),
                caption,
              },
            },
            scheduling: FunctionResponseScheduling.SILENT,
          });
        } else {
          responses.push({
            id: fc.id,
            name: fc.name,
            response: { result: { ok: false, error: `Nieznane narzędzie: ${callName}` } },
            scheduling: FunctionResponseScheduling.SILENT,
          });
        }
      }

      if (responses.length > 0 && sessionRef.current === session) {
        try {
          session.sendToolResponse({ functionResponses: responses });
        } catch (err) {
          console.warn('Błąd wysyłania sendToolResponse:', err);
        }
      }
    },
    [captureVideoBlob, showToast, triggerShutterFeedback]
  );

  // ─── Połączenie WebSocket z Gemini 4 Live ────────────────────────────────
  const startLiveSession = useCallback(
    async (opts?: { isReconnect?: boolean; overrideFacing?: 'environment' | 'user' }) => {
      const isReconnect = Boolean(opts?.isReconnect);
      const targetFacing = opts?.overrideFacing || facingMode;
      isClosingRef.current = false;
      setErrorMsg(null);
      setConnState(isReconnect ? 'reconnecting' : 'connecting');

      try {
        // Przy reconnect zachowujemy dotychczasowe segmenty archiwum wideo
        if (isReconnect && archiveRecorderRef.current?.state !== 'inactive') {
          await stopArchiveRecordingAndCollectBlob();
        }
        teardownLiveSession(false, isReconnect);

        // 1. Odblokuj wyjście audio w bezpośrednim geście użytkownika (iOS Safari / Android)
        const engine = new LiveAudioEngine({
          onAudioChunk: (base64Pcm16k) => {
            if (sessionRef.current) {
              try {
                sessionRef.current.sendRealtimeInput({
                  audio: { data: base64Pcm16k, mimeType: 'audio/pcm;rate=16000' },
                });
              } catch {}
            }
          },
          onMicLevel: (lvl) => {
            if (isMountedRef.current) setMicLevel(lvl);
          },
          onSpeakingChange: (speaking) => {
            if (isMountedRef.current) setIsSpeaking(speaking);
          },
        });
        audioEngineRef.current = engine;
        engine.setMicMuted(isMicMuted);
        engine.setSpeakerMuted(isSpeakerMuted);
        await engine.initOutput();

        // 2. Otwórz kamerę + mikrofon
        const stream = await ensureMediaStream(targetFacing);

        // 3. Pobierz jednorazowy Ephemeral Token z backendu KeepGoals
        const tokenResp = await fetchLiveToken();
        const serverLimitSec =
          typeof tokenResp.max_duration_seconds === 'number' && tokenResp.max_duration_seconds > 0
            ? tokenResp.max_duration_seconds
            : null;
        maxDurationSecRef.current = serverLimitSec;
        if (!isReconnect) {
          autoLimitTriggeredRef.current = false;
        }
        if (isMountedRef.current) {
          setMaxDurationSec(serverLimitSec);
        }

        // 4. Połącz z Gemini 4 Live (v1beta + ciasna kompresja okna dla oszczędności kosztów)
        const ai = new GoogleGenAI({
          httpOptions: { apiVersion: 'v1beta' },
          apiKey: tokenResp.token,
        });

        const liveConfig: Record<string, any> = {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Orus' },
            },
          },
          systemInstruction: {
            parts: [
              {
                text: buildInspectionSystemInstruction(
                  checklistRef.current,
                  propertyLabel,
                  inspectionType,
                  hintsModeRef.current
                ),
              },
            ],
          },
          tools: [{ functionDeclarations: INSPECTION_TOOL_DECLARATIONS }],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          // Optymalizacja kosztu #1: agresywne okno przesuwne (20k trigger -> 8k target)
          contextWindowCompression: {
            triggerTokens: '20000',
            slidingWindow: { targetTokens: '8000' },
          },
          sessionResumption: resumptionHandleRef.current
            ? { handle: resumptionHandleRef.current }
            : {},
        };

        if (proactiveVideo) {
          liveConfig.proactivity = { proactiveVideo: true };
        }

        let sessionRefLocal: Session | null = null;

        const session = await ai.live.connect({
          model: tokenResp.model || 'gemini-4-live',
          config: liveConfig,
          callbacks: {
            onopen: () => {
              console.info('[Gemini 4 Live] WebSocket otwarty');
            },
            onmessage: (message: LiveServerMessage) => {
              if (!isMountedRef.current) return;

              if (message.setupComplete) {
                setConnState('live');
              }

              // Optymalizacja kosztu #4: zliczanie zużycia tokenów i kosztu na żywo
              if (message.usageMetadata) {
                const delta = computeTurnCostUsd(message.usageMetadata);
                if (delta.inputTokens > 0 || delta.outputTokens > 0) {
                  setUsageSummary((prev) => {
                    const input_tokens = prev.input_tokens + delta.inputTokens;
                    const output_tokens = prev.output_tokens + delta.outputTokens;
                    const estimated_cost_usd = prev.estimated_cost_usd + delta.costUsd;
                    return {
                      input_tokens,
                      output_tokens,
                      total_tokens: input_tokens + output_tokens,
                      estimated_cost_usd,
                      estimated_cost_pln: estimated_cost_usd * USD_TO_PLN,
                    };
                  });
                }
              }

              // Zapamiętuj token wznowienia sesji
              if (message.sessionResumptionUpdate) {
                const upd = message.sessionResumptionUpdate;
                if (upd.resumable && upd.newHandle) {
                  resumptionHandleRef.current = upd.newHandle;
                }
              }

              // GoAway -> płynne wznowienie sesji
              if (message.goAway) {
                console.info('[Gemini 4 Live] Otrzymano GoAway, wznawianie sesji...', message.goAway);
                showToast('Płynne przedłużanie sesji Gemini Live...');
                window.setTimeout(() => {
                  if (!isClosingRef.current && isMountedRef.current) {
                    startLiveSession({ isReconnect: true });
                  }
                }, 400);
                return;
              }

              if (message.toolCall?.functionCalls?.length && sessionRefLocal) {
                void handleToolCalls(sessionRefLocal, message);
              }

              const content = message.serverContent;
              if (content) {
                if (content.interrupted) {
                  audioEngineRef.current?.clearPlaybackQueue();
                  flushDraftTranscripts('assistant');
                }

                if (content.modelTurn?.parts) {
                  for (const part of content.modelTurn.parts) {
                    if (part.inlineData?.data) {
                      audioEngineRef.current?.enqueuePcm24k(part.inlineData.data);
                    }
                  }
                }

                if (content.inputTranscription?.text) {
                  if (aiDraftRef.current.trim()) {
                    flushDraftTranscripts('assistant');
                  }
                  userDraftRef.current += content.inputTranscription.text;
                  setLiveUserSubtitle(userDraftRef.current.trim());
                }

                if (content.outputTranscription?.text) {
                  if (userDraftRef.current.trim()) {
                    flushDraftTranscripts('user');
                  }
                  aiDraftRef.current += content.outputTranscription.text;
                  setLiveAiSubtitle(aiDraftRef.current.trim());
                }

                if (content.turnComplete || content.generationComplete) {
                  flushDraftTranscripts('both');
                }
              }
            },
            onerror: (errEvent: ErrorEvent) => {
              console.error('[Gemini 4 Live] Błąd WebSocket:', errEvent);
              if (isMountedRef.current && !isClosingRef.current) {
                setErrorMsg(
                  errEvent?.message || 'Wystąpił błąd połączenia z Gemini 4 Live. Kliknij „Połącz ponownie”.'
                );
              }
            },
            onclose: (closeEvent: CloseEvent) => {
              console.info('[Gemini 4 Live] Połączenie zamknięte:', closeEvent.code, closeEvent.reason);
              if (!isMountedRef.current || isClosingRef.current) return;
              if (frameIntervalRef.current) {
                window.clearInterval(frameIntervalRef.current);
                frameIntervalRef.current = null;
              }
              setConnState('disconnected');
              if (closeEvent.code === 1008) {
                setErrorMsg(
                  'Sesja rozłączyła się z powodu bezczynności (120 s). Kliknij „Połącz ponownie”, aby kontynuować z zachowaniem pamięci przeglądu.'
                );
              } else if (closeEvent.code !== 1000) {
                setErrorMsg(
                  `Połączenie Gemini Live zostało przerwane (kod ${closeEvent.code}${closeEvent.reason ? `: ${closeEvent.reason}` : ''}).`
                );
              }
            },
          },
        });

        sessionRefLocal = session;
        sessionRef.current = session;
        setConnState('live');

        // 5. Uruchom ciągły streaming audio 16kHz PCM z mikrofonu
        await engine.startMicCapture(stream);

        // 6. Automatyczne nagrywanie archiwalnego wideo (kamera + miks mikrofonu i głosu AI)
        if (autoRecordVideo) {
          startArchiveRecording(stream, engine);
        }

        // Krótkie przywitanie głosowe AI zaraz po połączeniu (tylko dla nowej sesji)
        if (!isReconnect) {
          setIsHintsCardVisible(hintsModeRef.current !== 'off');
          setIsHintsCardCollapsed(false);
          try {
            session.sendRealtimeInput({
              text: 'Rozpoczynamy przegląd techniczny nieruchomości. Przywitaj się krótko jednym zdaniem i zapytaj od czego zaczynamy.',
            });
          } catch {}
        }

        // 7. Ciągły streaming klatek wideo do AI (0.5 fps + poszanowanie pauzy kamery dla AI)
        frameIntervalRef.current = window.setInterval(() => {
          if (!sessionRef.current || isCameraPausedRef.current) return;
          const b64 = captureVideoFrameBase64(768, 0.62);
          if (b64) {
            try {
              sessionRef.current.sendRealtimeInput({
                video: { data: b64, mimeType: 'image/jpeg' },
              });
            } catch {}
          }
        }, VIDEO_FRAME_INTERVAL_MS);

        // 8. Zegary sesji i nagrania archiwalnego
        if (!isReconnect) {
          setElapsedSec(0);
          setRecElapsedSec(0);
        }
        timerIntervalRef.current = window.setInterval(() => {
          if (!isMountedRef.current) return;
          setElapsedSec((prev) => {
            const next = prev + 1;
            const limit = maxDurationSecRef.current;
            if (limit && next === limit - 60) {
              showToast('Pozostała 1 minuta sesji Live dla Twojego planu.');
            }
            if (limit && next >= limit && !autoLimitTriggeredRef.current) {
              autoLimitTriggeredRef.current = true;
              showToast('Osiągnięto maksymalny czas sesji Live — zapisywanie protokołu...');
              window.setTimeout(() => {
                handleSaveReportRef.current?.();
              }, 300);
            }
            return next;
          });
          if (recStateRef.current === 'recording') {
            setRecElapsedSec((prev) => prev + 1);
          }
        }, 1000);
      } catch (err: any) {
        console.error('[Gemini 4 Live] Nie udało się uruchomić sesji:', err);
        teardownLiveSession(false, isReconnect);
        if (isMountedRef.current) {
          setConnState('error');
          setErrorMsg(err?.message || 'Nie udało się uruchomić sesji Gemini 4 Live.');
        }
      }
    },
    [
      autoRecordVideo,
      captureVideoFrameBase64,
      ensureMediaStream,
      facingMode,
      flushDraftTranscripts,
      handleToolCalls,
      isMicMuted,
      isSpeakerMuted,
      proactiveVideo,
      propertyLabel,
      showToast,
      startArchiveRecording,
      stopArchiveRecordingAndCollectBlob,
      teardownLiveSession,
    ]
  );

  // ─── Ręczne zdjęcie dowodowe w trakcie sesji Live ────────────────────────
  const handleManualPhoto = async () => {
    triggerShutterFeedback();
    try {
      const blob = await captureVideoBlob(1600, 0.9);
      if (!blob) {
        showToast('Kamera jeszcze się uruchamia — spróbuj za sekundę.');
        return;
      }
      // Synchronizacja czasowa: preferujemy dokładny timecode aktywnego nagrania wideo (recElapsedSec)
      // zamiast ogólnego zegara sesji (który uwzględnia pauzy i czas przed startem nagrywania).
      const syncSec = recState === 'recording' || recElapsedSec > 0 ? recElapsedSec : elapsedSec;
      const syncTimecode = formatDuration(syncSec);
      const caption = `Zdjęcie z przeglądu (${syncTimecode})`;
      const uploaded = await uploadLiveInspectionPhoto(blob, caption);
      const item: LiveEvidencePhotoPayload = {
        id: `ph_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        caption,
        url: uploaded.url,
        timestamp: syncTimecode,
      };
      setPhotos((prev) => [item, ...prev]);
      showToast(`Zapisano zdjęcie dowodowe (${syncTimecode})`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Nie udało się zapisać zdjęcia dowodowego.');
    }
  };

  // ─── Ręczna wiadomość tekstowa do aktywnej sesji Live ────────────────────
  const handleSendText = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const text = inputText.trim();
    if (!text || !sessionRef.current) return;
    setInputText('');
    setTranscript((prev) => [...prev, { role: 'user', text, time: nowTimeStr() }]);
    setLiveUserSubtitle(text);
    try {
      sessionRef.current.sendRealtimeInput({ text });
    } catch (err) {
      console.warn('Nie udało się wysłać tekstu do Live API:', err);
    }
  };

  // ─── Przełączenie kamery przód/tył podczas sesji ─────────────────────────
  const handleFlipCamera = async () => {
    const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextFacing);
    if (connState === 'live' || connState === 'reconnecting') {
      try {
        const wasRecording = recStateRef.current === 'recording';
        if (wasRecording || recStateRef.current === 'paused') {
          await stopArchiveRecordingAndCollectBlob();
        }
        const newStream = await ensureMediaStream(nextFacing);
        if (audioEngineRef.current) {
          await audioEngineRef.current.startMicCapture(newStream);
        }
        if (wasRecording) {
          startArchiveRecording(newStream, audioEngineRef.current);
        }
      } catch (err: any) {
        setErrorMsg(err?.message || 'Nie udało się przełączyć kamery.');
      }
    }
  };

  // ─── Wyciszanie mikrofonu / głośnika / pauza kamery dla AI ───────────────
  const toggleMicMute = () => {
    const next = !isMicMuted;
    setIsMicMuted(next);
    audioEngineRef.current?.setMicMuted(next);
    if (next && sessionRef.current) {
      try {
        sessionRef.current.sendRealtimeInput({ audioStreamEnd: true });
      } catch {}
    }
  };

  const toggleSpeakerMute = () => {
    const next = !isSpeakerMuted;
    setIsSpeakerMuted(next);
    audioEngineRef.current?.setSpeakerMuted(next);
  };

  const toggleCameraForAI = () => {
    const next = !isCameraPausedForAI;
    setIsCameraPausedForAI(next);
    showToast(
      next
        ? 'Wideo dla AI wstrzymane (oszczędzanie tokenów)'
        : 'Wznowiono podgląd kamery dla AI (0,5 fps)'
    );
  };

  // ─── Ręczne odhaczanie punktu checklisty i obsługa podpowiedzi strefowych ─
  const cycleChecklistStatus = (itemId: string) => {
    const order: LiveChecklistItemPayload['status'][] = ['pending', 'ok', 'issue', 'na'];
    setChecklist((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;
        const nextIdx = (order.indexOf(item.status) + 1) % order.length;
        return { ...item, status: order[nextIdx] };
      })
    );
  };

  const toggleSubItemChecked = (checklistItemId: string, subItemId: string) => {
    setCheckedSubItems((prev) => {
      const current = new Set(prev[checklistItemId] || []);
      if (current.has(subItemId)) current.delete(subItemId);
      else current.add(subItemId);
      return { ...prev, [checklistItemId]: Array.from(current) };
    });
  };

  const selectManualInspectionZone = (item: LiveChecklistItemPayload) => {
    const subs = getSubItemsForChecklistId(item.id);
    setActiveZone({
      checklistItemId: item.id,
      detectedLocation: item.section,
      priorityHints: subs.slice(0, 3).map((s) => s.label),
      updatedAt: nowTimeStr(),
    });
    if (hintsMode === 'off') {
      setHintsMode('hud_only');
    }
    setIsHintsCardVisible(true);
    setIsHintsCardCollapsed(false);
    setActiveDrawer('none');
    showToast(`Aktywna strefa: ${item.section}`);

    if (sessionRef.current && connState === 'live') {
      try {
        sessionRef.current.sendRealtimeInput({
          text:
            hintsModeRef.current === 'voice_and_hud'
              ? `Przechodzimy do strefy „${item.section}” (${item.label}). Podpowiedz krótko 1 zdaniem, na co najważniejszego zwrócić tu uwagę.`
              : `Informacja kontekstowa (nie odpowiadaj głosem, chyba że zapytam): użytkownik przełączył aktywną strefę przeglądu na „${item.section}” (id="${item.id}").`,
        });
      } catch {}
    }
  };

  const handleAskHintsHere = () => {
    if (!sessionRef.current || connState !== 'live') return;
    if (!isHintsCardVisible) setIsHintsCardVisible(true);
    setIsHintsCardCollapsed(false);
    const pendingList = checklistRef.current
      .filter((c) => c.status === 'pending')
      .map((c) => c.section)
      .slice(0, 4)
      .join(', ');
    try {
      sessionRef.current.sendRealtimeInput({
        text: `Spójrz na bieżący kadr z kamery. Rozpoznaj gdzie teraz jestem, wywołaj set_active_inspection_zone i krótko podpowiedz, jakie najważniejsze elementy powinienem tu sprawdzić dla kompletności przeglądu.${
          pendingList ? ` Niesprawdzone sekcje: ${pendingList}.` : ''
        }`,
      });
      showToast('Pytam Gemini o podpowiedzi dla tego miejsca...');
    } catch {}
  };

  const handleMarkActiveZoneStatus = (itemId: string, nextStatus: 'ok' | 'issue') => {
    const targetItem = checklistRef.current.find((c) => c.id === itemId);
    setChecklist((prev) =>
      prev.map((item) => (item.id === itemId ? { ...item, status: nextStatus } : item))
    );
    showToast(
      nextStatus === 'ok'
        ? `Oznaczono jako OK: ${targetItem?.section || itemId}`
        : `Oznaczono z uwagami: ${targetItem?.section || itemId}`
    );
    if (sessionRef.current && connState === 'live' && targetItem) {
      try {
        sessionRef.current.sendRealtimeInput({
          text: `Użytkownik oznaczył punkt checklisty „${targetItem.section}” (id="${itemId}") jako ${
            nextStatus === 'ok' ? 'OK (bez uwag)' : 'UWAGI'
          }. Przyjmij do wiadomości krótko lub milcząco.`,
        });
      } catch {}
    }
  };

  const toggleLiveHintsOverlay = () => {
    if (!isHintsCardVisible) {
      if (hintsMode === 'off') setHintsMode('hud_only');
      setIsHintsCardVisible(true);
      setIsHintsCardCollapsed(false);
      showToast('Podpowiedzi kompletności na ekranie: WŁ.');
    } else {
      setIsHintsCardVisible(false);
      showToast('Ukryto kartę podpowiedzi (możesz włączyć w każdej chwili)');
    }
  };

  const toggleVoiceHintsInSession = () => {
    const nextMode: LiveHintsMode = hintsMode === 'voice_and_hud' ? 'hud_only' : 'voice_and_hud';
    setHintsMode(nextMode);
    showToast(
      nextMode === 'voice_and_hud'
        ? 'Podpowiedzi głosowe kompletności: WŁ.'
        : 'Tryb cichy: podpowiedzi tylko na ekranie'
    );
    if (sessionRef.current && connState === 'live') {
      try {
        sessionRef.current.sendRealtimeInput({
          text:
            nextMode === 'voice_and_hud'
              ? 'Zmiana ustawienia: włączono krótkie głosowe przypomnienia o brakujących elementach w bieżącej strefie (1 zdanie w przerwie rozmowy).'
              : 'Zmiana ustawienia: przełączono na tryb cichy podpowiedzi. Wywołuj set_active_inspection_zone na ekranie, ale nie przerywaj głosem przypomnieniami, chyba że wyraźnie zapytam.',
        });
      } catch {}
    }
  };

  // ─── Zakończenie sesji, paczkowany upload archiwum wideo i zapis Protokołu ─
  const handleDownloadFailedVideo = () => {
    if (!failedVideoBlob) return;
    const cleanMime = (failedVideoBlob.type || 'video/mp4').split(';')[0].trim();
    const ext = cleanMime.includes('webm') ? 'webm' : cleanMime.includes('quicktime') ? 'mov' : 'mp4';
    const url = URL.createObjectURL(failedVideoBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `keepgoals_przeglad_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    showToast('Pobrano kopię wideo na urządzenie');
  };

  const handleSaveReport = async (opts?: { skipVideoUpload?: boolean; retryBlob?: Blob | null }) => {
    const skipVideoUpload = Boolean(opts?.skipVideoUpload);
    setIsSavingReport(true);
    setUploadProgressPercent(null);
    setFailedVideoError(null);
    setErrorMsg(null);
    isClosingRef.current = true;
    flushDraftTranscripts('both');

    let archiveBlob: Blob | null = opts?.retryBlob ?? failedVideoBlob ?? null;
    if (!archiveBlob && !skipVideoUpload) {
      setSavingStatusText('Zamykanie nagrania wideo...');
      try {
        archiveBlob = await stopArchiveRecordingAndCollectBlob();
      } catch (recErr) {
        console.warn('Ostrzeżenie podczas finalizacji archiwum wideo:', recErr);
      }
    }

    teardownLiveSession(false, false);

    try {
      let mediaUrl: string | undefined;
      let mediaType: string | undefined;

      if (!skipVideoUpload && archiveBlob && archiveBlob.size > 0) {
        const sizeMb = (archiveBlob.size / (1024 * 1024)).toFixed(1);
        setUploadProgressPercent(0);
        setSavingStatusText(`Wysyłanie archiwum wideo (${sizeMb} MB): 0%...`);
        try {
          const uploadedVideo = await uploadLiveArchiveVideo(archiveBlob, (prog) => {
            if (!isMountedRef.current) return;
            setUploadProgressPercent(prog.percent);
            setSavingStatusText(
              `Wysyłanie wideo (${sizeMb} MB): ${prog.percent}% (paczka ${prog.chunkIndex}/${prog.totalChunks})`
            );
          });
          mediaUrl = uploadedVideo.media_url;
          mediaType = uploadedVideo.media_type;
          setFailedVideoBlob(null);
        } catch (vidErr: any) {
          console.error('Błąd uploadu archiwalnego wideo:', vidErr);
          // NIE tracimy nagrania wideo — zatrzymujemy zamykanie i dajemy użytkownikowi wybór (ponów / pobierz / zapisz bez wideo)
          setFailedVideoBlob(archiveBlob);
          setFailedVideoError(
            vidErr?.message || 'Przerwane połączenie podczas wysyłania wideo do chmury.'
          );
          setUploadProgressPercent(null);
          setIsSavingReport(false);
          return;
        }
      }

      setUploadProgressPercent(null);
      setSavingStatusText('Zapisywanie protokołu...');

      const finalTranscript: LiveTranscriptTurnPayload[] = [...transcript];
      if (userDraftRef.current.trim()) {
        finalTranscript.push({
          role: 'user',
          text: userDraftRef.current.trim(),
          time: nowTimeStr(),
        });
      }
      if (aiDraftRef.current.trim()) {
        finalTranscript.push({
          role: 'assistant',
          text: aiDraftRef.current.trim(),
          time: nowTimeStr(),
        });
      }

      const enrichedChecklist = checklist.map((item) => {
        const checkedIds = checkedSubItems[item.id] || [];
        if (checkedIds.length === 0) return item;
        const subLabels = getSubItemsForChecklistId(item.id)
          .filter((s) => checkedIds.includes(s.id))
          .map((s) => s.label);
        if (subLabels.length === 0) return item;
        const suffix = `Sprawdzone elementy: ${subLabels.join('; ')}`;
        const existingNotes = (item.notes || '').trim();
        const mergedNotes = existingNotes
          ? existingNotes.includes('Sprawdzone elementy:')
            ? existingNotes
            : `${existingNotes} | ${suffix}`
          : suffix;
        return {
          ...item,
          status: item.status === 'pending' ? 'ok' : item.status,
          notes: mergedNotes,
        };
      });

      await saveLiveInspectionReport({
        property_label: propertyLabel.trim(),
        inspection_type: inspectionType,
        checklist: enrichedChecklist,
        defects,
        photos,
        transcript: finalTranscript,
        duration_seconds: elapsedSec,
        is_real_estate: markAsRealEstate,
        media_url: mediaUrl,
        media_type: mediaType,
        usage_summary: usageSummary.total_tokens > 0 ? usageSummary : undefined,
      });

      // Reset stanu na następną sesję
      setChecklist(cloneDefaultChecklist(inspectionType));
      setActiveZone(null);
      setCheckedSubItems({});
      setFailedVideoBlob(null);
      setFailedVideoError(null);
      setUploadProgressPercent(null);
      setDefects([]);
      setPhotos([]);
      setTranscript([]);
      setPropertyLabel('');
      setElapsedSec(0);
      setRecElapsedSec(0);
      completedVideoBlobsRef.current = [];
      resumptionHandleRef.current = null;

      onReportCreated?.();
      onClose();
    } catch (err: any) {
      console.error('Błąd zapisywania protokołu przeglądu:', err);
      setErrorMsg(err?.message || 'Nie udało się zapisać protokołu przeglądu.');
    } finally {
      setIsSavingReport(false);
    }
  };

  handleSaveReportRef.current = () => {
    void handleSaveReport();
  };

  const handleClose = () => {
    if (
      (defects.length > 0 ||
        photos.length > 0 ||
        transcript.length > 2 ||
        recElapsedSec > 5) &&
      !window.confirm('Zamknąć przegląd bez zapisywania protokołu i nagrania wideo?')
    ) {
      return;
    }
    isClosingRef.current = true;
    teardownLiveSession(false, false);
    onClose();
  };

  if (!isOpen) return null;

  const checkedCount = checklist.filter((c) => c.status !== 'pending').length;
  const pendingCount = checklist.length - checkedCount;
  const completenessPercent =
    checklist.length > 0 ? Math.round((checkedCount / checklist.length) * 100) : 0;
  const totalEvidenceCount = defects.length + photos.length;
  const activeZoneItem = activeZone
    ? checklist.find((c) => c.id === activeZone.checklistItemId) || null
    : null;
  const activeZoneSubItems = activeZone
    ? getSubItemsForChecklistId(activeZone.checklistItemId)
    : [];
  const activeZoneCheckedIds = activeZone
    ? checkedSubItems[activeZone.checklistItemId] || []
    : [];

  return (
    <div className="fixed inset-0 h-[100dvh] z-[120] bg-black flex flex-col justify-between overflow-hidden font-sans text-white select-none">
      {/* ── Pasek górny ──────────────────────────────────────────────────────── */}
      <div className="relative z-30 shrink-0 px-3 sm:px-4 pt-3 pb-2 bg-gradient-to-b from-black/90 via-black/65 to-transparent flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              connState === 'live'
                ? 'bg-emerald-400 animate-pulse'
                : connState === 'connecting' || connState === 'reconnecting'
                  ? 'bg-amber-400 animate-ping'
                  : 'bg-slate-400'
            }`}
          />
          <div className="min-w-0">
            <div className="text-xs font-extrabold uppercase tracking-wider text-emerald-400 flex flex-wrap items-center gap-1.5">
              <span>Live</span>
              {connState === 'live' && (
                <span
                  className={`font-mono text-[11px] px-1.5 py-0.5 rounded ${
                    maxDurationSec && maxDurationSec - elapsedSec <= 60
                      ? 'bg-rose-600/90 text-white font-bold'
                      : 'text-white/85 bg-white/10'
                  }`}
                  title={
                    maxDurationSec
                      ? `Limit czasu sesji dla planu: ${formatDuration(maxDurationSec)}`
                      : undefined
                  }
                >
                  {formatDuration(elapsedSec)}
                  {maxDurationSec ? ` / ${formatDuration(maxDurationSec)}` : ''}
                </span>
              )}
              {/* Wskaźnik archiwalnego nagrania REC / PAUZA */}
              {recState !== 'idle' && (
                <span
                  className={`font-mono text-[10px] px-1.5 py-0.5 rounded font-bold flex items-center gap-1 ${
                    recState === 'recording'
                      ? 'bg-rose-600/90 text-white'
                      : 'bg-amber-500/85 text-slate-950'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      recState === 'recording' ? 'bg-white animate-pulse' : 'bg-slate-950'
                    }`}
                  />
                  {recState === 'recording' ? 'REC' : 'PAUZA'} {formatDuration(recElapsedSec)}
                </span>
              )}
              {/* Licznik kosztu i tokenów na żywo */}
              {connState !== 'setup' && (
                <span
                  title={`Tokeny: ${usageSummary.total_tokens.toLocaleString('pl-PL')} (we: ${usageSummary.input_tokens.toLocaleString('pl-PL')} / wy: ${usageSummary.output_tokens.toLocaleString('pl-PL')})`}
                  className="font-mono text-[10px] text-amber-200 bg-amber-950/70 border border-amber-500/40 px-1.5 py-0.5 rounded flex items-center gap-1"
                >
                  <Coins className="w-3 h-3 text-amber-400" />
                  ~{usageSummary.estimated_cost_pln.toFixed(2)} zł
                </span>
              )}
            </div>
            {propertyLabel.trim() && (
              <div className="text-[11px] text-slate-300 truncate">{propertyLabel}</div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {connState !== 'setup' && (
            <>
              <button
                type="button"
                onClick={toggleLiveHintsOverlay}
                className={`px-2 py-1.5 rounded-full text-xs font-bold flex items-center gap-1 backdrop-blur-md transition-all ${
                  isHintsCardVisible
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-white/15 text-white hover:bg-white/25'
                }`}
                title={
                  isHintsCardVisible
                    ? 'Ukryj kontekstowe podpowiedzi strefowe'
                    : 'Pokaż kontekstowe podpowiedzi strefowe'
                }
              >
                <Lightbulb className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Podpowiedzi</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setActiveDrawer((d) => (d === 'checklist' ? 'none' : 'checklist'))
                }
                className={`px-2 py-1.5 rounded-full text-xs font-bold flex items-center gap-1 backdrop-blur-md transition-all ${
                  activeDrawer === 'checklist'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'bg-white/15 text-white hover:bg-white/25'
                }`}
                title="Checklista przeglądu"
              >
                <ClipboardCheck className="w-3.5 h-3.5" />
                <span>
                  {checkedCount}/{checklist.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setActiveDrawer((d) => (d === 'defects' ? 'none' : 'defects'))
                }
                className={`px-2 py-1.5 rounded-full text-xs font-bold flex items-center gap-1 backdrop-blur-md transition-all ${
                  activeDrawer === 'defects'
                    ? 'bg-rose-500 text-white'
                    : defects.length > 0
                      ? 'bg-rose-600/80 text-white'
                      : 'bg-white/15 text-white hover:bg-white/25'
                }`}
                title="Usterki i zdjęcia dowodowe"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>{totalEvidenceCount}</span>
              </button>

              <button
                type="button"
                onClick={handleFlipCamera}
                className="p-2 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md transition-all active:scale-95"
                title="Przełącz kamerę"
              >
                <RefreshCw className="w-4 h-4 text-white" />
              </button>

              <button
                type="button"
                onClick={toggleSpeakerMute}
                className={`p-2 rounded-full backdrop-blur-md transition-all active:scale-95 ${
                  isSpeakerMuted ? 'bg-rose-500/40 text-rose-200' : 'bg-white/15 text-white'
                }`}
                title={isSpeakerMuted ? 'Włącz głos AI' : 'Wycisz głos AI'}
              >
                {isSpeakerMuted ? (
                  <VolumeX className="w-4 h-4" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleClose}
            className="p-2 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md text-white transition-all active:scale-95"
            title="Zamknij"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* ── Główny podgląd kamery lub ekran startowy ────────────────────────── */}
      <div className="relative flex-1 min-h-0 w-full bg-slate-950 flex items-center justify-center overflow-hidden">
        <video
          ref={(el) => {
            videoRef.current = el;
            if (el && streamRef.current && el.srcObject !== streamRef.current) {
              el.srcObject = streamRef.current;
              el.play().catch(() => {});
            }
          }}
          playsInline
          autoPlay
          muted
          className={`absolute inset-0 w-full h-full object-cover ${
            connState === 'setup' ? 'opacity-20' : 'opacity-100'
          }`}
        />

        {/* Błysk migawki przy zapisie zdjęcia */}
        {isShutterFlash && (
          <div className="absolute inset-0 bg-white/85 z-40 pointer-events-none" />
        )}

        {/* Ekran startowy */}
        {connState === 'setup' && (
          <div className="relative z-20 w-full max-w-md mx-4 bg-slate-900/95 border border-emerald-500/30 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4 backdrop-blur-xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center shadow-lg shrink-0">
                <Radio className="w-5 h-5 text-white" />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-white">
                  Przegląd Techniczny Live
                </h2>
                <p className="text-xs text-emerald-300 font-medium">
                  Gemini 4 Live • Głos + Wideo 0,5 fps • Tryb oszczędny
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Rodzaj przeglądu (Prawo budowlane — art. 62)
                </label>
                <div className="grid grid-cols-1 gap-1.5">
                  {INSPECTION_PROTOCOL_LIST.map((proto) => {
                    const isSelected = inspectionType === proto.id;
                    return (
                      <button
                        key={proto.id}
                        type="button"
                        onClick={() => {
                          setInspectionType(proto.id);
                          setChecklist(cloneDefaultChecklist(proto.id));
                        }}
                        className={`w-full text-left px-3 py-2 rounded-xl border transition-all flex items-center justify-between gap-2 ${
                          isSelected
                            ? 'bg-emerald-500/15 border-emerald-400 text-white shadow-sm'
                            : 'bg-slate-800/70 border-slate-700/80 text-slate-300 hover:border-slate-600'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold leading-snug truncate">
                            {proto.label}
                          </div>
                          <div className="text-[10px] text-slate-400 truncate">
                            {proto.legalBasis}
                          </div>
                        </div>
                        <span
                          className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-md shrink-0 ${
                            isSelected
                              ? 'bg-emerald-500 text-slate-950'
                              : 'bg-slate-700/80 text-slate-300'
                          }`}
                        >
                          {proto.cycle}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1.5 text-[10px] text-emerald-300/90">
                  Checklista załadowana dla: <strong>{getProtocolMeta(inspectionType).shortLabel}</strong> (
                  {checklist.length} pkt)
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Adres lub nazwa nieruchomości (opcjonalnie)
                </label>
                <input
                  type="text"
                  value={propertyLabel}
                  onChange={(e) => setPropertyLabel(e.target.value)}
                  placeholder="np. Gliwice, ul. Ordona 5/34"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-sm text-white placeholder-slate-400 focus:outline-none focus:border-emerald-400 select-text"
                />
              </div>

              <button
                type="button"
                onClick={() => setAutoRecordVideo((v) => !v)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-xs font-semibold transition-all ${
                  autoRecordVideo
                    ? 'bg-rose-950/60 border-rose-500/50 text-rose-100'
                    : 'bg-slate-800/70 border-slate-700 text-slate-400'
                }`}
              >
                <span className="flex items-center gap-2 text-left">
                  <Video className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>Automatyczne nagrywanie wideo (archiwum + pauza)</span>
                </span>
                <span className="font-bold shrink-0 ml-2">{autoRecordVideo ? 'WŁ.' : 'WYŁ.'}</span>
              </button>

              <button
                type="button"
                onClick={() => setProactiveVideo((v) => !v)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-xs font-semibold transition-all ${
                  proactiveVideo
                    ? 'bg-emerald-950/70 border-emerald-500/50 text-emerald-200'
                    : 'bg-slate-800/70 border-slate-700 text-slate-400'
                }`}
              >
                <span className="flex items-center gap-2 text-left">
                  {proactiveVideo ? (
                    <Eye className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <EyeOff className="w-4 h-4 shrink-0" />
                  )}
                  <span>Proactive Video (AI sam zgłasza usterki z kadru)</span>
                </span>
                <span className="font-bold shrink-0 ml-2">{proactiveVideo ? 'WŁ.' : 'WYŁ.'}</span>
              </button>

              {/* Opcjonalny Asystent Kompletności i Podpowiedzi Strefowych */}
              <div className="rounded-xl border border-amber-500/35 bg-amber-950/25 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-bold text-amber-200">
                    <Lightbulb className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>Podpowiedzi kompletności (opcjonalne)</span>
                  </span>
                </div>
                <p className="text-[10px] text-slate-300 leading-snug">
                  AI rozpoznaje miejsce na kamerze (np. dach, komin, balkon) i przypomina, co tu sprawdzić (np. obróbki blacharskie, rynny).
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['voice_and_hud', 'Ekran + głos'],
                      ['hud_only', 'Tylko ekran'],
                      ['off', 'Wyłączone'],
                    ] as [LiveHintsMode, string][]
                  ).map(([modeVal, modeLabel]) => (
                    <button
                      key={modeVal}
                      type="button"
                      onClick={() => {
                        setHintsMode(modeVal);
                        setIsHintsCardVisible(modeVal !== 'off');
                      }}
                      className={`py-1.5 px-2 rounded-lg text-[11px] font-bold border transition-all ${
                        hintsMode === modeVal
                          ? 'bg-amber-400 border-amber-300 text-slate-950 shadow-sm'
                          : 'bg-slate-900/70 border-slate-700 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      {modeLabel}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setMarkAsRealEstate((v) => !v)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-xs font-semibold transition-all ${
                  markAsRealEstate
                    ? 'bg-blue-950/70 border-blue-500/50 text-blue-200'
                    : 'bg-slate-800/70 border-slate-700 text-slate-400'
                }`}
              >
                <span className="flex items-center gap-2 text-left">
                  <Building2 className="w-4 h-4 text-blue-400 shrink-0" />
                  <span>Oznacz protokół jako Nieruchomość (do AgentOS)</span>
                </span>
                <span className="font-bold shrink-0 ml-2">{markAsRealEstate ? 'TAK' : 'NIE'}</span>
              </button>
            </div>

            <div className="text-[11px] text-slate-400 leading-relaxed bg-slate-800/60 rounded-xl p-3 border border-slate-700/60">
              Włączona kompresja okna (8k–20k tok.) i wideo 0,5 fps zmniejszają koszt sesji o ok.
              50–60%. Nagranie archiwalne zapisze się w chmurze z głosem Twoim i AI — możesz je w
              dowolnej chwili pauzować.
            </div>

            <button
              type="button"
              onClick={() => startLiveSession({ isReconnect: false })}
              className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-slate-950 font-extrabold text-sm shadow-xl active:scale-95 transition-all flex items-center justify-center gap-2"
            >
              <Radio className="w-4 h-4" />
              <span>Rozpocznij przegląd Gemini 4 Live</span>
            </button>
          </div>
        )}

        {/* Stan łączenia lub zapisywania raportu/wideo */}
        {(connState === 'connecting' || connState === 'reconnecting' || isSavingReport) && (
          <div className="relative z-40 w-72 max-w-[90vw] flex flex-col items-center gap-3 bg-black/85 backdrop-blur-md px-6 py-5 rounded-3xl border border-emerald-500/30">
            <Loader2 className="w-8 h-8 text-emerald-400 animate-spin" />
            <span className="text-xs sm:text-sm font-bold text-white text-center leading-snug">
              {isSavingReport
                ? savingStatusText
                : connState === 'reconnecting'
                  ? 'Wznawianie połączenia Gemini 4 Live...'
                  : 'Łączenie z Gemini 4 Live...'}
            </span>
            {isSavingReport && uploadProgressPercent !== null && (
              <div className="w-full space-y-1">
                <div className="w-full h-2 rounded-full bg-white/15 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-500 to-teal-300 transition-all duration-200"
                    style={{ width: `${uploadProgressPercent}%` }}
                  />
                </div>
                <div className="text-[10px] text-slate-300 text-center">
                  Nie zamykaj przeglądarki — wysyłanie w paczkach po 4 MB
                </div>
              </div>
            )}
          </div>
        )}

        {/* Ekran ratowania wideo po przerwaniu połączenia (np. w garażu / piwnicy) */}
        {failedVideoBlob && !isSavingReport && (
          <div className="relative z-40 max-w-sm mx-4 bg-slate-900/95 border border-amber-400/50 rounded-3xl p-5 text-center space-y-3.5 backdrop-blur-xl shadow-2xl">
            <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto" />
            <div className="space-y-1">
              <h3 className="text-sm font-extrabold text-white">
                Nie udało się wysłać wideo ({(failedVideoBlob.size / (1024 * 1024)).toFixed(1)} MB)
              </h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                {failedVideoError || 'Połączenie zostało przerwane.'} Nagranie jest nadal bezpieczne w pamięci przeglądarki.
              </p>
            </div>
            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleSaveReport({ retryBlob: failedVideoBlob })}
                className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Spróbuj wysłać wideo ponownie</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadFailedVideo}
                className="w-full py-2.5 px-4 rounded-xl bg-blue-600/90 hover:bg-blue-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
              >
                <Download className="w-4 h-4" />
                <span>Zapisz kopię wideo na urządzenie</span>
              </button>
              <button
                type="button"
                onClick={() => handleSaveReport({ skipVideoUpload: true })}
                className="w-full py-2 px-4 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 text-xs font-semibold transition-colors"
              >
                Zapisz sam protokół ze zdjęciami (bez wideo)
              </button>
            </div>
          </div>
        )}

        {/* Stan rozłączenia lub błędu */}
        {(connState === 'disconnected' || connState === 'error') && !isSavingReport && !failedVideoBlob && (
          <div className="relative z-20 max-w-sm mx-4 bg-slate-900/95 border border-amber-500/40 rounded-3xl p-5 text-center space-y-3 backdrop-blur-xl">
            <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto" />
            <p className="text-xs text-slate-200 leading-relaxed">
              {errorMsg || 'Połączenie z Gemini 4 Live zostało zakończone.'}
            </p>
            <div className="flex gap-2 justify-center pt-1">
              <button
                type="button"
                onClick={() => startLiveSession({ isReconnect: true })}
                className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold"
              >
                Połącz ponownie
              </button>
              <button
                type="button"
                onClick={() => handleSaveReport()}
                disabled={isSavingReport}
                className="px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold"
              >
                Zapisz protokół
              </button>
            </div>
          </div>
        )}

        {/* Komunikat błędu na górze podczas aktywnej sesji */}
        {errorMsg && connState === 'live' && (
          <div className="absolute top-3 left-4 right-4 z-30 bg-rose-900/90 border border-rose-500 text-rose-100 px-3.5 py-2.5 rounded-2xl text-xs font-semibold backdrop-blur-md flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5"><AlertTriangle className="w-4 h-4 shrink-0" />{errorMsg}</span>
            <button type="button" onClick={() => setErrorMsg(null)}>
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Toast narzędzi AI / statusu nagrywania */}
        {toastMsg && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 max-w-[92%] bg-slate-900/90 border border-emerald-400/50 text-emerald-100 px-4 py-2 rounded-full text-xs font-bold shadow-xl backdrop-blur-md whitespace-nowrap overflow-hidden text-ellipsis">
            {toastMsg}
          </div>
        )}

        {/* ── Wspólna nakładka flex (góra: karta HUD, dół: status i napisy) — zero nakładania na iPhonie ── */}
        {connState === 'live' && activeDrawer === 'none' && !isSavingReport && !failedVideoBlob && (
          <div className="absolute inset-0 z-20 flex flex-col justify-between p-3 gap-2 pointer-events-none">
            {/* Górna strefa: baner pauzy kamery + opcjonalna karta HUD (automatycznie dopasowuje wysokość do dostępnego miejsca) */}
            <div className="min-h-0 flex-1 flex flex-col items-stretch sm:items-end gap-1.5 overflow-hidden">
              {isCameraPausedForAI && (
                <div className="self-center bg-amber-950/85 border border-amber-500/50 text-amber-200 px-3 py-1 rounded-full text-[11px] font-bold backdrop-blur-md flex items-center gap-1.5 shrink-0">
                  <VideoOff className="w-3.5 h-3.5 text-amber-400" />
                  <span>Kamera wstrzymana dla AI (tylko głos)</span>
                </div>
              )}

              {isHintsCardVisible && (
                <div className="pointer-events-auto w-full sm:w-[340px] max-h-full flex flex-col overflow-hidden">
                  {!activeZone ? (
                    <div className="bg-slate-950/80 backdrop-blur-md border border-amber-400/35 rounded-2xl px-3 py-2 shadow-xl flex items-center justify-between gap-2 shrink-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <Lightbulb className="w-4 h-4 text-amber-400 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-[11px] font-bold text-amber-100 truncate">
                            Asystent kompletności ({checkedCount}/{checklist.length})
                          </div>
                          <div className="text-[10px] text-slate-300 truncate">
                            Pokaż miejsce kamerą — podpowiem, co sprawdzić
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={handleAskHintsHere}
                          className="px-2.5 py-1 rounded-full bg-amber-400 hover:bg-amber-300 text-slate-950 text-[10px] font-extrabold transition-colors"
                          title="Zapytaj AI o podpowiedzi dla aktualnego kadru"
                        >
                          Co tu sprawdzić?
                        </button>
                        <button
                          type="button"
                          onClick={() => setIsHintsCardVisible(false)}
                          className="p-1 rounded-full text-slate-400 hover:text-white"
                          title="Ukryj kartę podpowiedzi"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ) : isHintsCardCollapsed ? (
                    <div className="bg-slate-950/80 backdrop-blur-md border border-emerald-400/40 rounded-full px-3 py-1.5 shadow-xl flex items-center justify-between gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setIsHintsCardCollapsed(false)}
                        className="flex items-center gap-1.5 min-w-0 flex-1 text-left"
                      >
                        <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span className="text-[11px] font-bold text-white truncate">
                          {activeZoneItem?.section || activeZone.detectedLocation}
                        </span>
                        {activeZoneSubItems.length > 0 && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 shrink-0">
                            {activeZoneCheckedIds.length}/{activeZoneSubItems.length}
                          </span>
                        )}
                        <ChevronDown className="w-3.5 h-3.5 text-slate-300 shrink-0 ml-auto" />
                      </button>
                      <button
                        type="button"
                        onClick={handleAskHintsHere}
                        className="px-2 py-0.5 rounded-full bg-amber-400/90 text-slate-950 text-[10px] font-extrabold shrink-0"
                        title="Zapytaj AI o podpowiedzi dla tego kadru"
                      >
                        Podpowiedz
                      </button>
                    </div>
                  ) : (
                    <div className="bg-slate-950/84 backdrop-blur-md border border-emerald-400/40 rounded-2xl shadow-2xl flex flex-col max-h-full overflow-hidden">
                      {/* Nagłówek strefy */}
                      <div className="px-3 py-1.5 bg-emerald-950/55 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-white truncate flex items-center gap-1.5">
                              <span className="truncate">
                                {activeZoneItem?.section || activeZone.detectedLocation}
                              </span>
                              {activeZoneSubItems.length > 0 && (
                                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-emerald-500/25 text-emerald-200 shrink-0">
                                  {activeZoneCheckedIds.length}/{activeZoneSubItems.length}
                                </span>
                              )}
                            </div>
                            {activeZone.detectedLocation &&
                              activeZone.detectedLocation !== activeZoneItem?.section && (
                                <div className="text-[10px] text-emerald-200/80 truncate">
                                  W kadrze: {activeZone.detectedLocation}
                                </div>
                              )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={toggleVoiceHintsInSession}
                            className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold border transition-colors ${
                              hintsMode === 'voice_and_hud'
                                ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200'
                                : 'bg-white/10 border-white/15 text-slate-300'
                            }`}
                            title={
                              hintsMode === 'voice_and_hud'
                                ? 'AI podpowiada także głosem (kliknij, aby przełączyć na tryb cichy)'
                                : 'Tryb cichy — tylko ekran (kliknij, aby włączyć głosowe podpowiedzi)'
                            }
                          >
                            {hintsMode === 'voice_and_hud' ? 'Głos WŁ' : 'Cichy'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setIsHintsCardCollapsed(true)}
                            className="p-1 rounded-full hover:bg-white/15 text-slate-300"
                            title="Zwiń do paska"
                          >
                            <ChevronUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setIsHintsCardVisible(false)}
                            className="p-1 rounded-full hover:bg-white/15 text-slate-300"
                            title="Ukryj podpowiedzi"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Przewijalna treść — elastycznie kurczy się na mniejszych ekranach bez nachodzenia na napisy */}
                      <div className="px-3 py-1.5 min-h-0 flex-1 overflow-y-auto space-y-1.5">
                        {activeZone.priorityHints.length > 0 && (
                          <div className="space-y-1">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1">
                              <Sparkles className="w-3 h-3" />
                              <span>Podpowiedź AI — sprawdź tutaj:</span>
                            </div>
                            <ul className="space-y-1">
                              {activeZone.priorityHints.map((hint, idx) => (
                                <li
                                  key={idx}
                                  className="text-[11px] leading-snug text-amber-100 bg-amber-500/10 border border-amber-400/20 rounded-lg px-2 py-1"
                                >
                                  • {hint}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {activeZoneSubItems.length > 0 && (
                          <div className="space-y-1 pt-1 border-t border-white/10">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                              Elementy w tej strefie (kliknij, aby odhaczyć):
                            </div>
                            <div className="space-y-1">
                              {activeZoneSubItems.map((sub) => {
                                const isChecked = activeZoneCheckedIds.includes(sub.id);
                                return (
                                  <button
                                    key={sub.id}
                                    type="button"
                                    onClick={() =>
                                      toggleSubItemChecked(activeZone.checklistItemId, sub.id)
                                    }
                                    className={`w-full text-left flex items-start gap-2 px-2 py-1 rounded-lg text-[11px] transition-all border ${
                                      isChecked
                                        ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200 line-through opacity-80'
                                        : 'bg-white/5 border-white/10 text-slate-100 hover:bg-white/10'
                                    }`}
                                  >
                                    <span
                                      className={`mt-0.5 w-3.5 h-3.5 rounded flex items-center justify-center shrink-0 border ${
                                        isChecked
                                          ? 'bg-emerald-500 border-emerald-400 text-slate-950'
                                          : 'border-slate-400'
                                      }`}
                                    >
                                      {isChecked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                                    </span>
                                    <span className="leading-snug">{sub.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Szybkie akcje na dole karty HUD (zawsze widoczne, niezasłonięte) */}
                      <div className="px-2.5 py-1.5 bg-black/50 border-t border-white/10 flex items-center justify-between gap-1 flex-wrap shrink-0">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              handleMarkActiveZoneStatus(activeZone.checklistItemId, 'ok')
                            }
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-extrabold transition-colors ${
                              activeZoneItem?.status === 'ok'
                                ? 'bg-emerald-500 text-slate-950'
                                : 'bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200'
                            }`}
                          >
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                            <span>Sekcja OK</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleMarkActiveZoneStatus(activeZone.checklistItemId, 'issue')
                            }
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-extrabold transition-colors ${
                              activeZoneItem?.status === 'issue'
                                ? 'bg-rose-500 text-white'
                                : 'bg-rose-500/20 hover:bg-rose-500/35 text-rose-200'
                            }`}
                          >
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            <span>Uwagi</span>
                          </button>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={handleAskHintsHere}
                            className="px-2 py-1 rounded-lg bg-amber-400/90 hover:bg-amber-300 text-slate-950 text-[10px] font-extrabold transition-colors"
                            title="Zapytaj AI o dodatkowe podpowiedzi dla tego miejsca"
                          >
                            Co tu jeszcze?
                          </button>
                          {pendingCount > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setChecklistFilter('pending');
                                setActiveDrawer('checklist');
                              }}
                              className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 text-[10px] font-bold transition-colors"
                              title="Pokaż jeszcze niesprawdzone sekcje"
                            >
                              Braki ({pendingCount})
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Dolna strefa: wskaźnik mówienia/słuchania + napisy (nigdy nie nachodzi na kartę HUD) */}
            <div className="shrink-0 space-y-1.5">
              <div className="flex items-center justify-center">
                <div
                  className={`inline-flex items-center gap-2 px-3.5 py-1 rounded-full backdrop-blur-md border text-[11px] font-bold transition-all ${
                    isSpeaking
                      ? 'bg-cyan-950/80 border-cyan-400/60 text-cyan-200 shadow-[0_0_24px_rgba(34,211,238,0.35)]'
                      : isMicMuted
                        ? 'bg-rose-950/75 border-rose-500/50 text-rose-200'
                        : 'bg-black/65 border-emerald-400/40 text-emerald-200'
                  }`}
                >
                  {isSpeaking ? (
                    <>
                      <Volume2 className="w-3.5 h-3.5 animate-pulse text-cyan-300" />
                      <span>Gemini mówi (możesz przerwać głosem)</span>
                    </>
                  ) : isMicMuted ? (
                    <>
                      <MicOff className="w-3.5 h-3.5 text-rose-300" />
                      <span>Mikrofon wyciszony</span>
                    </>
                  ) : (
                    <>
                      <span className="flex items-end gap-0.5 h-3">
                        {[0.4, 0.9, 1, 0.7].map((f, idx) => (
                          <span
                            key={idx}
                            style={{
                              height: `${Math.max(3, Math.round((micLevel / 100) * 12 * f))}px`,
                            }}
                            className="w-1 bg-emerald-400 rounded-full transition-all duration-75"
                          />
                        ))}
                      </span>
                      <span>
                        {isCameraPausedForAI
                          ? 'Słucham (wideo AI wstrzymane)...'
                          : 'Słucham i obserwuję (0,5 fps)...'}
                      </span>
                    </>
                  )}
                </div>
              </div>

              {liveUserSubtitle && (
                <div className="bg-black/70 backdrop-blur-md border border-white/10 px-3 py-1.5 rounded-2xl text-xs text-amber-200 font-medium line-clamp-2">
                  <strong className="text-amber-300">Ty:</strong> {liveUserSubtitle}
                </div>
              )}

              {liveAiSubtitle && (
                <div className="bg-slate-900/85 backdrop-blur-md border border-cyan-500/35 px-3 py-2 rounded-2xl text-xs sm:text-sm text-cyan-100 font-medium shadow-xl line-clamp-2">
                  <strong className="text-cyan-300">Gemini Live:</strong> {liveAiSubtitle}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Szuflada: Checklista Przeglądu Technicznego ─────────────────────── */}
        {activeDrawer === 'checklist' && (
          <div className="absolute inset-x-3 top-3 bottom-3 z-30 bg-slate-950/92 backdrop-blur-xl border border-white/15 rounded-3xl flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-white/10 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                    <ClipboardCheck className="w-4 h-4 text-emerald-400" />
                    Kompletność przeglądu ({checkedCount}/{checklist.length} • {completenessPercent}%)
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Wybierz strefę, aby włączyć podpowiedzi na ekranie, albo kliknij status punktu.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveDrawer('none')}
                  className="p-1.5 rounded-full bg-white/10 hover:bg-white/20"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Pasek kompletności + filtr */}
              <div className="space-y-2">
                <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-300"
                    style={{ width: `${completenessPercent}%` }}
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setChecklistFilter('all')}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-colors ${
                      checklistFilter === 'all'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'bg-white/10 text-slate-300 hover:bg-white/20'
                    }`}
                  >
                    Wszystkie ({checklist.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setChecklistFilter('pending')}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-colors ${
                      checklistFilter === 'pending'
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-white/10 text-slate-300 hover:bg-white/20'
                    }`}
                  >
                    Do sprawdzenia ({pendingCount})
                  </button>
                </div>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
              {checklist
                .filter((item) => (checklistFilter === 'pending' ? item.status === 'pending' : true))
                .map((item) => {
                  const subItems = getSubItemsForChecklistId(item.id);
                  const checkedIds = checkedSubItems[item.id] || [];
                  const isCurrentZone = activeZone?.checklistItemId === item.id;
                  return (
                    <div
                      key={item.id}
                      className={`w-full text-left p-3 rounded-2xl border transition-all space-y-2 ${
                        isCurrentZone
                          ? 'ring-1 ring-amber-400/70 bg-slate-900/95 border-amber-400/50'
                          : item.status === 'ok'
                            ? 'bg-emerald-950/60 border-emerald-500/40'
                            : item.status === 'issue'
                              ? 'bg-rose-950/60 border-rose-500/50'
                              : item.status === 'na'
                                ? 'bg-slate-900/60 border-slate-700 opacity-60'
                                : 'bg-slate-900/80 border-white/10'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white flex items-center gap-1.5 flex-wrap">
                            <span>{item.section}</span>
                            {isCurrentZone && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-400/20 text-amber-300 font-bold">
                                Aktywna strefa
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-300 mt-0.5">{item.label}</div>
                          {item.notes && (
                            <div className="text-[11px] text-amber-300 mt-1 italic">
                              {item.notes}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => cycleChecklistStatus(item.id)}
                          className="inline-flex items-center gap-1 text-xs font-bold shrink-0 px-2.5 py-1 rounded-full bg-black/45 hover:bg-black/70 border border-white/10 cursor-pointer"
                          title="Kliknij, aby zmienić status (Oczekuje → OK → Uwagi → N/D)"
                        >
                          {item.status === 'ok' ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                              <span>OK</span>
                            </>
                          ) : item.status === 'issue' ? (
                            <>
                              <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                              <span>Uwagi</span>
                            </>
                          ) : item.status === 'na' ? (
                            <>
                              <Minus className="w-3.5 h-3.5 text-slate-400" />
                              <span>N/D</span>
                            </>
                          ) : (
                            <>
                              <Square className="w-3.5 h-3.5 text-slate-400" />
                              <span>Oczekuje</span>
                            </>
                          )}
                        </button>
                      </div>

                      {subItems.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {subItems.map((sub) => {
                            const done = checkedIds.includes(sub.id);
                            return (
                              <button
                                key={sub.id}
                                type="button"
                                onClick={() => toggleSubItemChecked(item.id, sub.id)}
                                className={`inline-flex items-center gap-1 text-[10px] px-2 py-1 rounded-lg border text-left transition-colors ${
                                  done
                                    ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200 line-through'
                                    : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                                }`}
                              >
                                {done && <Check className="w-3 h-3 shrink-0" />}
                                <span>{sub.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      <div className="flex justify-end pt-0.5">
                        <button
                          type="button"
                          onClick={() => selectManualInspectionZone(item)}
                          className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-300 hover:text-amber-200 px-2 py-1 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 transition-colors"
                        >
                          <MapPin className="w-3 h-3" />
                          <span>Jestem tutaj — pokaż podpowiedzi</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              {checklistFilter === 'pending' && pendingCount === 0 && (
                <div className="flex items-center justify-center gap-1.5 py-8 text-xs text-emerald-300 font-semibold">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Wszystkie punkty checklisty zostały sprawdzone! Przegląd jest kompletny.</span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Szuflada: Zarejestrowane Usterki, Zdjęcia i Zużycie ────────────── */}
        {activeDrawer === 'defects' && (
          <div className="absolute inset-x-3 top-3 bottom-3 z-30 bg-slate-950/92 backdrop-blur-xl border border-white/15 rounded-3xl flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-rose-400" />
                  Usterki ({defects.length}) i Zdjęcia ({photos.length})
                </h3>
                <p className="text-[11px] text-amber-300 font-mono">
                  Zużycie: {usageSummary.total_tokens.toLocaleString('pl-PL')} tok. • ~
                  {usageSummary.estimated_cost_pln.toFixed(2)} zł (${usageSummary.estimated_cost_usd.toFixed(3)})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveDrawer('none')}
                className="p-1.5 rounded-full bg-white/10 hover:bg-white/20"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-3">
              {defects.length === 0 && photos.length === 0 && (
                <div className="text-center text-xs text-slate-400 py-10">
                  Brak zarejestrowanych usterek ani zdjęć. Powiedz np. „Zanotuj pęknięcie przy oknie” lub kliknij przycisk aparatu.
                </div>
              )}

              {defects.map((d) => (
                <div
                  key={d.id}
                  className="p-3 rounded-2xl bg-rose-950/40 border border-rose-500/40 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-white">
                        {d.title}{' '}
                        <span className="text-rose-300 font-normal">• {d.room}</span>
                      </div>
                      <div className="text-[11px] text-slate-300 mt-0.5">{d.description}</div>
                      {d.recommendation && (
                        <div className="text-[11px] text-emerald-300 mt-1">
                          Zalecenie: {d.recommendation}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setDefects((prev) => prev.filter((x) => x.id !== d.id))}
                      className="text-slate-400 hover:text-rose-300 p-1"
                      title="Usuń usterkę"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {d.photo_url && (
                    <img
                      src={d.photo_url}
                      alt={d.title}
                      className="w-full max-h-40 object-cover rounded-xl border border-white/10"
                    />
                  )}
                </div>
              ))}

              {photos.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-white/10">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Dodatkowe zdjęcia dowodowe ({photos.length})
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {photos.map((p) => (
                      <div
                        key={p.id}
                        className="relative rounded-xl overflow-hidden border border-white/15 bg-black"
                      >
                        <img
                          src={p.url}
                          alt={p.caption}
                          className="w-full h-28 object-cover"
                        />
                        <div className="px-2 py-1 text-[10px] text-slate-200 truncate bg-black/75">
                          {p.caption}
                        </div>
                        <button
                          type="button"
                          onClick={() => setPhotos((prev) => prev.filter((x) => x.id !== p.id))}
                          className="absolute top-1 right-1 p-1 rounded-full bg-black/75 text-white"
                          title="Usuń zdjęcie"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── Dolny pasek sterowania podczas sesji ────────────────────────────── */}
      {connState !== 'setup' && (
        <div className="relative z-30 px-3 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-gradient-to-t from-black via-black/95 to-transparent space-y-2">
          {/* Opcjonalne pole tekstowe */}
          <form onSubmit={handleSendText} className="flex items-center gap-2">
            <div className="relative flex-1">
              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder="Lub dopisz pytanie / adres tekstem..."
                disabled={connState !== 'live' || isSavingReport}
                className="w-full py-2 pl-3.5 pr-9 bg-slate-900/90 border border-white/15 rounded-2xl text-xs text-white placeholder-slate-400 focus:outline-none focus:border-emerald-400 select-text"
              />
              <button
                type="submit"
                disabled={!inputText.trim() || connState !== 'live' || isSavingReport}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-35 text-white rounded-xl"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </div>
          </form>

          {/* Główne przyciski akcji na żywo */}
          <div className="flex items-center gap-1.5">
            {/* Wycisz mikrofon */}
            <button
              type="button"
              onClick={toggleMicMute}
              disabled={connState !== 'live' || isSavingReport}
              className={`p-2.5 rounded-2xl font-bold text-xs flex items-center justify-center border transition-all active:scale-95 ${
                isMicMuted
                  ? 'bg-rose-600/85 border-rose-400 text-white'
                  : 'bg-white/15 border-white/15 text-white hover:bg-white/25'
              }`}
              title={isMicMuted ? 'Odcisz mikrofon' : 'Wycisz mikrofon'}
            >
              {isMicMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4 text-emerald-400" />}
            </button>

            {/* Optymalizacja #3: Pauza kamery dla AI */}
            <button
              type="button"
              onClick={toggleCameraForAI}
              disabled={connState !== 'live' || isSavingReport}
              className={`p-2.5 rounded-2xl font-bold text-xs flex items-center justify-center border transition-all active:scale-95 ${
                isCameraPausedForAI
                  ? 'bg-amber-500/85 border-amber-300 text-slate-950'
                  : 'bg-white/15 border-white/15 text-white hover:bg-white/25'
              }`}
              title={
                isCameraPausedForAI
                  ? 'Wznów wysyłanie obrazu do AI'
                  : 'Wstrzymaj obraz dla AI (oszczędzanie tokenów)'
              }
            >
              {isCameraPausedForAI ? <VideoOff className="w-4 h-4" /> : <Video className="w-4 h-4 text-cyan-300" />}
            </button>

            {/* Pauza / Wznów archiwalne nagrywanie wideo */}
            <button
              type="button"
              onClick={toggleArchivePause}
              disabled={connState !== 'live' || isSavingReport}
              className={`px-2.5 py-2.5 rounded-2xl font-extrabold text-[11px] flex items-center justify-center gap-1 border transition-all active:scale-95 shrink-0 ${
                recState === 'recording'
                  ? 'bg-rose-600/90 border-rose-400 text-white'
                  : recState === 'paused'
                    ? 'bg-amber-500 border-amber-300 text-slate-950'
                    : 'bg-white/15 border-white/15 text-white hover:bg-white/25'
              }`}
              title={
                recState === 'recording'
                  ? 'Pauzuj archiwalne nagrywanie wideo'
                  : recState === 'paused'
                    ? 'Wznów archiwalne nagrywanie wideo'
                    : 'Włącz archiwalne nagrywanie wideo'
              }
            >
              {recState === 'recording' ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span className="hidden xs:inline">Pauza</span>
                </>
              ) : recState === 'paused' ? (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span className="hidden xs:inline">Wznów</span>
                </>
              ) : (
                <>
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                  <span>REC</span>
                </>
              )}
            </button>

            {/* Ręczne zdjęcie dowodowe */}
            <button
              type="button"
              onClick={handleManualPhoto}
              disabled={connState !== 'live' || isSavingReport}
              className="px-3 py-2.5 rounded-2xl bg-white text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1 shadow-lg active:scale-95 transition-all disabled:opacity-40 shrink-0"
              title="Zrób zdjęcie dowodowe (zapis w chmurze)"
            >
              <Camera className="w-4 h-4 text-blue-600" />
              <span className="hidden sm:inline">Zdjęcie</span>
            </button>

            {/* Zakończ i Zapisz Protokół + archiwum wideo */}
            <button
              type="button"
              onClick={() => handleSaveReport()}
              disabled={isSavingReport}
              className="flex-1 py-2.5 px-3 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs flex items-center justify-center gap-1.5 shadow-lg active:scale-95 transition-all disabled:opacity-50"
            >
              {isSavingReport ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>{isSavingReport ? 'Zapis...' : 'Zakończ i Zapisz'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
