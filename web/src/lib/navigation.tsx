/**
 * Links and navigation. A page of the React app (listed in shared/app-routes.ts) is opened
 * by React Router, without reloading; anything else the server serves (a download, a
 * hosted video) needs a real page load. These helpers pick the right one.
 */
import type { ComponentProps } from 'react';
import { Link, useNavigate } from 'react-router';
import { isAppRoute } from '../../../shared/app-routes.ts';

/** A link to a page or file of the site. */
export function SiteLink({ to, ...props }: Omit<ComponentProps<'a'>, 'href'> & { to: string }) {
  return isAppRoute(to) ? <Link to={to} {...props} /> : <a href={to} {...props} />;
}

/** Returns a function that opens a page or file of the site. */
export function useOpenPage(): (path: string) => void {
  const navigate = useNavigate();
  return (path) => {
    if (isAppRoute(path)) void navigate(path);
    else window.location.assign(path);
  };
}
