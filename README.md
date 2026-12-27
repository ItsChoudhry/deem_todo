# Deem's Todo

A calm, mobile-first personal daily planner PWA backed by Rust (Axum + SQLite) and deployed behind `vps-proxy`.

## Features
- **True "Done Today" for Repeating Tasks**: Ticking a daily or repeating task moves it into today's **Done** column/section for the rest of the day (never staying in To Do marked `(Tomorrow)`), then starts fresh on its next scheduled day.
- **Per-Task Rollover Control**: Toggle **Carry over if missed** ON or OFF right when creating any task—important tasks gently roll over with a 1-tap *Skip* option, while optional ones stay behind if missed.
- **Flexible Recurrence**: Daily, Weekdays, Specific days of week, Every *N* days, Monthly, and *N days after done* for household chores.
- **Night-Owl Day Reset**: Configurable day boundary (default 4:00 AM) so late-night check-offs still count toward today.
- **Day Board, Week View, Routines & History Logbook**: Side-by-side To Do & Done on desktop/tablet, thumb-friendly stacked/filtered view on phone, plus gentle 30-day consistency dots.
- **Warm Paper & Sage + Cozy Evening Dark Mode**.

## Local Development

```bash
# Terminal 1: Rust backend (serves API on :8080)
cargo run -p todo-server

# Terminal 2: Vite frontend with /api proxy
npm --prefix web run dev
```

See [docs/deploy-vps.md](docs/deploy-vps.md) for VPS deployment behind `vps-proxy`.
