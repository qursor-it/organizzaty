import { NotFoundFallback } from "@/components/errors/not-found-fallback";

/** 404 del dashboard: resta dentro il layout, quindi con sidebar e topbar. */
export default function DashboardNotFound() {
  return <NotFoundFallback />;
}
