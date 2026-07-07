# Cloud Deployment

Use this setup when MOKA GRAND should be available to many users on phones, tablets, laptops, and desktops from one shared cloud database.

## Recommended Free Starting Stack

- Render Web Service: runs the FastAPI backend and serves the frontend pages.
- Supabase PostgreSQL: stores shared POS, inventory, HR, dashboard, and ERP data.
- Browser access: users open one HTTPS URL from any modern device.

## 1. Create The Supabase Database

1. Create a Supabase project.
2. Open Project Settings > Database.
3. Copy the PostgreSQL connection string.
4. Use the pooled or direct connection string provided by Supabase.
5. Replace the password placeholder in the copied string with your real database password.

The app will create its tables automatically the first time it starts.

## 2. Deploy On Render

1. Push this project to GitHub.
2. In Render, create a new Blueprint or Web Service from the GitHub repository.
3. If using the Web Service form manually, use:

```bash
pip install -r requirements.txt
```

as the build command, and:

```bash
uvicorn backend.main:app --host 0.0.0.0 --port $PORT
```

as the start command.

4. Add these environment variables in Render:

```text
DATABASE_URL=your Supabase PostgreSQL connection string
GEZI_AUTH_SECRET=a long random secret value
```

Do not use the default development secret in production.

## 3. Open The System

After Render deploys, open:

```text
https://your-render-service.onrender.com/index.html
```

The same URL works from Windows, macOS, Linux, iPhone, iPad, Android phones, Android tablets, and POS terminals with a browser.

Backend `/api/...` routes require a valid login token. The frontend adds this token automatically after users sign in.

## 4. First Login

The seeded default admin account is:

```text
Email or username: admin
Password: Teku@2026
```

Change this password immediately after the first cloud login.

## Important Production Notes

- SQLite is still supported for local/LAN use, but cloud multi-user mode should use `DATABASE_URL`.
- Render free services can sleep when idle, so the first request after inactivity can be slow.
- Supabase free projects are suitable for testing and early use, but business production should plan for backups and a paid database tier.
- Use strong passwords for every staff user.
- Keep only trusted admins in the employee/security management screens.
