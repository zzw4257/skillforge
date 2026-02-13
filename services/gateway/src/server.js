import Fastify from 'fastify';
import cors from '@fastify/cors';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyPaymentProof } from './paymentAdapter.js';
import { createMoltbookPublisher } from './moltbookPublisher.js';
import { createStore } from './store.js';

const app = Fastify({ logger: true });
const PORT = Number(process.env.PORT || 8080);
const JWT_SECRET = process.env.JWT_SECRET || 'skillforge-dev-secret';
const PAYMENT_MODE = process.env.PAYMENT_MODE || 'simulated';
const X402_VERIFY_URL = process.env.X402_VERIFY_URL || '';
const X402_API_KEY = process.env.X402_API_KEY || '';
const X402_CHAIN = process.env.X402_CHAIN || 'base';
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';
const MOLTBOOK_ENABLED = String(process.env.MOLTBOOK_ENABLED || 'true') === 'true';
const MOLTBOOK_WEBHOOK_URL = process.env.MOLTBOOK_WEBHOOK_URL || '';
const MOLTBOOK_INTERVAL_SECONDS = Number(process.env.MOLTBOOK_INTERVAL_SECONDS || 30);

const currentFile = fileURLToPath(import.meta.url);
const currentDir = dirname(currentFile);
const defaultDataFile = resolve(currentDir, '../../../.tmp/gateway-db.json');
const DATA_FILE = process.env.DATA_FILE || defaultDataFile;

const store = createStore(DATA_FILE);

function now() {
  return new Date().toISOString();
}

function readData() {
  return store.read();
}

function emitEvent(eventType, refId, actorId, payload) {
  store.mutate((data) => {
    data.events.push({
      id: randomUUID(),
      event_type: eventType,
      ref_id: refId || null,
      actor_id: actorId || null,
      payload,
      created_at: now(),
    });
  });
}

function createAccessToken(order) {
  return jwt.sign(
    { sub: order.buyer_id, order_id: order.id, skill_slug: order.skill_slug },
    JWT_SECRET,
    { expiresIn: '10m' }
  );
}

function checkIdempotency(scope, key) {
  if (!key) return null;
  const data = readData();
  return data.idempotency.find((entry) => entry.scope === scope && entry.key === key) || null;
}

function saveIdempotency(scope, key, response) {
  if (!key) return;
  store.mutate((data) => {
    data.idempotency.push({
      id: randomUUID(),
      scope,
      key,
      response,
      created_at: now(),
    });
  });
}

function calcStats() {
  const data = readData();
  const paidOrders = data.orders.filter((order) => order.status === 'paid').length;
  const executionCount = data.executions.length;
  const successfulExecutions = data.executions.filter((execution) => execution.status === 'succeeded').length;
  const ratingsCount = data.ratings.length;
  const durations = data.executions.map((execution) => Number(execution.duration_ms || 0)).filter((x) => x > 0);
  const sortedDurations = [...durations].sort((a, b) => a - b);
  const p95Latency = sortedDurations.length
    ? sortedDurations[Math.max(0, Math.min(sortedDurations.length - 1, Math.floor(sortedDurations.length * 0.95) - 1))]
    : 0;
  const avgRating = ratingsCount
    ? Number((data.ratings.reduce((sum, rating) => sum + rating.score, 0) / ratingsCount).toFixed(2))
    : 0;
  const successRate = executionCount ? Number(((successfulExecutions / executionCount) * 100).toFixed(2)) : 0;

  return {
    skills: data.skills.length,
    orders: data.orders.length,
    paid_orders: paidOrders,
    executions: executionCount,
    successful_executions: successfulExecutions,
    success_rate: successRate,
    ratings: ratingsCount,
    avg_rating: avgRating,
    p95_latency_ms: p95Latency,
    events: data.events.length,
  };
}

