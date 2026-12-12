# CinemHub — Cinema in Abruzzo (PWA)

Web app mobile-first (PWA) in dark mode che unifica programmazione, orari, gadget, anteprime ed eventi speciali di 3 cinema in Abruzzo:

- **Multiplex Arca** (Spoltore) — badge **Giallo**
- **UCI Cinemas Megalò** (Chieti) — badge **Blu**
- **The Space Cinema** (Montesilvano) — badge **Arancione**

## Comandi locali

```bash
# 1. Installa le dipendenze
npm install

# 2. Aggiorna i dati reali dai 3 cinema in public/programmazione.json
npm run scrape

# 3. Avvia il server locale di sviluppo
npm run dev -- --host

# 4. Build di produzione + PWA (Service Worker & Manifest)
npm run build
```

## Pubblicazione automatica gratuita su GitHub Pages

Il workflow [.github/workflows/deploy.yml](.github/workflows/deploy.yml) aggiorna automaticamente `public/programmazione.json` ogni mattina alle **06:00 UTC** (07:00/08:00 ora italiana) e pubblica l'app su GitHub Pages:

1. Crea un repository su GitHub e fai push del progetto sul branch `main`.
2. Su GitHub apri **Settings → Pages**.
3. In **Build and deployment → Source**, seleziona **GitHub Actions**.
4. (Opzionale) Su **Settings → Actions → General → Workflow permissions**, assicurati che sia attivo **Read and write permissions** per consentire il salvataggio automatico di `public/programmazione.json`.
5. Avvia il primo deploy dalla tab **Actions → Aggiorna Programmazione e Pubblica su GitHub Pages → Run workflow** (oppure al primo push).
