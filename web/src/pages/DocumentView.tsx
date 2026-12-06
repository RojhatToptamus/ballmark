// The stored official document of a transfer claim. PDFs and images are shown inline, and so is plain text up to
// 64 KB, as text in a <pre>, never as markup. Every other type is offered as a download. The API serves the file
// with content-disposition and a sandbox CSP.
import type { TransferClaimView } from "@ballmark/sdk/api-types";
import { useQuery } from "@tanstack/react-query";
import { useNetwork } from "../network/NetworkProvider";
import { documentUrl } from "../lib/api";
import s from "./DocumentView.module.css";

export type DocumentKind = "pdf" | "image" | "text" | "other";

/** Plain text above this size is offered as a download instead. */
const INLINE_TEXT_BYTES = 64 * 1024;

export function documentKind(contentType: string, bytes = 0): DocumentKind {
  const type = contentType.split(";")[0].trim().toLowerCase();
  if (type === "application/pdf") return "pdf";
  if (type === "text/plain" && bytes <= INLINE_TEXT_BYTES) return "text";
  return type.startsWith("image/") ? "image" : "other";
}

function TextDocument({ url, label }: { url: string; label: string }) {
  const text = useQuery({ queryKey: ["document", url], queryFn: async ({ signal }) => (await fetch(url, { signal })).text(), staleTime: Infinity });
  if (!text.data) return <p className={s.meta}>{text.isError ? "The document could not be read." : "Reading the document."}</p>;
  return (
    <pre className={s.text} aria-label={label} tabIndex={0}>
      {text.data}
    </pre>
  );
}

const size = (n: number) => (n < 1024 ? `${n} bytes` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export function DocumentView({ claim }: { claim: TransferClaimView }) {
  const url = documentUrl(useNetwork().market, claim.id);
  const kind = documentKind(claim.document.contentType, claim.document.bytes);
  const label = `Official document of the ${claim.player} transfer`;
  return (
    <div className={s.view}>
      {kind === "pdf" && <iframe className={s.frame} src={url} title={label} />}
      {kind === "image" && <img className={s.image} src={url} alt={label} />}
      {kind === "text" && <TextDocument url={url} label={label} />}
      <p className={s.meta}>
        {kind === "other" ? (
          <a href={url} download rel="noopener noreferrer">
            Download the stored document
          </a>
        ) : (
          <a href={url} target="_blank" rel="noopener noreferrer">
            Open the stored document
          </a>
        )}{" "}
        <span className={s.muted}>
          {claim.document.contentType}, {size(claim.document.bytes)}
        </span>
      </p>
    </div>
  );
}
