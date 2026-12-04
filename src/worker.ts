import { handleApiRequest, recordCronRun } from './core/http-router.ts';
import { runAutonomousCronSentinel } from './core/sentinel.ts';
import type { VeriGuardEnv } from './core/types.ts';

export interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

export interface WorkerScheduledController {
  cron: string;
  scheduledTime: number;
  noRetry(): void;
}

export default {
  async fetch(
    request: Request,
    env: VeriGuardEnv,
    ctx: WorkerExecutionContext,
  ): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (url.pathname.startsWith('/api/')) {
        return await handleApiRequest(request, env);
      }

      if (env.ASSETS) {
        return await env.ASSETS.fetch(request);
      }

      return new Response(
        JSON.stringify({
          service: 'veriguard-solana-agent',
          message: 'Static assets are served by Cloudflare Assets or `npm start` local dev server.',
          apiEndpoints: [
            'GET /api/health',
            'GET /api/presets',
            'GET /api/legal',
            'POST /api/agent/audit-treasury',
            'POST /api/agent/check-swap',
            'POST /api/agent/due-diligence',
            'POST /api/agent/tamper-test',
            'POST /api/agent/trigger-cron',
          ],
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'X-Content-Type-Options': 'nosniff',
          },
        },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      console.error(
        JSON.stringify({
          event: 'veriguard_worker_unhandled_error',
          error: message,
          path: new URL(request.url).pathname,
        }),
      );
      return new Response(JSON.stringify({ error: 'INTERNAL_SERVER_ERROR' }), {
        status: 500,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
  },

  async scheduled(
    controller: WorkerScheduledController,
    env: VeriGuardEnv,
    ctx: WorkerExecutionContext,
  ): Promise<void> {
    const task = (async () => {
      const run = await runAutonomousCronSentinel(env, 'cloudflare-cron');
      recordCronRun(run);
      console.log(
        JSON.stringify({
          event: 'veriguard_scheduled_trigger',
          cron: controller.cron,
          scheduledTime: controller.scheduledTime,
          runId: run.runId,
          alertsTriggered: run.alertsTriggered,
        }),
      );
    })();
    ctx.waitUntil(task);
    await task;
  },
};
