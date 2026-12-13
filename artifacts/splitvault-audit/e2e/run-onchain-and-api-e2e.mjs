import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createPublicClient, createTestClient, createWalletClient, http, parseEventLogs } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

const RPC_URL = "http://127.0.0.1:8545";
const APP_URL = "http://127.0.0.1:3000";

const ADDRESSES = {
  usdc: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
  groupPool: "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
  reversibleTransfer: "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0",
  recurringAllowance: "0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9",
};

const abiDir = resolve(process.cwd(), "../../../SplitVault/frontend/src/abi");
const demoUsdcAbi = JSON.parse(readFileSync(resolve(abiDir, "DemoUSDC.abi.json"), "utf8"));
const groupPoolEscrowAbi = JSON.parse(readFileSync(resolve(abiDir, "GroupPoolEscrow.abi.json"), "utf8"));
const reversibleTransferAbi = JSON.parse(readFileSync(resolve(abiDir, "ReversibleTransfer.abi.json"), "utf8"));
const recurringAllowanceAbi = JSON.parse(readFileSync(resolve(abiDir, "RecurringAllowance.abi.json"), "utf8"));

const ACCOUNTS = [
  privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"), // #0 User A
  privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"), // #1 Demo Merchant
  privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a"), // #2 User B
  privateKeyToAccount("0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6"), // #3 Vendor
];

const pc = createPublicClient({ chain: baseSepolia, transport: http(RPC_URL) });
const tc = createTestClient({ chain: baseSepolia, mode: "anvil", transport: http(RPC_URL) });
const wc = (idx) => createWalletClient({ account: ACCOUNTS[idx], chain: baseSepolia, transport: http(RPC_URL) });

