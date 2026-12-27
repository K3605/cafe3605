// Coffee Go - Firebase SDK setup for React / Vite / bundler projects
import { initializeApp } from 'firebase/app';
import { getAnalytics, isSupported as isAnalyticsSupported } from 'firebase/analytics';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

export const firebaseConfig = {
  apiKey: "AIzaSyBXmxZTKhzYyjFn81E2GevfeH5EHIhUruU",
  authDomain: "coffeego-bebb4.firebaseapp.com",
  projectId: "coffeego-bebb4",
  storageBucket: "coffeego-bebb4.firebasestorage.app",
  messagingSenderId: "1003872207034",
  appId: "1:1003872207034:web:18904d81476daf9bc18283",
  measurementId: "G-ZDKVZ9X5HD"
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

export let analytics = null;
isAnalyticsSupported()
  .then((supported) => {
    if (supported) analytics = getAnalytics(app);
  })
  .catch(() => {
    analytics = null;
  });

export const PHONE_ALIAS_DOMAIN = 'phone.coffeego.app';

export function phoneToSyntheticEmail(e164Phone) {
  return `${String(e164Phone || '').replace(/\D/g, '')}@${PHONE_ALIAS_DOMAIN}`;
}
