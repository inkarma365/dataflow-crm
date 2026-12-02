import { cookies } from "next/headers";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { BottomNav } from "@/components/shell/bottom-nav";
import { MobileTopBar } from "@/components/shell/mobile-top-bar";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { requireUser } from "@/lib/session";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();
  const shellUser = { name: user.name, role: user.role };
  const defaultOpen = (await cookies()).get("sidebar_state")?.value !== "false";
  return (
    <TooltipProvider>
      <SidebarProvider defaultOpen={defaultOpen}>
        <AppSidebar user={shellUser} />
        <SidebarInset>
          <MobileTopBar user={shellUser} />
          <div className="hidden h-12 items-center px-4 md:flex">
            <SidebarTrigger className="-ml-1" />
          </div>
          <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-5 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:px-8 md:pt-2 md:pb-10">
            {children}
          </main>
          <BottomNav />
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}
