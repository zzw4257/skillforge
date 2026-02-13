import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { verifyPaymentProof } from '../src/paymentAdapter.js';

const JWT_SECRET = process.env.JWT_SECRET || 'skillforge-dev-secret';
const PAYMENT_MODE = process.env.PAYMENT_MODE || 'simulated';
const X402_VERIFY_URL = process.env.X402_VERIFY_URL || '';
const X402_API_KEY = process.env.X402_API_KEY || '';
const X402_CHAIN = process.env.X402_CHAIN || 'base';

if (!globalThis.__skillforgeVercelDB) {
  globalThis.__skillforgeVercelDB = {
    skills: [],
    orders: [],
    executions: [],
    ratings: [],
    events: [],
    moltbookPosts: [],
  };
}

const db = globalThis.__skillforgeVercelDB;

function now() {
  return new Date().toISOString();
}

function json(res, code, data) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.end(JSON.stringify(data));
}

function parseBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve({});
      }
    });
  });
}

function emitEvent(eventType, refId, actorId, payload) {
  db.events.push({
    id: randomUUID(),
    event_type: eventType,
    ref_id: refId || null,
    actor_id: actorId || null,
    payload,
    created_at: now(),
  });
}

function issueToken(order) {
  return jwt.sign(
    { sub: order.buyer_id, order_id: order.id, skill_slug: order.skill_slug },
    JWT_SECRET,
    { expiresIn: '10m' }
  );
}

function pathOf(req) {
  return (req.url || '/').split('?')[0];
}

