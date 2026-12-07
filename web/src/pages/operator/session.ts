// The operator's session and what follows a decision. The guardian keeps the session in an HttpOnly cookie that this
// app never reads; GET /auth/session says whether one is open. The guardian checks the session on every decision; the
// pages only hide actions, which is not a security control.
import type { AuthSession } from "@ballmark/sdk/api-types";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiFailure } from "../../lib/api";

export const SESSION_KEY = ["auth-session"];

export function useSession() {
  return useQuery<AuthSession, ApiFailure>({ queryKey: SESSION_KEY, queryFn: ({ signal }) => api.session(signal), retry: false, refetchOnWindowFocus: true });
}

/** After a decision or the opening, the markets and the claims are read again. A 401 means the session ended:
 *  the session is read again, and the page goes back to the sign-in form. */
export function useAfterDecision() {
  const queryClient = useQueryClient();
  return {
    done: () => {
      for (const key of ["fixings", "state", "events", "auction", "markets"]) void queryClient.invalidateQueries({ queryKey: [key] });
    },
    failed: (e: unknown) => {
      if (e instanceof ApiFailure && e.status === 401) void queryClient.invalidateQueries({ queryKey: SESSION_KEY });
    },
  };
}
