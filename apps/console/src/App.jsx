import { useEffect, useMemo, useState } from 'react';
import { apiRequest, autoSelectGateway, probeGateway, randomKey } from './api';

function StatCard({ label, value, hint }) {
  return (
    <div className="stat-card">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {hint ? <div className="stat-hint">{hint}</div> : null}
    </div>
  );
}

function Panel({ title, subtitle, actions, children }) {
  return (
    <section className="panel">
      <header className="panel-header">
        <div>
          <h3>{title}</h3>
          {subtitle ? <p>{subtitle}</p> : null}
        </div>
        {actions ? <div className="panel-actions">{actions}</div> : null}
      </header>
      {children}
    </section>
  );
}

function TinyBar({ label, value, max }) {
  const width = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="tinybar-item">
      <div className="tinybar-head">
        <span>{label}</span>
        <strong>{value}</strong>
      </div>
      <div className="tinybar-track">
        <div className="tinybar-fill" style={{ width: `${width}%` }} />
      </div>
    </div>
  );
}

export default function App() {
  const [baseUrl, setBaseUrl] = useState(import.meta.env.VITE_API_BASE_URL || 'http://localhost:8082');
  const [connection, setConnection] = useState({ ok: false, latency_ms: null, service: null });

  const [stats, setStats] = useState(null);
  const [breakdown, setBreakdown] = useState(null);
  const [events, setEvents] = useState([]);
  const [moltbookPosts, setMoltbookPosts] = useState([]);
  const [output, setOutput] = useState({ info: 'Ready' });
  const [stressReport, setStressReport] = useState(null);

  const [skill, setSkill] = useState({
    slug: 'premium-research',
    version: '0.3.0',
    title: 'Premium Research Skill',
    description: 'Deep market research with autonomous payment flow.',
    price_usdc: 2.5,
  });

  const [buyer, setBuyer] = useState('agent-alpha');
  const [txHash, setTxHash] = useState('0xpaid-vercel-demo-001');
  const [payload, setPayload] = useState('{"topic":"agent economy","depth":"high","mode":"autonomous"}');
  const [score, setScore] = useState(5);
  const [comment, setComment] = useState('High precision and usable output.');
  const [stressIterations, setStressIterations] = useState(10);

  const [orderId, setOrderId] = useState('');
  const [token, setToken] = useState('');
  const [executionId, setExecutionId] = useState('');
  const [loading, setLoading] = useState(false);

  const outputText = useMemo(() => JSON.stringify(output, null, 2), [output]);
  const eventTypeEntries = Object.entries(breakdown?.event_type_count || {});
  const maxEventCount = Math.max(1, ...eventTypeEntries.map(([, count]) => Number(count || 0)));
  const topSkills = breakdown?.top_skills || [];
  const maxTopSkillExec = Math.max(1, ...topSkills.map((item) => Number(item.execution_count || 0)));

  async function refreshBoard() {
    try {
      const [statsData, breakdownData, eventsData, postsData, probe] = await Promise.all([
        apiRequest('/stats', { baseUrl }),
        apiRequest('/stats/breakdown', { baseUrl }),
        apiRequest('/events?limit=80', { baseUrl }),
        apiRequest('/moltbook/posts', { baseUrl }),
        probeGateway(baseUrl),
      ]);
      setStats(statsData);
      setBreakdown(breakdownData);
      setEvents(eventsData);
      setMoltbookPosts(postsData);
      setConnection(probe);
    } catch (error) {
      const probe = await probeGateway(baseUrl);
      setConnection(probe);
      setOutput({ error: String(error.message || error) });
    }
  }

  useEffect(() => {
    (async () => {
      const candidates = [
        import.meta.env.VITE_API_BASE_URL,
        'http://localhost:8082',
        'http://localhost:8081',
        'http://localhost:8080',
      ].filter(Boolean);
      const selected = await autoSelectGateway(candidates);
      setBaseUrl(selected.baseUrl);
      setConnection(selected);
    })();
  }, []);

  useEffect(() => {
    refreshBoard();
    const timer = setInterval(refreshBoard, 3000);
    return () => clearInterval(timer);
  }, [baseUrl]);

  async function runAction(action) {
    setLoading(true);
    try {
      const result = await action();
      setOutput(result);
      await refreshBoard();
      return result;
    } catch (error) {
      setOutput({ error: String(error.message || error) });
      return null;
    } finally {
      setLoading(false);
    }
  }

  async function runFullFlow() {
    await runAction(async () => {
      const createdSkill = await apiRequest('/skills', { method: 'POST', baseUrl, body: skill });
      const order = await apiRequest('/orders', {
        method: 'POST',
        baseUrl,
        body: { skill_slug: skill.slug, buyer_id: buyer },
        idempotencyKey: randomKey('order'),
      });
      setOrderId(order.id);

      const verified = await apiRequest('/payments/verify', {
        method: 'POST',
        baseUrl,
        body: { order_id: order.id, tx_hash: txHash },
        idempotencyKey: randomKey('pay'),
      });
      setToken(verified.access_token);

      const execution = await apiRequest('/execute', {
        method: 'POST',
        baseUrl,
        token: verified.access_token,
        body: { skill_slug: skill.slug, payload: JSON.parse(payload) },
      });
      setExecutionId(execution.id);

      const rating = await apiRequest('/ratings', {
        method: 'POST',
        baseUrl,
        body: { execution_id: execution.id, score, comment },
      });

      const moltbookTick = await apiRequest('/moltbook/tick', { method: 'POST', baseUrl });

      return {
        flow: 'completed',
        skill_id: createdSkill.id,
        order_id: order.id,
        execution_id: execution.id,
        rating_id: rating.id,
        moltbook: moltbookTick,
      };
    });
  }

  async function runStress() {
    await runAction(async () => {
      await apiRequest('/skills', { method: 'POST', baseUrl, body: skill });
      const report = await apiRequest('/stress/run', {
        method: 'POST',
        baseUrl,
        body: {
          iterations: stressIterations,
          buyer_id: 'stress-bot',
          skill_slug: skill.slug,
          tx_prefix: '0xpaid-stress',
        },
      });
      setStressReport(report);
      return report;
    });
  }

  return (
    <div className="app-shell">
      <div className="bg-glow bg-glow-a" />
      <div className="bg-glow bg-glow-b" />

      <header className="hero">
        <div>
          <h1>SkillForge Mission Deck</h1>
          <p>Autonomous payments + monetized skills + verifiable execution graph</p>
          <div className="status-row">
            <span className={`status-pill ${connection.ok ? 'ok' : 'bad'}`}>
              {connection.ok ? 'Gateway Online' : 'Gateway Offline'}
            </span>
            <span className="status-meta">{connection.latency_ms ? `${connection.latency_ms} ms` : 'latency n/a'}</span>
            <span className="status-meta">{connection.service || 'service unknown'}</span>
          </div>
        </div>

        <div className="gateway-box">
          <label>Gateway URL</label>
          <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
          <div className="row-buttons mini">
            <button disabled={loading} onClick={() => runAction(async () => {
              const selected = await autoSelectGateway([
                baseUrl,
                'http://localhost:8082',
                'http://localhost:8081',
                'http://localhost:8080',
              ]);
              setBaseUrl(selected.baseUrl);
              setConnection(selected);
              return selected;
            })}>Auto Detect</button>
            <button disabled={loading} onClick={runFullFlow}>Run Full Flow</button>
          </div>
        </div>
      </header>

      <div className="stats-grid six">
        <StatCard label="Skills" value={stats?.skills ?? '-'} hint="Published" />
        <StatCard label="Paid Orders" value={stats?.paid_orders ?? '-'} hint="Verified" />
        <StatCard label="Executions" value={stats?.executions ?? '-'} hint="Total Runs" />
        <StatCard label="Success Rate" value={stats?.success_rate != null ? `${stats.success_rate}%` : '-'} hint="Succeeded/Total" />
        <StatCard label="Avg Rating" value={stats?.avg_rating ?? '-'} hint="Quality" />
        <StatCard label="P95 Latency" value={stats?.p95_latency_ms != null ? `${stats.p95_latency_ms}ms` : '-'} hint="Tail latency" />
      </div>

      <div className="mission-grid">
        <div className="col">
          <Panel
            title="Mission Control"
            subtitle="Skill publish, payment verify, execution and quality feedback"
            actions={<button className="ghost" disabled={loading} onClick={refreshBoard}>Refresh</button>}
          >
            <div className="field-grid">
              <input placeholder="slug" value={skill.slug} onChange={(e) => setSkill({ ...skill, slug: e.target.value })} />
              <div className="pair">
                <input placeholder="version" value={skill.version} onChange={(e) => setSkill({ ...skill, version: e.target.value })} />
                <input placeholder="price_usdc" type="number" value={skill.price_usdc} onChange={(e) => setSkill({ ...skill, price_usdc: Number(e.target.value) })} />
              </div>
              <input placeholder="title" value={skill.title} onChange={(e) => setSkill({ ...skill, title: e.target.value })} />
              <textarea placeholder="description" value={skill.description} onChange={(e) => setSkill({ ...skill, description: e.target.value })} />

              <div className="pair">
                <input placeholder="buyer_id" value={buyer} onChange={(e) => setBuyer(e.target.value)} />
                <input placeholder="tx_hash" value={txHash} onChange={(e) => setTxHash(e.target.value)} />
              </div>

              <textarea value={payload} onChange={(e) => setPayload(e.target.value)} />
              <div className="pair">
                <input type="number" min={1} max={5} value={score} onChange={(e) => setScore(Number(e.target.value))} />
                <input value={comment} onChange={(e) => setComment(e.target.value)} />
              </div>
            </div>

            <div className="ops-grid">
              <button disabled={loading} onClick={() => runAction(() => apiRequest('/skills', { method: 'POST', baseUrl, body: skill }))}>Publish Skill</button>
              <button disabled={loading} onClick={() => runAction(async () => {
                const order = await apiRequest('/orders', {
                  method: 'POST',
                  baseUrl,
                  body: { skill_slug: skill.slug, buyer_id: buyer },
                  idempotencyKey: randomKey('order'),
                });
                setOrderId(order.id);
                return order;
              })}>Create Order</button>
              <button disabled={loading || !orderId} onClick={() => runAction(async () => {
                const verified = await apiRequest('/payments/verify', {
                  method: 'POST',
                  baseUrl,
                  body: { order_id: orderId, tx_hash: txHash },
                  idempotencyKey: randomKey('pay'),
                });
                setToken(verified.access_token);
                return verified;
              })}>Verify Payment</button>
              <button disabled={loading || !token} onClick={() => runAction(async () => {
                const execution = await apiRequest('/execute', {
                  method: 'POST',
                  baseUrl,
                  token,
                  body: { skill_slug: skill.slug, payload: JSON.parse(payload) },
                });
                setExecutionId(execution.id);
                return execution;
              })}>Execute</button>
              <button disabled={loading || !executionId} onClick={() => runAction(() => apiRequest('/ratings', {
                method: 'POST',
                baseUrl,
                body: { execution_id: executionId, score, comment },
              }))}>Submit Rating</button>
              <button disabled={loading} onClick={() => runAction(() => apiRequest('/moltbook/tick', { method: 'POST', baseUrl }))}>Moltbook Tick</button>
            </div>

            <div className="tagline-row">
              <span>order: {orderId || '-'}</span>
              <span>execution: {executionId || '-'}</span>
            </div>
          </Panel>

          <Panel title="Stress Lab" subtitle="Batch benchmark for hackathon demo confidence">
            <div className="pair">
              <input type="number" min={1} max={100} value={stressIterations} onChange={(e) => setStressIterations(Number(e.target.value))} />
              <button disabled={loading} onClick={runStress}>Run Stress</button>
            </div>
            <pre>{JSON.stringify(stressReport || { tip: 'Run stress to generate performance evidence' }, null, 2)}</pre>
          </Panel>
        </div>

        <div className="col">
          <Panel title="Live Output" subtitle="Latest operation payload">
            <pre>{outputText}</pre>
          </Panel>

          <Panel title="Moltbook Feed" subtitle="AI-native distribution traces">
            <div className="feed-list">
              {moltbookPosts.length === 0
                ? <div className="muted">No posts yet</div>
                : moltbookPosts.slice().reverse().map((post) => (
                  <article key={post.id} className="feed-item">
                    <div className="badge">{post.mode}</div>
                    <p>{post.content}</p>
                    <time>{post.created_at}</time>
                  </article>
                ))}
            </div>
          </Panel>
        </div>

        <div className="col">
          <Panel title="Event Type Distribution" subtitle="Execution topology">
            <div className="tinybar-list">
              {eventTypeEntries.length === 0
                ? <div className="muted">No event stats</div>
                : eventTypeEntries.map(([label, value]) => <TinyBar key={label} label={label} value={Number(value)} max={maxEventCount} />)}
            </div>
          </Panel>

          <Panel title="Top Skills" subtitle="By execution count">
            <div className="tinybar-list">
              {topSkills.length === 0
                ? <div className="muted">No skill stats</div>
                : topSkills.map((item) => (
                  <TinyBar key={item.slug} label={`${item.slug} (${item.avg_rating ?? 'n/a'})`} value={Number(item.execution_count)} max={maxTopSkillExec} />
                ))}
            </div>
          </Panel>

          <Panel title="Event Stream" subtitle="Most recent chain-of-proof">
            <div className="event-list">
              {events.length === 0
                ? <div className="muted">No events yet</div>
                : events.slice().reverse().map((event) => (
                  <article key={event.id} className="event-item">
                    <div className="event-type">{event.event_type}</div>
                    <div className="event-meta">{event.ref_id}</div>
                    <div className="event-time">{event.created_at}</div>
                  </article>
                ))}
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
