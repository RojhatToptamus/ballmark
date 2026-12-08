// Proposing a transfer fixing (POST /fixings). Anyone can propose; the guardian stores the official document with
// its SHA-256. A proposal changes nothing on-chain: the operator can submit it to UMA, where it can be disputed.
import type { ProposalInput, TransferClaimView } from "@ballmark/sdk/api-types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { parseAmount } from "../lib/amount";
import { api } from "../lib/api";
import { describeRefusal } from "../lib/failure";
import { changePercentE6 } from "../lib/format";
import { claimPath } from "../lib/transfer";
import { useNetwork } from "../network/NetworkProvider";
import { useMarketState } from "../network/queries";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Price, Num } from "../ui/Num";
import { TextField } from "../ui/TextField";
import s from "./ProposeTransfer.module.css";

/** The guardian refuses documents larger than this. */
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

function wholeDollars(text: string): { ok: true; value: bigint } | { ok: false; reason: string } {
  const parsed = parseAmount(text, 0);
  if (!parsed.ok) return parsed.reason.startsWith("Use at most") ? { ok: false, reason: "Enter the fee in whole US dollars." } : parsed;
  const dollars = parsed.value / 1_000_000n;
  return dollars > 0n ? { ok: true, value: dollars } : { ok: false, reason: "The fee must be above zero." };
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
  const rules = config.data?.transfers;
  const mark = useMarketState().data?.markPrice;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const id = useId();
  const [fee, setFee] = useState("");
  const [source, setSource] = useState("");
  const [proposer, setProposer] = useState("");
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [tried, setTried] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const feeInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);

  // The fee shows grouped digits while the state keeps digits only. After each change the caret goes back behind the
  // same number of digits, so typing in the middle of the number does not throw it to the end.
  const onFeeChange = (el: HTMLInputElement) => {
    const before = el.value.slice(0, el.selectionStart ?? el.value.length).replace(/\D/g, "").length;
    caret.current = before;
    setFee(el.value.replace(/\D/g, "").replace(/^0+(?=\d)/, ""));
  };
  useLayoutEffect(() => {
    const el = feeInput.current;
    if (caret.current === null || !el || document.activeElement !== el) return;
    let digits = 0, at = 0;
    while (at < el.value.length && digits < caret.current) if (/\d/.test(el.value[at++]!)) digits++;
    el.setSelectionRange(at, at);
    caret.current = null;
  }, [fee]);
  const clearFile = () => {
    setFile(null);
    setFileError(null);
    if (fileInput.current) fileInput.current.value = "";
  };

  // The market the form proposes for: the one whose player it names. The proposal and its page belong to it.
  const target = config.data?.market;
  const parsedFee = fee.trim() ? wholeDollars(fee) : null;
  const feeUsd = parsedFee?.ok ? parsedFee.value : null;
  const fileProblem = file && file.size > MAX_DOCUMENT_BYTES ? "The document is larger than 10 MB." : file && file.size === 0 ? "The file is empty." : null;
  const problems = {
    fee: !fee.trim() ? "Enter the fee." : parsedFee && !parsedFee.ok ? parsedFee.reason : null,
    source: source.trim() ? null : "Name the exchange or regulator.",
    proposer: proposer.trim() ? null : "Enter a name, an organization or a handle.",
    document: file ? fileProblem : /^https?:\/\/\S+$/i.test(url.trim()) ? null : "Enter a link that starts with http or https, or upload a file.",
  };
  const valid = Object.values(problems).every((p) => p === null);

  const propose = useMutation<TransferClaimView, unknown, { market: string; input: ProposalInput }>({
    mutationFn: ({ market, input }) => api.propose(market, input),
    onSuccess: (claim, { market }) => {
      void queryClient.invalidateQueries({ queryKey: ["fixings"] });
      onOpenChange(false);
      navigate(claimPath(market, claim.id));
    },
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!valid || feeUsd === null || !target) return;
    const market = target.slug;
    const base = { player: target.player.name, feeUsd: feeUsd.toString(), source: source.trim(), proposer: proposer.trim() };
    if (!file) return propose.mutate({ market, input: { ...base, documentUrl: url.trim() } });
    let documentBase64: string;
    try {
      documentBase64 = await readBase64(file!);
    } catch (err) {
      return setFileError(err instanceof Error ? err.message : String(err));
    }
    propose.mutate({ market, input: { ...base, documentBase64, documentContentType: file!.type || "application/octet-stream" } });
  };
  const show = (p: string | null) => (tried ? p : null);
  const field = (name: string) => `${id}-${name}`;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Propose a transfer"
      description={`A proposal changes nothing by itself. The operator can submit it to UMA, where anyone can dispute it.${
        rules?.autoSubmit
          ? ` On this test market the guardian submits it to UMA at once: if nobody disputes it within the challenge period, the mark walks to the fee and every open position in the market gains or loses with it. The fee must be ${rules.minFeeBps / 10_000} to ${rules.maxFeeBps / 10_000} times the mark, and one fee is handled at a time.`
          : ""
      }`}
      initialFocus={feeInput}
    >
      <form className={s.form} onSubmit={(e) => void submit(e)} noValidate>
        <div className={s.player}>
          <span className={s.playerLabel}>Player</span>
          <span className={s.playerName}>{target?.player.name}</span>
        </div>

        <TextField
          id={field("fee")}
          inputRef={feeInput}
          label="Transfer fee"
          prefix="$"
          inputMode="numeric"
          autoComplete="off"
          placeholder="75,000,000"
          value={groupDigits(fee)}
          onChange={(e) => onFeeChange(e.currentTarget)}
          className={s.number}
          error={show(problems.fee)}
          help={
            feeUsd !== null ? (
              <>
                <Price value={feeUsd} />
                {mark && (
                  <>
                    , <Num>{changePercentE6(((feeUsd - BigInt(mark)) * 1_000_000n) / BigInt(mark))}</Num> from the current mark
                  </>
                )}
              </>
            ) : (
              "The fixed fee in the official filing, without VAT or bonuses, in US dollars. A fee in another currency converts at the ECB reference rates of the disclosure date (or the latest earlier date with rates), rounded down to a whole dollar."
            )
          }
        />

        <TextField
          id={field("source")}
          label="Published by"
          placeholder="For example KAP, CMVM or Borsa Italiana"
          value={source}
          onChange={(e) => setSource(e.target.value)}
          error={show(problems.source)}
          help="The exchange or regulator where the club filed the transfer."
        />

        <TextField
          id={field("document")}
          label="Official document"
          type="url"
          inputMode="url"
          placeholder="https://"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          error={show(problems.document) ?? fileError}
          help="A link to the filing, or a PDF, image or text file of up to 10 MB. The guardian stores a copy with its SHA-256."
          display={file ? <>{file.name} <span className={s.fileSize}>{fileSize(file.size)}</span></> : undefined}
          end={
            file ? (
              <Button size="sm" variant="ghost" className={s.endButton} onClick={clearFile}>
                Remove
              </Button>
            ) : (
              <Button size="sm" className={s.endButton} onClick={() => fileInput.current?.click()}>
                Upload a file
              </Button>
            )
          }
        />
        <input
          ref={fileInput}
          aria-label="Official document file"
          className="visually-hidden"
          tabIndex={-1}
          type="file"
          accept="application/pdf,image/*,text/plain,text/html"
          onChange={(e) => {
            setFileError(null);
            setFile(e.target.files?.[0] ?? null);
          }}
        />

        <TextField
          id={field("proposer")}
          label="Proposed by"
          autoComplete="name"
          value={proposer}
          onChange={(e) => setProposer(e.target.value)}
          error={show(problems.proposer)}
          help="Required. Shown publicly with the proposal: a name, an organization or a handle."
        />

        {propose.isError && (
          <p className={s.problem} role="alert">
            The proposal was not saved. {describeRefusal(propose.error)}
          </p>
        )}
        <Button type="submit" variant="primary" size="lg" block loading={propose.isPending} disabled={!target}>
          Submit proposal
        </Button>
      </form>
    </Dialog>
  );
}

/** "75000000" as "75,000,000". */
const groupDigits = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

const fileSize = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
