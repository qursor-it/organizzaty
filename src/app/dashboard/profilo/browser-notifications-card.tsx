"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  browserNotificationsEnabled,
  browserNotificationsSupported,
  setBrowserNotificationsEnabled,
} from "@/lib/browser-notifications";

/** Interruttore dei popup di sistema: vale solo per questo browser, niente da salvare sul server. */
export function BrowserNotificationsCard() {
  // null finché non siamo sul client: localStorage e Notification non esistono in SSR.
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [supported, setSupported] = useState(true);

  useEffect(() => {
    setSupported(browserNotificationsSupported());
    setEnabled(browserNotificationsEnabled());
  }, []);

  async function handleChange(next: boolean) {
    if (!next) {
      setBrowserNotificationsEnabled(false);
      setEnabled(false);
      return;
    }
    // Il permesso va chiesto dentro il gesto dell'utente, altrimenti il browser lo ignora.
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      toast.error("Il browser ha negato il permesso: riattivalo dalle impostazioni del sito.");
      return;
    }
    setBrowserNotificationsEnabled(true);
    setEnabled(true);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Notifiche del browser</CardTitle>
        <CardDescription>
          Un avviso di sistema quando arriva una notifica e la board è aperta in un&apos;altra scheda. Vale solo per
          questo browser.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {supported ? (
          <div className="flex items-center gap-3">
            <Switch
              id="browser-notifications"
              checked={enabled ?? false}
              disabled={enabled === null}
              onCheckedChange={(next) => void handleChange(next)}
            />
            <Label htmlFor="browser-notifications">Mostra le notifiche del browser</Label>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Questo browser non supporta le notifiche.</p>
        )}
      </CardContent>
    </Card>
  );
}
