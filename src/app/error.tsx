"use client";

import { ErrorFallback } from "@/components/errors/error-fallback";

/** Boundary di primo livello: copre anche gli errori del layout del dashboard. */
export default function AppError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorFallback {...props} />;
}
