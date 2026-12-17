import {
  GoogleAuthProvider,
  reauthenticateWithPopup,
  signInWithPopup,
} from "firebase/auth";
import { auth, isDemoMode } from "../config/firebase";
import type { ProtocolPhotoAttachment } from "./api";

export type GoogleDocsGalleryLayout = "grid4" | "grid6" | "large2";

const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";

let cachedDriveToken: string | null = null;
let cachedDriveTokenExpiresAt = 0;

export function hasCachedDriveToken(): boolean {
  return Boolean(cachedDriveToken && Date.now() < cachedDriveTokenExpiresAt);
}

export function clearCachedDriveToken(): void {
  cachedDriveToken = null;
  cachedDriveTokenExpiresAt = 0;
}

/**
 * Pobiera token OAuth Google z zakresem `drive.file` (dostęp wyłącznie do plików tworzonych przez KeepGoals).
 * Token jest cachowany w pamięci przez ~48 min, dzięki czemu kolejne eksporty nie wymagają ponownego popupu.
 */
export async function getGoogleDriveAccessToken(forceRefresh = false): Promise<string> {
  if (isDemoMode) {
    throw new Error("Eksport do Dokumentów Google wymaga zalogowania na prawdziwe konto Google.");
  }
  if (!forceRefresh && hasCachedDriveToken() && cachedDriveToken) {
    return cachedDriveToken;
  }

  const provider = new GoogleAuthProvider();
  provider.addScope(DRIVE_FILE_SCOPE);
  if (auth.currentUser?.email) {
    provider.setCustomParameters({
      login_hint: auth.currentUser.email,
      prompt: forceRefresh ? "consent" : "select_account",
    });
  }

  const hasGoogleProvider = Boolean(
    auth.currentUser?.providerData?.some((p: any) => p.providerId === "google.com")
  );

  let result;
  try {
    if (auth.currentUser && hasGoogleProvider) {
      result = await reauthenticateWithPopup(auth.currentUser, provider);
    } else {
      result = await signInWithPopup(auth, provider);
    }
  } catch (err: any) {
    const code = err?.code || "";
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
      throw new Error("Anulowano logowanie do Dysku Google.");
    }
    if (code === "auth/popup-blocked") {
      throw new Error(
        "Przeglądarka zablokowała okno logowania Google. Zezwól na wyskakujące okna dla tej strony i spróbuj ponownie."
      );
    }
    throw new Error(err?.message || "Nie udało się uzyskać uprawnień do Dokumentów Google.");
  }

  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken;
  if (!accessToken) {
    throw new Error(
      "Google nie zwrócił tokenu dostępu do Dysku Google. Spróbuj ponownie i zaznacz zgodę na tworzenie plików."
    );
  }

  cachedDriveToken = accessToken;
  cachedDriveTokenExpiresAt = Date.now() + 48 * 60 * 1000;
  return accessToken;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Dodaje jawne style inline (tabele z obramowaniem, nagłówki, obrazy),
 * ponieważ importer HTML -> Google Docs najlepiej respektuje style inline i atrybuty HTML.
 */
