"use client";

import { getAddress, isAddress } from "viem";
import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/Button";
import { AmountField, QuickFill, StepperField, TextField } from "@/components/ui/Fields";
import { Overlay } from "@/components/ui/Overlay";
import { Segmented, type SegmentedOption } from "@/components/ui/Segmented";
import { useNow } from "@/hooks/useNow";
import { useSplitVault } from "@/hooks/useSplitVault";
import { useTxRunner } from "@/hooks/useTxRunner";
import { formatUSDC, nowSeconds, tryParseUSDC } from "@/lib/contracts";
import { DEMO_VENDOR, knownName } from "@/lib/directory";
import { formatDateTime } from "@/lib/format";
import { makeReceipt } from "@/lib/receipts";

const DEADLINES: ReadonlyArray<SegmentedOption<number>> = [
  { value: 120, label: "2 mins", detail: "Quick demo" },
  { value: 3600, label: "1 hour" },
  { value: 86_400, label: "1 day" },
  { value: 259_200, label: "3 days" },
  { value: 604_800, label: "7 days" },
];

const ZERO_ADDRESS = /^0x0{40}$/i;

export function CreatePoolModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Overlay
      open={open}
      onClose={onClose}
      title="Create split pool"
      description="Friends each pay their share. When the target is reached the vendor is paid automatically. If it isn't reached by the deadline, everyone is refunded."
      size="lg"
    >
      <CreatePoolForm onDone={onClose} />
    </Overlay>
  );
}

function CreatePoolForm({ onDone }: { onDone: () => void }) {
  const { createPool } = useSplitVault();
  const { run, pendingKey, locked } = useTxRunner();
  const now = useNow();

  const [title, setTitle] = useState("");
  const [vendor, setVendor] = useState("");
  const [target, setTarget] = useState("");
  const [splits, setSplits] = useState(4);
  const [duration, setDuration] = useState(86_400);
  const [attempted, setAttempted] = useState(false);

  const targetAmount = tryParseUSDC(target);
  const titleBytes = new TextEncoder().encode(title.trim()).length;
  const vendorValid = isAddress(vendor.trim(), { strict: false }) && !ZERO_ADDRESS.test(vendor.trim());

  const errors = {
    title: titleBytes === 0 ? "Give the pool a name, like Goa Airbnb Split." : titleBytes > 128 ? "Keep the name under 128 characters." : null,
    vendor: vendorValid ? null : "Enter the vendor's wallet address, or use the demo vendor.",
    target: targetAmount === null || targetAmount <= 0n ? "Enter the total amount to collect." : null,
  };
  const valid = !errors.title && !errors.vendor && !errors.target;

  const shareText =
    targetAmount && targetAmount > 0n
      ? formatUSDC((targetAmount + BigInt(splits) - 1n) / BigInt(splits))
      : null;
  const deadlineText = formatDateTime((now || nowSeconds()) + duration);
  const vendorName = vendorValid ? knownName(vendor.trim()) : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setAttempted(true);
    if (!valid || targetAmount === null) return;

    const cleanTitle = title.trim();
    const cleanVendor = getAddress(vendor.trim());
    await run(
      () =>
        createPool({
          title: cleanTitle,
          vendor: cleanVendor,
          targetAmount,
          expectedParticipants: splits,
          durationSeconds: duration,
        }),
      {
        key: "createPool",
        loading: "Creating your pool",
        success: `${cleanTitle} is open`,
        successDetail: "Friends can pay their share from the Group pools tab.",
        failure: "Couldn't create the pool",
        receipt: (result) =>
          makeReceipt({
            kind: "pool",
            refId: result.data.poolId,
            event: "created",
            title: cleanTitle,
            summary: `You opened a pool to collect ${formatUSDC(targetAmount)} from ${splits} ${splits === 1 ? "person" : "people"}. ${knownName(cleanVendor) ?? "The vendor"} is paid automatically when it's full.`,
            amount: targetAmount,
            statusLabel: "Pool opened",
            tone: "success",
            at: now || nowSeconds(),
            atLabel: "Created",
            result,
            details: [
              { label: "Pool", value: `Group pool #${result.data.poolId}` },
              { label: "Split between", value: `${splits} ${splits === 1 ? "person" : "people"}` },
              { label: "Each pays", value: formatUSDC((targetAmount + BigInt(splits) - 1n) / BigInt(splits)) },
              { label: "Deadline", value: deadlineText },
            ],
          }),
        onSuccess: onDone,
      },
    );
  };

  const shown = (message: string | null) => (attempted ? message : null);

  return (
    <form onSubmit={submit} noValidate className="mt-2 flex flex-col gap-5">
      <TextField
        label="Title"
        placeholder="Goa Airbnb Split"
        value={title}
        maxLength={128}
        onChange={(event) => setTitle(event.target.value)}
        error={shown(errors.title)}
        autoComplete="off"
        data-autofocus=""
      />

      <TextField
        label="Vendor or recipient address"
        placeholder="0x…"
        value={vendor}
        onChange={(event) => setVendor(event.target.value)}
        action={<QuickFill onClick={() => setVendor(DEMO_VENDOR)}>Use Demo Vendor</QuickFill>}
        hint={vendorName ? `Paying ${vendorName}.` : "Whoever should receive the money once the pool is full."}
        error={shown(errors.vendor)}
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="off"
      />

      <div className="grid gap-5 sm:grid-cols-2">
        <AmountField
          label="Target amount"
          value={target}
          onValueChange={setTarget}
          placeholder="200.00"
          error={shown(errors.target)}
        />
        <StepperField
          label="Number of splits"
          value={splits}
          onValueChange={setSplits}
          min={1}
          max={50}
          unit={splits === 1 ? "person" : "people"}
          hint={shareText ? `Each person pays ${shareText}.` : "How many people share the cost."}
        />
      </div>

      <Segmented label="Deadline" value={duration} onChange={setDuration} options={DEADLINES} columns="grid-cols-2 sm:grid-cols-5" />

      <p className="rounded-control bg-canvas px-4 py-3 text-sm leading-relaxed text-ink-soft">
        Closes {deadlineText}. If the pool isn&apos;t full by then, every contributor can claim a full refund.
      </p>

      <Button type="submit" size="lg" fullWidth loading={pendingKey === "createPool"} disabled={locked && pendingKey !== "createPool"}>
        Create pool
      </Button>
    </form>
  );
}
