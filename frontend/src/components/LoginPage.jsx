import React, { useEffect, useRef, useState } from 'react';
import {
  EmailAuthProvider,
  RecaptchaVerifier,
  createUserWithEmailAndPassword,
  linkWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  updatePassword,
  updateProfile,
} from 'firebase/auth';
import { auth as firebaseAuth, phoneToSyntheticEmail } from '../firebase';

const OTP_LENGTH = 6;
const RESEND_SECONDS = 30;

const normalizeEmail = (raw) => {
  const value = String(raw || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
    ? { type: 'email', key: value, display: value, phoneDigits: '', countryCode: '' }
    : null;
};

const normalizePhone = (raw, countryCode = '+91') => {
  const trimmed = String(raw || '').trim();
  const digits = trimmed.replace(/\D/g, '');
  const ccDigits = String(countryCode || '+91').replace(/\D/g, '');
  if (trimmed.startsWith('+') && digits.length >= 11 && digits.length <= 15) {
    const localDigits = ccDigits && digits.startsWith(ccDigits) ? digits.slice(ccDigits.length) : digits.slice(-10);
    return { type: 'phone', key: `+${digits}`, display: `+${digits}`, phoneDigits: localDigits, countryCode };
  }
  let local = digits;
  if (digits.length === 11 && digits.startsWith('0')) local = digits.slice(1);
  else if (ccDigits && digits.length === ccDigits.length + 10 && digits.startsWith(ccDigits)) local = digits.slice(ccDigits.length);
  return local.length === 10
    ? { type: 'phone', key: `${countryCode}${local}`, display: `${countryCode} ${local}`, phoneDigits: local, countryCode }
    : null;
};

const normalizeIdentifier = (raw, countryCode = '+91') => {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  return trimmed.includes('@') ? normalizeEmail(trimmed) : normalizePhone(trimmed, countryCode);
};

const formatFirebaseError = (err) => {
  switch (err?.code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
      return 'Incorrect email/phone or password.';
    case 'auth/user-not-found':
      return 'No account found with that email or phone. Please sign up first.';
    case 'auth/email-already-in-use':
      return 'An account already exists for this email. Log in directly with your password.';
    case 'auth/invalid-verification-code':
      return 'Incorrect 6-digit SMS OTP code.';
    case 'auth/code-expired':
      return 'OTP code expired. Please resend a new code.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes.';
    case 'auth/operation-not-allowed': {
      const msg = String(err?.message || '').toLowerCase();
      if (msg.includes('region') || msg.includes('sms unable to be sent')) {
        return 'SMS is blocked for this country code (+91). Enable it in Firebase Console → Authentication → Settings → SMS region policy.';
      }
      return 'Enable this sign-in provider in Firebase Console (Authentication → Sign-in method).';
    }
    case 'auth/unauthorized-domain':
      return 'Add this domain in Firebase Console (Authentication → Settings → Authorized domains).';
    case 'auth/billing-not-enabled':
      return 'Real SMS OTP requires the Blaze plan or configured test phone numbers in Firebase Console.';
    default:
      return err?.message || 'Authentication failed. Please try again.';
  }
};

const evaluateStrength = (value) => {
  let score = 0;
  if (value.length >= 8) score += 1;
  if (/[A-Z]/.test(value) && /[a-z]/.test(value)) score += 1;
  if (/\d/.test(value)) score += 1;
  if (/[^A-Za-z0-9]/.test(value)) score += 1;
  if (!value) return { score: 0, label: '', color: 'bg-stone-200' };
  if (score <= 1) return { score: 1, label: 'Weak', color: 'bg-[#B33012]' };
  if (score === 2) return { score: 2, label: 'Fair', color: 'bg-orange-500' };
  if (score === 3) return { score: 3, label: 'Good', color: 'bg-[#F5A623]' };
  return { score: 4, label: 'Strong', color: 'bg-emerald-600' };
};

/**
 * Coffee Go - Complete Login & Registration Component (Firebase Auth)
 *
 * Flows:
 *  - Log In: Email or Phone + Password (bypasses OTP via signInWithEmailAndPassword)
 *  - Email Sign Up: createUserWithEmailAndPassword + sendEmailVerification
 *  - Email Reset: sendPasswordResetEmail
 *  - Phone OTP Sign Up / Reset: signInWithPhoneNumber (RecaptchaVerifier) -> verify 6-digit SMS OTP -> link/update password
 */
export default function LoginPage({
  initialMode = 'login',
  logoSrc = '/images/coffeego_logo.png',
  onSuccess,
  onBack,
}) {
  const [mode, setMode] = useState(initialMode); // 'login' | 'signup' | 'reset'
  const [step, setStep] = useState(1); // 1: phone, 2: otp, 3: set-password
  const [channel, setChannel] = useState('email'); // 'email' | 'phone'

  // Login state (bypasses OTP)
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginCountryCode, setLoginCountryCode] = useState('+91');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Sign up / reset state
  const [fullName, setFullName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPhone, setSignupPhone] = useState('');
  const [signupCountryCode, setSignupCountryCode] = useState('+91');
  const [verifiedContact, setVerifiedContact] = useState(null);

  // OTP state
  const [otp, setOtp] = useState(Array(OTP_LENGTH).fill(''));
  const [confirmationResult, setConfirmationResult] = useState(null);
  const [resendTimer, setResendTimer] = useState(0);
  const otpRefs = useRef([]);
  const recaptchaRef = useRef(null);

  // Set password state
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Feedback
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  useEffect(() => {
    if (resendTimer <= 0) return undefined;
    const t = setInterval(() => setResendTimer((prev) => (prev > 0 ? prev - 1 : 0)), 1000);
    return () => clearInterval(t);
  }, [resendTimer]);

  useEffect(() => () => {
    if (recaptchaRef.current) {
      try { recaptchaRef.current.clear(); } catch { /* ignore */ }
      recaptchaRef.current = null;
    }
  }, []);

  const strength = evaluateStrength(newPassword);
  const loginLooksNumeric = /^\d+$/.test(loginIdentifier.trim());

  const resetFeedback = () => {
    setError('');
    setStatusMessage('');
  };

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setStep(1);
    setOtp(Array(OTP_LENGTH).fill(''));
    setNewPassword('');
    setConfirmPassword('');
    resetFeedback();
  };

  const getRecaptcha = () => {
    if (!recaptchaRef.current) {
      recaptchaRef.current = new RecaptchaVerifier(firebaseAuth, 'react-recaptcha-container', {
        size: 'invisible',
      });
    }
    return recaptchaRef.current;
  };

  const issueOtpFor = async (contact) => {
    setIsSubmitting(true);
    resetFeedback();
    try {
      const verifier = getRecaptcha();
      const result = await signInWithPhoneNumber(firebaseAuth, contact.key, verifier);
      setConfirmationResult(result);
      setVerifiedContact(contact);
      setOtp(Array(OTP_LENGTH).fill(''));
      setResendTimer(RESEND_SECONDS);
      setStep(2);
      setStatusMessage(`SMS OTP sent to ${contact.display}.`);
      setTimeout(() => otpRefs.current[0]?.focus(), 50);
    } catch (err) {
      if (recaptchaRef.current) {
        try { recaptchaRef.current.clear(); } catch { /* ignore */ }
        recaptchaRef.current = null;
      }
      setError(formatFirebaseError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    resetFeedback();

    const contact = normalizeIdentifier(loginIdentifier, loginCountryCode);
    if (!contact) {
      setError('Enter a valid email address or 10-digit mobile number.');
      return;
    }
    if (!loginPassword) {
      setError('Please enter your password.');
      return;
    }

    setIsSubmitting(true);
    try {
      const emailKey = contact.type === 'phone' ? phoneToSyntheticEmail(contact.key) : contact.key;
      const cred = await signInWithEmailAndPassword(firebaseAuth, emailKey, loginPassword);
      setStatusMessage('Signed in directly without OTP!');
      onSuccess?.(cred.user);
    } catch (err) {
      setError(formatFirebaseError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleContactSubmit = async (e) => {
    e.preventDefault();
    resetFeedback();

    if (channel === 'email') {
      const contact = normalizeEmail(signupEmail);
      if (!contact) {
        setError('Please enter a valid email address.');
        return;
      }
      setIsSubmitting(true);
      try {
        if (mode === 'reset') {
          await sendPasswordResetEmail(firebaseAuth, contact.key);
          setStatusMessage(`Password reset email sent to ${contact.display}.`);
        } else {
          if (newPassword.length < 6) throw new Error('Password must be at least 6 characters.');
          if (newPassword !== confirmPassword) throw new Error('Passwords do not match.');
          const cred = await createUserWithEmailAndPassword(firebaseAuth, contact.key, newPassword);
          if (fullName.trim()) await updateProfile(cred.user, { displayName: fullName.trim() });
          try { await sendEmailVerification(cred.user); } catch { /* non-fatal */ }
          setStatusMessage(`Account created! Verification link sent to ${contact.display}.`);
          onSuccess?.(cred.user);
        }
      } catch (err) {
        setError(formatFirebaseError(err));
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    const contact = normalizePhone(signupPhone, signupCountryCode);
    if (!contact) {
      setError('Please enter a valid 10-digit mobile number.');
      return;
    }
    await issueOtpFor(contact);
  };

  const handleOtpChange = (index, value) => {
    const digit = value.replace(/\D/g, '').slice(-1);
    const next = [...otp];
    next[index] = digit;
    setOtp(next);
    setError('');
    if (digit && index < OTP_LENGTH - 1) otpRefs.current[index + 1]?.focus();
  };

  const handleOtpKeyDown = (index, e) => {
    if (e.key === 'Backspace' && !otp[index] && index > 0) otpRefs.current[index - 1]?.focus();
  };

  const handleOtpPaste = (e) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, OTP_LENGTH);
    if (!pasted) return;
    const next = Array(OTP_LENGTH).fill('');
    pasted.split('').forEach((c, i) => { next[i] = c; });
    setOtp(next);
    otpRefs.current[Math.min(pasted.length, OTP_LENGTH - 1)]?.focus();
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    resetFeedback();

    const code = otp.join('');
    if (code.length !== OTP_LENGTH) {
      setError('Please enter all 6 digits of your SMS OTP.');
      return;
    }
    if (!confirmationResult) {
      setError('Please request a new OTP code first.');
      return;
    }

    setIsSubmitting(true);
    try {
      await confirmationResult.confirm(code);
      setNewPassword('');
      setConfirmPassword('');
      setStep(3);
      setStatusMessage('Phone OTP verified! Now set your password for direct logins.');
    } catch (err) {
      setError(formatFirebaseError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSetPassword = async (e) => {
    e.preventDefault();
    resetFeedback();

    if (newPassword.length < 6) {
      setError('Password must be at least 6 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    const user = firebaseAuth.currentUser;
    if (!user) {
      setError('Please verify your phone OTP before setting a password.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (fullName.trim() && !user.displayName) {
        await updateProfile(user, { displayName: fullName.trim() });
      }
      const hasPassword = user.providerData.some((p) => p.providerId === 'password');
      if (hasPassword || mode === 'reset') {
        if (hasPassword) {
          await updatePassword(user, newPassword);
        } else {
          await linkWithCredential(user, EmailAuthProvider.credential(phoneToSyntheticEmail(verifiedContact.key), newPassword));
        }
      } else {
        try {
          await linkWithCredential(user, EmailAuthProvider.credential(phoneToSyntheticEmail(verifiedContact.key), newPassword));
        } catch (linkErr) {
          if (linkErr?.code === 'auth/provider-already-linked' || linkErr?.code === 'auth/credential-already-in-use') {
            await updatePassword(user, newPassword);
          } else {
            throw linkErr;
          }
        }
      }
      setStatusMessage(
        mode === 'reset'
          ? 'Password updated! Next time log in directly with your phone and password.'
          : 'Account ready! Next time log in directly with your phone and password.'
      );
      onSuccess?.(user);
    } catch (err) {
      setError(formatFirebaseError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="min-h-screen flex flex-col bg-[#ECE5DE] text-[#3E2018] selection:bg-[#F5A623] selection:text-[#3E2018]"
      style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
    >
      {/* Header */}
      <header className="bg-[#B33012] text-white shadow-sm">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-20 flex items-center justify-between">
          <button type="button" onClick={onBack} className="flex items-center gap-2 group">
            <img
              src={logoSrc}
              alt="Coffee Go"
              className="h-14 w-auto object-contain drop-shadow group-hover:scale-105 transition-transform"
              onError={(e) => { e.currentTarget.style.display = 'none'; }}
            />
            <span className="text-2xl tracking-wider uppercase" style={{ fontFamily: "'Lilita One', cursive, sans-serif" }}>
              Coffee<span className="text-[#F5A623]">Go</span>
            </span>
          </button>
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="px-4 py-2 rounded-full bg-[#F5A623] hover:bg-[#E09419] text-[#3E2018] text-xs font-extrabold uppercase tracking-wider shadow"
            >
              Back to Menu
            </button>
          )}
        </div>
      </header>

      {/* Torn Divider */}
      <div className="relative bg-[#B33012] h-7 overflow-hidden" aria-hidden="true">
        <svg className="absolute bottom-0 left-0 w-full h-7 text-[#ECE5DE]" viewBox="0 0 1200 40" preserveAspectRatio="none" fill="currentColor">
          <path d="M0,40 L0,18 L30,26 L60,12 L95,24 L130,10 L170,22 L210,14 L250,28 L295,12 L340,25 L385,10 L430,23 L475,14 L520,27 L565,11 L610,24 L655,15 L700,28 L745,12 L790,23 L835,10 L880,25 L925,13 L970,27 L1015,14 L1060,24 L1105,11 L1150,25 L1200,14 L1200,40 Z" />
        </svg>
      </div>

      {/* Auth Card */}
      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-10 sm:py-14">
        <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 rounded-3xl overflow-hidden shadow-2xl border border-[#3E2018]/10 bg-white">
          {/* Left Panel */}
          <div className="lg:col-span-5 bg-[#B33012] text-white p-8 sm:p-10 flex flex-col justify-between relative overflow-hidden">
            <div className="relative z-10">
              <p className="text-[#F5A623] text-lg uppercase mb-2 -rotate-1" style={{ fontFamily: "'Permanent Marker', cursive, sans-serif" }}>
                Hot &amp; Fresh ★
              </p>
              <h1 className="text-4xl sm:text-5xl uppercase leading-none mb-4" style={{ fontFamily: "'Lilita One', cursive, sans-serif" }}>
                Brew. Bite.
                <br />
                <span className="text-[#F5A623]">Order Fast.</span>
              </h1>
              <p className="text-sm text-amber-50/90 leading-relaxed font-medium">
                Verify once with an OTP and set your password. Returning users skip the OTP and log in directly with their password.
              </p>
            </div>
            <div className="relative z-10 mt-8 pt-6 border-t border-white/15 space-y-3 text-xs font-semibold">
              {['Sign up with Email or Phone', 'Verify 6-digit OTP once', 'Set password & log in directly forever'].map((label, i) => (
                <div key={label} className="flex items-center gap-3">
                  <span className="w-7 h-7 rounded-full bg-[#F5A623] text-[#3E2018] flex items-center justify-center font-black">{i + 1}</span>
                  <span>{label}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Right Form Panel */}
          <div className="lg:col-span-7 p-7 sm:p-10 bg-white">
            <div className="mb-5">
              <h2 className="text-3xl uppercase text-[#7F2417]" style={{ fontFamily: "'Lilita One', cursive, sans-serif" }}>
                {mode === 'login' ? 'Welcome Back' : mode === 'reset' ? 'Reset Password' : 'Create Account'}
              </h2>
              <p className="text-sm text-stone-500 font-medium mt-1">
                {mode === 'login'
                  ? 'Log in directly with your email or phone and password.'
                  : 'Verify via OTP first, then choose your password.'}
              </p>
              <svg className="w-12 h-2.5 mt-2" viewBox="0 0 50 10" fill="none" aria-hidden="true">
                <path d="M2 2C16 10 34 10 48 2" stroke="#F5A623" strokeWidth="4" strokeLinecap="round" />
              </svg>
            </div>

            {/* Tabs */}
            <div className="grid grid-cols-2 p-1.5 bg-[#F4EFEA] rounded-2xl mb-5 border border-[#3E2018]/10">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={`py-2.5 rounded-xl text-xs sm:text-sm font-extrabold uppercase tracking-wider transition ${
                  mode === 'login' ? 'bg-[#B33012] text-white shadow-md' : 'text-[#3E2018]/70 hover:text-[#7F2417]'
                }`}
              >
                Log In
              </button>
              <button
                type="button"
                onClick={() => switchMode('signup')}
                className={`py-2.5 rounded-xl text-xs sm:text-sm font-extrabold uppercase tracking-wider transition ${
                  mode !== 'login' ? 'bg-[#B33012] text-white shadow-md' : 'text-[#3E2018]/70 hover:text-[#7F2417]'
                }`}
              >
                Sign Up
              </button>
            </div>

            {/* Step Indicator (Phone OTP flow) */}
            {mode !== 'login' && channel === 'phone' && (
              <div className="flex items-center justify-between text-[11px] font-extrabold uppercase tracking-wider mb-5">
                {['Phone', 'Verify OTP', 'Password'].map((label, i) => {
                  const n = i + 1;
                  const done = n < step;
                  const active = n === step;
                  return (
                    <React.Fragment key={label}>
                      <span className={`flex items-center gap-1.5 ${done ? 'text-emerald-700' : active ? 'text-[#B33012]' : 'text-stone-400'}`}>
                        <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${done ? 'bg-emerald-600 text-white' : active ? 'bg-[#B33012] text-white' : 'bg-stone-200 text-stone-500'}`}>
                          {done ? '✓' : n}
                        </span>
                        {label}
                      </span>
                      {i < 2 && <span className="flex-1 h-0.5 mx-2 bg-stone-200 rounded" />}
                    </React.Fragment>
                  );
                })}
              </div>
            )}

            {/* Alerts */}
            {error && (
              <div role="alert" className="mb-4 px-4 py-3 rounded-xl bg-red-50 border border-[#B33012]/30 text-[#7F2417] text-xs sm:text-sm font-semibold">
                {error}
              </div>
            )}
            {statusMessage && (
              <div role="status" className="mb-4 px-4 py-3 rounded-xl bg-amber-50 border border-[#F5A623]/70 text-[#3E2018] text-xs sm:text-sm font-semibold">
                {statusMessage}
              </div>
            )}

            {/* DIRECT LOGIN */}
            {mode === 'login' && (
              <form onSubmit={handleLoginSubmit} className="space-y-4" noValidate>
                <div>
                  <label className="block text-xs font-extrabold uppercase tracking-wider mb-1.5">Email or Phone Number</label>
                  <div className="flex gap-2">
                    {loginLooksNumeric && (
                      <select
                        value={loginCountryCode}
                        onChange={(e) => setLoginCountryCode(e.target.value)}
                        className="px-3 py-3 rounded-xl bg-[#F4EFEA]/70 border border-stone-300 text-sm font-bold"
                      >
                        <option value="+91">+91</option>
                        <option value="+1">+1</option>
                        <option value="+44">+44</option>
                      </select>
                    )}
                    <input
                      type="text"
                      value={loginIdentifier}
                      onChange={(e) => setLoginIdentifier(e.target.value)}
                      placeholder="you@example.com or 9799450432"
                      className="flex-1 px-4 py-3 rounded-xl bg-[#F4EFEA]/70 border border-stone-300 text-sm font-medium outline-none focus:bg-white focus:border-[#F5A623] focus:ring-2 focus:ring-[#F5A623]/40"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-extrabold uppercase tracking-wider mb-1.5">Password</label>
                  <div className="relative">
                    <input
                      type={showLoginPassword ? 'text' : 'password'}
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full pl-4 pr-16 py-3 rounded-xl bg-[#F4EFEA]/70 border border-stone-300 text-sm font-medium outline-none focus:bg-white focus:border-[#F5A623] focus:ring-2 focus:ring-[#F5A623]/40"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPassword((p) => !p)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-[#7F2417]"
                    >
                      {showLoginPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs">
                  <span className="text-stone-500">No OTP needed for registered accounts</span>
                  <button type="button" onClick={() => switchMode('reset')} className="font-bold text-[#B33012] hover:underline">
                    Forgot password?
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-3.5 rounded-full bg-[#F5A623] hover:bg-[#E09419] disabled:opacity-60 text-[#3E2018] font-extrabold text-sm uppercase tracking-wider shadow-lg transition"
                >
                  {isSubmitting ? 'Signing In...' : 'Log In'}
                </button>
              </form>
            )}

            {/* STEP 1: SIGN UP / RESET CONTACT */}
            {mode !== 'login' && step === 1 && (
              <form onSubmit={handleContactSubmit} className="space-y-4" noValidate>
                <div className="grid grid-cols-2 gap-2">
                  {['email', 'phone'].map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => { setChannel(c); resetFeedback(); }}
                      className={`py-2.5 rounded-xl border-2 text-xs font-extrabold uppercase tracking-wider transition ${
                        channel === c ? 'border-[#B33012] bg-[#B33012]/5 text-[#7F2417]' : 'border-stone-200 text-stone-600'
                      }`}
                    >
                      {c === 'email' ? 'Email' : 'Phone Number'}
                    </button>
                  ))}
                </div>

                {mode === 'signup' && (
                  <div>
                    <label className="block text-xs font-extrabold uppercase tracking-wider mb-1.5">Full Name (optional)</label>
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Rahul Sharma"
                      className="w-full px-4 py-3 rounded-xl bg-[#F4EFEA]/70 border border-stone-300 text-sm font-medium outline-none focus:bg-white focus:border-[#F5A623]"
                    />
                  </div>
                )}

                {channel === 'email' ? (
                  <>
                    <div>
                      <label className="block text-xs font-extrabold uppercase tracking-wider mb-1.5">Email Address</label>
                      <input
                        type="email"
                        value={signupEmail}
                        onChange={(e) => setSignupEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full px-4 py-3 rounded-xl bg-[#F4EFEA]/70 border border-stone-300 text-sm font-medium outline-none focus:bg-white focus:border-[#F5A623]"
                      />
                    </div>
                    {mode === 'signup' && (
                      <>
                        <div>
                          <label className="block text-xs font-extrabold uppercase tracking-wider mb-1.5">Create Password</label>
                          <div className="relative">
                            <input
                              type={showNewPassword ? 'text' : 'password'}
                              value={newPassword}
                              onChange={(e) => setNewPassword(e.target.value)}
                              placeholder="At least 6 characters"
                              className="w-full pl-4 pr-16 py-3 rounded-xl bg-[#F4EFEA]/70 border border-stone-300 text-sm font-medium outline-none focus:bg-white focus:border-[#F5A623]"
                            />
                            <button
                              type="button"
                              onClick={() => setShowNewPassword((p) => !p)}
                              className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-[#7F2417]"
                            >
                              {showNewPassword ? 'Hide' : 'Show'}
                            </button>
                          </div>
                        </div>
                        <div>
                          <label className="block text-xs font-extrabold uppercase tracking-wider mb-1.5">Confirm Password</label>
                          <div className="relative">
                            <input
                              type={showConfirmPassword ? 'text' : 'password'}
                              value={confirmPassword}
                              onChange={(e) => setConfirmPassword(e.target.value)}
                              placeholder="Re-enter your password"
                              className="w-full pl-4 pr-16 py-3 rounded-xl bg-[#F4EFEA]/70 border border-stone-300 text-sm font-medium outline-none focus:bg-white focus:border-[#F5A623]"
                            />
                            <button
                              type="button"
                              onClick={() => setShowConfirmPassword((p) => !p)}
                              className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-[#7F2417]"
                            >
                              {showConfirmPassword ? 'Hide' : 'Show'}
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                  </>
                ) : (
                  <div>
                    <label className="block text-xs font-extrabold uppercase tracking-wider mb-1.5">Mobile Number</label>
                    <div className="flex gap-2">
                      <select
                        value={signupCountryCode}
                        onChange={(e) => setSignupCountryCode(e.target.value)}
                        className="px-3 py-3 rounded-xl bg-[#F4EFEA]/70 border border-stone-300 text-sm font-bold"
                      >
                        <option value="+91">+91</option>
                        <option value="+1">+1</option>
                        <option value="+44">+44</option>
                      </select>
                      <input
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        value={signupPhone}
                        onChange={(e) => setSignupPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                        placeholder="9799450432"
                        className="flex-1 px-4 py-3 rounded-xl bg-[#F4EFEA]/70 border border-stone-300 text-sm font-semibold tracking-wider outline-none focus:bg-white focus:border-[#F5A623]"
                      />
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-3.5 rounded-full bg-[#F5A623] hover:bg-[#E09419] disabled:opacity-60 text-[#3E2018] font-extrabold text-sm uppercase tracking-wider shadow-lg transition"
                >
                  {isSubmitting
                    ? 'Please wait...'
                    : channel === 'phone'
                      ? 'Send SMS OTP'
                      : mode === 'reset'
                        ? 'Send Reset Link'
                        : 'Create Account & Verify Email'}
                </button>
              </form>
            )}

            {/* STEP 2: OTP VERIFICATION */}
            {mode !== 'login' && step === 2 && (
              <form onSubmit={handleVerifyOtp} className="space-y-5" noValidate>
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-xs font-extrabold uppercase tracking-wider">Enter 6-Digit OTP</label>
                    <button type="button" onClick={() => setStep(1)} className="text-xs font-bold text-[#B33012] hover:underline">
                      Change
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2" onPaste={handleOtpPaste}>
                    {otp.map((digit, idx) => (
                      <input
                        key={idx}
                        ref={(el) => { otpRefs.current[idx] = el; }}
                        type="text"
                        inputMode="numeric"
                        maxLength={1}
                        value={digit}
                        onChange={(e) => handleOtpChange(idx, e.target.value)}
                        onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                        className="w-11 sm:w-12 h-12 sm:h-14 text-center text-xl font-extrabold rounded-xl bg-[#F4EFEA]/80 border-2 border-stone-300 text-[#7F2417] outline-none focus:bg-white focus:border-[#F5A623]"
                      />
                    ))}
                  </div>
                  <div className="mt-3 flex items-center justify-between text-xs text-stone-500">
                    <span>Sent to <strong className="text-[#3E2018]">{verifiedContact?.display}</strong></span>
                    <button
                      type="button"
                      disabled={resendTimer > 0 || isSubmitting}
                      onClick={() => issueOtpFor(verifiedContact, mode === 'reset' ? 'reset' : 'signup')}
                      className="font-extrabold text-[#B33012] disabled:text-stone-400 hover:underline"
                    >
                      {resendTimer > 0 ? `Resend in ${resendTimer}s` : 'Resend OTP'}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-3.5 rounded-full bg-[#B33012] hover:bg-[#7F2417] disabled:opacity-60 text-white font-extrabold text-sm uppercase tracking-wider shadow-lg transition"
                >
                  {isSubmitting ? 'Verifying...' : 'Verify OTP & Continue'}
                </button>
              </form>
            )}

            {/* STEP 3: SET PASSWORD */}
            {mode !== 'login' && step === 3 && (
              <form onSubmit={handleSetPassword} className="space-y-4" noValidate>
                <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
                  ✓ Verified: {verifiedContact?.display}
                </div>

                <div>
                  <label className="block text-xs font-extrabold uppercase tracking-wider mb-1.5">Create Password</label>
                  <div className="relative">
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="At least 6 characters"
                      className="w-full pl-4 pr-16 py-3 rounded-xl bg-[#F4EFEA]/70 border border-stone-300 text-sm font-medium outline-none focus:bg-white focus:border-[#F5A623]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((p) => !p)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-[#7F2417]"
                    >
                      {showNewPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <div className="flex-1 h-1.5 rounded-full bg-stone-200 overflow-hidden">
                      <div className={`h-full transition-all duration-300 ${strength.color}`} style={{ width: `${strength.score * 25}%` }} />
                    </div>
                    <span className="text-[11px] font-bold text-stone-500 min-w-[44px] text-right">{strength.label}</span>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-extrabold uppercase tracking-wider mb-1.5">Confirm Password</label>
                  <div className="relative">
                    <input
                      type={showConfirmPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your password"
                      className="w-full pl-4 pr-16 py-3 rounded-xl bg-[#F4EFEA]/70 border border-stone-300 text-sm font-medium outline-none focus:bg-white focus:border-[#F5A623]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((p) => !p)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-[#7F2417]"
                    >
                      {showConfirmPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-3.5 rounded-full bg-[#F5A623] hover:bg-[#E09419] disabled:opacity-60 text-[#3E2018] font-extrabold text-sm uppercase tracking-wider shadow-lg transition"
                >
                  {isSubmitting
                    ? 'Saving...'
                    : mode === 'reset'
                      ? 'Update Password & Log In'
                      : 'Set Password & Create Account'}
                </button>
              </form>
            )}
            <div id="react-recaptcha-container" />
          </div>
        </div>
      </main>
    </div>
  );
}
