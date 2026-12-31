import type { Note, ReceivedDelegation } from "../services/api";

export const DELEGATED_NOTE_ID_PREFIX = "delegated:";

export function makeDelegatedNoteId(shareToken: string): string {
  return `${DELEGATED_NOTE_ID_PREFIX}${shareToken}`;
}

export function isReceivedDelegationNote(note: Note | null | undefined): boolean {
  return Boolean(note?.received_delegation?.share_token);
}

/**
 * Mapuje otrzymaną delegację na pełny obiekt `Note`, aby mogła być renderowana
 * w identyczny sposób jak notatki własne — tym samym komponentem `NoteCard`
 * na Dashboardzie i tym samym `NoteModal` w pełnym widoku (bez otwierania nowej karty).
 */
export function receivedDelegationToNote(del: ReceivedDelegation): Note {
  return {
    id: makeDelegatedNoteId(del.share_token),
    title: del.title || "Przekazane zadanie",
    content: del.ai_summary_for_delegate || del.note_content || "",
    note_type: del.note_type || "generic",
    user_id: "",
    created_at: del.note_created_at || del.created_at || new Date().toISOString(),
    updated_at: del.updated_at || del.created_at,
    media_url: del.media_url || undefined,
    media_type: del.media_type || undefined,
    raw_transcript: del.raw_transcript || undefined,
    processing_status: "completed",
    events: del.events || [],
    inspection_type: del.inspection_type || undefined,
    is_real_estate: Boolean(del.is_real_estate),
    color: del.color || "default",
    subnotes: del.subnotes || [],
    received_delegation: {
      id: del.id,
      note_id: del.note_id,
      share_token: del.share_token,
      delegated_to_name: del.delegated_to_name,
      delegated_to_email: del.delegated_to_email,
      delegation_status: del.delegation_status,
      sender_name: del.sender_name,
      sender_email: del.sender_email,
      created_at: del.created_at,
      completed_at: del.completed_at,
      owner_content: del.note_content,
    },
  };
}
