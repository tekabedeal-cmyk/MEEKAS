from __future__ import annotations

import argparse
import os
import platform
import subprocess
import sys
import threading
import time
import tkinter as tk
import webbrowser
from pathlib import Path
from tkinter import messagebox, ttk


APP_NAME = "MEEKA'S ERP"
SERVER_URL = "http://127.0.0.1:8000/index.html"


class InstallerWizard(tk.Tk):
    def __init__(self, project_dir: Path, target_platform: str):
        super().__init__()
        self.project_dir = project_dir
        self.target_platform = target_platform
        self.python_path = self.get_venv_python()
        self.install_failed = False

        self.title(f"{APP_NAME} Setup")
        self.geometry("640x440")
        self.minsize(640, 440)
        self.configure(bg="#f7f2e9")

        self.header = tk.Frame(self, bg="#3b1d0f", height=92)
        self.header.pack(fill="x")
        self.header.pack_propagate(False)

        tk.Label(
            self.header,
            text=f"{APP_NAME} Setup",
            bg="#3b1d0f",
            fg="#fffaf1",
            font=("Segoe UI", 22, "bold"),
        ).pack(anchor="w", padx=28, pady=(18, 0))
        tk.Label(
            self.header,
            text="Restaurant ERP local server installer",
            bg="#3b1d0f",
            fg="#e6c882",
            font=("Segoe UI", 10, "bold"),
        ).pack(anchor="w", padx=30)

        self.body = tk.Frame(self, bg="#f7f2e9")
        self.body.pack(fill="both", expand=True, padx=30, pady=24)

        self.footer = tk.Frame(self, bg="#f7f2e9")
        self.footer.pack(fill="x", padx=30, pady=(0, 24))

        self.status_var = tk.StringVar(value="")
        self.progress_var = tk.DoubleVar(value=0)
        self.continue_button: ttk.Button | None = None
        self.done_button: ttk.Button | None = None

        self.render_requirements()

    def clear_body(self):
        for child in self.body.winfo_children():
            child.destroy()
        for child in self.footer.winfo_children():
            child.destroy()

    def render_requirements(self):
        self.clear_body()
        requirements = [
            ("Operating system", self.os_requirement_text()),
            ("Python", "Python 3.11 or newer installed and available on PATH"),
            ("Disk space", "At least 500 MB free for the app and Python packages"),
            ("Network", "Same Wi-Fi/LAN for staff devices that will connect"),
            ("Firewall", "Allow inbound TCP port 8000 on the server computer"),
        ]

        tk.Label(
            self.body,
            text="Minimum Requirements",
            bg="#f7f2e9",
            fg="#1f130d",
            font=("Segoe UI", 17, "bold"),
        ).pack(anchor="w")

        tk.Label(
            self.body,
            text="Check these before installing on the server computer.",
            bg="#f7f2e9",
            fg="#6f625a",
            font=("Segoe UI", 10),
        ).pack(anchor="w", pady=(4, 18))

        list_frame = tk.Frame(self.body, bg="#fffaf1", highlightbackground="#decfb8", highlightthickness=1)
        list_frame.pack(fill="x")

        for label, value in requirements:
            row = tk.Frame(list_frame, bg="#fffaf1")
            row.pack(fill="x", padx=16, pady=9)
            tk.Label(
                row,
                text=label,
                bg="#fffaf1",
                fg="#3b1d0f",
                width=18,
                anchor="w",
                font=("Segoe UI", 10, "bold"),
            ).pack(side="left")
            tk.Label(
                row,
                text=value,
                bg="#fffaf1",
                fg="#4b4038",
                anchor="w",
                justify="left",
                font=("Segoe UI", 10),
            ).pack(side="left", fill="x", expand=True)

        self.continue_button = ttk.Button(self.footer, text="Continue", command=self.start_installation)
        self.continue_button.pack(side="right")
        ttk.Button(self.footer, text="Cancel", command=self.destroy).pack(side="right", padx=(0, 10))

    def render_progress(self):
        self.clear_body()
        tk.Label(
            self.body,
            text="Installing MEEKA'S ERP",
            bg="#f7f2e9",
            fg="#1f130d",
            font=("Segoe UI", 17, "bold"),
        ).pack(anchor="w")
        tk.Label(
            self.body,
            text="Please wait while setup prepares the local server and desktop launcher.",
            bg="#f7f2e9",
            fg="#6f625a",
            font=("Segoe UI", 10),
        ).pack(anchor="w", pady=(4, 26))

        self.progress = ttk.Progressbar(
            self.body,
            orient="horizontal",
            mode="determinate",
            maximum=100,
            variable=self.progress_var,
            length=560,
        )
        self.progress.pack(fill="x", pady=(0, 16))

        tk.Label(
            self.body,
            textvariable=self.status_var,
            bg="#f7f2e9",
            fg="#3b1d0f",
            font=("Segoe UI", 10, "bold"),
        ).pack(anchor="w")

    def render_done(self):
        self.clear_body()
        title = "Installation Complete" if not self.install_failed else "Installation Needs Attention"
        message = (
            "MEEKA'S ERP is ready. Click Done to open the system now."
            if not self.install_failed
            else "Setup could not finish. Check the message above and run setup again."
        )
        tk.Label(
            self.body,
            text=title,
            bg="#f7f2e9",
            fg="#1f130d",
            font=("Segoe UI", 17, "bold"),
        ).pack(anchor="w")
        tk.Label(
            self.body,
            text=message,
            bg="#f7f2e9",
            fg="#6f625a",
            font=("Segoe UI", 10),
            wraplength=560,
            justify="left",
        ).pack(anchor="w", pady=(8, 24))

        self.done_button = ttk.Button(self.footer, text="Done", command=self.finish)
        self.done_button.pack(side="right")

    def start_installation(self):
        self.render_progress()
        thread = threading.Thread(target=self.install, daemon=True)
        thread.start()

    def install(self):
        steps = [
            ("Checking Python installation...", 8, self.check_python),
            ("Creating virtual environment...", 25, self.create_venv),
            ("Installing required packages...", 70, self.install_requirements),
            ("Creating desktop launcher...", 88, self.create_desktop_shortcut),
            ("Preparing local server...", 96, self.prepare_server),
        ]

        try:
            for status, progress, action in steps:
                self.set_progress(status, progress)
                action()
            self.set_progress("Installation complete.", 100)
        except Exception as exc:
            self.install_failed = True
            self.set_progress(f"Installation failed: {exc}", self.progress_var.get())
        finally:
            time.sleep(0.5)
            self.after(0, self.render_done)

    def set_progress(self, status: str, progress: float):
        self.after(0, self.status_var.set, status)
        self.after(0, self.progress_var.set, progress)

    def check_python(self):
        version = sys.version_info
        if version < (3, 11):
            raise RuntimeError("Python 3.11 or newer is required")

    def create_venv(self):
        if self.python_path.exists():
            return
        self.run([sys.executable, "-m", "venv", str(self.project_dir / ".venv")])
        self.python_path = self.get_venv_python()
        if not self.python_path.exists():
            raise RuntimeError("virtual environment could not be created")

    def install_requirements(self):
        self.run([str(self.python_path), "-m", "pip", "install", "--upgrade", "pip"])
        self.run([str(self.python_path), "-m", "pip", "install", "-r", str(self.project_dir / "requirements.txt")])

    def create_desktop_shortcut(self):
        desktop = Path.home() / "Desktop"
        desktop.mkdir(exist_ok=True)

        if self.target_platform == "windows":
            self.create_windows_shortcut(desktop)
        elif self.target_platform == "macos":
            launcher = self.project_dir / "deploy" / "macOS" / "MEEKAS-ERP-macOS.command"
            shortcut = desktop / "MEEKA'S ERP.command"
            self.run(["chmod", "+x", str(launcher)])
            if shortcut.exists() or shortcut.is_symlink():
                shortcut.unlink()
            shortcut.symlink_to(launcher)
            self.run(["chmod", "+x", str(shortcut)])
        elif self.target_platform == "linux":
            launcher = self.project_dir / "deploy" / "Linux" / "launch-gezi-linux.sh"
            desktop_file = desktop / "meekas-erp.desktop"
            applications = Path.home() / ".local" / "share" / "applications"
            applications.mkdir(parents=True, exist_ok=True)
            content = "\n".join(
                [
                    "[Desktop Entry]",
                    "Type=Application",
                    f"Name={APP_NAME}",
                    f"Comment=Open {APP_NAME} Restaurant ERP",
                    f"Exec={launcher}",
                    f"Path={self.project_dir}",
                    "Terminal=false",
                    "Categories=Office;",
                    "",
                ]
            )
            desktop_file.write_text(content, encoding="utf-8")
            (applications / "meekas-erp.desktop").write_text(content, encoding="utf-8")
            self.run(["chmod", "+x", str(launcher), str(desktop_file), str(applications / "meekas-erp.desktop")])

    def create_windows_shortcut(self, desktop: Path):
        launcher = self.project_dir / "deploy" / "Windows" / "MEEKAS-ERP-Windows.vbs"
        shortcut = desktop / "MEEKA'S ERP.lnk"
        ps_command = (
            "$s=(New-Object -COM WScript.Shell).CreateShortcut("
            + repr(str(shortcut))
            + ");"
            + "$s.TargetPath="
            + repr(str(launcher))
            + ";"
            + "$s.WorkingDirectory="
            + repr(str(launcher.parent))
            + ";"
            + "$s.WindowStyle=7;"
            + "$s.Description=\"Open MEEKA'S ERP\";"
            + "$s.Save()"
        )
        self.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps_command])

    def prepare_server(self):
        os.environ.setdefault("GEZI_AUTH_SECRET", "change-this-local-server-secret")

    def finish(self):
        if not self.install_failed:
            self.open_app()
        self.destroy()

    def open_app(self):
        if self.target_platform == "windows":
            launcher = self.project_dir / "deploy" / "Windows" / "MEEKAS-ERP-Windows.vbs"
            subprocess.Popen(["wscript", str(launcher)], cwd=str(launcher.parent))
            return
        if self.target_platform == "macos":
            launcher = self.project_dir / "deploy" / "macOS" / "MEEKAS-ERP-macOS.command"
            self.run(["chmod", "+x", str(launcher)])
            subprocess.Popen(["open", str(launcher)], cwd=str(launcher.parent))
            return
        if self.target_platform == "linux":
            launcher = self.project_dir / "deploy" / "Linux" / "launch-gezi-linux.sh"
            self.run(["chmod", "+x", str(launcher)])
            subprocess.Popen([str(launcher)], cwd=str(launcher.parent))
            return
        webbrowser.open(SERVER_URL)

    def run(self, command: list[str]):
        process = subprocess.run(
            command,
            cwd=str(self.project_dir),
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
        if process.returncode != 0:
            output = process.stdout.strip().splitlines()
            detail = output[-1] if output else "command failed"
            raise RuntimeError(detail)

    def get_venv_python(self) -> Path:
        if self.target_platform == "windows":
            return self.project_dir / ".venv" / "Scripts" / "python.exe"
        return self.project_dir / ".venv" / "bin" / "python"

    def os_requirement_text(self) -> str:
        labels = {
            "windows": "Windows 10/11",
            "macos": "macOS",
            "linux": "Linux desktop",
        }
        return labels.get(self.target_platform, platform.system())


def parse_args():
    parser = argparse.ArgumentParser(description=f"{APP_NAME} installer wizard")
    parser.add_argument("--platform", choices=["windows", "macos", "linux"], required=True)
    parser.add_argument("--project-dir", required=True)
    return parser.parse_args()


def main():
    args = parse_args()
    project_dir = Path(args.project_dir).resolve()
    wizard = InstallerWizard(project_dir, args.platform)
    wizard.mainloop()


if __name__ == "__main__":
    main()
