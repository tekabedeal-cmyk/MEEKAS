# Cloud Deployment

Use this setup when MEEKA'S ERP should be available to many users on phones, tablets, laptops, and desktops from one shared cloud database.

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

## 4. First Access

The system uses an anonymous four-digit PIN keypad. No email, username, or staff profile is shown at sign-in. Authorized administrators issue each staff member a unique PIN from Employee Management; the PIN is displayed once when issued or reset.

For initial emergency administrator access, configure the `GEZI_MASTER_PINS` environment value with two comma-separated four-digit PINs. Master PIN use is audit logged and should be restricted to trusted administrators.

## Important Production Notes

- SQLite is still supported for local/LAN use, but cloud multi-user mode should use `DATABASE_URL`.
- Render free services can sleep when idle, so the first request after inactivity can be slow.
- Supabase free projects are suitable for testing and early use, but business production should plan for backups and a paid database tier.
- Use unique PINs for every staff user and keep master PINs in deployment secrets, not shared documentation.
- Keep only trusted admins in the employee/security management screens.
