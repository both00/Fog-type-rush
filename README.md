# FOG TYPE RUSH

An original multiplayer typing-racing game. This project is not affiliated with Nitro Type and does not contain Nitro Type code, artwork, branding, or assets.

## Included
- Account registration/login, 30-character username limit
- Multiplayer matchmaking and live race progress using Socket.IO
- WPM, accuracy, race results, coins and progression
- Rank list and rank progression
- Cars, daily rotating shop and garage
- Special reserved `fogowner` account and exclusive car
- Teams, achievements and owner moderation panel
- PostgreSQL persistence and server-side authorization

## Deploy (Render + PostgreSQL)
1. Create a PostgreSQL database in Render (or use an external PostgreSQL provider).
2. Create a Web Service from this folder/repository.
3. Build command: `npm install`
4. Start command: `npm start`
5. Add environment variables:
   - `DATABASE_URL`: PostgreSQL connection string. For Render PostgreSQL, use the **Internal Database URL** when the web service and database are in the same region.
   - `JWT_SECRET`: a long random secret.
   - `OWNER_SETUP_KEY`: a different long random secret. Keep it private.
   - `NODE_ENV`: `production`
   - `BASE_URL`: your public Render URL.
6. Deploy. Open `/api/health` and check for `{"ok":true}`.
7. Create the owner account once: open the site, choose **Owner setup**, enter the exact owner setup key you placed in Render, and create `fogowner`. This endpoint can only create the reserved owner once. Do not share the key.

## Important production checklist
- Use a paid persistent PostgreSQL service and a paid always-on web service for a public launch.
- Keep `JWT_SECRET` and `OWNER_SETUP_KEY` private. Never put them in frontend code or GitHub.
- Configure backups, monitoring, rate limiting/WAF and an abuse-report process before opening registration publicly.
- The included multiplayer matchmaking is a working room-based prototype; large-scale public deployment needs Redis-backed Socket.IO adapters, load testing, moderation tooling and operational monitoring.
- Free hosting may sleep and is not suitable for reliable always-on live multiplayer.
- Do not promise players that bans or moderation are appeal-proof; review reports and mistakes.