function calcBreakdown(limit = 10) {
  const data = readData();
  const eventTypeCount = data.events.reduce((acc, event) => {
    acc[event.event_type] = (acc[event.event_type] || 0) + 1;
    return acc;
  }, {});

  const executionsBySkill = data.executions.reduce((acc, execution) => {
    acc[execution.skill_slug] = (acc[execution.skill_slug] || 0) + 1;
    return acc;
  }, {});

  const ratingsBySkill = data.ratings.reduce((acc, rating) => {
    const execution = data.executions.find((item) => item.id === rating.execution_id);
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
    .slice(0, Math.max(1, Number(limit || 10)));

  return {
    event_type_count: eventTypeCount,
    top_skills: topSkills,
    recent_events: data.events.slice(Math.max(0, data.events.length - 12)),
  };
}

const moltbook = createMoltbookPublisher({
  webhookUrl: MOLTBOOK_WEBHOOK_URL,
  app,
  intervalSeconds: MOLTBOOK_INTERVAL_SECONDS,
});

await app.register(cors, {
  origin: CORS_ORIGIN === '*' ? true : CORS_ORIGIN,
});

app.get('/health', async () => ({
  ok: true,
  service: 'skillforge-gateway',
  ts: now(),
  data_file: DATA_FILE,
}));

app.get('/config', async () => ({
  payment_mode: PAYMENT_MODE,
  x402_enabled: PAYMENT_MODE === 'x402',
  moltbook_enabled: MOLTBOOK_ENABLED,
  cors_origin: CORS_ORIGIN,
}));

app.get('/stats', async () => calcStats());

app.get('/stats/breakdown', async (req) => {
  const limit = Number(req.query?.limit || 10);
  return calcBreakdown(limit);
});

app.get('/skills', async () => readData().skills);

app.post('/skills', async (req, reply) => {
  const { slug, version, title, description = '', price_usdc } = req.body || {};
  if (!slug || !version || !title || !price_usdc) {
    return reply.code(400).send({ error: 'missing_required_fields' });
  }

  const record = {
    id: randomUUID(),
    slug,
    version,
    title,
    description,
    price_usdc: Number(price_usdc),
    created_at: now(),
  };

  store.mutate((data) => {
    const existingIdx = data.skills.findIndex((skill) => skill.slug === slug);
    if (existingIdx >= 0) {
      data.skills[existingIdx] = { ...data.skills[existingIdx], ...record };
    } else {
      data.skills.push(record);
    }
  });

  emitEvent('skill.registered', record.id, null, { slug, version });
  return reply.code(201).send(record);
});

app.get('/orders', async () => readData().orders);

app.get('/orders/:orderId', async (req, reply) => {
  const order = readData().orders.find((item) => item.id === req.params.orderId);
  if (!order) return reply.code(404).send({ error: 'order_not_found' });
  return order;
});

app.post('/orders', async (req, reply) => {
  const idempotencyKey = req.headers['x-idempotency-key'];
  const cached = checkIdempotency('orders.create', idempotencyKey);
  if (cached) {
    return reply.code(200).send({ ...cached.response, idempotent_replay: true });
  }

  const { skill_slug, buyer_id } = req.body || {};
  if (!skill_slug || !buyer_id) {
    return reply.code(400).send({ error: 'missing_required_fields' });
  }

  const skill = readData().skills.find((item) => item.slug === skill_slug);
  if (!skill) {
    return reply.code(404).send({ error: 'skill_not_found' });
  }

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

  store.mutate((data) => {
    data.orders.push(order);
  });

  emitEvent('order.created', order.id, buyer_id, { skill_slug, amount_usdc: order.amount_usdc });

  const response = {
    ...order,
    payment_instruction: {
      chain: X402_CHAIN,
      token: 'USDC',
      amount_usdc: order.amount_usdc,
      mode: PAYMENT_MODE,
      note: PAYMENT_MODE === 'simulated'
        ? 'MVP uses simulated verification: tx_hash must start with 0xpaid'
        : 'x402 mode enabled: tx proof will be verified by configured verifier service',
    },
  };

  saveIdempotency('orders.create', idempotencyKey, response);
  return reply.code(201).send(response);
});

app.post('/payments/verify', async (req, reply) => {
  const idempotencyKey = req.headers['x-idempotency-key'];
  const cached = checkIdempotency('payments.verify', idempotencyKey);
  if (cached) {
    return reply.code(200).send({ ...cached.response, idempotent_replay: true });
  }

  const { order_id, tx_hash } = req.body || {};
  if (!order_id || !tx_hash) {
    return reply.code(400).send({ error: 'missing_required_fields' });
  }

  const order = readData().orders.find((item) => item.id === order_id);
  if (!order) return reply.code(404).send({ error: 'order_not_found' });
  if (order.status === 'paid') return reply.code(409).send({ error: 'order_already_paid' });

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
    return reply.code(422).send({
      error: 'payment_proof_invalid',
      reason: verifyResult.reason,
      provider: verifyResult.provider,
    });
  }

  store.mutate((data) => {
    const idx = data.orders.findIndex((item) => item.id === order.id);
    if (idx >= 0) {
      data.orders[idx] = {
        ...data.orders[idx],
        status: 'paid',
        tx_hash,
        updated_at: now(),
      };
    }
  });

  emitEvent('payment.verified', order.id, order.buyer_id, {
    tx_hash,
    provider: verifyResult.provider,
    reason: verifyResult.reason,
  });

  const response = {
    verified: true,
    access_token: createAccessToken({ ...order, tx_hash }),
    expires_in_seconds: 600,
  };

  saveIdempotency('payments.verify', idempotencyKey, response);
  return response;
});

app.get('/executions', async () => readData().executions);

app.get('/executions/:executionId', async (req, reply) => {
  const execution = readData().executions.find((item) => item.id === req.params.executionId);
  if (!execution) return reply.code(404).send({ error: 'execution_not_found' });
  return execution;
});

app.post('/execute', async (req, reply) => {
  const startedAt = Date.now();
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return reply.code(401).send({ error: 'missing_bearer_token' });

  let claims;
  try {
    claims = jwt.verify(token, JWT_SECRET);
  } catch {
    return reply.code(401).send({ error: 'invalid_or_expired_token' });
  }

  const { skill_slug, payload = {} } = req.body || {};
  if (!skill_slug) return reply.code(400).send({ error: 'missing_skill_slug' });
  if (claims.skill_slug !== skill_slug) return reply.code(403).send({ error: 'token_skill_mismatch' });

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
      value: 'MVP execution output',
    },
    created_at: now(),
  };

  store.mutate((data) => {
    data.executions.push(execution);
  });

  emitEvent('skill.executed', execution.id, claims.sub, { order_id: claims.order_id, skill_slug });
  return execution;
});

