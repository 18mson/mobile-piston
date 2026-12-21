import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const runtime = 'nodejs';

/** Dev-only sink for the debug Benchmark button. Production always 404s. */
export async function POST(request: Request): Promise<Response> {
  if (process.env.NODE_ENV !== 'development') {
    return Response.json({ ok: false, error: 'world bench endpoint is dev-only' }, { status: 404 });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') {
    return Response.json({ ok: false, error: 'invalid JSON body' }, { status: 400 });
  }
  const rawProfile = typeof body.profile === 'string' ? body.profile : 'profile';
  const profile = rawProfile.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20) || 'profile';
  const valid = body.valid !== false;
  const timestamp =
    typeof body.measuredAt === 'string'
      ? body.measuredAt.replace(/[^0-9A-Za-z_-]/g, '').slice(0, 24)
      : new Date().toISOString().replace(/[^0-9A-Za-z_-]/g, '').slice(0, 24);
  const stem = valid ? `bench-${profile}` : `bench-${profile}-invalid-${timestamp}`;
  const relativePath = `docs/world/verify/${stem}.json`;
  const outPath = join(process.cwd(), relativePath);
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(body, null, 2)}\n`);
  console.log(`[world-bench] wrote ${relativePath}`);
  let tracePath: string | null = null;
  if (Array.isArray(body.trace)) {
    tracePath = `docs/world/verify/${stem}-trace.json`;
    await writeFile(
      join(process.cwd(), tracePath),
      `${JSON.stringify({ profile, valid, invalidReason: body.invalidReason ?? null, trace: body.trace, slowFrames: body.slowFrames ?? [] }, null, 2)}\n`,
    );
    console.log(`[world-bench] wrote ${tracePath}`);
  }
  return Response.json({ ok: true, path: relativePath, tracePath });
}
