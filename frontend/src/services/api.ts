import { auth } from "../config/firebase";

const API_URL = import.meta.env.VITE_API_URL || "";

export interface NoteEvent {
  title: string;
  date_start: string;
  date_end: string;
  description?: string;
}

export interface NoteSubnote {
  id: string;
  kind: "voice" | "sketch" | "voice_sketch" | "text" | string;
  title: string;
  content: string;
  summary?: string;
  raw_transcript?: string | null;
  audio_url?: string | null;
  audio_type?: string | null;
  sketch_url?: string | null;
  sketch_scene?: EditableDiagramScene | null;
  created_at: string;
}

export interface Delegation {
  id: string;
  note_id: string;
  delegated_to_name: string;
  delegated_to_email?: string;
  delegation_status: 'sent' | 'viewed' | 'done' | string;
  share_token: string;
  ai_summary_for_delegate?: string;
  created_at: string;
  completed_at?: string | null;
}

export interface Note {
  id: string;
  title?: string;
  content: string;
  note_type: 'strategic' | 'daily_morning' | 'daily_evening' | string;
  project_id?: string;
  project_ids?: string[];
  assigned_to?: string;
  assigned_user_ids?: string[];
  pending_user_ids?: string[];
  suggested_assignees?: string[];
  is_pinned?: boolean;
  user_id: string;
  created_at: string;
  media_url?: string;
  media_type?: string;
  raw_transcript?: string;
  processing_status?: 'completed' | 'pending' | 'error_transcription' | 'error_ai' | string;
  order?: number;
  is_deleted?: boolean;
  deleted_at?: string;
  updated_at?: string;
  events?: NoteEvent[];
  delegated_to_name?: string;
  delegated_to_email?: string;
  delegation_status?: 'sent' | 'viewed' | 'done' | string;
  share_token?: string;
  ai_summary_for_delegate?: string;
  delegations?: Delegation[];
  is_real_estate?: boolean;
  agentos_property_id?: string;
  agentos_property_url?: string;
  agentos_synced_at?: string;
  inspection_type?: InspectionProtocolType | string;
  color?: string | null;
  is_archived?: boolean;
  reminder_at?: string | null;
  subnotes?: NoteSubnote[];
  received_delegation?: ReceivedDelegationMeta;
}

export interface ReceivedDelegationMeta {
  id: string;
  note_id: string;
  share_token: string;
  delegated_to_name: string;
  delegated_to_email?: string | null;
  delegation_status: "sent" | "viewed" | "done" | string;
  sender_name?: string;
  sender_email?: string;
  created_at: string;
  completed_at?: string | null;
  owner_content?: string;
}

export interface Project {
  id: string;
  name: string;
  description?: string;
  color: string;
  status: 'active' | 'archived' | 'completed';
  user_id: string;
  created_at: string;
  notes_count?: number;
  notes?: Note[];
}

export interface ProjectCreateData {
  name: string;
  description?: string;
  color?: string;
  status?: 'active' | 'archived' | 'completed';
}

export interface Team {
  id: string;
  name: string;
  description?: string;
  owner_id: string;
  member_ids: string[];
  created_at: string;
}

export interface TeamCreateData {
  name: string;
  description?: string;
  member_emails?: string[];
}

export interface UserSettings {
  trash_retention_days: number;
  timezone?: string;
}

export async function getAuthHeaders(isMultipart = false): Promise<HeadersInit> {
  const user = auth.currentUser;
  const headers: Record<string, string> = {};
  
  if (!isMultipart) {
    headers["Content-Type"] = "application/json";
  }
  
  if (user) {
    const token = await user.getIdToken();
    headers["Authorization"] = `Bearer ${token}`;
  }
  
  return headers;
}

export async function fetchNotes(projectId?: string): Promise<Note[]> {
  const headers = await getAuthHeaders();
  const url = projectId 
    ? `${API_URL}/api/v1/notes?project_id=${projectId}`
    : `${API_URL}/api/v1/notes`;
  const response = await fetch(url, {
    method: "GET",
    headers,
  });
  
  if (!response.ok) {
    throw new Error(`Błąd pobierania notatek: ${response.status}`);
  }
  
  return response.json();
}

export async function createNote(noteData: { title?: string; content: string; note_type: string; is_pinned?: boolean; project_id?: string; project_ids?: string[]; is_real_estate?: boolean }): Promise<Note> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes`, {
    method: "POST",
    headers,
    body: JSON.stringify(noteData),
  });

  if (!response.ok) {
    throw new Error(`Błąd tworzenia notatki: ${response.status}`);
  }

  return response.json();
}

export async function updateNote(noteId: string, noteData: { title?: string; content?: string; note_type?: string; is_pinned?: boolean; project_id?: string | null; project_ids?: string[]; assigned_user_ids?: string[]; is_real_estate?: boolean; color?: string | null; is_archived?: boolean; reminder_at?: string | null; events?: NoteEvent[] }): Promise<Note> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/${noteId}`, {
    method: "PUT",
    headers,
    body: JSON.stringify(noteData),
  });

  if (!response.ok) {
    throw new Error(`Błąd aktualizacji notatki: ${response.status}`);
  }

  return response.json();
}

export async function generateMorningPlan(): Promise<Note> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/plans/morning`, {
    method: "POST",
    headers,
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error_code || `Błąd generowania planu: ${response.status}`);
  }

  return response.json();
}

export async function generateEveningReflection(reflectionData: {
  completed_tasks: string[];
  uncompleted_tasks: string[];
  avoided_habits: string[];
}): Promise<Note> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/plans/evening`, {
    method: "POST",
    headers,
    body: JSON.stringify(reflectionData),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error_code || `Błąd generowania refleksji: ${response.status}`);
  }

  return response.json();
}

export async function fetchNoteById(noteId: string): Promise<Note> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/${encodeURIComponent(noteId)}`, {
    method: "GET",
    headers,
  });

  if (!response.ok) {
    throw new Error(`Błąd pobierania notatki: ${response.status}`);
  }

  return response.json();
}

export async function uploadAudio(
  file: Blob | File,
  isRealEstate: boolean = false,
  quickVoice: boolean = false
): Promise<Note> {
  if (!file || file.size === 0) {
    throw new Error("Plik nagrania audio jest pusty (0 B). Nagraj ponownie.");
  }
  const headers = await getAuthHeaders(true);
  const formData = new FormData();
  let ext = 'wav';
  if (file.type.includes('mp4') || file.type.includes('m4a')) ext = 'm4a';
  else if (file.type.includes('webm')) ext = 'webm';
  else if (file.type.includes('wav')) ext = 'wav';
  const fileName = (file as File).name || `recording.${ext}`;
  formData.append("file", file, fileName);
  if (isRealEstate) {
    formData.append("is_real_estate", "true");
  }
  if (quickVoice) {
    formData.append("quick_voice", "true");
  }

  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/v1/notes/audio`, {
      method: "POST",
      headers,
      body: formData,
    });
  } catch (err: any) {
    const msg = err?.message || "";
    if (msg.includes("Load failed") || msg.includes("Failed to fetch")) {
      throw new Error("Błąd sieci podczas wysyłania nagrania (Load failed). Sprawdź połączenie.");
    }
    throw err;
  }

  if (!response.ok) {
    let detail = `Błąd wysyłania notatki audio: ${response.status}`;
    try {
      const errData = await response.json();
      if (errData?.detail?.message) detail = errData.detail.message;
      else if (errData?.message) detail = errData.message;
    } catch {}
    throw new Error(detail);
  }

  return response.json();
}

