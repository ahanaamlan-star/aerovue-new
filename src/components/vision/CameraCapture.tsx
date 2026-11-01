import React, { useEffect, useRef, useState } from 'react';
import { Camera, X, RefreshCw } from 'lucide-react';

interface Props {
  open: boolean;
  title: string;
  onClose: () => void;
  onCapture: (dataUrl: string) => void;
}

/** Webcam / phone-camera capture (getUserMedia). Works on HTTPS (Netlify) and localhost. */
export const CameraCapture: React.FC<Props> = ({ open, title, onClose, onCapture }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      setError(null);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
      } catch (e: any) {
        setError(e?.message || 'Camera unavailable. Allow camera access, or use HTTPS / localhost.');
      }
    })();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [open, facing]);

  if (!open) return null;

  const snap = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    onCapture(c.toDataURL('image/jpeg', 0.92));
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-3xl rounded-lg border border-[#24364A] bg-[#0D1B2A] overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#24364A]">
          <div className="flex items-center gap-2 text-sm font-bold text-[#F4F7FA]">
            <Camera className="h-4 w-4 text-[#4DA3FF]" /> {title}
          </div>
          <button onClick={onClose} className="text-[#8FA4B8] hover:text-white" aria-label="Close camera">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="relative bg-black aspect-video">
          {error ? (
            <div className="absolute inset-0 flex items-center justify-center text-center p-6 text-sm text-[#FF5C6C]">{error}</div>
          ) : (
            <video ref={videoRef} playsInline muted className="w-full h-full object-contain" />
          )}
          <div className="absolute inset-6 border border-dashed border-[#4DA3FF]/60 pointer-events-none rounded" />
          <div className="absolute bottom-2 left-1/2 -translate-x-1/2 text-[10px] font-mono text-[#8FA4B8] bg-black/60 px-2 py-0.5 rounded">
            Frame the rack face inside the guide · keep the same position for baseline and current
          </div>
        </div>
        <div className="flex items-center justify-between px-4 py-3">
          <button
            onClick={() => setFacing((f) => (f === 'environment' ? 'user' : 'environment'))}
            className="flex items-center gap-1.5 text-xs text-[#8FA4B8] hover:text-white"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Switch camera
          </button>
          <button
            onClick={snap}
            disabled={!!error}
            className="px-4 py-2 rounded bg-[#4DA3FF] text-[#07111F] text-xs font-bold disabled:opacity-40"
          >
            Capture frame
          </button>
        </div>
      </div>
    </div>
  );
};