function styleBodyHtmlForGoogleDocs(rawBodyHtml: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${rawBodyHtml}</div>`, "text/html");
  const root = doc.body.firstElementChild as HTMLElement | null;
  if (!root) return rawBodyHtml;

  root.querySelectorAll(".no-print").forEach((el) => el.remove());

  root.querySelectorAll("h1").forEach((el) => {
    el.setAttribute(
      "style",
      "font-size:18pt; font-weight:bold; color:#111827; margin-top:0; margin-bottom:10pt; border-bottom:1.5pt solid #111827; padding-bottom:4pt;"
    );
  });

  root.querySelectorAll("h2").forEach((el) => {
    el.setAttribute(
      "style",
      "font-size:13pt; font-weight:bold; color:#111827; margin-top:16pt; margin-bottom:6pt; border-bottom:1pt solid #d1d5db; padding-bottom:3pt;"
    );
  });

  root.querySelectorAll("h3").forEach((el) => {
    el.setAttribute(
      "style",
      "font-size:11pt; font-weight:bold; color:#1f2937; margin-top:12pt; margin-bottom:4pt;"
    );
  });

  root.querySelectorAll("p").forEach((el) => {
    el.setAttribute("style", "font-size:10.5pt; line-height:1.45; margin-top:0; margin-bottom:6pt;");
  });

  root.querySelectorAll("table").forEach((el) => {
    el.setAttribute("border", "1");
    el.setAttribute("cellspacing", "0");
    el.setAttribute("cellpadding", "6");
    el.setAttribute(
      "style",
      "width:100%; border-collapse:collapse; margin-top:8pt; margin-bottom:10pt; font-size:9.5pt;"
    );
  });

  root.querySelectorAll("th").forEach((el) => {
    el.setAttribute(
      "style",
      "background-color:#f3f4f6; font-weight:bold; text-align:left; border:1pt solid #9ca3af; padding:5pt 6pt; vertical-align:top;"
    );
  });

  root.querySelectorAll("td").forEach((el) => {
    el.setAttribute(
      "style",
      "border:1pt solid #9ca3af; padding:5pt 6pt; vertical-align:top; text-align:left;"
    );
  });

  root.querySelectorAll("img").forEach((img) => {
    img.setAttribute("width", "420");
    img.setAttribute("style", "max-width:420px; height:auto; margin:6pt 0;");
  });

  return root.innerHTML;
}

function buildGoogleDocsGalleryHtml(
  attachments: ProtocolPhotoAttachment[],
  layout: GoogleDocsGalleryLayout,
  protocolTitle: string
): string {
  if (!attachments || attachments.length === 0) return "";

  const cols = layout === "large2" ? 1 : 2;
  const imgWidthPx = layout === "large2" ? 560 : 285;
  const rows: string[] = [];

  for (let i = 0; i < attachments.length; i += cols) {
    const slice = attachments.slice(i, i + cols);
    const cells = slice.map((att, offset) => {
      const photoNum = i + offset + 1;
      const sectionText =
        att.section && att.section.trim() && att.section !== "Dokumentacja fotograficzna"
          ? ` · ${escapeHtml(att.section.trim())}`
          : "";
      return `
        <td style="width:${cols === 1 ? "100%" : "50%"}; border:1pt solid #cbd5e1; padding:8pt; vertical-align:top; background-color:#ffffff;">
          <p style="margin:0 0 6pt 0; text-align:center;">
            <img src="${escapeHtml(att.url)}" alt="${escapeHtml(att.caption)}" width="${imgWidthPx}" style="width:${imgWidthPx}px; max-width:100%; height:auto;" />
          </p>
          <p style="margin:0 0 2pt 0; font-size:9pt; font-weight:bold; color:#111827;">
            Fot. ${photoNum}.${sectionText}
          </p>
          <p style="margin:0; font-size:9pt; color:#374151; line-height:1.35;">
            ${escapeHtml(att.caption)}
          </p>
        </td>`;
    });

    if (cols === 2 && slice.length === 1) {
      cells.push(`<td style="width:50%; border:none; padding:8pt;"></td>`);
    }

    rows.push(`<tr>${cells.join("")}</tr>`);
  }

  return `
  <div style="page-break-before: always; break-before: page;"></div>
  <h2 style="font-size:14pt; font-weight:bold; color:#111827; margin-top:6pt; margin-bottom:4pt; border-bottom:1.5pt solid #111827; padding-bottom:4pt;">
    Załącznik — Dokumentacja fotograficzna (${attachments.length})
  </h2>
  <p style="font-size:9.5pt; color:#4b5563; margin-top:0; margin-bottom:10pt;">
    ${escapeHtml(protocolTitle)}
  </p>
  <table cellspacing="8" cellpadding="6" style="width:100%; border-collapse:separate; border-spacing:6pt;">
    <tbody>
      ${rows.join("\n")}
    </tbody>
  </table>`;
}

export function buildGoogleDocsHtml(
  title: string,
  bodyInnerHtml: string,
  attachments: ProtocolPhotoAttachment[],
  layout: GoogleDocsGalleryLayout
): string {
  const styledBody = styleBodyHtmlForGoogleDocs(bodyInnerHtml);
  const galleryHtml = buildGoogleDocsGalleryHtml(attachments, layout, title);

  return `<!DOCTYPE html>
<html lang="pl">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)}</title>
</head>
<body style="font-family: Arial, Helvetica, sans-serif; color:#111827; font-size:10.5pt; line-height:1.45;">
${styledBody}
${galleryHtml}
</body>
</html>`;
}

async function performDriveMultipartRequest(
  accessToken: string,
  title: string,
  htmlContent: string,
  existingFileId?: string | null
): Promise<Response> {
  const boundary = `keepgoals_gdoc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const metadata = existingFileId
    ? { name: title }
    : {
        name: title,
        mimeType: "application/vnd.google-apps.document",
      };

  const multipartBody = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify(metadata),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "",
    htmlContent,
    `--${boundary}--`,
    "",
  ].join("\r\n");

  const endpoint = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=multipart&fields=id,webViewLink`
    : "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink";

  return fetch(endpoint, {
    method: existingFileId ? "PATCH" : "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body: multipartBody,
  });
}

export async function exportProtocolToGoogleDocs(params: {
  title: string;
  bodyInnerHtml: string;
  attachments: ProtocolPhotoAttachment[];
  layout: GoogleDocsGalleryLayout;
  existingGoogleDocId?: string | null;
}): Promise<{ id: string; webViewLink: string }> {
  const htmlContent = buildGoogleDocsHtml(
    params.title,
    params.bodyInnerHtml,
    params.attachments,
    params.layout
  );

  let token = await getGoogleDriveAccessToken(false);
  let targetId = params.existingGoogleDocId || null;

  let res = await performDriveMultipartRequest(token, params.title, htmlContent, targetId);

  // Jeśli token wygasł — odśwież raz i powtórz
  if (res.status === 401) {
    clearCachedDriveToken();
    token = await getGoogleDriveAccessToken(true);
    res = await performDriveMultipartRequest(token, params.title, htmlContent, targetId);
  }

  // Jeśli poprzedni plik został usunięty z Dysku Google (404), utwórz nowy
  if (res.status === 404 && targetId) {
    targetId = null;
    res = await performDriveMultipartRequest(token, params.title, htmlContent, null);
  }

  if (!res.ok) {
    let errText = `HTTP ${res.status}`;
    try {
      const errJson = await res.json();
      errText = errJson?.error?.message || errText;
    } catch {}
    if (res.status === 403) {
      throw new Error(
        `Brak uprawnień do Google Drive (${errText}). Upewnij się, że zaznaczyłeś zgodę na dostęp do plików tworzonych przez aplikację.`
      );
    }
    throw new Error(`Nie udało się utworzyć Dokumentu Google: ${errText}`);
  }

  const data = await res.json();
  const id = data.id as string;
  const webViewLink =
    (data.webViewLink as string) || `https://docs.google.com/document/d/${id}/edit`;
  return { id, webViewLink };
}

