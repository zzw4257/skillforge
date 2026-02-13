export async function verifyPaymentProof({ mode, txHash, order, x402Config }) {
  if (mode === 'simulated') {
    const ok = String(txHash || '').startsWith('0xpaid');
    return {
      ok,
      provider: 'simulated',
      reason: ok ? 'simulated_tx_prefix_ok' : 'payment_proof_invalid',
      raw: { tx_hash: txHash },
    };
  }

  if (mode === 'x402') {
    if (!x402Config?.verifyUrl) {
      return {
        ok: false,
        provider: 'x402',
        reason: 'x402_verify_url_missing',
        raw: null,
      };
    }

    try {
      const response = await fetch(x402Config.verifyUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(x402Config.apiKey ? { Authorization: `Bearer ${x402Config.apiKey}` } : {}),
        },
        body: JSON.stringify({
          tx_hash: txHash,
          order_id: order.id,
          amount_usdc: order.amount_usdc,
          chain: x402Config.chain,
          token: 'USDC',
        }),
      });

      const raw = await response.json().catch(() => ({}));
      const verified = Boolean(raw?.verified || raw?.ok);
      return {
        ok: response.ok && verified,
        provider: 'x402',
        reason: response.ok && verified ? 'x402_verified' : (raw?.reason || 'x402_verification_failed'),
        raw,
      };
    } catch (error) {
      return {
        ok: false,
        provider: 'x402',
        reason: 'x402_network_error',
        raw: { message: String(error?.message || error) },
      };
    }
  }

  return {
    ok: false,
    provider: 'unknown',
    reason: 'unsupported_payment_mode',
    raw: { mode },
  };
}
