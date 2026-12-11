import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, Download, QrCode, Upload, X } from 'lucide-react';
import { generateQrDataUrl } from '../lib/qrAttendance';

export function LiveQrScanner({
  onDetected,
  busy = false,
  compact = false,
  label = 'Camera Always On',
}: {
  onDetected: (rawText: string) => void;
  busy?: boolean;
  compact?: boolean;
  label?: string;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const onDetectedRef = useRef(onDetected);
  const busyRef = useRef(busy);
  const lastScanRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });

  const [cameraState, setCameraState] = useState<'starting' | 'active' | 'unavailable'>('starting');
  const [cameraError, setCameraError] = useState<string>('');
  const [scanError, setScanError] = useState<string>('');
  const [scanFlash, setScanFlash] = useState<boolean>(false);

  useEffect(() => {
    onDetectedRef.current = onDetected;
  }, [onDetected]);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let rafId = 0;
    let cancelled = false;
    let flashTimer: ReturnType<typeof setTimeout> | null = null;

    const startCamera = async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraState('unavailable');
        setCameraError('Camera is unavailable on this device. You can upload a QR image below.');
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setCameraState('active');
          tick();
        }
      } catch (err) {
        setCameraState('unavailable');
        setCameraError(
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Camera access is turned off. Allow camera access or upload a QR image below.'
            : 'No live camera found. Upload a saved QR image below.'
        );
      }
    };

    const tick = () => {
      if (cancelled) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;

      if (video && canvas && video.readyState === video.HAVE_ENOUGH_DATA && !busyRef.current) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: 'dontInvert',
          });
          if (code?.data) {
            const now = Date.now();
            const isSameRecent =
              lastScanRef.current.text === code.data && now - lastScanRef.current.at < 3000;
            if (!isSameRecent) {
              lastScanRef.current = { text: code.data, at: now };
              setScanError('');
              setScanFlash(true);
              if (flashTimer) clearTimeout(flashTimer);
              flashTimer = setTimeout(() => setScanFlash(false), 1200);
              onDetectedRef.current(code.data);
            }
          }
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    void startCamera();

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (flashTimer) clearTimeout(flashTimer);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setScanError('');

    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      const canvas = canvasRef.current || document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        setScanError('Unable to decode image.');
        URL.revokeObjectURL(objectUrl);
        return;
      }
      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imageData.data, imageData.width, imageData.height);
      URL.revokeObjectURL(objectUrl);
      if (code?.data) {
        onDetectedRef.current(code.data);
      } else {
        setScanError('No readable QR code found in the selected image.');
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setScanError('Could not load the selected image.');
    };
    img.src = objectUrl;
  };

  return (
    <div className="space-y-3">
      <div
        className={`relative w-full bg-slate-900 rounded-xl overflow-hidden flex items-center justify-center ${
          compact ? 'h-52' : 'h-72'
        }`}
      >
        <video
          ref={videoRef}
          playsInline
          muted
          className={`w-full h-full object-cover ${cameraState === 'active' ? 'block' : 'hidden'}`}
        />

        {cameraState === 'active' && (
          <>
            <div className="absolute top-3 left-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-900/75 text-white text-xs font-medium">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              {label}
            </div>
            <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
              <div
                className={`${
                  compact ? 'w-32 h-32' : 'w-44 h-44'
                } border-2 rounded-lg transition-colors ${
                  scanFlash ? 'border-emerald-400 bg-emerald-400/10' : 'border-white/80'
                }`}
              />
            </div>
          </>
        )}

        {cameraState === 'starting' && (
          <div className="text-center px-6 space-y-2 text-slate-300">
            <Camera className="w-7 h-7 mx-auto" />
            <div className="text-xs">Starting always-on QR camera...</div>
          </div>
        )}

        {cameraState === 'unavailable' && (
          <div className="text-center px-6 space-y-2 text-slate-300 max-w-xs">
            <Camera className="w-7 h-7 mx-auto text-slate-400" />
            <div className="text-xs leading-relaxed">{cameraError}</div>
          </div>
        )}
      </div>

      <canvas ref={canvasRef} className="hidden" />

      {scanError && (
        <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
          {scanError}
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleImageUpload}
          className="hidden"
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
        >
          <Upload className="w-3.5 h-3.5" />
          Upload QR Image
        </button>
        <span className="text-xs text-slate-500">
          {busy ? 'Recording scan...' : 'Scanner ready'}
        </span>
      </div>
    </div>
  );
}

export function QrBadgeModal({
  title,
  subtitle,
  payloadText,
  downloadName,
  onClose,
}: {
  title: string;
  subtitle: string;
  payloadText: string;
  downloadName: string;
  onClose: () => void;
}) {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    void generateQrDataUrl(payloadText).then((url) => {
      if (active) setDataUrl(url);
    });
    return () => {
      active = false;
    };
  }, [payloadText]);

  const handleDownload = () => {
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = downloadName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-sm w-full p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-lg font-semibold text-slate-900">{title}</h3>
            <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
            aria-label="Close QR badge"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 flex items-center justify-center">
          {dataUrl ? (
            <img
              src={dataUrl}
              alt={title}
              className="w-56 h-56 rounded-lg bg-white p-2 border border-slate-200"
            />
          ) : (
            <div className="w-56 h-56 flex items-center justify-center text-slate-400">
              <QrCode className="w-8 h-8 animate-pulse" />
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={handleDownload}
            disabled={!dataUrl}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            Download QR PNG
          </button>
        </div>
      </div>
    </div>
  );
}
