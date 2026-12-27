// Coffee Go - Client-Side Auth Store (Email / Phone + OTP -> Set Password, Direct Password Login)
(function (global) {
    const USERS_KEY = 'coffeego_users_v1';
    const SESSION_KEY = 'coffeego_session_v1';
    const OTP_KEY = 'coffeego_pending_otp_v1';
    const OTP_TTL_MS = 5 * 60 * 1000;
    const MAX_OTP_ATTEMPTS = 5;

    function readJson(storage, key, fallback) {
        try {
            const raw = storage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch {
            return fallback;
        }
    }

    function writeJson(storage, key, value) {
        try {
            storage.setItem(key, JSON.stringify(value));
        } catch {
            // Ignore quota / privacy-mode errors
        }
    }

    function randomHex(byteLength = 16) {
        const bytes = new Uint8Array(byteLength);
        if (global.crypto && typeof global.crypto.getRandomValues === 'function') {
            global.crypto.getRandomValues(bytes);
        } else {
            for (let i = 0; i < byteLength; i++) {
                bytes[i] = Math.floor(Math.random() * 256);
            }
        }
        return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    }

    async function hashPassword(password, salt) {
        const input = `${salt}:${password}`;
        if (global.crypto && global.crypto.subtle && typeof TextEncoder !== 'undefined') {
            const data = new TextEncoder().encode(input);
            const digest = await global.crypto.subtle.digest('SHA-256', data);
            return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
        }
        // Fallback non-crypto hash only for environments without Web Crypto
        let hash = 2166136261;
        for (let i = 0; i < input.length; i++) {
            hash ^= input.charCodeAt(i);
            hash = Math.imul(hash, 16777619);
        }
        return `fnv-${(hash >>> 0).toString(16)}`;
    }

    function normalizeEmail(raw) {
        const value = String(raw || '').trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
            return null;
        }
        return { type: 'email', key: value, display: value, phoneDigits: '', countryCode: '' };
    }

    function normalizePhone(raw, countryCode = '+91') {
        const digits = String(raw || '').replace(/\D/g, '');
        if (digits.length !== 10) {
            return null;
        }
        const cc = String(countryCode || '+91').trim();
        return {
            type: 'phone',
            key: `${cc}${digits}`,
            display: `${cc} ${digits}`,
            phoneDigits: digits,
            countryCode: cc
        };
    }

    function normalizeIdentifier(raw, countryCode = '+91') {
        const trimmed = String(raw || '').trim();
        if (!trimmed) return null;
        if (trimmed.includes('@')) {
            return normalizeEmail(trimmed);
        }
        return normalizePhone(trimmed, countryCode);
    }

    function getUsers() {
        const list = readJson(global.localStorage, USERS_KEY, []);
        return Array.isArray(list) ? list : [];
    }

    function saveUsers(users) {
        writeJson(global.localStorage, USERS_KEY, users);
    }

    function findUser(identifierKey) {
        const key = String(identifierKey || '').trim().toLowerCase();
        return getUsers().find(
            u => (u.email && u.email.toLowerCase() === key) || (u.phone && u.phone.toLowerCase() === key)
        ) || null;
    }

    function getSession() {
        return readJson(global.localStorage, SESSION_KEY, null);
    }

    function createSession(user) {
        const session = {
            userId: user.id,
            fullName: user.fullName || '',
            email: user.email || '',
            phone: user.phone || '',
            phoneDigits: user.phoneDigits || '',
            identifier: user.email || user.phone,
            loggedInAt: new Date().toISOString()
        };
        writeJson(global.localStorage, SESSION_KEY, session);
        return session;
    }

    function logout() {
        try {
            global.localStorage.removeItem(SESSION_KEY);
        } catch {
            // Ignore
        }
    }

    function generateOtpCode() {
        if (global.crypto && typeof global.crypto.getRandomValues === 'function') {
            const arr = new Uint32Array(1);
            global.crypto.getRandomValues(arr);
            return String(100000 + (arr[0] % 900000));
        }
        return String(100000 + Math.floor(Math.random() * 900000));
    }

    function sendOtp({ key, type, display, purpose = 'signup', fullName = '' }) {
        const code = generateOtpCode();
        const record = {
            key,
            type,
            display,
            purpose,
            fullName,
            code,
            attempts: 0,
            verified: false,
            expiresAt: Date.now() + OTP_TTL_MS
        };
        writeJson(global.sessionStorage, OTP_KEY, record);
        return { otp: code, expiresAt: record.expiresAt };
    }

    function verifyOtp(key, inputCode) {
        const record = readJson(global.sessionStorage, OTP_KEY, null);
        if (!record || record.key !== key) {
            return { ok: false, error: 'No active OTP found. Please request a new code.' };
        }
        if (Date.now() > record.expiresAt) {
            global.sessionStorage.removeItem(OTP_KEY);
            return { ok: false, error: 'OTP has expired. Please resend a new code.' };
        }
        if (record.attempts >= MAX_OTP_ATTEMPTS) {
            global.sessionStorage.removeItem(OTP_KEY);
            return { ok: false, error: 'Too many invalid attempts. Please request a new OTP.' };
        }
        if (String(inputCode || '').trim() !== record.code) {
            record.attempts += 1;
            writeJson(global.sessionStorage, OTP_KEY, record);
            const left = MAX_OTP_ATTEMPTS - record.attempts;
            return {
                ok: false,
                error: left > 0
                    ? `Incorrect OTP. ${left} attempt${left === 1 ? '' : 's'} remaining.`
                    : 'Incorrect OTP. Please request a new code.'
            };
        }
        record.verified = true;
        writeJson(global.sessionStorage, OTP_KEY, record);
        return { ok: true, record };
    }

    function clearPendingOtp() {
        try {
            global.sessionStorage.removeItem(OTP_KEY);
        } catch {
            // Ignore
        }
    }

    function getPendingOtp() {
        return readJson(global.sessionStorage, OTP_KEY, null);
    }

    function evaluatePasswordStrength(password) {
        const value = String(password || '');
        let score = 0;
        if (value.length >= 8) score += 1;
        if (/[A-Z]/.test(value) && /[a-z]/.test(value)) score += 1;
        if (/\d/.test(value)) score += 1;
        if (/[^A-Za-z0-9]/.test(value)) score += 1;

        if (value.length === 0) return { score: 0, label: '', color: 'bg-stone-200' };
        if (score <= 1) return { score: 1, label: 'Weak', color: 'bg-[#B33012]' };
        if (score === 2) return { score: 2, label: 'Fair', color: 'bg-orange-500' };
        if (score === 3) return { score: 3, label: 'Good', color: 'bg-[#F5A623]' };
        return { score: 4, label: 'Strong', color: 'bg-emerald-600' };
    }

    async function completeRegistration({ key, fullName = '', password, phoneDigits = '' }) {
        const record = getPendingOtp();
        if (!record || record.key !== key || !record.verified) {
            return { ok: false, error: 'Please verify your OTP before setting a password.' };
        }
        if (String(password || '').length < 6) {
            return { ok: false, error: 'Password must be at least 6 characters.' };
        }
        if (findUser(key)) {
            clearPendingOtp();
            return { ok: false, error: 'An account already exists for this email or phone. Please log in.' };
        }

        const salt = randomHex(16);
        const passwordHash = await hashPassword(password, salt);
        const user = {
            id: `usr-${randomHex(8)}`,
            fullName: String(fullName || record.fullName || '').trim(),
            email: record.type === 'email' ? record.key : '',
            phone: record.type === 'phone' ? record.key : '',
            phoneDigits: record.type === 'phone' ? (phoneDigits || record.key.replace(/^\+\d+/, '').slice(-10)) : '',
            verifiedVia: record.type,
            passwordSalt: salt,
            passwordHash,
            createdAt: new Date().toISOString()
        };

        const users = getUsers();
        users.push(user);
        saveUsers(users);
        clearPendingOtp();

        const session = createSession(user);
        return { ok: true, user, session };
    }

    async function completePasswordReset({ key, password }) {
        const record = getPendingOtp();
        if (!record || record.key !== key || !record.verified || record.purpose !== 'reset') {
            return { ok: false, error: 'Please verify your OTP before resetting your password.' };
        }
        if (String(password || '').length < 6) {
            return { ok: false, error: 'Password must be at least 6 characters.' };
        }

        const users = getUsers();
        const idx = users.findIndex(
            u => (u.email && u.email.toLowerCase() === key.toLowerCase()) ||
                 (u.phone && u.phone.toLowerCase() === key.toLowerCase())
        );
        if (idx === -1) {
            clearPendingOtp();
            return { ok: false, error: 'No account found for this email or phone.' };
        }

        const salt = randomHex(16);
        const passwordHash = await hashPassword(password, salt);
        users[idx].passwordSalt = salt;
        users[idx].passwordHash = passwordHash;
        saveUsers(users);
        clearPendingOtp();

        const session = createSession(users[idx]);
        return { ok: true, user: users[idx], session };
    }

    async function loginWithPassword(identifierKey, password) {
        const user = findUser(identifierKey);
        if (!user) {
            return {
                ok: false,
                code: 'USER_NOT_FOUND',
                error: 'No account found with that email or phone. Please sign up first.'
            };
        }
        const computed = await hashPassword(password, user.passwordSalt);
        if (computed !== user.passwordHash) {
            return {
                ok: false,
                code: 'INVALID_PASSWORD',
                error: 'Incorrect password. Try again or use "Forgot password?".'
            };
        }
        const session = createSession(user);
        return { ok: true, user, session };
    }

    global.CoffeeGoAuth = {
        normalizeEmail,
        normalizePhone,
        normalizeIdentifier,
        findUser,
        getSession,
        logout,
        sendOtp,
        verifyOtp,
        clearPendingOtp,
        evaluatePasswordStrength,
        completeRegistration,
        completePasswordReset,
        loginWithPassword
    };
})(window);
