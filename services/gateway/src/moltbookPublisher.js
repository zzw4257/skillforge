export function createMoltbookPublisher({ webhookUrl, app, intervalSeconds = 30 }) {
  const postedEventIds = new Set();
  const simulatedPosts = [];

  async function publishEvent(event) {
    const content = `[SkillForge] ${event.event_type} | ref=${event.ref_id} | actor=${event.actor_id || 'system'}`;

    if (!webhookUrl) {
      simulatedPosts.push({ id: event.id, content, mode: 'simulated', created_at: new Date().toISOString() });
      return { ok: true, simulated: true };
    }

    try {
      const response = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, event }),
      });
      if (!response.ok) {
        return { ok: false, simulated: false, reason: `webhook_http_${response.status}` };
      }
      return { ok: true, simulated: false };
    } catch (error) {
      return { ok: false, simulated: false, reason: String(error?.message || error) };
    }
  }

  async function tick(events) {
    const candidates = events.filter((e) => (e.event_type === 'payment.verified' || e.event_type === 'skill.executed') && !postedEventIds.has(e.id));

    for (const event of candidates) {
      const result = await publishEvent(event);
      if (result.ok) {
        postedEventIds.add(event.id);
      } else {
        app.log.warn({ eventId: event.id, reason: result.reason }, 'moltbook_publish_failed');
      }
    }

    return {
      scanned: events.length,
      posted_total: postedEventIds.size,
      simulated_posts: simulatedPosts.length,
    };
  }

  function start(eventsRef) {
    return setInterval(() => {
      tick(eventsRef()).catch((error) => {
        app.log.warn({ error: String(error?.message || error) }, 'moltbook_tick_failed');
      });
    }, Math.max(5, Number(intervalSeconds || 30)) * 1000);
  }

  return {
    tick,
    start,
    getSimulatedPosts: () => simulatedPosts,
  };
}