app.post('/stress/run', async (req, reply) => {
  const { iterations = 5, buyer_id = 'stress-bot', skill_slug = 'premium-research', tx_prefix = '0xpaid-stress' } = req.body || {};
  const loops = Math.max(1, Math.min(100, Number(iterations)));

  const skill = readData().skills.find((item) => item.slug === skill_slug);
  if (!skill) {
    return reply.code(404).send({ error: 'skill_not_found_for_stress', skill_slug });
  }

  const runStarted = Date.now();
  const records = [];
  let successCount = 0;

  for (let idx = 0; idx < loops; idx += 1) {
    const perStart = Date.now();
    try {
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

      store.mutate((data) => {
        data.orders.push(order);
        data.executions.push(execution);
        data.ratings.push(rating);
      });

      emitEvent('order.created', order.id, buyer_id, { skill_slug, amount_usdc: order.amount_usdc, mode: 'stress' });
      emitEvent('payment.verified', order.id, buyer_id, { tx_hash: order.tx_hash, provider: 'stress' });
      emitEvent('skill.executed', execution.id, buyer_id, { order_id: order.id, skill_slug, mode: 'stress' });
      emitEvent('rating.created', rating.id, buyer_id, { execution_id: execution.id, score: 5, mode: 'stress' });

      successCount += 1;
      records.push({
        run: idx + 1,
        success: true,
        duration_ms: execution.duration_ms,
        order_id: order.id,
        execution_id: execution.id,
      });
    } catch (error) {
      records.push({ run: idx + 1, success: false, error: String(error?.message || error) });
    }
  }

  const totalDuration = Date.now() - runStarted;
  const avgDuration = records.length
    ? Number((records.reduce((sum, r) => sum + Number(r.duration_ms || 0), 0) / records.length).toFixed(2))
    : 0;

  return {
    iterations: loops,
    success_count: successCount,
    failure_count: loops - successCount,
    success_rate: Number(((successCount / loops) * 100).toFixed(2)),
    total_duration_ms: totalDuration,
    avg_duration_ms: avgDuration,
    records,
  };
});

app.post('/ratings', async (req, reply) => {
  const { execution_id, score, comment = '' } = req.body || {};
  if (!execution_id || !Number.isInteger(score)) {
    return reply.code(400).send({ error: 'missing_required_fields' });
  }
  if (score < 1 || score > 5) {
    return reply.code(422).send({ error: 'invalid_score_range' });
  }

  const execution = readData().executions.find((item) => item.id === execution_id);
  if (!execution) {
    return reply.code(404).send({ error: 'execution_not_found' });
  }

  const rating = {
    id: randomUUID(),
    execution_id,
    score,
    comment,
    created_at: now(),
  };

  store.mutate((data) => {
    data.ratings.push(rating);
  });

  emitEvent('rating.created', rating.id, execution.actor_id, { execution_id, score });
  return reply.code(201).send(rating);
});

app.get('/ratings', async () => readData().ratings);

app.get('/ratings/:executionId', async (req) => {
  return readData().ratings.filter((item) => item.execution_id === req.params.executionId);
});

app.get('/events', async (req) => {
  const limit = Number(req.query?.limit || 200);
  const events = readData().events;
  return events.slice(Math.max(0, events.length - limit));
});

app.post('/moltbook/tick', async () => {
  return moltbook.tick(readData().events);
});

app.get('/moltbook/posts', async () => {
  return moltbook.getSimulatedPosts();
});

app.listen({ port: PORT, host: '0.0.0.0' }).then(() => {
  if (MOLTBOOK_ENABLED) {
    moltbook.start(() => readData().events);
  }
  app.log.info(`SkillForge Gateway running on http://localhost:${PORT}`);
});