const results = [];
async function record(id, phase, name, fn) {
  const start = Date.now();
  try {
    const detail = await fn();
    results.push({ id, phase, name, status: "PASS", durationMs: Date.now() - start, detail });
    console.log(`[PASS] ${id} ${name}: ${detail}`);
  } catch (err) {
    results.push({ id, phase, name, status: "FAIL", durationMs: Date.now() - start, detail: err?.message ?? String(err) });
    console.error(`[FAIL] ${id} ${name}:`, err?.message ?? err);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function sendAndWait(idx, params) {
  const hash = await wc(idx).writeContract(params);
  const receipt = await pc.waitForTransactionReceipt({ hash });
  assert(receipt.status === "success", `tx ${hash} failed`);
  return { hash, receipt };
}

async function expectRevert(fn, msg) {
  let reverted = false;
  try {
    await fn();
  } catch {
    reverted = true;
  }
  assert(reverted, msg);
}

const bal = (addr) => pc.readContract({ address: ADDRESSES.usdc, abi: demoUsdcAbi, functionName: "balanceOf", args: [addr] });

async function advanceTime(seconds) {
  await tc.increaseTime({ seconds });
  await tc.mine({ blocks: 1 });
}

// ---------------- PHASE 4: Chain, Bytecode & Faucet ----------------
await record("WEB3-01", "Phase 4", "Verify Anvil chainId is 84532 and all 4 contracts have bytecode", async () => {
  const chainId = await pc.getChainId();
  assert(chainId === 84532, `Expected 84532, got ${chainId}`);
  for (const [k, addr] of Object.entries(ADDRESSES)) {
    const code = await pc.getCode({ address: addr });
    assert(code && code.length > 4, `No bytecode for ${k} at ${addr}`);
  }
  return `chainId=${chainId}, 4 contracts verified`;
});

await record("WEB3-02", "Phase 4", "Faucet mints 100 USDC to Account #0 and #2 and enforces cooldown", async () => {
  await advanceTime(61);
  const b0Before = await bal(ACCOUNTS[0].address);
  const b2Before = await bal(ACCOUNTS[2].address);
  await sendAndWait(0, { address: ADDRESSES.usdc, abi: demoUsdcAbi, functionName: "faucet" });
  await sendAndWait(2, { address: ADDRESSES.usdc, abi: demoUsdcAbi, functionName: "faucet" });
  const b0After = await bal(ACCOUNTS[0].address);
  const b2After = await bal(ACCOUNTS[2].address);
  assert(b0After - b0Before === 100_000_000n && b2After - b2Before === 100_000_000n, `Deltas: ${b0After - b0Before}, ${b2After - b2Before}`);
  await expectRevert(() => pc.simulateContract({ account: ACCOUNTS[0], address: ADDRESSES.usdc, abi: demoUsdcAbi, functionName: "faucet" }), "Cooldown should revert");
  return `Account#0=+100 USDC, Account#2=+100 USDC, cooldown enforced`;
});

// ---------------- PHASE 6 JOURNEY A: Group Pools ----------------
await record("E2E-OC-A1", "Phase 6", "GroupPool: create, multi-account contribute, auto-settle to vendor", async () => {
  const vBefore = await bal(ACCOUNTS[3].address);
  const { receipt: cRec } = await sendAndWait(0, {
    address: ADDRESSES.groupPool, abi: groupPoolEscrowAbi, functionName: "createPool",
    args: ["Anvil Group Dinner", ACCOUNTS[3].address, 150_000_000n, 2n, 120n],
  });
  const [created] = parseEventLogs({ abi: groupPoolEscrowAbi, eventName: "PoolCreated", logs: cRec.logs });
  const poolId = created.args.poolId;

  await sendAndWait(0, { address: ADDRESSES.usdc, abi: demoUsdcAbi, functionName: "approve", args: [ADDRESSES.groupPool, 75_000_000n] });
  await sendAndWait(0, { address: ADDRESSES.groupPool, abi: groupPoolEscrowAbi, functionName: "contribute", args: [poolId, 75_000_000n] });
  let p = await pc.readContract({ address: ADDRESSES.groupPool, abi: groupPoolEscrowAbi, functionName: "getPool", args: [poolId] });
  assert(!p.settled && p.totalDeposited === 75_000_000n, "Should not settle at 50%");

  await sendAndWait(2, { address: ADDRESSES.usdc, abi: demoUsdcAbi, functionName: "approve", args: [ADDRESSES.groupPool, 75_000_000n] });
  const { receipt: sRec } = await sendAndWait(2, { address: ADDRESSES.groupPool, abi: groupPoolEscrowAbi, functionName: "contribute", args: [poolId, 75_000_000n] });
  const settledLogs = parseEventLogs({ abi: groupPoolEscrowAbi, eventName: "PoolSettled", logs: sRec.logs });
  assert(settledLogs.length === 1, "PoolSettled event missing");

  p = await pc.readContract({ address: ADDRESSES.groupPool, abi: groupPoolEscrowAbi, functionName: "getPool", args: [poolId] });
  const vAfter = await bal(ACCOUNTS[3].address);
  assert(p.settled && vAfter - vBefore === 150_000_000n, `Vendor got ${vAfter - vBefore}`);
  return `poolId=${poolId} settled, vendor received 150 USDC`;
});

await record("E2E-OC-A2", "Phase 6", "GroupPool: cancel pool, claim refund, duplicate claim reverts", async () => {
  await sendAndWait(2, { address: ADDRESSES.usdc, abi: demoUsdcAbi, functionName: "mintTo", args: [ACCOUNTS[2].address, 100_000_000n] });
  const { receipt: cRec } = await sendAndWait(0, {
    address: ADDRESSES.groupPool, abi: groupPoolEscrowAbi, functionName: "createPool",
    args: ["Cancelable Pool", ACCOUNTS[3].address, 100_000_000n, 2n, 120n],
  });
  const [created] = parseEventLogs({ abi: groupPoolEscrowAbi, eventName: "PoolCreated", logs: cRec.logs });
  const poolId = created.args.poolId;

  await sendAndWait(2, { address: ADDRESSES.usdc, abi: demoUsdcAbi, functionName: "approve", args: [ADDRESSES.groupPool, 40_000_000n] });
  await sendAndWait(2, { address: ADDRESSES.groupPool, abi: groupPoolEscrowAbi, functionName: "contribute", args: [poolId, 40_000_000n] });
  const beforeRefund = await bal(ACCOUNTS[2].address);
  await sendAndWait(0, { address: ADDRESSES.groupPool, abi: groupPoolEscrowAbi, functionName: "cancelPool", args: [poolId] });
  await sendAndWait(2, { address: ADDRESSES.groupPool, abi: groupPoolEscrowAbi, functionName: "claimRefund", args: [poolId] });
  const afterRefund = await bal(ACCOUNTS[2].address);
  assert(afterRefund - beforeRefund === 40_000_000n, "Refund mismatch");
  await expectRevert(() => pc.simulateContract({ account: ACCOUNTS[2], address: ADDRESSES.groupPool, abi: groupPoolEscrowAbi, functionName: "claimRefund", args: [poolId] }), "Duplicate refund should revert");
  return `poolId=${poolId} cancelled, 40 USDC refunded, duplicate blocked`;
});

await record("E2E-OC-A3", "Phase 6", "GroupPool: expired pool unlocks refund after time advance", async () => {
  const { receipt: cRec } = await sendAndWait(0, {
    address: ADDRESSES.groupPool, abi: groupPoolEscrowAbi, functionName: "createPool",
    args: ["Expiring Pool", ACCOUNTS[3].address, 100_000_000n, 2n, 60n],
  });
  const [created] = parseEventLogs({ abi: groupPoolEscrowAbi, eventName: "PoolCreated", logs: cRec.logs });
  const poolId = created.args.poolId;

  await sendAndWait(2, { address: ADDRESSES.usdc, abi: demoUsdcAbi, functionName: "approve", args: [ADDRESSES.groupPool, 30_000_000n] });
  await sendAndWait(2, { address: ADDRESSES.groupPool, abi: groupPoolEscrowAbi, functionName: "contribute", args: [poolId, 30_000_000n] });
  await expectRevert(() => pc.simulateContract({ account: ACCOUNTS[2], address: ADDRESSES.groupPool, abi: groupPoolEscrowAbi, functionName: "claimRefund", args: [poolId] }), "Cannot refund before expiry");
  await advanceTime(61);
  const before = await bal(ACCOUNTS[2].address);
  await sendAndWait(2, { address: ADDRESSES.groupPool, abi: groupPoolEscrowAbi, functionName: "claimRefund", args: [poolId] });
  const after = await bal(ACCOUNTS[2].address);
  assert(after - before === 30_000_000n, "Expired refund mismatch");
  return `poolId=${poolId} expired after +61s, 30 USDC refunded`;
});

// ---------------- PHASE 6 JOURNEY B: Reversible Transfers ----------------
await record("E2E-OC-B1", "Phase 6", "ReversibleTransfer: initiate, verify escrow, cancel for refund", async () => {
  await sendAndWait(0, { address: ADDRESSES.usdc, abi: demoUsdcAbi, functionName: "mintTo", args: [ACCOUNTS[0].address, 100_000_000n] });
  const sBefore = await bal(ACCOUNTS[0].address);
  await sendAndWait(0, { address: ADDRESSES.usdc, abi: demoUsdcAbi, functionName: "approve", args: [ADDRESSES.reversibleTransfer, 20_000_000n] });
  const { receipt } = await sendAndWait(0, {
    address: ADDRESSES.reversibleTransfer, abi: reversibleTransferAbi, functionName: "initiateTransfer",
    args: [ACCOUNTS[2].address, 20_000_000n, 600n, "Cancel test"],
  });
  const [init] = parseEventLogs({ abi: reversibleTransferAbi, eventName: "TransferInitiated", logs: receipt.logs });
  const id = init.args.transferId;
  assert((await bal(ADDRESSES.reversibleTransfer)) === 20_000_000n, "Escrow should hold 20 USDC");
  await sendAndWait(0, { address: ADDRESSES.reversibleTransfer, abi: reversibleTransferAbi, functionName: "cancelTransfer", args: [id] });
  assert((await bal(ACCOUNTS[0].address)) === sBefore, "Sender not refunded");
  assert((await bal(ADDRESSES.reversibleTransfer)) === 0n, "Escrow not drained");
  return `transferId=${id} cancelled, 20 USDC refunded`;
});

await record("E2E-OC-B2", "Phase 6", "ReversibleTransfer: unauthorized confirm rejected, sender confirmImmediate succeeds", async () => {
  const rBefore = await bal(ACCOUNTS[2].address);
  await sendAndWait(0, { address: ADDRESSES.usdc, abi: demoUsdcAbi, functionName: "approve", args: [ADDRESSES.reversibleTransfer, 15_000_000n] });
  const { receipt } = await sendAndWait(0, {
    address: ADDRESSES.reversibleTransfer, abi: reversibleTransferAbi, functionName: "initiateTransfer",
    args: [ACCOUNTS[2].address, 15_000_000n, 600n, "Immediate test"],
  });
  const [init] = parseEventLogs({ abi: reversibleTransferAbi, eventName: "TransferInitiated", logs: receipt.logs });
  const id = init.args.transferId;
  await expectRevert(() => pc.simulateContract({ account: ACCOUNTS[2], address: ADDRESSES.reversibleTransfer, abi: reversibleTransferAbi, functionName: "confirmImmediate", args: [id] }), "Recipient cannot confirmImmediate");
  await sendAndWait(0, { address: ADDRESSES.reversibleTransfer, abi: reversibleTransferAbi, functionName: "confirmImmediate", args: [id] });
  assert((await bal(ACCOUNTS[2].address)) - rBefore === 15_000_000n, "Recipient did not receive 15 USDC");
  return `transferId=${id} confirmed early, recipient +15 USDC`;
});

await record("E2E-OC-B3", "Phase 6", "ReversibleTransfer: premature finalize blocked, expiry finalize pays recipient, duplicate blocked", async () => {
  const rBefore = await bal(ACCOUNTS[2].address);
  await sendAndWait(0, { address: ADDRESSES.usdc, abi: demoUsdcAbi, functionName: "approve", args: [ADDRESSES.reversibleTransfer, 25_000_000n] });
  const { receipt } = await sendAndWait(0, {
    address: ADDRESSES.reversibleTransfer, abi: reversibleTransferAbi, functionName: "initiateTransfer",
    args: [ACCOUNTS[2].address, 25_000_000n, 60n, "Expiry test"],
  });
  const [init] = parseEventLogs({ abi: reversibleTransferAbi, eventName: "TransferInitiated", logs: receipt.logs });
  const id = init.args.transferId;
  await expectRevert(() => pc.simulateContract({ account: ACCOUNTS[2], address: ADDRESSES.reversibleTransfer, abi: reversibleTransferAbi, functionName: "finalizeTransfer", args: [id] }), "Finalize before unlock should revert");
  await advanceTime(61);
  await sendAndWait(2, { address: ADDRESSES.reversibleTransfer, abi: reversibleTransferAbi, functionName: "finalizeTransfer", args: [id] });
  assert((await bal(ACCOUNTS[2].address)) - rBefore === 25_000_000n, "Recipient did not receive 25 USDC");
  await expectRevert(() => pc.simulateContract({ account: ACCOUNTS[2], address: ADDRESSES.reversibleTransfer, abi: reversibleTransferAbi, functionName: "finalizeTransfer", args: [id] }), "Duplicate finalize should revert");
  return `transferId=${id} finalized after +61s, recipient +25 USDC`;
});

// ---------------- PHASE 5 & PHASE 6 JOURNEY C: Recurring Allowance + API ----------------
let mandateId1;
let mandateIdNonMerchant;

await record("API-01", "Phase 5", "Setup on-chain mandate #1 for Demo Merchant and verify valid API charge", async () => {
  await sendAndWait(0, { address: ADDRESSES.usdc, abi: demoUsdcAbi, functionName: "approve", args: [ADDRESSES.recurringAllowance, 180_000_000n] });
  const { receipt } = await sendAndWait(0, {
    address: ADDRESSES.recurringAllowance, abi: recurringAllowanceAbi, functionName: "createMandate",
    args: [ACCOUNTS[1].address, "Audit API Sub", 15_000_000n, 60n],
  });
  const [created] = parseEventLogs({ abi: recurringAllowanceAbi, eventName: "MandateCreated", logs: receipt.logs });
  mandateId1 = created.args.mandateId;

  const { receipt: rec2 } = await sendAndWait(0, {
    address: ADDRESSES.recurringAllowance, abi: recurringAllowanceAbi, functionName: "createMandate",
    args: [ACCOUNTS[2].address, "Non-Merchant Sub", 15_000_000n, 60n],
  });
  const [created2] = parseEventLogs({ abi: recurringAllowanceAbi, eventName: "MandateCreated", logs: rec2.logs });
  mandateIdNonMerchant = created2.args.mandateId;

  const mBefore = await bal(ACCOUNTS[1].address);
  const res = await fetch(`${APP_URL}/api/demo-merchant/charge`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.1" },
    body: JSON.stringify({ mandateId: mandateId1.toString(), amount: "15000000" }),
  });
  const body = await res.json();
  assert(res.status === 200 && /^0x[0-9a-fA-F]{64}$/.test(body.hash), `Expected 200+hash, got ${res.status} ${JSON.stringify(body)}`);
  const mAfter = await bal(ACCOUNTS[1].address);
  assert(mAfter - mBefore === 15_000_000n, "Merchant balance did not increase by 15 USDC");
  return `mandateId=${mandateId1} charged 15 USDC via API, tx=${body.hash}`;
});

await record("API-02", "Phase 5", "API rejects excessive charge and duplicate same-period charge", async () => {
  const r1 = await fetch(`${APP_URL}/api/demo-merchant/charge`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.2" },
    body: JSON.stringify({ mandateId: mandateId1.toString(), amount: "20000000" }),
  });
  const b1 = await r1.json();
  assert(r1.status === 400 && b1.code === "AmountExceedsMax", `Excessive got ${r1.status} ${JSON.stringify(b1)}`);

  const r2 = await fetch(`${APP_URL}/api/demo-merchant/charge`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.3" },
    body: JSON.stringify({ mandateId: mandateId1.toString(), amount: "10000000" }),
  });
  const b2 = await r2.json();
  assert(r2.status === 400 && b2.code === "PeriodNotElapsed", `Same period got ${r2.status} ${JSON.stringify(b2)}`);
  return `Excessive=400(AmountExceedsMax), SamePeriod=400(PeriodNotElapsed)`;
});

