import { useEffect, useRef, useState } from "react";
import { alertSummary } from "../utils/watch";
import { isTauriRuntime, sendDesktopNotification } from "../utils/tauriBridge";

export function useWatchAlerts(notify: (message: string) => void) {
  const mounted = useRef(true);
  const [message, setMessage] = useState("");
  const [sound, setSound] = useState(false);
  const [desktop, setDesktop] = useState(false);
  const [requestingPermission, setRequestingPermission] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const alertOptions = useRef({ sound: false, desktop: false });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (audio.current) void audio.current.close().catch(() => {});
      audio.current = null;
    };
  }, []);

  async function toggleSound(enabled: boolean) {
    setMessage("");
    if (!enabled) {
      alertOptions.current.sound = false;
      setSound(false);
      return;
    }
    try {
      const context = audio.current ??= new AudioContext();
      await context.resume();
      if (!mounted.current) return;
      alertOptions.current.sound = true;
      setSound(true);
    } catch { setMessage("当前环境无法启用提示音。"); }
  }

  async function toggleDesktop(enabled: boolean) {
    setMessage("");
    if (!enabled) {
      alertOptions.current.desktop = false;
      setDesktop(false);
      return;
    }
    if (isTauriRuntime()) {
      setRequestingPermission(true);
      try {
        await sendDesktopNotification("Steam 挂刀助手", "桌面通知已开启，自选达标或到价时会在此提醒");
        if (!mounted.current) return;
        alertOptions.current.desktop = true;
        setDesktop(true);
        setMessage("已开启 Windows 桌面通知，并已发送一条测试提醒。");
      } catch (err) {
        if (mounted.current) setMessage("无法开启桌面通知 · " + String(err));
      } finally {
        if (mounted.current) setRequestingPermission(false);
      }
      return;
    }
    if (typeof Notification === "undefined") return;
    setRequestingPermission(true);
    try {
      const permission = Notification.permission === "default"
        ? await Notification.requestPermission() : Notification.permission;
      if (!mounted.current) return;
      alertOptions.current.desktop = permission === "granted";
      setDesktop(alertOptions.current.desktop);
      if (permission !== "granted") setMessage("未获得桌面通知权限。");
    } catch { setMessage("当前环境无法启用桌面通知。"); }
    finally { if (mounted.current) setRequestingPermission(false); }
  }

  function announceHits(hits: string[]) {

    if (!hits.length) return;
    const context = audio.current;
    if (alertOptions.current.sound && context?.state === "running") {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = context.currentTime;
      oscillator.frequency.setValueAtTime(660, start);
      oscillator.frequency.setValueAtTime(880, start + 0.08);
      gain.gain.setValueAtTime(0.12, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.24);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.25);
    }
    if (alertOptions.current.desktop) {
      if (isTauriRuntime()) {
        void sendDesktopNotification("Steam 挂刀助手 · 自选提醒", alertSummary(hits)).catch(() => {
          if (mounted.current) notify("桌面通知发送失败，请查看应用内提醒。");
        });
      } else if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        try { new Notification("持仓与监控", { body: alertSummary(hits) }); }
        catch { /* The app's alert feed remains available if the host rejects desktop delivery. */ }
      }
    }
  }

  const controls = <div className="space-y-4">
        <h3 className="font-semibold">达标与到价提醒</h3>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={sound} disabled={typeof AudioContext === "undefined"}
            onChange={e => void toggleSound(e.target.checked)}/>提示音
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={desktop} disabled={requestingPermission || (!isTauriRuntime() && typeof Notification === "undefined")}
            onChange={e => void toggleDesktop(e.target.checked)}/>桌面通知
        </label>
        <p className="text-xs text-slate-400">本次运行有效。开启桌面通知时会发送一条测试提醒。</p>
        {message && <p role="status" className="text-xs text-sky-300">{message}</p>}
  </div>;
  return { announceHits, controls };
}
