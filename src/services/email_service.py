import smtplib
import os
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
from src.config import settings


def _send_smtp_message(msg: MIMEMultipart) -> None:
    """Wysyła wiadomość przez SMTP obsługując zarówno port 465 (SMTP_SSL), jak i 587 (STARTTLS)."""
    host = settings.SMTP_HOST
    port = int(settings.SMTP_PORT or 587)
    if port == 465:
        with smtplib.SMTP_SSL(host, port, timeout=12) as server:
            server.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
            server.send_message(msg)
    else:
        with smtplib.SMTP(host, port, timeout=12) as server:
            server.ehlo()
            server.starttls()
            server.ehlo()
            server.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
            server.send_message(msg)


def send_transcription_email(recipient_email: str, note_title: str, note_content: str, raw_transcript: str = None) -> bool:
    """
    Wysyła e-mail z pełną transkrypcją oraz przetworzoną treścią notatki do podanego odbiorcy.
    Zwraca True jeśli e-mail został wysłany przez SMTP, lub False jeśli brak danych logowania SMTP (symulacja/mailto fallback).
    """
    if not settings.SMTP_USER or not settings.SMTP_PASSWORD:
        print(f"Brak konfiguracji SMTP w .env (SMTP_USER/SMTP_PASSWORD). E-mail do {recipient_email} obsłużony przez mailto / symulację.")
        return False

    try:
        title = note_title or "Notatka z nagrania"
        subject = f"[keepGoals] Pełna Transkrypcja (Słowo w słowo): {title}"

        transcript_to_send = raw_transcript if raw_transcript else note_content

        body = f"Cześć!\n\nPrzesyłamy pełną transkrypcję (słowo w słowo z nagrania) z aplikacji keepGoals.\n\n"
        body += f"========================================\n"
        body += f"TYTUŁ: {title}\n"
        body += f"========================================\n\n"
        body += f"--- PEŁNA TRANSKRYPCJA (SŁOWO W SŁOWO Z NAGRANIA) ---\n"
        body += f"{transcript_to_send}\n\n"

        if raw_transcript and note_content and note_content != raw_transcript:
            body += f"--- PODSUMOWANIE I ZADANIA AI ---\n"
            body += f"{note_content}\n\n"

        body += f"----------------------------------------\n"
        body += f"Wiadomość wygenerowana automatycznie przez keepGoals.\n"

        msg = MIMEMultipart()
        msg["From"] = settings.SMTP_FROM_EMAIL or settings.SMTP_USER
        msg["To"] = recipient_email
        msg["Subject"] = subject
        msg.attach(MIMEText(body, "plain", "utf-8"))

        _send_smtp_message(msg)

        print(f"E-mail z transkrypcją pomyślnie wysłany na adres: {recipient_email}")
        return True
    except Exception as e:
        print(f"Błąd podczas wysyłania e-maila: {e}")
        raise e


def send_delegation_email(recipient_email: str, delegate_name: str, note_title: str, ai_summary: str, share_token: str) -> bool:
    """
    Wysyła e-mail do odbiorcy z informacją o wydelegowanym zadaniu i Magic Linkiem.
    Zwraca True jeśli e-mail został wysłany przez SMTP, lub False jeśli brak danych logowania SMTP.
    """
    frontend_url = os.getenv("FRONTEND_URL", "https://przemokoduje.com/keepgoals").rstrip("/")
    magic_link = f"{frontend_url}/shared/{share_token}"
    
    if not settings.SMTP_USER or not settings.SMTP_PASSWORD:
        print(f"Brak konfiguracji SMTP w .env (SMTP_USER/SMTP_PASSWORD). E-mail do {recipient_email} (Magic Link: {magic_link}) obsłużony przez symulację.")
        return False

    try:
        title = note_title or "Zadanie z KeepGoals"
        subject = f"[KeepGoals] Przekazane zadanie dla Ciebie: {title}"

        body = f"Cześć {delegate_name}!\n\n"
        body += f"Otrzymujesz delegację zadania z aplikacji KeepGoals.\n\n"
        body += f"TEMAT: {title}\n\n"
        
        if ai_summary:
            body += f"ZADANIA DO WYKONANIA:\n{ai_summary}\n\n"

        body += f"Otwórz szczegóły i oznacz zadanie jako wykonane (bez logowania):\n"
        body += f"{magic_link}\n\n"
        body += f"--\nKeepGoals (przemokoduje.com/keepgoals)\n"

        msg = MIMEMultipart()
        msg["From"] = settings.SMTP_FROM_EMAIL or settings.SMTP_USER
        msg["To"] = recipient_email
        msg["Subject"] = subject
        msg.attach(MIMEText(body, "plain", "utf-8"))

        _send_smtp_message(msg)

        print(f"E-mail z delegacją pomyślnie wysłany na adres: {recipient_email}")
        return True
    except Exception as e:
        print(f"Błąd podczas wysyłania e-maila delegacji: {e}")
        raise e
