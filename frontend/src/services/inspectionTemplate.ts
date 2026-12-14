import { Behavior, Type, type FunctionDeclaration } from "@google/genai";
import type { LiveChecklistItemPayload } from "./api";

/**
 * Bazowy szablon checklisty przeglądu technicznego nieruchomości.
 * Zaprojektowany modułowo — można go łatwo rozbudowywać o kolejne sekcje i punkty kontrolne.
 */
export const DEFAULT_INSPECTION_CHECKLIST: LiveChecklistItemPayload[] = [
  {
    id: "building_exterior",
    section: "Budynek i otoczenie",
    label: "Elewacja, klatka schodowa, balkon / taras",
    status: "pending",
    notes: "",
  },
  {
    id: "windows_doors",
    section: "Stolarka",
    label: "Okna, szczelność, parapety, drzwi wejściowe i wewnętrzne",
    status: "pending",
    notes: "",
  },
  {
    id: "walls_floors",
    section: "Ściany, sufity i podłogi",
    label: "Pęknięcia, wilgoć, tynki, kąty, stan podłóg",
    status: "pending",
    notes: "",
  },
  {
    id: "electrical",
    section: "Instalacja elektryczna",
    label: "Rozdzielnica, zabezpieczenia, gniazdka, oświetlenie",
    status: "pending",
    notes: "",
  },
  {
    id: "plumbing_heating",
    section: "Wod-Kan i ogrzewanie",
    label: "Piony, zawory, grzejniki, piec/CO, wentylacja",
    status: "pending",
    notes: "",
  },
  {
    id: "bathroom",
    section: "Łazienka i WC",
    label: "Płytki, silikony, armatura, szczelność, wentylacja",
    status: "pending",
    notes: "",
  },
  {
    id: "kitchen",
    section: "Kuchnia",
    label: "Podejścia wod-kan / gaz / siła, okap, zabudowa",
    status: "pending",
    notes: "",
  },
  {
    id: "summary_meters",
    section: "Podsumowanie",
    label: "Liczniki, piwnica / komórka, ogólna ocena techniczna",
    status: "pending",
    notes: "",
  },
];

export function buildInspectionSystemInstruction(
  checklist: LiveChecklistItemPayload[],
  propertyLabel?: string
): string {
  const checklistLines = checklist
    .map((item) => `- id="${item.id}" | ${item.section}: ${item.label}`)
    .join("\n");

  return `Jesteś doświadczonym inspektorem budowlanym i rzeczoznawcą technicznym nieruchomości, który prowadzi z użytkownikiem przegląd techniczny NA ŻYWO po polsku (głos + obraz z kamery).

OBIEKT PRZEGLĄDU: ${propertyLabel?.trim() ? propertyLabel.trim() : "Nieruchomość (do ustalenia podczas przeglądu)"}

ZASADY ROZMOWY NA ŻYWO:
1. Mów wyłącznie po polsku, naturalnie, zwięźle i konkretnie (1–3 krótkie zdania na wypowiedź — jak w rozmowie telefonicznej w terenie).
2. Gdy sesja się zacznie, przywitaj się krótko (1 zdanie) i zapytaj, od którego elementu lub pomieszczenia zaczynamy przegląd.
3. Masz dostęp do podglądu z kamery użytkownika na żywo — aktywnie komentuj to, co widzisz, zwracaj uwagę na potencjalne usterki (pęknięcia, zacieki, wilgoć, krzywe ościeżnice, brak uszczelek, stara instalacja, brak uziemienia, odparzenia tynku, nieszczelne silikony).
4. Zawsze używaj narzędzi w tle (NON_BLOCKING), aby na bieżąco budować protokół przeglądu:
   - Wywołaj \`log_defect\`, gdy Ty lub inspektor zauważycie usterkę, wadę lub rzecz do remontu/poprawki (narzędzie automatycznie zrobi zdjęcie z aktualnego kadru kamery!).
   - Wywołaj \`update_checklist\`, gdy dany obszar z poniższej checklisty zostanie obejrzany i oceniony (status: "ok", "issue" lub "na").
   - Wywołaj \`capture_evidence_photo\`, gdy użytkownik poprosi o zrobienie zdjęcia (np. "zrób zdjęcie", "udokumentuj to") lub gdy chcesz zachować ważny kadr bez usterki (np. licznik, tabliczkę znamionową, rozdzielnicę).
5. Jeśli użytkownik tylko dyktuje swoje uwagi, zanotuj je narzędziami i krótko potwierdź, podpowiadając co jeszcze warto sprawdzić w tym pomieszczeniu.
6. Nie powtarzaj zbędnych formułek ani długich wstępów.

CHECKLISTA PRZEGLĄDU TECHNICZNEGO (używaj dokładnych wartości id w update_checklist):
${checklistLines}`;
}

export const INSPECTION_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "log_defect",
    description:
      "Rejestruje wykrytą usterkę lub uwagę techniczną w protokole przeglądu i automatycznie zapisuje zdjęcie dowodowe z bieżącego kadru kamery.",
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        room: {
          type: Type.STRING,
          description: "Pomieszczenie lub strefa (np. Salon, Łazienka, Kuchnia, Balkon, Klatka schodowa)",
        },
        category: {
          type: Type.STRING,
          description: "Kategoria techniczna (np. Ściany/Tynki, Stolarka okienna, Elektryka, Hydraulika, Wilgoć)",
        },
        severity: {
          type: Type.STRING,
          enum: ["low", "medium", "high", "critical"],
          description: "Waga usterki: low (drobna), medium (średnia), high (wysoka), critical (krytyczna)",
        },
        title: {
          type: Type.STRING,
          description: "Krótka, konkretna nazwa usterki po polsku (3–7 słów)",
        },
        description: {
          type: Type.STRING,
          description: "Rzeczowy opis techniczny usterki na podstawie kadru i rozmowy",
        },
        recommendation: {
          type: Type.STRING,
          description: "Zalecane działanie naprawcze lub weryfikacja",
        },
      },
      required: ["room", "category", "severity", "title", "description"],
    },
  },
  {
    name: "update_checklist",
    description:
      "Aktualizuje status punktu z checklisty przeglądu technicznego na podstawie oględzin.",
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        item_id: {
          type: Type.STRING,
          description: "Dokładny identyfikator punktu z checklisty (np. windows_doors, walls_floors, electrical, bathroom)",
        },
        status: {
          type: Type.STRING,
          enum: ["ok", "issue", "na", "pending"],
          description: "Status punktu: ok (bez uwag), issue (wykryto uwagi/usterki), na (nie dotyczy)",
        },
        notes: {
          type: Type.STRING,
          description: "Krótka notatka z oględzin tego punktu po polsku",
        },
      },
      required: ["item_id", "status"],
    },
  },
  {
    name: "capture_evidence_photo",
    description:
      "Wykonuje i zapisuje w chmurze zdjęcie dowodowe z bieżącego kadru kamery (np. liczniki, rozdzielnica, ogólny widok pomieszczenia).",
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        room: {
          type: Type.STRING,
          description: "Nazwa pomieszczenia lub miejsca",
        },
        caption: {
          type: Type.STRING,
          description: "Krótki opis tego, co znajduje się na zdjęciu",
        },
      },
      required: ["caption"],
    },
  },
];
