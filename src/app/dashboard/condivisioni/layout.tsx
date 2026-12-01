import type { ReactNode } from "react";
import { ModuleGate } from "../_components/module-gate";

export default function Layout({ children }: { children: ReactNode }) {
  return <ModuleGate module="file_shares">{children}</ModuleGate>;
}
