"use client";

import { useEffect, useRef, useState } from "react";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { updateProjectHeaderAction, type ProjectHeaderState } from "./actions";
import { SaveIndicator } from "@/app/dashboard/_components/save-indicator";

type SaveStatus = "idle" | "saving" | "saved" | "error";

export function ProjectHeaderFields({
  project,
  users,
  managerName,
  canEdit,
}: {
  project: { id: string; name: string; managerId: string | null };
  users: { id: string; name: string }[];
  /** Nome del responsabile attuale (anche disattivato), da `resolveUserNames`; "Ex membro" se non e' piu' membro. */
  managerName?: string;
  canEdit: boolean;
}) {
  const [title, setTitle] = useState(project.name);
  const [managerId, setManagerId] = useState(project.managerId ?? "");
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [saveErrorMsg, setSaveErrorMsg] = useState("");
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);

  const latestRef = useRef({ id: project.id, title, managerId });
  useEffect(() => {
    latestRef.current = { id: project.id, title, managerId };
  });

  useEffect(() => {
    if (saveStatus !== "saved") return;
    const t = setTimeout(() => setSaveStatus("idle"), 2500);
    return () => clearTimeout(t);
  }, [saveStatus]);

  useEffect(
    () => () => {
      isMountedRef.current = false;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    },
    [],
  );

  async function executeSave() {
    const v = latestRef.current;
    const fd = new FormData();
    fd.set("id", v.id);
    fd.set("name", v.title);
    fd.set("managerId", v.managerId);
    setSaveStatus("saving");
    try {
      const result = await updateProjectHeaderAction({} as ProjectHeaderState, fd);
      if (!isMountedRef.current) return;
      if (result.success) {
        // Niente router.refresh(): titolo e manager mostrati vengono dallo
        // stato locale, già aggiornato.
        setSaveStatus("saved");
      } else {
        setSaveStatus("error");
        setSaveErrorMsg(result.error ?? "Errore di salvataggio");
      }
    } catch {
      if (!isMountedRef.current) return;
      setSaveStatus("error");
      setSaveErrorMsg("Errore di salvataggio");
    }
  }

  function scheduleSave() {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(executeSave, 1000);
  }


  if (!canEdit) {
    return (
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{project.name}</h1>
        <p className="text-sm text-muted-foreground">
          Responsabile: {managerName ?? "Nessuno"}
        </p>
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center gap-2">
        <Input
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            scheduleSave();
          }}
          required
          aria-label="Nome progetto"
          className="h-auto flex-1 border-0 px-0 py-0.5 !text-2xl !font-semibold shadow-none focus-visible:ring-0"
        />
        <SaveIndicator status={saveStatus} error={saveErrorMsg} onRetry={executeSave} />
      </div>
      <div className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
        <span>Responsabile:</span>
        <Combobox
          value={managerId}
          onValueChange={(val) => {
            setManagerId(val);
            scheduleSave();
          }}
          options={[
            { value: "", label: "Nessuno" },
            ...users.map((u) => ({ value: u.id, label: u.name })),
          ]}
          placeholder="Nessuno"
          searchPlaceholder="Cerca utente…"
          className="h-7 w-56 border-0 bg-transparent px-2 text-sm shadow-none"
        />
      </div>
    </div>
  );
}
