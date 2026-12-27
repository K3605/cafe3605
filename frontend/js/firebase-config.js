// Coffee Go - Firebase Configuration & Initialization (ESM via Firebase CDN v11.10.0)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import { getAnalytics, isSupported as isAnalyticsSupported } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-analytics.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import { initializeFirestore } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';

export const firebaseConfig = {
    apiKey: "AIzaSyBXmxZTKhzYyjFn81E2GevfeH5EHIhUruU",
    authDomain: "coffeego-bebb4.firebaseapp.com",
    projectId: "coffeego-bebb4",
    storageBucket: "coffeego-bebb4.firebasestorage.app",
    messagingSenderId: "1003872207034",
    appId: "1:1003872207034:web:18904d81476daf9bc18283",
    measurementId: "G-ZDKVZ9X5HD"
};

// Initialize Firebase App, Auth & Firestore
// Auto-detect long polling prevents addDoc/onSnapshot from hanging when WebChannel is blocked.
export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = initializeFirestore(app, {
    experimentalAutoDetectLongPolling: true
});

// Initialize Analytics safely (skips gracefully in unsupported browsers/environments)
export let analytics = null;
isAnalyticsSupported()
    .then((supported) => {
        if (supported) {
            analytics = getAnalytics(app);
        }
    })
    .catch(() => {
        analytics = null;
    });

// Internal alias domain used to link a password credential to OTP-verified phone numbers
// so returning phone users can log in directly with phone + password (bypassing OTP).
export const PHONE_ALIAS_DOMAIN = 'phone.coffeego.app';

export function phoneToSyntheticEmail(e164Phone) {
    const digits = String(e164Phone || '').replace(/\D/g, '');
    return `${digits}@${PHONE_ALIAS_DOMAIN}`;
}

export function isSyntheticPhoneEmail(email) {
    return typeof email === 'string' && email.toLowerCase().endsWith(`@${PHONE_ALIAS_DOMAIN}`);
}
