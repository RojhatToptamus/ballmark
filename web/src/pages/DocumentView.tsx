// The stored official document of a transfer claim. PDFs and images are shown inline; every other type is
// offered as a download. The API serves the file with content-disposition and a sandbox CSP.
import type { TransferClaimView } from "@ballmark/sdk/api-types";
import { documentUrl } from "../lib/api";
import s from "./DocumentView.module.css";

export type DocumentKind = "pdf" | "image" | "other";

export function documentKind(contentType: string): DocumentKind {
  const type = contentType.split(";")[0].trim().toLowerCase();
  if (type === "application/pdf") return "pdf";
  return type.startsWith("image/") ? "image" : "other";
}

const size = (n: number) => (n < 1024 ? `${n} bytes` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export function DocumentView({ claim }: { claim: TransferClaimView }) {
  const url = documentUrl(claim.id);
  const kind = documentKind(claim.document.contentType);
  const label = `Official document of the ${claim.player} transfer`;
  return (
    <div className={s.view}>
      {kind === "pdf" && <iframe className={s.frame} src={url} title={label} />}
      {kind === "image" && <img className={s.image} src={url} alt={label} />}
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
