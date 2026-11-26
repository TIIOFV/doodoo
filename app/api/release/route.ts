import { connection } from 'next/server';

// Public deployment metadata only; never expose configuration or credentials.
export async function GET() {
  await connection();
  return Response.json(
    {
      commit: process.env.VERCEL_GIT_COMMIT_SHA || null,
      branch: process.env.VERCEL_GIT_COMMIT_REF || null,
      environment: process.env.VERCEL_ENV || 'local',
    },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } },
  );
}
