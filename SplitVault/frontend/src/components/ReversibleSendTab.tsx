"use client";

import { ArrowDownLeft, ArrowUpRight, Check, Send, ShieldCheck, Timer, Undo2 } from "lucide-react";
import { getAddress, isAddress } from "viem";
import { useMemo, useState, type FormEvent } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState, InlineError, Skeleton } from "@/components/ui/EmptyState";
import { AmountField, QuickFill, TextField } from "@/components/ui/Fields";
import { Segmented, type SegmentedOption } from "@/components/ui/Segmented";
import { ListHeading, TabHeader } from "@/components/ui/TabHeader";
import { useAutoList } from "@/hooks/useAutoList";
import { useNow } from "@/hooks/useNow";
import { useReceipts } from "@/hooks/useReceipts";
import { useSplitVault } from "@/hooks/useSplitVault";
import { useTxRunner } from "@/hooks/useTxRunner";
import { cn } from "@/lib/cn";
import { formatUSDC, nowSeconds, sameAddress, tryParseUSDC } from "@/lib/contracts";
import { DEMO_FRIEND, knownName, labelFor } from "@/lib/directory";
import { formatClock, formatSpan } from "@/lib/format";
import { makeReceipt, transferReceipt } from "@/lib/receipts";
import type { TransferView } from "@/lib/types";

const WINDOWS: ReadonlyArray<SegmentedOption<number>> = [
  { value: 120, label: "2 mins", detail: "Quick Demo" },
  { value: 600, label: "10 mins", detail: "Standard" },
  { value: 3600, label: "1 hour" },
];

const NOTE_MAX = 140;
const ZERO_ADDRESS = /^0x0{40}$/i;

/* -------------------------------------------------------------------------- */
/*                                    Tab                                     */
/* -------------------------------------------------------------------------- */

