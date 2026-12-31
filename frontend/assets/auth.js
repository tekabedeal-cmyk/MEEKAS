(function () {
    const TENANT_ID = window.GEZI_TENANT_ID || "tenant_001";
    const API_HOST = window.GEZI_API_HOST || window.location.hostname || "127.0.0.1";
    const API_PROTOCOL = window.location.protocol === "https:" ? "https:" : "http:";
    const SAME_ORIGIN_API = window.location.origin && window.location.origin !== "null" && window.location.protocol !== "file:";
    const LOCAL_FILE_API = "http://77.216.217.129";
    const API_BASE = window.GEZI_API_BASE || (SAME_ORIGIN_API ? window.location.origin : (window.location.protocol === "file:" ? LOCAL_FILE_API : `${API_PROTOCOL}//${API_HOST}:8000`));
    const SESSION_KEY = `gezhi-auth-session-${TENANT_ID}`;
    const nativeFetch = window.fetch.bind(window);
    let networkAvailable = navigator.onLine !== false;

    function renderNetworkState() {
        let indicator = document.getElementById('system-network-indicator');
        if (!indicator) {
            indicator = document.createElement('div');
            indicator.id = 'system-network-indicator';
            indicator.setAttribute('role', 'status');
            indicator.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;display:none;align-items:center;justify-content:center;gap:8px;padding:8px 16px;background:#b91c1c;color:#fff;font:700 13px/1.3 system-ui,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.2);';
            indicator.innerHTML = '<span aria-hidden="true">⛔</span><span>Network connection lost. New actions are paused until the connection returns.</span>';
            document.body?.appendChild(indicator);
        }
        indicator.style.display = networkAvailable ? 'none' : 'flex';
    }

    function setNetworkAvailable(available) {
        networkAvailable = Boolean(available);
        renderNetworkState();
        window.dispatchEvent(new CustomEvent('system-network-state', { detail: { online: networkAvailable } }));
    }

    function reportNetworkFailure(error) {
        if (error instanceof TypeError || error?.name === 'AbortError') setNetworkAvailable(false);
    }

    function readSession() {
        try {
            return JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
        } catch (err) {
            return null;
        }
    }

    function writeSession(session) {
        localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    }

    function clearSession() {
        localStorage.removeItem(SESSION_KEY);
    }

    function getLoginUrl() {
        const page = window.location.pathname.split('/').pop() || "index.html";
        const params = new URLSearchParams(window.location.search);
        // The waiter POS has its own PIN entry. Never send that workflow to
        // the general ERP login when its local session is missing or expires.
        if (page === "pos.html" && params.get("screen") === "sell") return "waiter-pin.html";
        const current = `${window.location.pathname}${window.location.search}`;
        const redirect = current && !current.endsWith("/index.html") && current !== "/" ? `?redirect=${encodeURIComponent(current)}` : "";
        return `index.html${redirect}`;
    }

    function getAuthHeader() {
        const session = readSession();
        return session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {};
    }

    function shouldAttachAuth(input) {
        const url = typeof input === "string" ? input : input?.url || "";
        if (!url) return false;
        const absoluteUrl = new URL(url, window.location.href);
        const apiUrl = new URL(API_BASE, window.location.href);
        return absoluteUrl.origin === apiUrl.origin && absoluteUrl.pathname.startsWith("/api/") && !absoluteUrl.pathname.includes("/auth/");
    }

    window.fetch = function secureFetch(input, init = {}) {
        if (!shouldAttachAuth(input)) {
            return nativeFetch(input, init);
        }
        return nativeFetch(input, {
            ...init,
            headers: {
                ...getAuthHeader(),
                ...(init.headers || {})
            }
        }).then(response => { setNetworkAvailable(true); return response; }).catch(error => { reportNetworkFailure(error); throw error; });
    };

    async function authFetch(path, options = {}) {
        let response;
        try {
            response = await nativeFetch(`${API_BASE}${path}`, {
            ...options,
            headers: {
                "Content-Type": "application/json",
                ...getAuthHeader(),
                ...(options.headers || {})
            }
            });
            setNetworkAvailable(true);
        } catch (error) {
            reportNetworkFailure(error);
            throw new Error("Network connection lost. Reconnect before trying again.");
        }
        // A 403 can mean a valid waiter session lacks permission for one
        // operation. Preserve that session; only a 401 means it must sign in.
        const isWaiterPos = window.location.pathname.split('/').pop() === "pos.html"
            && new URLSearchParams(window.location.search).get("screen") === "sell";
        if (response.status === 401 || (response.status === 403 && !isWaiterPos)) {
            clearSession();
            window.location.href = getLoginUrl();
            throw new Error("Session expired");
        }
        if (!response.ok) {
            const body = await response.text();
            let message = body || `Request failed: ${response.status}`;
            try {
                const payload = JSON.parse(body);
                message = payload.detail || payload.message || message;
            } catch (err) {
                // Keep the raw response when the server did not return JSON.
            }
            const error = new Error(message);
            error.status = response.status;
            throw error;
        }
        return response.json();
    }

    async function loginWithPin(pin) {
        const response = await nativeFetch(`${API_BASE}/auth/pin-login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ pin })
        });
        if (!response.ok) {
            const payload = await response.json().catch(() => ({}));
            throw new Error(payload.detail || "PIN sign-in failed. Check the server connection.");
        }
        const session = await response.json();
        session.signed_in_at = new Date().toISOString();
        writeSession(session);
        return session;
    }

    async function logout(nextPath = "index.html") {
        if (nextPath === "waiter-pin.html") {
            const session = readSession();
            if (session?.access_token) {
                nativeFetch(`${API_BASE}/auth/logout`, {
                    method: "POST",
                    headers: { Authorization: `Bearer ${session.access_token}` },
                    keepalive: true
                }).catch(err => console.warn("Logout sync failed:", err));
            }
            clearSession();
            window.location.replace("waiter-pin.html");
            return;
        }
        try {
            const session = readSession();
            if (session?.access_token) {
                await nativeFetch(`${API_BASE}/auth/logout`, {
                    method: "POST",
                    headers: { Authorization: `Bearer ${session.access_token}` }
                });
            }
        } catch (err) {
            console.warn("Logout sync failed:", err);
        } finally {
            clearSession();
            // Service staff return to the dedicated order PIN after finishing
            // a task. Keep every existing sign-out call routed to the home page.
            if (nextPath === "waiter-pin.html") window.location.replace(nextPath);
            else window.location.href = "index.html";
        }
    }

    async function requireAuth() {
        const session = readSession();
        if (!session?.access_token) {
            window.location.replace(getLoginUrl());
            return null;
        }
        try {
            const payload = await authFetch("/auth/me");
            const nextSession = { ...session, user: payload.user };
            writeSession(nextSession);
            if (!canAccessCurrentWorkspace(nextSession.user)) {
                window.location.replace(workspaceForUser(nextSession.user));
                return null;
            }
            return nextSession;
        } catch (err) {
            return null;
        }
    }

    function redirectIfAuthenticated(defaultPath = "apps.html") {
        const session = readSession();
        if (!session?.access_token) return;
        const redirectTo = new URLSearchParams(window.location.search).get("redirect") || defaultPath;
        window.location.replace(redirectTo);
    }

    function workspaceForUser(user, fallback = "apps.html") {
        const roles = new Set(user?.roles || []);
        if (roles.has("SYSTEM_ADMIN") || roles.has("DEPARTMENT_MANAGER")) return fallback;
        if (roles.has("KITCHEN")) return "kds.html";
        if (roles.has("WAITER")) return "pos.html?screen=sell";
        if (roles.has("CASHIER")) return "pos.html";
        return fallback;
    }

    function canAccessCurrentWorkspace(user) {
        const roles = new Set(user?.roles || []);
        const management = roles.has("SYSTEM_ADMIN") || roles.has("DEPARTMENT_MANAGER");
        if (management) return true;
        const page = window.location.pathname.split('/').pop() || "index.html";
        if (["", "index.html"].includes(page)) return true;
        if (page === "messages.html") return true;
        if (page === "kds.html") return roles.has("KITCHEN");
        if (["pos.html", "tables.html"].includes(page)) return roles.has("WAITER") || roles.has("CASHIER");
        return false;
    }

    function currentUserLabel() {
        const user = readSession()?.user || {};
        return user.email || user.username || "Signed in";
    }

    window.GezhiAuth = {
        TENANT_ID,
        API_BASE,
        readSession,
        writeSession,
        clearSession,
        getAuthHeader,
        authFetch,
        loginWithPin,
        logout,
        requireAuth,
        redirectIfAuthenticated,
        workspaceForUser,
        canAccessCurrentWorkspace,
        currentUserLabel
    };

    window.addEventListener('online', () => setNetworkAvailable(true));
    window.addEventListener('offline', () => setNetworkAvailable(false));
    window.addEventListener('DOMContentLoaded', renderNetworkState);
})();
