import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: Record<string, unknown>) => string;
      reset: (id?: string) => void;
      remove: (id: string) => void;
    };
  }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<void> | null = null;

function loadScript() {
  if (window.turnstile) return Promise.resolve();
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = SCRIPT;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        loading = null;
        reject(new Error("人机验证加载失败"));
      };
      document.head.appendChild(s);
    });
  }
  return loading;
}

export interface TurnstileHandle {
  reset: () => void;
}

/** Cloudflare Turnstile 人机验证组件 */
export const Turnstile = forwardRef<TurnstileHandle, { siteKey: string; onToken: (token: string) => void; onError?: (msg: string) => void }>(
  function Turnstile({ siteKey, onToken, onError }, ref) {
    const el = useRef<HTMLDivElement>(null);
    const widget = useRef<string | null>(null);
    const cb = useRef({ onToken, onError });
    cb.current = { onToken, onError };

    useImperativeHandle(ref, () => ({
      reset: () => {
        cb.current.onToken("");
        if (widget.current) window.turnstile?.reset(widget.current);
      },
    }));

    useEffect(() => {
      let cancelled = false;
      loadScript()
        .then(() => {
          if (cancelled || !el.current || !window.turnstile) return;
          widget.current = window.turnstile.render(el.current, {
            sitekey: siteKey,
            language: "zh-cn",
            theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
            size: "flexible",
            callback: (t: string) => cb.current.onToken(t),
            "expired-callback": () => cb.current.onToken(""),
            "error-callback": () => {
              cb.current.onToken("");
              cb.current.onError?.("人机验证出错，请刷新页面重试");
            },
          });
        })
        .catch((e) => cb.current.onError?.(e.message));
      return () => {
        cancelled = true;
        if (widget.current) window.turnstile?.remove(widget.current);
        widget.current = null;
      };
    }, [siteKey]);

    return <div ref={el} className="min-h-[65px]" />;
  },
);