await record("API-03", "Phase 5", "API executes next-period charge after Anvil time advance & handles concurrent charges", async () => {
  await advanceTime(61);
  const [r1, r2] = await Promise.all([
    fetch(`${APP_URL}/api/demo-merchant/charge`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.4" },
      body: JSON.stringify({ mandateId: mandateId1.toString() }),
    }),
    fetch(`${APP_URL}/api/demo-merchant/charge`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.5" },
      body: JSON.stringify({ mandateId: mandateId1.toString() }),
    }),
  ]);
  const statuses = [r1.status, r2.status].sort((a, b) => a - b);
  const mandate = await pc.readContract({ address: ADDRESSES.recurringAllowance, abi: recurringAllowanceAbi, functionName: "getMandate", args: [mandateId1] });
  assert(mandate.totalCharged === 30_000_000n, `Expected totalCharged=30M, got ${mandate.totalCharged}`);
  assert(statuses[0] === 200 && (statuses[1] === 409 || statuses[1] === 400), `Concurrent statuses=${statuses}`);
  return `Concurrent charges: 1 succeeded (200), 1 rejected (${statuses[1]}), totalCharged=30 USDC`;
});

await record("API-04", "Phase 5", "API rejects charge after on-chain mandate revocation", async () => {
  await sendAndWait(0, { address: ADDRESSES.recurringAllowance, abi: recurringAllowanceAbi, functionName: "revokeMandate", args: [mandateId1] });
  await advanceTime(61);
  const res = await fetch(`${APP_URL}/api/demo-merchant/charge`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.6" },
    body: JSON.stringify({ mandateId: mandateId1.toString() }),
  });
  const body = await res.json();
  assert(res.status === 400 && body.code === "MandateNotActive", `Revoked got ${res.status} ${JSON.stringify(body)}`);
  return `Revoked mandate rejected with 400(MandateNotActive)`;
});

