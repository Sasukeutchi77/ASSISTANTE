import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Camera, X, RefreshCw, Check, AlertCircle } from 'lucide-react';

interface CameraModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCapture: (imageDataUrl: string) => void;
}

export const CameraModal: React.FC<CameraModalProps> = ({ isOpen, onClose, onCapture }) => {
  const [cameraFacing, setCameraFacing] = useState<'user' | 'environment'>('environment');
  const [error, setError] = useState<string | null>(null);
  const [capturedPreview, setCapturedPreview] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const startStream = useCallback(async () => {
    setError(null);
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: cameraFacing,
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(() => {});
      }
    } catch (err: any) {
      console.warn('Camera error:', err);
      setError("Accès caméra refusé ou non supporté.");
    }
  }, [cameraFacing]);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    if (isOpen && !capturedPreview) {
      startStream();
    } else {
      stopStream();
    }
    return () => {
      stopStream();
    };
  }, [isOpen, capturedPreview, startStream, stopStream]);

  if (!isOpen) return null;

  const handleCapture = () => {
    if (!videoRef.current || !canvasRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL('image/jpeg', 0.85);
    setCapturedPreview(data);
    stopStream();
  };

  const handleConfirm = () => {
    if (capturedPreview) {
      onCapture(capturedPreview);
      setCapturedPreview(null);
      onClose();
    }
  };

  const handleRetake = () => {
    setCapturedPreview(null);
  };

  return (
    <div id="camera-modal-backdrop" className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150">
      <div id="camera-modal-content" className="relative w-full max-w-lg rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--color-border)] bg-[var(--color-bg-secondary)]">
          <div className="flex items-center gap-2 text-[var(--color-text)] font-medium text-sm">
            <Camera className="w-4 h-4 text-[var(--color-accent)]" />
            <span>Capture Photo Rapide</span>
          </div>
          <button
            onClick={() => {
              setCapturedPreview(null);
              onClose();
            }}
            className="p-1.5 rounded-lg text-[var(--color-text-secondary)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Viewport */}
        <div className="relative aspect-video bg-[#0b0e14] flex items-center justify-center overflow-hidden">
          {error ? (
            <div className="p-6 text-center text-rose-400 text-sm flex flex-col items-center gap-2">
              <AlertCircle className="w-8 h-8" />
              <span>{error}</span>
            </div>
          ) : capturedPreview ? (
            <img
              src={capturedPreview}
              alt="Capture"
              className="w-full h-full object-contain"
            />
          ) : (
            <>
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />
              <canvas ref={canvasRef} className="hidden" />
              {/* Target finder */}
              <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                <div className="w-32 h-32 border border-sky-400/50 rounded-xl" />
              </div>
            </>
          )}
        </div>

        {/* Controls */}
        <div className="flex items-center justify-between p-4 bg-[var(--color-bg-secondary)] border-t border-[var(--color-border)]">
          {!capturedPreview ? (
            <>
              <button
                type="button"
                onClick={() => setCameraFacing((prev) => (prev === 'user' ? 'environment' : 'user'))}
                className="p-2.5 rounded-xl bg-[var(--color-surface)] hover:bg-[var(--color-bg-primary)] text-[var(--color-text)] text-xs border border-[var(--color-border)] transition-colors cursor-pointer"
                title="Changer de caméra"
              >
                <RefreshCw className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={handleCapture}
                disabled={Boolean(error)}
                className="px-6 py-2.5 rounded-xl bg-[var(--color-accent)] hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed text-[var(--color-on-accent)] font-semibold text-sm flex items-center gap-2 transition-all active:scale-95 cursor-pointer"
              >
                <Camera className="w-4 h-4" />
                Prendre la photo
              </button>

              <div className="w-9" />
            </>
          ) : (
            <div className="flex items-center justify-end gap-2 w-full">
              <button
                type="button"
                onClick={handleRetake}
                className="px-4 py-2 rounded-xl bg-[var(--color-surface)] hover:bg-[var(--color-bg-primary)] border border-[var(--color-border)] text-[var(--color-text-secondary)] text-xs font-medium transition-colors cursor-pointer"
              >
                Reprendre
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                className="px-5 py-2 rounded-xl bg-[var(--color-accent)] hover:opacity-90 text-[var(--color-on-accent)] text-xs font-semibold flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                Valider l'image
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
