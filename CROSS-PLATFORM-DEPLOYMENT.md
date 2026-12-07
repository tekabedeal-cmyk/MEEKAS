# Cross-Platform LAN Deployment

MEEKA'S ERP can run on Windows, macOS, or Linux using one computer as the local server. Other devices on the same Wi-Fi/LAN open the server computer's URL and share the same backend and `backend/gezi.db` database.

## Supported Hosts

- Windows 10/11 with Python 3.11 or newer.
- macOS with Python 3.11 or newer.
- Linux with Python 3.11 or newer.

## Windows Server

1. Install Python 3.11 or newer from https://www.python.org/downloads/.
2. Copy the project folder to the server computer.
3. Open `deploy/Windows`.
4. Double-click `Setup-Windows.bat` once.
5. The setup wizard shows minimum requirements.
6. Click `Continue` and wait for the progress bar.
7. Click `Done`; the wizard exits and opens MEEKA'S ERP.
8. Click `MEEKA'S ERP` on the Desktop whenever you want to run the system later.

## macOS Server

1. Install Python 3.11 or newer.
2. Copy the project folder to the server computer.
3. Open `deploy/macOS`.
4. Double-click `Setup-macOS.command` once.
5. The setup wizard shows minimum requirements.
6. Click `Continue` and wait for the progress bar.
7. Click `Done`; the wizard exits and opens MEEKA'S ERP.
8. Click `MEEKA'S ERP` on the Desktop whenever you want to run the system later.

## Linux Server

1. Install Python 3.11 or newer.
2. Copy the project folder to the server computer.
3. Open `deploy/Linux`.
4. Run `Setup-Linux.sh` once.
5. The setup wizard shows minimum requirements.
6. Click `Continue` and wait for the progress bar.
7. Click `Done`; the wizard exits and opens MEEKA'S ERP.
8. Click `MEEKA'S ERP` on the Desktop or application menu whenever you want to run the system later.

## Staff Devices

1. Connect each device to the same Wi-Fi or LAN as the server computer.
2. Find the server computer's local IP address.
3. Open `deploy/Staff-Client`.
4. On Windows, double-click `Setup-Client-Windows.bat`, enter the server IP, and use the Desktop shortcut afterward.
5. On macOS/Linux, run `Setup-Client-macOS-Linux.sh`, enter the server IP, and use the Desktop shortcut afterward.
6. Use different modules at the same time, such as POS, KDS, inventory, employees, dashboard, and ERP.

## Finding The Server IP

Windows:

```bat
ipconfig
```

Use the active adapter's `IPv4 Address`, for example `192.168.1.25`.

macOS:

```bash
ipconfig getifaddr en0
```

Linux:

```bash
hostname -I
```

## Firewall

The server computer must allow inbound TCP traffic on port `8000`.

Windows, run Command Prompt as Administrator:

```bat
netsh advfirewall firewall add rule name="MEEKA'S ERP Local Server" dir=in action=allow protocol=TCP localport=8000
```

Linux with UFW:

```bash
sudo ufw allow 8000/tcp
```

macOS usually prompts for permission the first time Python accepts network connections. Allow it on trusted local networks.

## Database Notes

- The shared database is `backend/gezi.db` on the server computer.
- The backend enables SQLite WAL mode and a busy timeout so several devices can use the same local database more reliably.
- SQLite is practical for a small local restaurant LAN.
- For heavier multi-terminal usage, PostgreSQL should be the next database upgrade.

## Operating Rules

- Keep the server computer powered on while users are working.
- The click launchers start the server in the background.
- Use one server computer as the source of truth.
- Do not run separate database copies on different devices.
- Use a static IP or DHCP reservation for the server computer.
- Back up `backend/gezi.db` every day before closing the system.
- To stop the server manually, use `deploy/Windows/stop-server.bat`, `deploy/macOS/stop-server.sh`, or `deploy/Linux/stop-server.sh`.
