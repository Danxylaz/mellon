/**
 * Client-side routes. The server only sends web/index.html for the paths listed in
 * shared/app-routes.ts; keep both lists in step while pages are migrated.
 *
 * React Router reads the URL and renders the matching page component. Navigating with
 * <Link> changes the page without reloading it.
 */
import { createBrowserRouter, RouterProvider } from 'react-router';
import { Toaster } from '@/components/ui/sonner.tsx';
import { TooltipProvider } from '@/components/ui/tooltip.tsx';
import { ExtensionPage } from './pages/extension-page.tsx';
import { HomePage } from './pages/home-page.tsx';
import { NotFoundPage } from './pages/not-found-page.tsx';
import { RoomPage } from './pages/room-page.tsx';

const router = createBrowserRouter([
  { path: '/', element: <HomePage /> },
  { path: '/r/:code', element: <RoomPage /> },
  { path: '/extension', element: <ExtensionPage /> },
  { path: '*', element: <NotFoundPage /> },
]);

export function App() {
  return (
    <TooltipProvider delayDuration={300}>
      <RouterProvider router={router} />
      <Toaster position="bottom-center" />
    </TooltipProvider>
  );
}
