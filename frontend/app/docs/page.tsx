import Help from '@/components/Docs';
import { Brand, ThemeButton } from '@/components/Topbar';

// Public help page: no sign-in needed.
export default function DocsPage() {
  return (
    <div className="app">
      <a className="skip" href="#main">Skip to content</a>
      <header className="topbar">
        <Brand href="/" />
        <div className="topbar-end"><a className="btn" href="/dashboard">Open MemoryWeave</a><ThemeButton /></div>
      </header>
      <Help />
    </div>
  );
}
