// POST /api/chalke: the Chalke chat helper.
// Body: { messages: [{ role: "user" | "assistant", content: "..." }, ...] }
// Answers with the reply as streamed plain text.
//
// Needs the ANTHROPIC_API_KEY secret in Cloudflare:
//   Workers & Pages > classbase > Settings > Variables and Secrets > Add (type: Secret)
import Anthropic from '@anthropic-ai/sdk';
import { CHALKE_SYSTEM } from './chalke-knowledge.js';

const MAX_TURNS = 16;        // earlier turns are dropped
const MAX_CHARS = 2000;      // per message
const ALLOWED_HOSTS = ['omnichalk.com', 'www.omnichalk.com', 'localhost', '127.0.0.1'];

function textResponse(status, text) {
  return new Response(text, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}

// Only this site's own pages may use the endpoint.
function fromThisSite(request) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    return ALLOWED_HOSTS.includes(new URL(origin).hostname);
  } catch {
    return false;
  }
}

function cleanMessages(raw) {
  if (!Array.isArray(raw)) return null;
  const msgs = raw
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_CHARS).trim() }))
    .filter((m) => m.content)
    .slice(-MAX_TURNS);
  // The conversation must start with the visitor and alternate.
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  const out = [];
  for (const m of msgs) {
    if (out.length && out[out.length - 1].role === m.role) out[out.length - 1] = m;
    else out.push(m);
  }
  if (!out.length || out[out.length - 1].role !== 'user') return null;
  return out;
}

export async function handleChalke(request, env) {
  if (request.method !== 'POST') return textResponse(405, 'Use POST.');
  if (!fromThisSite(request)) return textResponse(403, 'Chalke only chats on omnichalk.com.');
  if (!env.ANTHROPIC_API_KEY) return textResponse(503, 'Chalke is taking a quick nap. Try the contact page instead.');

  let body;
  try {
    body = await request.json();
  } catch {
    return textResponse(400, 'Send JSON.');
  }
  const messages = cleanMessages(body && body.messages);
  if (!messages) return textResponse(400, 'Send at least one message from the visitor.');

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1 });
  const stream = client.beta.messages.stream({
    model: 'claude-opus-5-5',
    max_tokens: 2000,
    output_config: { effort: 'low' },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: [{ type: 'text', text: CHALKE_SYSTEM, cache_control: { type: 'ephemeral' } }],
    messages,
  });

  const encoder = new TextEncoder();
  const body$ = new ReadableStream({
    async start(controller) {
      let sent = false;
      stream.on('text', (t) => {
        sent = true;
        controller.enqueue(encoder.encode(t));
      });
      try {
        const final = await stream.finalMessage();
        if (final.stop_reason === 'refusal' && !sent) {
          controller.enqueue(encoder.encode("I can't help with that one. Ask me anything about Omnichalk, or reach the team on the [Contact page](/contact.html)."));
        }
      } catch (err) {
        if (err instanceof Anthropic.RateLimitError) {
          console.warn('Chalke rate limited');
        } else if (err instanceof Anthropic.APIError) {
          console.error('Chalke API error', err.status, err.message);
        } else {
          console.error('Chalke error', err);
        }
        controller.enqueue(encoder.encode(sent
          ? '\n\n(Sorry, I lost my train of thought there.)'
          : 'Oops, my chalk snapped. Try again in a moment, or use the [Contact page](/contact.html).'));
      }
      controller.close();
    },
    cancel() {
      stream.abort();
    },
  });

  return new Response(body$, {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
