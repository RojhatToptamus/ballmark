// Proposing a transfer fixing (POST /fixings). Anyone can propose; the guardian stores the official document with
// its SHA-256. A proposal changes nothing on-chain until an administrator reviews and approves it.
import type { ProposalInput, TransferClaimView } from "@ballmark/sdk/api-types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { parseAmount } from "../lib/amount";
import { api } from "../lib/api";
import { describeRefusal } from "../lib/failure";
import { changePercentE6, eurMillions, price } from "../lib/format";
import { useNetwork } from "../network/NetworkProvider";
import { useMarketState } from "../network/queries";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Num } from "../ui/Num";
import { Segmented } from "../ui/Segmented";
import s from "./ProposeTransfer.module.css";

/** The guardian refuses documents larger than this. */
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

type DocumentSource = "link" | "file";

function wholeEuros(text: string): { ok: true; value: bigint } | { ok: false; reason: string } {
  const parsed = parseAmount(text, 0);
  if (!parsed.ok) return parsed.reason.startsWith("Use at most") ? { ok: false, reason: "Enter the fee in whole euros." } : parsed;
  const euros = parsed.value / 1_000_000n;
  return euros > 0n ? { ok: true, value: euros } : { ok: false, reason: "The fee must be above zero." };
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(new Error("The file could not be read."));
    reader.readAsDataURL(file);
  });
}

export function ProposeTransferDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { config } = useNetwork();
  const mark = useMarketState().data?.markPrice;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const id = useId();
  const [fee, setFee] = useState("");
  const [source, setSource] = useState("");
  const [proposer, setProposer] = useState("");
  const [docSource, setDocSource] = useState<DocumentSource>("link");
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [tried, setTried] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const feeInput = useRef<HTMLInputElement>(null);

  const player = config.data?.market.player.name ?? "";
  const parsedFee = fee.trim() ? wholeEuros(fee) : null;
  const feeEur = parsedFee?.ok ? parsedFee.value : null;
  const fileProblem = file && file.size > MAX_DOCUMENT_BYTES ? "The document is larger than 10 MB." : file && file.size === 0 ? "The file is empty." : null;
  const problems = {
    fee: !fee.trim() ? "Enter the fee." : parsedFee && !parsedFee.ok ? parsedFee.reason : null,
    source: source.trim() ? null : "Name where the filing was published.",
    proposer: proposer.trim() ? null : "Enter your name or organization.",
    document: docSource === "link" ? (/^https?:\/\/\S+$/i.test(url.trim()) ? null : "Enter the http or https address of the official document.") : file ? fileProblem : "Choose the document file.",
  };
  const valid = Object.values(problems).every((p) => p === null);

  const propose = useMutation<TransferClaimView, unknown, ProposalInput>({
    mutationFn: (input) => api.propose(input),
    onSuccess: (claim) => {
      void queryClient.invalidateQueries({ queryKey: ["fixings"] });
      onOpenChange(false);
      navigate(`/transfers/${encodeURIComponent(claim.id)}`);
    },
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!valid || feeEur === null || !player) return;
    const base = { player, feeEur: feeEur.toString(), source: source.trim(), proposer: proposer.trim() };
    if (docSource === "link") return propose.mutate({ ...base, documentUrl: url.trim() });
    let documentBase64: string;
    try {
      documentBase64 = await readBase64(file!);
    } catch (err) {
      return setFileError(err instanceof Error ? err.message : String(err));
    }
    propose.mutate({ ...base, documentBase64, documentContentType: file!.type || "application/octet-stream" });
  };
  const show = (p: string | null) => (tried ? p : null);
  const field = (name: string) => `${id}-${name}`;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Propose a transfer"
      description="A proposal has no effect on the market until an administrator reviews and approves it. The guardian stores the official document with its SHA-256 so that anyone can check it."
      initialFocus={feeInput}
    >
      <form className={s.form} onSubmit={(e) => void submit(e)} noValidate>
        <div className={s.field}>
          <span className={s.label}>Player</span>
          <span className={s.value}>{player}</span>
        </div>

        <div className={s.field}>
          <label htmlFor={field("fee")} className={s.label}>
            Fixed transfer fee in euros
          </label>
          <input
            ref={feeInput}
            id={field("fee")}
            className={s.input}
            inputMode="numeric"
            autoComplete="off"
            placeholder="75,000,000"
            value={fee}
            onChange={(e) => setFee(e.target.value)}
            aria-invalid={!!show(problems.fee) || undefined}
            aria-describedby={field("fee-note")}
          />
          <p id={field("fee-note")} className={show(problems.fee) ? s.problem : s.note}>
            {show(problems.fee) ??
              (feeEur !== null ? (
                <>
                  Target mark <Num>{price(feeEur)}</Num> ({eurMillions(feeEur)})
                  {mark && (
                    <>
                      , <Num>{changePercentE6(((feeEur - BigInt(mark)) * 1_000_000n) / BigInt(mark))}</Num> from the current mark
                    </>
                  )}
                  .
                </>
              ) : (
                "The guaranteed fee from the filing, without VAT and without contingent bonuses."
              ))}
          </p>
        </div>

        <div className={s.field}>
          <label htmlFor={field("source")} className={s.label}>
            Where the filing was published
          </label>
          <input
            id={field("source")}
            className={s.input}
            placeholder="For example KAP, CMVM or Borsa Italiana"
            value={source}
            onChange={(e) => setSource(e.target.value)}
            aria-invalid={!!show(problems.source) || undefined}
          />
          {show(problems.source) && <p className={s.problem}>{problems.source}</p>}
        </div>

        <div className={s.field}>
          <label htmlFor={field("proposer")} className={s.label}>
            Your name or organization
          </label>
          <input
            id={field("proposer")}
            className={s.input}
            autoComplete="name"
            value={proposer}
            onChange={(e) => setProposer(e.target.value)}
            aria-invalid={!!show(problems.proposer) || undefined}
          />
          {show(problems.proposer) && <p className={s.problem}>{problems.proposer}</p>}
        </div>

        <fieldset className={s.field}>
          <legend className={s.label}>Official document</legend>
          <Segmented<DocumentSource>
            label="Official document"
            size="sm"
            value={docSource}
            onChange={setDocSource}
            options={[
              { value: "link", label: "Link" },
              { value: "file", label: "Upload a file" },
            ]}
          />
          {docSource === "link" ? (
            <input
              aria-label="Address of the official document"
              className={s.input}
              type="url"
              inputMode="url"
              placeholder="https://"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              aria-invalid={!!show(problems.document) || undefined}
            />
          ) : (
            <input
              aria-label="Official document file"
              className={s.file}
              type="file"
              accept="application/pdf,image/*,text/plain,text/html"
              onChange={(e) => {
                setFileError(null);
                setFile(e.target.files?.[0] ?? null);
              }}
            />
          )}
          <p className={show(problems.document) || fileError ? s.problem : s.note}>
            {show(problems.document) ??
              fileError ??
              (docSource === "link" ? "The guardian downloads the document now and keeps that copy." : "PDF, image or text, up to 10 MB.")}
          </p>
        </fieldset>

        {propose.isError && (
          <p className={s.problem} role="alert">
            The proposal was not saved. {describeRefusal(propose.error)}
          </p>
        )}
        <Button type="submit" variant="primary" size="lg" block loading={propose.isPending} disabled={!player}>
          Submit proposal
        </Button>
      </form>
    </Dialog>
  );
}