export async function uploadVideo(file: Blob | File, isRealEstate: boolean = false): Promise<Note> {
  if (!file || file.size === 0) {
    throw new Error("Plik nagrania wideo jest pusty (0 B). Nagraj ponownie.");
  }
  const cleanMime = (file.type || "video/mp4").split(";")[0].trim() || "video/mp4";
  const ext = cleanMime.includes('mp4') ? 'mp4' : cleanMime.includes('quicktime') ? 'mov' : 'webm';
  const fileName = (file as File).name || `video.${ext}`;

  // Dla większych plików (>20 MB) używamy bezpośredniego Signed PUT URL do Firebase Storage,
  // aby ominąć limit 32 MiB na request w Cloud Run i zagwarantować trwały zapis w chmurze.
  if (file.size > 20 * 1024 * 1024) {
    const jsonHeaders = await getAuthHeaders(false);
    const urlResp = await fetch(`${API_URL}/api/v1/notes/video/upload-url`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ filename: fileName, content_type: cleanMime }),
    });
    if (!urlResp.ok) {
      throw new Error(`Nie udało się przygotować zapisu dużego wideo (${urlResp.status}).`);
    }
    const { upload_url, blob_path, filename, content_type } = await urlResp.json();

    const putResp = await fetch(upload_url, {
      method: "PUT",
      headers: { "Content-Type": content_type || cleanMime },
      body: file,
    });
    if (!putResp.ok) {
      throw new Error(`Błąd wysyłania dużego pliku wideo do chmury (${putResp.status}).`);
    }

    const finalizeResp = await fetch(`${API_URL}/api/v1/notes/video/from-url`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({
        blob_path,
        filename,
        content_type: content_type || cleanMime,
        is_real_estate: isRealEstate,
      }),
    });
    if (!finalizeResp.ok) {
      let detail = `Błąd finalizacji notatki wideo: ${finalizeResp.status}`;
      try {
        const errData = await finalizeResp.json();
        if (errData?.detail?.message) detail = errData.detail.message;
      } catch {}
      throw new Error(detail);
    }
    return finalizeResp.json();
  }

  const headers = await getAuthHeaders(true);
  const formData = new FormData();
  formData.append("file", file, fileName);
  if (isRealEstate) {
    formData.append("is_real_estate", "true");
  }

  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/v1/notes/video`, {
      method: "POST",
      headers,
      body: formData,
    });
  } catch (err: any) {
    const msg = err?.message || "";
    if (msg.includes("Load failed") || msg.includes("Failed to fetch")) {
      throw new Error("Błąd sieci podczas wysyłania wideo (Load failed). Sprawdź połączenie.");
    }
    throw err;
  }

  if (!response.ok) {
    let detail = `Błąd wysyłania notatki wideo: ${response.status}`;
    try {
      const errData = await response.json();
      if (errData?.detail?.message) detail = errData.detail.message;
      else if (errData?.message) detail = errData.message;
    } catch {}
    throw new Error(detail);
  }

  return response.json();
}

export interface CapturedVideoPhoto {
  blob: Blob;
  timestampSec: number;
}

export async function uploadNotePhotos(
  noteId: string,
  photos: CapturedVideoPhoto[]
): Promise<Note> {
  if (!photos || photos.length === 0) {
    throw new Error("Brak zdjęć do wysłania.");
  }
  const headers = await getAuthHeaders(true);
  const formData = new FormData();
  const timestamps: number[] = [];

  photos.forEach((item, idx) => {
    formData.append("files", item.blob, `photo_${idx + 1}.jpg`);
    timestamps.push(item.timestampSec);
  });
  formData.append("timestamps", JSON.stringify(timestamps));

  const response = await fetch(`${API_URL}/api/v1/notes/${noteId}/photos`, {
    method: "POST",
    headers,
    body: formData,
  });

  if (!response.ok) {
    let detail = `Błąd wysyłania zdjęć do notatki: ${response.status}`;
    try {
      const errData = await response.json();
      if (errData?.detail?.message) detail = errData.detail.message;
      else if (errData?.message) detail = errData.message;
    } catch {}
    throw new Error(detail);
  }

  return response.json();
}

export async function deleteNote(noteId: string): Promise<void> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/${noteId}`, {
    method: "DELETE",
    headers,
  });

  if (!response.ok) {
    throw new Error(`Błąd usuwania notatki: ${response.status}`);
  }
}

export async function fetchTrashNotes(): Promise<Note[]> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/trash`, {
    method: "GET",
    headers,
  });
  
  if (!response.ok) {
    throw new Error(`Błąd pobierania kosza: ${response.status}`);
  }
  
  return response.json();
}

export async function restoreNote(noteId: string): Promise<void> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/${noteId}/restore`, {
    method: "PUT",
    headers,
  });

  if (!response.ok) {
    throw new Error(`Błąd przywracania notatki: ${response.status}`);
  }
}

export async function hardDeleteNote(noteId: string): Promise<void> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/${noteId}/hard`, {
    method: "DELETE",
    headers,
  });

  if (!response.ok) {
    throw new Error(`Błąd trwałego usuwania notatki: ${response.status}`);
  }
}

export async function fetchUserSettings(): Promise<UserSettings> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/users/settings`, {
    method: "GET",
    headers,
  });
  
  if (!response.ok) {
    throw new Error(`Błąd pobierania ustawień: ${response.status}`);
  }
  
  return response.json();
}

export async function updateUserSettings(settings: Partial<UserSettings>): Promise<UserSettings> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/users/settings`, {
    method: "PUT",
    headers,
    body: JSON.stringify(settings),
  });

  if (!response.ok) {
    throw new Error(`Błąd zapisu ustawień: ${response.status}`);
  }

  return response.json();
}

export async function reorderNotes(updates: { id: string; order: number }[]): Promise<{ message: string }> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/reorder`, {
    method: "PUT",
    headers,
    body: JSON.stringify({ updates }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail?.message || "Błąd zmiany kolejności notatek");
  }

  return response.json();
}

export interface ChatMessage {
  role: 'user' | 'assistant' | string;
  content: string;
}

export async function chatAboutNote(noteId: string, messages: ChatMessage[]): Promise<{ response: string }> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/${noteId}/ai-chat`, {
    method: "POST",
    headers,
    body: JSON.stringify({ messages }),
  });

  if (!response.ok) {
    throw new Error(`Błąd czatu AI: ${response.status}`);
  }

  return response.json();
}

export async function sendNoteEmail(noteId: string, email: string): Promise<{ success: boolean; sent_via_smtp: boolean; message: string }> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/${noteId}/send-email`, {
    method: "POST",
    headers,
    body: JSON.stringify({ email }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail?.message || `Błąd wysyłania e-maila: ${response.status}`);
  }

  return response.json();
}

export async function fetchProjects(): Promise<Project[]> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/projects`, {
    method: "GET",
    headers,
  });

  if (!response.ok) {
    throw new Error(`Błąd pobierania projektów: ${response.status}`);
  }

  return response.json();
}

export async function createProject(projectData: ProjectCreateData): Promise<Project> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/projects`, {
    method: "POST",
    headers,
    body: JSON.stringify(projectData),
  });

  if (!response.ok) {
    throw new Error(`Błąd tworzenia projektu: ${response.status}`);
  }

  return response.json();
}

export async function fetchProjectDetails(projectId: string): Promise<Project> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/projects/${projectId}`, {
    method: "GET",
    headers,
  });

  if (!response.ok) {
    throw new Error(`Błąd pobierania szczegółów projektu: ${response.status}`);
  }

  return response.json();
}

export async function deleteProject(projectId: string): Promise<void> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/projects/${projectId}`, {
    method: "DELETE",
    headers,
  });

  if (!response.ok) {
    throw new Error(`Błąd usuwania projektu: ${response.status}`);
  }
}

export async function reanalyzeNote(noteId: string): Promise<Note> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/${noteId}/reanalyze`, {
    method: "POST",
    headers,
  });

  if (!response.ok) {
    throw new Error(`Błąd ponownego uruchamiania analizy AI: ${response.status}`);
  }

  return response.json();
}

export async function fetchTeams(): Promise<Team[]> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/teams`, {
    method: "GET",
    headers,
  });

  if (!response.ok) {
    throw new Error(`Błąd pobierania zespołów: ${response.status}`);
  }

  return response.json();
}

export async function createTeam(teamData: TeamCreateData): Promise<Team> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/teams`, {
    method: "POST",
    headers,
    body: JSON.stringify(teamData),
  });

  if (!response.ok) {
    throw new Error(`Błąd tworzenia zespołu: ${response.status}`);
  }

  return response.json();
}

export async function deleteTeam(teamId: string): Promise<void> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/teams/${teamId}`, {
    method: "DELETE",
    headers,
  });

  if (!response.ok) {
    throw new Error(`Błąd usuwania zespołu: ${response.status}`);
  }
}

export async function addTeamMember(teamId: string, emailOrUid: string): Promise<Team> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/teams/${teamId}/members`, {
    method: "POST",
    headers,
    body: JSON.stringify({ email_or_uid: emailOrUid }),
  });

  if (!response.ok) {
    throw new Error(`Błąd dodawania członka do zespołu: ${response.status}`);
  }

  return response.json();
}

export async function removeTeamMember(teamId: string, memberId: string): Promise<Team> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/teams/${teamId}/members/${encodeURIComponent(memberId)}`, {
    method: "DELETE",
    headers,
  });

  if (!response.ok) {
    throw new Error(`Błąd usuwania członka zespołu: ${response.status}`);
  }

  return response.json();
}

