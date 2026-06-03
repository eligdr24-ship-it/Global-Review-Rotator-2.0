# Global Review Rotator 2.1

Shared link + text rotator with:

- Public user page: `/`
- Password-protected admin page: `/admin`
- Excel upload from admin panel
- Shared progress stored on the server in `data/db.json`
- No external backend/database required

## Local test

```bash
cd grr_2_1
ADMIN_PASSWORD=admin123 PORT=3000 node server.js
```

Open:

- User page: `http://localhost:3000`
- Admin page: `http://localhost:3000/admin`

## Deploy

Upload the folder to Render, Railway, Fly.io, VPS, or any Node.js host.

Set environment variables:

```bash
ADMIN_PASSWORD=your-secret-password
PORT=3000
```

Many hosts set `PORT` automatically.

## Excel format

Use two sheets:

- `Links` — column A contains links
- `Texts` — column A contains text suggestions

Uploading new Excel data resets progress.

## Important

This app only rotates links and text and stores shared progress. Use it only for lawful, platform-compliant workflows and real customer-provided content.
