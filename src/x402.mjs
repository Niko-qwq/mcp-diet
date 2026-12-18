import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { Failure, checkDepth } from "./analyzer.mjs";

export const network = {
  1: "solana",
  2: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
};
export const asset = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const defaultPayTo = "ATpt1VMaMpDFintqbfXJRXkrNrq7aTGENe63rhtZhA93";
export const baseNetwork = { 1: "base", 2: "eip155:8453" };
export const baseAsset = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const defaultBasePayTo = "0x20344bB3202Dee56dF08ae513f31fCdb60107062";
const address = (value) =>
  typeof value === "string" &&
  /^0x[0-9a-f]{40}$/i.test(value) &&
  !/^0x0{40}$/i.test(value);
export const facilitatorURL = "https://facilitator.payai.network";
export const encode = (obj) =>
  Buffer.from(JSON.stringify(obj)).toString("base64");
const hash = (value) => createHash("sha256").update(value).digest("hex");
function decode(s) {
  if (
    typeof s !== "string" ||
    !s ||
    s.length > 12000 ||
    !/^[a-zA-Z0-9+/]+={0,2}$/.test(s)
  )
    return;
  const bytes = Buffer.from(s, "base64");
  if (bytes.toString("base64").replace(/=+$/, "") === s.replace(/=+$/, ""))
    return bytes;
}
// Solana public keys must decode to exactly 32 bytes.
function publicKey(value) {
  if (typeof value !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value))
    return false;
  let n = 0n;
  for (const c of value)
    n =
      n * 58n +
      BigInt(
        "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".indexOf(c),
      );
  return (
    n !== 0n &&
    value.match(/^1*/)[0].length + Math.ceil(n.toString(16).length / 2) === 32
  );
}
export function feePayers(data) {
  const fees = {};
  for (const v of [1, 2]) {
    const fee = data.kinds.find(
      (k) =>
        k.scheme === "exact" && k.x402Version === v && k.network === network[v],
    )?.extra?.feePayer;
    if (publicKey(fee)) fees[v] = fee;
  }
  return fees;
}
function paymentKey(payment, required, v) {
  if (required.network === network[v]) {
    const tx = decode(payment?.transaction);
    return tx && tx.length <= 1232 ? hash(tx) : null;
  }
  // EIP-3009 nonces belong to the authorizer, independent of signature
  // encoding, JSON key order and x402 protocol version.
  const auth = payment?.authorization;
  if (
    !address(auth?.from) ||
    !address(auth.to) ||
    auth.to.toLowerCase() !== required.payTo.toLowerCase() ||
    auth.value !== (required.amount ?? required.maxAmountRequired) ||
    typeof auth.nonce !== "string" ||
    !/^0x[0-9a-f]{64}$/i.test(auth.nonce) ||
    typeof payment.signature !== "string" ||
    !/^0x(?:[0-9a-f]{2})+$/i.test(payment.signature)
  )
    return null;
  return hash(
    ["eip155:8453", baseAsset, auth.from, auth.nonce].join(":").toLowerCase(),
  );
}
export function payments({
  facilitator = facilitatorURL,
  payTo = defaultPayTo,
  basePayTo = process.env.BASE_PAY_TO ?? defaultBasePayTo,
  database = ":memory:",
} = {}) {
  if (!publicKey(payTo)) throw Error("Invalid Solana payee");
  if (!address(basePayTo)) throw Error("Invalid Base payee");
  const db = new DatabaseSync(database);
  db.exec(
    "PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS spent (id TEXT PRIMARY KEY, expires INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS expiry ON spent(expires)",
  );
  const reserve = db.prepare("INSERT OR IGNORE INTO spent VALUES (?,?)");
  const prune = db.prepare("DELETE FROM spent WHERE expires <= ?");
  const used = db.prepare("SELECT id FROM spent WHERE id=?");
  const pending = new Set();
  let fees = {},
    baseVersions = [],
    lastAttempt = 0,
    updatedAt = 0,
    healthy = false,
    refreshing;
  async function call(path, body) {
    const res = await fetch(facilitator.replace(/\/$/, "") + "/" + path, {
      redirect: "error",
      signal: AbortSignal.timeout(path === "settle" ? 60000 : 8000),
      ...(body && {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
    if (!res.ok) {
      await res.body.cancel();
      if ([400, 402, 422].includes(res.status)) return {};
      throw Error("Facilitator unavailable");
    }
    return res.json();
  }
  function refresh() {
    lastAttempt = Date.now();
    return (refreshing ??= call("supported")
      .then((data) => {
        fees = feePayers(data);
        baseVersions = [1, 2].filter((v) =>
          data.kinds.some(
            (k) =>
              k.scheme === "exact" &&
              k.x402Version === v &&
              k.network === baseNetwork[v],
          ),
        );
        updatedAt = Date.now();
        healthy = Boolean(baseVersions.length || fees[1] || fees[2]);
      })
      .catch(() => {
        healthy = false;
      })
      .finally(() => {
        refreshing = null;
      }));
  }
  const ready = refresh();
  const timer = setInterval(refresh, 60000);
  timer.unref();
  const fresh = () => healthy && Date.now() - updatedAt < 600000;
  function requirements(route, v, resource, base) {
    const common = base
      ? {
          scheme: "exact",
          network: baseNetwork[v],
          asset: baseAsset,
          payTo: basePayTo,
          maxTimeoutSeconds: 300,
          extra: { name: "USD Coin", version: "2" },
        }
      : {
          scheme: "exact",
          network: network[v],
          asset,
          payTo,
          maxTimeoutSeconds: 120,
          extra: { feePayer: fees[v] },
        };
    return v === 2
      ? { ...common, amount: route.amount }
      : {
          ...common,
          maxAmountRequired: route.amount,
          resource,
          description: route.description,
          mimeType: "application/json",
          outputSchema: route.outputSchema,
        };
  }
  function accepts(route, v, resource) {
    if (!fresh()) return [];
    const offers = [];
    if (baseVersions.includes(v))
      offers.push(requirements(route, v, resource, true));
    if (fees[v]) offers.push(requirements(route, v, resource, false));
    return offers;
  }
  async function authorize(req, res, route, resource) {
    await ready;
    if (!fresh() && Date.now() - lastAttempt >= 10000) await refresh();
    if (!fresh())
      throw new Failure(503, "No supported payment network available");
    const modern = req.headers["payment-signature"],
      legacy = req.headers["x-payment"];
    const v = legacy !== undefined ? 1 : 2;
    function deny(error) {
      const extensions = { bazaar: route.bazaar };
      const challenge = {
        x402Version: 2,
        error,
        resource: {
          url: resource,
          description: route.description,
          mimeType: "application/json",
        },
        accepts: accepts(route, 2, resource),
        extensions,
      };
      res.setHeader("PAYMENT-REQUIRED", encode(challenge));
      // Legacy clients read the body. v2 clients negotiate via headers.
      return {
        x402Version: 1,
        error,
        accepts: accepts(route, 1, resource),
        extensions,
      };
    }
    if (modern === undefined && legacy === undefined)
      return deny("Payment required");
    if (modern !== undefined && legacy !== undefined)
      return deny("Conflicting payment headers");
    let payload;
    try {
      payload = JSON.parse(decode(modern ?? legacy).toString());
      checkDepth(payload);
    } catch {
      return deny("Malformed payment");
    }
    const offer = v === 2 ? payload?.accepted : payload;
    const required = accepts(route, v, resource).find(
      (r) => r.network === offer?.network,
    );
    if (
      !required ||
      payload.x402Version !== v ||
      offer.scheme !== "exact" ||
      (v === 2 &&
        (["asset", "amount", "payTo", "maxTimeoutSeconds"].some(
          (k) => offer[k] !== required[k],
        ) ||
          Object.entries(required.extra).some(
            ([k, value]) => offer.extra?.[k] !== value,
          ) ||
          (payload.resource?.url !== undefined &&
            payload.resource.url !== resource)))
    )
      return deny("Invalid payment");
    const key = paymentKey(payload.payload, required, v);
    if (!key) return deny("Invalid payment payload");
    prune.run(Date.now());
    if (pending.has(key) || used.get(key)) return deny("Payment already used");
    pending.add(key);
    try {
      const data = {
        x402Version: v,
        paymentPayload: payload,
        paymentRequirements: required,
      };
      if ((await call("verify", data)).isValid !== true)
        return deny("Verification failed");
      if (res.destroyed) throw Error("Client disconnected");
      // Reserve before settlement. A timeout may still result in a confirmed transfer.
      const expiry = Date.now() + 86400000;
      if (!reserve.run(key, expiry).changes)
        return deny("Payment already used");
      const receipt = await call("settle", data);
      if (
        receipt.success !== true ||
        receipt.network !== required.network ||
        typeof receipt.transaction !== "string" ||
        !receipt.transaction.trim()
      )
        return deny("Settlement failed");
      const receiptId =
        required.network === baseNetwork[v]
          ? receipt.transaction.toLowerCase()
          : receipt.transaction;
      if (!reserve.run("tx:" + hash(receiptId), expiry).changes)
        return deny("Transaction already used");
      const value = encode(receipt);
      res.setHeader("PAYMENT-RESPONSE", value);
      res.setHeader("X-PAYMENT-RESPONSE", value);
      return null;
    } catch {
      throw new Failure(503, "Payment service unavailable");
    } finally {
      pending.delete(key);
    }
  }
  return {
    ready,
    authorize,
    accepts,
    payTo,
    basePayTo,
    health: () => ({
      healthy: fresh(),
      feePayerCached: fresh() && Boolean(fees[1] || fees[2]),
      baseVersions: fresh() ? baseVersions : [],
      updatedAt: updatedAt || null,
      feePayer: fees,
    }),
    close() {
      clearInterval(timer);
      db.close();
    },
  };
}