export async function acceptNoteInvite(noteId: string): Promise<Note> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/${noteId}/accept_invite`, {
    method: "POST",
    headers,
  });

  if (!response.ok) {
    throw new Error(`Błąd podczas akceptacji zaproszenia: ${response.status}`);
  }

  return response.json();
}

export async function rejectNoteInvite(noteId: string): Promise<void> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/${noteId}/reject_invite`, {
    method: "POST",
    headers,
  });

  if (!response.ok) {
    throw new Error(`Błąd podczas odrzucania zaproszenia: ${response.status}`);
  }
}

export type HandoffNoteResponse = Note & {
  delegation?: Delegation;
  email_sent?: boolean;
  email_error?: string | null;
};

export async function handoffNote(
  noteId: string,
  delegateName: string,
  delegateEmail?: string,
  customMessage?: string
): Promise<HandoffNoteResponse> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/${noteId}/handoff`, {
    method: "POST",
    headers: {
      ...headers,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      delegate_name: delegateName,
      delegate_email: delegateEmail || null,
      custom_message: customMessage || null,
    }),
  });

  if (!response.ok) {
    const errBody = await response.json().catch(() => null);
    const msg =
      errBody?.detail?.message ||
      (typeof errBody?.detail === "string" ? errBody.detail : null) ||
      `Błąd podczas delegacji: ${response.status}`;
    throw new Error(msg);
  }

  return response.json();
}

export async function deleteNoteDelegation(
  noteId: string,
  delegationId: string
): Promise<{ note: Note }> {
  const headers = await getAuthHeaders();
  const response = await fetch(
    `${API_URL}/api/v1/notes/${encodeURIComponent(noteId)}/delegations/${encodeURIComponent(delegationId)}`,
    {
      method: "DELETE",
      headers,
    }
  );
  if (!response.ok) {
    throw new Error(`Nie udało się usunąć delegacji (${response.status})`);
  }
  return response.json();
}

export interface ReceivedDelegation {
  id: string;
  note_id: string;
  title: string;
  delegated_to_name: string;
  delegated_to_email?: string | null;
  delegation_status: "sent" | "viewed" | "done" | string;
  share_token: string;
  ai_summary_for_delegate?: string;
  events?: NoteEvent[];
  sender_name?: string;
  sender_email?: string;
  created_at: string;
  completed_at?: string | null;
  note_type?: string;
  media_url?: string | null;
  media_type?: string | null;
  raw_transcript?: string | null;
  inspection_type?: InspectionProtocolType | string | null;
  is_real_estate?: boolean;
  color?: string | null;
  subnotes?: NoteSubnote[];
  note_content?: string;
  note_created_at?: string;
  updated_at?: string;
}

export async function fetchReceivedDelegations(): Promise<ReceivedDelegation[]> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/delegations/received`, {
    method: "GET",
    headers,
  });
  if (!response.ok) {
    return [];
  }
  return response.json();
}

export interface PublicNote {
  id: string;
  title?: string;
  content?: string;
  delegated_to_name?: string;
  delegated_to_email?: string;
  delegation_status: string;
  ai_summary_for_delegate?: string;
  events?: NoteEvent[];
  created_at: string;
}

export async function fetchPublicNote(shareToken: string): Promise<PublicNote> {
  const response = await fetch(`${API_URL}/api/v1/public/notes/${shareToken}`);
  if (!response.ok) {
    throw new Error(`Błąd podczas pobierania publicznej notatki: ${response.status}`);
  }
  return response.json();
}

export async function completePublicNote(shareToken: string): Promise<void> {
  const response = await fetch(`${API_URL}/api/v1/public/notes/${shareToken}/complete`, {
    method: "POST",
  });
  if (!response.ok) {
    throw new Error(`Błąd podczas oznaczania jako zrealizowane: ${response.status}`);
  }
}

export async function updatePublicDelegationSummary(
  shareToken: string,
  aiSummaryForDelegate: string
): Promise<{ status: string; delegation_status: string; completed_at?: string | null }> {
  const response = await fetch(
    `${API_URL}/api/v1/public/notes/${encodeURIComponent(shareToken)}/summary`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ai_summary_for_delegate: aiSummaryForDelegate }),
    }
  );
  if (!response.ok) {
    throw new Error(`Nie udało się zapisać postępu delegacji (${response.status})`);
  }
  return response.json();
}

export type GoalHorizon = 'long_term' | 'quarterly' | 'monthly';

export interface KeyResult {
  id?: string;
  title: string;
  current_value: number;
  target_value: number;
  unit: string;
}

export interface Goal {
  id: string;
  title: string;
  description?: string;
  horizon: GoalHorizon;
  key_results: KeyResult[];
  project_id?: string;
  color?: string;
  is_completed: boolean;
  completed_at?: string;
  order: number;
  user_id: string;
  created_at: string;
  updated_at?: string;
}

export interface CreateGoalPayload {
  title: string;
  description?: string;
  horizon?: GoalHorizon;
  key_results?: KeyResult[];
  project_id?: string;
  color?: string;
  is_completed?: boolean;
  order?: number;
}

export interface UpdateGoalPayload {
  title?: string;
  description?: string;
  horizon?: GoalHorizon;
  key_results?: KeyResult[];
  project_id?: string | null;
  color?: string;
  is_completed?: boolean;
  completed_at?: string | null;
  order?: number;
}

export async function fetchGoals(horizon?: GoalHorizon, isCompleted?: boolean): Promise<Goal[]> {
  const headers = await getAuthHeaders();
  const params = new URLSearchParams();
  if (horizon) params.append("horizon", horizon);
  if (isCompleted !== undefined) params.append("is_completed", String(isCompleted));
  
  const query = params.toString() ? `?${params.toString()}` : "";
  const response = await fetch(`${API_URL}/api/v1/goals${query}`, {
    method: "GET",
    headers,
  });
  if (!response.ok) {
    throw new Error(`Błąd pobierania celów: ${response.status}`);
  }
  return response.json();
}

export async function createGoal(payload: CreateGoalPayload): Promise<Goal> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/goals`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(`Błąd tworzenia celu: ${response.status}`);
  }
  return response.json();
}

export async function updateGoal(goalId: string, payload: UpdateGoalPayload): Promise<Goal> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/goals/${goalId}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(`Błąd aktualizacji celu: ${response.status}`);
  }
  return response.json();
}

export async function deleteGoal(goalId: string): Promise<void> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/goals/${goalId}`, {
    method: "DELETE",
    headers,
  });
  if (!response.ok) {
    throw new Error(`Błąd usuwania celu: ${response.status}`);
  }
}

export interface AxisTile {
  id: string;
  title: string;
  x: number;
  y: number;
}

export async function fetchAxisTiles(goalId: string): Promise<AxisTile[]> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/goals/${goalId}/axis-tiles`, {
    method: "GET",
    headers,
  });
  if (!response.ok) {
    throw new Error(`Błąd pobierania kafelków osi: ${response.status}`);
  }
  return response.json();
}

export async function saveAxisTiles(goalId: string, tiles: AxisTile[]): Promise<AxisTile[]> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/goals/${goalId}/axis-tiles`, {
    method: "PUT",
    headers,
    body: JSON.stringify({ tiles }),
  });
  if (!response.ok) {
    throw new Error(`Błąd zapisu kafelków osi: ${response.status}`);
  }
  return response.json();
}

export async function chatAboutGoals(messages: ChatMessage[], currentTiles?: AxisTile[]): Promise<{ response: string }> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/goals/ai-chat`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      messages,
      current_tiles: currentTiles || []
    }),
  });
  if (!response.ok) {
    throw new Error(`Błąd komunikacji z AI dla celów: ${response.status}`);
  }
  return response.json();
}

export async function fetchAiTileSuggestions(goalId: string): Promise<{ suggestions: string[] }> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/goals/${goalId}/suggest-tiles`, {
    method: "POST",
    headers,
  });
  if (!response.ok) {
    throw new Error(`Błąd pobierania sugestii AI: ${response.status}`);
  }
  return response.json();
}

export interface LiveInspectResponse {
  ai_response: string;
  has_issue: boolean;
  issue_title?: string;
  issue_description?: string;
  recommended_action?: string;
}

