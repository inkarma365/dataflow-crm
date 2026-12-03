import { ListSkeleton } from "@/components/shell/page-skeletons";

// Oggi only (route group): a loading.tsx higher up would wrap every page and turn their 404/403
// into 200, because the status is sent with the first streamed byte.
export default function Loading() {
  return <ListSkeleton />;
}
