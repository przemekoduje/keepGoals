---
description: Architektura i zasady równoczesnej pracy w ekosystemie przemokoduje.com (KeepGoals + AgentOS)
---

# Ekosystem `przemokoduje.com` — KeepGoals ↔ AgentOS

To repozytorium jest częścią wspólnego multi-root workspace:
`/Users/przemyslawrakotny/Documents/przemokoduje/przemokoduje-agentos-keepgoals.code-workspace`

## Mapa aplikacji i portów lokalnych

| Aplikacja | Katalog | Stack | Lokalny adres | Produkcja |
| :--- | :--- | :--- | :--- | :--- |
| **KeepGoals API** | `../keepGoals` (`src/`) | FastAPI + Python 3.11 + Firestore | `http://localhost:8000` (`/docs`) | `https://keepgoals-backend-7oxagwenuq-ew.a.run.app` |
| **KeepGoals Web** | `../keepGoals/frontend` | React 19 + Vite + Firebase | `https://localhost:5173/keepgoals/` | `https://przemokoduje.com/keepgoals/` |
| **AgentOS** | `../BiuraNieruchomosci_AI` | Next.js 16 + Firebase + Gemini (`@google/genai`) | `http://localhost:3000` | `https://agent.przemokoduje.com` |

## Projekty Google Cloud / Firebase (NIE MIESZAĆ KLUCZY!)

- **KeepGoals:**
  - Firebase Auth + Firestore + Storage: projekt **`ai-buddy-app-471817`**.
  - Cloud Run (`keepgoals-backend`, `europe-west1`): projekt **`ai-english-buddy-150e5`**.
  - Hosting portalu (`przemokoduje.com/keepgoals`): projekt **`speakling-live-temp`** (synchronizowany przez `../AI-english_buddy`).
  - Wdrożenie: `cd /Users/przemyslawrakotny/Documents/przemokoduje/keepGoals && ./deploy.sh all`
- **AgentOS:**
  - Firebase Auth + Firestore + Storage + Cloud Run (`agentos`, `europe-central2`): projekt **`biura-nieruchomosci-ai`** (`https://agent.przemokoduje.com`).
  - Wdrożenie: `cd /Users/przemyslawrakotny/Documents/przemokoduje/BiuraNieruchomosci_AI && ./deploy.sh`

## Zasady integracji KeepGoals ↔ AgentOS

1. **Równoczesne uruchamianie lokalnie:** używaj `bash /Users/przemyslawrakotny/Documents/przemokoduje/start-ecosystem.sh` (startuje równocześnie KeepGoals API `:8000`, KeepGoals Web `:5173` i AgentOS `:3000`).
2. **Dwa osobne projekty Firebase Auth:** AgentOS (`biura-nieruchomosci-ai`) i KeepGoals (`ai-buddy-app-471817`) mają osobne pule UID. Endpointy integracyjne w KeepGoals przeznaczone dla AgentOS powinny uwierzytelniać wywołania serwer-do-serwera wspólnym sekretem (`X-Integration-Key`) i rozwiązywać użytkownika po zweryfikowanym adresie `email`.
3. **CORS:** utrzymuj `https://agent.przemokoduje.com` i `http://localhost:3000` na liście `ALLOWED_ORIGINS` w `src/config.py` oraz `deploy.sh`.
4. **Dwa niezależne repozytoria Git:** commituj i pushuj zmiany osobno w `keepGoals` (`przemekoduje/keepGoals`) i w `BiuraNieruchomosci_AI` (`przemekoduje/agent-os`).