export async function sendLiveInspectionFrame(data: {
  frame_base64?: string;
  user_text?: string;
  history?: any[];
  inspection_type?: string;
}): Promise<LiveInspectResponse> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/live-inspect`, {
    method: "POST",
    headers,
    body: JSON.stringify(data),
  });
  if (!response.ok) {
    throw new Error(`Błąd analizy Gemini Live: ${response.status}`);
  }
  return response.json();
}

// ─── Prawdziwe Gemini 4 Live API (Ephemeral Token + Zdjęcia + Protokół) ─────

export interface LiveTokenResponse {
  token: string;
  model: string;
  expires_at: string;
  new_session_expires_at: string;
  max_duration_seconds?: number;
}

export interface LiveChecklistItemPayload {
  id: string;
  section: string;
  label: string;
  status: "pending" | "ok" | "issue" | "na";
  notes?: string;
}

export interface LiveDefectPayload {
  id: string;
  room: string;
  category: string;
  severity: "low" | "medium" | "high" | "critical";
  title: string;
  description: string;
  recommendation?: string;
  photo_url?: string;
  timestamp: string;
}

export interface LiveEvidencePhotoPayload {
  id: string;
  room?: string;
  caption: string;
  url: string;
  timestamp: string;
}

export interface LiveTranscriptTurnPayload {
  role: "user" | "assistant";
  text: string;
  time: string;
}

export interface LiveUsageSummary {
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  estimated_cost_pln: number;
}

export async function fetchLiveToken(): Promise<LiveTokenResponse> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/live/token`, {
    method: "POST",
    headers,
  });
  if (!response.ok) {
    let detail = `Nie udało się uzyskać tokenu Gemini Live (${response.status})`;
    try {
      const errData = await response.json();
      if (errData?.detail?.message) detail = errData.detail.message;
    } catch {}
    throw new Error(detail);
  }
  return response.json();
}

export async function uploadLiveInspectionPhoto(
  blob: Blob,
  caption: string = "Zdjęcie z przeglądu"
): Promise<{ url: string; caption: string }> {
  const headers = await getAuthHeaders(true);
  const formData = new FormData();
  const uploadFilename =
    blob instanceof File && blob.name ? blob.name : `inspection_${Date.now()}.jpg`;
  formData.append("file", blob, uploadFilename);
  formData.append("caption", caption);

  const response = await fetch(`${API_URL}/api/v1/live/photo`, {
    method: "POST",
    headers,
    body: formData,
  });
  if (!response.ok) {
    let detail = `Błąd zapisu zdjęcia z przeglądu (${response.status})`;
    try {
      const errData = await response.json();
      if (errData?.detail?.message) detail = errData.detail.message;
    } catch {}
    throw new Error(detail);
  }
  return response.json();
}

export interface VideoUploadProgress {
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  chunkIndex: number;
  totalChunks: number;
}

function putChunkWithXhr(
  url: string,
  chunk: Blob | null,
  headers: Record<string, string>,
  timeoutMs: number,
  onChunkProgress?: (loadedInChunk: number) => void
): Promise<{ status: number; rangeHeader: string | null }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url, true);
    xhr.timeout = timeoutMs;
    Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, v));

    if (onChunkProgress && xhr.upload) {
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) {
          onChunkProgress(ev.loaded);
        }
      };
    }

    xhr.onload = () => {
      let rangeHeader: string | null = null;
      try {
        rangeHeader = xhr.getResponseHeader("Range");
      } catch {}
      resolve({ status: xhr.status, rangeHeader });
    };
    xhr.onerror = () => reject(new Error("Przerwane połączenie sieciowe podczas wysyłania wideo."));
    xhr.ontimeout = () => reject(new Error("Przekroczono czas wysyłania paczki wideo (timeout)."));
    xhr.onabort = () => reject(new Error("Wysyłanie wideo zostało przerwane."));

    xhr.send(chunk);
  });
}

function parseCommittedEndByte(rangeHeader: string | null): number | null {
  if (!rangeHeader) return null;
  const match = rangeHeader.match(/bytes=\d+-(\d+)/i);
  if (!match) return null;
  const val = Number(match[1]);
  return Number.isFinite(val) ? val : null;
}

async function uploadBlobToGcsResumable(
  sessionUrl: string,
  file: Blob,
  contentType: string,
  onProgress?: (progress: VideoUploadProgress) => void
): Promise<void> {
  // 4 MiB = dokładna wielokrotność wymaganych przez GCS 256 KiB; odporna na wolny upload mobilny i limity iOS
  const CHUNK_SIZE = 4 * 1024 * 1024;
  const totalBytes = file.size;
  const totalChunks = Math.max(1, Math.ceil(totalBytes / CHUNK_SIZE));
  let offset = 0;

  while (offset < totalBytes) {
    const end = Math.min(offset + CHUNK_SIZE, totalBytes);
    const chunk = file.slice(offset, end, contentType);
    const chunkIndex = Math.min(totalChunks, Math.floor(offset / CHUNK_SIZE) + 1);

    let chunkDone = false;
    let lastError: Error | null = null;

    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const res = await putChunkWithXhr(
          sessionUrl,
          chunk,
          {
            "Content-Type": contentType,
            "Content-Range": `bytes ${offset}-${end - 1}/${totalBytes}`,
          },
          60_000,
          (loadedInChunk) => {
            if (!onProgress) return;
            const loaded = Math.min(totalBytes, offset + loadedInChunk);
            onProgress({
              loadedBytes: loaded,
              totalBytes,
              percent: Math.min(99, Math.round((loaded / totalBytes) * 100)),
              chunkIndex,
              totalChunks,
            });
          }
        );

        if (res.status === 200 || res.status === 201) {
          offset = totalBytes;
          onProgress?.({
            loadedBytes: totalBytes,
            totalBytes,
            percent: 100,
            chunkIndex: totalChunks,
            totalChunks,
          });
          chunkDone = true;
          break;
        }

        if (res.status === 308) {
          const committedEnd = parseCommittedEndByte(res.rangeHeader);
          offset = committedEnd !== null ? committedEnd + 1 : end;
          onProgress?.({
            loadedBytes: offset,
            totalBytes,
            percent: Math.min(99, Math.round((offset / totalBytes) * 100)),
            chunkIndex,
            totalChunks,
          });
          chunkDone = true;
          break;
        }

        const retryable = res.status >= 500 || res.status === 429 || res.status === 408;
        lastError = new Error(`Błąd serwera chmury podczas wysyłania wideo (HTTP ${res.status}).`);
        if (!retryable) {
          throw lastError;
        }
      } catch (err: any) {
        lastError = err instanceof Error ? err : new Error(String(err));
      }

      // Krótka pauza z wykładniczym backoffem + zapytanie GCS o faktycznie zapisany bajt
      if (attempt < 3) {
        await new Promise((r) => window.setTimeout(r, 1200 * (attempt + 1)));
        try {
          const probe = await putChunkWithXhr(
            sessionUrl,
            null,
            { "Content-Range": `bytes */${totalBytes}` },
            15_000
          );
          if (probe.status === 200 || probe.status === 201) {
            offset = totalBytes;
            onProgress?.({
              loadedBytes: totalBytes,
              totalBytes,
              percent: 100,
              chunkIndex: totalChunks,
              totalChunks,
            });
            chunkDone = true;
            break;
          }
          if (probe.status === 308) {
            const committedEnd = parseCommittedEndByte(probe.rangeHeader);
            if (committedEnd !== null && committedEnd + 1 >= end) {
              offset = committedEnd + 1;
              chunkDone = true;
              break;
            }
          }
        } catch {
          // Jeśli sonda również się nie powiodła, ponawiamy całą bieżącą paczkę
        }
      }
    }

    if (!chunkDone) {
      throw lastError || new Error("Nie udało się przesłać paczki wideo po kilku próbach.");
    }
  }
}

