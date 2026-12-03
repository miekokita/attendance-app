import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';

export interface CameraHandle {
  /** 現在の映像を JPEG の dataURL で撮る */
  capture: () => string | null;
}

interface Props {
  active: boolean;
}

/**
 * Windows PC の内蔵/USBカメラを使う前提のカメラ表示。
 * トップレベルの HTTPS ページで開いた場合のみ getUserMedia が使えます。
 */
const Camera = forwardRef<CameraHandle, Props>(function Camera({ active }, ref) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useImperativeHandle(ref, () => ({
    capture: () => {
      const video = videoRef.current;
      if (!video || video.videoWidth === 0) return null;
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(video, 0, 0);
      return canvas.toDataURL('image/jpeg', 0.85);
    },
  }));

  useEffect(() => {
    if (!active) {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setReady(false);
      return;
    }
    let cancelled = false;
    (async () => {
      setError(null);
      try {
        const constraints: MediaStreamConstraints = {
          video: deviceId
            ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
            : { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        };
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        setReady(true);
        const all = await navigator.mediaDevices.enumerateDevices();
        setDevices(all.filter((d) => d.kind === 'videoinput'));
        const current = stream.getVideoTracks()[0]?.getSettings().deviceId;
        if (current) setDeviceId(current);
      } catch (e) {
        const err = e as DOMException;
        if (err.name === 'NotAllowedError' || err.name === 'SecurityError') {
          setError(
            'カメラの使用が許可されていません。次の順で確認してください。' +
              '① ブラウザのアドレスバー左端のアイコン（鍵／設定マーク）をクリック →「サイトの設定」→「カメラ」を「許可」にする。' +
              '② Windows の「設定」→「プライバシーとセキュリティ」→「カメラ」で、「カメラへのアクセス」と「アプリにカメラへのアクセスを許可する」をオンにし、使用するブラウザ（Chrome / Edge）が許可されているか確認する。' +
              '③ 設定を変えたら、このページを再読み込みしてください。' +
              `（ブラウザからのエラー: ${err.name}: ${err.message}）`,
          );
        } else if (err.name === 'NotFoundError' || err.name === 'OverconstrainedError') {
          setError('カメラが見つかりません。内蔵カメラが有効か、USBカメラが接続されているか確認してください。');
        } else if (err.name === 'NotReadableError') {
          setError('カメラが他のアプリ（Teams / Zoom など）で使用中です。そのアプリを閉じてから再試行してください。');
        } else {
          setError(`カメラを起動できませんでした。（${err.name}: ${err.message}）`);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [active, deviceId]);

  return (
    <div>
      <div style={{ background: '#111', borderRadius: 8, overflow: 'hidden', aspectRatio: '4 / 3' }}>
        {error ? (
          <div style={{ color: '#fff', padding: 16, fontSize: 14, lineHeight: 1.7 }}>{error}</div>
        ) : (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            style={{ width: '100%', height: '100%', objectFit: 'cover', transform: 'scaleX(-1)' }}
          />
        )}
      </div>
      {devices.length > 1 && (
        <label style={{ display: 'block', marginTop: 8, fontSize: 14 }}>
          カメラ切替：
          <select
            value={deviceId}
            onChange={(e) => setDeviceId(e.target.value)}
            style={{ marginLeft: 8, padding: 6, fontSize: 14 }}
          >
            {devices.map((d, i) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || `カメラ ${i + 1}`}
              </option>
            ))}
          </select>
        </label>
      )}
      {!error && !ready && <p style={{ fontSize: 13, color: '#666' }}>カメラを起動しています…</p>}
    </div>
  );
});

export default Camera;
