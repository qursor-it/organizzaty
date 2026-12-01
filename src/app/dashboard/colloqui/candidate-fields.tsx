import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { CandidateData } from "@/modules/candidates/candidate.types";

function Field({
  id,
  name,
  label,
  defaultValue,
  required,
  type = "text",
  placeholder,
}: {
  id: string;
  name: string;
  label: string;
  defaultValue?: string | null;
  required?: boolean;
  type?: string;
  placeholder?: string;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        name={name}
        type={type}
        defaultValue={defaultValue ?? ""}
        required={required}
        placeholder={placeholder}
      />
    </div>
  );
}

/** Campi del candidato, uguali in creazione e in modifica. */
export function CandidateFields({
  idPrefix,
  candidate,
}: {
  idPrefix: string;
  candidate?: CandidateData;
}) {
  const id = (name: string) => `${idPrefix}-${name}`;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={id("first")} name="firstName" label="Nome *" defaultValue={candidate?.firstName} required />
        <Field id={id("last")} name="lastName" label="Cognome" defaultValue={candidate?.lastName} />
        <Field
          id={id("position")}
          name="position"
          label="Posizione"
          defaultValue={candidate?.position}
          placeholder="es. Sviluppatore frontend"
        />
        <Field
          id={id("source")}
          name="source"
          label="Origine"
          defaultValue={candidate?.source}
          placeholder="es. LinkedIn, segnalazione"
        />
        <Field id={id("email")} name="email" label="Email" type="email" defaultValue={candidate?.email} />
        <Field id={id("phone")} name="phone" label="Telefono" defaultValue={candidate?.phone} />
        <div className="sm:col-span-2">
          <Field
            id={id("profile")}
            name="profileUrl"
            label="Profilo (LinkedIn, portfolio)"
            type="url"
            defaultValue={candidate?.profileUrl}
            placeholder="https://"
          />
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor={id("notes")}>Note</Label>
        <Textarea id={id("notes")} name="notes" rows={4} defaultValue={candidate?.notes ?? ""} />
      </div>
    </div>
  );
}