function queryOf(req) {
  const [, query = ''] = (req.url || '').split('?');
  return new URLSearchParams(query);
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-idempotency-key');
    return res.end();
  }

  const path = pathOf(req);

  if (req.method === 'GET' && path === '/health') {
    return json(res, 200, { ok: true, service: 'skillforge-gateway-vercel', ts: now() });
  }

  if (req.method === 'GET' && path === '/config') {
    return json(res, 200, {
      payment_mode: PAYMENT_MODE,
      x402_enabled: PAYMENT_MODE === 'x402',
      deployment: 'vercel-function',
    });
  }

  if (req.method === 'GET' && path === '/stats') {
    const successfulExecutions = db.executions.filter((execution) => execution.status === 'succeeded').length;
    const durations = db.executions.map((execution) => Number(execution.duration_ms || 0)).filter((x) => x > 0);
    const sortedDurations = [...durations].sort((a, b) => a - b);
    const p95 = sortedDurations.length
      ? sortedDurations[Math.max(0, Math.min(sortedDurations.length - 1, Math.floor(sortedDurations.length * 0.95) - 1))]
      : 0;
    const avg = db.ratings.length
      ? Number((db.ratings.reduce((sum, r) => sum + r.score, 0) / db.ratings.length).toFixed(2))
      : 0;
    return json(res, 200, {
      skills: db.skills.length,
      orders: db.orders.length,
      paid_orders: db.orders.filter((o) => o.status === 'paid').length,
      executions: db.executions.length,
      successful_executions: successfulExecutions,
      success_rate: db.executions.length ? Number(((successfulExecutions / db.executions.length) * 100).toFixed(2)) : 0,
      ratings: db.ratings.length,
      avg_rating: avg,
      p95_latency_ms: p95,
      events: db.events.length,
    });
  }

  if (req.method === 'GET' && path === '/stats/breakdown') {
    const eventTypeCount = db.events.reduce((acc, event) => {
      acc[event.event_type] = (acc[event.event_type] || 0) + 1;
      return acc;
    }, {});

    const executionsBySkill = db.executions.reduce((acc, execution) => {
      acc[execution.skill_slug] = (acc[execution.skill_slug] || 0) + 1;
      return acc;
    }, {});

    const ratingsBySkill = db.ratings.reduce((acc, rating) => {
      const execution = db.executions.find((item) => item.id === rating.execution_id);
      if (!execution) return acc;
      const key = execution.skill_slug;
      if (!acc[key]) acc[key] = { count: 0, total: 0 };
      acc[key].count += 1;
      acc[key].total += rating.score;
      return acc;
    }, {});

    const topSkills = Object.entries(executionsBySkill)
      .map(([slug, executionCount]) => ({
        slug,
        execution_count: executionCount,
        avg_rating: ratingsBySkill[slug]
          ? Number((ratingsBySkill[slug].total / ratingsBySkill[slug].count).toFixed(2))
          : null,
      }))
      .sort((a, b) => b.execution_count - a.execution_count)
      .slice(0, 10);

    return json(res, 200, {
      event_type_count: eventTypeCount,
      top_skills: topSkills,
      recent_events: db.events.slice(Math.max(0, db.events.length - 12)),
    });
  }

  if (req.method === 'GET' && path === '/skills') return json(res, 200, db.skills);
  if (req.method === 'GET' && path === '/orders') return json(res, 200, db.orders);
  if (req.method === 'GET' && path === '/executions') return json(res, 200, db.executions);
  if (req.method === 'GET' && path === '/ratings') return json(res, 200, db.ratings);

  if (req.method === 'GET' && path === '/events') {
    const limit = Number(queryOf(req).get('limit') || 200);
    return json(res, 200, db.events.slice(Math.max(0, db.events.length - limit)));
  }

  if (req.method === 'GET' && path === '/moltbook/posts') {
    return json(res, 200, db.moltbookPosts);
  }

  const body = await parseBody(req);

  if (req.method === 'POST' && path === '/skills') {
    const { slug, version, title, description = '', price_usdc } = body;
    if (!slug || !version || !title || !price_usdc) return json(res, 400, { error: 'missing_required_fields' });

    const skill = { id: randomUUID(), slug, version, title, description, price_usdc: Number(price_usdc), created_at: now() };
    const idx = db.skills.findIndex((item) => item.slug === slug);
    if (idx >= 0) db.skills[idx] = skill;
    else db.skills.push(skill);

    emitEvent('skill.registered', skill.id, null, { slug, version });
    return json(res, 201, skill);
  }

  if (req.method === 'POST' && path === '/orders') {
    const { skill_slug, buyer_id } = body;
    if (!skill_slug || !buyer_id) return json(res, 400, { error: 'missing_required_fields' });
    const skill = db.skills.find((item) => item.slug === skill_slug);
    if (!skill) return json(res, 404, { error: 'skill_not_found' });

    const order = {
      id: randomUUID(),
      skill_slug,
      buyer_id,
      amount_usdc: skill.price_usdc,
      status: 'payment_required',
      tx_hash: null,
      created_at: now(),
      updated_at: now(),
    };
    db.orders.push(order);
    emitEvent('order.created', order.id, buyer_id, { skill_slug, amount_usdc: order.amount_usdc });

    return json(res, 201, {
      ...order,
      payment_instruction: {
        chain: X402_CHAIN,
        token: 'USDC',
        amount_usdc: order.amount_usdc,
        mode: PAYMENT_MODE,
      },
    });
  }

  if (req.method === 'POST' && path === '/payments/verify') {
    const { order_id, tx_hash } = body;
    if (!order_id || !tx_hash) return json(res, 400, { error: 'missing_required_fields' });
    const order = db.orders.find((item) => item.id === order_id);
    if (!order) return json(res, 404, { error: 'order_not_found' });
    if (order.status === 'paid') return json(res, 409, { error: 'order_already_paid' });

    const verifyResult = await verifyPaymentProof({
      mode: PAYMENT_MODE,
      txHash: tx_hash,
      order,
      x402Config: {
        verifyUrl: X402_VERIFY_URL,
        apiKey: X402_API_KEY,
        chain: X402_CHAIN,
      },
    });

    if (!verifyResult.ok) {
      return json(res, 422, { error: 'payment_proof_invalid', reason: verifyResult.reason, provider: verifyResult.provider });
    }

    order.status = 'paid';
    order.tx_hash = tx_hash;
    order.updated_at = now();
    emitEvent('payment.verified', order.id, order.buyer_id, { tx_hash, provider: verifyResult.provider });

    return json(res, 200, { verified: true, access_token: issueToken(order), expires_in_seconds: 600 });
  }

  if (req.method === 'POST' && path === '/execute') {
    const startedAt = Date.now();
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
    if (!token) return json(res, 401, { error: 'missing_bearer_token' });

    let claims;
    try {
      claims = jwt.verify(token, JWT_SECRET);
    } catch {
      return json(res, 401, { error: 'invalid_or_expired_token' });
    }

    const { skill_slug, payload = {} } = body;
    if (!skill_slug) return json(res, 400, { error: 'missing_skill_slug' });
    if (claims.skill_slug !== skill_slug) return json(res, 403, { error: 'token_skill_mismatch' });

    const execution = {
      id: randomUUID(),
      order_id: claims.order_id,
      skill_slug,
      actor_id: claims.sub,
      status: 'succeeded',
      duration_ms: Date.now() - startedAt,
      result: {
        summary: 'Skill executed successfully',
        echo: payload,
        value: 'Vercel function execution output',
      },
      created_at: now(),
    };

    db.executions.push(execution);
    emitEvent('skill.executed', execution.id, execution.actor_id, { order_id: claims.order_id, skill_slug });
    return json(res, 200, execution);
  }

  if (req.method === 'POST' && path === '/stress/run') {
    const { iterations = 5, buyer_id = 'stress-bot', skill_slug = 'premium-research', tx_prefix = '0xpaid-stress' } = body;
    const loops = Math.max(1, Math.min(100, Number(iterations)));
    const skill = db.skills.find((item) => item.slug === skill_slug);
    if (!skill) return json(res, 404, { error: 'skill_not_found_for_stress', skill_slug });

    const runStarted = Date.now();
    const records = [];
    let successCount = 0;

    for (let idx = 0; idx < loops; idx += 1) {
      const perStart = Date.now();
      const order = {
        id: randomUUID(),
        skill_slug,
        buyer_id,
        amount_usdc: skill.price_usdc,
        status: 'paid',
        tx_hash: `${tx_prefix}-${idx + 1}`,
        created_at: now(),
        updated_at: now(),
      };

      const execution = {
        id: randomUUID(),
        order_id: order.id,
        skill_slug,
        actor_id: buyer_id,
        status: 'succeeded',
        duration_ms: Math.max(1, Date.now() - perStart),
        result: {
          summary: 'Stress execution completed',
          echo: { run: idx + 1 },
          value: 'stress-simulated-output',
        },
        created_at: now(),
      };

      const rating = {
        id: randomUUID(),
        execution_id: execution.id,
        score: 5,
        comment: 'stress-auto-rating',
        created_at: now(),
      };

      db.orders.push(order);
      db.executions.push(execution);
      db.ratings.push(rating);
      emitEvent('order.created', order.id, buyer_id, { skill_slug, amount_usdc: order.amount_usdc, mode: 'stress' });
      emitEvent('payment.verified', order.id, buyer_id, { tx_hash: order.tx_hash, provider: 'stress' });
      emitEvent('skill.executed', execution.id, buyer_id, { order_id: order.id, skill_slug, mode: 'stress' });
      emitEvent('rating.created', rating.id, buyer_id, { execution_id: execution.id, score: 5, mode: 'stress' });

      successCount += 1;
      records.push({ run: idx + 1, success: true, duration_ms: execution.duration_ms, order_id: order.id, execution_id: execution.id });
    }

    const totalDuration = Date.now() - runStarted;
    const avgDuration = records.length
      ? Number((records.reduce((sum, r) => sum + Number(r.duration_ms || 0), 0) / records.length).toFixed(2))
      : 0;

    return json(res, 200, {
      iterations: loops,
      success_count: successCount,
      failure_count: loops - successCount,
      success_rate: Number(((successCount / loops) * 100).toFixed(2)),
      total_duration_ms: totalDuration,
      avg_duration_ms: avgDuration,
      records,
    });
  }

  if (req.method === 'POST' && path === '/ratings') {
    const { execution_id, score, comment = '' } = body;
    if (!execution_id || !Number.isInteger(score)) return json(res, 400, { error: 'missing_required_fields' });
    if (score < 1 || score > 5) return json(res, 422, { error: 'invalid_score_range' });
    const execution = db.executions.find((item) => item.id === execution_id);
    if (!execution) return json(res, 404, { error: 'execution_not_found' });

    const rating = { id: randomUUID(), execution_id, score, comment, created_at: now() };
    db.ratings.push(rating);
    emitEvent('rating.created', rating.id, execution.actor_id, { execution_id, score });
    return json(res, 201, rating);
  }

  if (req.method === 'POST' && path === '/moltbook/tick') {
    const candidates = db.events.filter((e) => e.event_type === 'payment.verified' || e.event_type === 'skill.executed');
    const postedIds = new Set(db.moltbookPosts.map((post) => post.id));
    for (const event of candidates) {
      if (postedIds.has(event.id)) continue;
      db.moltbookPosts.push({
        id: event.id,
        content: `[SkillForge] ${event.event_type} | ref=${event.ref_id} | actor=${event.actor_id || 'system'}`,
        mode: 'simulated',
        created_at: now(),
      });
    }
    return json(res, 200, { scanned: db.events.length, posted_total: db.moltbookPosts.length, simulated_posts: db.moltbookPosts.length });
  }

  return json(res, 404, { error: 'not_found', path });
}
