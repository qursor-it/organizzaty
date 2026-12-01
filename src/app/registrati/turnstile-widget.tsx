"use client";

import { useEffect, useRef } from "react";
import { CAPTCHA_CSP_ORIGIN } from "@/lib/csp";

const SCRIPT_ID = "turnstile-api";
const SCRIPT_SRC = `${CAPTCHA_CSP_ORIGIN}/turnstile/v0/api.js?render=explicit`;

interface TurnstileApi {
  render: (
    el: HTMLElement,
    options: {
      sitekey: string;
      language?: string;
      callback?: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
    },
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

/**
 * Il widget Turnstile: carica lo script del provider solo quando viene montato, cioe' solo con il CAPTCHA
 * acceso. Aggiunge da se' il campo `cf-turnstile-response` al modulo. Il token vale una volta: a ogni
 * risposta del server (`resetSignal` cambia) il widget si riarma.
 */
export function TurnstileWidget({
  siteKey,
  resetSignal,
  onTokenChange,
}: {
  siteKey: string;
  resetSignal: unknown;
  /** `true` quando il widget ha dato un token, `false` quando scade, fallisce o viene riarmato. */
  onTokenChange: (hasToken: boolean) => void;
}) {
  const notify = useRef(onTokenChange);
  notify.current = onTokenChange;
  const box = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const first = useRef(true);

  useEffect(() => {
    let cancelled = false;
    const mount = () => {
      if (cancelled || widgetId.current !== null || !box.current || !window.turnstile) return;
      widgetId.current = window.turnstile.render(box.current, {
        sitekey: siteKey,
        language: "it",
        callback: () => notify.current(true),
        "expired-callback": () => notify.current(false),
        "error-callback": () => notify.current(false),
      });
    };
    if (window.turnstile) {
      mount();
    } else {
      let script = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
      if (!script) {
        script = document.createElement("script");
        script.id = SCRIPT_ID;
        script.src = SCRIPT_SRC;
        script.async = true;
        document.head.appendChild(script);
      }
      script.addEventListener("load", mount);
    }
    return () => {
      cancelled = true;
      if (widgetId.current !== null) window.turnstile?.remove(widgetId.current);
      widgetId.current = null;
    };
  }, [siteKey]);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    notify.current(false);
    if (widgetId.current !== null) window.turnstile?.reset(widgetId.current);
  }, [resetSignal]);

  return <div ref={box} />;
}