export async function uploadLiveArchiveVideo(
  file: Blob,
  onProgress?: (progress: VideoUploadProgress) => void
): Promise<{ media_url: string; media_type: string }> {
  if (!file || file.size === 0) {
    throw new Error("Archiwalny plik wideo jest pusty (0 B).");
  }
  const cleanMime = (file.type || "video/mp4").split(";")[0].trim() || "video/mp4";
  const ext = cleanMime.includes("webm") ? "webm" : cleanMime.includes("quicktime") ? "mov" : "mp4";
  const fileName = `live_inspection_${Date.now()}.${ext}`;

  // Dla nagrań >4 MB używamy paczkowanego GCS Resumable Upload (4 MB/paczka + retry + pasek %),
  // co omija limit 32 MiB Cloud Run oraz 90-sekundowy timeout iOS Safari dla dużych plików.
  if (file.size > 4 * 1024 * 1024) {
    const jsonHeaders = await getAuthHeaders(false);
    const urlResp = await fetch(`${API_URL}/api/v1/notes/video/upload-url`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ filename: fileName, content_type: cleanMime }),
    });
    if (!urlResp.ok) {
      throw new Error(`Nie udało się przygotować zapisu archiwum wideo (${urlResp.status}).`);
    }
    const { upload_url, resumable_upload_url, blob_path, content_type } = await urlResp.json();
    const resolvedMime = content_type || cleanMime;

    if (resumable_upload_url) {
      await uploadBlobToGcsResumable(resumable_upload_url, file, resolvedMime, onProgress);
    } else {
      const putResp = await fetch(upload_url, {
        method: "PUT",
        headers: { "Content-Type": resolvedMime },
        body: file,
      });
      if (!putResp.ok) {
        throw new Error(`Błąd wysyłania archiwalnego wideo do chmury (${putResp.status}).`);
      }
      onProgress?.({
        loadedBytes: file.size,
        totalBytes: file.size,
        percent: 100,
        chunkIndex: 1,
        totalChunks: 1,
      });
    }

    const pubResp = await fetch(`${API_URL}/api/v1/live/video-public`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ blob_path, content_type: resolvedMime }),
    });
    if (!pubResp.ok) {
      throw new Error(`Błąd finalizacji archiwalnego wideo (${pubResp.status}).`);
    }
    return pubResp.json();
  }

  const headers = await getAuthHeaders(true);
  const formData = new FormData();
  formData.append("file", file, fileName);

  const response = await fetch(`${API_URL}/api/v1/live/video`, {
    method: "POST",
    headers,
    body: formData,
  });
  if (!response.ok) {
    let detail = `Błąd zapisu archiwalnego wideo (${response.status})`;
    try {
      const errData = await response.json();
      if (errData?.detail?.message) detail = errData.detail.message;
    } catch {}
    throw new Error(detail);
  }
  onProgress?.({
    loadedBytes: file.size,
    totalBytes: file.size,
    percent: 100,
    chunkIndex: 1,
    totalChunks: 1,
  });
  return response.json();
}

export async function saveLiveInspectionReport(payload: {
  property_label?: string;
  inspection_type?: InspectionProtocolType;
  checklist: LiveChecklistItemPayload[];
  defects: LiveDefectPayload[];
  photos: LiveEvidencePhotoPayload[];
  transcript: LiveTranscriptTurnPayload[];
  duration_seconds?: number;
  is_real_estate?: boolean;
  media_url?: string;
  media_type?: string;
  usage_summary?: LiveUsageSummary;
}): Promise<Note> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/live/report`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    let detail = `Błąd zapisywania protokołu przeglądu (${response.status})`;
    try {
      const errData = await response.json();
      if (errData?.detail?.message) detail = errData.detail.message;
    } catch {}
    throw new Error(detail);
  }
  return response.json();
}

export interface ManualInspectionVideoPayload {
  name: string;
  media_url: string;
  media_type: string;
}

export async function saveManualInspectionReport(payload: {
  property_label?: string;
  inspection_type?: InspectionProtocolType;
  notes_text?: string;
  raw_transcript?: string;
  photos: LiveEvidencePhotoPayload[];
  videos: ManualInspectionVideoPayload[];
  project_id?: string;
  is_real_estate?: boolean;
}): Promise<Note> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/live/manual-report`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    let detail = `Błąd zapisywania własnej notatki z przeglądu (${response.status})`;
    try {
      const errData = await response.json();
      if (errData?.detail?.message) detail = errData.detail.message;
      else if (typeof errData?.detail === "string") detail = errData.detail;
    } catch {}
    throw new Error(detail);
  }
  return response.json();
}

export function resolveAgentOSPropertyUrl(
  propertyId?: string | null,
  rawUrl?: string | null
): string | undefined {
  const isProdHost =
    typeof window !== "undefined" &&
    window.location.hostname !== "localhost" &&
    window.location.hostname !== "127.0.0.1";

  const prodOrigin = "https://agent.przemokoduje.com";

  if (rawUrl) {
    if (isProdHost && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(rawUrl)) {
      return rawUrl.replace(/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i, prodOrigin);
    }
    return rawUrl;
  }

  if (propertyId) {
    return `${isProdHost ? prodOrigin : "http://localhost:3000"}/properties/${propertyId}`;
  }

  return undefined;
}

export async function sendNoteToAgentOS(noteId: string): Promise<Note> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/${noteId}/send-to-agentos`, {
    method: "POST",
    headers,
  });

  if (!response.ok) {
    let detail = `Błąd przesyłania do AgentOS: ${response.status}`;
    try {
      const errData = await response.json();
      if (errData?.detail?.message) detail = errData.detail.message;
      else if (errData?.message) detail = errData.message;
    } catch {}
    throw new Error(detail);
  }

  return response.json();
}

// ─── Pliki źródłowe dla AI & Generator Dokumentów Końcowych ───────────────────

export type InspectionProtocolType =
  | "annual_building_inspection"
  | "five_year_building_inspection"
  | "gas_installation_inspection"
  | "chimney_inspection"
  | "electrical_inspection"
  | "apartment_handover_inspection";

export type SourceCategory =
  | "previous_protocol"
  | "template"
  | "project_pdf"
  | "photo"
  | "other";

export type SourceScope = "note" | "global_template";

export interface NoteSourceFile {
  id: string;
  scope: SourceScope;
  name: string;
  category: SourceCategory;
  mime_type: string;
  size_bytes: number;
  url: string;
  blob_path?: string;
  include_in_ai: boolean;
  template_for_type?: InspectionProtocolType | null;
  has_extracted_text?: boolean;
  has_blueprint?: boolean;
  blueprint_fields_count?: number;
  blueprint_markdown?: string | null;
  created_at: string;
}

export interface NoteSourcesResponse {
  note_sources: NoteSourceFile[];
  global_templates: NoteSourceFile[];
}

export interface GeneratedDocumentSourceRef {
  id: string;
  name: string;
  category: SourceCategory;
  url?: string;
}

export interface ProtocolPhotoAttachment {
  id: string;
  url: string;
  caption: string;
  section?: string;
  topic_id?: string | null;
}

export type FloorPlanRoomType =
  | "living"
  | "bedroom"
  | "kitchen"
  | "bathroom"
  | "wc"
  | "hallway"
  | "balcony"
  | "storage"
  | "other";

export type WallSide = "top" | "right" | "bottom" | "left";

export interface FloorPlanOpening {
  id: string;
  wall: WallSide;
  offset: number;
  width_m: number;
  swing?: "in" | "out";
}

export type FloorPlanWallKind = "wall" | "partition" | "line";

export interface FloorPlanWall {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  kind: FloorPlanWallKind;
}

export interface FloorPlanPoint {
  x: number;
  y: number;
}

export interface FloorPlanRoom {
  id: string;
  name: string;
  type: FloorPlanRoomType;
  x: number;
  y: number;
  width: number;
  height: number;
  polygon?: FloorPlanPoint[];
  windows?: FloorPlanOpening[];
  doors?: FloorPlanOpening[];
}

export interface FloorPlanData {
  title?: string;
  scale_note?: string;
  north_deg?: number;
  total_area_declared?: string | null;
  rooms: FloorPlanRoom[];
  walls?: FloorPlanWall[];
  rendered_image_url?: string | null;
  rendered_image_style?: string | null;
  updated_at?: string;
}

export interface GeneratedDocument {
  id: string;
  document_type: string;
  document_type_label: string;
  protocol_number?: string | null;
  cover_photo_url?: string | null;
  title: string;
  content: string;
  used_sources: GeneratedDocumentSourceRef[];
  used_template_name?: string | null;
  attachments?: ProtocolPhotoAttachment[];
  google_doc_id?: string | null;
  google_doc_url?: string | null;
  floor_plan?: FloorPlanData | null;
  custom_instructions?: string;
  model_used?: string;
  created_at: string;
  updated_at: string;
}

export async function fetchNoteSources(noteId: string): Promise<NoteSourcesResponse> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/${noteId}/sources`, {
    method: "GET",
    headers,
  });
  if (!response.ok) {
    throw new Error(`Błąd pobierania plików źródłowych (${response.status})`);
  }
  return response.json();
}

