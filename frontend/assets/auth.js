(function () {
    const TENANT_ID = window.GEZI_TENANT_ID || "tenant_001";
    const API_HOST = window.GEZI_API_HOST || window.location.hostname || "127.0.0.1";
    const API_PROTOCOL = window.location.protocol === "https:" ? "https:" : "http:";
    const SAME_ORIGIN_API = window.location.origin && window.location.origin !== "null" && window.location.protocol !== "file:";
    const API_BASE = window.GEZI_API_BASE || (SAME_ORIGIN_API ? window.location.origin : `${API_PROTOCOL}//${API_HOST}:8000`);
    const SESSION_KEY = `moka-auth-session-${TENANT_ID}`;
    const nativeFetch = window.fetch.bind(window);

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
        });
    };

    async function authFetch(path, options = {}) {
        const response = await nativeFetch(`${API_BASE}${path}`, {
            ...options,
            headers: {
                "Content-Type": "application/json",
                ...getAuthHeader(),
                ...(options.headers || {})
            }
        });
        if (response.status === 401) {
            clearSession();
            window.location.href = getLoginUrl();
            throw new Error("Session expired");
        }
        if (!response.ok) {
            throw new Error(await response.text() || `Request failed: ${response.status}`);
        }
        return response.json();
    }

    async function login(email, password) {
        const response = await nativeFetch(`${API_BASE}/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username: email, password })
        });
        if (!response.ok) {
            throw new Error(response.status === 401 ? "Invalid email or password." : "Login failed. Check the server connection.");
        }
        const session = await response.json();
        session.signed_in_at = new Date().toISOString();
        writeSession(session);
        return session;
    }

    async function logout() {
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
            window.location.href = "index.html";
        }
    }

    async function changePassword(currentPassword, newPassword) {
        const response = await nativeFetch(`${API_BASE}/auth/change-password`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...getAuthHeader()
            },
            body: JSON.stringify({
                current_password: currentPassword,
                new_password: newPassword
            })
        });
        if (response.status === 401) {
            throw new Error("Current password is incorrect.");
        }
        if (!response.ok) {
            throw new Error(await response.text() || `Request failed: ${response.status}`);
        }
        const payload = await response.json();
        const session = readSession();
        if (session && payload.user) {
            writeSession({ ...session, user: payload.user });
        }
        return payload;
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

    function currentUserLabel() {
        const user = readSession()?.user || {};
        return user.email || user.username || "Signed in";
    }

    window.MokaAuth = {
        TENANT_ID,
        API_BASE,
        readSession,
        writeSession,
        clearSession,
        getAuthHeader,
        authFetch,
        login,
        logout,
        changePassword,
        requireAuth,
        redirectIfAuthenticated,
        currentUserLabel
    };
})();
