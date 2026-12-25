"use client";

import { Power, Receipt as ReceiptIcon, Repeat, ShieldCheck, Zap } from "lucide-react";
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
import { DEMO_MERCHANT, DEMO_MERCHANT_ADDRESS, knownName, labelFor } from "@/lib/directory";
import { formatClock, formatCountdown, formatEvery, formatRelative } from "@/lib/format";
import { makeReceipt, mandateReceipt } from "@/lib/receipts";
import type { MandateView } from "@/lib/types";

const CYCLES: ReadonlyArray<SegmentedOption<number>> = [
  { value: 60, label: "1 min", detail: "Demo" },
  { value: 2_592_000, label: "30 days", detail: "Monthly" },
];

/** How many billing cycles of money the subscription is pre-approved for before it needs renewing. */
const CYCLES_COVERED = 12;
const NAME_MAX = 100;
const ZERO_ADDRESS = /^0x0{40}$/i;

/* -------------------------------------------------------------------------- */
/*                                    Tab                                     */
/* -------------------------------------------------------------------------- */

export function RecurringTab() {
  const { fetchMandates } = useSplitVault();
  const mandates = useAutoList(fetchMandates);

  const { paying, collecting } = useMemo(() => {
    const items = [...(mandates.items ?? [])].sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      return Number(b.id - a.id);
    });
    return {
      paying: items.filter((m) => m.role === "payer"),
      collecting: items.filter((m) => m.role === "payee"),
    };
  }, [mandates.items]);

  return (
    <section aria-label="Recurring and subscriptions">
      <TabHeader
        title="Recurring & subscriptions"
        description="Approve a spending cap instead of handing over a blank check. The payee can charge once per cycle, never more than the cap, and you can switch it off in one click."
      />

      <div className="grid items-start gap-8 lg:grid-cols-[26rem_minmax(0,1fr)] xl:grid-cols-[28rem_minmax(0,1fr)]">
        <CreateForm />

        <div className="flex flex-col gap-8">
          {mandates.error ? <InlineError message={mandates.items !== null ? `Showing last loaded subscriptions. ${mandates.error}` : mandates.error} onRetry={mandates.reload} /> : null}

          {mandates.loading ? (
            <div aria-busy="true" aria-label="Loading subscriptions" className="flex flex-col gap-4">
              <Skeleton className="h-52" />
              <Skeleton className="h-52" />
            </div>
          ) : mandates.items === null || (mandates.error && mandates.items.length === 0) ? null : paying.length === 0 && collecting.length === 0 ? (
            <EmptyState icon={<Repeat aria-hidden className="size-6" />} title="No subscriptions yet">
              Set up dues for a club, a gym or a streaming service. You choose the cap and the billing cycle, and you can revoke it whenever you like.
            </EmptyState>
          ) : (
            <>
              {paying.length > 0 ? (
                <div>
                  <ListHeading count={paying.length}>You pay</ListHeading>
                  <div className="flex flex-col gap-4">
                    {paying.map((m) => (
                      <MandateCard key={m.id.toString()} mandate={m} />
                    ))}
                  </div>
                </div>
              ) : null}
              {collecting.length > 0 ? (
                <div>
                  <ListHeading count={collecting.length}>Pays you</ListHeading>
                  <div className="flex flex-col gap-4">
                    {collecting.map((m) => (
                      <MandateCard key={m.id.toString()} mandate={m} />
                    ))}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*                                Create form                                 */
/* -------------------------------------------------------------------------- */

function CreateForm() {
  const { userAddress, createRecurringMandate } = useSplitVault();
  const { run, pendingKey, locked } = useTxRunner();
  const now = useNow();

  const [label, setLabel] = useState("");
  const [payee, setPayee] = useState("");
  const [cap, setCap] = useState("15.00");
  const [cycle, setCycle] = useState(60);
  const [attempted, setAttempted] = useState(false);

  const trimmed = payee.trim();
  const payeeValid = isAddress(trimmed, { strict: false }) && !ZERO_ADDRESS.test(trimmed);
  const capAmount = tryParseUSDC(cap);
  const capOk = capAmount !== null && capAmount > 0n;
  const labelBytes = new TextEncoder().encode(label.trim()).length;

  const errors = {
    label: labelBytes === 0 ? "Name the subscription, like Robotics Club Monthly Dues." : labelBytes > NAME_MAX ? "Keep the name under 100 characters." : null,
    payee: !payeeValid
      ? "Enter the payee's wallet address, or use the demo merchant."
      : sameAddress(trimmed, userAddress)
        ? "You can't pay yourself. Choose someone else."
        : null,
    cap: capOk ? null : "Enter the most they can charge per cycle.",
  };
  const valid = !errors.label && !errors.payee && !errors.cap;
  const payeeName = payeeValid ? knownName(trimmed) : null;
  const every = formatEvery(cycle);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setAttempted(true);
    if (!valid || capAmount === null) return;

    const name = label.trim();
    const to = getAddress(trimmed);
    const who = labelFor(to, userAddress);
    const ceiling = capAmount * BigInt(CYCLES_COVERED);

    const result = await run(
      () =>
        createRecurringMandate({
          payee: to,
          label: name,
          maxAmountPerPeriod: capAmount,
          periodSeconds: cycle,
          periodsToCover: CYCLES_COVERED,
        }),
      {
        key: "create",
        loading: "Setting up your subscription",
        success: `${name} is set up`,
        successDetail: `${who} can charge up to ${formatUSDC(capAmount)} ${every}. Revoke it any time.`,
        failure: "Couldn't create the subscription",
        receipt: (res) =>
          makeReceipt({
            kind: "subscription",
            refId: res.data.mandateId,
            event: "created",
            title: name,
            summary: `You allowed ${who} to charge up to ${formatUSDC(capAmount)} ${every}. You can revoke it with one click.`,
            amount: capAmount,
            statusLabel: "Active",
            tone: "success",
            at: now || nowSeconds(),
            atLabel: "Set up",
            result: res,
            details: [
              { label: "Payee", value: who },
              { label: "Spending cap", value: `${formatUSDC(capAmount)} ${every}` },
              { label: "Approved for", value: `${CYCLES_COVERED} cycles, ${formatUSDC(ceiling)} at most` },
              { label: "Reference", value: `Subscription #${res.data.mandateId}` },
            ],
          }),
      },
    );

    if (result) {
      setLabel("");
      setPayee("");
      setAttempted(false);
    }
  };

  const shown = (message: string | null) => (attempted ? message : null);

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5 rounded-card border border-line-strong bg-surface p-5 sm:p-6 lg:sticky lg:top-28">
      <h2 className="text-xl font-semibold">New subscription</h2>

      <TextField
        label="Subscription or club name"
        placeholder="Robotics Club Monthly Dues"
        value={label}
        maxLength={NAME_MAX}
        onChange={(event) => setLabel(event.target.value)}
        error={shown(errors.label)}
        autoComplete="off"
      />

      <TextField
        label="Payee address"
        placeholder="0x…"
        value={payee}
        onChange={(event) => setPayee(event.target.value)}
        action={<QuickFill onClick={() => setPayee(DEMO_MERCHANT)}>Use Demo Merchant</QuickFill>}
        hint={payeeName ? `Paying ${payeeName}.` : "The only wallet that can ever charge this subscription."}
        error={shown(errors.payee)}
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="off"
      />

      <AmountField label="Max cap per period" value={cap} onValueChange={setCap} placeholder="15.00" error={shown(errors.cap)} />

      <Segmented label="Billing cycle" value={cycle} onChange={setCycle} options={CYCLES} />

      <p className="flex items-start gap-2.5 rounded-control bg-canvas px-4 py-3 text-sm leading-relaxed text-ink-soft">
        <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-patina" />
        <span>
          {capOk
            ? `They can charge up to ${formatUSDC(capAmount)} ${every}, for at most ${CYCLES_COVERED} cycles (${formatUSDC(capAmount * BigInt(CYCLES_COVERED))} in total). `
            : `You set the most they can charge each cycle. `}
          Revoke it whenever you like.
        </span>
      </p>

      <Button type="submit" size="lg" fullWidth loading={pendingKey === "create"} disabled={locked && pendingKey !== "create"} icon={<Repeat aria-hidden className="size-4" />}>
        Create subscription
      </Button>
    </form>
  );
}

/* -------------------------------------------------------------------------- */
/*                                    Card                                    */
/* -------------------------------------------------------------------------- */

function MandateCard({ mandate }: { mandate: MandateView }) {
  const { userAddress, mode, simulateMerchantCharge, executeMandateCharge, revokeRecurringMandate } = useSplitVault();
  const { run, pendingKey, locked } = useTxRunner();
  const { find, open } = useReceipts();
  const now = useNow();

  const at = now || nowSeconds();
  const payer = mandate.role === "payer";
  const other = labelFor(payer ? mandate.payee : mandate.payer, userAddress);
  const cap = formatUSDC(mandate.maxAmountPerPeriod);
  const every = formatEvery(mandate.periodSeconds);
  const dueIn = mandate.nextChargeAt === 0 ? 0 : Math.max(0, mandate.nextChargeAt - at);
  const due = mandate.active && dueIn === 0;

  // Only the payee can pull money. A payer testing their own subscription needs the demo merchant to do it.
  const merchantReady = mode === "demo" || (DEMO_MERCHANT_ADDRESS !== undefined && sameAddress(mandate.payee, DEMO_MERCHANT_ADDRESS));
  const merchantMissing = mode === "live" && DEMO_MERCHANT_ADDRESS === undefined;

  const busyHere = (key: string) => pendingKey === `${key}-${mandate.id}`;

  const chargeReceipt = (result: Parameters<typeof makeReceipt>[0]["result"]) =>
    makeReceipt({
      kind: "subscription",
      refId: mandate.id,
      event: "charged",
      title: mandate.label || "Subscription",
      summary: payer
        ? `${other} charged ${cap} for ${mandate.label || "your subscription"}. That's the most it can take ${every}.`
        : `You charged ${cap} to ${other} for ${mandate.label || "this subscription"}.`,
      amount: mandate.maxAmountPerPeriod,
      direction: payer ? "out" : "in",
      statusLabel: "Paid",
      tone: "success",
      at,
      atLabel: "Charged",
      result,
      details: [
        { label: payer ? "Paid to" : "Paid by", value: other },
        { label: "Spending cap", value: `${cap} ${every}` },
        { label: "Reference", value: `Subscription #${mandate.id}` },
      ],
    });

  const charge = () =>
    run(
      () => (payer ? simulateMerchantCharge(mandate.id, mandate.maxAmountPerPeriod) : executeMandateCharge(mandate.id, mandate.maxAmountPerPeriod)),
      {
        key: `charge-${mandate.id}`,
        loading: payer ? `${other} is charging ${cap}` : `Charging ${other}`,
        success: payer ? `${cap} charged by ${other}` : `${cap} collected from ${other}`,
        successDetail: payer
          ? "An automatic charge, kept within the cap you set."
          : "It's now in your balance.",
        failure: "Couldn't make the charge",
        receipt: chargeReceipt,
      },
    );

  const revoke = () =>
    run(() => revokeRecurringMandate(mandate.id), {
      key: `revoke-${mandate.id}`,
      loading: `Revoking ${mandate.label || "subscription"}`,
      success: `${mandate.label || "Subscription"} revoked`,
      successDetail: `${other} can't charge you any more. Payments already made aren't affected.`,
      failure: "Couldn't revoke the subscription",
      receipt: (result) =>
        makeReceipt({
          kind: "subscription",
          refId: mandate.id,
          event: "revoked",
          title: mandate.label || "Subscription",
          summary: `You switched off this subscription. ${other} can no longer charge you.`,
          statusLabel: "Revoked",
          tone: "danger",
          at,
          atLabel: "Revoked",
          result,
          details: [
            { label: "Payee", value: other },
            { label: "Reference", value: `Subscription #${mandate.id}` },
          ],
        }),
    });

  const showReceipt = () => {
    const stored = find("subscription", mandate.id.toString(), ["charged"]);
    open(stored ?? mandateReceipt(mandate, { me: userAddress, simulated: mode === "demo", stored: null }));
  };

  return (
    <article
      className={cn(
        "rounded-card border border-l-[6px] bg-surface p-5 sm:p-6",
        mandate.active ? "border-line-strong border-l-patina" : "border-line border-l-line-strong",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className={cn("text-xl leading-snug font-semibold", !mandate.active && "text-ink-soft")}>{mandate.label || "Subscription"}</h3>
          <p className="mt-1 text-sm text-ink-mute">{payer ? `Paid to ${other}` : `Paid by ${other}`}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge tone="neutral">
            Cap {cap} {every}
          </Badge>
          <Badge tone={mandate.active ? "success" : "danger"}>{mandate.active ? "Active" : "Revoked"}</Badge>
        </div>
      </div>

      <dl className="mt-5 grid grid-cols-3 gap-3 text-sm">
        <Stat label="Total charged" value={formatUSDC(mandate.totalCharged)} />
        <Stat label="Last charged" value={mandate.lastChargedAt > 0 ? formatRelative(mandate.lastChargedAt, at) : "Never"} />
        <Stat
          label="Next charge"
          value={!mandate.active ? "Stopped" : due ? "Ready now" : dueIn < 3600 ? formatClock(dueIn) : formatCountdown(dueIn)}
          emphasis={due}
        />
      </dl>

      {mandate.active ? (
        <div className="mt-5 flex flex-wrap gap-2.5">
          {payer && merchantReady ? (
            <Button
              variant="outline"
              onClick={charge}
              loading={busyHere("charge")}
              disabled={(locked && !busyHere("charge")) || !due}
              icon={<Zap aria-hidden className="size-4" />}
              className="flex-1 sm:flex-none"
            >
              {due ? "Simulate Merchant Charge" : `Next charge in ${formatCountdown(dueIn)}`}
            </Button>
          ) : null}
          {!payer ? (
            <Button
              onClick={charge}
              loading={busyHere("charge")}
              disabled={(locked && !busyHere("charge")) || !due}
              icon={<Zap aria-hidden className="size-4" />}
              className="flex-1 sm:flex-none"
            >
              {due ? "Charge now" : `Next charge in ${formatCountdown(dueIn)}`}
            </Button>
          ) : null}
          {mandate.canRevoke ? (
            <Button
              variant="danger"
              onClick={revoke}
              loading={busyHere("revoke")}
              disabled={locked && !busyHere("revoke")}
              icon={<Power aria-hidden className="size-4" />}
              className="flex-1 sm:flex-none"
            >
              Kill Switch (Revoke)
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="mt-5 rounded-control bg-signal-tint px-4 py-3 text-sm leading-snug font-medium text-signal-strong">
          {payer ? `Revoked. ${other} can't make any more charges.` : `${other} revoked this subscription. You can't make any more charges.`}
        </p>
      )}

      {payer && mandate.active && !merchantReady ? (
        <p className="mt-3 text-sm leading-snug text-ink-mute">
          {merchantMissing
            ? "Test charges need the demo merchant, which isn't set up on this deployment."
            : `Only ${other} can charge this subscription.`}
        </p>
      ) : null}

      {mandate.totalCharged > 0n ? (
        <div className="mt-4 border-t border-line pt-3">
          <Button variant="ghost" size="sm" onClick={showReceipt} icon={<ReceiptIcon aria-hidden className="size-4" />} className="-ml-3">
            View last receipt
          </Button>
        </div>
      ) : null}
    </article>
  );
}

function Stat({ label, value, emphasis }: { label: string; value: string; emphasis?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-ink-mute">{label}</dt>
      <dd className={cn("mt-0.5 text-[17px] font-semibold tabular-nums", emphasis && "text-patina-strong")}>{value}</dd>
    </div>
  );
}
