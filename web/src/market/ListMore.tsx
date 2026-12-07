// "Show older" under a newest-first list that the API serves page by page.
import { TextButton } from "../ui/TextButton";
import t from "./table.module.css";

export interface PagedQuery { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => unknown }

export function ListMore({ query }: { query: PagedQuery }) {
  if (!query.hasNextPage) return null;
  return (
    <div className={t.more}>
      <TextButton onClick={() => void query.fetchNextPage()} disabled={query.isFetchingNextPage} aria-busy={query.isFetchingNextPage || undefined}>
        {query.isFetchingNextPage ? "Loading older entries" : "Show older"}
      </TextButton>
    </div>
  );
}