export async function uploadNoteSourceFile(
  noteId: string,
  file: File,
  options?: {
    category?: SourceCategory;
    scope?: SourceScope;
    template_for_type?: InspectionProtocolType | null;
  }
): Promise<NoteSourceFile> {
  const LARGE_FILE_THRESHOLD = 18 * 1024 * 1024;
  const scope = options?.scope || "note";

  if (file.size > LARGE_FILE_THRESHOLD) {
    const jsonHeaders = await getAuthHeaders();
    const urlRes = await fetch(`${API_URL}/api/v1/notes/${noteId}/sources/upload-url`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({
        filename: file.name,
        content_type: file.type || "application/pdf",
        category: options?.category,
        scope,
        template_for_type: options?.template_for_type || undefined,
      }),
    });
    if (!urlRes.ok) {
      throw new Error(`Błąd inicjalizacji przesyłania dużego pliku (${urlRes.status})`);
    }
    const { signed_url, blob_path, content_type } = await urlRes.json();

    const putRes = await fetch(signed_url, {
      method: "PUT",
      headers: { "Content-Type": content_type },
      body: file,
    });
    if (!putRes.ok) {
      throw new Error(`Błąd zapisu dużego pliku w chmurze (${putRes.status})`);
    }

    const finRes = await fetch(`${API_URL}/api/v1/notes/${noteId}/sources/from-url`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({
        blob_path,
        filename: file.name,
        content_type,
        size_bytes: file.size,
        category: options?.category,
        scope,
        template_for_type: options?.template_for_type || undefined,
      }),
    });
    if (!finRes.ok) {
      throw new Error(`Błąd finalizacji pliku źródłowego (${finRes.status})`);
    }
    return finRes.json();
  }

  const headers = await getAuthHeaders(true);
  const formData = new FormData();
  formData.append("file", file);
  if (options?.category) {
    formData.append("category", options.category);
  }
  formData.append("scope", scope);
  if (options?.template_for_type) {
    formData.append("template_for_type", options.template_for_type);
  }

  const response = await fetch(`${API_URL}/api/v1/notes/${noteId}/sources/upload`, {
    method: "POST",
    headers,
    body: formData,
  });
  if (!response.ok) {
    let detail = `Błąd przesyłania pliku (${response.status})`;
    try {
      const errData = await response.json();
      if (errData?.detail) detail = typeof errData.detail === "string" ? errData.detail : detail;
    } catch {}
    throw new Error(detail);
  }
  return response.json();
}

export async function updateNoteSourceFile(
  noteId: string,
  sourceId: string,
  currentScope: SourceScope,
  updates: {
    include_in_ai?: boolean;
    category?: SourceCategory;
    name?: string;
    scope?: SourceScope;
    template_for_type?: InspectionProtocolType | "";
    blueprint_markdown?: string;
  }
): Promise<NoteSourceFile> {
  const headers = await getAuthHeaders();
  const response = await fetch(
    `${API_URL}/api/v1/notes/${noteId}/sources/${sourceId}?current_scope=${encodeURIComponent(currentScope)}`,
    {
      method: "PATCH",
      headers,
      body: JSON.stringify(updates),
    }
  );
  if (!response.ok) {
    throw new Error(`Błąd aktualizacji pliku źródłowego (${response.status})`);
  }
  return response.json();
}

export async function compileNoteSourceBlueprint(
  noteId: string,
  sourceId: string,
  scope: SourceScope
): Promise<NoteSourceFile> {
  const headers = await getAuthHeaders();
  const response = await fetch(
    `${API_URL}/api/v1/notes/${noteId}/sources/${sourceId}/compile-blueprint?scope=${encodeURIComponent(scope)}`,
    {
      method: "POST",
      headers,
    }
  );
  if (!response.ok) {
    let detail = `Błąd zamrażania układu wzoru (${response.status})`;
    try {
      const errData = await response.json();
      if (errData?.detail) detail = typeof errData.detail === "string" ? errData.detail : detail;
    } catch {}
    throw new Error(detail);
  }
  return response.json();
}

export async function deleteNoteSourceFile(
  noteId: string,
  sourceId: string,
  scope: SourceScope
): Promise<void> {
  const headers = await getAuthHeaders();
  const response = await fetch(
    `${API_URL}/api/v1/notes/${noteId}/sources/${sourceId}?scope=${encodeURIComponent(scope)}`,
    {
      method: "DELETE",
      headers,
    }
  );
  if (!response.ok) {
    throw new Error(`Błąd usuwania pliku źródłowego (${response.status})`);
  }
}

export async function fetchGeneratedDocuments(noteId: string): Promise<GeneratedDocument[]> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/${noteId}/documents`, {
    method: "GET",
    headers,
  });
  if (!response.ok) {
    throw new Error(`Błąd pobierania wygenerowanych dokumentów (${response.status})`);
  }
  return response.json();
}

export async function generateFinalDocument(
  noteId: string,
  payload: {
    document_type?: InspectionProtocolType | string;
    source_ids?: string[];
    global_template_ids?: string[];
    inspector_name?: string;
    license_number?: string;
    inspection_date?: string;
    property_address?: string;
    protocol_number?: string;
    cover_photo_url?: string;
    device_info?: string;
    extra_param?: string;
    custom_instructions?: string;
  }
): Promise<GeneratedDocument> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/${noteId}/documents/generate`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      document_type: "annual_building_inspection",
      ...payload,
    }),
  });
  if (!response.ok) {
    let detail = `Błąd generowania dokumentu (${response.status})`;
    try {
      const errData = await response.json();
      if (errData?.detail) detail = typeof errData.detail === "string" ? errData.detail : detail;
    } catch {}
    throw new Error(detail);
  }
  return response.json();
}

export async function updateGeneratedDocument(
  noteId: string,
  docId: string,
  updates: {
    title?: string;
    content?: string;
    cover_photo_url?: string | null;
    attachments?: ProtocolPhotoAttachment[];
    google_doc_id?: string | null;
    google_doc_url?: string | null;
    floor_plan?: FloorPlanData | null;
  }
): Promise<GeneratedDocument> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/${noteId}/documents/${docId}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify(updates),
  });
  if (!response.ok) {
    throw new Error(`Błąd zapisu dokumentu (${response.status})`);
  }
  return response.json();
}

export async function generateProtocolFloorPlan(
  noteId: string,
  docId: string,
  payload: {
    refinement_instruction?: string;
    current_floor_plan?: FloorPlanData | null;
  } = {}
): Promise<GeneratedDocument> {
  const headers = await getAuthHeaders();
  const response = await fetch(
    `${API_URL}/api/v1/notes/${noteId}/documents/${docId}/floor-plan/generate`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    }
  );
  if (!response.ok) {
    let detail = `Błąd generowania rzutu 2D (${response.status})`;
    try {
      const errData = await response.json();
      if (errData?.detail) detail = typeof errData.detail === "string" ? errData.detail : detail;
    } catch {}
    throw new Error(detail);
  }
  return response.json();
}

export async function renderProtocolFloorPlanVisual(
  noteId: string,
  docId: string,
  payload: {
    floor_plan: FloorPlanData;
    sketch_data_url?: string;
    style: "2d_furnished" | "3d_isometric";
    extra_notes?: string;
    add_to_gallery?: boolean;
  }
): Promise<GeneratedDocument> {
  const headers = await getAuthHeaders();
  const response = await fetch(
    `${API_URL}/api/v1/notes/${noteId}/documents/${docId}/floor-plan/render-visual`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    }
  );
  if (!response.ok) {
    let detail = `Błąd renderowania wizualizacji rzutu (${response.status})`;
    try {
      const errData = await response.json();
      if (errData?.detail) detail = typeof errData.detail === "string" ? errData.detail : detail;
    } catch {}
    throw new Error(detail);
  }
  return response.json();
}

export async function saveProtocolFloorPlanPng(
  noteId: string,
  docId: string,
  imageDataUrl: string,
  caption?: string
): Promise<GeneratedDocument> {
  const headers = await getAuthHeaders();
  const response = await fetch(
    `${API_URL}/api/v1/notes/${noteId}/documents/${docId}/floor-plan/save-png`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        image_data_url: imageDataUrl,
        caption: caption || "Rzut poglądowy mieszkania 2D",
      }),
    }
  );
  if (!response.ok) {
    let detail = `Błąd zapisu rzutu PNG do galerii (${response.status})`;
    try {
      const errData = await response.json();
      if (errData?.detail) detail = typeof errData.detail === "string" ? errData.detail : detail;
    } catch {}
    throw new Error(detail);
  }
  return response.json();
}

