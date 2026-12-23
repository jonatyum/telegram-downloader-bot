const BOT_ORIGIN_URL = (Deno.env.get("BOT_ORIGIN_URL") ?? "").replace(/\/+$/, "");
const WAKE_TIMEOUT_MS = 45_000;
const WAKE_RETRY_DELAY_MS = 3_000;
const DELIVERY_TIMEOUT_MS = 10_000;
const ORIGIN_HEADER = "x-render-origin-server";
const SECRET_HEADER = "x-telegram-bot-api-secret-token";
const WEBHOOK_PATH = /\/telegram-relay(\/\d+:[\w-]+)$/;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function wakeBot(): Promise<boolean> {
  const deadline = Date.now() + WAKE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(BOT_ORIGIN_URL, {
        signal: AbortSignal.timeout(deadline - Date.now()),
      });
      await response.body?.cancel();
      if (response.headers.has(ORIGIN_HEADER)) return true;
      console.warn(`Render respondió ${response.status} sin despertar al bot`);
    } catch (error) {
      console.warn(`No se pudo despertar al bot: ${(error as Error).name}`);
    }
    await sleep(WAKE_RETRY_DELAY_MS);
  }
  return false;
}

async function deliverUpdate(path: string, request: Request, body: string): Promise<Response> {
  const headers = new Headers({ "content-type": "application/json" });
  const secret = request.headers.get(SECRET_HEADER);
  if (secret) headers.set(SECRET_HEADER, secret);

  const response = await fetch(`${BOT_ORIGIN_URL}${path}`, {
    method: "POST",
    headers,
    body,
    signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
  });
  await response.body?.cancel();
  return new Response(null, { status: response.status });
}

Deno.serve(async (request) => {
  const path = new URL(request.url).pathname.match(WEBHOOK_PATH)?.[1];
  if (request.method !== "POST" || !path) return new Response(null, { status: 404 });
  if (!BOT_ORIGIN_URL) {
    console.error("BOT_ORIGIN_URL no está configurada");
    return new Response(null, { status: 500 });
  }

  const body = await request.text();
  if (!(await wakeBot())) return new Response(null, { status: 503 });

  try {
    return await deliverUpdate(path, request, body);
  } catch (error) {
    console.error(`No se pudo entregar el mensaje: ${(error as Error).name}`);
    return new Response(null, { status: 502 });
  }
});