/**
 * Pobiera zaktualizowaną treść z Dokumentu Google jako Markdown,
 * aby użytkownik mógł zsynchronizować poprawki z Google Docs z powrotem do KeepGoals.
 */
export async function pullMarkdownFromGoogleDoc(googleDocId: string): Promise<string> {
  let token = await getGoogleDriveAccessToken(false);
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(googleDocId)}/export?mimeType=${encodeURIComponent("text/markdown")}`;

  let res = await fetch(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401) {
    clearCachedDriveToken();
    token = await getGoogleDriveAccessToken(true);
    res = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
  }

  if (!res.ok) {
    let errText = `HTTP ${res.status}`;
    try {
      const errJson = await res.json();
      errText = errJson?.error?.message || errText;
    } catch {}
    throw new Error(`Nie udało się pobrać zmian z Dokumentów Google: ${errText}`);
  }

  const md = await res.text();
  // Odetnij ewentualną sekcję automatycznego załącznika fotograficznego na końcu,
  // ponieważ galeria A4 jest przechowywana strukturalnie w polu `attachments`
  const appendixIdx = md.search(/\n#+\s*Załącznik\s*[—–-]\s*Dokumentacja fotograficzna/i);
  return (appendixIdx > 0 ? md.slice(0, appendixIdx) : md).trim();
}
