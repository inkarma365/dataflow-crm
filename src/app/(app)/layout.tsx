import { cookies } from "next/headers";
import { PlacesEnabledProvider } from "@/components/address/places-suggest";
import { NewsDialog } from "@/components/news/news-dialog";
import { InstallPrompt } from "@/components/pwa/install-prompt";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { BottomNav } from "@/components/shell/bottom-nav";
import { MobileTopBar } from "@/components/shell/mobile-top-bar";
import { SearchBarButton, SearchProvider } from "@/components/shell/search-command";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getDb } from "@/db/client";
import { LATEST_NEWS, unseenNews } from "@/domain/news";
import { requireUser } from "@/lib/session";
import { lastSeenNews } from "@/server/news";
import { placesEnabled } from "@/server/places";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();
  const shellUser = { name: user.name, role: user.role };
  const news = unseenNews(lastSeenNews(getDb(), user.id), user.role);
  const defaultOpen = (await cookies()).get("sidebar_state")?.value !== "false";
  return (
    <TooltipProvider>
      <SearchProvider>
        <a
          href="#contenuto"
          className="sr-only z-50 rounded-md bg-background px-4 py-3 text-sm font-medium shadow-lg ring-2 ring-ring focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          Vai al contenuto
        </a>
        <SidebarProvider defaultOpen={defaultOpen}>
          <AppSidebar user={shellUser} />
          {/* min-w-0: a flex item never grows past the viewport to fit wide content */}
          <SidebarInset className="min-w-0">
            <MobileTopBar user={shellUser} />
            <div className="hidden h-14 items-center gap-3 px-4 md:flex">
              <SidebarTrigger className="-ml-1" />
              <SearchBarButton />
            </div>
            <main id="contenuto" tabIndex={-1} className="mx-auto w-full outline-none max-w-6xl flex-1 px-4 pt-5 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:px-8 md:pt-2 md:pb-10">
              <PlacesEnabledProvider enabled={placesEnabled()}>{children}</PlacesEnabledProvider>
            </main>
            <BottomNav />
            <InstallPrompt />
            {news.length > 0 && <NewsDialog releases={news} latest={LATEST_NEWS} />}
          </SidebarInset>
        </SidebarProvider>
      </SearchProvider>
    </TooltipProvider>
  );
}
