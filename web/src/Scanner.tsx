import { t } from './i18n';
import { useEffect, useRef, useState } from 'react';

type Detector = { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
type DetectorCtor = new (o: { formats: string[] }) => Detector;

/** True when this browser can read QR codes from the camera itself (Chrome and Edge on Android and desktop, Safari 17+). */
export const canScan = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && 'BarcodeDetector' in window;

/**
 * Camera QR reader. It calls onCode once per distinct code (the same code held in front of the camera for a few seconds counts once),
 * so a card cannot be submitted twenty times by one scan. Everything stays on the device; nothing is uploaded.
 */
export function Scanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState('');
  const seen = useRef({ code: '', at: 0 });
  const cb = useRef(onCode); cb.current = onCode;
  useEffect(() => {
    let off = false, stream: MediaStream | undefined, timer: ReturnType<typeof setTimeout>;
    (async () => {
      try {
        const D = (window as unknown as { BarcodeDetector: DetectorCtor }).BarcodeDetector;
        const det = new D({ formats: ['qr_code'] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (off) { stream.getTracks().forEach((t) => t.stop()); return; }
        const v = video.current!; v.srcObject = stream; await v.play();
        const tick = async () => {
          if (off) return;
          try {
            const [hit] = await det.detect(v);
            const now = Date.now();
            if (hit && (hit.rawValue !== seen.current.code || now - seen.current.at > 6000)) { seen.current = { code: hit.rawValue, at: now }; cb.current(hit.rawValue); }
          } catch { /* a frame that cannot be read is skipped */ }
          timer = setTimeout(tick, 250);
        };
        void tick();
      } catch (e) {
        setErr((e as Error).name === 'NotAllowedError' ? 'The camera is blocked. Allow camera access for this site, or type the code instead.' : 'The camera could not be started. Type the code instead.');
      }
    })();
    return () => { off = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, []);
  return (
    <div className="scanner">
      {err ? <p role="alert" className="muted">{err}</p> : <video ref={video} muted playsInline aria-label={t('Camera view for scanning a QR code')} />}
      <button type="button" className="btn secondary" onClick={onClose}>{t('Stop camera')}</button>
    </div>
  );
}
