// "Install app" and "Android app" links in the header. Where the browser offers an install
// prompt (Chrome, Edge, Samsung Internet, Chrome on Android), the button opens it; elsewhere it
// links to the website's per-browser instructions. Hidden once the app runs installed.
import { useEffect, useState } from 'react';
import { Download, Smartphone } from 'lucide-react';

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
let deferred: InstallPrompt | null = null;
const READY = 'app-installable';

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // offer it from our own button instead of the browser's mini bar
    deferred = e as InstallPrompt;
    window.dispatchEvent(new Event(READY));
  });
  window.addEventListener('appinstalled', () => { deferred = null; window.dispatchEvent(new Event(READY)); });
}

function runningInstalled() {
  return typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true);
}

export function InstallLinks() {
  const [canPrompt, setCanPrompt] = useState(deferred !== null);
  useEffect(() => {
    const f = () => setCanPrompt(deferred !== null);
    window.addEventListener(READY, f);
    return () => window.removeEventListener(READY, f);
  }, []);
  if (runningInstalled()) return null;
  const chip = 'chip bg-paper-2 text-ink hover:underline';
  return (
    <>
      {canPrompt ? (
        <button type="button" className={chip} onClick={async () => { const p = deferred; if (!p) return; await p.prompt(); await p.userChoice; deferred = null; setCanPrompt(false); }}>
          <Download className="size-3" aria-hidden />Install app
        </button>
      ) : (
        <a className={chip} href="/#install"><Download className="size-3" aria-hidden />Install app</a>
      )}
      <a className={chip} href="/#get-the-app"><Smartphone className="size-3" aria-hidden />Android app</a>
    </>
  );
}
