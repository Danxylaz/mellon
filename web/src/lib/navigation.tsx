/**
 * Links and navigation during the migration. A page served by React (listed in
 * shared/app-routes.ts) is opened by React Router, without reloading; a legacy page needs
 * a real page load. These helpers pick the right one, so nothing changes in the pages
 * when a route moves to React.
 */
import type { ComponentProps } from 'react';
import { Link, useNavigate } from 'react-router';
import { isAppRoute } from '../../../shared/app-routes.ts';

/** A link to a page of the site, React or legacy. */
export function SiteLink({ to, ...props }: Omit<ComponentProps<'a'>, 'href'> & { to: string }) {
  return isAppRoute(to) ? <Link to={to} {...props} /> : <a href={to} {...props} />;
}

/** Returns a function that opens a page of the site, React or legacy. */
export function useOpenPage(): (path: string) => void {
  const navigate = useNavigate();
  return (path) => {
    if (isAppRoute(path)) void navigate(path);
    else window.location.assign(path);
  };
}
