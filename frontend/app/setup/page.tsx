import ModelSetupModal from '@/components/ModelSetupModal';
import { Brand, ThemeButton } from '@/components/Topbar';

export default function SetupPage() {
  return (
    <div className="app">
      <a className="skip" href="#main">Skip to content</a>
      <header className="topbar">
        <Brand href="/" />
        <div className="topbar-end"><ThemeButton /></div>
      </header>
      <main id="main" className="page">
        <div className="page-inner" style={{ maxWidth: 720 }}>
          <ModelSetupModal />
        </div>
      </main>
    </div>
  );
}