export async function uploadProtocolCoverPhoto(
  noteId: string,
  docId: string,
  file: File
): Promise<GeneratedDocument> {
  const headers = await getAuthHeaders(true);
  const formData = new FormData();
  formData.append("file", file);

  const response = await fetch(
    `${API_URL}/api/v1/notes/${noteId}/documents/${docId}/cover-photo`,
    {
      method: "POST",
      headers,
      body: formData,
    }
  );
  if (!response.ok) {
    let detail = `Błąd zmiany zdjęcia tytułowego (${response.status})`;
    try {
      const errData = await response.json();
      if (errData?.detail) detail = typeof errData.detail === "string" ? errData.detail : detail;
    } catch {}
    throw new Error(detail);
  }
  return response.json();
}

export async function uploadProtocolAttachment(
  noteId: string,
  docId: string,
  file: File,
  options?: {
    caption?: string;
    section?: string;
    topic_id?: string;
  }
): Promise<GeneratedDocument> {
  const headers = await getAuthHeaders(true);
  const formData = new FormData();
  formData.append("file", file);
  if (options?.caption) formData.append("caption", options.caption);
  if (options?.section) formData.append("section", options.section);
  if (options?.topic_id) formData.append("topic_id", options.topic_id);

  const response = await fetch(
    `${API_URL}/api/v1/notes/${noteId}/documents/${docId}/attachments`,
    {
      method: "POST",
      headers,
      body: formData,
    }
  );
  if (!response.ok) {
    let detail = `Błąd dodawania zdjęcia do protokołu (${response.status})`;
    try {
      const errData = await response.json();
      if (errData?.detail) detail = typeof errData.detail === "string" ? errData.detail : detail;
    } catch {}
    throw new Error(detail);
  }
  return response.json();
}

