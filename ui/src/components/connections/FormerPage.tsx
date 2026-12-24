import { Navigate, useLocation } from "react-router-dom";
import { formerPath } from "./paths";

export function FormerPage() {
  const { pathname, search } = useLocation();
  return <Navigate to={formerPath(pathname, search)} replace />;
}