await record("API-05", "Phase 5", "API validation: malformed JSON, missing params, zero/unknown mandate, zero amount, bad idempotency header, non-merchant mandate", async () => {
  const cases = [
    ["malformed", "{bad", 400, {}],
    ["missing", JSON.stringify({}), 400, {}],
    ["zeroId", JSON.stringify({ mandateId: "0" }), 400, {}],
    ["zeroAmt", JSON.stringify({ mandateId: "1", amount: "0" }), 400, {}],
    ["badId", JSON.stringify({ mandateId: "abc" }), 400, {}],
    ["badAmt", JSON.stringify({ mandateId: "1", amount: "-5" }), 400, {}],
    ["badIdemHdr", JSON.stringify({ mandateId: "1" }), 400, { "Idempotency-Key": "invalid key with spaces!" }],
    ["unknown", JSON.stringify({ mandateId: "9999" }), 400, {}],
    ["nonMerchant", JSON.stringify({ mandateId: mandateIdNonMerchant.toString() }), 400, {}],
  ];
  for (const [label, body, expected, extraHeaders] of cases) {
    const r = await fetch(`${APP_URL}/api/demo-merchant/charge`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...extraHeaders },
      body,
    });
    assert(r.status === expected, `${label} returned ${r.status}`);
  }
  return `All 9 invalid payload/header/mandate cases returned 400`;
});

