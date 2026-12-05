import React, { useEffect, useState } from 'react';

const TOKEN_STORAGE_KEY = 'aegis-purple-team-access-token';
const ACADEMY_URL = 'https://aegis-terminal-pied.vercel.app';

type GateState = 'checking' | 'locked' | 'unlocked';

async function postVerify(payload: { code?: string; token?: string }) {
  const response = await fetch('/api/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  let data: { ok?: boolean; token?: string; error?: string } = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  return { status: response.status, data };
}

const AccessGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<GateState>('checking');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const storedToken = (() => {
      try {
        return window.localStorage.getItem(TOKEN_STORAGE_KEY);
      } catch {
        return null;
      }
    })();

    if (!storedToken) {
      setState('locked');
      return;
    }

    postVerify({ token: storedToken })
      .then(({ status, data }) => {
        if (cancelled) return;
        if (status === 200 && data.ok) {
          setState('unlocked');
        } else {
          try {
            window.localStorage.removeItem(TOKEN_STORAGE_KEY);
          } catch {
            // Storage unavailable; the lock screen still shows.
          }
          setState('locked');
        }
      })
      .catch(() => {
        if (!cancelled) setState('locked');
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleUnlock = async (event: React.FormEvent) => {
    event.preventDefault();
    const normalized = code.trim().toUpperCase();
    if (!normalized || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const { status, data } = await postVerify({ code: normalized });
      if (status === 200 && data.ok && data.token) {
        try {
          window.localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
        } catch {
          // Storage unavailable; still reveal the demo for this session.
        }
        setState('unlocked');
      } else if (status === 429) {
        setError('Too many failed attempts. Please wait a few minutes and try again.');
      } else if (status === 401) {
        setError("That access code wasn't recognized. Check the code on your certificate and try again.");
      } else {
        setError('Access verification is unavailable right now. Please try again in a moment.');
      }
    } catch {
      setError('Access verification is unavailable right now. Please try again in a moment.');
    } finally {
      setSubmitting(false);
    }
  };

  if (state === 'unlocked') {
    return <>{children}</>;
  }

  return (
    <main className="w-full h-screen flex justify-center items-center p-4 bg-[#010409] overflow-y-auto">
      <div className="w-full max-w-xl bg-[#0D1117] rounded-xl shadow-[0_0_100px_rgba(192,122,255,0.12)] border border-[#30363D] p-8 md:p-10 text-center">
        <img
          src="/brand/aegis-shield-icon.webp"
          alt="Aegis Terminal shield"
          width={128}
          height={128}
          className="mx-auto mb-5 h-28 w-28 md:h-32 md:w-32"
        />
        <p className="text-xs tracking-[0.3em] text-[#C07AFF] font-bold">AEGIS TERMINAL</p>
        <h1 className="mt-3 text-2xl md:text-3xl font-bold text-[#E6EDF3]">
          Purple Team Demo — Graduates Only
        </h1>
        <p className="mt-4 text-sm leading-6 text-[#9DA7B3]">
          Access to this exclusive Purple Team demo is earned by completing{' '}
          <span className="text-[#E6EDF3]">Aegis Terminal Academy</span> — free to take, with
          6 missions and a readiness assessment. When you graduate, your certificate carries
          your personal access code. Enter it below to unlock the demo.
        </p>

        {state === 'checking' ? (
          <p className="mt-8 text-sm text-[#3DFF9F]">Checking your access…</p>
        ) : (
          <form onSubmit={handleUnlock} className="mt-8 text-left">
            <label htmlFor="aegis-access-code" className="block text-xs tracking-widest text-[#9DA7B3]">
              CERTIFICATE ACCESS CODE
            </label>
            <input
              id="aegis-access-code"
              type="text"
              value={code}
              onChange={(event) => setCode(event.target.value.toUpperCase())}
              placeholder="AEGIS-XXXXXX-XXXXXX"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              className="mt-2 w-full rounded-md border border-[#30363D] bg-[#010409] px-4 py-3 text-center text-base tracking-widest text-[#E6EDF3] placeholder:text-[#484F58] focus:border-[#3DFF9F] focus:outline-none"
            />
            {error && (
              <p role="alert" className="mt-3 text-sm text-[#FF6B6B]">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={submitting || !code.trim()}
              className="mt-4 w-full rounded-md bg-[#238636] px-4 py-3 font-bold text-white transition hover:bg-[#2EA043] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? 'Verifying…' : 'Unlock the Demo'}
            </button>
          </form>
        )}

        <div className="mt-8 border-t border-[#30363D] pt-6">
          <p className="text-sm text-[#9DA7B3]">Haven't graduated yet?</p>
          <a
            href={ACADEMY_URL}
            className="mt-3 inline-block rounded-md border border-[#C07AFF] px-5 py-3 font-bold text-[#C07AFF] transition hover:bg-[rgba(192,122,255,0.12)]"
          >
            Start Aegis Terminal Academy — Free
          </a>
        </div>

        <div className="mt-8 flex items-center justify-center gap-2 text-xs text-[#9DA7B3]">
          <img
            src="/brand/catalyst-vector-icon.webp"
            alt=""
            width={24}
            height={24}
            className="h-6 w-6 rounded-sm"
          />
          <span>by Catalyst Vector AIA</span>
        </div>
      </div>
    </main>
  );
};

export default AccessGate;
