'use client';
import { signIn, useSession } from 'next-auth/react';
import { Brand, ThemeButton } from './Topbar';

const bubble = (me: boolean): React.CSSProperties => ({
  alignSelf: me ? 'flex-end' : 'flex-start', maxWidth: '85%', padding: '8px 14px', borderRadius: 14,
  ...(me ? { background: 'var(--user-bg)', color: 'var(--user-ink)' } : { border: '1px solid var(--line)' }),
});

export default function Welcome() {
  const { status } = useSession();
  const signedIn = status === 'authenticated' || process.env.NEXT_PUBLIC_BYPASS_AUTH === 'true';

  return (
    <div className="app">
      <a className="skip" href="#main">Skip to content</a>
      <header className="topbar">
        <Brand />
        <div className="topbar-end"><a className="link" href="/docs">Help</a><ThemeButton /></div>
      </header>
      <main id="main" className="page" style={{ paddingTop: 56 }}>
        <div style={{ width: '100%', maxWidth: 1120, display: 'flex', flexWrap: 'wrap', gap: 48, alignItems: 'center' }}>
          <div style={{ flex: '1 1 420px', display: 'flex', flexDirection: 'column', gap: 20 }}>
            <h1 style={{ margin: 0, fontFamily: 'var(--display)', fontSize: 48, lineHeight: 1.1, fontWeight: 600 }}>A chat that remembers what you tell it</h1>
            <p className="lede" style={{ fontSize: 18 }}>Tell it about the people, projects and dates in your work. Ask later, and it answers from what you saved and shows where each answer came from.</p>
            <ul style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 6, color: 'var(--body)' }}>
              <li>Runs on your own computer with Ollama, or in the cloud with Groq or HuggingFace</li>
              <li>Undo or forget any fact at any time</li>
            </ul>
          </div>
          <div style={{ flex: '1 1 380px', display: 'flex', flexDirection: 'column', gap: 20 }}>
            <section className="card" aria-labelledby="signin">
              {signedIn ? (
                <>
                  <h2 id="signin" className="h2">You are signed in</h2>
                  <a className="btn btn-primary" href="/dashboard">Open MemoryWeave</a>
                </>
              ) : (
                <>
                  <h2 id="signin" className="h2">Sign in</h2>
                  <button className="btn" onClick={() => signIn('google', { callbackUrl: '/setup' })}>Continue with Google</button>
                  <button className="btn" onClick={() => signIn('github', { callbackUrl: '/setup' })}>Continue with GitHub</button>
                  <p className="small">New here? The same buttons create your account.</p>
                </>
              )}
            </section>
            <section className="card" aria-labelledby="ex">
              <h2 id="ex" className="h2">What a chat looks like</h2>
              <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 10, fontSize: 15 }}>
                <li style={bubble(true)}>My manager is Priya.</li>
                <li style={bubble(false)}>Got it. <span className="chip chip-ok">Saved: Priya is your manager</span></li>
                <li style={bubble(true)}>Who is my manager?</li>
                <li style={bubble(false)}>Priya.</li>
              </ol>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
