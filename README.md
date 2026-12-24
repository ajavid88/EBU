# EBU Synopsis Parser

A small Node.js tool that parses EBU Transmission Synopsis documents
(pasted as escaped JSON strings or raw HTML) and produces a structured report.

## Features
- Handles both `\u003C...` escaped input and raw HTML
- Extracts header, program, schedule, origin, destinations, routing, distribution
- Iran local time (UTC+3:30) badge next to UTC times
- Dark / light theme with `localStorage` persistence
- Auto-detects delivery mode: satellite, SRT, or hybrid
- Credentials box with copy buttons (PASSPHRASE / BISS-1 / SRT URL)
- Export to standalone HTML or PDF (via browser print)

## Run locally
```bash
node server.js
# open http://localhost:3000# EBU