export function ReversibleSendTab() {
  const { fetchTransfers } = useSplitVault();
  const transfers = useAutoList(fetchTransfers);
  const now = useNow();

  const { outgoing, incoming } = useMemo(() => {
    const items = transfers.items ?? [];
    // Waiting transfers first (closest to unlocking at the top), then history newest first.
    const order = (a: TransferView, b: TransferView) => {
      const aWaiting = a.status === "pending";
      const bWaiting = b.status === "pending";
      if (aWaiting !== bWaiting) return aWaiting ? -1 : 1;
      return aWaiting ? a.unlockTime - b.unlockTime : b.createdAt - a.createdAt;
    };
    return {
      outgoing: items.filter((t) => t.role === "sender").sort(order),
      incoming: items.filter((t) => t.role === "recipient").sort(order),
    };
  }, [transfers.items]);

  return (
    <section aria-label="Mistake-proof send">
      <TabHeader
        title="Mistake-proof send"
        description="Every payment waits in a short undo window before it reaches the other person. Sent it to the wrong address? Take it back."
      />

      <div className="grid items-start gap-8 lg:grid-cols-[26rem_minmax(0,1fr)] xl:grid-cols-[28rem_minmax(0,1fr)]">
        <SendForm />

        <div className="flex flex-col gap-8">
          {transfers.error ? <InlineError message={transfers.items !== null ? `Showing last loaded transfers. ${transfers.error}` : transfers.error} onRetry={transfers.reload} /> : null}

          {transfers.loading ? (
            <div aria-busy="true" aria-label="Loading transfers" className="flex flex-col gap-3">
              <Skeleton className="h-36" />
              <Skeleton className="h-36" />
            </div>
          ) : transfers.items === null || (transfers.error && transfers.items.length === 0) ? null : outgoing.length === 0 && incoming.length === 0 ? (
            <EmptyState icon={<Send aria-hidden className="size-6" />} title="No transfers yet">
              Send some demo dollars to a friend. You&apos;ll see the undo countdown here, and anything sent to you shows up too.
            </EmptyState>
          ) : (
            <>
              <TransferList heading="Outgoing" items={outgoing} now={now} empty="Nothing sent yet." />
              <TransferList heading="Incoming" items={incoming} now={now} empty="Nothing coming in right now." />
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function TransferList({ heading, items, now, empty }: { heading: string; items: TransferView[]; now: number; empty: string }) {
  return (
    <div>
      <ListHeading count={items.length}>{heading}</ListHeading>
      {items.length === 0 ? (
        <p className="rounded-card border border-dashed border-line-strong px-5 py-6 text-[15px] text-ink-mute">{empty}</p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
          {items.map((transfer) => (
            <TransferRow key={transfer.id.toString()} transfer={transfer} now={now} />
          ))}
        </ul>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                                  Send form                                 */
/* -------------------------------------------------------------------------- */

function SendForm() {
  const { usdcBalance, balanceStatus, userAddress, initiateReversibleTransfer } = useSplitVault();
  const { run, pendingKey, locked } = useTxRunner();
  const now = useNow();

  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [undoWindow, setUndoWindow] = useState(600);
  const [attempted, setAttempted] = useState(false);

  const trimmed = recipient.trim();
  const recipientValid = isAddress(trimmed, { strict: false }) && !ZERO_ADDRESS.test(trimmed);
  const parsed = tryParseUSDC(amount);
  const amountOk = parsed !== null && parsed > 0n;

  const errors = {
    recipient: !recipientValid
      ? "Enter the recipient's wallet address, or pick the demo friend."
      : sameAddress(trimmed, userAddress)
        ? "That's your own address. Choose someone else."
        : null,
    amount: !amountOk
      ? "Enter an amount to send."
      : balanceStatus !== "ready"
        ? "Refresh your wallet balance before sending."
        : parsed > usdcBalance
          ? `You have ${formatUSDC(usdcBalance)}. Add demo funds from the top bar or send less.`
          : null,
  };
  const valid = !errors.recipient && !errors.amount;
  const friendName = recipientValid ? knownName(trimmed) : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setAttempted(true);
    if (!valid || parsed === null) return;

    const to = getAddress(trimmed);
    const who = labelFor(to, userAddress);
    const cleanNote = note.trim();
    const span = formatSpan(undoWindow);

    const result = await run(
      () => initiateReversibleTransfer({ recipient: to, amount: parsed, undoWindowSeconds: undoWindow, note: cleanNote }),
      {
        key: "send",
        loading: `Sending ${formatUSDC(parsed)} to ${who}`,
        success: `${formatUSDC(parsed)} is on its way to ${who}`,
        successDetail: `It's held safely for ${span}. Undo it any time before then.`,
        failure: "Couldn't send the payment",
        receipt: (res) =>
          makeReceipt({
            kind: "transfer",
            refId: res.data.transferId,
            event: "sent",
            title: `Payment to ${who}`,
            summary: `${formatUSDC(parsed)} is held in escrow for ${span}. ${who} can receive it after finalization if it is not cancelled first.`,
            amount: parsed,
            direction: "out",
            statusLabel: "In undo window",
            tone: "pending",
            at: now || nowSeconds(),
            atLabel: "Sent",
            result: res,
            details: [
              { label: "To", value: who },
              ...(cleanNote ? [{ label: "Note", value: cleanNote }] : []),
              { label: "Undo window", value: span },
              { label: "Reference", value: `Transfer #${res.data.transferId}` },
            ],
          }),
      },
    );

    if (result) {
      setAmount("");
      setNote("");
      setAttempted(false);
    }
  };

  const shown = (message: string | null) => (attempted ? message : null);

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5 rounded-card border border-line-strong bg-surface p-5 sm:p-6 lg:sticky lg:top-28">
      <h2 className="text-xl font-semibold">Send money</h2>

      <TextField
        label="Recipient address"
        placeholder="0x…"
        value={recipient}
        onChange={(event) => setRecipient(event.target.value)}
        action={<QuickFill onClick={() => setRecipient(DEMO_FRIEND)}>Demo Friend</QuickFill>}
        hint={friendName ? `Sending to ${friendName}.` : "Double-check it. You can still undo until the timer ends."}
        error={shown(errors.recipient)}
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="off"
      />

      <AmountField
        label="Amount"
        value={amount}
        onValueChange={setAmount}
        action={
          balanceStatus === "ready" && usdcBalance > 0n ? (
            <QuickFill onClick={() => setAmount(plainAmount(usdcBalance))}>Max</QuickFill>
          ) : undefined
        }
        hint={balanceStatus === "ready"
          ? `Your balance is ${formatUSDC(usdcBalance)}.`
          : "Refresh your wallet balance from the top bar before sending."}
        error={shown(errors.amount)}
      />

      <TextField
        label="Note (optional)"
        placeholder="Lunch, thanks!"
        value={note}
        maxLength={NOTE_MAX}
        onChange={(event) => setNote(event.target.value)}
        action={<span className="text-xs text-ink-mute tabular-nums">{note.length}/{NOTE_MAX}</span>}
      />

      <Segmented label="Undo safety window" value={undoWindow} onChange={setUndoWindow} options={WINDOWS} />

      <p className="flex items-start gap-2.5 rounded-control bg-marigold-tint px-4 py-3 text-sm leading-relaxed text-marigold-ink">
        <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>
          The money waits in escrow for {formatSpan(undoWindow)}. Undo any time before then and it comes straight back.
        </span>
      </p>

      <Button type="submit" size="lg" fullWidth loading={pendingKey === "send"} disabled={balanceStatus !== "ready" || (locked && pendingKey !== "send")} icon={<Send aria-hidden className="size-4" />}>
        {amountOk ? `Send ${formatUSDC(parsed)}` : "Send money"}
      </Button>
    </form>
  );
}

/** `12_340_000n` -> `"12.34"`: an amount as plain digits, for filling the amount field. */
function plainAmount(value: bigint): string {
  return formatUSDC(value, { precise: true }).replace("$", "").replace(/,/g, "");
}

/* -------------------------------------------------------------------------- */
/*                                  Feed row                                  */
/* -------------------------------------------------------------------------- */

function TransferRow({ transfer, now }: { transfer: TransferView; now: number }) {
  const { userAddress, mode, cancelReversibleTransfer, confirmTransferImmediate, finalizeReversibleTransfer } = useSplitVault();
  const { run, pendingKey, locked } = useTxRunner();
  const { find, open } = useReceipts();

  const sender = transfer.role === "sender";
  const other = labelFor(sender ? transfer.recipient : transfer.sender, userAddress);
  const amount = formatUSDC(transfer.amount);
  const at = now || nowSeconds();

  const pending = transfer.status === "pending";
  const left = pending ? Math.max(0, transfer.unlockTime - at) : 0;
  const inWindow = pending && left > 0;
  const windowLength = Math.max(1, transfer.unlockTime - transfer.createdAt);
  const elapsed = Math.min(100, Math.max(0, (1 - left / windowLength) * 100));
  const closing = inWindow && left <= 60;

  const showReceipt = () => {
    const stored = find("transfer", transfer.id.toString(), ["released", "undone"]);
    open(transferReceipt(transfer, { me: userAddress, simulated: mode === "demo", stored }));
  };

  const undo = () =>
    run(() => cancelReversibleTransfer(transfer.id), {
      key: `undo-${transfer.id}`,
      loading: "Undoing your payment",
      success: "Payment undone",
      successDetail: `${amount} is back in your balance and ${other} received nothing.`,
      failure: "Couldn't undo the payment",
      receipt: (result) =>
        makeReceipt({
          kind: "transfer",
          refId: transfer.id,
          event: "undone",
          title: `Payment to ${other}`,
          summary: `You undid this payment before the window closed. ${amount} went back to your balance and ${other} received nothing.`,
          amount: transfer.amount,
          direction: "in",
          statusLabel: "Undone",
          tone: "neutral",
          at,
          atLabel: "Undone",
          result,
          details: [
            { label: "Would have gone to", value: other },
            { label: "Reference", value: `Transfer #${transfer.id}` },
          ],
        }),
    });

  const confirmNow = () =>
    run(() => confirmTransferImmediate(transfer.id), {
      key: `confirm-${transfer.id}`,
      loading: `Sending ${amount} to ${other} now`,
      success: `${amount} sent to ${other}`,
      successDetail: "You skipped the rest of the undo window, so this one is final.",
      failure: "Couldn't confirm the payment",
      receipt: (result) =>
        makeReceipt({
          kind: "transfer",
          refId: transfer.id,
          event: "released",
          title: `Payment to ${other}`,
          summary: `You confirmed this payment early, so ${amount} was released to ${other} right away.`,
          amount: transfer.amount,
          direction: "out",
          statusLabel: "Completed",
          tone: "success",
          at,
          atLabel: "Released",
          result,
          details: [
            { label: "To", value: other },
            { label: "Reference", value: `Transfer #${transfer.id}` },
          ],
        }),
    });

  const finalize = () =>
    run(() => finalizeReversibleTransfer(transfer.id), {
      key: `finalize-${transfer.id}`,
      loading: sender ? `Releasing ${amount} to ${other}` : `Claiming ${amount} from ${other}`,
      success: sender ? `${amount} released to ${other}` : `${amount} is yours`,
      successDetail: sender ? "The undo window had closed, so this payment is final." : "It's now in your balance.",
      failure: sender ? "Couldn't release the payment" : "Couldn't claim the payment",
      receipt: (result) =>
        makeReceipt({
          kind: "transfer",
          refId: transfer.id,
          event: "released",
          title: sender ? `Payment to ${other}` : `Payment from ${other}`,
          summary: sender
            ? `The undo window closed, so ${amount} was released to ${other}.`
            : `The undo window closed and you claimed ${amount} from ${other}.`,
          amount: transfer.amount,
          direction: sender ? "out" : "in",
          statusLabel: "Completed",
          tone: "success",
          at,
          atLabel: sender ? "Released" : "Claimed",
          result,
          details: [
            { label: sender ? "To" : "From", value: other },
            { label: "Reference", value: `Transfer #${transfer.id}` },
          ],
        }),
    });

  const busyHere = (key: string) => pendingKey === `${key}-${transfer.id}`;
  const title = sender ? `To ${other}` : `From ${other}`;

  return (
    <li className="relative p-4 sm:p-5">
      <div className="flex items-start gap-3.5">
        <span
          className={cn(
            "grid size-11 shrink-0 place-items-center rounded-full",
            sender ? "bg-sunken text-ink-soft" : "bg-patina-tint text-patina-strong",
          )}
        >
          {sender ? <ArrowUpRight aria-hidden className="size-5" /> : <ArrowDownLeft aria-hidden className="size-5" />}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <p className="min-w-0 truncate text-[17px] leading-tight font-semibold">
              {pending ? (
                title
              ) : (
                <button
                  type="button"
                  onClick={showReceipt}
                  className="max-w-full truncate text-left after:absolute after:inset-0 after:content-[''] hover:underline hover:underline-offset-4"
                >
                  {title}
                  <span className="sr-only">. View receipt</span>
                </button>
              )}
            </p>
            <p className={cn("shrink-0 text-[17px] leading-tight font-semibold tabular-nums", !sender && "text-patina-strong", transfer.status === "cancelled" && "text-ink-mute line-through")}>
              {sender ? "−" : "+"}
              {amount}
            </p>
          </div>

          <div className="mt-1 flex items-center justify-between gap-3">
            <p className="min-w-0 truncate text-sm text-ink-mute">{transfer.note || "No note"}</p>
            {inWindow ? (
              <Badge tone="pending" icon={<Timer aria-hidden className="size-3.5" />}>Undo window open</Badge>
            ) : pending ? (
              <Badge tone="success">Ready to finalize</Badge>
            ) : transfer.status === "finalized" ? (
              <Badge tone="success" icon={<Check aria-hidden className="size-3.5" />}>Completed</Badge>
            ) : (
              <Badge tone="neutral">Undone</Badge>
            )}
          </div>
        </div>
      </div>

      {inWindow ? (
        <div className="mt-4 rounded-control bg-canvas p-4">
          <p className={cn("flex flex-wrap items-baseline gap-x-2.5 tabular-nums", closing ? "text-signal-strong" : "text-ink")}>
            <span className="font-display text-[2rem] leading-none font-semibold">{formatClock(left)}</span>
            <span className="text-[15px] font-semibold">{sender ? "left to undo" : "until it reaches you"}</span>
          </p>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
            <div className={cn("h-full rounded-full transition-[width] duration-1000 ease-linear", closing ? "bg-signal" : "bg-marigold")} style={{ width: `${elapsed}%` }} />
          </div>
          {sender ? (
            <div className="relative z-10 mt-4 flex flex-wrap gap-2.5">
              <Button
                variant="dark"
                onClick={undo}
                loading={busyHere("undo")}
                disabled={locked && !busyHere("undo")}
                icon={<Undo2 aria-hidden className="size-4" />}
                className="flex-1 sm:flex-none"
              >
                Undo &amp; Reclaim Funds
              </Button>
              <Button
                variant="outline"
                onClick={confirmNow}
                loading={busyHere("confirm")}
                disabled={locked && !busyHere("confirm")}
                icon={<Check aria-hidden className="size-4" />}
                className="flex-1 sm:flex-none"
              >
                Confirm Now
              </Button>
            </div>
          ) : (
            <p className="mt-3 text-sm text-ink-soft">{other} can still undo this until the timer ends.</p>
          )}
        </div>
      ) : pending ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-control bg-patina-tint p-4">
          <p className="text-[15px] leading-snug font-medium text-patina-strong">
            {sender ? `The undo window has closed. Release the money to ${other}.` : "The undo window has closed. Your money is ready."}
          </p>
          <Button
            onClick={finalize}
            loading={busyHere("finalize")}
            disabled={locked && !busyHere("finalize")}
            icon={<Check aria-hidden className="size-4" />}
            className="relative z-10 w-full sm:w-auto"
          >
            {sender ? "Finalize payment" : "Finalize & Claim"}
          </Button>
        </div>
      ) : null}
    </li>
  );
}
