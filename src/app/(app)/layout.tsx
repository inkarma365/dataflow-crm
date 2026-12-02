import { cookies } from "next/headers";
import { InstallPrompt } from "@/components/pwa/install-prompt";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { BottomNav } from "@/components/shell/bottom-nav";
import { MobileTopBar } from "@/components/shell/mobile-top-bar";
import { SearchBarButton, SearchProvider } from "@/components/shell/search-command";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { requireUser } from "@/lib/session";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();
  const shellUser = { name: user.name, role: user.role };
  const defaultOpen = (await cookies()).get("sidebar_state")?.value !== "false";
  return (
    <TooltipProvider>
      <SearchProvider>
        <SidebarProvider defaultOpen={defaultOpen}>
          <AppSidebar user={shellUser} />
          <SidebarInset>
            <MobileTopBar user={shellUser} />
            <div className="hidden h-14 items-center gap-3 px-4 md:flex">
              <SidebarTrigger className="-ml-1" />
              <SearchBarButton />
            </div>
            <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-5 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:px-8 md:pt-2 md:pb-10">
              {children}
            </main>
            <BottomNav />
            <InstallPrompt />
          </SidebarInset>
        </SidebarProvider>
      </SearchProvider>
    </TooltipProvider>
  );
}