await record("API-06-BUG-REPRO", "Phase 5", "API validation: JSON literal null, array, primitive return 400", async () => {
  for (const body of ["null", "[]", "\"hello\"", "123"]) {
    const r = await fetch(`${APP_URL}/api/demo-merchant/charge`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": `10.0.2.${body.length}` },
      body,
    });
    assert(r.status === 400, `Body ${body} returned HTTP ${r.status} instead of 400`);
  }
  return `null, [], "hello", 123 all returned 400 bad-request`;
});

await record("API-07", "Phase 5", "API enforces rate limit and ignores spoofed X-Forwarded-For headers", async () => {
  // Create a fresh mandate so per-mandate bucket (4/min) and caller bucket can be tested deterministically.
  const { receipt } = await sendAndWait(0, {
    address: ADDRESSES.recurringAllowance, abi: recurringAllowanceAbi, functionName: "createMandate",
    args: [ACCOUNTS[1].address, "RateLimit & Idem Sub", 15_000_000n, 60n],
  });
  const [created] = parseEventLogs({ abi: recurringAllowanceAbi, eventName: "MandateCreated", logs: receipt.logs });
  const freshId = created.args.mandateId;

  // Test Idempotency-Key replay & conflict first on freshId (consumes 1 rate hit, 1 charge)
  const idemKey = `idem-${freshId}-${Date.now()}`;
  const rOk = await fetch(`${APP_URL}/api/demo-merchant/charge`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": idemKey },
    body: JSON.stringify({ mandateId: freshId.toString(), amount: "15000000" }),
  });
  const bOk = await rOk.json();
  assert(rOk.status === 200 && /^0x[0-9a-fA-F]{64}$/.test(bOk.hash), `Initial idem failed: ${rOk.status}`);

  const rReplay = await fetch(`${APP_URL}/api/demo-merchant/charge`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": idemKey },
    body: JSON.stringify({ mandateId: freshId.toString(), amount: "15000000" }),
  });
  const bReplay = await rReplay.json();
  assert(rReplay.status === 200 && bReplay.hash === bOk.hash, `Idem replay mismatch: ${JSON.stringify(bReplay)}`);

  const rConflict = await fetch(`${APP_URL}/api/demo-merchant/charge`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": idemKey },
    body: JSON.stringify({ mandateId: freshId.toString(), amount: "10000000" }),
  });
  assert(rConflict.status === 409, `Idem conflict returned ${rConflict.status}`);

  // Now rotate X-Forwarded-For to verify attacker cannot bypass per-mandate/global rate limiting
  const statuses = [];
  for (let i = 0; i < 8; i++) {
    const r = await fetch(`${APP_URL}/api/demo-merchant/charge`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": `198.51.100.${i + 1}` },
      body: JSON.stringify({ mandateId: freshId.toString() }),
    });
    statuses.push(r.status);
  }
  assert(statuses.includes(429), `Expected 429 despite rotating X-Forwarded-For, got ${statuses.join(",")}`);
  return `Idempotency replay=200(same hash), conflict=409; rotating X-Forwarded-For hit 429 (${statuses.join(",")})`;
});

writeFileSync(resolve(process.cwd(), "../logs/onchain-api-e2e-results.json"), JSON.stringify(results, null, 2));
const passed = results.filter((r) => r.status === "PASS").length;
const failed = results.filter((r) => r.status === "FAIL").length;
console.log(`\nSummary: ${passed} passed, ${failed} failed out of ${results.length}`);