export async function deleteGeneratedDocument(noteId: string, docId: string): Promise<void> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/notes/${noteId}/documents/${docId}`, {
    method: "DELETE",
    headers,
  });
  if (!response.ok) {
    throw new Error(`Błąd usuwania dokumentu (${response.status})`);
  }
}

export interface ProtocolPhotoTopic {
  id: string;
  title: string;
  section: string;
  auto_caption: string;
  reason: string;
  priority: "high" | "medium" | "low";
}

export interface FrameCandidatePayload {
  id: string;
  source_type: "video" | "photo";
  label: string;
  time_sec?: number;
  data_url?: string;
  image_url?: string;
}

export interface PhotoTopicMatchItem {
  candidate_id: string;
  confidence: "high" | "medium" | "low";
  reason: string;
}

export async function suggestProtocolPhotoTopics(
  noteId: string,
  payload: {
    protocol_content?: string;
    document_type?: InspectionProtocolType | string;
    max_topics?: number;
  } = {}
): Promise<{ topics: ProtocolPhotoTopic[]; model_used: string }> {
  const headers = await getAuthHeaders();
  const response = await fetch(
    `${API_URL}/api/v1/notes/${noteId}/documents/suggest-photo-topics`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    }
  );
  if (!response.ok) {
    let detail = `Błąd proponowania tematów zdjęć (${response.status})`;
    try {
      const errData = await response.json();
      if (errData?.detail) detail = typeof errData.detail === "string" ? errData.detail : detail;
    } catch {}
    throw new Error(detail);
  }
  return response.json();
}

export interface UserQuotaStatus {
  plan: "free" | "pro" | "admin";
  ai_enabled: boolean;
  ai_blocked: boolean;
  email_verified: boolean;
  require_verified_email_for_free: boolean;
  today: string;
  month: string;
  free_trial: {
    calls_used: number;
    calls_limit: number;
    image_used: number;
    image_limit: number;
    live_used: number;
    live_limit: number;
  };
  pro_limits: {
    daily_calls_used: number;
    daily_calls_limit: number;
    daily_image_used: number;
    daily_image_limit: number;
    daily_live_used: number;
    daily_live_limit: number;
    monthly_cost_usd: number;
    monthly_cost_pln: number;
    monthly_cost_cap_usd: number;
    monthly_cost_cap_pln: number;
  };
}

export async function fetchUserQuota(): Promise<UserQuotaStatus> {
  const headers = await getAuthHeaders();
  const response = await fetch(`${API_URL}/api/v1/users/quota`, { headers });
  if (!response.ok) {
    throw new Error(`Błąd pobierania limitów konta (${response.status})`);
  }
  return response.json();
}

export async function matchProtocolPhotoTopics(
  noteId: string,
  payload: {
    topics: ProtocolPhotoTopic[];
    candidates: FrameCandidatePayload[];
  }
): Promise<{ matches: Record<string, PhotoTopicMatchItem[]>; model_used: string }> {
  const headers = await getAuthHeaders();
  const response = await fetch(
    `${API_URL}/api/v1/notes/${noteId}/documents/match-photo-topics`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    }
  );
  if (!response.ok) {
    let detail = `Błąd dopasowywania klatek do tematów (${response.status})`;
    try {
      const errData = await response.json();
      if (errData?.detail) detail = typeof errData.detail === "string" ? errData.detail : detail;
    } catch {}
    throw new Error(detail);
  }
  return response.json();
}



function triggerBlobDownload(blob: Blob, filename: string) {
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
}

function parseFilenameFromDisposition(
  header: string | null,
  fallback: string
): string {
  if (!header) return fallback;
  const match = header.match(/filename\*?=(?:UTF-8''|")?([^";\n]+)/i);
  if (match?.[1]) {
    try {
      return decodeURIComponent(match[1].replace(/"/g, "").trim());
    } catch {
      return match[1].replace(/"/g, "").trim();
    }
  }
  return fallback;
}

export async function downloadNoteZip(
  noteId: string,
  includeMedia = true,
  fallbackTitle = "KeepGoals_Paczka"
): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await fetch(
    `${API_URL}/api/v1/notes/${encodeURIComponent(noteId)}/export-zip?include_media=${includeMedia ? "true" : "false"}`,
    { method: "GET", headers }
  );
  if (!res.ok) {
    throw new Error(`Nie udało się wygenerować paczki ZIP (${res.status})`);
  }
  const blob = await res.blob();
  const safeFallback = `${fallbackTitle.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 50) || "KeepGoals_Paczka"}.zip`;
  const filename = parseFilenameFromDisposition(
    res.headers.get("content-disposition"),
    safeFallback
  );
  triggerBlobDownload(blob, filename);
}

export async function downloadNoteMediaFile(
  noteId: string,
  url: string,
  filename?: string
): Promise<void> {
  if (url.startsWith("data:")) {
    const res = await fetch(url);
    const blob = await res.blob();
    triggerBlobDownload(blob, filename || "material");
    return;
  }

  const headers = await getAuthHeaders();
  const params = new URLSearchParams({ url });
  if (filename) params.set("filename", filename);

  const res = await fetch(
    `${API_URL}/api/v1/notes/${encodeURIComponent(noteId)}/download-media?${params.toString()}`,
    { method: "GET", headers }
  );
  if (!res.ok) {
    throw new Error(`Nie udało się pobrać pliku (${res.status})`);
  }
  const blob = await res.blob();
  const resolvedName = parseFilenameFromDisposition(
    res.headers.get("content-disposition"),
    filename || "material"
  );
  triggerBlobDownload(blob, resolvedName);
}

export interface VoiceSupplementIntegrityReport {
  all_original_lines_preserved: boolean;
  original_lines_count: number;
  missing_original_lines_count: number;
  missing_original_lines: string[];
  original_tasks_count: number;
  missing_original_tasks_count: number;
  missing_original_tasks: string[];
  added_lines_count: number;
  added_lines: string[];
}

export interface VoiceSupplementAnalysisResponse {
  base_content_hash: string;
  raw_transcript: string;
  subnote_title: string;
  summary: string;
  append_markdown: string;
  merged_markdown: string;
  audio_url?: string | null;
  audio_type?: string | null;
  sketch_url?: string | null;
  suggested_assignees: string[];
  replace_events?: boolean;
  events: NoteEvent[];
  integrity: VoiceSupplementIntegrityReport;
}

export interface VoiceSupplementApplyPayload {
  mode: "append" | "merge";
  base_content_hash: string;
  subnote_title?: string;
  summary?: string;
  append_markdown: string;
  merged_markdown?: string;
  raw_transcript?: string;
  audio_url?: string | null;
  audio_type?: string | null;
  sketch_url?: string | null;
  sketch_scene?: EditableDiagramScene | null;
  events?: NoteEvent[];
  replace_events?: boolean;
  suggested_assignees?: string[];
  explicit_consent: boolean;
  allow_modifications_consent?: boolean;
}

export interface VoiceSupplementApplyResponse {
  note: Note;
  revision_id: string;
  mode: "append" | "merge";
}

export async function analyzeVoiceSupplement(
  noteId: string,
  audioBlob: Blob | null,
  extraText = "",
  sketchBlob: Blob | null = null
): Promise<VoiceSupplementAnalysisResponse> {
  const headers = await getAuthHeaders(true);
  const formData = new FormData();
  if (audioBlob) {
    const ext = audioBlob.type.includes("mp4")
      ? "mp4"
      : audioBlob.type.includes("mpeg")
        ? "mp3"
        : audioBlob.type.includes("ogg")
          ? "ogg"
          : "webm";
    formData.append("file", audioBlob, `subnote_${Date.now()}.${ext}`);
  }
  if (sketchBlob) {
    formData.append("sketch_file", sketchBlob, `sketch_${Date.now()}.png`);
  }
  if (extraText.trim()) {
    formData.append("extra_text", extraText.trim());
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 75000);
  let response: Response;
  try {
    response = await fetch(
      `${API_URL}/api/v1/notes/${encodeURIComponent(noteId)}/voice-supplement/analyze`,
      {
        method: "POST",
        headers,
        body: formData,
        signal: controller.signal,
      }
    );
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error("Przekroczono czas oczekiwania na analizę AI. Spróbuj ponownie.");
    }
    throw err;
  } finally {
    window.clearTimeout(timeoutId);
  }
  if (!response.ok) {
    const errBody = await response.json().catch(() => null);
    const msg =
      errBody?.detail?.message ||
      (typeof errBody?.detail === "string" ? errBody.detail : null) ||
      `Nie udało się przeanalizować nagrania (${response.status})`;
    throw new Error(msg);
  }
  return response.json();
}

export async function applyVoiceSupplement(
  noteId: string,
  payload: VoiceSupplementApplyPayload
): Promise<VoiceSupplementApplyResponse> {
  const headers = await getAuthHeaders();
  const response = await fetch(
    `${API_URL}/api/v1/notes/${encodeURIComponent(noteId)}/voice-supplement/apply`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    }
  );
  if (!response.ok) {
    const errBody = await response.json().catch(() => null);
    const msg =
      errBody?.detail?.message ||
      (typeof errBody?.detail === "string" ? errBody.detail : null) ||
      `Nie udało się zapisać uzupełnienia (${response.status})`;
    throw new Error(msg);
  }
  return response.json();
}

export async function appendNoteSketch(
  noteId: string,
  sketchBlob: Blob,
  caption = "",
  options?: {
    sketchScene?: EditableDiagramScene | null;
    subnoteId?: string | null;
  }
): Promise<{ note: Note; revision_id: string; sketch_url: string }> {
  const headers = await getAuthHeaders(true);
  const formData = new FormData();
  formData.append("file", sketchBlob, `sketch_${Date.now()}.png`);
  if (caption.trim()) {
    formData.append("caption", caption.trim());
  }
  if (options?.sketchScene) {
    formData.append("sketch_scene_json", JSON.stringify(options.sketchScene));
  }
  if (options?.subnoteId) {
    formData.append("subnote_id", options.subnoteId);
  }

  const response = await fetch(
    `${API_URL}/api/v1/notes/${encodeURIComponent(noteId)}/sketch`,
    {
      method: "POST",
      headers,
      body: formData,
    }
  );
  if (!response.ok) {
    const errBody = await response.json().catch(() => null);
    const msg =
      errBody?.detail?.message ||
      (typeof errBody?.detail === "string" ? errBody.detail : null) ||
      `Nie udało się zapisać szkicu (${response.status})`;
    throw new Error(msg);
  }
  return response.json();
}

export interface EditableDiagramElement {
  id: string;
  type: "rect" | "ellipse" | "arrow" | "line" | "text" | "freehand";
  x: number;
  y: number;
  w?: number;
  h?: number;
  x2?: number;
  y2?: number;
  points?: Array<{ x: number; y: number }>;
  label?: string;
  stroke?: string;
  fill?: string;
  strokeWidth?: number;
  fontSize?: number;
  dashed?: boolean;
  rounded?: boolean;
}

export interface EditableDiagramScene {
  width: number;
  height: number;
  title: string;
  summary: string;
  elements: EditableDiagramElement[];
}

export async function refineSketchWithAi(
  noteId: string,
  sketchBlob: Blob | null,
  instruction = "",
  existingScene: EditableDiagramScene | null = null
): Promise<EditableDiagramScene> {
  const headers = await getAuthHeaders(true);
  const formData = new FormData();
  if (sketchBlob) {
    formData.append("file", sketchBlob, `sketch_${Date.now()}.png`);
  }
  if (instruction.trim()) {
    formData.append("instruction", instruction.trim());
  }
  if (existingScene) {
    formData.append("existing_scene_json", JSON.stringify(existingScene));
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 65000);
  let response: Response;
  try {
    response = await fetch(
      `${API_URL}/api/v1/notes/${encodeURIComponent(noteId)}/sketch/ai-refine`,
      {
        method: "POST",
        headers,
        body: formData,
        signal: controller.signal,
      }
    );
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error("Przekroczono czas oczekiwania na odpowiedź AI. Spróbuj ponownie.");
    }
    throw err;
  } finally {
    window.clearTimeout(timeoutId);
  }
  if (!response.ok) {
    const errBody = await response.json().catch(() => null);
    const msg =
      errBody?.detail?.message ||
      (typeof errBody?.detail === "string" ? errBody.detail : null) ||
      `Nie udało się wygenerować wersji AI szkicu (${response.status})`;
    throw new Error(msg);
  }
  return response.json();
}

export async function updateNoteSubnote(
  noteId: string,
  subnoteId: string,
  patch: { title?: string; content?: string }
): Promise<Note> {
  const headers = await getAuthHeaders();
  const response = await fetch(
    `${API_URL}/api/v1/notes/${encodeURIComponent(noteId)}/subnotes/${encodeURIComponent(subnoteId)}`,
    {
      method: "PATCH",
      headers,
      body: JSON.stringify(patch),
    }
  );
  if (!response.ok) {
    throw new Error(`Nie udało się zaktualizować subnotatki (${response.status})`);
  }
  return response.json();
}

export async function deleteNoteSubnote(
  noteId: string,
  subnoteId: string
): Promise<{ note: Note; revision_id: string | null }> {
  const headers = await getAuthHeaders();
  const response = await fetch(
    `${API_URL}/api/v1/notes/${encodeURIComponent(noteId)}/subnotes/${encodeURIComponent(subnoteId)}`,
    {
      method: "DELETE",
      headers,
    }
  );
  if (!response.ok) {
    throw new Error(`Nie udało się usunąć subnotatki (${response.status})`);
  }
  return response.json();
}

export async function organizeLegacySubnotes(
  noteId: string
): Promise<{ note: Note; revision_id: string | null; migrated_count: number }> {
  const headers = await getAuthHeaders();
  const response = await fetch(
    `${API_URL}/api/v1/notes/${encodeURIComponent(noteId)}/subnotes/organize-legacy`,
    {
      method: "POST",
      headers,
    }
  );
  if (!response.ok) {
    throw new Error(`Nie udało się uporządkować subnotatek (${response.status})`);
  }
  return response.json();
}

export async function restoreNoteRevision(noteId: string, revisionId: string): Promise<Note> {
  const headers = await getAuthHeaders();
  const response = await fetch(
    `${API_URL}/api/v1/notes/${encodeURIComponent(noteId)}/revisions/${encodeURIComponent(revisionId)}/restore`,
    {
      method: "POST",
      headers,
    }
  );
  if (!response.ok) {
    const errBody = await response.json().catch(() => null);
    const msg =
      errBody?.detail?.message ||
      (typeof errBody?.detail === "string" ? errBody.detail : null) ||
      `Nie udało się przywrócić poprzedniej wersji (${response.status})`;
    throw new Error(msg);
  }
  return response.json();
}
