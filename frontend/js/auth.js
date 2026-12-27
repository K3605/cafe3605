// Coffee Go - Firebase Authentication Module (Email + Phone OTP -> Set Password, Direct Password Login)
import {
    EmailAuthProvider,
    RecaptchaVerifier,
    createUserWithEmailAndPassword,
    linkWithCredential,
    onAuthStateChanged,
    sendEmailVerification,
    sendPasswordResetEmail,
    signInWithEmailAndPassword,
    signInWithPhoneNumber,
    signOut,
    updatePassword,
    updateProfile
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import { auth, isSyntheticPhoneEmail, phoneToSyntheticEmail } from './firebase-config.js?v=2';

const SESSION_KEY = 'coffeego_session_v1';
const ADMIN_EMAIL = 'sharmakishan90731@gmail.com';

let recaptchaVerifier = null;
let recaptchaContainerId = null;
let confirmationResult = null;
let authReadyResolved = false;
let resolveAuthReady = null;
const authReadyPromise = new Promise((resolve) => {
    resolveAuthReady = resolve;
});

function readSessionCache() {
    try {
        const raw = localStorage.getItem(SESSION_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

function writeSessionCache(session) {
    try {
        if (session) {
            localStorage.setItem(SESSION_KEY, JSON.stringify(session));
        } else {
            localStorage.removeItem(SESSION_KEY);
        }
    } catch {
        // Ignore storage errors
    }
}

function userToSession(user) {
    if (!user) return null;
    const rawEmail = user.email || '';
    const realEmail = isSyntheticPhoneEmail(rawEmail) ? '' : rawEmail;
    const phone = user.phoneNumber || '';
    const phoneDigits = phone ? phone.replace(/\D/g, '').slice(-10) : '';
    const hasPasswordProvider = Array.isArray(user.providerData) &&
        user.providerData.some((p) => p && p.providerId === 'password');

    return {
        uid: user.uid,
        userId: user.uid,
        fullName: user.displayName || '',
        email: realEmail,
        emailVerified: Boolean(user.emailVerified),
        phone,
        phoneDigits,
        hasPasswordProvider,
        identifier: realEmail || phone || 'Coffee Go Member',
        loggedInAt: new Date().toISOString()
    };
}

function emitAuthChanged(session) {
    window.dispatchEvent(new CustomEvent('coffeego:auth-changed', { detail: { session } }));
}

// Keep cached display session & UI synchronized with Firebase Auth state
onAuthStateChanged(auth, (user) => {
    const session = userToSession(user);
    writeSessionCache(session);
    if (!authReadyResolved) {
        authReadyResolved = true;
        resolveAuthReady(session);
    }
    emitAuthChanged(session);
});

function waitForAuthReady() {
    return authReadyPromise;
}

function getSession() {
    if (auth.currentUser) {
        return userToSession(auth.currentUser);
    }
    return readSessionCache();
}

function isAuthenticated() {
    return Boolean(auth.currentUser);
}

function isAdmin() {
    const email = auth.currentUser?.email || '';
    return email.trim().toLowerCase() === ADMIN_EMAIL;
}

function isEmailVerified() {
    const user = auth.currentUser;
    if (!user) return false;
    // Phone-auth users backed by our synthetic internal email alias verified via SMS OTP
    if (isSyntheticPhoneEmail(user.email || '')) return true;
    return user.emailVerified === true;
}

async function reloadCurrentUser() {
    const user = auth.currentUser;
    if (!user) return null;
    try {
        await user.reload();
    } catch {
        // Return cached user state if reload fails (e.g. offline)
    }
    const session = userToSession(auth.currentUser);
    writeSessionCache(session);
    emitAuthChanged(session);
    return auth.currentUser;
}

function getCurrentUser() {
    return auth.currentUser || null;
}

function normalizeEmail(raw) {
    const value = String(raw || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        return null;
    }
    return { type: 'email', key: value, display: value, phoneDigits: '', countryCode: '' };
}

function normalizePhone(raw, countryCode = '+91') {
    const trimmed = String(raw || '').trim();
    const digits = trimmed.replace(/\D/g, '');
    const cc = String(countryCode || '+91').trim();
    const ccDigits = cc.replace(/\D/g, '');

    if (trimmed.startsWith('+') && digits.length >= 11 && digits.length <= 15) {
        const localDigits = ccDigits && digits.startsWith(ccDigits)
            ? digits.slice(ccDigits.length)
            : digits.slice(-10);
        return {
            type: 'phone',
            key: `+${digits}`,
            display: `+${digits}`,
            phoneDigits: localDigits,
            countryCode: cc
        };
    }

    let local = digits;
    if (digits.length === 11 && digits.startsWith('0')) {
        local = digits.slice(1);
    } else if (ccDigits && digits.length === ccDigits.length + 10 && digits.startsWith(ccDigits)) {
        local = digits.slice(ccDigits.length);
    }

    if (local.length !== 10) {
        return null;
    }

    return {
        type: 'phone',
        key: `${cc}${local}`,
        display: `${cc} ${local}`,
        phoneDigits: local,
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

function formatFirebaseError(err) {
    const code = err?.code || '';
    switch (code) {
        case 'auth/invalid-credential':
        case 'auth/wrong-password':
            return 'Incorrect email/phone or password. Please try again.';
        case 'auth/user-not-found':
            return 'No account found with that email or phone number. Please sign up first.';
        case 'auth/email-already-in-use':
            return 'An account already exists for this email. Please log in directly with your password.';
        case 'auth/invalid-email':
            return 'Please enter a valid email address.';
        case 'auth/weak-password':
            return 'Password is too weak. Please choose at least 6 characters.';
        case 'auth/invalid-phone-number':
            return 'Please enter a valid phone number including country code.';
        case 'auth/invalid-verification-code':
            return 'Incorrect 6-digit OTP code. Please check the SMS and try again.';
        case 'auth/code-expired':
            return 'OTP code has expired. Please tap "Resend OTP" to get a new code.';
        case 'auth/missing-verification-code':
            return 'Please enter the 6-digit OTP sent to your phone.';
        case 'auth/too-many-requests':
            return 'Too many attempts. Please wait a few minutes before trying again.';
        case 'auth/operation-not-allowed': {
            const msg = String(err?.message || '').toLowerCase();
            if (msg.includes('region') || msg.includes('sms unable to be sent')) {
                return 'SMS is blocked for this country code (+91). Enable it in Firebase Console → Authentication → Settings → SMS region policy.';
            }
            return 'This sign-in method is not enabled yet in Firebase Console (Authentication → Sign-in method).';
        }
        case 'auth/unauthorized-domain':
            return 'This domain is not authorized yet in Firebase Console (Authentication → Settings → Authorized domains).';
        case 'auth/internal-error':
            return 'Firebase encountered an internal error. Verify this domain is added under Authentication → Settings → Authorized domains and Phone Auth SMS region policy allows your country.';
        case 'auth/billing-not-enabled':
            return 'Real SMS OTP requires the Blaze plan (or test phone numbers configured in Firebase Console).';
        case 'auth/quota-exceeded':
            return 'SMS quota exceeded for this Firebase project. Please try again later.';
        case 'auth/network-request-failed':
            return 'Network error communicating with Firebase. Please check your internet connection.';
        case 'auth/captcha-check-failed':
            return 'reCAPTCHA verification failed. Please refresh and try again.';
        case 'auth/credential-already-in-use':
            return 'A password is already linked to this phone number. Use "Log In" or "Forgot password?".';
        case 'auth/requires-recent-login':
            return 'Please verify your phone OTP again before updating your password.';
        default:
            return err?.message || 'Authentication failed. Please try again.';
    }
}

function clearRecaptcha() {
    if (recaptchaVerifier) {
        try {
            recaptchaVerifier.clear();
        } catch {
            // Ignore cleanup errors
        }
        recaptchaVerifier = null;
    }
    const container = recaptchaContainerId ? document.getElementById(recaptchaContainerId) : null;
    if (container) {
        container.innerHTML = '';
    }
}

function getOrCreateRecaptcha(containerId = 'recaptcha-container') {
    if (recaptchaVerifier && recaptchaContainerId === containerId) {
        return recaptchaVerifier;
    }
    clearRecaptcha();
    recaptchaContainerId = containerId;
    recaptchaVerifier = new RecaptchaVerifier(auth, containerId, {
        size: 'invisible',
        callback: () => {
            // reCAPTCHA solved; signInWithPhoneNumber will proceed
        },
        'expired-callback': () => {
            clearRecaptcha();
        }
    });
    return recaptchaVerifier;
}

// 1. DIRECT LOGIN WITH EMAIL OR PHONE + PASSWORD (NO OTP)
async function loginWithPassword(contact, password) {
    try {
        const loginEmail = contact.type === 'phone'
            ? phoneToSyntheticEmail(contact.key)
            : contact.key;
        const cred = await signInWithEmailAndPassword(auth, loginEmail, password);
        const session = userToSession(cred.user);
        writeSessionCache(session);
        emitAuthChanged(session);
        return { ok: true, user: cred.user, session };
    } catch (err) {
        return {
            ok: false,
            code: err?.code || 'AUTH_ERROR',
            error: formatFirebaseError(err)
        };
    }
}

// 2. EMAIL SIGN UP (CREATES FIREBASE ACCOUNT + SENDS VERIFICATION LINK)
async function registerWithEmail({ email, password, fullName = '' }) {
    try {
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        if (fullName.trim()) {
            await updateProfile(cred.user, { displayName: fullName.trim() });
        }
        try {
            await sendEmailVerification(cred.user);
        } catch {
            // Non-fatal if verification email hits rate limits
        }
        const session = userToSession(cred.user);
        writeSessionCache(session);
        emitAuthChanged(session);
        return { ok: true, user: cred.user, session, verificationSent: true };
    } catch (err) {
        return {
            ok: false,
            code: err?.code || 'AUTH_ERROR',
            error: formatFirebaseError(err)
        };
    }
}

async function resendVerificationEmail() {
    if (!auth.currentUser) {
        return { ok: false, error: 'Please sign in first.' };
    }
    try {
        await sendEmailVerification(auth.currentUser);
        return { ok: true };
    } catch (err) {
        return { ok: false, error: formatFirebaseError(err) };
    }
}

// 3. EMAIL PASSWORD RESET (SENDS FIREBASE RESET LINK)
async function sendEmailPasswordReset(email) {
    try {
        await sendPasswordResetEmail(auth, email);
        return { ok: true };
    } catch (err) {
        return { ok: false, code: err?.code || '', error: formatFirebaseError(err) };
    }
}

// 4. PHONE OTP SIGN-UP / RESET (REAL FIREBASE SMS OTP)
async function sendPhoneOtp(contact, containerId = 'recaptcha-container') {
    try {
        const verifier = getOrCreateRecaptcha(containerId);
        confirmationResult = await signInWithPhoneNumber(auth, contact.key, verifier);
        return { ok: true };
    } catch (err) {
        clearRecaptcha();
        return { ok: false, code: err?.code || '', error: formatFirebaseError(err) };
    }
}

async function verifyPhoneOtp(code) {
    if (!confirmationResult) {
        return { ok: false, error: 'Please request a new OTP code first.' };
    }
    try {
        const result = await confirmationResult.confirm(String(code || '').trim());
        const session = userToSession(result.user);
        writeSessionCache(session);
        emitAuthChanged(session);
        return { ok: true, user: result.user, session };
    } catch (err) {
        return { ok: false, code: err?.code || '', error: formatFirebaseError(err) };
    }
}

// 5. SET OR UPDATE PASSWORD ON OTP-VERIFIED PHONE USER
// Links synthetic email/password credential so future logins use phone + password (bypassing OTP)
async function setPasswordForPhoneUser({ contact, password, fullName = '', isReset = false }) {
    const user = auth.currentUser;
    if (!user) {
        return { ok: false, error: 'Please verify your phone OTP before setting a password.' };
    }
    if (String(password || '').length < 6) {
        return { ok: false, error: 'Password must be at least 6 characters.' };
    }

    try {
        if (fullName.trim() && !user.displayName) {
            await updateProfile(user, { displayName: fullName.trim() });
        }

        const hasPassword = Array.isArray(user.providerData) &&
            user.providerData.some((p) => p && p.providerId === 'password');

        if (hasPassword || isReset) {
            if (hasPassword) {
                await updatePassword(user, password);
            } else {
                const credential = EmailAuthProvider.credential(phoneToSyntheticEmail(contact.key), password);
                await linkWithCredential(user, credential);
            }
        } else {
            const credential = EmailAuthProvider.credential(phoneToSyntheticEmail(contact.key), password);
            try {
                await linkWithCredential(user, credential);
            } catch (linkErr) {
                if (linkErr?.code === 'auth/provider-already-linked' || linkErr?.code === 'auth/credential-already-in-use') {
                    await updatePassword(user, password);
                } else {
                    throw linkErr;
                }
            }
        }

        confirmationResult = null;
        clearRecaptcha();
        const session = userToSession(user);
        writeSessionCache(session);
        emitAuthChanged(session);
        return { ok: true, user, session };
    } catch (err) {
        return { ok: false, code: err?.code || '', error: formatFirebaseError(err) };
    }
}

async function logout() {
    confirmationResult = null;
    clearRecaptcha();
    await signOut(auth);
    writeSessionCache(null);
    emitAuthChanged(null);
}

export const CoffeeGoAuth = {
    auth,
    normalizeEmail,
    normalizePhone,
    normalizeIdentifier,
    phoneToSyntheticEmail,
    evaluatePasswordStrength,
    formatFirebaseError,
    getSession,
    isAuthenticated,
    isEmailVerified,
    reloadCurrentUser,
    isAdmin,
    ADMIN_EMAIL,
    getCurrentUser,
    waitForAuthReady,
    loginWithPassword,
    registerWithEmail,
    resendVerificationEmail,
    sendEmailPasswordReset,
    sendPhoneOtp,
    verifyPhoneOtp,
    setPasswordForPhoneUser,
    logout
};

window.CoffeeGoAuth = CoffeeGoAuth;
